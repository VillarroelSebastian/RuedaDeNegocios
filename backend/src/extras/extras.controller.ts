import {
  Controller, Get, Post, Put, Delete, Param, Body, Query, BadRequestException, ForbiddenException, Req, Res, OnModuleInit,
} from '@nestjs/common';
import type { Response } from 'express';
import { writeFileSync, mkdirSync, existsSync } from 'fs';
import { join, extname } from 'path';
import { randomBytes, createHmac } from 'crypto';
import * as nodemailer from 'nodemailer';
import * as QRCode from 'qrcode';
import * as bcrypt from 'bcrypt';
import { ZipArchive } from 'archiver';
import { PushService } from '../push/push.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { accionCronograma, ventanaActividad } from './horario-actividad.js';
import { errorCargo } from '../common/validar-cargo.js';
import { errorPaquete } from '../common/validar-paquete.js';
import { errorNombrePersona, errorCorreo, errorTelefono, errorNombreEmpresa } from '../common/validar-persona.js';

const EVENT_TIME_ZONE = 'America/La_Paz';
const EMAIL_LOGO_CID = 'rueda-logo@ruedadenegocios';

function claveFechaBolivia(fecha: Date): string {
  const partes = new Intl.DateTimeFormat('en-CA', {
    timeZone: EVENT_TIME_ZONE,
    year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(fecha);
  const valor = (tipo: string) => partes.find((p) => p.type === tipo)?.value ?? '';
  return `${valor('year')}-${valor('month')}-${valor('day')}`;
}

function claveFechaUtc(fecha: Date): string {
  return `${fecha.getUTCFullYear()}-${String(fecha.getUTCMonth() + 1).padStart(2, '0')}-${String(fecha.getUTCDate()).padStart(2, '0')}`;
}

// Paquetes de inscripción, auspiciadores, repositorio de fotos y cronograma en
// vivo. Van en su propio controlador para no seguir engrosando app.controller.
@Controller()
export class ExtrasController implements OnModuleInit {
  constructor(private readonly prisma: PrismaService, private readonly push: PushService) {}

  // El cronograma en vivo se mueve solo según la hora de Bolivia: cada 15 s pone
  // en vivo las actividades que llegaron a su hora, avisa a los suscritos antes
  // de que empiecen y finaliza las que cumplieron su horario de cierre.
  onModuleInit() {
    void this.sincronizarCronogramaVivo().catch(() => {});
    const timer = setInterval(() => { this.sincronizarCronogramaVivo().catch(() => {}); }, 15_000);
    timer.unref?.();
  }

  private async avisarSuscritos(actividad: { id: number; nombreActividad: string }, tipo: string, titulo: string, mensaje: string, unaVez: boolean) {
    const subs = await this.prisma.suscripcionactividad.findMany({ where: { actividad_id: actividad.id, estaActivo: 1 }, select: { empresaevento_id: true } });
    const payload = { titulo, mensaje, referenciaId: actividad.id };
    for (const s of subs) {
      if (unaVez) {
        const previa = await this.prisma.notificacion.findFirst({
          where: { empresaevento_id: s.empresaevento_id, tipoNotificacion: tipo, referenciaId: actividad.id, estaActivo: 1 }, select: { id: true },
        });
        if (previa) continue;
      }
      await this.prisma.notificacion.create({ data: {
        empresaevento_id: s.empresaevento_id, tituloNotificacion: titulo, mensajeNotificacion: mensaje,
        tipoNotificacion: tipo, referenciaId: actividad.id, referenciaNombreTabla: 'actividadprograma', haSidoLeida: 0, estaActivo: 1,
      } }).catch(() => {});
      await this.push.enviar(s.empresaevento_id, tipo, payload).catch(() => {});
    }
    if (tipo === 'evento:inicio') await this.push.enviar('foro', tipo, payload).catch(() => {});
  }

  private async sincronizarCronogramaVivo() {
    const evento = await this.prisma.evento.findFirst({ where: { esPrincipal: 1, estaActivo: { not: 0 } }, select: { id: true } });
    if (!evento) return;
    const actividades = await this.prisma.actividadprograma.findMany({
      where: { evento_id: evento.id, estaActivo: 1, estadoActividad: { not: 'Inactivo' }, estadoEnVivo: { in: ['PENDIENTE', 'EN_VIVO'] } },
    });
    const ahora = Date.now();
    for (const a of actividades) {
      const ventana = ventanaActividad(a.fechaActividad, a.horaInicioActividad, a.horaFinActividad);
      const accion = accionCronograma(a.estadoEnVivo, a.enVivoManual === 1, ventana, ahora);
      if (accion === 'INICIAR') {
        const claim = await this.prisma.actividadprograma.updateMany({
          where: { id: a.id, estadoEnVivo: 'PENDIENTE', enVivoManual: 0 },
          data: { estadoEnVivo: 'EN_VIVO', horaInicioReal: a.horaInicioReal ?? new Date(), creadoModificadoFecha: new Date() },
        });
        if (claim.count) await this.avisarSuscritos(a, 'evento:inicio', 'Ya inició: ' + a.nombreActividad, 'La actividad a la que te suscribiste acaba de comenzar.', false);
      } else if (accion === 'FINALIZAR') {
        await this.prisma.actividadprograma.updateMany({
          where: { id: a.id, estadoEnVivo: { in: ['PENDIENTE', 'EN_VIVO'] } },
          data: { estadoEnVivo: 'FINALIZADA', horaFinReal: a.horaFinReal ?? new Date(), creadoModificadoFecha: new Date() },
        });
      } else if (accion === 'RECORDAR') {
        await this.avisarSuscritos(a, 'evento:recordatorio', 'Empieza pronto: ' + a.nombreActividad, 'La actividad a la que te suscribiste empieza en unos minutos.', true);
      }
    }
  }

  private cabeceraCorreo(): string {
    return `<div style="text-align:center;margin-bottom:18px"><img src="cid:${EMAIL_LOGO_CID}" alt="Rueda de Negocios" width="190" style="display:inline-block;max-width:190px;max-height:90px;object-fit:contain" /></div>`;
  }

  private adjuntoLogoCorreo() {
    if (!existsSync(join(process.cwd(), '..', 'web', 'public', 'assets', 'iconos', 'logo.png'))) return [];
    return [{
      filename: 'rueda-de-negocios.png',
      path: join(process.cwd(), '..', 'web', 'public', 'assets', 'iconos', 'logo.png'),
      cid: EMAIL_LOGO_CID,
    }];
  }

  // ── Utilidades compartidas ────────────────────────────────────────────────

  private async eventoPrincipalId(): Promise<number> {
    const ev = await this.prisma.evento.findFirst({
      where: { esPrincipal: 1, estaActivo: { not: 0 } },
      select: { id: true },
    });
    if (!ev) throw new BadRequestException('No hay un evento principal activo.');
    return ev.id;
  }

  private async eventoAdministrableId(eventoId?: string | number): Promise<number> {
    if (eventoId !== undefined && eventoId !== null && String(eventoId).trim() !== '') {
      const id = Number(eventoId);
      if (!Number.isInteger(id) || id <= 0)
        throw new BadRequestException('El evento seleccionado no es válido.');
      const existe = await this.prisma.evento.findFirst({
        where: { id, estaActivo: { not: 0 } }, select: { id: true },
      });
      if (!existe) throw new BadRequestException('El evento seleccionado no existe o está inactivo.');
      return id;
    }
    return this.eventoPrincipalId();
  }

  private contextoAsistenciaEvento(evento: { fechaInicioEvento: Date; fechaFinEvento: Date }) {
    const inicio = new Date(evento.fechaInicioEvento);
    const fin = new Date(evento.fechaFinEvento);
    const heredadoUnDia = inicio.getUTCHours() === 0 && inicio.getUTCMinutes() === 0 &&
      fin.getUTCHours() === 0 && fin.getUTCMinutes() === 0 &&
      fin.getTime() - inicio.getTime() === 24 * 60 * 60 * 1000;
    const hoy = claveFechaBolivia(new Date());
    const primerDia = heredadoUnDia ? claveFechaUtc(inicio) : claveFechaBolivia(inicio);
    const horaFin = new Intl.DateTimeFormat('en-GB', {
      timeZone: EVENT_TIME_ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).format(fin);
    const finAjustado = !heredadoUnDia && fin > inicio && horaFin === '00:00'
      ? new Date(fin.getTime() - 1)
      : fin;
    const ultimoDia = heredadoUnDia ? primerDia : claveFechaBolivia(finAjustado);
    if (hoy < primerDia || hoy > ultimoDia)
      throw new BadRequestException(`La asistencia solo puede registrarse durante el evento (${primerDia} al ${ultimoDia}).`);
    // El límite de usos de una credencial es uno por cada día que dura el
    // evento (un evento de 2 días habilita 2 usos en total, uno de 3 días
    // habilita 3, etc.), no un cupo que se reinicia cada día.
    const diasEvento = Math.round((new Date(`${ultimoDia}T00:00:00.000Z`).getTime() - new Date(`${primerDia}T00:00:00.000Z`).getTime()) / 86_400_000) + 1;
    return { fechaAsistencia: new Date(`${hoy}T00:00:00.000Z`), diasEvento: Math.max(1, diasEvento) };
  }

  private uploadsBaseUrl(): string {
    return (process.env.PUBLIC_URL || `http://localhost:${process.env.PORT ?? 3334}`).replace(/\/$/, '');
  }

  private esUrlSubidaValida(value: string, req?: any): boolean {
    try {
      const url = new URL(value);
      const hostsProxy = [req?.headers?.['x-forwarded-host'], req?.headers?.host]
        .flatMap((host) => String(host || '').split(','))
        .map((host) => host.trim())
        .filter(Boolean);
      const permitidos = new Set([
        new URL(this.uploadsBaseUrl()).host,
        ...hostsProxy,
        ...String(process.env.UPLOAD_HOSTS || '').split(',').map((x) => x.trim()).filter(Boolean),
      ]);
      const nombreArchivo = decodeURIComponent(url.pathname.slice('/uploads/'.length));
      const archivoLocalValido = /^[a-zA-Z0-9._-]+$/.test(nombreArchivo) &&
        existsSync(join(process.cwd(), 'uploads', nombreArchivo));
      return ['http:', 'https:'].includes(url.protocol) && permitidos.has(url.host) &&
        url.pathname.startsWith('/uploads/') && archivoLocalValido;
    } catch { return false; }
  }

  private texto(v: any, max: number, campo: string, obligatorio = true): string | null {
    const s = String(v ?? '').replace(/\s+/g, ' ').trim();
    if (!s) {
      if (obligatorio) throw new BadRequestException(`El campo "${campo}" es obligatorio.`);
      return null;
    }
    if (s.length > max) throw new BadRequestException(`"${campo}" no puede superar ${max} caracteres.`);
    return s;
  }

  // Igual que en app.controller: el enlace del QR no debe poder enumerarse.
  private tokenAuspiciador(personaId: number): string {
    const secret = process.env.JWT_SECRET || 'rueda-cred-secret';
    return createHmac('sha256', secret).update(`auspiciador-${personaId}`).digest('hex');
  }

  private async generarQRAuspiciador(personaId: number): Promise<string> {
    const webUrl = (process.env.WEB_URL || 'http://localhost:3000').replace(/\/$/, '');
    const contenido = `${webUrl}/credencial/auspiciador/${personaId}?t=${this.tokenAuspiciador(personaId)}`;
    const uploadsDir = join(process.cwd(), 'uploads');
    mkdirSync(uploadsDir, { recursive: true });
    const filename = `credencial-ausp-${personaId}-${randomBytes(4).toString('hex')}.png`;
    const buffer = await QRCode.toBuffer(contenido, {
      width: 500, margin: 2, color: { dark: '#0f172a', light: '#ffffff' },
    });
    writeFileSync(join(uploadsDir, filename), buffer);
    const url = `${this.uploadsBaseUrl()}/uploads/${filename}`;
    await this.prisma.auspiciadorpersona.update({ where: { id: personaId }, data: { urlCredencialQR: url } });
    return url;
  }

  private async crearAccesoEmpresaAuspiciador(ausp: any) {
    const responsable = ausp.personas?.[0];
    if (!responsable?.correo) throw new BadRequestException('El responsable necesita un correo valido.');
    const correo = String(responsable.correo).trim().toLowerCase();
    const existente = await this.prisma.usuario.findFirst({ where: { correo: { equals: correo, mode: 'insensitive' }, estaActivo: 1 } });
    const marcador = `AUSP-${ausp.id}-${responsable.id}`;
    const cuentaPropia = existente || await this.prisma.usuario.findFirst({ where: { telefono: marcador, estaActivo: 1 } });
    if (cuentaPropia) {
      if (cuentaPropia.telefono !== marcador || cuentaPropia.rolEvento !== 'EMPRESA')
        throw new BadRequestException('El correo pertenece a otra cuenta. No se modifico su acceso.');
      const pwd = `Rn!${randomBytes(9).toString('base64url')}9aA`;
      const hash = await bcrypt.hash(pwd, 10);
      const cambio = await this.prisma.usuario.updateMany({
        where: { id: cuentaPropia.id, contrasenia: cuentaPropia.contrasenia },
        data: { correo, contrasenia: hash },
      });
      if (cambio.count !== 1) throw new BadRequestException('El acceso cambio durante el envio. Intenta nuevamente.');
      try {
        await this.enviarAccesoAuspiciador(ausp, correo, pwd);
      } catch (error) {
        await this.prisma.usuario.updateMany({
          where: { id: cuentaPropia.id, contrasenia: hash },
          data: { correo: cuentaPropia.correo, contrasenia: cuentaPropia.contrasenia },
        });
        throw error;
      }
      return { creado: true, correoEnviado: true, reutilizado: true };
    }
    const ciudad = await this.prisma.ciudad.findFirst({ orderBy: { id: 'asc' } });
    if (!ciudad) throw new BadRequestException('No existe una ciudad configurada para crear el acceso del auspiciador.');
    const partes = String(responsable.nombreCompleto).trim().split(/\s+/);
    const nombres = partes.shift() || 'Responsable';
    const apellidoPaterno = partes.shift() || 'Auspiciador';
    const pwd = `Rn!${randomBytes(9).toString('base64url')}9aA`;
    const hash = await bcrypt.hash(pwd, 10);
    const telefono = `AUSP-${ausp.id}-${responsable.id}`;
    // El pago se marca COMPLETADO (no APROBADO): es el estado que exige el
    // guard de sesión para dar acceso, y además onModuleInit desactiva al
    // arrancar toda inscripción que quedara en APROBADO, con lo que el
    // auspiciador perdía el acceso en el siguiente reinicio del backend.
    const creado = await this.prisma.$transaction(async (tx) => {
      const empresa = await tx.empresa.create({ data: { ciudad_id: ciudad.id, nombre: ausp.nombreEmpresa.substring(0,55), rubro: 'Auspiciador', descripcion: ausp.descripcion, telefonoWhatsapp: telefono, correoCorporativo: ausp.correoCorporativo || correo, estaActivo: 1 } });
      const ee = await tx.empresaevento.create({ data: { empresa_id: empresa.id, evento_id: ausp.evento_id, paquete_id: ausp.paquete_id, tipoParticipacion: ausp.paquete?.tipoParticipacion || 'PRESENCIAL', estadoHabilitacionAcceso: 'HABILITADO', estadoVerificacionPago: 'COMPLETADO', numeroParticipantes: ausp.cantidadIngresos, estaActivo: 1 } });
      const usuario = await tx.usuario.create({ data: { evento_id: ausp.evento_id, nombres, apellidoPaterno, apellidoMaterno: partes.join(' ') || null, correo, contrasenia: hash, telefono, urlFotoPerfil: '', rolEvento: 'EMPRESA', estaActivo: 1 } });
      await tx.empresa_usuario.create({ data: { empresa_id: empresa.id, empresaevento_id: ee.id, usuario_id: usuario.id, cargo: responsable.cargo || 'Responsable', esResponsable: 1, estaActivo: 1 } });
      return { empresa, ee, usuario };
    });
    await this.enviarAccesoAuspiciador(ausp, correo, pwd);
    return { creado: true, correoEnviado: true, empresaEventoId: creado.ee.id };
  }

  private async enviarCorreoAuspiciador(options: nodemailer.SendMailOptions) {
    const transporter = nodemailer.createTransport({
      service: 'gmail', auth: { user: process.env.MAIL_USER, pass: process.env.MAIL_PASS },
      connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 20000,
    });
    const result = await transporter.sendMail({ from: process.env.MAIL_FROM || process.env.MAIL_USER, ...options });
    if (!result.accepted?.length || result.rejected?.length)
      throw new BadRequestException('El servidor de correo no acepto al destinatario. Revisa su direccion y reintenta el envio.');
  }

  private async enviarAccesoAuspiciador(ausp: any, correo: string, pwd: string) {
    const login = `${(process.env.WEB_URL || 'http://localhost:3000').replace(/\/$/, '')}/auth/login`;
    await this.enviarCorreoAuspiciador({
      to: correo, subject: 'Tus credenciales de acceso - Rueda de Negocios',
      attachments: this.adjuntoLogoCorreo(),
      text: `Acceso de empresa auspiciadora\nCorreo: ${correo}\nContrasena temporal: ${pwd}\nIngresar: ${login}\nCambia tu contrasena despues de ingresar.`,
      html: `${this.cabeceraCorreo()}<div style="font-family:Arial;max-width:560px;margin:auto"><h2>Acceso de empresa auspiciadora</h2><p>Correo: <b>${correo}</b></p><p>Contrasena temporal: <b>${pwd}</b></p><p><a href="${login}">Ingresar a la plataforma</a></p><p>Cambia tu contrasena despues de ingresar.</p></div>`,
    });
  }

  private async enviarCredencialAuspiciador(personaId: number): Promise<void> {
    const persona = await this.prisma.auspiciadorpersona.findUnique({
      where: { id: personaId },
      include: { auspiciador: { include: { evento: true } } },
    });
    if (!persona?.correo || !persona.urlCredencialQR) throw new BadRequestException('Falta el correo o el QR de la persona.');

    const enlace = `${(process.env.WEB_URL || 'http://localhost:3000').replace(/\/$/, '')}/credencial/auspiciador/${persona.id}?t=${this.tokenAuspiciador(persona.id)}`;
    const qr = await QRCode.toBuffer(enlace, { width: 500, margin: 2 });
    await this.enviarCorreoAuspiciador({
      to: persona.correo,
      attachments: [...this.adjuntoLogoCorreo(), { filename: 'credencial-qr.png', content: qr, cid: 'credencial-qr' }],
      text: `Tu credencial de ingreso al evento: ${enlace}. El QR tambien esta adjunto a este correo.`,
      subject: `Tu credencial para ${persona.auspiciador.evento.nombre}`,
      html: `${this.cabeceraCorreo()}<div style="font-family:Arial,sans-serif;max-width:600px;margin:auto;color:#1f2937">
        <h2 style="color:#449D3A">Hola, ${persona.nombreCompleto}</h2>
        <p>Fuiste registrado como representante de <strong>${persona.auspiciador.nombreEmpresa}</strong>
        para <strong>${persona.auspiciador.evento.nombre}</strong>.</p>
        <p>Presenta esta credencial QR para ingresar al evento:</p>
        <p style="text-align:center"><img src="cid:credencial-qr" alt="Credencial QR" width="280" style="max-width:100%;height:auto" /></p>
        <p style="text-align:center"><a href="${persona.urlCredencialQR}" style="color:#449D3A;font-weight:bold">Abrir o descargar credencial</a></p>
        <p style="font-size:12px;color:#6b7280">Esta credencial es personal y corresponde únicamente a este evento.</p>
      </div>`,
    });
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // PAQUETES DE INSCRIPCIÓN
  // ═══════════════════════════════════════════════════════════════════════════

  @Get('public/paquetes')
  async paquetesPublicos(@Query('tipo') tipo?: string) {
    const eventoId = await this.eventoPrincipalId();
    const tipoPaquete = String(tipo ?? '').toUpperCase();
    return this.prisma.paquete.findMany({
      where: {
        evento_id: eventoId,
        estaActivo: 1,
        ...(['EMPRESA', 'FORO'].includes(tipoPaquete) ? { tipoPaquete } : {}),
      },
      orderBy: [{ orden: 'asc' }, { costo: 'asc' }],
    });
  }

  @Get('admin/paquetes')
  async listarPaquetes(@Query('eventoId') eventoIdSolicitado?: string, @Query('tipo') tipo?: string) {
    const eventoId = await this.eventoAdministrableId(eventoIdSolicitado);
    const tipoPaquete = String(tipo ?? '').toUpperCase();
    return this.prisma.paquete.findMany({
      where: {
        evento_id: eventoId, estaActivo: 1,
        ...(['EMPRESA', 'FORO'].includes(tipoPaquete) ? { tipoPaquete } : {}),
      },
      // "esPrincipal" solo debe ganar la ordenación dentro de su propio tipo
      // (FORO vs FORO, nunca contra EMPRESA); por eso tipoPaquete va primero.
      orderBy: [{ tipoPaquete: 'asc' }, { esPrincipal: 'desc' }, { orden: 'asc' }, { costo: 'asc' }],
      include: { _count: { select: { empresaevento: true, auspiciador: true } } },
    });
  }

  // Solo relevante para paquetes FORO: cuál se muestra en Admin > Foro ·
  // Personal cuando hay 2+ paquetes FORO en el mismo evento.
  @Put('admin/paquetes/:id/principal')
  async marcarPaquetePrincipal(@Param('id') id: string) {
    const paqueteId = Number(id);
    const paquete = await this.prisma.paquete.findFirst({ where: { id: paqueteId, estaActivo: 1 } });
    if (!paquete) throw new BadRequestException('El paquete no existe o ya fue eliminado.');
    return this.prisma.$transaction(async (tx) => {
      await tx.paquete.updateMany({
        where: { evento_id: paquete.evento_id, tipoPaquete: paquete.tipoPaquete, id: { not: paqueteId } },
        data: { esPrincipal: 0 },
      });
      return tx.paquete.update({ where: { id: paqueteId }, data: { esPrincipal: 1, creadoModificadoFecha: new Date() } });
    });
  }

  private datosPaquete(body: any) {
    const errPaq = errorPaquete(body);
    if (errPaq) throw new BadRequestException(errPaq);
    const costo = Number(String(body.costo).replace(',', '.'));
    if (!Number.isFinite(costo) || costo < 0)
      throw new BadRequestException('El costo debe ser un número mayor o igual a 0.');
    const credenciales = Number(body.credencialesIncluidas);
    if (!Number.isInteger(credenciales) || credenciales < 1)
      throw new BadRequestException('Las credenciales incluidas deben ser al menos 1.');

    // El tope de personas no puede quedar por debajo de lo que el paquete ya
    // incluye, o la empresa no podría cargar ni las credenciales que pagó.
    const maxParticipantes = Number(body.maxParticipantes ?? credenciales);
    if (!Number.isInteger(maxParticipantes) || maxParticipantes < credenciales)
      throw new BadRequestException(
        `El máximo de participantes (${maxParticipantes}) no puede ser menor que las ${credenciales} credenciales incluidas.`,
      );

    const nivelMesa = String(body.nivelMesa ?? 'NORMAL').toUpperCase();
    if (!['NORMAL', 'PREFERENCIAL', 'VIP'].includes(nivelMesa))
      throw new BadRequestException('El nivel de mesa debe ser NORMAL, PREFERENCIAL o VIP.');

    const tipoParticipacion = String(body.tipoParticipacion ?? 'PRESENCIAL').toUpperCase();
    if (!['PRESENCIAL', 'VIRTUAL', 'HIBRIDO'].includes(tipoParticipacion))
      throw new BadRequestException('La modalidad debe ser PRESENCIAL, VIRTUAL o HIBRIDO.');

    const bandera = (v: any, pordefecto = 0) => (v === undefined || v === null ? pordefecto : (v ? 1 : 0));

    const tipoPaquete = String(body.tipoPaquete ?? 'EMPRESA').toUpperCase();
    if (!['EMPRESA', 'FORO'].includes(tipoPaquete))
      throw new BadRequestException('El tipo de paquete debe ser EMPRESA o FORO.');

    return {
      tipoPaquete,
      maxParticipantes,
      nivelMesa,
      tipoParticipacion,
      apareceEnCatalogo: bandera(body.apareceEnCatalogo, 1),
      logoEnWeb: bandera(body.logoEnWeb, 0),
      destacadoEnListados: bandera(body.destacadoEnListados, 0),
      nombre: this.texto(body.nombre, 105, 'Nombre del paquete')!,
      objetivo: this.texto(body.objetivo, 205, 'Objetivo', false),
      descripcion: this.texto(body.descripcion, 505, 'Descripción', false),
      // El contenido se guarda con saltos de línea reales (una viñeta por línea).
      contenido: String(body.contenido ?? '')
        .split('\n').map((l) => l.trim()).filter(Boolean).join('\n') || null,
      costo,
      credencialesIncluidas: credenciales,
      urlQR: this.texto(body.urlQR, 505, 'QR de pago', false),
      orden: Number(body.orden) || 0,
    };
  }

  // ── Mejoras entre paquetes (origen → destino, con costo y QR propios) ──
  @Get('admin/paquetes/mejoras')
  async listarMejoras(@Query('eventoId') eventoIdSolicitado?: string) {
    const eventoId = await this.eventoAdministrableId(eventoIdSolicitado);
    const filas = await this.prisma.paquetemejora.findMany({
      where: { estaActivo: 1, origen: { evento_id: eventoId, estaActivo: 1 }, destino: { estaActivo: 1 } },
      orderBy: [{ origen: { costo: 'asc' } }, { destino: { costo: 'asc' } }],
      select: { id: true, origen_id: true, destino_id: true, costo: true, urlQR: true },
    });
    return filas.map((f) => ({ ...f, costo: Number(f.costo) }));
  }

  private async datosMejora(body: any) {
    const origenId = Number(body.origenId);
    const destinoId = Number(body.destinoId);
    const costo = Number(body.costo);
    const urlQR = this.texto(body.urlQR, 505, 'QR de pago de la mejora')!;
    if (!Number.isInteger(origenId) || !Number.isInteger(destinoId) || origenId === destinoId)
      throw new BadRequestException('Elige dos paquetes distintos: el actual y el superior.');
    if (!Number.isFinite(costo) || costo < 0)
      throw new BadRequestException('El costo de la mejora debe ser un número mayor o igual a 0.');
    const [origen, destino] = await Promise.all([
      this.prisma.paquete.findFirst({ where: { id: origenId, estaActivo: 1, tipoPaquete: 'EMPRESA' } }),
      this.prisma.paquete.findFirst({ where: { id: destinoId, estaActivo: 1, tipoPaquete: 'EMPRESA' } }),
    ]);
    if (!origen || !destino || origen.evento_id !== destino.evento_id)
      throw new BadRequestException('Los dos paquetes deben ser de empresa y del mismo evento.');
    if (Number(destino.costo) <= Number(origen.costo))
      throw new BadRequestException('El paquete al que se mejora debe costar más que el actual.');
    return { origen_id: origenId, destino_id: destinoId, costo, urlQR };
  }

  @Post('admin/paquetes/mejoras')
  async crearMejora(@Body() body: any) {
    const datos = await this.datosMejora(body);
    const existe = await this.prisma.paquetemejora.findFirst({
      where: { origen_id: datos.origen_id, destino_id: datos.destino_id, estaActivo: 1 },
    });
    if (existe) throw new BadRequestException('Ya existe una mejora entre esos dos paquetes. Edítala en lugar de crear otra.');
    return this.prisma.paquetemejora.create({ data: datos });
  }

  @Put('admin/paquetes/mejoras/:id')
  async editarMejora(@Param('id') id: string, @Body() body: any) {
    const actual = await this.prisma.paquetemejora.findFirst({ where: { id: Number(id), estaActivo: 1 } });
    if (!actual) throw new BadRequestException('La mejora no existe o ya fue eliminada.');
    const datos = await this.datosMejora(body);
    const duplicada = await this.prisma.paquetemejora.findFirst({
      where: { origen_id: datos.origen_id, destino_id: datos.destino_id, estaActivo: 1, id: { not: actual.id } },
    });
    if (duplicada) throw new BadRequestException('Ya existe una mejora entre esos dos paquetes.');
    return this.prisma.paquetemejora.update({ where: { id: actual.id }, data: { ...datos, creadoModificadoFecha: new Date() } });
  }

  @Delete('admin/paquetes/mejoras/:id')
  async eliminarMejora(@Param('id') id: string) {
    const actual = await this.prisma.paquetemejora.findFirst({ where: { id: Number(id), estaActivo: 1 } });
    if (!actual) throw new BadRequestException('La mejora no existe o ya fue eliminada.');
    await this.prisma.paquetemejora.update({ where: { id: actual.id }, data: { estaActivo: 0, creadoModificadoFecha: new Date() } });
    return { ok: true };
  }

  // Nombre único entre los paquetes activos del mismo evento.
  private async validarNombrePaqueteUnico(nombre: string, eventoId: number, excluirId?: number) {
    const repetido = await this.prisma.paquete.findFirst({
      where: { evento_id: eventoId, estaActivo: 1, nombre: { equals: nombre, mode: 'insensitive' }, ...(excluirId ? { id: { not: excluirId } } : {}) },
      select: { id: true },
    });
    if (repetido) throw new BadRequestException(`Ya existe un paquete llamado "${nombre}" en este evento.`);
  }

  @Post('admin/paquetes')
  async crearPaquete(@Body() body: any) {
    const eventoId = await this.eventoAdministrableId(body.eventoId);
    const datos = this.datosPaquete(body);
    if (!this.esUrlSubidaValida(String(datos.urlQR))) throw new BadRequestException('El QR de pago debe ser una imagen subida desde el sistema.');
    await this.validarNombrePaqueteUnico(datos.nombre, eventoId);
    return this.prisma.paquete.create({ data: { ...datos, evento_id: eventoId } });
  }

  @Put('admin/paquetes/:id')
  async editarPaquete(@Param('id') id: string, @Body() body: any) {
    const actual = await this.prisma.paquete.findFirst({ where: { id: Number(id), estaActivo: 1 } });
    if (!actual) throw new BadRequestException('El paquete no existe o ya fue eliminado.');
    const datos = this.datosPaquete(body);
    // El QR se verifica solo si cambió (los ya cargados siguen siendo válidos).
    if (datos.urlQR !== actual.urlQR && !this.esUrlSubidaValida(String(datos.urlQR)))
      throw new BadRequestException('El QR de pago debe ser una imagen subida desde el sistema.');
    await this.validarNombrePaqueteUnico(datos.nombre, actual.evento_id, actual.id);
    if (datos.tipoPaquete !== actual.tipoPaquete) {
      const usados = await this.prisma.empresaevento.count({ where: { paquete_id: actual.id, estaActivo: 1 } });
      if (usados) throw new BadRequestException(`No se puede cambiar el tipo: ${usados} inscripción(es) ya usan este paquete.`);
    }
    return this.prisma.paquete.update({
      where: { id: actual.id },
      data: { ...datos, creadoModificadoFecha: new Date() },
    });
  }

  @Delete('admin/paquetes/:id')
  async eliminarPaquete(@Param('id') id: string) {
    const paqueteId = Number(id);
    const paquete = await this.prisma.paquete.findFirst({
      where: { id: paqueteId, estaActivo: 1 },
      select: { evento_id: true, evento: { select: { esPrincipal: true } } },
    });
    if (!paquete) throw new BadRequestException('El paquete no existe o ya fue eliminado.');
    if (paquete.evento.esPrincipal === 1) {
      const activos = await this.prisma.paquete.count({
        where: { evento_id: paquete.evento_id, estaActivo: 1 },
      });
      if (activos <= 1)
        throw new BadRequestException('El evento principal debe conservar al menos un paquete activo.');
    }
    // Eliminación lógica; además se impide dejar inscripciones huérfanas.
    const enUso = await this.prisma.empresaevento.count({
      where: { paquete_id: paqueteId, estaActivo: 1 },
    });
    if (enUso > 0)
      throw new BadRequestException(
        `No se puede eliminar: ${enUso} empresa(s) ya se inscribieron con este paquete.`,
      );
    await this.prisma.paquete.update({
      where: { id: paqueteId },
      data: { estaActivo: 0, creadoModificadoFecha: new Date() },
    });
    // Las mejoras que salían de él o llegaban a él dejan de tener sentido.
    await this.prisma.paquetemejora.updateMany({
      where: { estaActivo: 1, OR: [{ origen_id: paqueteId }, { destino_id: paqueteId }] },
      data: { estaActivo: 0, creadoModificadoFecha: new Date() },
    });
    return { ok: true };
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // AUSPICIADORES
  // ═══════════════════════════════════════════════════════════════════════════

  @Get('admin/auspiciadores')
  async listarAuspiciadores() {
    const eventoId = await this.eventoPrincipalId();
    return this.prisma.auspiciador.findMany({
      where: { evento_id: eventoId, estaActivo: 1 },
      orderBy: { fechaCreacion: 'desc' },
      include: {
        paquete: { select: { id: true, nombre: true, costo: true } },
        personas: { where: { estaActivo: 1 }, orderBy: { id: 'asc' } },
      },
    });
  }

  @Get('admin/auspiciadores/:id')
  async obtenerAuspiciador(@Param('id') id: string) {
    const ausp = await this.prisma.auspiciador.findUnique({
      where: { id: Number(id) },
      include: {
        paquete: { select: { id: true, nombre: true, costo: true } },
        personas: { where: { estaActivo: 1 }, orderBy: { id: 'asc' } },
      },
    });
    if (!ausp || ausp.estaActivo === 0) throw new BadRequestException('Auspiciador no encontrado.');
    return ausp;
  }

  private datosAuspiciador(body: any) {
    const tipoAporte = String(body.tipoAporte ?? '').toUpperCase();
    if (!['DINERO', 'INSUMOS', 'AMBOS'].includes(tipoAporte))
      throw new BadRequestException('El aporte debe ser DINERO, INSUMOS o AMBOS.');

    // El monto solo tiene sentido si aporta dinero.
    let montoAporte: number | null = null;
    if (tipoAporte !== 'INSUMOS') {
      const m = Number(body.montoAporte);
      if (!Number.isFinite(m) || m <= 0 || m > 99999999.99 || Math.abs(m * 100 - Math.round(m * 100)) > 0.000001)
        throw new BadRequestException('Indica un monto entre 0.01 y 99999999.99, con hasta dos decimales.');
      montoAporte = m;
    }
    // El detalle solo tiene sentido si aporta insumos.
    let detalleAporte: string | null = null;
    if (tipoAporte !== 'DINERO') {
      detalleAporte = this.texto(body.detalleAporte, 505, 'Detalle de los insumos');
    }

    const cantidadIngresos = Number(body.cantidadIngresos);
    if (!Number.isInteger(cantidadIngresos) || cantidadIngresos < 1 || cantidadIngresos > 50)
      throw new BadRequestException('La cantidad de ingresos debe estar entre 1 y 50.');

    return {
      nombreEmpresa: (() => {
        const err = errorNombreEmpresa(body.nombreEmpresa);
        if (err) throw new BadRequestException(err);
        return this.texto(body.nombreEmpresa, 55, 'Nombre de la empresa')!;
      })(),
      descripcion: (() => {
        const d = this.texto(body.descripcion, 1000, 'Descripción de la empresa')!;
        if (d.length < 10 || (d.match(/[a-zA-ZÀ-ÿñÑ]/g) || []).length < 5)
          throw new BadRequestException('Escribe una descripción de la empresa de al menos 10 caracteres.');
        return d;
      })(),
      correoCorporativo: (() => {
        const err = errorCorreo(body.correoCorporativo, 'El correo corporativo del auspiciador');
        if (err) throw new BadRequestException(err);
        return String(body.correoCorporativo).trim().toLowerCase();
      })(),
      tipoAporte,
      detalleAporte,
      montoAporte,
      paquete_id: body.paquete_id ? Number(body.paquete_id) : null,
      cantidadIngresos,
    };
  }

  // Las personas llegan como lista; deben coincidir con la cantidad de ingresos
  // declarada, que es justamente cuántas credenciales se emiten.
  private personasValidadas(body: any, cantidadIngresos: number) {
    const personas = Array.isArray(body.personas) ? body.personas : [];
    const limpias = personas
      .map((p: any) => ({
        nombreCompleto: String(p?.nombreCompleto ?? '').replace(/\s+/g, ' ').trim(),
        cargo: String(p?.cargo ?? '').replace(/\s+/g, ' ').trim() || null,
        correo: String(p?.correo ?? '').trim().toLowerCase(),
        telefono: String(p?.telefono ?? '').replace(/\s+/g, ' ').trim() || null,
      }))
      .filter((p: any) => p.nombreCompleto);

    if (limpias.length === 0)
      throw new BadRequestException('Registra al menos una persona del auspiciador.');
    if (limpias.length !== cantidadIngresos)
      throw new BadRequestException(
        `Declaraste ${cantidadIngresos} ingreso(s) pero cargaste ${limpias.length} persona(s). Deben coincidir.`,
      );
    for (const [i, p] of limpias.entries()) {
      const errNombre = errorNombrePersona(p.nombreCompleto, `El nombre de la persona ${i + 1}`, true, 155);
      if (errNombre) throw new BadRequestException(errNombre);
      if (p.nombreCompleto.split(' ').length < 2)
        throw new BadRequestException(`Escribe nombres y apellido de la persona ${i + 1}.`);
      const errContacto = errorCorreo(p.correo, `El correo de ${p.nombreCompleto}`) || errorTelefono(p.telefono, `El teléfono de ${p.nombreCompleto}`);
      if (errContacto) throw new BadRequestException(errContacto);
      const errCargo = errorCargo(p.cargo, `El cargo de ${p.nombreCompleto}`, true, 105);
      if (errCargo) throw new BadRequestException(errCargo);
      if (p.correo.length > 105)
        throw new BadRequestException('El correo debe tener hasta 105 caracteres.');
      if (!p.telefono || !/^\+?[0-9 ()-]+$/.test(p.telefono) || p.telefono.replace(/\D/g, '').length < 7 || p.telefono.replace(/\D/g, '').length > 15)
        throw new BadRequestException('El telefono debe contener entre 7 y 15 digitos.');

      if (p.nombreCompleto.length > 155)
        throw new BadRequestException('El nombre de una persona supera los 155 caracteres.');
      if (!p.correo)
        throw new BadRequestException(`El correo de ${p.nombreCompleto} es obligatorio para enviar su credencial.`);
      if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(p.correo))
        throw new BadRequestException(`El correo "${p.correo}" no es válido.`);
      if (!p.telefono)
        throw new BadRequestException(`El teléfono de ${p.nombreCompleto} es obligatorio.`);
      if (p.telefono.length > 45)
        throw new BadRequestException(`El teléfono de ${p.nombreCompleto} supera los 45 caracteres.`);
    }
    const corporativo = String(body.correoCorporativo ?? '').trim().toLowerCase();
    const conCorporativo = limpias.find((p: any) => p.correo === corporativo);
    if (conCorporativo)
      throw new BadRequestException(`El correo de ${conCorporativo.nombreCompleto} es el mismo que el corporativo. Cada correo solo puede usarse una vez en el registro.`);
    const repetido = limpias.find((p: any, i: number) =>
      limpias.findIndex((otra: any) => otra.correo === p.correo) !== i);
    if (repetido)
      throw new BadRequestException(`El correo "${repetido.correo}" está repetido entre los representantes del auspiciador.`);
    const digitos = (t: string | null) => String(t ?? '').replace(/\D/g, '');
    const telRepetido = limpias.find((p: any, i: number) => limpias.findIndex((o: any) => digitos(o.telefono) === digitos(p.telefono)) !== i);
    if (telRepetido)
      throw new BadRequestException(`El teléfono de ${telRepetido.nombreCompleto} está repetido en otra persona.`);
    return limpias;
  }

  private async validarCorreosAuspiciador(
    personas: Array<{ correo: string | null }>, auspiciadorId?: number, correoCorporativo?: string | null,
  ) {
    const correos = personas.map((p) => String(p.correo).trim().toLowerCase());
    const propios = auspiciadorId
      ? await this.prisma.auspiciadorpersona.findMany({
          where: { auspiciador_id: auspiciadorId, estaActivo: 1 }, select: { correo: true },
        })
      : [];
    const correosPropios = new Set(propios.map((p) => String(p.correo || '').toLowerCase()));
    const [usuario, representante] = await Promise.all([
      this.prisma.usuario.findFirst({
        where: {
          correo: { in: correos, mode: 'insensitive' }, estaActivo: 1,
          ...(auspiciadorId ? { correo: { in: correos.filter((c) => !correosPropios.has(c)), mode: 'insensitive' } } : {}),
        },
        select: { correo: true },
      }),
      this.prisma.auspiciadorpersona.findFirst({
        where: {
          correo: { in: correos, mode: 'insensitive' }, estaActivo: 1,
          ...(auspiciadorId ? { auspiciador_id: { not: auspiciadorId } } : {}),
        },
        select: { correo: true },
      }),
    ]);
    const ocupado = usuario?.correo || representante?.correo;
    if (correoCorporativo) {
      const otraEmpresa = await this.prisma.empresa.findFirst({
        where: { estaActivo: 1, correoCorporativo: { equals: correoCorporativo, mode: 'insensitive' },
          ...(auspiciadorId ? { NOT: { empresa_usuario: { some: { usuario: { telefono: { startsWith: `AUSP-${auspiciadorId}-` } } } } } } : {}) },
        select: { nombre: true },
      });
      if (otraEmpresa) throw new BadRequestException(`El correo corporativo ya pertenece a "${otraEmpresa.nombre}".`);
      const comoUsuario = await this.prisma.usuario.findFirst({ where: { estaActivo: 1, correo: { equals: correoCorporativo, mode: 'insensitive' } }, select: { id: true } });
      if (comoUsuario) throw new BadRequestException('El correo corporativo ya lo usa una persona registrada. Usa el correo general de la empresa.');
    }
    if (ocupado)
      throw new BadRequestException(`El correo "${ocupado}" ya está registrado como usuario o representante de otro auspiciador.`);
  }

  @Post('admin/auspiciadores')
  async crearAuspiciador(@Body() body: any) {
    const eventoId = await this.eventoPrincipalId();
    const datos = this.datosAuspiciador(body);
    const personas = this.personasValidadas(body, datos.cantidadIngresos);
    await this.validarCorreosAuspiciador(personas, undefined, datos.correoCorporativo);

    const ausp = await this.prisma.auspiciador.create({
      data: { ...datos, evento_id: eventoId, personas: { create: personas } },
      include: { personas: true, paquete: true },
    });
    // Cada persona entra al evento, así que se le emite su credencial.
    const correosFallidos: string[] = [];
    for (const p of ausp.personas) {
      try {
        await this.generarQRAuspiciador(p.id);
        await this.enviarCredencialAuspiciador(p.id);
      } catch (error) {
        console.warn(`[Auspiciador ${ausp.id}] No se envio QR de persona ${p.id}:`, error instanceof Error ? error.message : 'Error de envio');
        correosFallidos.push(p.correo || 'sin correo');
      }
    }
    let accesoPlataforma: any;
    try {
      accesoPlataforma = await this.crearAccesoEmpresaAuspiciador(ausp);
    } catch (error) {
      accesoPlataforma = { creado: false, motivo: error instanceof Error ? error.message : 'No se pudo enviar el acceso' };
    }
    return { ...(await this.obtenerAuspiciador(String(ausp.id))), accesoPlataforma, correosFallidos };
  }

  private readonly reenviosAuspiciador = new Set<number>();

  @Post('admin/auspiciadores/:id/reenviar-credenciales')
  async reenviarCredencialesAuspiciador(@Param('id') id: string) {
    const ausp = await this.obtenerAuspiciador(id);
    if (ausp.evento_id !== await this.eventoPrincipalId())
      throw new BadRequestException('El auspiciador no pertenece al evento principal.');
    if (this.reenviosAuspiciador.has(ausp.id)) throw new BadRequestException('Ya hay un envio en curso.');
    this.reenviosAuspiciador.add(ausp.id);
    try {
      const correosFallidos: string[] = [];
      for (const p of ausp.personas) {
        try {
          if (!p.urlCredencialQR) await this.generarQRAuspiciador(p.id);
          await this.enviarCredencialAuspiciador(p.id);
        } catch {
          correosFallidos.push(p.correo || 'sin correo');
        }
      }
      let accesoPlataforma: any;
      try { accesoPlataforma = await this.crearAccesoEmpresaAuspiciador(ausp); }
      catch (error) { accesoPlataforma = { creado: false, motivo: error instanceof Error ? error.message : 'No se pudo enviar el acceso.' }; }
      return { ok: correosFallidos.length === 0 && accesoPlataforma.correoEnviado === true, correosFallidos, accesoPlataforma };
    } finally { this.reenviosAuspiciador.delete(ausp.id); }
  }

  @Put('admin/auspiciadores/:id')
  async editarAuspiciador(@Param('id') id: string, @Body() body: any) {
    const auspId = Number(id);
    const datos = this.datosAuspiciador(body);
    const personas = this.personasValidadas(body, datos.cantidadIngresos);
    await this.validarCorreosAuspiciador(personas, auspId, datos.correoCorporativo);

    await this.prisma.auspiciador.update({
      where: { id: auspId },
      data: { ...datos, creadoModificadoFecha: new Date() },
    });
    await this.prisma.empresa.updateMany({
      where: { rubro: 'Auspiciador', estaActivo: 1, empresa_usuario: { some: { usuario: { telefono: { startsWith: `AUSP-${auspId}-` } } } } },
      data: { nombre: datos.nombreEmpresa, correoCorporativo: datos.correoCorporativo, descripcion: datos.descripcion },
    });

    // Las personas que ya existen conservan su credencial; solo se emite QR a
    // las nuevas, para no invalidar QRs ya entregados o impresos.
    const actuales = await this.prisma.auspiciadorpersona.findMany({
      where: { auspiciador_id: auspId, estaActivo: 1 }, orderBy: { id: 'asc' },
    });
    const correosFallidos: string[] = [];
    const enviadas = personas as Array<{ nombreCompleto: string; cargo: string | null; correo: string | null }>;

    const sobrantes = actuales.slice(enviadas.length);
    for (const s of sobrantes)
      await this.prisma.auspiciadorpersona.update({ where: { id: s.id }, data: { estaActivo: 0 } });

    for (let i = 0; i < enviadas.length; i++) {
      const existente = actuales[i];
      if (existente) {
        await this.prisma.auspiciadorpersona.update({ where: { id: existente.id }, data: enviadas[i] });
      } else {
        const creada = await this.prisma.auspiciadorpersona.create({
          data: { ...enviadas[i], auspiciador_id: auspId },
        });
        try {
          await this.generarQRAuspiciador(creada.id);
          await this.enviarCredencialAuspiciador(creada.id);
        } catch { correosFallidos.push(creada.correo || 'sin correo'); }
      }
    }
    return { ...(await this.obtenerAuspiciador(String(auspId))), correosFallidos };
  }

  @Delete('admin/auspiciadores/:id')
  async eliminarAuspiciador(@Param('id') id: string) {
    const auspId = Number(id);
    await this.prisma.auspiciadorpersona.updateMany({
      where: { auspiciador_id: auspId },
      data: { estaActivo: 0 },
    });
    await this.prisma.auspiciador.update({
      where: { id: auspId },
      data: { estaActivo: 0, creadoModificadoFecha: new Date() },
    });
    return { ok: true };
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // FORO: alta directa por el administrador (sin flujo de pago ni comprobante,
  // como con los auspiciadores). Crea el mismo esqueleto empresa/empresaevento/
  // usuario/empresa_usuario que el registro público, pero ya HABILITADO.
  // ═══════════════════════════════════════════════════════════════════════════

  @Get('admin/foro-usuarios')
  async listarForoUsuarios() {
    const eventoId = await this.eventoPrincipalId();
    return this.prisma.usuario.findMany({
      where: {
        rolEvento: 'FORO', estaActivo: 1,
        empresa_usuario: { some: { estaActivo: 1, empresaevento: { evento_id: eventoId } } },
      },
      select: {
        id: true, nombres: true, apellidoPaterno: true, apellidoMaterno: true, correo: true, telefono: true,
        empresa_usuario: {
          where: { estaActivo: 1 },
          select: {
            id: true, cargo: true,
            empresaevento: { select: { id: true, estadoHabilitacionAcceso: true, paquete: { select: { nombre: true } } } },
          },
        },
      },
      orderBy: { id: 'desc' },
    });
  }

  @Post('admin/foro-usuarios')
  async crearForoUsuario(@Body() body: any) {
    const eventoId = await this.eventoPrincipalId();
    if (!eventoId) throw new BadRequestException('No hay un evento activo.');

    const errForo = errorNombrePersona(body.nombres, 'Los nombres')
      || errorNombrePersona(body.apellidoPaterno, 'El apellido paterno')
      || errorNombrePersona(body.apellidoMaterno, 'El apellido materno', false)
      || errorCorreo(body.correo)
      || errorTelefono(body.telefono)
      || errorCargo(body.cargo, 'El cargo', false);
    if (errForo) throw new BadRequestException(errForo);
    const nombres = this.texto(body.nombres, 65, 'Nombres')!;
    const apellidoPaterno = this.texto(body.apellidoPaterno, 65, 'Apellido paterno')!;
    const apellidoMaterno = this.texto(body.apellidoMaterno, 65, 'Apellido materno', false);
    const cargo = this.texto(body.cargo, 55, 'Cargo', false);
    const correo = String(body.correo ?? '').trim().toLowerCase();
    const telefono = String(body.telefono ?? '').trim();

    let paquete: { id: number; tipoParticipacion: string } | null = null;
    if (body.paquete_id) {
      paquete = await this.prisma.paquete.findFirst({
        where: { id: Number(body.paquete_id), evento_id: eventoId, estaActivo: 1, tipoPaquete: 'FORO' },
        select: { id: true, tipoParticipacion: true },
      });
      if (!paquete) throw new BadRequestException('El paquete seleccionado no es un paquete de tipo Foro.');
    }

    const creado = await this.crearUsuarioForo({
      eventoId, nombres, apellidoPaterno, apellidoMaterno, correo, telefono, cargo,
      paqueteId: paquete?.id ?? null, tipoParticipacion: paquete?.tipoParticipacion ?? null,
    });
    return { id: creado.usuario.id, nombres, apellidoPaterno, correo, correoEnviado: creado.correoEnviado };
  }

  // Núcleo compartido: crea el esqueleto empresa/empresaevento/usuario/
  // empresa_usuario de un participante FORO. Lo usan tanto la creación
  // directa del admin (ya habilitado, sin pago) como el autorregistro
  // público (pendiente de verificación de pago, como cualquier empresa).
  private async crearUsuarioForo(datos: {
    eventoId: number; nombres: string; apellidoPaterno: string; apellidoMaterno: string | null;
    correo: string; telefono: string; cargo: string | null; institucionNombre?: string | null;
    paqueteId?: number | null; tipoParticipacion?: string | null; costo?: number | null;
    pendiente?: boolean; urlComprobante?: string | null;
  }) {
    const { eventoId, nombres, apellidoPaterno, apellidoMaterno, correo, telefono, cargo, pendiente } = datos;

    const existenteGlobal = await this.prisma.usuario.findFirst({
      where: { correo: { equals: correo, mode: 'insensitive' } },
      orderBy: [{ estaActivo: 'desc' }, { id: 'desc' }],
    });
    if (existenteGlobal) {
      if (['ADMINISTRADOR', 'TECNICO', 'TECNICO_EVENTOS'].includes(existenteGlobal.rolEvento))
        throw new BadRequestException('Ese correo pertenece a una cuenta interna.');
      const yaInscrito = await this.prisma.empresa_usuario.findFirst({
        where: { usuario_id: existenteGlobal.id, estaActivo: 1, empresaevento: { evento_id: eventoId, estaActivo: 1 } },
      });
      if (yaInscrito) throw new BadRequestException('Este correo ya está inscrito en el evento actual.');
    }

    const ciudad = await this.prisma.ciudad.findFirst({ orderBy: { id: 'asc' } });
    if (!ciudad) throw new BadRequestException('No existe una ciudad configurada para crear el acceso.');

    // Si el correo ya tenía una cuenta (de otra edición del evento), se
    // conserva usuario y contraseña; solo se crea la nueva inscripción. Si
    // queda pendiente de pago, la contraseña real se genera y se envía recién
    // al aprobar el pago (admin/pagos/:id/aprobar), igual que una empresa.
    const pwd = `Rn!${randomBytes(9).toString('base64url')}9aA`;
    // Pendiente o no, la contraseña es aleatoria: la de una cuenta pendiente no
    // se envía a nadie y la real se genera al aprobar el pago.
    const hash = await bcrypt.hash(pwd, 10);
    const nombreEmpresa = (datos.institucionNombre?.trim() || `${nombres} ${apellidoPaterno}`).slice(0, 55);

    // El correo corporativo es único entre empresas activas. Quien ya estuvo en
    // el foro de una edición anterior tiene su "empresa" de foro con ese correo:
    // se reutiliza (antes se intentaba crear otra y fallaba con error 500). Si
    // el correo es de una empresa real, se pide otro correo personal.
    const empresaMismoCorreo = await this.prisma.empresa.findFirst({
      where: { estaActivo: 1, correoCorporativo: { equals: correo, mode: 'insensitive' } },
      select: { id: true, rubro: true, nombre: true },
    });
    if (empresaMismoCorreo && empresaMismoCorreo.rubro !== 'Foro')
      throw new BadRequestException(`El correo ${correo} ya está registrado como correo de la empresa "${empresaMismoCorreo.nombre}". Usa tu correo personal para inscribirte en el foro.`);

    const creado = await this.prisma.$transaction(async (tx) => {
      const empresa = empresaMismoCorreo
        ? await tx.empresa.update({
            where: { id: empresaMismoCorreo.id },
            data: { nombre: nombreEmpresa, telefonoWhatsapp: telefono, creado_modificado_fecha: new Date() },
          })
        : await tx.empresa.create({
            data: {
              ciudad_id: ciudad.id, nombre: nombreEmpresa, rubro: 'Foro', telefonoWhatsapp: telefono,
              correoCorporativo: correo, estaActivo: 1,
            },
          });
      const yaEnEvento = await tx.empresaevento.findFirst({ where: { empresa_id: empresa.id, evento_id: eventoId, estaActivo: 1 }, select: { id: true } });
      if (yaEnEvento) throw new BadRequestException('Este correo ya está inscrito en el evento actual.');
      const ee = await tx.empresaevento.create({
        data: {
          empresa_id: empresa.id, evento_id: eventoId, paquete_id: datos.paqueteId ?? null,
          tipoParticipacion: datos.tipoParticipacion || 'PRESENCIAL',
          estadoHabilitacionAcceso: pendiente ? 'NO_HABILITADO' : 'HABILITADO',
          estadoVerificacionPago: pendiente ? 'PENDIENTE' : 'COMPLETADO',
          montoPagado: datos.costo ?? null,
          fechaHoraEnvioComprobante: pendiente ? new Date() : null,
          numeroParticipantes: 1, estaActivo: 1,
        },
      });
      if (pendiente && datos.urlComprobante) {
        await tx.empresaeventocomprobantes.create({
          data: { empresaEvento_id: ee.id, urlComprobantePagoInscripcion: datos.urlComprobante, estaActivo: 1 },
        });
      }
      const usuario = existenteGlobal
        ? await tx.usuario.update({
            where: { id: existenteGlobal.id },
            data: { estaActivo: 1, creadoModificadoFecha: new Date() },
          })
        : await tx.usuario.create({
            data: {
              nombres, apellidoPaterno, apellidoMaterno, correo, telefono, contrasenia: hash,
              urlFotoPerfil: '', rolEvento: 'FORO', evento_id: eventoId, estaActivo: 1,
            },
          });
      const eu = await tx.empresa_usuario.create({
        data: {
          empresa_id: empresa.id, empresaevento_id: ee.id, usuario_id: usuario.id,
          cargo: cargo || '', esResponsable: 1, estaActivo: 1,
        },
      });
      return { empresa, ee, usuario, eu, reutilizado: !!existenteGlobal };
    });

    // Habilitado directo (alta del admin): se envía la contraseña ya mismo,
    // porque la cuenta funciona de inmediato. Pendiente de pago: se avisa que
    // se recibió el registro y se envía un enlace de seguimiento; la
    // contraseña real llega recién al aprobar (mismo flujo que una empresa).
    let correoEnviado = true;
    try {
      const transporter = nodemailer.createTransport({ service: 'gmail', auth: { user: process.env.MAIL_USER, pass: process.env.MAIL_PASS } });
      const baseUrl = (process.env.WEB_URL || 'http://localhost:3000').replace(/\/$/, '');
      if (pendiente) {
        const trackingUrl = `${baseUrl}/seguimiento?ee=${creado.ee.id}&t=${this.seguimientoToken(creado.ee.id)}`;
        await transporter.sendMail({
          from: process.env.MAIL_FROM || process.env.MAIL_USER,
          to: correo,
          attachments: this.adjuntoLogoCorreo(),
          subject: 'Registro de Foro recibido',
          html: `${this.cabeceraCorreo()}<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#1f2937">
            <h2 style="color:#449D3A">Hola, ${nombres}</h2>
            <p>Recibimos tu registro de Foro y tu comprobante de pago. Nuestro equipo lo verificará y te avisaremos por correo cuando tu cuenta esté habilitada.</p>
            <p><a href="${trackingUrl}" style="display:inline-block;background:#449D3A;color:#fff;text-decoration:none;font-weight:700;padding:12px 24px;border-radius:10px;font-size:14px">Ver estado de mi registro</a></p>
          </div>`,
        });
      } else {
        await transporter.sendMail({
          from: process.env.MAIL_FROM || process.env.MAIL_USER,
          to: correo,
          attachments: this.adjuntoLogoCorreo(),
          subject: 'Tu acceso al evento',
          html: `${this.cabeceraCorreo()}<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#1f2937">
            <h2 style="color:#449D3A">Hola, ${nombres}</h2>
            <p>Ya tienes acceso a la plataforma del evento con tu inscripción de Foro.</p>
            ${creado.reutilizado
              ? `<p>Ya tenías una cuenta con este correo: usa tu <b>contraseña habitual</b> para ingresar.</p>`
              : `<div style="padding:18px;background:#f0fdf4;border-radius:12px"><b>Correo:</b> ${correo}<br/><b>Contraseña temporal:</b> ${pwd}</div>`}
            <p><a href="${baseUrl}/auth/login">Ingresar a la plataforma</a></p>
          </div>`,
        });
      }
    } catch { correoEnviado = false; }

    return { ...creado, correoEnviado };
  }

  private seguimientoToken(eeId: number): string {
    const secret = process.env.JWT_SECRET || 'development-only-change-me';
    return createHmac('sha256', secret).update(`seguimiento-${eeId}`).digest('hex');
  }

  // Autorregistro público del foro: datos personales + comprobante de pago,
  // igual que el registro de empresa. Queda pendiente de verificación y el
  // admin la aprueba desde Pagos (admin/pagos/:id/aprobar ya genera la
  // credencial QR y envía las credenciales de acceso).
  @Post('public/registro-foro')
  async registroPublicoForo(@Body() body: any) {
    const evento = await this.prisma.evento.findFirst({ where: { esPrincipal: 1, estaActivo: { not: 0 } } });
    if (!evento) throw new BadRequestException('No hay un evento activo.');
    const ahora = new Date();
    if (evento.fechaInicioSolicitudes && ahora < new Date(evento.fechaInicioSolicitudes)) {
      throw new BadRequestException(
        `Las inscripciones abren el ${new Date(evento.fechaInicioSolicitudes).toLocaleString('es-BO', { timeZone: EVENT_TIME_ZONE })}`,
      );
    }
    if (evento.fechaFinSolicitudes && ahora > new Date(evento.fechaFinSolicitudes)) {
      throw new BadRequestException(
        `El período de inscripción cerró el ${new Date(evento.fechaFinSolicitudes).toLocaleString('es-BO', { timeZone: EVENT_TIME_ZONE })}`,
      );
    }

    const errForo = errorNombrePersona(body.nombres, 'Tus nombres')
      || errorNombrePersona(body.apellidoPaterno, 'Tus apellidos')
      || errorCorreo(body.correo, 'Tu correo')
      || errorTelefono(body.telefono, 'Tu teléfono')
      || errorCargo(body.profesion, 'La profesión u ocupación', false)
      // La institución pasa a ser el nombre de la "empresa" del foro (55 caracteres).
      || errorCargo(body.institucion, 'La institución u organización', true, 55);
    if (errForo) throw new BadRequestException(errForo);
    const nombres = this.texto(body.nombres, 65, 'Nombres')!;
    const apellidoPaterno = this.texto(body.apellidoPaterno, 65, 'Apellidos')!;
    const profesion = this.texto(body.profesion, 55, 'Profesión/ocupación', false);
    const institucion = this.texto(body.institucion, 55, 'Institución')!;
    const correo = String(body.correo ?? '').trim().toLowerCase();
    const telefono = String(body.telefono ?? '').trim();
    const urlComprobante = this.texto(body?.comprobante?.urlComprobante, 505, 'Comprobante de pago', false);
    if (!urlComprobante) throw new BadRequestException('Debes subir tu comprobante de pago para completar el registro.');

    let paquete: { id: number; costo: any; tipoParticipacion: string } | null = null;
    if (body.paquete_id) {
      paquete = await this.prisma.paquete.findFirst({
        where: { id: Number(body.paquete_id), evento_id: evento.id, estaActivo: 1, tipoPaquete: 'FORO' },
        select: { id: true, costo: true, tipoParticipacion: true },
      });
      if (!paquete) throw new BadRequestException('El paquete seleccionado no es un paquete de tipo Foro.');
    }

    const creado = await this.crearUsuarioForo({
      eventoId: evento.id, nombres, apellidoPaterno, apellidoMaterno: null, correo, telefono,
      cargo: profesion, institucionNombre: institucion, pendiente: true, urlComprobante,
      paqueteId: paquete?.id ?? null, tipoParticipacion: paquete?.tipoParticipacion ?? null,
      costo: paquete ? Number(paquete.costo) : null,
    });
    return { id: creado.usuario.id, nombres, correo };
  }

  @Put('admin/foro-usuarios/:id')
  async editarForoUsuario(@Param('id') id: string, @Body() body: any) {
    const usuario = await this.prisma.usuario.findFirst({ where: { id: Number(id), rolEvento: 'FORO', estaActivo: 1 } });
    if (!usuario) throw new BadRequestException('El usuario de foro no existe.');
    const errForo = errorNombrePersona(body.nombres, 'Los nombres')
      || errorNombrePersona(body.apellidoPaterno, 'El apellido paterno')
      || errorNombrePersona(body.apellidoMaterno, 'El apellido materno', false)
      || errorTelefono(body.telefono);
    if (errForo) throw new BadRequestException(errForo);
    const nombres = this.texto(body.nombres, 65, 'Nombres')!;
    const apellidoPaterno = this.texto(body.apellidoPaterno, 65, 'Apellido paterno')!;
    const apellidoMaterno = this.texto(body.apellidoMaterno, 65, 'Apellido materno', false);
    const telefono = String(body.telefono ?? '').trim();
    await this.prisma.usuario.update({
      where: { id: usuario.id },
      data: { nombres, apellidoPaterno, apellidoMaterno, telefono, creadoModificadoFecha: new Date() },
    });
    if (body.cargo !== undefined) {
      const cargo = this.texto(body.cargo, 55, 'Cargo', false);
      const errCargo = errorCargo(cargo, 'El cargo', false);
      if (errCargo) throw new BadRequestException(errCargo);
      await this.prisma.empresa_usuario.updateMany({ where: { usuario_id: usuario.id, estaActivo: 1 }, data: { cargo: cargo || '' } });
    }
    return { ok: true };
  }

  @Delete('admin/foro-usuarios/:id')
  async eliminarForoUsuario(@Param('id') id: string) {
    const usuarioId = Number(id);
    const usuario = await this.prisma.usuario.findFirst({ where: { id: usuarioId, rolEvento: 'FORO', estaActivo: 1 } });
    if (!usuario) throw new BadRequestException('El usuario de foro no existe.');
    const eu = await this.prisma.empresa_usuario.findFirst({ where: { usuario_id: usuarioId, estaActivo: 1 } });
    await this.prisma.usuario.update({ where: { id: usuarioId }, data: { estaActivo: 0 } });
    if (eu) {
      await this.prisma.empresa_usuario.update({ where: { id: eu.id }, data: { estaActivo: 0 } });
      await this.prisma.empresaevento.update({ where: { id: eu.empresaevento_id }, data: { estaActivo: 0 } });
    }
    return { ok: true };
  }

  // Credencial pública de una persona del auspiciador (la abre quien escanea).
  @Get('public/credencial-auspiciador/:id')
  async credencialAuspiciador(@Param('id') id: string, @Query('t') token: string) {
    const personaId = Number(id);
    if (!personaId) throw new BadRequestException('Credencial inválida');
    if (!token || token !== this.tokenAuspiciador(personaId))
      throw new BadRequestException('Credencial inválida o alterada');

    const persona = await this.prisma.auspiciadorpersona.findUnique({
      where: { id: personaId },
      include: { auspiciador: { include: { evento: { select: { id: true, nombre: true, edicion: true, ciudadEvento: true, paisEvento: true } } } } },
    });
    if (!persona || persona.estaActivo === 0 || persona.auspiciador.estaActivo === 0)
      throw new BadRequestException('Credencial no vigente');

    return {
      tipo: 'AUSPICIADOR',
      nombreCompleto: persona.nombreCompleto,
      cargo: persona.cargo,
      empresa: persona.auspiciador.nombreEmpresa,
      evento: persona.auspiciador.evento.nombre,
      edicion: persona.auspiciador.evento.edicion,
      lugar: [persona.auspiciador.evento.ciudadEvento, persona.auspiciador.evento.paisEvento].filter(Boolean).join(', '),
      habilitado: true,
    };
  }

  @Get('tecnico/credenciales-auspiciador/verificar')
  async verificarCredencialAuspiciador(
    @Query('personaId') personaId: string, @Query('token') token: string, @Req() req: any,
  ) {
    const id = Number(personaId);
    const data: any = await this.credencialAuspiciador(String(id), token);
    const persona = await this.prisma.auspiciadorpersona.findUnique({
      where: { id }, include: { auspiciador: { include: { evento: true } } },
    });
    if (!persona || (req.user?.eventoId && persona.auspiciador.evento_id !== req.user.eventoId))
      throw new BadRequestException('La credencial no corresponde al evento del técnico autenticado.');
    const { diasEvento } = this.contextoAsistenciaEvento(persona.auspiciador.evento);
    const [usosTotal, ultima] = await Promise.all([
      this.prisma.asistenciaauspiciador.count({
        where: { evento_id: persona.auspiciador.evento_id, auspiciadorpersona_id: id, estaActivo: 1 },
      }),
      this.prisma.asistenciaauspiciador.findFirst({
        where: { evento_id: persona.auspiciador.evento_id, auspiciadorpersona_id: id, estaActivo: 1 },
        orderBy: { fechaHoraAsistencia: 'desc' }, select: { id: true, fechaHoraAsistencia: true },
      }),
    ]);
    return {
      ...data,
      personaId: id,
      asistencia: {
        registrada: usosTotal >= diasEvento,
        usosTotal,
        usosRestantes: Math.max(0, diasEvento - usosTotal),
        limiteEvento: diasEvento,
        ...(ultima ?? {}),
      },
    };
  }

  @Post('tecnico/asistencias-auspiciadores')
  async registrarAsistenciaAuspiciador(
    @Body() body: { personaId: number; token: string }, @Req() req: any,
  ) {
    const personaId = Number(body.personaId);
    if (!personaId || !body.token || body.token !== this.tokenAuspiciador(personaId))
      throw new BadRequestException('El código QR del auspiciador no es válido.');
    const tecnicoId = Number(req.user?.sub);
    const persona = await this.prisma.auspiciadorpersona.findFirst({
      where: { id: personaId, estaActivo: 1, auspiciador: { estaActivo: 1 } },
      include: { auspiciador: { include: { evento: true } } },
    });
    if (!persona) throw new BadRequestException('La credencial del auspiciador no está vigente.');
    if (req.user?.eventoId && persona.auspiciador.evento_id !== req.user.eventoId)
      throw new BadRequestException('La credencial pertenece a otro evento.');
    const { fechaAsistencia, diasEvento } = this.contextoAsistenciaEvento(persona.auspiciador.evento);
    const resultado = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRawUnsafe('SELECT 1 AS locked FROM pg_advisory_xact_lock($1, $2)', persona.auspiciador.evento_id, -personaId);
      // Ventana corta: solo absorbe un lector QR disparando el mismo
      // resultado dos veces en la misma pulsación, no un segundo escaneo
      // legítimo minutos u horas después (p. ej. al día siguiente).
      const registroReciente = await tx.asistenciaauspiciador.findFirst({
        where: {
          evento_id: persona.auspiciador.evento_id, auspiciadorpersona_id: personaId,
          estaActivo: 1, fechaHoraAsistencia: { gte: new Date(Date.now() - 5_000) },
        },
        orderBy: [{ fechaHoraAsistencia: 'desc' }, { id: 'desc' }],
      });
      if (registroReciente) {
        const usosTotal = await tx.asistenciaauspiciador.count({
          where: { evento_id: persona.auspiciador.evento_id, auspiciadorpersona_id: personaId, estaActivo: 1 },
        });
        return { asistencia: registroReciente, usosTotal, duplicada: true };
      }
      // El límite es el total de usos para todo el evento (uno por cada día
      // que dura), no un cupo que se reinicia cada día.
      const usosTotal = await tx.asistenciaauspiciador.count({
        where: { evento_id: persona.auspiciador.evento_id, auspiciadorpersona_id: personaId, estaActivo: 1 },
      });
      if (usosTotal >= diasEvento)
        throw new BadRequestException(`Esta credencial ya utilizó sus ${diasEvento} registro(s) de asistencia para este evento.`);
      const asistencia = await tx.asistenciaauspiciador.create({
        data: {
          evento_id: persona.auspiciador.evento_id, auspiciadorpersona_id: personaId,
          tecnico_id: tecnicoId, fechaAsistencia, numeroUso: usosTotal + 1,
        },
      });
      return { asistencia, usosTotal: usosTotal + 1, duplicada: false };
    });
    return {
      ok: true, yaRegistrada: resultado.duplicada, fechaHoraAsistencia: resultado.asistencia.fechaHoraAsistencia,
      usosTotal: resultado.usosTotal,
      usosRestantes: Math.max(0, diasEvento - resultado.usosTotal),
      limiteEvento: diasEvento,
      participante: { nombre: persona.nombreCompleto, empresa: persona.auspiciador.nombreEmpresa, cargo: persona.cargo },
      lugar: [persona.auspiciador.evento.ciudadEvento, persona.auspiciador.evento.paisEvento].filter(Boolean).join(', '),
    };
  }

  @Get('tecnico/asistencias-auspiciadores')
  async listarAsistenciasAuspiciadores(@Req() req: any) {
    return this.prisma.asistenciaauspiciador.findMany({
      where: { evento_id: req.user?.eventoId, estaActivo: 1 },
      orderBy: { fechaHoraAsistencia: 'desc' }, take: 200,
      include: {
        evento: { select: { ciudadEvento: true, paisEvento: true } },
        auspiciadorpersona: { include: { auspiciador: { select: { nombreEmpresa: true } } } },
      },
    });
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // REPOSITORIO DE FOTOGRAFÍAS
  // ═══════════════════════════════════════════════════════════════════════════

  // Fotos seleccionadas por un admin/técnico para el landing público (visibleLanding=1).
  @Get('public/galeria')
  async galeriaPublica(@Query('limit') limit?: string) {
    const eventoId = await this.eventoPrincipalId();
    const take = Math.min(Number(limit) || 60, 200);
    return this.prisma.fotoevento.findMany({
      where: { evento_id: eventoId, estaActivo: 1, visibleLanding: 1 },
      orderBy: { fechaCreacion: 'desc' },
      take,
      select: { id: true, urlFoto: true, descripcion: true, autorNombre: true, fechaCreacion: true },
    });
  }

  @Get('galeria')
  async galeriaPrivada(@Req() req: any, @Query('limit') limit?: string) {
    const eventoId = await this.eventoPrincipalId();
    const take = Math.min(Number(limit) || 60, 200);
    const esStaff = ['ADMINISTRADOR', 'TECNICO', 'TECNICO_EVENTOS'].includes(req.user?.role);
    // Un participante (empresa o foro) solo ve las fotos que él mismo subió;
    // solo el staff necesita ver las de todos (moderación, descarga masiva, landing).
    const filtroAutor = esStaff ? {} : {
      OR: [
        { usuario_id: req.user?.sub },
        ...(req.user?.euIds?.length ? [{ empresa_usuario_id: { in: req.user.euIds } }] : []),
      ],
    };
    return this.prisma.fotoevento.findMany({
      where: { evento_id: eventoId, estaActivo: 1, ...filtroAutor },
      orderBy: { fechaCreacion: 'desc' },
      take,
    });
  }

  @Post('galeria')
  async subirFoto(@Body() body: any, @Req() req: any) {
    const eventoId = await this.eventoPrincipalId();
    const urlFoto = this.texto(body.urlFoto, 505, 'Fotografía')!;
    if (!this.esUrlSubidaValida(urlFoto, req))
      throw new BadRequestException('La fotografía debe subirse desde el dispositivo.');

    const empresaUsuarioId = body.empresa_usuario_id ? Number(body.empresa_usuario_id) : null;
    const usuarioId = body.usuario_id ? Number(body.usuario_id) : null;
    let autorNombre = '';
    if (!empresaUsuarioId && !usuarioId)
      throw new BadRequestException('No se pudo identificar quién sube la foto.');

    // Solo participantes habilitados pueden alimentar el repositorio.
    if (empresaUsuarioId) {
      const eu = await this.prisma.empresa_usuario.findUnique({
        where: { id: empresaUsuarioId },
        include: {
          empresaevento: { select: { estadoHabilitacionAcceso: true, evento_id: true } },
          usuario: { select: { nombres: true, apellidoPaterno: true } },
        },
      });
      if (!eu || eu.estaActivo === 0 || eu.empresaevento.evento_id !== eventoId)
        throw new BadRequestException('Participante no válido para este evento.');
      if (eu.empresaevento.estadoHabilitacionAcceso !== 'HABILITADO')
        throw new BadRequestException('Tu empresa aún no está habilitada para subir fotos.');
      // Prioriza el nombre con el que se inscribió en ESTE evento
      // (nombresEvento/apellidoPaternoEvento); si no lo tiene, usa el nombre
      // global de la cuenta como respaldo. Evita mostrar el nombre de una
      // inscripción de un evento anterior.
      const nombres = eu.nombresEvento || eu.usuario.nombres || '';
      const apellido = eu.apellidoPaternoEvento || eu.usuario.apellidoPaterno || '';
      autorNombre = `${nombres} ${apellido}`.trim();
    }

    if (!empresaUsuarioId) {
      if (Number(usuarioId) !== Number(req.user?.sub)) throw new BadRequestException('Usuario no autorizado.');
      const autor = await this.prisma.usuario.findUnique({ where: { id: Number(usuarioId) }, select: { nombres: true, apellidoPaterno: true } });
      autorNombre = `${autor?.nombres || ''} ${autor?.apellidoPaterno || ''}`.trim();
    }
    return this.prisma.fotoevento.create({
      data: {
        evento_id: eventoId,
        empresa_usuario_id: empresaUsuarioId,
        usuario_id: usuarioId,
        autorNombre: this.texto(autorNombre, 155, 'Autor')!,
        urlFoto,
        descripcion: this.texto(body.descripcion, 305, 'Descripción', false),
      },
    });
  }

  // Solo staff: descarga todas las fotos activas del evento en un .zip.
  @Get('galeria/descargar-todas')
  async descargarTodasLasFotos(@Req() req: any, @Res() res: Response) {
    const staff = ['ADMINISTRADOR', 'TECNICO', 'TECNICO_EVENTOS'].includes(req.user?.role);
    if (!staff) throw new ForbiddenException('Solo un administrador o técnico puede descargar todas las fotos.');

    const eventoId = await this.eventoPrincipalId();
    const fotos = await this.prisma.fotoevento.findMany({
      where: { evento_id: eventoId, estaActivo: 1, visibleLanding: 1 },
      orderBy: { fechaCreacion: 'asc' },
    });
    if (!fotos.length) throw new BadRequestException('No hay fotos del landing para descargar.');

    for (const f of fotos) {
      try {
        const url = new URL(f.urlFoto);
        const nombre = decodeURIComponent(url.pathname.slice('/uploads/'.length));
        if (!url.pathname.startsWith('/uploads/') || !/^[a-zA-Z0-9_.-]+$/.test(nombre) ||
            !existsSync(join(process.cwd(), 'uploads', nombre))) throw new Error();
      } catch { throw new BadRequestException('Una foto no está disponible. No se generó una descarga incompleta.'); }
    }
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="galeria-evento.zip"');

    const archive = new ZipArchive({ zlib: { level: 6 } });
    archive.on('error', (error) => res.destroy(error));
    res.on('close', () => { if (!res.writableFinished) archive.abort(); });
    archive.pipe(res);

    const nombresUsados = new Set<string>();
    for (const f of fotos) {
      try {
        const url = new URL(f.urlFoto);
        if (!url.pathname.startsWith('/uploads/')) continue;
        const nombreArchivo = decodeURIComponent(url.pathname.slice('/uploads/'.length));
        const rutaLocal = join(process.cwd(), 'uploads', nombreArchivo);
        if (!existsSync(rutaLocal)) continue;
        const ext = extname(nombreArchivo) || '.jpg';
        const base = (f.autorNombre || 'foto').replace(/[^\w\- ]/g, '').trim().replace(/\s+/g, '_') || 'foto';
        let nombreEnZip = `${base}_${f.id}${ext}`;
        let n = 1;
        while (nombresUsados.has(nombreEnZip)) nombreEnZip = `${base}_${f.id}_${n++}${ext}`;
        nombresUsados.add(nombreEnZip);
        archive.file(rutaLocal, { name: nombreEnZip });
      } catch { /* se omite esa foto y se sigue con el resto */ }
    }
    await archive.finalize();
  }

  // Borra el autor su propia foto, o el staff cualquiera (moderación).
  @Delete('galeria/:id')
  async eliminarFoto(@Param('id') id: string, @Req() req: any, @Query('empresa_usuario_id') euId?: string) {
    const foto = await this.prisma.fotoevento.findUnique({ where: { id: Number(id) } });
    if (!foto || foto.estaActivo === 0) throw new BadRequestException('La foto ya no existe.');

    const staff = ['ADMINISTRADOR', 'TECNICO', 'TECNICO_EVENTOS'].includes(req.user?.role);
    if (!staff && (!euId || foto.empresa_usuario_id !== Number(euId)))
      throw new BadRequestException('Solo puedes eliminar las fotos que tú subiste.');

    await this.prisma.fotoevento.update({ where: { id: foto.id }, data: { estaActivo: 0 } });
    return { ok: true };
  }

  // Solo staff: selecciona/quita una foto del landing público.
  @Put('galeria/:id/landing')
  async marcarFotoLanding(@Param('id') id: string, @Body() body: { visible?: boolean | number }, @Req() req: any) {
    const staff = ['ADMINISTRADOR', 'TECNICO', 'TECNICO_EVENTOS'].includes(req.user?.role);
    if (!staff) throw new BadRequestException('Solo un administrador o técnico puede seleccionar fotos para el landing.');

    const foto = await this.prisma.fotoevento.findUnique({ where: { id: Number(id) } });
    if (!foto || foto.estaActivo === 0) throw new BadRequestException('La foto ya no existe.');

    const visibleLanding = body?.visible ? 1 : 0;
    return this.prisma.fotoevento.update({ where: { id: foto.id }, data: { visibleLanding } });
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // CRONOGRAMA EN VIVO
  // ═══════════════════════════════════════════════════════════════════════════

  // Devuelve la agenda del día con lo que está pasando ahora mismo.
  @Get('public/cronograma-vivo')
  async cronogramaVivo(@Query('eeId') eeId?: string) {
    const evento = await this.prisma.evento.findFirst({
      where: { esPrincipal: 1, estaActivo: { not: 0 } },
      select: { id: true },
    });
    if (!evento) throw new BadRequestException('No hay un evento principal activo.');
    const eventoId = evento.id;
    // Se muestran TODOS los eventos del programa activos del evento, sin
    // filtrar por si su fecha cae dentro del rango fechaInicioEvento–
    // fechaFinEvento: admin/técnico deben poder llevar al cronograma en vivo
    // cualquier actividad que hayan registrado, tenga la fecha que tenga.
    const actividades = await this.prisma.actividadprograma.findMany({
      // estadoActividad 'Inactivo' es la forma de retirar una actividad del
      // programa sin borrarla: no debe salir en el cronograma en vivo.
      where: { evento_id: eventoId, estaActivo: 1, estadoActividad: { not: 'Inactivo' } },
      orderBy: [{ fechaActividad: 'asc' }, { horaInicioActividad: 'asc' }],
      select: {
        id: true, nombreActividad: true, descripcionActividad: true, tipoActividad: true,
        nombreSalaEspacio: true, fechaActividad: true,
        horaInicioActividad: true, horaFinActividad: true,
        nombreCompletoPilaExpositor: true, organizacionDelExpositor: true,
        urlImagenBannerActividad: true, linkReunionVirtual: true,
        direccion_texto: true, ubicacionGoogleMapsPresencial: true,
        estadoEnVivo: true, notaEnVivo: true, horaInicioReal: true, horaFinReal: true,
        anuncios: { where: { estaActivo: 1 }, orderBy: { fechaCreacion: 'desc' }, take: 10,
          select: { id: true, mensaje: true, fechaCreacion: true, usuario: { select: { nombres: true, apellidoPaterno: true } } } },
      },
    });
    return {
      // El cliente refresca contra este sello para saber si algo cambió.
      actualizadoEn: new Date().toISOString(),
      enVivo: actividades.filter((a) => a.estadoEnVivo === 'EN_VIVO').map((a) => a.id),
      actividades: await Promise.all(actividades.map(async (a) => ({ ...a,
        suscrito: eeId ? !!(await this.prisma.suscripcionactividad.findFirst({ where: { actividad_id: a.id, empresaevento_id: Number(eeId), estaActivo: 1 }, select: { id: true } })) : false,
      }))),
    };
  }

  @Put('empresa/cronograma-vivo/:id/suscripcion')
  async suscribirActividad(@Param('id') id: string, @Body() body: any) {
    const actividadId = Number(id), eeId = Number(body.eeId);
    const actividad = await this.prisma.actividadprograma.findFirst({ where: { id: actividadId, estaActivo: 1 } });
    const ee = await this.prisma.empresaevento.findFirst({ where: { id: eeId, estaActivo: 1 } });
    if (!actividad || !ee || actividad.evento_id !== ee.evento_id) throw new BadRequestException('Actividad o empresa no válidas para este evento.');
    const estaActivo = body.suscrito === false ? 0 : 1;
    // Solo se puede suscribir a una actividad que todavía no empezó; darse de
    // baja siempre está permitido, sin importar el estado.
    if (estaActivo === 1 && actividad.estadoEnVivo !== 'PENDIENTE')
      throw new BadRequestException('Solo puedes suscribirte a actividades programadas que todavía no comenzaron.');
    return this.prisma.suscripcionactividad.upsert({
      where: { actividad_id_empresaevento_id: { actividad_id: actividadId, empresaevento_id: eeId } },
      create: { actividad_id: actividadId, empresaevento_id: eeId, estaActivo },
      update: { estaActivo },
    });
  }

  @Post('staff/cronograma-vivo/:id/anuncios')
  async crearAnuncioActividad(@Param('id') id: string, @Body() body: any) {
    const actividadId = Number(id), usuarioId = Number(body.usuarioId);
    const mensaje = this.texto(body.mensaje, 500, 'Anuncio')!;
    const actividad = await this.prisma.actividadprograma.findFirst({ where: { id: actividadId, estaActivo: 1 } });
    const usuario = await this.prisma.usuario.findFirst({ where: { id: usuarioId, estaActivo: 1, rolEvento: { in: ['ADMINISTRADOR', 'TECNICO', 'TECNICO_EVENTOS'] } } });
    const eventoId = await this.eventoPrincipalId();
    if (!actividad || !usuario || actividad.evento_id !== eventoId) throw new BadRequestException('No tienes acceso a esta actividad.');
    const anuncio = await this.prisma.anuncioactividad.create({ data: { actividad_id: actividadId, usuario_id: usuarioId, mensaje } });
    const subs = await this.prisma.suscripcionactividad.findMany({ where: { actividad_id: actividadId, estaActivo: 1 }, select: { empresaevento_id: true } });
    if (subs.length) await this.prisma.notificacion.createMany({ data: subs.map((s) => ({
      empresaevento_id: s.empresaevento_id, tituloNotificacion: `Aviso: ${actividad.nombreActividad}`,
      mensajeNotificacion: mensaje, tipoNotificacion: 'evento:anuncio', referenciaId: actividadId,
      referenciaNombreTabla: 'actividadprograma', haSidoLeida: 0, estaActivo: 1,
    })) });
    await Promise.all(subs.map(s=>this.push.enviar(s.empresaevento_id,"evento:anuncio",{titulo:"Aviso: "+actividad.nombreActividad,mensaje,referenciaId:actividadId})));
    await this.push.enviar("foro","evento:anuncio",{titulo:"Aviso: "+actividad.nombreActividad,mensaje,referenciaId:actividadId});
    return anuncio;
  }

  @Delete('staff/cronograma-vivo/anuncios/:id')
  async eliminarAnuncioActividad(@Param('id') id: string, @Query('usuarioId') usuarioId: string) {
    const usuario = await this.prisma.usuario.findFirst({ where: { id: Number(usuarioId), estaActivo: 1, rolEvento: { in: ['ADMINISTRADOR', 'TECNICO', 'TECNICO_EVENTOS'] } } });
    const anuncio = await this.prisma.anuncioactividad.findUnique({ where: { id: Number(id) }, include: { actividad: true } });
    const eventoId = await this.eventoPrincipalId();
    if (!usuario || !anuncio || anuncio.actividad.evento_id !== eventoId) throw new BadRequestException('Anuncio no encontrado.');
    return this.prisma.anuncioactividad.update({ where: { id: anuncio.id }, data: { estaActivo: 0 } });
  }

  // Admin y técnicos mueven el cronograma durante el evento.
  @Put('staff/cronograma-vivo/:id')
  async cambiarEstadoEnVivo(@Param('id') id: string, @Body() body: any) {
    const estado = String(body.estadoEnVivo ?? '').toUpperCase();
    if (!['PENDIENTE', 'EN_VIVO', 'FINALIZADA'].includes(estado))
      throw new BadRequestException('Estado inválido. Usa PENDIENTE, EN_VIVO o FINALIZADA.');

    const actividadId = Number(id);
    const actividad = await this.prisma.actividadprograma.findUnique({ where: { id: actividadId } });
    if (!actividad || actividad.estaActivo === 0 || actividad.estadoActividad === 'Inactivo')
      throw new BadRequestException('Actividad no encontrada.');

    const ahora = new Date();
    const data: any = {
      estadoEnVivo: estado,
      notaEnVivo: this.texto(body.notaEnVivo, 305, 'Nota', false),
      // El staff tomó el control: el sistema ya no la pone en vivo por horario.
      enVivoManual: 1,
      creadoModificadoFecha: ahora,
    };
    // Se sella la hora real solo la primera vez que entra/sale de vivo.
    if (estado === 'EN_VIVO' && !actividad.horaInicioReal) data.horaInicioReal = ahora;
    if (estado === 'FINALIZADA' && !actividad.horaFinReal) data.horaFinReal = ahora;

    await this.prisma.actividadprograma.update({ where: { id: actividadId }, data });
    if (estado === 'EN_VIVO' && actividad.estadoEnVivo !== 'EN_VIVO')
      await this.avisarSuscritos(actividad, 'evento:inicio', 'Ya inició: ' + actividad.nombreActividad, 'La actividad a la que te suscribiste acaba de comenzar.', false);
    return this.cronogramaVivo();
  }
}
