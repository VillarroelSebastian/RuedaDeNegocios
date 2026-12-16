import { Controller, Get, Post, Put, Delete, Body, Param, UnauthorizedException, ForbiddenException, BadRequestException, Query, OnModuleInit, Req, HttpException } from '@nestjs/common';
import { validarEvento } from './eventos/validar-evento.js';
import { AppService } from './app.service.js';
import { PrismaService } from './prisma/prisma.service.js';
import { NotificacionesGateway } from './notificaciones/notificaciones.gateway.js';
import * as bcrypt from 'bcrypt';
import * as nodemailer from 'nodemailer';
import * as QRCode from 'qrcode';
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes, createHmac, randomInt, createHash } from 'node:crypto';
import { JwtService } from '@nestjs/jwt';
import { MensajeriaService } from './mensajeria/mensajeria.service.js';
import { errorCargo, limpiarCargo } from './common/validar-cargo.js';
import { errorNombrePersona, errorCorreo, errorTelefono, errorNombreEmpresa } from './common/validar-persona.js';
import { errorTexto, errorEntero, errorUrl, minutosHora } from './common/validar-texto.js';

function createMailTransporter() {
  return nodemailer.createTransport({
    service: 'gmail',
    auth: { user: process.env.MAIL_USER, pass: process.env.MAIL_PASS },
  });
}

// Reglas compartidas del registro de empresas (mismas que web/móvil).
const REGEX_TEXTO_REGISTRO = /^[a-zA-ZÀ-ÿñÑ0-9\s.,&\-'()/]+$/;
const REGEX_NOMBRE_PERSONA = /^[a-zA-ZÀ-ÿñÑ\s'-]+$/;
const REGEX_LUGAR = /^[a-zA-ZÀ-ÿñÑ\s.'-]+$/;
// Sitio web opcional: vacío → null; sin esquema se antepone https://;
// inválido → false.
function normalizarSitioWeb(valor: any): string | null | false {
  let t = String(valor ?? '').trim();
  if (!t) return null;
  if (!/^https?:\/\//i.test(t)) t = `https://${t}`;
  if (t.length > 300 || !/^https?:\/\/([a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}(?::\d{1,5})?(?:[/?#]\S*)?$/i.test(t)) return false;
  return t;
}

// Copia al correo corporativo de la empresa cuando es distinto de los destinatarios.
function ccCorporativo(corporativo: unknown, ...destinatarios: unknown[]): string | undefined {
  const corp = normalizarCorreo(corporativo as any);
  if (!corp || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(corp)) return undefined;
  return destinatarios.some((d) => normalizarCorreo(d as any) === corp) ? undefined : corp;
}

// c*****o@dominio.com — para indicar a qué correo llegará algo sin revelarlo entero.
function enmascararCorreo(correo: string): string {
  const [usuario, dominio] = String(correo || '').split('@');
  if (!usuario || !dominio) return '';
  const visible = usuario.length <= 2 ? usuario[0] : `${usuario[0]}${'*'.repeat(Math.min(6, usuario.length - 2))}${usuario[usuario.length - 1]}`;
  return `${visible}@${dominio}`;
}

// Intención de agendar: "agendar", "agendar una", "quiero una reunión", "nueva reunión"...
const MESA_AUTOMATICA = 'Cualquiera / Automática';
const RE_AGENDAR_REUNION = /\bagendar\b|\bagenda\s+(una\s+|otra\s+)?reunion|(programar|solicitar|pedir|crear|nueva|quiero|hacer|coordinar)\s+(una\s+|otra\s+)?reunion|reunion con\s+\S+/;

// Hora escrita por el usuario: "9", "15", "5:30", "3 pm", "a las 10", "15h", "15.30 hrs".
// Devuelve las horas posibles (9 → 9 y 21) y los minutos si los escribió.
function parsearHoraEscrita(msg: string): { horas: number[]; minutos: number | null; texto: string } | null {
  const limpio = msg.toLowerCase()
    .replace(/a\.?\s*m\.?/g, 'am').replace(/p\.?\s*m\.?/g, 'pm')
    .replace(/\b(a\s+las|a\s+la|las|la|hrs?|horas?|hs)\b/g, ' ')
    .replace(/\s+/g, ' ').trim();
  const m = limpio.match(/^(\d{1,2})(?:\s*[:.h]\s*(\d{2}))?\s*h?\s*(am|pm)?$/);
  if (!m) return null;
  const hh = Number(m[1]);
  const mm = m[2] != null ? Number(m[2]) : null;
  if (hh > 23 || (mm != null && mm > 59)) return null;
  let horas: number[];
  if (m[3] === 'pm') horas = [hh % 12 + 12];
  else if (m[3] === 'am') horas = [hh % 12];
  else horas = hh >= 1 && hh < 12 ? [hh, hh + 12] : [hh];
  return { horas, minutos: mm, texto: `${hh}:${String(mm ?? 0).padStart(2, '0')}${m[3] ? ` ${m[3]}` : ''}` };
}

function generarCodigo(): string {
  return Math.floor(100000 + Math.random() * 900000).toString();
}

function generarPasswordTemporal(): string {
  const chars = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  let pwd = '';
  for (let i = 0; i < 10; i++) pwd += chars.charAt(Math.floor(Math.random() * chars.length));
  return pwd;
}

const EMAIL_LOGO_CID = 'rueda-logo@ruedadenegocios';
const EMAIL_LOGO_HTML = `<div style="text-align:center;margin-bottom:18px"><img src="cid:${EMAIL_LOGO_CID}" alt="Rueda de Negocios" width="190" style="display:inline-block;max-width:190px;max-height:90px;object-fit:contain" /></div>`;
const EMAIL_LOGO_ATTACHMENTS = [{
  filename: 'rueda-de-negocios.png',
  path: join(process.cwd(), '..', 'web', 'public', 'assets', 'iconos', 'logo.png'),
  cid: EMAIL_LOGO_CID,
}];

function normalizarCorreo(valor: unknown): string {
  return String(valor ?? '').trim().toLowerCase();
}

function normalizarTelefono(valor: unknown): string {
  return String(valor ?? '').replace(/\D/g, '');
}

/** Lanza 400 con el primer error de la lista (los null se ignoran). */
function exigir(...errores: (string | null | undefined)[]) {
  const e = errores.find(Boolean);
  if (e) throw new BadRequestException(e);
}

/** Datos personales de un miembro del equipo (técnico / administrador). */
function validarPersonaStaff(body: any, conCorreo = true) {
  exigir(
    errorNombrePersona(body.nombres, 'El nombre'),
    errorNombrePersona(body.apellidoPaterno, 'El apellido paterno'),
    errorNombrePersona(body.apellidoMaterno, 'El apellido materno', false),
    conCorreo ? errorCorreo(body.correo) : null,
    errorTelefono(body.telefono),
  );
}

function validarPasswordSegura(valor: unknown): string {
  const password = String(valor ?? '');
  if (password.length < 6)
    throw new BadRequestException('La contraseña debe tener al menos 6 caracteres.');
  if (password.length > 64)
    throw new BadRequestException('La contraseña no puede superar 64 caracteres.');
  if (/\s/.test(password))
    throw new BadRequestException('La contraseña no puede contener espacios.');
  return password;
}

const EVENT_TIME_ZONE = 'America/La_Paz';
const VENTANA_INICIO_ANTICIPADO_MINUTOS = 10;
const ALERTA_URGENTE_ENLACE_COOLDOWN_MINUTOS = 2;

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

function horaMinutoBolivia(fecha: Date): { hora: number; minuto: number; hhmm: string } {
  const partes = new Intl.DateTimeFormat('en-GB', {
    timeZone: EVENT_TIME_ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(fecha);
  const hora = Number(partes.find((p) => p.type === 'hour')?.value ?? 0);
  const minuto = Number(partes.find((p) => p.type === 'minute')?.value ?? 0);
  return { hora, minuto, hhmm: `${String(hora).padStart(2, '0')}:${String(minuto).padStart(2, '0')}` };
}

@Controller()
export class AppController implements OnModuleInit {
  constructor(
    private readonly appService: AppService,
    private readonly prisma: PrismaService,
    private readonly notifGateway: NotificacionesGateway,
    private readonly jwt: JwtService,
    private readonly mensajeria: MensajeriaService = new MensajeriaService(prisma, notifGateway),
  ) {}

  // Notifica a una empresa: persiste en la tabla notificacion (historial/campanita)
  // y emite en tiempo real por Socket.IO. Nunca bloquea el flujo principal.
  private async notificar(
    eeId: number,
    tipo: string,
    titulo: string,
    mensaje: string,
    referenciaId = 0,
    referenciaTabla = '-',
  ) {
    try {
      if (!tipo.startsWith('mensaje')) await this.prisma.notificacion.create({
        data: {
          empresaevento_id: eeId,
          tituloNotificacion: titulo,
          mensajeNotificacion: mensaje,
          tipoNotificacion: tipo,
          referenciaId,
          referenciaNombreTabla: referenciaTabla,
          haSidoLeida: 0,
          estaActivo: 1,
        },
      });
    } catch (_) { /* la notificación en vivo sigue aunque falle la persistencia */ }
    this.notifGateway.emitirParaEe(eeId, tipo, { titulo, mensaje, referenciaId });
  }

  private async notificarUnaVez(
    eeId: number, tipo: string, titulo: string, mensaje: string, referenciaId: number,
  ) {
    const existe = await this.prisma.notificacion.findFirst({
      where: { empresaevento_id: eeId, tipoNotificacion: tipo, referenciaId, estaActivo: 1 },
      select: { id: true },
    });
    if (!existe) await this.notificar(eeId, tipo, titulo, mensaje, referenciaId, 'reunion');
  }

  private async notificarStaff(
    eventoId: number,
    tipo: string,
    titulo: string,
    mensaje: string,
    referenciaId: number,
    urgente = false,
    evitarDuplicadoMinutos = 0,
  ) {
    if (evitarDuplicadoMinutos > 0) {
      const desde = new Date(Date.now() - evitarDuplicadoMinutos * 60_000);
      const existente = await this.prisma.notificacionstaff.findFirst({
        where: {
          evento_id: eventoId,
          tipoNotificacion: tipo,
          referenciaId,
          estaActivo: 1,
          fechaCreacion: { gte: desde },
        },
      });
      if (existente) return;
    }
    if (!tipo.startsWith('mensaje')) await this.prisma.notificacionstaff.create({
      data: {
        evento_id: eventoId,
        tituloNotificacion: titulo,
        mensajeNotificacion: mensaje,
        tipoNotificacion: tipo,
        referenciaId,
        referenciaNombreTabla: 'reunion',
        urgente: urgente ? 1 : 0,
        estaActivo: 1,
      },
    });
    this.notifGateway.emitirParaEvento(eventoId, tipo, { titulo, mensaje, referenciaId, urgente }, true);
  }

  // A diferencia de notificarStaff (tablón compartido por todo el equipo),
  // esta va dirigida a un único usuario del staff (p.ej. el técnico asignado
  // a una mesa) y se guarda aparte para que nadie más la vea.
  private async notificarUsuarioStaff(
    usuarioId: number,
    tipo: string,
    titulo: string,
    mensaje: string,
    referenciaId: number,
    referenciaTabla: string,
  ) {
    try {
      await this.prisma.notificacionpersonal.create({
        data: {
          usuario_id: usuarioId,
          tituloNotificacion: titulo,
          mensajeNotificacion: mensaje,
          tipoNotificacion: tipo,
          referenciaId,
          referenciaNombreTabla: referenciaTabla,
          estaActivo: 1,
        },
      });
    } catch {}
    this.notifGateway.emitirParaUsuario(usuarioId, tipo, { titulo, mensaje, referenciaId });
  }

  private normalizarEnlaceReunion(valor: unknown, permitirVacio = true): string | null {
    const enlace = String(valor ?? '').trim();
    if (!enlace && permitirVacio) return null;
    if (!enlace) throw new BadRequestException('Debes ingresar el enlace de la reunión virtual.');
    if (enlace.length > 500) throw new BadRequestException('El enlace de la reunión es demasiado largo.');
    try {
      const url = new URL(enlace);
      if (url.protocol !== 'https:') throw new Error('protocol');
      return url.toString();
    } catch {
      throw new BadRequestException('El enlace debe ser una URL segura que comience con https://');
    }
  }

  private esConflictoAgenda(error: unknown): boolean {
    const err = error as any;
    const texto = `${err?.code ?? ''} ${err?.message ?? ''} ${err?.cause?.message ?? ''} ${err?.cause?.originalCode ?? ''}`;
    return texto.includes('23P01') || texto.includes('P2034') ||
      texto.includes('reunion_mesa_sin_solapamiento') || texto.includes('reservada');
  }

  private errorAgendaAmigable(error: unknown): never {
    if (this.esConflictoAgenda(error)) {
      throw new BadRequestException('La mesa o una de las empresas acaba de quedar ocupada en ese horario. Actualiza y elige otra opción.');
    }
    throw error;
  }

  // Base pública para construir URLs de archivos guardados en /uploads (mismo
  // criterio que ImagenesController: PUBLIC_URL en producción, localhost en dev).
  private uploadsBaseUrl(): string {
    return (process.env.PUBLIC_URL || `http://localhost:${process.env.PORT ?? 3334}`).replace(/\/$/, '');
  }

  // Prefijo legible derivado del nombre de la empresa: iniciales de las palabras
  // significativas (descartando sufijos societarios como SRL/SA/LTDA). Se combina
  // con el id para formar un código único por empresa (ej: "RB-EDS-0012").
  private slugCodigoEmpresa(nombre: string): string {
    const IGNORAR = ['SRL', 'SA', 'LTDA', 'SOCIEDAD', 'EMPRESA', 'COMPANIA', 'CIA', 'DE', 'DEL', 'LA', 'EL', 'Y'];
    const palabras = (nombre || '')
      .normalize('NFD').replace(/[̀-ͯ]/g, '') // quitar acentos
      .replace(/[^a-zA-Z0-9\s]/g, ' ')                  // solo alfanum + espacios
      .split(/\s+/)
      .filter(Boolean);
    const signif = palabras.filter((w) => !IGNORAR.includes(w.toUpperCase()));
    const fuente = signif.length ? signif : palabras;
    let iniciales = fuente.map((w) => w[0]).join('').toUpperCase().slice(0, 4);
    if (iniciales.length < 3) {
      iniciales = (fuente[0] ?? 'EMP').toUpperCase().replace(/[^A-Z0-9]/g, '').padEnd(3, 'X').slice(0, 3);
    }
    return iniciales || 'EMP';
  }

  private async asegurarCodigoEmpresa(empresaId: number, codigoActual: string | null, nombre?: string): Promise<string> {
    if (codigoActual) return codigoActual;
    let nom = nombre;
    if (nom === undefined) {
      const emp = await this.prisma.empresa.findUnique({ where: { id: empresaId }, select: { nombre: true } });
      nom = emp?.nombre ?? '';
    }
    const prefijo = this.slugCodigoEmpresa(nom);
    // El id ya garantiza unicidad; ante una colisión improbable se añade sufijo.
    let codigo = `RB-${prefijo}-${String(empresaId).padStart(4, '0')}`;
    let intento = 0;
    while (await this.prisma.empresa.findFirst({ where: { codigo, NOT: { id: empresaId } }, select: { id: true } })) {
      intento += 1;
      codigo = `RB-${prefijo}-${String(empresaId).padStart(4, '0')}-${intento}`;
    }
    await this.prisma.empresa.update({ where: { id: empresaId }, data: { codigo } });
    return codigo;
  }

  // Token estable y no adivinable para la página pública de credencial.
  // Deriva de euId + JWT_SECRET, así el enlace del QR no se puede enumerar.
  private credencialToken(euId: number): string {
    const secret = process.env.JWT_SECRET || 'rueda-cred-secret';
    return createHmac('sha256', secret).update(`credencial-${euId}`).digest('hex');
  }

  // Genera la credencial digital (QR) de un participante: un PNG guardado en
  // /uploads que codifica la URL de su credencial pública. Al escanearlo con la
  // cámara abre una página completa que verifica que la empresa está registrada.
  // Se usa en el correo de bienvenida y en "Mi Perfil" (con botón de descarga).
  private async generarCredencialQR(euId: number, _empresaCodigo: string, _nombreCompleto: string): Promise<string> {
    const webUrl = (process.env.WEB_URL || 'http://localhost:3000').replace(/\/$/, '');
    const contenido = `${webUrl}/credencial/${euId}?t=${this.credencialToken(euId)}`;
    const uploadsDir = join(process.cwd(), 'uploads');
    mkdirSync(uploadsDir, { recursive: true });
    const filename = `credencial-${euId}-${randomBytes(4).toString('hex')}.png`;
    const buffer = await QRCode.toBuffer(contenido, {
      width: 800,
      margin: 4,
      errorCorrectionLevel: 'H',
      color: { dark: '#000000', light: '#ffffff' },
    });
    writeFileSync(join(uploadsDir, filename), buffer);
    const url = `${this.uploadsBaseUrl()}/uploads/${filename}`;
    await this.prisma.empresa_usuario.update({ where: { id: euId }, data: { urlCredencialQR: url } });
    return url;
  }

  // Tope de participantes de una inscripción ya cargada (debe venir con
  // `paquete` y `evento` en el include). El paquete manda sobre el evento.
  private maxParticipantesDe(ee: any): number {
    const p = ee?.paquete;
    if (p) return Math.max(p.maxParticipantes ?? 0, p.credencialesIncluidas ?? 0);
    return ee?.evento?.maxParticipantesPorEmpresa ?? 5;
  }

  // Cuántos cupos extra se pueden comprar en UNA sola tanda: el mayor de los
  // QR de pago adicional que el administrador configuró en el evento (si puso
  // QR hasta 3 cupos, cada compra llega a 3). No hay tope sobre el total de
  // participantes: la empresa puede repetir compras. Sin QR no se puede comprar.
  private async maxCuposPorCompra(eventoId: number): Promise<number> {
    const reglas = await this.prisma.eventoreglaqr.findMany({
      where: { evento_id: eventoId, estadoActivo: 1 },
      select: { rangoHasta: true, urlQR: true },
    });
    return reglas.filter((r) => String(r.urlQR ?? '').trim()).reduce((max, r) => Math.max(max, Number(r.rangoHasta) || 0), 0);
  }

  // Capacidades efectivas de una inscripción. El paquete manda; si la empresa
  // se inscribió antes de que existieran los paquetes, se cae a los valores
  // generales del evento para no romper inscripciones antiguas.
  private async capacidadesDe(empresaeventoId: number) {
    const ee = await this.prisma.empresaevento.findUnique({
      where: { id: empresaeventoId },
      select: {
        numeroParticipantes: true,
        paquete: {
          select: {
            id: true, nombre: true, nivelMesa: true, maxParticipantes: true,
            credencialesIncluidas: true, apareceEnCatalogo: true,
            logoEnWeb: true, destacadoEnListados: true, costo: true, contenido: true,
          },
        },
        evento: { select: { maxParticipantesPorEmpresa: true, cantidadParticipantesIncluidos: true } },
      },
    });
    if (!ee) throw new BadRequestException('Inscripción no encontrada');

    const p = ee.paquete;
    return {
      paqueteId: p?.id ?? null,
      paqueteNombre: p?.nombre ?? null,
      paqueteCosto: p ? Number(p.costo) : null,
      contenido: p?.contenido ?? null,
      // El tope nunca puede ser menor que lo que el paquete ya incluye.
      maxParticipantes: p
        ? Math.max(p.maxParticipantes, p.credencialesIncluidas)
        : (ee.evento?.maxParticipantesPorEmpresa ?? 5),
      credencialesIncluidas: p?.credencialesIncluidas ?? (ee.evento?.cantidadParticipantesIncluidos ?? 2),
      nivelMesa: p?.nivelMesa ?? 'NORMAL',
      apareceEnCatalogo: (p?.apareceEnCatalogo ?? 1) === 1,
      logoEnWeb: (p?.logoEnWeb ?? 0) === 1,
      destacadoEnListados: (p?.destacadoEnListados ?? 0) === 1,
    };
  }

  // Lo consume la empresa para ver qué le habilita su paquete.
  @Get('empresa/mi-paquete')
  async getMiPaquete(@Query('eeId') eeId: string) {
    if (!eeId) throw new BadRequestException('eeId requerido');
    const cap = await this.capacidadesDe(Number(eeId));
    const usados = await this.prisma.empresa_usuario.count({
      where: { empresaevento_id: Number(eeId), estaActivo: 1 },
    });
    return {
      ...cap,
      beneficios: String(cap.contenido ?? '').split('\n').filter(Boolean),
      participantesUsados: usados,
      participantesDisponibles: Math.max(0, cap.maxParticipantes - usados),
    };
  }

  // "Mejorar paquete": solo se ofrecen paquetes EMPRESA más caros que el
  // actual, del mismo evento, y que el admin haya configurado con costo y QR
  // de mejora (si falta cualquiera de los dos, no es una mejora disponible).
  @Get('empresa/mi-paquete/mejoras')
  async getMejorasDisponibles(@Query('eeId') eeId: string) {
    if (!eeId) throw new BadRequestException('eeId requerido');
    const ee = await this.prisma.empresaevento.findFirst({
      where: { id: Number(eeId), estaActivo: 1 },
      select: { evento_id: true, paquete: { select: { id: true, costo: true, tipoPaquete: true } } },
    });
    if (!ee) throw new BadRequestException('Inscripción no encontrada');
    if (!ee.paquete || ee.paquete.tipoPaquete !== 'EMPRESA') return { mejoras: [] };

    const pendiente = await this.prisma.empresaeventocomprobantes.findFirst({
      where: { empresaEvento_id: Number(eeId), tipoPago: 'MEJORA', estadoPago: 'PENDIENTE', estaActivo: 1 },
    });

    const filas = await this.prisma.paquetemejora.findMany({
      where: {
        origen_id: ee.paquete.id, estaActivo: 1,
        destino: { evento_id: ee.evento_id, estaActivo: 1, tipoPaquete: 'EMPRESA', costo: { gt: ee.paquete.costo } },
      },
      orderBy: { destino: { costo: 'asc' } },
      select: {
        costo: true, urlQR: true,
        destino: { select: { id: true, nombre: true, costo: true, credencialesIncluidas: true, maxParticipantes: true, nivelMesa: true, contenido: true } },
      },
    });
    return {
      mejoras: filas.map(({ destino: p, costo, urlQR }) => ({
        id: p.id, nombre: p.nombre, costo: Number(p.costo), credencialesIncluidas: p.credencialesIncluidas,
        maxParticipantes: p.maxParticipantes, nivelMesa: p.nivelMesa,
        costoMejora: Number(costo), urlQRMejora: urlQR,
        beneficios: String(p.contenido ?? '').split('\n').filter(Boolean),
      })),
      tieneSolicitudPendiente: !!pendiente,
    };
  }

  @Post('empresa/mi-paquete/mejorar')
  async solicitarMejoraPaquete(@Body() body: { eeId: number; euEncargadoId: number; paqueteId: number; urlComprobante: string }) {
    const { eeId, euEncargadoId, paqueteId, urlComprobante } = body;
    if (!eeId || !euEncargadoId || !paqueteId || !urlComprobante)
      throw new BadRequestException('Campos requeridos: eeId, euEncargadoId, paqueteId, urlComprobante');

    const encargado = await this.prisma.empresa_usuario.findFirst({
      where: { id: Number(euEncargadoId), empresaevento_id: Number(eeId), esResponsable: 1 },
    });
    if (!encargado) throw new BadRequestException('Solo el Encargado puede solicitar una mejora de paquete');

    const ee = await this.prisma.empresaevento.findFirst({
      where: { id: Number(eeId), estaActivo: 1 },
      select: { evento_id: true, paquete: { select: { id: true, costo: true, tipoPaquete: true } } },
    });
    if (!ee || !ee.paquete) throw new BadRequestException('EmpresaEvento o paquete actual no encontrado');

    const yaPendiente = await this.prisma.empresaeventocomprobantes.findFirst({
      where: { empresaEvento_id: Number(eeId), tipoPago: 'MEJORA', estadoPago: 'PENDIENTE', estaActivo: 1 },
    });
    if (yaPendiente) throw new BadRequestException('Ya tienes una solicitud de mejora de paquete pendiente de revisión.');

    const destino = await this.prisma.paquete.findFirst({
      where: { id: Number(paqueteId), evento_id: ee.evento_id, estaActivo: 1, tipoPaquete: 'EMPRESA' },
    });
    const mejora = destino
      ? await this.prisma.paquetemejora.findFirst({ where: { origen_id: ee.paquete.id, destino_id: destino.id, estaActivo: 1 } })
      : null;
    if (!destino || !mejora)
      throw new BadRequestException('Ese paquete no está disponible como mejora.');
    if (Number(destino.costo) <= Number(ee.paquete.costo))
      throw new BadRequestException('Solo puedes mejorar a un paquete superior al que ya tienes.');

    const comprobante = await this.prisma.empresaeventocomprobantes.create({
      data: {
        empresaEvento_id: Number(eeId),
        urlComprobantePagoInscripcion: urlComprobante,
        tipoPago: 'MEJORA',
        paqueteDestino_id: destino.id,
        montoPago: mejora.costo,
        estadoPago: 'PENDIENTE',
        estaActivo: 1,
      },
    });
    return { ok: true, comprobanteId: comprobante.id, montoPago: Number(mejora.costo) };
  }

  async onModuleInit() {
    await this.prisma.empresaevento.updateMany({
      where: { estadoVerificacionPago: 'APROBADO' },
      data: { estaActivo: 0 },
    });
    await this.ensureMesasExist();
    // Pagos que ya estaban rechazados antes de esta regla: liberan sus correos y
    // teléfonos una sola vez (idempotente: los ya liberados se omiten).
    await this.liberarRechazadosPrevios().catch(() => {});

    // Recordatorio de reuniones próximas: cada 60s busca reuniones que comienzan
    // dentro de los próximos 15 minutos y avisa a ambas empresas (una sola vez,
    // usando seEnvioNotificacionDeRetraso como bandera de enviado).
    setInterval(() => { this.enviarRecordatoriosReuniones().catch(() => {}); }, 30_000);
    // Cierre automático: una reunión en curso dura lo que definió el admin; al
    // pasar su hora de fin se marca FINALIZADA y se pide calificar a ambos.
    await this.alertarReunionesVirtualesSinEnlace().catch(() => {});
    await this.sincronizarEstadosReuniones().catch(() => {});
    setInterval(() => { this.sincronizarEstadosReuniones().catch(() => {}); }, 15_000);
    // Noticias programadas: publica solas al llegar su fechaHoraPublicacion
    // (se corre una vez al iniciar por si el servidor estuvo caído cuando
    // tocaba publicar alguna).
    await this.publicarNoticiasProgramadas().catch(() => {});
    setInterval(() => { this.publicarNoticiasProgramadas().catch(() => {}); }, 30_000);
  }

  private async publicarNoticiasProgramadas() {
    const pendientes = await this.prisma.noticia.findMany({
      where: { estaActivo: 1, estadoPublicacion: 'PROGRAMADA', fechaHoraPublicacion: { lte: new Date() } },
    });
    for (const n of pendientes) {
      const claim = await this.prisma.noticia.updateMany({
        where: { id: n.id, estadoPublicacion: 'PROGRAMADA', estaActivo: 1 },
        data: { estadoPublicacion: 'PUBLICADO', creadoModificadoFecha: new Date() },
      });
      if (!claim.count) continue;
      this.notifGateway.emitirParaEvento(n.evento_id, n.tipoNoticia === 'COMUNICADO' ? 'comunicado:nuevo' : 'noticia:nueva', { titulo: n.tituloNoticia, mensaje: n.contenidoNoticia, referenciaId: n.id, referenciaTipo: 'noticia' });
    }
  }

  private async alertarReunionesVirtualesSinEnlace() {
    const evento = await this.getPrincipalEvento();
    if (!evento) return;
    const operativas = this.filtroReunionOperativa(evento);
    const reuniones = await this.prisma.reunion.findMany({
      where: { AND: [operativas, {
        estadoReunion: { in: ['PROGRAMADA', 'REPROGRAMADA'] },
        tipoReunion: { in: ['VIRTUAL', 'MIXTA'] },
        fechaHoraFinReunion: { gt: new Date() },
        solicitudreunion: {
          OR: [{ enlaceReunionVirtual: null }, { enlaceReunionVirtual: '' }],
        },
      }] },
      select: { id: true, evento_id: true },
    });
    for (const reunion of reuniones) {
      await this.notificarStaff(
        reunion.evento_id,
        'staff:reunion-sin-enlace',
        'Reunión virtual sin enlace',
        'Hay una reunión virtual programada sin enlace. El equipo técnico debe agregarlo antes del inicio.',
        reunion.id,
        false,
        525_600,
      );
    }
  }

  private seguimientoToken(eeId: number): string {
    const secret = process.env.JWT_SECRET || 'development-only-change-me';
    return createHmac('sha256', secret).update(`seguimiento-${eeId}`).digest('hex');
  }

  private async sincronizarEstadosReuniones() {
    const evento = await this.getPrincipalEvento();
    if (!evento) return;
    const operativas = this.filtroReunionOperativa(evento);
    const ahora = new Date();
    // Avisar con margen al equipo si falta el enlace virtual.
    const enTreintaMinutos = new Date(ahora.getTime() + 30 * 60_000);
    const virtualesSinEnlace = await this.prisma.reunion.findMany({
      where: { AND: [operativas, {
        estadoReunion: { in: ['PROGRAMADA', 'REPROGRAMADA'] },
        tipoReunion: { in: ['VIRTUAL', 'MIXTA'] },
        fechaHoraInicioReunion: { gt: ahora, lte: enTreintaMinutos },
        solicitudreunion: { OR: [{ enlaceReunionVirtual: null }, { enlaceReunionVirtual: '' }] },
      }] },
      select: { id: true, evento_id: true, fechaHoraInicioReunion: true },
    });
    for (const reunion of virtualesSinEnlace) {
      const hora = reunion.fechaHoraInicioReunion.toLocaleTimeString('es-BO', {
        timeZone: EVENT_TIME_ZONE, hour: '2-digit', minute: '2-digit',
      });
      await this.notificarStaff(
        reunion.evento_id,
        'staff:reunion-sin-enlace-30m',
        'URGENTE: agrega el enlace de la reunión virtual',
        `La reunión virtual de las ${hora} comienza en menos de 30 minutos y aún no tiene enlace.`,
        reunion.id,
        true,
        525_600,
      );
    }

    // En Microsoft Teams, quien creó el enlace debe abrir la sala para admitir
    // a los participantes. Como el modelo actual no guarda qué técnico cargó
    // el enlace, se avisa al equipo técnico completo cinco minutos antes.
    const enCincoMinutos = new Date(ahora.getTime() + 5 * 60_000);
    const teamsPorIniciar = await this.prisma.reunion.findMany({
      where: { AND: [operativas, {
        estadoReunion: { in: ['PROGRAMADA', 'REPROGRAMADA'] },
        tipoReunion: { in: ['VIRTUAL', 'MIXTA'] },
        fechaHoraInicioReunion: { gt: ahora, lte: enCincoMinutos },
        solicitudreunion: {
          enlaceReunionVirtual: { contains: 'teams', mode: 'insensitive' },
        },
      }] },
      select: { id: true, evento_id: true, fechaHoraInicioReunion: true },
    });
    for (const reunion of teamsPorIniciar) {
      const hora = reunion.fechaHoraInicioReunion.toLocaleTimeString('es-BO', {
        timeZone: EVENT_TIME_ZONE, hour: '2-digit', minute: '2-digit',
      });
      const responsable = await this.prisma.notificacionstaff.findFirst({
        where: {
          evento_id: reunion.evento_id,
          tipoNotificacion: 'staff:reunion-teams-responsable',
          referenciaId: reunion.id,
          estaActivo: 1,
        },
        orderBy: { fechaCreacion: 'desc' },
        select: { mensajeNotificacion: true },
      });
      await this.notificarStaff(
        reunion.evento_id,
        'staff:reunion-teams-iniciar',
        'Inicia la sala de Microsoft Teams',
        `La reunión de las ${hora} comienza en menos de 5 minutos. ${responsable?.mensajeNotificacion ?? 'El técnico que agregó el enlace debe abrir Teams para admitir a las empresas.'}`,
        reunion.id,
        true,
        525_600,
      );
    }
    const porIniciar = await this.prisma.reunion.findMany({
      where: { AND: [operativas, {
        estadoReunion: { in: ['PROGRAMADA', 'REPROGRAMADA'] },
        fechaHoraInicioReunion: { lte: ahora }, fechaHoraFinReunion: { gt: ahora },
      }] },
      include: { solicitudreunion: { select: { empresaEvento_id: true, empresaEventorReceptora_id: true, enlaceReunionVirtual: true } } },
    });
    for (const r of porIniciar) {
      const sol = (r as any).solicitudreunion;
      if (['VIRTUAL', 'MIXTA'].includes(r.tipoReunion) && !sol?.enlaceReunionVirtual) {
        await this.notificarStaff(
          r.evento_id,
          'staff:reunion-sin-enlace-urgente',
          'URGENTE: reunión virtual sin enlace',
          'La reunión ya llegó a su hora de inicio y todavía no tiene enlace. Debe agregarse para poder iniciarla.',
          r.id,
          true,
          ALERTA_URGENTE_ENLACE_COOLDOWN_MINUTOS,
        );
        continue;
      }
      await this.prisma.reunion.update({
        where: { id: r.id },
        data: {
          estadoReunion: 'EN_CURSO', inicioAnticipadoPor: null,
          fechaHoraInicioReal: r.fechaHoraInicioReal ?? ahora,
          creadoModificadoFecha: ahora,
        },
      });
      for (const ee of [sol?.empresaEvento_id, sol?.empresaEventorReceptora_id].filter(Boolean)) {
        await this.notificar(ee, 'reunion:iniciada', 'Reunión iniciada',
          ['VIRTUAL', 'MIXTA'].includes(r.tipoReunion)
            ? 'La hora acordada llegó y tu reunión virtual comenzó. Abre esta notificación para acceder al enlace y unirte.'
            : 'La hora acordada llegó y tu reunión comenzó automáticamente.',
          r.id, 'reunion');
      }
    }

    // Avisos de cierre visibles tanto en historial como en tiempo real. Cada tipo
    // se persiste una sola vez aunque este proceso se ejecute cada 15 segundos.
    const porTerminar = await this.prisma.reunion.findMany({
      where: { AND: [operativas, {
        estadoReunion: 'EN_CURSO', fechaHoraFinReunion: { gt: ahora, lte: new Date(ahora.getTime() + 5 * 60_000) },
      }] },
      include: { solicitudreunion: { select: { empresaEvento_id: true, empresaEventorReceptora_id: true } } },
    });
    for (const reunion of porTerminar) {
      const minutos = Math.max(1, Math.ceil((reunion.fechaHoraFinReunion.getTime() - ahora.getTime()) / 60_000));
      const umbral = minutos <= 2 ? 2 : 5;
      const tipo = `reunion:finaliza-${umbral}m`;
      const titulo = umbral === 2 ? 'La reunión está por terminar' : 'Quedan pocos minutos';
      const mensaje = `Quedan aproximadamente ${minutos} minuto(s). Finaliza la reunión al concluir y registra la evaluación.`;
      const sol = reunion.solicitudreunion;
      if (!sol) continue;
      await Promise.all([
        this.notificarUnaVez(sol.empresaEvento_id, tipo, titulo, mensaje, reunion.id),
        this.notificarUnaVez(sol.empresaEventorReceptora_id, tipo, titulo, mensaje, reunion.id),
      ]);
    }

    const vencidas = await this.prisma.reunion.findMany({
      where: { AND: [operativas, {
        estadoReunion: { in: ['PROGRAMADA', 'REPROGRAMADA', 'EN_CURSO'] },
        fechaHoraFinReunion: { lte: ahora },
      }] },
      select: { id: true },
    });
    for (const r of vencidas) {
      await this.prisma.reunion.update({
        where: { id: r.id },
        data: { estadoReunion: 'FINALIZADA', fechaHoraFinReal: new Date(), creadoModificadoFecha: new Date() },
      });
      await this.notificarParaCalificar(r.id);
    }
  }

  private async enviarRecordatoriosReuniones() {
    const evento = await this.getPrincipalEvento();
    if (!evento) return;
    const ahora = new Date();
    const limite = new Date(ahora.getTime() + 30 * 60000);
    const proximas = await this.prisma.reunion.findMany({
      where: { AND: [this.filtroReunionOperativa(evento), {
        estadoReunion: { in: ['PROGRAMADA', 'REPROGRAMADA'] },
        seEnvioNotificacionDeRetraso: 0,
        fechaHoraInicioReunion: { gte: ahora, lte: limite },
      }] },
      include: {
        mesa: { select: { numeroMesa: true } },
        solicitudreunion: {
          include: {
            empresaevento_solicitudreunion_empresaEvento_idToempresaevento: { include: { empresa: { select: { nombre: true } } } },
            empresaevento_solicitudreunion_empresaEventorReceptora_idToempresaevento: { include: { empresa: { select: { nombre: true } } } },
          },
        },
      },
    });

    for (const r of proximas) {
      const sol = (r as any).solicitudreunion;
      const nombreA = sol?.empresaevento_solicitudreunion_empresaEvento_idToempresaevento?.empresa?.nombre ?? 'la otra empresa';
      const nombreB = sol?.empresaevento_solicitudreunion_empresaEventorReceptora_idToempresaevento?.empresa?.nombre ?? 'la otra empresa';
      const hora = new Date(r.fechaHoraInicioReunion).toLocaleTimeString('es-BO', {
        timeZone: EVENT_TIME_ZONE, hour: '2-digit', minute: '2-digit',
      });
      const mesa = (r as any).mesa ? ` en la Mesa ${(r as any).mesa.numeroMesa}` : '';

      await this.notificar(sol.empresaEvento_id, 'reunion:recordatorio', 'Reunión próxima',
        `Tu reunión con ${nombreB} comienza a las ${hora}${mesa}. ¡No llegues tarde!`, r.id, 'reunion');
      await this.notificar(sol.empresaEventorReceptora_id, 'reunion:recordatorio', 'Reunión próxima',
        `Tu reunión con ${nombreA} comienza a las ${hora}${mesa}. ¡No llegues tarde!`, r.id, 'reunion');

      await this.prisma.reunion.update({
        where: { id: r.id },
        data: { seEnvioNotificacionDeRetraso: 1 },
      });
    }
  }

  // Solo crea mesas si el evento principal no tiene ninguna; nunca borra datos reales.
  private async ensureMesasExist() {
    const eventoId = await this.getPrincipalEventoId();
    if (!eventoId) return;

    const mesasExistentes = await this.prisma.mesa.count({ where: { evento_id: eventoId } });
    if (mesasExistentes > 0) return;

    const evento = await this.prisma.evento.findUnique({
      where: { id: eventoId },
      select: { cantidadTotalMesasEvento: true, capacidadPersonasPorMesa: true },
    });
    const total = evento?.cantidadTotalMesasEvento ?? 0;
    if (total > 0) {
      await this.prisma.mesa.createMany({
        data: Array.from({ length: total }, (_, i) => ({
          evento_id: eventoId,
          numeroMesa: i + 1,
          capacidadPersonas: evento?.capacidadPersonasPorMesa ?? 4,
          estaActivo: 1,
          estaHabilitada: 1,
        })),
      });
    }
  }

  @Get()
  getHello(): string {
    return this.appService.getHello();
  }

  /** Mantiene las mesas del evento alineadas con su configuracion sin borrar historial. */
  private async sincronizarMesasEvento(eventoId: number, total: number, capacidad: number) {
    if (!eventoId || total < 1) return;
    const existentes = await this.prisma.mesa.findMany({
      where: { evento_id: eventoId },
      select: { numeroMesa: true },
    });
    const numeros = new Set(existentes.map((mesa) => mesa.numeroMesa));
    const faltantes = Array.from({ length: total }, (_, i) => i + 1).filter((numero) => !numeros.has(numero));
    await this.prisma.$transaction(async (tx) => {
      if (faltantes.length) {
        await tx.mesa.createMany({
          data: faltantes.map((numeroMesa) => ({
            evento_id: eventoId, numeroMesa, capacidadPersonas: capacidad,
            estaActivo: 1, estaHabilitada: 1,
          })),
        });
      }
      await tx.mesa.updateMany({
        where: { evento_id: eventoId, numeroMesa: { lte: total } },
        data: { estaActivo: 1, capacidadPersonas: capacidad },
      });
      const ocupadasFuera = await tx.mesa.findMany({
        where: {
          evento_id: eventoId, numeroMesa: { gt: total }, estaActivo: 1,
          reunion: { some: { estaActivo: 1, estadoReunion: { in: ['PROGRAMADA', 'REPROGRAMADA', 'EN_CURSO'] } } },
        },
        select: { id: true },
      });
      const preReservadasFuera = await tx.solicitudreunion.findMany({
        where: {
          mesa: { evento_id: eventoId, numeroMesa: { gt: total }, estaActivo: 1 },
          estaActivo: 1, estadoSolicitud: 'PENDIENTE', mesa_id: { not: null },
        },
        select: { mesa_id: true },
      });
      const protegidas = [...new Set([
        ...ocupadasFuera.map((m) => m.id),
        ...preReservadasFuera.map((s) => s.mesa_id).filter((id): id is number => id != null),
      ])];
      await tx.mesa.updateMany({
        where: {
          evento_id: eventoId, numeroMesa: { gt: total }, estaActivo: 1,
          ...(protegidas.length ? { id: { notIn: protegidas } } : {}),
        },
        data: { estaActivo: 0 },
      });
    });
  }

  private datosUsuarioDeInscripcion(eu: any) {
    const usuario = eu?.usuario ?? {};
    const { contrasenia: _contrasenia, resetToken: _resetToken, resetTokenExpiry: _resetTokenExpiry, ...usuarioSeguro } = usuario;
    return {
      ...usuarioSeguro,
      nombres: eu?.nombresEvento || usuario.nombres || '',
      apellidoPaterno: eu?.apellidoPaternoEvento || usuario.apellidoPaterno || '',
      apellidoMaterno: eu?.apellidoMaternoEvento ?? usuario.apellidoMaterno ?? null,
      telefono: eu?.telefonoEvento || usuario.telefono || '',
    };
  }

  // ─── CUENTA (requisito de Google Play: eliminación dentro de la app) ───────

  // Baja lógica de la propia cuenta, confirmada con la contraseña. Se conservan
  // los registros del evento (pagos, reuniones, resultados) por su valor
  // histórico; la persona deja de poder ingresar y se revocan sus dispositivos.
  @Post('cuenta/eliminar')
  async eliminarMiCuenta(@Req() req: any, @Body() body: { contrasenia?: string }) {
    const usuarioId = Number(req.user?.sub);
    const usuario = await this.prisma.usuario.findFirst({ where: { id: usuarioId, estaActivo: 1 } });
    if (!usuario) throw new UnauthorizedException('La cuenta ya no está habilitada.');
    const contrasenia = String(body?.contrasenia ?? '');
    const tieneHash = /^\$2[aby]\$/.test(usuario.contrasenia);
    const valida = tieneHash ? await bcrypt.compare(contrasenia, usuario.contrasenia) : contrasenia === usuario.contrasenia;
    if (!contrasenia || !valida) throw new BadRequestException('La contraseña no es correcta.');

    const contacto = 'Escribe al equipo del evento para que lo gestione.';
    if (usuario.rolEvento === 'ADMINISTRADOR') {
      const otros = await this.prisma.usuario.count({ where: { rolEvento: 'ADMINISTRADOR', estaActivo: 1, id: { not: usuarioId } } });
      if (otros === 0) throw new BadRequestException(`Eres el único administrador del sistema y no puedes eliminar tu cuenta. ${contacto}`);
    }
    const vinculos = await this.prisma.empresa_usuario.findMany({
      where: { usuario_id: usuarioId, estaActivo: 1 },
      select: { id: true, esResponsable: true, empresaevento_id: true, empresaevento: { select: { empresa: { select: { nombre: true } } } } },
    });
    for (const v of vinculos.filter((x) => x.esResponsable === 1)) {
      const otros = await this.prisma.empresa_usuario.count({
        where: { empresaevento_id: v.empresaevento_id, estaActivo: 1, usuario_id: { not: usuarioId } },
      });
      if (otros > 0)
        throw new BadRequestException(`Eres el encargado de ${v.empresaevento.empresa.nombre} y la empresa tiene más participantes. Primero hay que reasignar el encargado. ${contacto}`);
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.empresa_usuario.updateMany({ where: { usuario_id: usuarioId, estaActivo: 1 }, data: { estaActivo: 0 } });
      await tx.pushsubscription.updateMany({ where: { usuarioId }, data: { estaActivo: 0 } });
      await tx.usuario.update({ where: { id: usuarioId }, data: { estaActivo: 0, creadoModificadoFecha: new Date() } });
    });
    return { ok: true };
  }

  // Errores no controlados de la app móvil (sesión iniciada): quedan en el log
  // del servidor para poder diagnosticar fallos de usuarios reales.
  @Post('app/error-log')
  async registrarErrorApp(@Req() req: any, @Body() body: { mensaje?: string; pila?: string; pantalla?: string; version?: string; plataforma?: string }) {
    const corto = (v: any, n: number) => String(v ?? '').slice(0, n);
    console.error(`[AppMovil] usuario=${Number(req.user?.sub)} rol=${req.user?.role} v=${corto(body?.version, 20)} ${corto(body?.plataforma, 40)} pantalla=${corto(body?.pantalla, 80)} :: ${corto(body?.mensaje, 400)}\n${corto(body?.pila, 1500)}`);
    return { ok: true };
  }

  // ─── AUTH ───────────────────────────────────────────────────────────────────

  @Post('auth/login')
  async login(@Body() body: { correo: string; contrasenia: string }) {
    const correoNorm = (body.correo ?? '').trim().toLowerCase();
    // No se filtra por estaActivo aquí: una cuenta eliminada debe poder
    // validar su contraseña para recibir un mensaje claro de por qué no
    // puede ingresar, en vez del genérico "credenciales inválidas". Si por
    // el mismo correo hay una cuenta activa y una vieja ya eliminada, se
    // prioriza la activa.
    const user = await this.prisma.usuario.findFirst({
      where: { correo: correoNorm },
      orderBy: { estaActivo: 'desc' },
    });

    if (!user) throw new UnauthorizedException('Credenciales inválidas');

    const tieneHashBcrypt = /^\$2[aby]\$/.test(user.contrasenia);
    const isValid = tieneHashBcrypt
      ? await bcrypt.compare(body.contrasenia, user.contrasenia)
      : body.contrasenia === user.contrasenia;
    if (!isValid) throw new UnauthorizedException('Credenciales inválidas');

    if (user.estaActivo !== 1) {
      throw new UnauthorizedException(
        user.rolEvento === 'EMPRESA'
          ? 'Tu empresa fue eliminada del evento. Si crees que es un error, contacta al equipo del evento.'
          : 'Tu cuenta fue desactivada. Contacta al equipo del evento si crees que es un error.',
      );
    }

    // Migra de forma transparente cuentas antiguas guardadas en texto plano.
    if (!tieneHashBcrypt) {
      await this.prisma.usuario.update({
        where: { id: user.id },
        data: { contrasenia: await bcrypt.hash(body.contrasenia, 10), creadoModificadoFecha: new Date() },
      });
    }

    if (['TECNICO', 'TECNICO_EVENTOS'].includes(user.rolEvento)) {
      // El equipo técnico es global: el evento que administra se resuelve
      // siempre desde el evento principal, no desde una asignación persistida.
      if (user.evento_id !== null) {
        await this.prisma.usuario.update({ where: { id: user.id }, data: { evento_id: null } });
        user.evento_id = null;
      }
    }

    let esResponsable: boolean | undefined;
    let empresaeventoId: number | undefined;
    let empresaUsuarioId: number | undefined;
    if (user.rolEvento === 'EMPRESA') {
      const eventoId = await this.getPrincipalEventoId();
      const eu = await this.prisma.empresa_usuario.findFirst({
        where: {
          usuario_id: user.id,
          estaActivo: 1,
          empresaevento: { evento_id: eventoId ?? undefined, estaActivo: 1 },
        },
      });
      if (!eu) {
        throw new UnauthorizedException(
          'Tu cuenta no está habilitada para el evento actual. Debes registrar tu empresa para participar en este evento.',
        );
      }
      const inscripcion = await this.prisma.empresaevento.findUnique({
        where: { id: eu.empresaevento_id },
        select: { estadoHabilitacionAcceso: true, estadoVerificacionPago: true },
      });
      if (inscripcion?.estadoHabilitacionAcceso === 'INHABILITADO')
        throw new UnauthorizedException('Tu empresa fue inhabilitada por el equipo del evento. Contáctalos si crees que es un error.');
      if (inscripcion?.estadoVerificacionPago === 'OBSERVADO')
        throw new UnauthorizedException('Tu inscripción para el evento actual tiene observaciones pendientes. Revísalas antes de ingresar.');
      if (inscripcion?.estadoVerificacionPago === 'RECHAZADO')
        throw new UnauthorizedException('Tu inscripción para el evento actual fue rechazada. Comunícate con el equipo del evento.');
      if (inscripcion?.estadoHabilitacionAcceso !== 'HABILITADO' || inscripcion?.estadoVerificacionPago !== 'COMPLETADO')
        throw new UnauthorizedException('Tu inscripción para el evento actual todavía está pendiente de aprobación. Aún no puedes ingresar.');
      esResponsable = eu?.esResponsable === 1;
      empresaeventoId = eu.empresaevento_id;
      empresaUsuarioId = eu.id;
      const datosEvento = this.datosUsuarioDeInscripcion({ ...eu, usuario: user });
      user.nombres = datosEvento.nombres;
      user.apellidoPaterno = datosEvento.apellidoPaterno;
      user.apellidoMaterno = datosEvento.apellidoMaterno;
      user.telefono = datosEvento.telefono;
    }

    const memberships = await this.prisma.empresa_usuario.findMany({
      where: {
        usuario_id: user.id,
        estaActivo: 1,
        empresaevento: {
          estaActivo: 1,
          estadoHabilitacionAcceso: 'HABILITADO',
          estadoVerificacionPago: 'COMPLETADO',
        },
      },
      select: { id: true, empresaevento_id: true },
    });
    const token = await this.jwt.signAsync({ sub: user.id, role: user.rolEvento, eventoId: user.evento_id,
      eeIds: memberships.map((m) => m.empresaevento_id), euIds: memberships.map((m) => m.id) });
    return {
      token,
      sessionExpiresAt: Date.now() + 72 * 60 * 60 * 1000,
      id: user.id,
      correo: user.correo,
      nombres: user.nombres,
      apellidoPaterno: user.apellidoPaterno,
      apellidoMaterno: user.apellidoMaterno,
      telefono: user.telefono,
      rolEvento: user.rolEvento,
      urlFotoPerfil: user.urlFotoPerfil,
      evento_id: user.evento_id,
      ...(esResponsable !== undefined && { esResponsable }),
      ...(empresaeventoId !== undefined && { empresaeventoId, empresaUsuarioId }),
    };
  }

  // ─── PÚBLICO (sin auth) ──────────────────────────────────────────────────────

  @Get('public/evento')
  async getPublicEvento() {
    const evento = await this.prisma.evento.findFirst({
      where: { esPrincipal: 1, estaActivo: { not: 0 } },
      include: {
        eventoreglaqr: { where: { estadoActivo: 1 }, orderBy: { rangoDesde: 'asc' } },
      },
    });
    if (!evento) return null;

    const [empresasCount, mesasCount, actividadesCount, tecnicosCount] = await Promise.all([
      this.prisma.empresaevento.count({ where: { evento_id: evento.id, estaActivo: 1 } }),
      this.prisma.mesa.count({ where: { evento_id: evento.id, estaActivo: 1 } }),
      this.prisma.actividadprograma.count({ where: this.filtroActividadOperativa(evento) }),
      this.prisma.usuario.count({ where: { estaActivo: 1, rolEvento: { in: ['TECNICO', 'TECNICO_EVENTOS'] } } }),
    ]);

    return { ...evento, imagenesCronograma: this.leerImagenesCronograma(evento), stats: { empresasCount, mesasCount, actividadesCount, tecnicosCount } };
  }

  @Get('public/verificar-empresa')
  async verificarEmpresa(@Query('correo') correo?: string, @Query('telefono') telefono?: string, @Query('tipo') tipo?: string) {
    const eventoId = await this.getPrincipalEventoId();
    if (!eventoId) return { existe: false };
    if (telefono) {
      const buscado = normalizarTelefono(telefono);
      if (buscado.length < 7) return { existe: false };
      if (tipo === 'empresa') {
        const empresas = await this.prisma.empresa.findMany({
          where: { estaActivo: 1, empresaevento: { some: { evento_id: eventoId, estaActivo: 1 } } },
          select: { nombre: true, telefonoWhatsapp: true },
        });
        const empresa = empresas.find((e) => normalizarTelefono(e.telefonoWhatsapp) === buscado);
        return { existe: !!empresa, nombreEmpresa: empresa?.nombre };
      }
      const participantes = await this.prisma.empresa_usuario.findMany({
        where: { estaActivo: 1, empresaevento: { evento_id: eventoId, estaActivo: 1 } },
        select: { telefonoEvento: true, usuario: { select: { correo: true, telefono: true } } },
      });
      const correoNorm = normalizarCorreo(correo);
      return {
        existe: participantes.some((vinculo) =>
          normalizarTelefono(vinculo.telefonoEvento || vinculo.usuario.telefono) === buscado &&
          normalizarCorreo(vinculo.usuario.correo) !== correoNorm,
        ),
      };
    }
    if (!correo) return { existe: false };
    const empresa = await this.prisma.empresa.findFirst({
      where: { correoCorporativo: { equals: normalizarCorreo(correo), mode: 'insensitive' }, estaActivo: 1 },
    });
    if (!empresa) return { existe: false };
    const ee = await this.prisma.empresaevento.findFirst({
      where: { empresa_id: empresa.id, evento_id: eventoId, estaActivo: 1 },
    });
    return { existe: !!ee, nombreEmpresa: ee ? empresa.nombre : undefined };
  }

  // Credencial digital pública — la abre quien escanea el QR (técnico/admin/empresa).
  // Muestra que el participante y su empresa están registrados y habilitados.
  @Get('public/credencial/:euId')
  async getCredencialPublica(@Param('euId') euId: string, @Query('t') token: string) {
    const id = Number(euId);
    if (!id) throw new BadRequestException('Credencial inválida');
    if (!token || token !== this.credencialToken(id))
      throw new BadRequestException('Credencial inválida o alterada');

    const eu: any = await this.prisma.empresa_usuario.findUnique({
      where: { id },
      include: {
        usuario: { select: { nombres: true, apellidoPaterno: true, apellidoMaterno: true, urlFotoPerfil: true } },
        empresa: { include: { ciudad: { include: { pais: true } } } },
        empresaevento: { include: { evento: { select: { nombre: true, edicion: true, fechaInicioEvento: true, fechaFinEvento: true, urlLogoEvento: true, ciudadEvento: true, paisEvento: true } } } },
      },
    });
    if (!eu) throw new BadRequestException('Credencial no encontrada');

    const ee = eu.empresaevento;
    const habilitado = ee?.estadoHabilitacionAcceso === 'HABILITADO' && ee?.estadoVerificacionPago === 'COMPLETADO';
    return {
      valida: true,
      habilitado,
      participante: {
        nombre: `${eu.nombresEvento || eu.usuario.nombres} ${eu.apellidoPaternoEvento || eu.usuario.apellidoPaterno}${(eu.apellidoMaternoEvento ?? eu.usuario.apellidoMaterno) ? ' ' + (eu.apellidoMaternoEvento ?? eu.usuario.apellidoMaterno) : ''}`.trim(),
        urlFotoPerfil: eu.usuario.urlFotoPerfil || null,
        cargo: eu.cargo || null,
        esResponsable: eu.esResponsable === 1,
      },
      empresa: {
        empresaEventoId: eu.empresaevento_id,
        nombre: eu.empresa.nombre,
        codigo: eu.empresa.codigo || null,
        rubro: eu.empresa.rubro || null,
        urlFotoPerfil: eu.empresa.urlFotoPerfil || null,
        ciudad: eu.empresa.ciudad?.nombre ?? null,
        pais: eu.empresa.ciudad?.pais?.nombre ?? null,
      },
      evento: {
        nombre: ee?.evento?.nombre ?? null,
        edicion: ee?.evento?.edicion ?? null,
        fechaInicio: ee?.evento?.fechaInicioEvento ?? null,
        fechaFin: ee?.evento?.fechaFinEvento ?? null,
        urlLogoEvento: ee?.evento?.urlLogoEvento ?? null,
        ciudad: ee?.evento?.ciudadEvento ?? null,
        pais: ee?.evento?.paisEvento ?? null,
      },
      tipoParticipacion: ee?.tipoParticipacion ?? null,
    };
  }

  // Regenera las credenciales QR de todos los participantes habilitados con el
  // nuevo formato (URL escaneable). Idempotente; se llama una vez tras el deploy.
  @Post('admin/regenerar-credenciales')
  async regenerarCredenciales() {
    const eventoId = await this.getPrincipalEventoId();
    if (!eventoId) return { ok: false, regeneradas: 0 };
    const eus = await this.prisma.empresa_usuario.findMany({
      where: {
        estaActivo: 1,
        empresaevento: { evento_id: eventoId, estaActivo: 1, estadoHabilitacionAcceso: 'HABILITADO', estadoVerificacionPago: 'COMPLETADO' },
      },
      include: { empresa: { select: { codigo: true } }, usuario: { select: { nombres: true, apellidoPaterno: true } } },
    });
    let n = 0;
    for (const eu of eus) {
      try {
        await this.generarCredencialQR(eu.id, (eu as any).empresa?.codigo ?? '', `${(eu as any).usuario?.nombres} ${(eu as any).usuario?.apellidoPaterno}`);
        n++;
      } catch {}
    }
    return { ok: true, regeneradas: n };
  }

  @Get('admin/credenciales-imprimibles')
  async credencialesImprimibles(@Query('euId') euId?: string) {
    const eventoId = await this.getPrincipalEventoId();
    if (!eventoId) return { evento: null, credenciales: [] };
    const evento = await this.prisma.evento.findUnique({ where: { id: eventoId }, select: { nombre: true, edicion: true, urlLogoEvento: true, urlLogoForo: true } });
    const participantes = await this.prisma.empresa_usuario.findMany({
      where: { ...(euId ? { id: Number(euId) } : {}), estaActivo: 1, empresaevento: { evento_id: eventoId, estaActivo: 1, estadoHabilitacionAcceso: 'HABILITADO' } },
      orderBy: [{ empresa: { nombre: 'asc' } }, { usuario: { apellidoPaterno: 'asc' } }],
      include: { usuario: { select: { nombres: true, apellidoPaterno: true, apellidoMaterno: true, urlFotoPerfil: true } }, empresa: { select: { nombre: true } } },
    });
    for (const p of participantes) if (!p.urlCredencialQR) await this.generarCredencialQR(p.id, '', `${p.usuario.nombres} ${p.usuario.apellidoPaterno}`);
    const actualizados = await this.prisma.empresa_usuario.findMany({ where: { id: { in: participantes.map((p) => p.id) } }, include: { usuario: true, empresa: true }, orderBy: { id: 'asc' } });
    // Tipo de participante para el color e logo de la credencial: foro y
    // auspiciador no son "empresa" en el sentido comercial del evento.
    const tipoDe = (p: (typeof actualizados)[number]) =>
      p.usuario.rolEvento === 'FORO' ? 'FORO' : p.empresa.rubro === 'Auspiciador' ? 'AUSPICIADOR' : 'EMPRESA';
    return {
      evento,
      medidaMm: { ancho: 90, alto: 130 },
      credenciales: actualizados.map((p) => ({
        id: p.id,
        nombre: `${p.nombresEvento || p.usuario.nombres} ${p.apellidoPaternoEvento || p.usuario.apellidoPaterno}${(p.apellidoMaternoEvento ?? p.usuario.apellidoMaterno) ? ` ${p.apellidoMaternoEvento ?? p.usuario.apellidoMaterno}` : ''}`,
        empresa: p.empresa.nombre,
        cargo: p.cargo,
        foto: p.usuario.urlFotoPerfil || null,
        qr: p.urlCredencialQR,
        tipo: tipoDe(p),
      })),
    };
  }

  @Post('tecnico/asistencias')
  async registrarAsistencia(@Body() body: { tecnicoId?: number; euId: number; token: string }, @Req() req: any) {
    const tecnicoId = Number(req.user?.sub);
    const euId = Number(body.euId);
    if (!tecnicoId || !euId || !body.token || body.token !== this.credencialToken(euId))
      throw new BadRequestException('El codigo QR no es valido.');
    const evento = await this.prisma.evento.findFirst({
      where: { esPrincipal: 1, estaActivo: { not: 0 } },
      select: { id: true, fechaInicioEvento: true, fechaFinEvento: true },
    });
    if (!evento) throw new BadRequestException('No hay un evento activo.');
    const eventoId = evento.id;
    const { fechaAsistencia, diasEvento } = this.contextoAsistenciaEvento(evento);
    const tecnico = await this.prisma.usuario.findFirst({
      where: { id: tecnicoId, rolEvento: { in: ['TECNICO', 'TECNICO_EVENTOS', 'ADMINISTRADOR'] }, estaActivo: 1 },
      select: { id: true },
    });
    if (!tecnico) throw new BadRequestException('La cuenta tecnica no esta habilitada.');
    const participante = await this.prisma.empresa_usuario.findFirst({
      where: {
        id: euId,
        estaActivo: 1,
        empresaevento: { evento_id: eventoId, estaActivo: 1, estadoHabilitacionAcceso: 'HABILITADO', estadoVerificacionPago: 'COMPLETADO' },
      },
      include: { usuario: true, empresa: true },
    });
    if (!participante) throw new BadRequestException('El participante no esta habilitado para este evento.');
    const resultado = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRawUnsafe(
        'SELECT 1::int AS locked FROM (SELECT pg_advisory_xact_lock($1, $2)) AS lock_row',
        eventoId,
        euId,
      );
      // Algunos lectores QR emiten el mismo resultado dos veces en la misma
      // pulsación antes de que la vista alcance a bloquearse: esa ventana es
      // de segundos, no de minutos. Una ventana más larga bloqueaba un
      // segundo escaneo legítimo (p. ej. al día siguiente de un evento de
      // varios días) como si ya estuviera "procesado".
      const registroReciente = await tx.asistenciaevento.findFirst({
        where: {
          evento_id: eventoId, empresa_usuario_id: euId,
          estaActivo: 1, fechaHoraAsistencia: { gte: new Date(Date.now() - 5_000) },
        },
        orderBy: [{ fechaHoraAsistencia: 'desc' }, { id: 'desc' }],
      });
      if (registroReciente) {
        const usosTotal = await tx.asistenciaevento.count({
          where: { evento_id: eventoId, empresa_usuario_id: euId, estaActivo: 1 },
        });
        return { asistencia: registroReciente, usosTotal, duplicada: true };
      }
      // El límite es el total de usos para todo el evento (uno por cada día
      // que dura), no un cupo que se reinicia cada día.
      const usosTotal = await tx.asistenciaevento.count({
        where: { evento_id: eventoId, empresa_usuario_id: euId, estaActivo: 1 },
      });
      if (usosTotal >= diasEvento)
        throw new BadRequestException(`Esta credencial ya utilizó sus ${diasEvento} registro(s) de asistencia para este evento.`);
      const asistencia = await tx.asistenciaevento.create({
        data: {
          evento_id: eventoId, empresa_usuario_id: euId, tecnico_id: tecnicoId,
          fechaAsistencia, numeroUso: usosTotal + 1, estaActivo: 1,
        },
      });
      return { asistencia, usosTotal: usosTotal + 1, duplicada: false };
    });
    return {
      ok: true,
      yaRegistrada: resultado.duplicada,
      fechaHoraAsistencia: resultado.asistencia.fechaHoraAsistencia,
      usosTotal: resultado.usosTotal,
      usosRestantes: Math.max(0, diasEvento - resultado.usosTotal),
      limiteEvento: diasEvento,
      participante: {
        nombre: `${participante.nombresEvento || participante.usuario.nombres} ${participante.apellidoPaternoEvento || participante.usuario.apellidoPaterno}`.trim(),
        empresa: participante.empresa.nombre,
        cargo: participante.cargo,
      },
    };
  }

  @Get('tecnico/credenciales/verificar')
  async verificarCredencialTecnico(@Query('euId') euId: string, @Query('token') token: string) {
    const id = Number(euId);
    if (!id || !token || token !== this.credencialToken(id))
      throw new BadRequestException('El código QR no es válido.');
    const credencial: any = await this.getCredencialPublica(String(id), token);
    if (!credencial.habilitado)
      throw new BadRequestException('El participante o su empresa no están habilitados para este evento.');
    const evento = await this.prisma.evento.findFirst({
      where: { esPrincipal: 1, estaActivo: { not: 0 } },
      select: { id: true, fechaInicioEvento: true, fechaFinEvento: true },
    });
    if (!evento) throw new BadRequestException('No hay un evento activo.');
    const { diasEvento } = this.contextoAsistenciaEvento(evento);
    const [usosTotal, ultima] = await Promise.all([
      this.prisma.asistenciaevento.count({
        where: { evento_id: evento.id, empresa_usuario_id: id, estaActivo: 1 },
      }),
      this.prisma.asistenciaevento.findFirst({
        where: { evento_id: evento.id, empresa_usuario_id: id, estaActivo: 1 },
        orderBy: { fechaHoraAsistencia: 'desc' }, select: { id: true, fechaHoraAsistencia: true },
      }),
    ]);
    return {
      ...credencial,
      asistencia: {
        registrada: usosTotal >= diasEvento,
        usosTotal,
        usosRestantes: Math.max(0, diasEvento - usosTotal),
        limiteEvento: diasEvento,
        ...(ultima ?? {}),
      },
    };
  }

  @Get('tecnico/asistencias')
  async listarAsistencias(@Req() req: any, @Query('empresaEventoId') empresaEventoId?: string) {
    const eventoId = await this.getPrincipalEventoId();
    if (!eventoId) return [];
    const empresaEvento = Number(empresaEventoId);
    return this.prisma.asistenciaevento.findMany({
      where: {
        evento_id: eventoId,
        estaActivo: 1,
        ...(empresaEvento > 0
          ? { empresa_usuario: { empresaevento_id: empresaEvento, estaActivo: 1 } }
          : { tecnico_id: Number(req.user?.sub) }),
      },
      orderBy: [{ fechaHoraAsistencia: 'desc' }, { id: 'desc' }],
      include: {
        empresa_usuario: { include: { usuario: { select: { nombres: true, apellidoPaterno: true } }, empresa: { select: { nombre: true, ciudad: { include: { pais: true } } } } } },
        tecnico: { select: { nombres: true, apellidoPaterno: true } },
        evento: { select: { ciudadEvento: true, paisEvento: true } },
      },
      take: 200,
    });
  }

  // Asistencia diferenciada: antes vivía mezclada dentro de admin/estadisticas
  // (empresas y foro contados juntos, sin distinguir). Esta vista separa a
  // los participantes de empresa (con nombre de empresa) de los del Foro ·
  // Personal (inscripción individual, solo tienen nombre propio).
  // El técnico usa el mismo resumen (en versión compacta) para controlar la
  // asistencia de las empresas desde la pantalla de escaneo.
  @Get(['admin/asistencia', 'tecnico/asistencia/resumen'])
  async getAsistenciaAdmin() {
    const eventoId = await this.getPrincipalEventoId();
    if (!eventoId) {
      return {
        empresa: { registrados: 0, asistentes: 0, sinAsistencia: 0, empresasRegistradas: 0, empresasAsistentes: 0, empresasSinAsistencia: 0 },
        foro: { registrados: 0, asistentes: 0, sinAsistencia: 0 },
        listado: [],
      };
    }

    const [participantes, asistencias] = await Promise.all([
      this.prisma.empresa_usuario.findMany({
        where: { estaActivo: 1, empresaevento: { evento_id: eventoId, estaActivo: 1 } },
        select: {
          id: true,
          empresaevento_id: true,
          cargo: true,
          nombresEvento: true,
          apellidoPaternoEvento: true,
          usuario: { select: { nombres: true, apellidoPaterno: true, rolEvento: true } },
          empresaevento: { select: { empresa: { select: { nombre: true } } } },
        },
      }),
      this.prisma.asistenciaevento.findMany({
        where: { evento_id: eventoId, estaActivo: 1 },
        orderBy: { fechaHoraAsistencia: 'desc' },
        select: { empresa_usuario_id: true, fechaHoraAsistencia: true, fechaAsistencia: true },
      }),
    ]);

    const asistenciaPorParticipante = new Map<number, Date[]>();
    const diasPorParticipante = new Map<number, Set<string>>();
    for (const a of asistencias) {
      const lista = asistenciaPorParticipante.get(a.empresa_usuario_id) ?? [];
      lista.push(a.fechaHoraAsistencia);
      asistenciaPorParticipante.set(a.empresa_usuario_id, lista);
      const dias = diasPorParticipante.get(a.empresa_usuario_id) ?? new Set<string>();
      dias.add(a.fechaAsistencia.toISOString().slice(0, 10));
      diasPorParticipante.set(a.empresa_usuario_id, dias);
    }
    // Detalle por persona: cuántas asistencias registró y en qué días, para que
    // el técnico vea quién asistió de cada empresa (y del foro), no solo totales.
    const detallePersona = (p: (typeof participantes)[number]) => {
      const asist = asistenciaPorParticipante.get(p.id) ?? [];
      const nombres = p.nombresEvento || p.usuario.nombres || '';
      const apellido = p.apellidoPaternoEvento || p.usuario.apellidoPaterno || '';
      return {
        id: p.id,
        nombre: `${nombres} ${apellido}`.trim() || '—',
        cargo: p.cargo || null,
        cantidadAsistencias: asist.length,
        ultimaAsistencia: asist[0] ?? null,
        dias: [...(diasPorParticipante.get(p.id) ?? [])].sort(),
      };
    };
    const ordenarPersonas = (a: { cantidadAsistencias: number; nombre: string }, b: { cantidadAsistencias: number; nombre: string }) =>
      Number(b.cantidadAsistencias > 0) - Number(a.cantidadAsistencias > 0) || a.nombre.localeCompare(b.nombre, 'es');

    const empresaParticipantes = participantes.filter((p) => p.usuario.rolEvento !== 'FORO');
    const foroParticipantes = participantes.filter((p) => p.usuario.rolEvento === 'FORO');

    const resumenPersonas = (lista: typeof participantes) => {
      const asistentes = lista.filter((p) => asistenciaPorParticipante.has(p.id)).length;
      return { registrados: lista.length, asistentes, sinAsistencia: lista.length - asistentes };
    };

    const empresaIdsTotal = new Set(empresaParticipantes.map((p) => p.empresaevento_id));
    const empresaIdsAsistieron = new Set(
      empresaParticipantes.filter((p) => asistenciaPorParticipante.has(p.id)).map((p) => p.empresaevento_id),
    );

    const listado = participantes
      .map((p) => {
        const asist = asistenciaPorParticipante.get(p.id) ?? [];
        const esForo = p.usuario.rolEvento === 'FORO';
        return {
          id: p.id,
          tipo: esForo ? 'FORO' : 'EMPRESA',
          nombre: `${p.usuario.nombres ?? ''} ${p.usuario.apellidoPaterno ?? ''}`.trim() || '—',
          empresa: esForo ? null : (p.empresaevento?.empresa?.nombre ?? null),
          cantidadAsistencias: asist.length,
          ultimaAsistencia: asist[0] ?? null,
        };
      })
      .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));

    return {
      empresa: {
        ...resumenPersonas(empresaParticipantes),
        empresasRegistradas: empresaIdsTotal.size,
        empresasAsistentes: empresaIdsAsistieron.size,
        empresasSinAsistencia: empresaIdsTotal.size - empresaIdsAsistieron.size,
      },
      foro: resumenPersonas(foroParticipantes),
      // Una fila por empresa (la vista compacta del técnico trabaja con empresas).
      empresas: Array.from(empresaIdsTotal).map((eeId) => {
        const personas = empresaParticipantes.filter((p) => p.empresaevento_id === eeId);
        const detalle = personas.map(detallePersona).sort(ordenarPersonas);
        return {
          empresaEventoId: eeId,
          nombre: personas[0]?.empresaevento?.empresa?.nombre ?? '—',
          registrados: personas.length,
          asistentes: personas.filter((p) => asistenciaPorParticipante.has(p.id)).length,
          totalAsistencias: detalle.reduce((suma, p) => suma + p.cantidadAsistencias, 0),
          personas: detalle,
        };
      }).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')),
      // Usuarios foro: participación individual, se listan por persona.
      foros: foroParticipantes.map(detallePersona).sort(ordenarPersonas),
      listado,
    };
  }

  @Get('public/seguimiento')
  async getSeguimiento(@Query('ee') eeId: string, @Query('t') token: string) {
    const id = Number(eeId);
    if (token !== this.seguimientoToken(id)) throw new UnauthorizedException('Enlace de seguimiento inválido.');
    if (!id) throw new BadRequestException('ID inválido');
    const ee: any = await this.prisma.empresaevento.findUnique({
      where: { id },
      include: {
        empresa: { select: { nombre: true, rubro: true, correoCorporativo: true, urlFotoPerfil: true } },
        evento: { select: { nombre: true, urlLogoEvento: true } },
        empresaeventocomprobantes: { where: { estaActivo: 1 }, orderBy: { id: 'desc' }, take: 1 },
        empresa_usuario: {
          include: { usuario: { select: { nombres: true, apellidoPaterno: true, correo: true } } },
        },
      },
    } as any);
    if (!ee) throw new BadRequestException('Registro no encontrado');
    return {
      id: ee.id,
      empresa: ee.empresa,
      evento: { nombre: ee.evento?.nombre, urlLogoEvento: ee.evento?.urlLogoEvento },
      estadoVerificacionPago: ee.estadoVerificacionPago,
      estadoHabilitacionAcceso: ee.estadoHabilitacionAcceso,
      observacionSobreComprobante: ee.observacionSobreComprobante,
      montoPagado: ee.montoPagado,
      tipoParticipacion: ee.tipoParticipacion,
      numeroParticipantes: ee.numeroParticipantes,
      fechaHoraEnvioComprobante: ee.fechaHoraEnvioComprobante,
      urlComprobante: ee.empresaeventocomprobantes?.[0]?.urlComprobantePagoInscripcion ?? null,
      tieneComprobante: ee.empresaeventocomprobantes?.length > 0,
      encargado: ee.empresa_usuario?.find((eu: any) => eu.esResponsable === 1)?.usuario ?? null,
      participantes: (ee.empresa_usuario ?? []).map((eu: any) => ({
        nombres: eu.usuario?.nombres,
        apellidoPaterno: eu.usuario?.apellidoPaterno,
        correo: eu.usuario?.correo,
        cargo: eu.cargo,
        esResponsable: eu.esResponsable === 1,
      })),
    };
  }

  @Post('public/seguimiento/:id/comprobante')
  async resubirComprobante(@Param('id') id: string, @Body() body: { urlComprobante: string; token: string }) {
    const eeId = Number(id);
    if (body.token !== this.seguimientoToken(eeId)) throw new UnauthorizedException('Enlace de seguimiento inválido.');
    if (!eeId || !body.urlComprobante) throw new BadRequestException('Datos inválidos');

    const ee = await this.prisma.empresaevento.findUnique({ where: { id: eeId } });
    if (!ee) throw new BadRequestException('Registro no encontrado');
    if (ee.estadoVerificacionPago === 'COMPLETADO' || ee.estadoVerificacionPago === 'RECHAZADO') {
      throw new BadRequestException('No se puede modificar el comprobante en el estado actual');
    }

    await this.prisma.$transaction(async (tx) => {
    // Desactivar comprobantes anteriores
    await tx.empresaeventocomprobantes.updateMany({
      where: { empresaEvento_id: eeId, estaActivo: 1 },
      data: { estaActivo: 0 },
    });

    // Crear nuevo comprobante
    await tx.empresaeventocomprobantes.create({
      data: { empresaEvento_id: eeId, urlComprobantePagoInscripcion: body.urlComprobante, estaActivo: 1 },
    });

    // Volver a PENDIENTE — se mantiene la observación para que el encargado y el admin la vean
    await tx.empresaevento.update({
      where: { id: eeId },
      data: {
        estadoVerificacionPago: 'PENDIENTE',
        fechaHoraEnvioComprobante: new Date(),
      },
    });
    }, { isolationLevel: 'Serializable' });

    return { ok: true };
  }

  @Get('public/ciudades')
  async getCiudadesPublic() {
    return this.prisma.ciudad.findMany({
      include: { pais: true },
      orderBy: { nombre: 'asc' },
    });
  }

  @Post('public/registro')
  async registroPublico(@Body() body: any, opciones: { altaAdmin?: boolean } = {}) {
    const eventoId = await this.getPrincipalEventoId();
    if (!eventoId) throw new BadRequestException('No hay evento activo en este momento.');

    const evento = await this.prisma.evento.findUnique({ where: { id: eventoId } });
    if (!evento) throw new BadRequestException('Evento no encontrado.');

    // Estos campos se conservan por compatibilidad, pero representan el período
    // de inscripción. La agenda de reuniones se controla exclusivamente con
    // horariosReunionJson y las fechas propias del evento.
    const ahora = new Date();
    // El alta directa del administrador no depende del período de inscripción.
    if (!opciones.altaAdmin && evento.fechaInicioSolicitudes && ahora < new Date(evento.fechaInicioSolicitudes)) {
      throw new BadRequestException(
        `Las inscripciones abren el ${new Date(evento.fechaInicioSolicitudes).toLocaleString('es-BO', { timeZone: EVENT_TIME_ZONE })}`,
      );
    }
    if (!opciones.altaAdmin && evento.fechaFinSolicitudes && ahora > new Date(evento.fechaFinSolicitudes)) {
      throw new BadRequestException(
        `El período de inscripción cerró el ${new Date(evento.fechaFinSolicitudes).toLocaleString('es-BO', { timeZone: EVENT_TIME_ZONE })}`,
      );
    }

    // ── Saneamiento y validación defensiva de lo que escribe el usuario ──
    const emp = body.empresa || {};
    const nombreLimpio = String(emp.nombre ?? '').replace(/\s+/g, ' ').trim();
    if (nombreLimpio.length < 3 || nombreLimpio.length > 55)
      throw new BadRequestException('El nombre de la empresa debe tener entre 3 y 55 caracteres.');
    if (!/^[a-zA-ZÀ-ÿ0-9\s.,&\-'()]+$/.test(nombreLimpio))
      throw new BadRequestException('El nombre de la empresa contiene caracteres no permitidos.');
    if ((nombreLimpio.match(/[a-zA-ZÀ-ÿ]/g) || []).length < 2)
      throw new BadRequestException('El nombre de la empresa debe incluir al menos 2 letras.');
    const correoLimpio = normalizarCorreo(emp.correoCorporativo);
    const errCorreoEmp = errorCorreo(correoLimpio, 'El correo corporativo');
    if (errCorreoEmp) throw new BadRequestException(errCorreoEmp);
    // Normalizar campos de texto (recorte + tope de longitud según columnas).
    emp.nombre = nombreLimpio;
    emp.correoCorporativo = correoLimpio;
    emp.telefonoWhatsapp = String(emp.telefonoWhatsapp ?? '').trim();
    emp.descripcion = emp.descripcion ? String(emp.descripcion).trim().slice(0, 1000) : emp.descripcion;
    emp.oferta = emp.oferta ? String(emp.oferta).trim().slice(0, 500) : emp.oferta;
    emp.demanda = emp.demanda ? String(emp.demanda).trim().slice(0, 500) : emp.demanda;
    if (emp.interesesBusqueda) emp.interesesBusqueda = String(emp.interesesBusqueda).trim().slice(0, 600);
    // Rubro, país, ciudad y sitio web (límites = columnas de la base).
    emp.rubro = String(emp.rubro ?? '').replace(/\s+/g, ' ').trim();
    if (emp.rubro.length < 2 || emp.rubro.length > 55 || !REGEX_TEXTO_REGISTRO.test(emp.rubro))
      throw new BadRequestException('Selecciona un rubro válido para la empresa.');
    emp.paisNombre = String(emp.paisNombre ?? '').replace(/\s+/g, ' ').trim();
    emp.ciudadNombre = String(emp.ciudadNombre ?? '').replace(/\s+/g, ' ').trim();
    if (emp.paisNombre.length < 2 || emp.paisNombre.length > 45 || !REGEX_LUGAR.test(emp.paisNombre))
      throw new BadRequestException('El país de la empresa no es válido (solo letras, 2 a 45 caracteres).');
    if (emp.ciudadNombre.length < 2 || emp.ciudadNombre.length > 45 || !REGEX_LUGAR.test(emp.ciudadNombre))
      throw new BadRequestException('La ciudad de la empresa no es válida (solo letras, 2 a 45 caracteres).');
    emp.sitioWeb = normalizarSitioWeb(emp.sitioWeb);
    if (emp.sitioWeb === false)
      throw new BadRequestException('El sitio web no es válido. Ejemplo: https://www.tuempresa.com');
    const digitosEmpresa = normalizarTelefono(emp.telefonoWhatsapp).replace(/\D/g, '');
    if (digitosEmpresa.length > 15)
      throw new BadRequestException('El teléfono/WhatsApp de la empresa no puede tener más de 15 dígitos.');
    body.empresa = emp;

    // Verificar duplicado por correo corporativo
    const empresaExistente = await this.prisma.empresa.findFirst({
      where: { correoCorporativo: { equals: correoLimpio, mode: 'insensitive' }, estaActivo: 1 },
    });
    if (empresaExistente) {
      const eeExistente = await this.prisma.empresaevento.findFirst({
        where: { empresa_id: empresaExistente.id, evento_id: eventoId, estaActivo: 1 },
      });
      if (eeExistente) throw new BadRequestException('Esta empresa ya está registrada para el evento actual.');
    }

    // Calcular monto. Si eligió paquete, éste fija el costo y las credenciales
    // incluidas; si no hay paquetes configurados se usa el monto base del evento.
    // El precio se resuelve siempre en el servidor, nunca se toma del cliente.
    const telefonoEmpresa = normalizarTelefono(emp.telefonoWhatsapp);
    if (telefonoEmpresa.length < 7)
      throw new BadRequestException('El telefono/WhatsApp de la empresa no es valido.');
    const empresasConTelefono = await this.prisma.empresa.findMany({
      where: {
        estaActivo: 1,
        empresaevento: { some: { evento_id: eventoId, estaActivo: 1 } },
      },
      select: { id: true, telefonoWhatsapp: true, nombre: true },
    });
    const empresaMismoTelefono = empresasConTelefono.find((e) =>
      normalizarTelefono(e.telefonoWhatsapp) === telefonoEmpresa && e.id !== empresaExistente?.id,
    );
    if (empresaMismoTelefono)
      throw new BadRequestException(`El telefono/WhatsApp ya esta registrado por la empresa "${empresaMismoTelefono.nombre}".`);

    // Se valida todo antes de crear la empresa, la inscripcion o el pago. De ese
    // modo un duplicado no deja una inscripcion sin usuario ni credenciales.
    const participantesEntrada = Array.isArray(body.participantes) ? body.participantes : [];
    if (participantesEntrada.length === 0)
      throw new BadRequestException('Debes registrar al menos un participante.');
    const correosParticipantes = new Set<string>();
    const telefonosParticipantes = new Set<string>();
    if (participantesEntrada.filter((p: any) => p?.esResponsable).length !== 1)
      throw new BadRequestException('Debe haber exactamente un encargado entre los participantes.');
    for (let i = 0; i < participantesEntrada.length; i += 1) {
      const p = participantesEntrada[i];
      const quien = `del participante ${i + 1}`;
      // Nombres, apellidos y cargo con las mismas reglas que los formularios.
      if (p?.nombres !== undefined || p?.apellidoPaterno !== undefined) {
        const campos = [
          ['nombres', 'Los nombres', true],
          ['apellidoPaterno', 'El apellido paterno', true],
          ['apellidoMaterno', 'El apellido materno', false],
        ] as const;
        for (const [campo, etiqueta, obligatorio] of campos) {
          const err = errorNombrePersona(p?.[campo], `${etiqueta} ${quien}`, obligatorio);
          if (err) throw new BadRequestException(err);
        }
      } else {
        // Versiones anteriores de la app envían el nombre completo en un campo.
        const completo = String(p?.nombreCompleto ?? '').replace(/\s+/g, ' ').trim();
        const err = errorNombrePersona(completo, `El nombre completo ${quien}`, true, 130);
        if (err) throw new BadRequestException(err);
        if (completo.split(' ').length < 2) throw new BadRequestException(`Escribe nombre y apellido ${quien}.`);
      }
      const errCargo = errorCargo(p?.cargo, `El cargo ${quien}`);
      if (errCargo) throw new BadRequestException(errCargo);
      if (p) p.cargo = limpiarCargo(p.cargo);
      const correo = normalizarCorreo(p?.correo);
      const telefono = normalizarTelefono(p?.telefono);
      if (telefono.replace(/\D/g, '').length > 15)
        throw new BadRequestException(`El telefono ${quien} no puede tener más de 15 dígitos.`);
      const errCorreoP = errorCorreo(correo, `El correo ${quien}`);
      if (errCorreoP) throw new BadRequestException(errCorreoP);
      // Un correo por registro: el corporativo no puede repetirse en ninguna persona.
      if (correo === normalizarCorreo(body.empresa?.correoCorporativo))
        throw new BadRequestException(`El correo ${quien} es el mismo que el correo corporativo. Cada correo solo puede usarse una vez: usa un correo personal para cada participante.`);
      const errTelP = errorTelefono(p?.telefono, `El teléfono ${quien}`);
      if (errTelP) throw new BadRequestException(errTelP);
      if (correosParticipantes.has(correo))
        throw new BadRequestException(`El correo ${correo} esta repetido entre los participantes.`);
      if (telefono.length < 7)
        throw new BadRequestException(`El telefono del participante ${i + 1} no es valido.`);
      if (telefonosParticipantes.has(telefono))
        throw new BadRequestException(`El telefono del participante ${i + 1} esta repetido.`);
      correosParticipantes.add(correo);
      telefonosParticipantes.add(telefono);
    }
    const usuariosConCorreo = await this.prisma.usuario.findMany({
      where: {
        OR: [...correosParticipantes].map((correo) => ({ correo: { equals: correo, mode: 'insensitive' as const } })),
      },
      select: {
        id: true, correo: true, rolEvento: true,
        empresa_usuario: {
          where: { estaActivo: 1, empresaevento: { evento_id: eventoId, estaActivo: 1 } },
          select: { id: true },
        },
      },
      orderBy: [{ estaActivo: 'desc' }, { id: 'desc' }],
    });
    const usuarioPorCorreo = new Map<string, (typeof usuariosConCorreo)[number]>();
    for (const usuario of usuariosConCorreo) {
      const correo = normalizarCorreo(usuario.correo);
      if (!usuarioPorCorreo.has(correo)) usuarioPorCorreo.set(correo, usuario);
    }
    for (const usuario of usuarioPorCorreo.values()) {
      if (['ADMINISTRADOR', 'TECNICO', 'TECNICO_EVENTOS'].includes(usuario.rolEvento))
        throw new BadRequestException(`El correo ${usuario.correo} pertenece a una cuenta interna y no puede registrarse como participante.`);
      if (usuario.empresa_usuario.length > 0)
        throw new BadRequestException(`El correo ${usuario.correo} ya esta registrado en el evento actual.`);
    }
    const participantesConTelefono = await this.prisma.empresa_usuario.findMany({
      where: {
        estaActivo: 1,
        empresaevento: { evento_id: eventoId, estaActivo: 1 },
      },
      select: { usuario_id: true, telefonoEvento: true, usuario: { select: { telefono: true } } },
    });
    for (const participante of participantesEntrada) {
      const correo = normalizarCorreo(participante?.correo);
      const telefono = normalizarTelefono(participante?.telefono);
      const usuarioReutilizable = usuarioPorCorreo.get(correo);
      const usadoPorOtro = participantesConTelefono.some((vinculo) =>
        normalizarTelefono(vinculo.telefonoEvento || vinculo.usuario.telefono) === telefono &&
        vinculo.usuario_id !== usuarioReutilizable?.id,
      );
      if (usadoPorOtro)
        throw new BadRequestException(`El telefono del participante con correo ${correo} ya esta asociado a otra cuenta.`);
    }

    const paqueteIdSolicitado = body.participacion?.paquete_id
      ? Number(body.participacion.paquete_id)
      : null;
    if (!paqueteIdSolicitado) {
      throw new BadRequestException('Este evento todavía no tiene paquetes de inscripción disponibles.');
    }
    let paqueteElegido:
      | { id: number; costo: any; credencialesIncluidas: number; tipoParticipacion: string; tipoPaquete: string }
      | null = null;
    if (paqueteIdSolicitado) {
      const p = await this.prisma.paquete.findFirst({
        where: { id: paqueteIdSolicitado, evento_id: eventoId, estaActivo: 1 },
        select: { id: true, costo: true, credencialesIncluidas: true, tipoParticipacion: true, tipoPaquete: true },
      });
      if (!p) throw new BadRequestException('El paquete seleccionado no está disponible.');
      paqueteElegido = p;
      if (participantesEntrada.length > p.credencialesIncluidas)
        throw new BadRequestException(`El paquete elegido incluye ${p.credencialesIncluidas} credencial(es) y se registraron ${participantesEntrada.length} personas.`);
    }
    // Un paquete FORO es una inscripción personal: como máximo una credencial,
    // aunque el paquete tenga configuradas más (defensivo, no debería pasar).
    const esRegistroForo = paqueteElegido?.tipoPaquete === 'FORO';
    if (esRegistroForo && participantesEntrada.length > 1)
      throw new BadRequestException('La inscripción de foro es individual: registra un solo participante.');

    // Con paquete, el número de personas y la modalidad los define el paquete:
    // en el registro ya no se eligen a mano. Sin paquete (evento sin paquetes
    // configurados) se conserva el comportamiento anterior.
    const numParticipantes = paqueteElegido
      ? paqueteElegido.credencialesIncluidas
      : Number(body.participacion?.numeroParticipantes) || 1;
    const tipoParticipacion = paqueteElegido
      ? paqueteElegido.tipoParticipacion
      : (body.participacion?.tipoParticipacion || 'PRESENCIAL');

    const costoBase = paqueteElegido
      ? Number(paqueteElegido.costo)
      : Number(evento.montoBaseIncripcionBolivianos);
    const incluidos = paqueteElegido
      ? paqueteElegido.credencialesIncluidas
      : evento.cantidadParticipantesIncluidos;
    const numExtra = Math.max(0, numParticipantes - incluidos);
    const monto = costoBase + numExtra * evento.costoParticipanteExtra;

    // Resolve pais / ciudad from names (frontend sends paisNombre + ciudadNombre)
    const paisNombre = body.empresa.paisNombre;
    const ciudadNombre = body.empresa.ciudadNombre;
    let paisRec = await this.prisma.pais.findFirst({ where: { nombre: paisNombre } });
    if (!paisRec) paisRec = await this.prisma.pais.create({ data: { nombre: paisNombre } });
    let ciudadRec = await this.prisma.ciudad.findFirst({ where: { nombre: ciudadNombre, pais_id: paisRec.id } });
    if (!ciudadRec) ciudadRec = await this.prisma.ciudad.create({ data: { nombre: ciudadNombre, pais_id: paisRec.id } });

    // Crear o reusar empresa. Cuando el mismo correo corporativo participa en
    // otro evento, prevalecen los datos enviados en la inscripción más reciente.
    // Se conservan el código y los archivos ya guardados (foto/PDF).
    const registroCreado = await this.prisma.$transaction(async (tx) => {
    const datosEmpresaRegistro = {
        ciudad_id: ciudadRec.id,
        nombre: body.empresa.nombre,
        rubro: body.empresa.rubro,
        sitioWeb: body.empresa.sitioWeb || null,
        descripcion: body.empresa.descripcion || null,
        telefonoWhatsapp: body.empresa.telefonoWhatsapp,
        correoCorporativo: body.empresa.correoCorporativo,
        urlFotoPerfil: '',
        oferta: body.empresa.oferta || null,
        demanda: body.empresa.demanda || null,
        interesesBusqueda: body.empresa.interesesBusqueda || null,
        estaActivo: 1,
    };
    // La foto/logo ya guardada de una empresa que vuelve a inscribirse se conserva.
    delete (datosEmpresaRegistro as any).urlFotoPerfil;
    const empresa = empresaExistente
      ? await tx.empresa.update({
          where: { id: empresaExistente.id },
          data: { ...datosEmpresaRegistro, creado_modificado_fecha: new Date() },
        })
      : await tx.empresa.create({ data: { ...datosEmpresaRegistro, urlFotoPerfil: '' } });
    // Crear empresaevento
    const ee = await tx.empresaevento.create({
      data: {
        empresa_id: empresa.id,
        evento_id: eventoId,
        paquete_id: paqueteElegido?.id ?? null,
        tipoParticipacion,
        estadoHabilitacionAcceso: 'NO_HABILITADO',
        montoPagado: monto,
        estadoVerificacionPago: 'PENDIENTE',
        fechaHoraEnvioComprobante: new Date(),
        numeroParticipantes: numParticipantes,
        estaActivo: 1,
      },
    });

    // Crear comprobante si existe URL
    if (body.comprobante?.urlComprobante) {
      await tx.empresaeventocomprobantes.create({
        data: {
          empresaEvento_id: ee.id,
          urlComprobantePagoInscripcion: body.comprobante.urlComprobante,
          estaActivo: 1,
        },
      });
    }

    // Crear participantes (usuario + empresa_usuario)
    // Mientras la inscripción está pendiente la cuenta queda con una contraseña
    // aleatoria que nadie conoce: la real se genera y envía al aprobar el pago.
    // (Antes era una contraseña fija conocida.)
    const defaultPass = await bcrypt.hash(randomBytes(24).toString('base64url'), 10);
    const participantesCreados: any[] = [];
    const participantesOmitidos: any[] = [];
    const correosVistos = new Set<string>();

    for (const p of (body.participantes || [])) {
      // Soporte para campos separados (nuevo) o nombre completo (legacy)
      let nombres: string, apellidoPaterno: string, apellidoMaterno: string | null;
      if (p.nombres) {
        nombres = p.nombres.trim() || 'Sin nombre';
        apellidoPaterno = (p.apellidoPaterno || '').trim() || 'Participante';
        apellidoMaterno = p.apellidoMaterno?.trim() || null;
      } else {
        // 2 palabras: nombre + apellido; 3: nombre + 2 apellidos; 4+: 2 nombres + apellidos.
        const partes = (p.nombreCompleto || '').trim().split(/\s+/).filter(Boolean);
        const nNombres = partes.length >= 4 ? 2 : 1;
        nombres = partes.slice(0, nNombres).join(' ') || 'Sin nombre';
        apellidoPaterno = partes[nNombres] || 'Participante';
        apellidoMaterno = partes.length > nNombres + 1 ? partes.slice(nNombres + 1).join(' ') : null;
      }

      // Normalizar email
      const correoNorm = (p.correo ?? '').trim().toLowerCase();
      if (!correoNorm) continue;

      // Deduplicar dentro de la misma inscripción
      if (correosVistos.has(correoNorm)) {
        participantesOmitidos.push({ correo: correoNorm, motivo: 'Email duplicado en la misma inscripción' });
        continue;
      }
      correosVistos.add(correoNorm);

      // La cuenta es global y la inscripción es por evento. Si el correo ya
      // perteneció a otro evento se conserva su contraseña y se crea solamente
      // la nueva membresía empresa_usuario para esta inscripción.
      const existente = await tx.usuario.findFirst({
        where: { correo: { equals: correoNorm, mode: 'insensitive' } },
        orderBy: [{ estaActivo: 'desc' }, { id: 'desc' }],
      });
      if (existente && ['ADMINISTRADOR', 'TECNICO', 'TECNICO_EVENTOS'].includes(existente.rolEvento))
        throw new BadRequestException(`El correo ${correoNorm} pertenece a una cuenta interna.`);

      const usuario = existente
        ? await tx.usuario.update({
            where: { id: existente.id },
            data: { estaActivo: 1, creadoModificadoFecha: new Date() },
          })
        : await tx.usuario.create({
            data: {
              nombres,
              apellidoPaterno,
              apellidoMaterno,
              correo: correoNorm,
              contrasenia: defaultPass,
              telefono: p.telefono || '',
              urlFotoPerfil: '',
              rolEvento: esRegistroForo ? 'FORO' : 'EMPRESA',
              estaActivo: 1,
            },
          });

      await tx.empresa_usuario.create({
        data: {
          empresa_id: empresa.id,
          usuario_id: usuario.id,
          empresaevento_id: ee.id,
          cargo: p.cargo || '',
          esResponsable: p.esResponsable ? 1 : 0,
          nombresEvento: nombres,
          apellidoPaternoEvento: apellidoPaterno,
          apellidoMaternoEvento: apellidoMaterno,
          telefonoEvento: p.telefono || '',
        },
      });

      participantesCreados.push({
        id: usuario.id,
        nombres,
        apellidoPaterno,
        correo: usuario.correo,
        cargo: p.cargo,
        esResponsable: p.esResponsable,
        reutilizado: Boolean(existente),
      });
    }

    // Enviar email de confirmación al encargado
    return { empresa, ee, participantesCreados, participantesOmitidos };
    }, { isolationLevel: 'Serializable', timeout: 20_000 });
    const { empresa, ee, participantesCreados, participantesOmitidos } = registroCreado;
    if (!empresaExistente) await this.asegurarCodigoEmpresa(empresa.id, null, empresa.nombre);

    const encargado = (body.participantes || []).find((p: any) => p.esResponsable);
    // En el alta directa el correo de credenciales lo envía la aprobación.
    if (encargado?.correo && !opciones.altaAdmin) {
      try {
        const baseUrl = process.env.WEB_URL || 'http://localhost:3000';
        const trackingUrl = `${baseUrl}/seguimiento?ee=${ee.id}&t=${this.seguimientoToken(ee.id)}`;
        const transporter = createMailTransporter();
        await transporter.sendMail({
          from: process.env.MAIL_FROM,
          to: encargado.correo,
          cc: ccCorporativo(empresa.correoCorporativo, encargado.correo),
          subject: `Solicitud de inscripción recibida — ${evento.nombre ?? 'Rueda de Negocios'}`,
          attachments: EMAIL_LOGO_ATTACHMENTS,
          html: `${EMAIL_LOGO_HTML}
            <div style="font-family:sans-serif;max-width:540px;margin:0 auto;padding:32px;background:#f9fafb;border-radius:12px">
              <h2 style="color:#449D3A;margin-bottom:4px">¡Solicitud recibida con éxito!</h2>
              <p style="color:#374151;margin-bottom:20px">
                Hola <strong>${encargado.nombres ? `${encargado.nombres} ${encargado.apellidoPaterno || ''}`.trim() : encargado.nombreCompleto}</strong>, tu registro como encargado de
                <strong>${empresa.nombre}</strong> en la <strong>${evento.nombre ?? 'Rueda de Negocios'}</strong> fue recibido correctamente.
              </p>
              <div style="background:#fff;border:1px solid #e5e7eb;border-radius:10px;padding:20px;margin-bottom:20px">
                <p style="color:#6b7280;font-size:13px;margin:0 0 12px;font-weight:600;text-transform:uppercase;letter-spacing:.5px">Resumen de inscripción</p>
                <table style="width:100%;border-collapse:collapse">
                  <tr><td style="padding:5px 0;color:#6b7280;font-size:13px;width:150px">Empresa</td><td style="padding:5px 0;font-weight:700;color:#111827">${empresa.nombre}</td></tr>
                  <tr><td style="padding:5px 0;color:#6b7280;font-size:13px">Estado del pago</td><td style="padding:5px 0;font-weight:700;color:#d97706">Pendiente de verificación</td></tr>
                  <tr><td style="padding:5px 0;color:#6b7280;font-size:13px">Participantes</td><td style="padding:5px 0;font-weight:700;color:#111827">${ee.numeroParticipantes}</td></tr>
                  <tr><td style="padding:5px 0;color:#6b7280;font-size:13px">Monto declarado</td><td style="padding:5px 0;font-weight:700;color:#111827">${ee.montoPagado} Bs.</td></tr>
                </table>
              </div>
              <p style="color:#374151;font-size:14px;margin-bottom:20px">
                Nuestro equipo verificará tu comprobante de pago. Te notificaremos por correo cuando tu cuenta esté habilitada.
              </p>
              <a href="${trackingUrl}" style="display:inline-block;background:#449D3A;color:#fff;text-decoration:none;font-weight:700;padding:14px 28px;border-radius:10px;font-size:14px">
                Ver estado de mi inscripción →
              </a>
              <p style="color:#9ca3af;font-size:12px;margin-top:24px">Si no realizaste este registro, ignora este correo.</p>
            </div>
          `,
        });
      } catch (_) { /* no bloquear el registro si falla el correo */ }
    }

    return {
      empresaeventoId: ee.id,
      seguimientoToken: this.seguimientoToken(ee.id),
      empresa: { id: empresa.id, nombre: empresa.nombre, rubro: empresa.rubro },
      empresaevento: {
        id: ee.id,
        numeroParticipantes: ee.numeroParticipantes,
        montoPagado: ee.montoPagado,
        estadoVerificacionPago: ee.estadoVerificacionPago,
        tipoParticipacion: ee.tipoParticipacion,
      },
      participantes: participantesCreados,
      participantesOmitidos,
      totalPagado: monto,
    };
  }

  // ─── REINSCRIPCIÓN: "¿Ya fuiste parte de una edición anterior?" ─────────────
  // 1) codigo: busca el correo en ediciones anteriores y envía un código.
  // 2) verificar: con el código correcto devuelve los datos de la última
  //    participación y un pase temporal (JWT con secreto propio, 60 min).
  // 3) reinscripcion: con el pase, el paquete nuevo, las personas y el
  //    comprobante crea la inscripción usando el mismo registro público (los
  //    datos de la empresa se toman de la base, no del cliente).
  // Los códigos viven en memoria (un solo proceso): vencen en 10 min, admiten
  // 5 intentos y hay 60 s de espera entre envíos. Además aplica RateLimitGuard.
  private readonly codigosReinscripcion = new Map<string, { hash: string; expira: number; intentos: number; enviado: number }>();
  private secretoReinscripcion() { return `${process.env.JWT_SECRET || 'development-only-change-me'}:reinscripcion`; }
  private hashCodigo(correo: string, codigo: string) {
    return createHash('sha256').update(`${correo}|${codigo}|${this.secretoReinscripcion()}`).digest('hex');
  }

  private async eventoConInscripcionAbierta() {
    const evento = await this.getPrincipalEvento();
    if (!evento) throw new BadRequestException('No hay un evento activo en este momento.');
    const ahora = new Date();
    if (evento.fechaInicioSolicitudes && ahora < new Date(evento.fechaInicioSolicitudes))
      throw new BadRequestException(`Las inscripciones abren el ${new Date(evento.fechaInicioSolicitudes).toLocaleString('es-BO', { timeZone: EVENT_TIME_ZONE })}`);
    if (evento.fechaFinSolicitudes && ahora > new Date(evento.fechaFinSolicitudes))
      throw new BadRequestException(`El período de inscripción cerró el ${new Date(evento.fechaFinSolicitudes).toLocaleString('es-BO', { timeZone: EVENT_TIME_ZONE })}`);
    return evento;
  }

  // Última participación (empresa o foro) en otro evento, buscada SOLO por el
  // correo corporativo de la empresa. En el Foro el "correo corporativo" es el
  // de la propia persona, así que también funciona para ellos.
  private async participacionAnterior(correo: string, eventoId: number) {
    const filtroEe = { evento_id: { not: eventoId }, estaActivo: 1, estadoVerificacionPago: { not: 'RECHAZADO' } } as const;
    const porEmpresa = await this.prisma.empresaevento.findMany({
      where: { ...filtroEe, empresa: { estaActivo: 1, correoCorporativo: { equals: correo, mode: 'insensitive' } } },
      select: { id: true, empresa_id: true, evento: { select: { fechaInicioEvento: true } } },
    });
    const candidatos = [...porEmpresa].sort((a, b) =>
      new Date(b.evento.fechaInicioEvento).getTime() - new Date(a.evento.fechaInicioEvento).getTime() || b.id - a.id);
    if (!candidatos.length) return null;
    const ee = await this.prisma.empresaevento.findUnique({
      where: { id: candidatos[0].id },
      include: {
        evento: { select: { nombre: true, edicion: true } },
        paquete: { select: { tipoPaquete: true } },
        empresa: { include: { ciudad: { include: { pais: true } } } },
        empresa_usuario: {
          where: { estaActivo: 1 },
          orderBy: [{ esResponsable: 'desc' }, { id: 'asc' }],
          include: { usuario: { select: { correo: true, nombres: true, apellidoPaterno: true, apellidoMaterno: true, telefono: true, rolEvento: true } } },
        },
      },
    });
    if (!ee) return null;
    const esForo = ee.paquete?.tipoPaquete === 'FORO' || ee.empresa.rubro === 'Foro'
      || ee.empresa_usuario.some((eu) => eu.usuario.rolEvento === 'FORO');
    return { ee, tipo: esForo ? 'FORO' as const : 'EMPRESA' as const };
  }

  private async yaInscritoEnEvento(correo: string, empresaId: number, tipo: 'EMPRESA' | 'FORO', eventoId: number) {
    const persona = await this.prisma.empresa_usuario.findFirst({
      where: { estaActivo: 1, usuario: { correo: { equals: correo, mode: 'insensitive' } }, empresaevento: { evento_id: eventoId, estaActivo: 1 } },
      select: { id: true },
    });
    if (persona) return true;
    if (tipo === 'FORO') return false;
    const empresa = await this.prisma.empresaevento.findFirst({ where: { empresa_id: empresaId, evento_id: eventoId, estaActivo: 1 }, select: { id: true } });
    return Boolean(empresa);
  }

  @Post('public/reinscripcion/codigo')
  async reinscripcionCodigo(@Body() body: { correo?: string }) {
    const correo = normalizarCorreo(body?.correo);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo) || correo.length > 105)
      throw new BadRequestException('Escribe un correo válido.');
    const evento = await this.eventoConInscripcionAbierta();
    const anterior = await this.participacionAnterior(correo, evento.id);
    if (!anterior) {
      // ¿Es el correo personal de alguien que participó con una empresa? Se le
      // indica que use el corporativo (enmascarado) sin revelar más datos.
      const comoPersona = await this.prisma.empresa_usuario.findFirst({
        where: { estaActivo: 1, usuario: { correo: { equals: correo, mode: 'insensitive' } },
          empresaevento: { evento_id: { not: evento.id }, estaActivo: 1 }, empresa: { estaActivo: 1 } },
        orderBy: { id: 'desc' },
        select: { empresa: { select: { correoCorporativo: true } } },
      });
      const corp = comoPersona?.empresa?.correoCorporativo;
      if (corp && normalizarCorreo(corp) !== correo)
        throw new BadRequestException(`Ese correo es de un participante. Para volver a inscribir a la empresa usa su correo corporativo (${enmascararCorreo(normalizarCorreo(corp))}); ahí llegará el código y todos los avisos.`);
      throw new BadRequestException('No encontramos ninguna empresa de ediciones anteriores con ese correo corporativo. Si participaste en el Foro, usa el correo con el que te inscribiste; si no, regístrate como nuevo participante.');
    }
    if (await this.yaInscritoEnEvento(correo, anterior.ee.empresa_id, anterior.tipo, evento.id))
      throw new BadRequestException(anterior.tipo === 'FORO'
        ? 'Ya estás inscrito en esta edición. Inicia sesión o revisa el estado de tu inscripción en tu correo.'
        : `"${anterior.ee.empresa.nombre}" ya está inscrita en esta edición. Inicia sesión o revisa el estado de la inscripción en tu correo.`);

    const previo = this.codigosReinscripcion.get(correo);
    if (previo && Date.now() - previo.enviado < 60_000)
      throw new BadRequestException(`Espera ${Math.ceil((60_000 - (Date.now() - previo.enviado)) / 1000)} segundos para pedir otro código.`);
    const codigo = String(randomInt(100000, 1000000));
    try {
      await createMailTransporter().sendMail({
        from: process.env.MAIL_FROM,
        to: correo,
        subject: `Tu código para inscribirte en ${evento.nombre ?? 'la Rueda de Negocios'}`,
        attachments: EMAIL_LOGO_ATTACHMENTS,
        html: `${EMAIL_LOGO_HTML}
          <div style="font-family:sans-serif;max-width:480px;margin:0 auto;padding:32px;background:#f9fafb;border-radius:12px">
            <h2 style="color:#449D3A;margin-bottom:8px">¡Qué bueno tenerte de vuelta!</h2>
            <p style="color:#374151;margin-bottom:24px">Usa este código para inscribirte en <strong>${evento.nombre ?? 'la nueva edición'}</strong> con los datos de tu participación anterior.</p>
            <div style="background:#fff;border:2px solid #449D3A;border-radius:12px;padding:24px;text-align:center;margin-bottom:24px">
              <span style="font-size:36px;font-weight:700;color:#449D3A;letter-spacing:8px">${codigo}</span>
              <p style="color:#9ca3af;font-size:12px;margin:12px 0 0">Válido por <strong>10 minutos</strong></p>
            </div>
            <p style="color:#9ca3af;font-size:12px">Si no lo solicitaste, ignora este correo.</p>
          </div>`,
      });
    } catch {
      throw new BadRequestException('No se pudo enviar el código a tu correo. Intenta de nuevo en unos minutos.');
    }
    this.codigosReinscripcion.set(correo, { hash: this.hashCodigo(correo, codigo), expira: Date.now() + 10 * 60_000, intentos: 0, enviado: Date.now() });
    return { ok: true, tipo: anterior.tipo };
  }

  @Post('public/reinscripcion/verificar')
  async reinscripcionVerificar(@Body() body: { correo?: string; codigo?: string }) {
    const correo = normalizarCorreo(body?.correo);
    const codigo = String(body?.codigo ?? '').replace(/\D/g, '');
    const registro = this.codigosReinscripcion.get(correo);
    if (!registro || Date.now() > registro.expira) {
      this.codigosReinscripcion.delete(correo);
      throw new BadRequestException('El código venció o no existe. Pide uno nuevo.');
    }
    if (registro.intentos >= 5) {
      this.codigosReinscripcion.delete(correo);
      throw new BadRequestException('Demasiados intentos con este código. Pide uno nuevo.');
    }
    if (codigo.length !== 6 || this.hashCodigo(correo, codigo) !== registro.hash) {
      registro.intentos += 1;
      throw new BadRequestException(`Código incorrecto. Te quedan ${5 - registro.intentos} intento(s).`);
    }
    this.codigosReinscripcion.delete(correo);

    const evento = await this.eventoConInscripcionAbierta();
    const anterior = await this.participacionAnterior(correo, evento.id);
    if (!anterior) throw new BadRequestException('Ya no encontramos tu participación anterior.');
    const { ee, tipo } = anterior;
    const token = await this.jwt.signAsync(
      { proposito: 'reinscripcion', correo, empresaId: ee.empresa_id, eeAnteriorId: ee.id, tipo },
      { secret: this.secretoReinscripcion(), expiresIn: '60m' },
    );
    const personas = ee.empresa_usuario.map((eu) => ({
      nombres: eu.nombresEvento || eu.usuario.nombres || '',
      apellidoPaterno: eu.apellidoPaternoEvento || eu.usuario.apellidoPaterno || '',
      apellidoMaterno: (eu.apellidoMaternoEvento ?? eu.usuario.apellidoMaterno) || '',
      cargo: eu.cargo || '',
      correo: eu.usuario.correo,
      telefono: eu.telefonoEvento || eu.usuario.telefono || '',
      esResponsable: eu.esResponsable === 1,
    }));
    const empresa = ee.empresa;
    return {
      token,
      tipo,
      edicionAnterior: { nombre: ee.evento.nombre, edicion: ee.evento.edicion },
      empresa: {
        nombre: empresa.nombre, rubro: empresa.rubro, codigo: empresa.codigo ?? null,
        correoCorporativo: empresa.correoCorporativo, telefonoWhatsapp: empresa.telefonoWhatsapp,
        sitioWeb: empresa.sitioWeb, descripcion: empresa.descripcion, urlFotoPerfil: empresa.urlFotoPerfil || null,
        ciudad: empresa.ciudad?.nombre ?? null, pais: empresa.ciudad?.pais?.nombre ?? null,
      },
      // Foro: una sola persona (la del correo verificado o, si no, la primera).
      participantes: tipo === 'FORO'
        ? [personas.find((p) => normalizarCorreo(p.correo) === correo) ?? personas[0]].filter(Boolean)
        : personas,
    };
  }

  @Post('public/reinscripcion')
  async reinscripcionEnviar(@Body() body: any) {
    let pase: { proposito: string; correo: string; empresaId: number; tipo: 'EMPRESA' | 'FORO' };
    try {
      pase = await this.jwt.verifyAsync(String(body?.token ?? ''), { secret: this.secretoReinscripcion() });
    } catch {
      throw new BadRequestException('Tu verificación venció. Vuelve a pedir el código para continuar.');
    }
    if (pase?.proposito !== 'reinscripcion' || pase.tipo !== 'EMPRESA')
      throw new BadRequestException('Verificación no válida para inscribir una empresa.');
    const evento = await this.eventoConInscripcionAbierta();

    const paquete = await this.prisma.paquete.findFirst({
      where: { id: Number(body?.paquete_id) || 0, evento_id: evento.id, estaActivo: 1, tipoPaquete: { not: 'FORO' } },
      select: { id: true, credencialesIncluidas: true },
    });
    if (!paquete) throw new BadRequestException('Elige un paquete de inscripción disponible de esta edición.');

    const urlComprobante = String(body?.comprobante?.urlComprobante ?? '').trim();
    if (!urlComprobante || urlComprobante.length > 505)
      throw new BadRequestException('Sube el comprobante de pago del paquete elegido.');

    const entrada = Array.isArray(body?.participantes) ? body.participantes : [];
    if (entrada.length < 1) throw new BadRequestException('Registra al menos al encargado de la empresa.');
    if (entrada.length > paquete.credencialesIncluidas)
      throw new BadRequestException(`El paquete elegido incluye ${paquete.credencialesIncluidas} credencial(es); registraste ${entrada.length} personas.`);
    if (entrada.filter((p: any) => p?.esResponsable).length !== 1)
      throw new BadRequestException('Marca exactamente a una persona como encargada de la empresa.');
    const participantes = entrada.map((p: any, i: number) => {
      const nombres = String(p?.nombres ?? '').replace(/\s+/g, ' ').trim();
      const apellidoPaterno = String(p?.apellidoPaterno ?? '').replace(/\s+/g, ' ').trim();
      const apellidoMaterno = String(p?.apellidoMaterno ?? '').replace(/\s+/g, ' ').trim();
      const cargo = String(p?.cargo ?? '').replace(/\s+/g, ' ').trim();
      const errNom = errorNombrePersona(nombres, `Los nombres de la persona ${i + 1}`)
        || errorNombrePersona(apellidoPaterno, `El apellido paterno de la persona ${i + 1}`)
        || errorNombrePersona(apellidoMaterno, `El apellido materno de la persona ${i + 1}`, false)
        || errorCorreo(p?.correo, `El correo de la persona ${i + 1}`)
        || errorTelefono(p?.telefono, `El teléfono de la persona ${i + 1}`);
      if (errNom) throw new BadRequestException(errNom);
      const errCargo = errorCargo(cargo, `El cargo de la persona ${i + 1}`);
      if (errCargo) throw new BadRequestException(errCargo);
      return { nombres, apellidoPaterno, apellidoMaterno: apellidoMaterno || null, cargo,
        correo: normalizarCorreo(p?.correo), telefono: String(p?.telefono ?? '').trim(), esResponsable: Boolean(p?.esResponsable) };
    });

    const empresa = await this.prisma.empresa.findFirst({
      where: { id: pase.empresaId, estaActivo: 1 },
      include: { ciudad: { include: { pais: true } } },
    });
    if (!empresa) throw new BadRequestException('La empresa de tu participación anterior ya no está disponible.');

    // Mismo registro público: valida duplicados, teléfonos, período, crea la
    // inscripción pendiente, el comprobante y envía el correo de seguimiento.
    return this.registroPublico({
      empresa: {
        nombre: empresa.nombre, rubro: empresa.rubro, sitioWeb: normalizarSitioWeb(empresa.sitioWeb) || null, descripcion: empresa.descripcion,
        telefonoWhatsapp: empresa.telefonoWhatsapp, correoCorporativo: empresa.correoCorporativo,
        oferta: empresa.oferta, demanda: empresa.demanda, interesesBusqueda: empresa.interesesBusqueda,
        paisNombre: empresa.ciudad?.pais?.nombre ?? 'Bolivia', ciudadNombre: empresa.ciudad?.nombre ?? 'Trinidad',
      },
      participacion: { paquete_id: paquete.id },
      participantes,
      comprobante: { urlComprobante },
    });
  }

  @Get('public/actividades')
  async getPublicActividades() {
    const evento = await this.getPrincipalEvento();
    if (!evento) return [];
    return this.prisma.actividadprograma.findMany({
      where: this.filtroActividadOperativa(evento),
      orderBy: [{ fechaActividad: 'asc' }, { horaInicioActividad: 'asc' }],
    });
  }

  // ─── HELPER: get principal event id ─────────────────────────────────────────

  private async getPrincipalEventoId(): Promise<number | null> {
    const evento = await this.prisma.evento.findFirst({
      where: { esPrincipal: 1, estaActivo: { not: 0 } },
    });
    return evento?.id ?? null;
  }

  private async getPrincipalEvento(): Promise<any | null> {
    return this.prisma.evento.findFirst({
      where: { esPrincipal: 1, estaActivo: { not: 0 } },
    });
  }

  // Una reunión operativa debe pertenecer al evento vigente y conservar activas
  // a ambas inscripciones. Deliberadamente NO filtra por la ventana de fechas
  // configurada en horariosReunionJson: esa ventana solo define qué horarios se
  // OFRECEN para agendar reuniones nuevas (ver generarCandidatosInicioTecnico/
  // generarFranjas). Si se usara aquí también, una reunión ya confirmada podía
  // desaparecer de las vistas de staff (y volverse imposible de gestionar) con
  // solo reconfigurar la logística del evento después de agendarla — el
  // evento_id ya basta para no mezclar reuniones de otra edición del evento.
  private filtroReunionOperativa(evento: any): any {
    return {
      evento_id: evento.id,
      estaActivo: 1,
      solicitudreunion: {
        empresaevento_solicitudreunion_empresaEvento_idToempresaevento: {
          estaActivo: 1,
          empresa: { estaActivo: 1 },
        },
        empresaevento_solicitudreunion_empresaEventorReceptora_idToempresaevento: {
          estaActivo: 1,
          empresa: { estaActivo: 1 },
        },
      },
    };
  }

  private filtroSolicitudOperativa(evento: any): any {
    const { start, end } = this.ventanaReunionesEvento(evento);
    return {
      estaActivo: 1,
      fechaHoraInicioPropuesta: { gte: start },
      fechaHoraFinPropuesta: { lte: end },
      empresaevento_solicitudreunion_empresaEvento_idToempresaevento: {
        evento_id: evento.id, estaActivo: 1, empresa: { estaActivo: 1 },
      },
      empresaevento_solicitudreunion_empresaEventorReceptora_idToempresaevento: {
        evento_id: evento.id, estaActivo: 1, empresa: { estaActivo: 1 },
      },
    };
  }

  private filtroActividadOperativa(evento: any): any {
    const fechas = this.fechasEvento(evento);
    if (fechas.length === 0) return { id: -1 };
    return {
      evento_id: evento.id,
      estaActivo: 1,
      // 'Inactivo' retira la actividad del programa sin borrarla: no se
      // publica. El panel de admin sí sigue viéndola para poder reactivarla.
      estadoActividad: { not: 'Inactivo' },
      fechaActividad: {
        gte: new Date(`${fechas[0]}T00:00:00.000Z`),
        lte: new Date(`${fechas[fechas.length - 1]}T23:59:59.999Z`),
      },
    };
  }

  private validarFechaActividad(evento: any, fechaActividad: string) {
    const fecha = String(fechaActividad ?? '').slice(0, 10);
    const validas = this.fechasEvento(evento);
    // Decir cuáles son las fechas válidas evita el ensayo y error: el evento
    // suele durar uno o dos días y no siempre coincide con la fecha actual.
    if (!validas.includes(fecha))
      throw new BadRequestException(
        `La fecha debe estar dentro del evento. Fechas válidas: ${validas.join(', ')}.`);
  }

  private contextoAsistenciaEvento(evento: { fechaInicioEvento: Date; fechaFinEvento: Date }) {
    const inicio = new Date(evento.fechaInicioEvento);
    const fin = new Date(evento.fechaFinEvento);
    const heredadoUnDia = inicio.getUTCHours() === 0 && inicio.getUTCMinutes() === 0 &&
      fin.getUTCHours() === 0 && fin.getUTCMinutes() === 0 &&
      fin.getTime() - inicio.getTime() === 24 * 60 * 60 * 1000;
    const hoy = claveFechaBolivia(new Date());
    const primerDia = heredadoUnDia ? claveFechaUtc(inicio) : claveFechaBolivia(inicio);
    const finAjustado = !heredadoUnDia && fin > inicio && horaMinutoBolivia(fin).hhmm === '00:00'
      ? new Date(fin.getTime() - 1)
      : fin;
    const ultimoDia = heredadoUnDia ? primerDia : claveFechaBolivia(finAjustado);
    if (hoy < primerDia || hoy > ultimoDia)
      throw new BadRequestException(`La asistencia solo puede registrarse durante el evento (${primerDia} al ${ultimoDia}).`);
    // El límite de usos de una credencial es uno por cada día que dura el
    // evento (un evento de 2 días habilita 2 usos en total, uno de 3 días
    // habilita 3, etc.), no un cupo que se reinicia cada día.
    const diasEvento = Math.round((new Date(`${ultimoDia}T00:00:00.000Z`).getTime() - new Date(`${primerDia}T00:00:00.000Z`).getTime()) / 86_400_000) + 1;
    return { hoy, fechaAsistencia: new Date(`${hoy}T00:00:00.000Z`), diasEvento: Math.max(1, diasEvento) };
  }

  // Info pública del evento principal — usada por la web para el favicon y el título.
  @Get('evento-principal')
  async getEventoPrincipalPublico() {
    const eventoId = await this.getPrincipalEventoId();
    if (!eventoId) return { nombre: null, urlLogoEvento: null };
    const ev = await this.prisma.evento.findUnique({
      where: { id: eventoId },
      select: { nombre: true, urlLogoEvento: true },
    });
    return { nombre: ev?.nombre ?? null, urlLogoEvento: ev?.urlLogoEvento ?? null };
  }

  // ─── DASHBOARD ───────────────────────────────────────────────────────────────

  @Get('admin/dashboard/stats')
  async getDashboardStats() {
    const evento = await this.getPrincipalEvento();
    const eventoId = evento?.id ?? null;

    const eventoFilter = eventoId ? { evento_id: eventoId } : {};
    const empresasCount = eventoId
      ? await this.prisma.empresaevento.count({ where: { evento_id: eventoId, estaActivo: 1 } })
      : 0;
    const pagosPendientesCount = await this.prisma.empresaevento.count({
      where: { ...eventoFilter, estadoVerificacionPago: 'PENDIENTE', estaActivo: 1 },
    });
    const reunionesCount = evento
      ? await this.prisma.reunion.count({ where: this.filtroReunionOperativa(evento) })
      : 0;
    const mesasActivasCount = eventoId
      ? await this.prisma.mesa.count({ where: { estaActivo: 1, evento_id: eventoId } })
      : 0;
    const eventosCount = await this.prisma.evento.count({ where: { estaActivo: { not: 0 } } });
    const impacto = evento ? await this.resumenImpactoEvento(evento) : null;

    const recentActivityRaw = await this.prisma.empresaevento.findMany({
      take: 5,
      where: eventoId ? { evento_id: eventoId } : {},
      orderBy: { fechaCreacion: 'desc' },
      include: { empresa: true, evento: true },
    });

    const recentActivity = recentActivityRaw.map((ee) => ({
      id: ee.id,
      user: ee.empresa.nombre,
      subtext: ee.empresa.rubro,
      action: ee.tipoParticipacion,
      table: '-',
      time: ee.fechaCreacion.toISOString(),
      status: ee.estadoVerificacionPago,
      initials: ee.empresa.nombre.substring(0, 2).toUpperCase(),
      avatarBg: 'bg-green-200',
      statusColors:
        ee.estadoVerificacionPago === 'COMPLETADO'
          ? 'bg-green-100 text-green-700'
          : 'bg-orange-100 text-orange-700',
    }));

    return {
      stats: [
        { name: 'Empresas', value: empresasCount.toString(), change: '+0%', color: 'text-green-600', bg: 'bg-green-100', icon: '🏢' },
        { name: 'Pagos Pendientes', value: pagosPendientesCount.toString(), change: '+0%', color: 'text-orange-500', bg: 'bg-orange-100', icon: '💳' },
        { name: 'Reuniones', value: reunionesCount.toString(), change: '+0%', color: 'text-blue-500', bg: 'bg-blue-100', icon: '🤝' },
        { name: 'Mesas Activas', value: mesasActivasCount.toString(), change: '0%', color: 'text-purple-500', bg: 'bg-purple-100', icon: '🪑' },
        { name: 'Eventos', value: eventosCount.toString(), change: '0%', color: 'text-indigo-500', bg: 'bg-indigo-100', icon: '📅' },
      ],
      recentActivity,
      pagosPendientesCount,
      topEmpresas: (impacto?.ranking ?? []).slice(0, 5).map((fila: any) => ({
        empresaEventoId: fila.empresaEventoId,
        nombre: fila.nombre,
        reuniones: fila.reuniones,
      })),
    };
  }

  // ─── NOTIFICACIONES ADMIN ────────────────────────────────────────────────────

  @Get('admin/notificaciones')
  async getAdminNotificaciones() {
    const eventoId = await this.getPrincipalEventoId();
    const eventoFilter = eventoId ? { evento_id: eventoId } : {};

    // Foro y empresa comparten el mismo mecanismo de pago, pero son cosas distintas:
    // cada aviso dice de cuál se trata y se cuentan por separado.
    const incluirPersona = { empresa: true, empresa_usuario: { where: { esResponsable: 1 }, take: 1, include: { usuario: { select: { nombres: true, apellidoPaterno: true } } } } };
    const pagosPendientes = await this.prisma.empresaevento.findMany({
      where: { ...eventoFilter, estadoVerificacionPago: 'PENDIENTE', estaActivo: 1 },
      take: 15,
      orderBy: { fechaCreacion: 'desc' },
      include: incluirPersona,
    });

    const pagosObservados = await this.prisma.empresaevento.findMany({
      where: { ...eventoFilter, estadoVerificacionPago: 'OBSERVADO', estaActivo: 1 },
      take: 5,
      orderBy: { fechaCreacion: 'desc' },
      include: incluirPersona,
    });
    const quien = (ee: any) => {
      const u = ee.empresa_usuario?.[0]?.usuario;
      const persona = u ? `${u.nombres} ${u.apellidoPaterno}`.trim() : ee.empresa.nombre;
      const foro = ee.empresa.rubro === 'Foro';
      return { foro, persona, institucion: ee.empresa.nombre };
    };

    const pagosAdicionalesPendientes = eventoId
      ? await this.prisma.empresaeventocomprobantes.findMany({
          where: {
            tipoPago: 'ADICIONAL', estadoPago: 'PENDIENTE', estaActivo: 1,
            empresaevento: { evento_id: eventoId, estaActivo: 1 },
          },
          take: 10,
          orderBy: { fechaCreacion: 'desc' },
          include: { empresaevento: { include: { empresa: true } } },
        })
      : [];

    const mejorasPendientes = eventoId
      ? await this.prisma.empresaeventocomprobantes.findMany({
          where: {
            tipoPago: 'MEJORA', estadoPago: 'PENDIENTE', estaActivo: 1,
            empresaevento: { evento_id: eventoId, estaActivo: 1 },
          },
          take: 10,
          orderBy: { fechaCreacion: 'desc' },
          include: { empresaevento: { include: { empresa: true } }, paqueteDestino: { select: { nombre: true } } },
        })
      : [];

    const empresasRecientes = eventoId
      ? await this.prisma.empresa.findMany({
          where: {
            estaActivo: 1,
            empresaevento: { some: { evento_id: eventoId, estaActivo: 1 } },
          },
          take: 5,
          orderBy: { fechaCreacion: 'desc' },
        })
      : [];

    const notificaciones = [
      ...pagosPendientes.map((ee) => ({
        id: `pago-${ee.id}`,
        tipo: quien(ee).foro ? 'pago_foro_pendiente' : 'pago_pendiente',
        titulo: quien(ee).foro ? 'Pago de Foro pendiente' : 'Pago de empresa pendiente',
        mensaje: quien(ee).foro
          ? `${quien(ee).persona} (${quien(ee).institucion}) envió su comprobante de inscripción al Foro`
          : `${ee.empresa.nombre} envió su comprobante de inscripción`,
        fecha: ee.fechaHoraEnvioComprobante?.toISOString() ?? ee.fechaCreacion.toISOString(),
        enlace: `/admin/pagos/${ee.id}`,
        leida: false,
      })),
      ...pagosObservados.map((ee) => ({
        id: `obs-${ee.id}`,
        tipo: 'pago_observado',
        titulo: quien(ee).foro ? 'Pago de Foro con observación' : 'Pago de empresa con observación',
        mensaje: quien(ee).foro ? `${quien(ee).persona} tiene un pago de Foro con observaciones` : `${ee.empresa.nombre} tiene un pago con observaciones`,
        fecha: ee.fechaCreacion.toISOString(),
        enlace: `/admin/pagos/${ee.id}`,
        leida: false,
      })),
      ...pagosAdicionalesPendientes.map((pago) => ({
        id: `pago-adicional-${pago.id}`,
        tipo: 'pago_adicional_pendiente',
        titulo: 'Pago adicional pendiente',
        mensaje: `${pago.empresaevento.empresa.nombre} solicitó ${pago.cantidadParticipantes ?? 0} cupo(s) adicional(es)`,
        fecha: pago.fechaCreacion.toISOString(),
        enlace: '/admin/pagos-adicionales',
        leida: false,
      })),
      ...mejorasPendientes.map((pago) => ({
        id: `pago-mejora-${pago.id}`,
        tipo: 'pago_mejora_pendiente',
        titulo: 'Mejora de paquete pendiente',
        mensaje: `${pago.empresaevento.empresa.nombre} pidió mejorar a ${pago.paqueteDestino?.nombre ?? 'un paquete superior'}`,
        fecha: pago.fechaCreacion.toISOString(),
        enlace: '/admin/pagos-adicionales?sub=mejoras',
        leida: false,
      })),
      ...empresasRecientes.map((e) => ({
        id: `emp-${e.id}`,
        tipo: 'empresa_nueva',
        titulo: 'Nueva empresa registrada',
        mensaje: `${e.nombre} (${e.rubro}) se registró en el sistema`,
        fecha: e.fechaCreacion.toISOString(),
        enlace: `/admin/empresas`,
        leida: true,
      })),
    ].sort((a, b) => new Date(b.fecha).getTime() - new Date(a.fecha).getTime()).slice(0, 15);

    return {
      notificaciones,
      totalNoLeidas: pagosPendientes.length + pagosObservados.length + pagosAdicionalesPendientes.length + mejorasPendientes.length,
    };
  }

  // ─── EVENTOS ─────────────────────────────────────────────────────────────────

  @Get('admin/eventos')
  async getEventos() {
    return await this.prisma.evento.findMany({
      where: { estaActivo: { not: 0 } },
      orderBy: [{ esPrincipal: 'desc' }, { fechaCreacion: 'desc' }],
    });
  }

  @Get('admin/eventos/:id')
  async getEventoById(@Param('id') id: string) {
    const evento = await this.prisma.evento.findUnique({
      where: { id: Number(id) },
      include: { eventoreglaqr: { where: { estadoActivo: 1 }, orderBy: { rangoDesde: 'asc' } } },
    });
    if (!evento) return {};
    return { ...evento, imagenesCronograma: this.leerImagenesCronograma(evento) };
  }

  // Un evento puede tener varias imágenes de cronograma (una por día o por
  // jornada). Se guardan como JSON en `imagenesCronograma`; si está vacío se
  // usa la imagen única anterior para no perder lo que ya estaba cargado.
  private leerImagenesCronograma(evento: any): string[] {
    try {
      const lista = JSON.parse(evento?.imagenesCronograma || '[]');
      if (Array.isArray(lista) && lista.length) return lista.filter((u) => typeof u === 'string' && u);
    } catch { /* se usa la imagen única */ }
    return evento?.urlImagenCronogramaCharlas ? [evento.urlImagenCronogramaCharlas] : [];
  }

  private normalizarHorariosPorDia(
    valor: any,
    fechasEsperadas: string[],
    desdePorDefecto: string,
    hastaPorDefecto: string,
    todosLosDiasObligatorios: boolean,
  ): { fecha: string; habilitado: boolean; rangos: { desde: string; hasta: string }[] }[] {
    let entrada = valor;
    if (typeof entrada === 'string') {
      try { entrada = JSON.parse(entrada); } catch { throw new BadRequestException('La configuración de horarios no es válida.'); }
    }
    if (!Array.isArray(entrada) || entrada.length === 0) {
      entrada = fechasEsperadas.map((fecha) => ({
        fecha, habilitado: true, rangos: [{ desde: desdePorDefecto, hasta: hastaPorDefecto }],
      }));
    }
    const horaValida = /^(?:[01]\d|2[0-3]):[0-5]\d$|^24:00$/;
    const porFecha = new Map<string, any>(entrada.map((dia: any) => [String(dia?.fecha || ''), dia]));
    return fechasEsperadas.map((fecha) => {
      const dia = porFecha.get(fecha);
      if (!dia) {
        if (todosLosDiasObligatorios) throw new BadRequestException(`Debes configurar horarios de reunión para el día ${fecha}.`);
        return { fecha, habilitado: true, rangos: [{ desde: desdePorDefecto, hasta: hastaPorDefecto }] };
      }
      const habilitado = dia.habilitado !== false;
      const rangos = habilitado && Array.isArray(dia.rangos) ? dia.rangos.map((r: any) => ({
        desde: String(r?.desde || ''), hasta: String(r?.hasta || ''),
      })) : [];
      if (habilitado && rangos.length === 0) throw new BadRequestException(`Agrega al menos un rango para el día ${fecha}.`);
      rangos.sort((a: any, b: any) => a.desde.localeCompare(b.desde));
      for (let i = 0; i < rangos.length; i += 1) {
        const rango = rangos[i];
        if (!horaValida.test(rango.desde) || !horaValida.test(rango.hasta) || rango.desde >= rango.hasta)
          throw new BadRequestException(`El rango ${rango.desde}-${rango.hasta} del día ${fecha} no es válido.`);
        if (i > 0 && rangos[i - 1].hasta > rango.desde)
          throw new BadRequestException(`Los rangos del día ${fecha} no pueden superponerse.`);
      }
      return { fecha, habilitado, rangos };
    });
  }

  // Control completo de los datos de un evento (crear / editar). Usa la misma
  // función `validarEvento` que la web y la app, más el control de nombre único
  // que solo puede hacerse aquí. Si hay errores responde 400 con TODOS juntos:
  // { message: 'texto', errores: [{ campo, mensaje }] }.
  private async validarEventoOFallar(body: any, eventoId: number | null) {
    const texto = (v: any) => (v == null ? '' : String(v).trim());
    // Fechas: sin valor → null (ya no se usa "ahora" como respaldo silencioso).
    const fecha = (v: any) => {
      const t = texto(v);
      if (!t) return null;
      return new Date(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(t) ? `${t}-04:00` : t);
    };
    let horarios: any = body.horariosReunion;
    if (typeof horarios === 'string') { try { horarios = JSON.parse(horarios); } catch { horarios = [{ fecha: '?', rangos: [{ desde: 'x', hasta: 'x' }] }]; } }
    const opcional = (v: any) => (v === undefined || v === null || v === '' ? null : v);
    const errores = validarEvento({
      nombre: body.nombre, edicion: body.edicion, descripcion: body.descripcion,
      sobreElEvento: body.sobreElEvento, pilaresEvento: body.pilaresEvento,
      inicioEvento: fecha(body.fechaInicioEvento), finEvento: fecha(body.fechaFinEvento),
      inicioInscripciones: fecha(body.fechaInicioSolicitudes), finInscripciones: fecha(body.fechaFinSolicitudes),
      paisEvento: body.paisEvento, ciudadEvento: body.ciudadEvento,
      correoContacto: body.correoContacto, telefonoContacto: body.telefonoContacto,
      enlaceFacebook: body.enlaceFacebook, enlaceInstagram: body.enlaceInstagram,
      enlaceLinkedIn: body.enlaceLinkedIn, enlaceTiktok: body.enlaceTiktok, urlVideoEvento: body.urlVideoEvento,
      urlLogoEvento: body.urlLogoEvento, urlLogoForo: body.urlLogoForo, urlImagenMapaRecinto: body.urlImagenMapaRecinto,
      imagenesCronograma: Array.isArray(body.imagenesCronograma) ? body.imagenesCronograma.filter((u: any) => texto(u)) : [],
      horarios: Array.isArray(horarios) ? horarios.map((d: any) => ({
        fecha: texto(d?.fecha), rangos: d?.habilitado === false || !Array.isArray(d?.rangos) ? [] : d.rangos,
      })) : null,
      cantidadTotalMesasEvento: body.cantidadTotalMesasEvento, capacidadPersonasPorMesa: body.capacidadPersonasPorMesa,
      duracionReunion: body.duracionReunion, tiempoEntreReuniones: body.tiempoEntreReuniones,
      costoParticipanteExtra: body.costoParticipanteExtra,
      montoBaseIncripcionBolivianos: opcional(body.montoBaseIncripcionBolivianos),
      cantidadParticipantesIncluidos: opcional(body.cantidadParticipantesIncluidos),
      maxParticipantesPorEmpresa: opcional(body.maxParticipantesPorEmpresa),
      reglasQR: Array.isArray(body.reglasQR) ? body.reglasQR.map((r: any) => ({ cupos: r?.rangoDesde, urlQR: r?.urlQR })) : [],
    }, { esNuevo: eventoId == null });

    const nombre = texto(body.nombre);
    if (nombre && !errores.some((e) => e.campo === 'nombre')) {
      const repetido = await this.prisma.evento.findFirst({
        where: {
          estaActivo: 1,
          nombre: { equals: nombre, mode: 'insensitive' },
          ...(eventoId != null ? { id: { not: eventoId } } : {}),
        },
        select: { id: true },
      });
      if (repetido) errores.unshift({ campo: 'nombre', mensaje: 'Ya existe otro evento activo con ese nombre.' });
    }
    if (errores.length) {
      throw new BadRequestException({
        statusCode: 400,
        message: errores.length === 1
          ? errores[0].mensaje
          : `Corrige ${errores.length} campos:\n• ${errores.map((e) => e.mensaje).join('\n• ')}`,
        errores,
      });
    }
  }

  private sanitizeEventoData(body: any, esNuevo: boolean) {
    const limpio = (v: any) => (v == null ? null : String(v).trim() || null);
    // Varias imágenes de cronograma: lista de URLs (máx. 12). La primera se
    // copia también en la columna anterior para las apps que aún solo leen esa.
    let imagenesCronograma: string | null | undefined;
    if (body.imagenesCronograma !== undefined) {
      const lista = (Array.isArray(body.imagenesCronograma) ? body.imagenesCronograma : [])
        .filter((u: any) => typeof u === 'string' && u.trim()).map((u: string) => u.trim()).slice(0, 12);
      imagenesCronograma = lista.length ? JSON.stringify(lista) : null;
      if (lista.length) body = { ...body, urlImagenCronogramaCharlas: lista[0] };
    }
    // Los controles datetime-local no incluyen zona horaria. El evento se realiza
    // en Bolivia (UTC-4), por lo que no deben interpretarse con la zona del VPS.
    // (Las fechas ya fueron exigidas por validarEventoOFallar.)
    const fechaBolivia = (v: any) => {
      const texto = String(v);
      return new Date(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(texto) ? `${texto}-04:00` : texto);
    };
    const fechaInicioEvento = fechaBolivia(body.fechaInicioEvento);
    const fechaFinEvento = fechaBolivia(body.fechaFinEvento);
    const fechaInicioInscripciones = fechaBolivia(body.fechaInicioSolicitudes);
    const fechaFinInscripciones = fechaBolivia(body.fechaFinSolicitudes);
    const eventoParaHorarios = {
      fechaInicioEvento, fechaFinEvento,
      fechaInicioSolicitudes: fechaInicioInscripciones,
      fechaFinSolicitudes: fechaFinInscripciones,
    };
    const ventanaHorarios = this.ventanaReunionesEvento(eventoParaHorarios);
    const fechas = this.fechasReunionesEvento(eventoParaHorarios);
    const usaPeriodoInscripciones = Boolean(fechaInicioInscripciones && fechaFinInscripciones);
    const inicioHHMM = usaPeriodoInscripciones ? '00:00' : horaMinutoBolivia(ventanaHorarios.start).hhmm;
    const finPartes = horaMinutoBolivia(ventanaHorarios.end);
    const finHHMM = usaPeriodoInscripciones || (finPartes.hora === 0 && finPartes.minuto === 0)
      ? '24:00'
      : finPartes.hhmm;
    const horariosReunion = body.horariosReunion === undefined
      ? undefined
      : this.normalizarHorariosPorDia(body.horariosReunion, fechas, inicioHHMM, finHHMM, true);
    if (horariosReunion?.some((dia) => !dia.habilitado)) {
      throw new BadRequestException('Todos los días del evento deben tener al menos un horario de reuniones.');
    }
    if (horariosReunion?.some((dia) => dia.rangos.some((rango) =>
      rango.desde < inicioHHMM || rango.hasta > finHHMM
    ))) {
      throw new BadRequestException('Los horarios de reuniones deben estar dentro del día configurado para la logística.');
    }
    // Campos que no todos los formularios muestran: si no llegan, al crear se usa
    // el valor por defecto y al editar se conserva el que ya tenía el evento.
    const opcionalNum = (v: any, porDefecto: number) => {
      if (v === undefined || v === null || v === '') return esNuevo ? { valor: porDefecto } : null;
      return { valor: Number(v) };
    };
    const montoBase = opcionalNum(body.montoBaseIncripcionBolivianos, 500);
    const incluidos = opcionalNum(body.cantidadParticipantesIncluidos, 2);
    const maxPorEmpresa = opcionalNum(body.maxParticipantesPorEmpresa, 5);
    return {
      nombre: String(body.nombre).trim().replace(/\s+/g, ' '),
      edicion: String(body.edicion).trim().replace(/\s+/g, ' '),
      descripcion: limpio(body.descripcion),
      fechaInicioEvento,
      fechaFinEvento,
      fechaInicioSolicitudes: fechaInicioInscripciones,
      fechaFinSolicitudes: fechaFinInscripciones,
      duracionReunion: Number(body.duracionReunion),
      tiempoEntreReuniones: Number(body.tiempoEntreReuniones),
      ...(horariosReunion !== undefined ? { horariosReunionJson: JSON.stringify(horariosReunion) } : {}),
      cantidadTotalMesasEvento: Number(body.cantidadTotalMesasEvento),
      capacidadPersonasPorMesa: Number(body.capacidadPersonasPorMesa),
      ...(montoBase ? { montoBaseIncripcionBolivianos: montoBase.valor } : {}),
      ...(incluidos ? { cantidadParticipantesIncluidos: incluidos.valor } : {}),
      ...(maxPorEmpresa ? { maxParticipantesPorEmpresa: maxPorEmpresa.valor } : {}),
      costoParticipanteExtra: Number(body.costoParticipanteExtra),
      urlImagenMapaRecinto: limpio(body.urlImagenMapaRecinto),
      urlImagenCronogramaCharlas: limpio(body.urlImagenCronogramaCharlas),
      ...(imagenesCronograma !== undefined ? { imagenesCronograma } : {}),
      urlLogoEvento: limpio(body.urlLogoEvento),
      urlLogoForo: limpio(body.urlLogoForo),
      sobreElEvento: limpio(body.sobreElEvento),
      urlVideoEvento: limpio(body.urlVideoEvento),
      pilaresEvento: limpio(body.pilaresEvento),
      correoContacto: limpio(body.correoContacto)?.toLowerCase() ?? null,
      telefonoContacto: limpio(body.telefonoContacto),
      enlaceFacebook: limpio(body.enlaceFacebook),
      enlaceInstagram: limpio(body.enlaceInstagram),
      enlaceLinkedIn: limpio(body.enlaceLinkedIn),
      enlaceTiktok: limpio(body.enlaceTiktok),
      ciudadEvento: limpio(body.ciudadEvento),
      paisEvento: limpio(body.paisEvento),
    };
  }

  // Cada fila es un QR para una cantidad exacta de cupos adicionales. El monto
  // lo calcula el servidor (cupos × precio por participante), no se confía en
  // el enviado. Con precio 0 no se guardan QR adicionales.
  private sanitizeReglasQR(reglasQR: any, costoParticipanteExtra: number) {
    if (!Array.isArray(reglasQR) || costoParticipanteExtra <= 0) return [];
    return reglasQR
      .map((r: any) => ({
        rangoDesde: Number(r.rangoDesde),
        rangoHasta: Number(r.rangoDesde),
        monto: Number(r.rangoDesde) * costoParticipanteExtra,
        urlQR: String(r.urlQR).trim(),
      }))
      .sort((a, b) => a.rangoDesde - b.rangoDesde);
  }

  private errorEvento(error: unknown): never {
    if (error instanceof HttpException) throw error;
    throw new BadRequestException(error instanceof Error ? error.message : JSON.stringify(error));
  }

  @Post('admin/eventos')
  async createEvento(@Body() body: any) {
    try {
      await this.validarEventoOFallar(body, null);
      const eventoData = this.sanitizeEventoData(body, true);
      const evento = await this.prisma.evento.create({
        data: {
          ...eventoData,
          montoBaseIncripcionBolivianos: eventoData.montoBaseIncripcionBolivianos ?? 500,
          cantidadParticipantesIncluidos: eventoData.cantidadParticipantesIncluidos ?? 2,
          maxParticipantesPorEmpresa: eventoData.maxParticipantesPorEmpresa ?? 5,
          estaActivo: 1,
          // Un evento nuevo no se publica automáticamente: primero debe tener
          // al menos un paquete y luego el administrador lo activa explícitamente.
          esPrincipal: 0,
          eventoreglaqr: {
            create: this.sanitizeReglasQR(body.reglasQR, eventoData.costoParticipanteExtra),
          },
        },
        include: { eventoreglaqr: true },
      });
      await this.sincronizarMesasEvento(evento.id, evento.cantidadTotalMesasEvento, evento.capacidadPersonasPorMesa);
      return evento;
    } catch (error) {
      this.errorEvento(error);
    }
  }

  @Put('admin/eventos/:id')
  async updateEvento(@Param('id') id: string, @Body() body: any) {
    try {
      const eventId = Number(id);
      if (!Number.isInteger(eventId) || eventId <= 0) throw new BadRequestException('Evento no válido.');
      const existente = await this.prisma.evento.findFirst({ where: { id: eventId, estaActivo: 1 }, select: { id: true } });
      if (!existente) throw new BadRequestException('El evento no existe o fue eliminado.');
      await this.validarEventoOFallar(body, eventId);
      const eventoData = this.sanitizeEventoData(body, false);

      await this.prisma.evento.update({ where: { id: eventId }, data: eventoData });
      await this.sincronizarMesasEvento(eventId, eventoData.cantidadTotalMesasEvento, eventoData.capacidadPersonasPorMesa);

      if (Array.isArray(body.reglasQR) || eventoData.costoParticipanteExtra <= 0) {
        // Eliminación lógica: se desactivan las reglas anteriores y se crean las nuevas
        await this.prisma.eventoreglaqr.updateMany({
          where: { evento_id: eventId, estadoActivo: 1 },
          data: { estadoActivo: 0, fechaModificacion: new Date() },
        });
        const nuevas = this.sanitizeReglasQR(body.reglasQR, eventoData.costoParticipanteExtra);
        if (nuevas.length > 0) {
          await this.prisma.eventoreglaqr.createMany({
            data: nuevas.map((r) => ({ ...r, evento_id: eventId })),
          });
        }
      }

      return await this.prisma.evento.findUnique({
        where: { id: eventId },
        include: { eventoreglaqr: { where: { estadoActivo: 1 }, orderBy: { rangoDesde: 'asc' } } },
      });
    } catch (error) {
      this.errorEvento(error);
    }
  }

  @Put('admin/eventos/:id/set-principal')
  async setEventoPrincipal(@Param('id') id: string) {
    const eventId = Number(id);
    const evento = await this.prisma.evento.findFirst({
      where: { id: eventId, estaActivo: { not: 0 } }, select: { id: true, nombre: true },
    });
    if (!evento) throw new BadRequestException('El evento no existe o está inactivo.');
    const paquetesActivos = await this.prisma.paquete.count({
      where: { evento_id: eventId, estaActivo: 1 },
    });
    if (paquetesActivos === 0) {
      throw new BadRequestException(
        `Configura al menos un paquete de inscripción para "${evento.nombre}" antes de activarlo como evento principal.`,
      );
    }
    return this.prisma.$transaction(async (tx) => {
      await tx.evento.updateMany({ where: {}, data: { esPrincipal: 0 } });
      return tx.evento.update({ where: { id: eventId }, data: { esPrincipal: 1 } });
    });
  }

  @Delete('admin/eventos/:id')
  async deleteEvento(@Param('id') id: string) {
    const eventId = Number(id);
    const evento = await this.prisma.evento.findUnique({ where: { id: eventId } });
    if (!evento) throw new BadRequestException('Evento no encontrado');
    if (evento.esPrincipal === 1) {
      throw new BadRequestException('No puedes eliminar el evento principal. Haz otro evento principal primero.');
    }
    return await this.prisma.evento.update({ where: { id: eventId }, data: { estaActivo: 0 } });
  }

  // ─── EMPRESAS ────────────────────────────────────────────────────────────────

  @Get(['admin/empresas', 'tecnico/empresas'])
  async getEmpresas(
    @Query('search') search?: string,
    @Query('estadoPago') estadoPago?: string,
    @Query('ciudad') ciudad?: string,
    @Query('rubro') rubro?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Req() req?: any,
  ) {
    const take = Number(limit) || 10;
    const skip = (Number(page) - 1) * take || 0;

    const eventoId = await this.getPrincipalEventoId();
    // En Admin > Empresas no se listan las inscripciones de foro: tienen su
    // propia sección (Admin > Foro). El técnico conserva el listado completo.
    const sinForo = String(req?.route?.path ?? req?.path ?? '').includes('admin/');
    const filtroInscripcion: any = { evento_id: eventoId, estaActivo: 1 };
    if (sinForo) filtroInscripcion.empresa_usuario = { none: { usuario: { rolEvento: 'FORO' } } };

    const where: any = { estaActivo: 1 };
    if (eventoId) where.empresaevento = { some: filtroInscripcion };
    else if (sinForo) where.empresa_usuario = { none: { usuario: { rolEvento: 'FORO' } } };
    if (search) {
      const termino = search.trim();
      where.OR = [
        { nombre: { contains: termino, mode: 'insensitive' } },
        { codigo: { contains: termino, mode: 'insensitive' } },
        { correoCorporativo: { contains: termino, mode: 'insensitive' } },
      ];
    }
    if (rubro) where.rubro = { contains: rubro, mode: 'insensitive' };
    if (ciudad) where.ciudad = { nombre: { contains: ciudad, mode: 'insensitive' } };

    const empresas = await this.prisma.empresa.findMany({
      where,
      skip,
      take,
      orderBy: { fechaCreacion: 'desc' },
      include: {
        ciudad: true,
        empresaevento: eventoId
          ? {
              where: { evento_id: eventoId, estaActivo: 1 },
              include: {
                empresa_usuario: { where: { estaActivo: 1 }, select: { id: true } },
                paquete: { select: { id: true, nombre: true, costo: true, nivelMesa: true, credencialesIncluidas: true } },
              },
            }
          : false,
      },
    });

    const total = await this.prisma.empresa.count({ where });

    const result = empresas.map((e) => {
      // `empresaevento` es `false` en el tipo cuando no hay evento principal,
      // así que el include con paquete no se refleja en la inferencia.
      const ee = (e as any).empresaevento?.[0];
      if (estadoPago && ee?.estadoVerificacionPago !== estadoPago) return null;
      return {
        id: e.id,
        nombre: e.nombre,
        codigo: e.codigo,
        rubro: e.rubro,
        ciudad: e.ciudad.nombre,
        telefonoWhatsapp: e.telefonoWhatsapp,
        correoCorporativo: e.correoCorporativo,
        urlFotoPerfil: e.urlFotoPerfil,
        sitioWeb: e.sitioWeb,
        descripcion: e.descripcion,
        fechaCreacion: e.fechaCreacion,
        participantes: ee?.numeroParticipantes ?? 0,
        estadoVerificacionPago: ee?.estadoVerificacionPago ?? 'SIN_REGISTRO',
        estadoHabilitacionAcceso: ee?.estadoHabilitacionAcceso ?? 'SIN_REGISTRO',
        empresaEventoId: ee?.id ?? null,
        numeroParticipantes: ee?.numeroParticipantes ?? 0,
        participantesRegistrados: ee?.empresa_usuario?.length ?? 0,
        montoPagado: ee?.montoPagado ?? null,
        // Paquete al que postuló la empresa, para mostrarlo en el listado.
        paquete: ee?.paquete
          ? {
              id: ee.paquete.id,
              nombre: ee.paquete.nombre,
              costo: Number(ee.paquete.costo),
              nivelMesa: ee.paquete.nivelMesa,
              credencialesIncluidas: ee.paquete.credencialesIncluidas,
            }
          : null,
        tipoParticipacion: ee?.tipoParticipacion ?? null,
      };
    }).filter(Boolean);

    return { data: result, total, page: Number(page) || 1, limit: take };
  }

  // Ficha completa de una empresa para el panel: todo lo que se capturó en el
  // registro (datos, comercial, paquete, participantes y comprobantes).
  @Get('admin/empresas/:id')
  async getEmpresaById(@Param('id') id: string) {
    const eventoId = await this.getPrincipalEventoId();
    const empresa = await this.prisma.empresa.findUnique({
      where: { id: Number(id) },
      include: {
        ciudad: { include: { pais: true } },
        empresaevento: eventoId
          ? {
              where: { evento_id: eventoId, estaActivo: 1 },
              include: {
                empresa_usuario: {
                  where: { estaActivo: 1 },
                  include: { usuario: true },
                  orderBy: [{ esResponsable: 'desc' }, { id: 'asc' }],
                },
                empresaeventocomprobantes: {
                  where: { estaActivo: 1 },
                  orderBy: { fechaCreacion: 'asc' },
                },
                paquete: true,
              },
            }
          : false,
      },
    });
    if (!empresa) throw new BadRequestException('Empresa no encontrada');

    const ee = (empresa as any).empresaevento?.[0] ?? null;
    const empresaSegura = {
      ...empresa,
      empresaevento: Array.isArray((empresa as any).empresaevento)
        ? (empresa as any).empresaevento.map((inscripcion: any) => ({
            ...inscripcion,
            empresa_usuario: (inscripcion.empresa_usuario ?? []).map((eu: any) => ({
              ...eu,
              usuario: this.datosUsuarioDeInscripcion(eu),
            })),
          }))
        : (empresa as any).empresaevento,
    };
    return {
      ...empresaSegura,
      // Se aplana lo del evento para que el panel no tenga que escarbar.
      ficha: {
        pais: (empresa as any).ciudad?.pais?.nombre ?? null,
        ciudad: (empresa as any).ciudad?.nombre ?? null,
        empresaEventoId: ee?.id ?? null,
        paquete: ee?.paquete
          ? { ...ee.paquete, costo: Number(ee.paquete.costo) }
          : null,
        tipoParticipacion: ee?.tipoParticipacion ?? null,
        numeroParticipantes: ee?.numeroParticipantes ?? 0,
        montoPagado: ee?.montoPagado != null ? Number(ee.montoPagado) : null,
        montoEsperado: ee?.montoEsperado != null ? Number(ee.montoEsperado) : null,
        estadoVerificacionPago: ee?.estadoVerificacionPago ?? 'SIN_REGISTRO',
        estadoHabilitacionAcceso: ee?.estadoHabilitacionAcceso ?? 'SIN_REGISTRO',
        motivoRechazoAcceso: ee?.motivoRechazoAcceso ?? null,
        fechaHoraEnvioComprobante: ee?.fechaHoraEnvioComprobante ?? null,
        participantes: (ee?.empresa_usuario ?? []).map((eu: any) => ({
          id: eu.id,
          esResponsable: eu.esResponsable === 1,
          cargo: eu.cargo ?? null,
          urlCredencialQR: eu.urlCredencialQR ?? null,
          nombres: eu.nombresEvento || eu.usuario?.nombres || '',
          apellidoPaterno: eu.apellidoPaternoEvento || eu.usuario?.apellidoPaterno || '',
          apellidoMaterno: eu.apellidoMaternoEvento ?? eu.usuario?.apellidoMaterno ?? null,
          correo: eu.usuario?.correo ?? null,
          telefono: eu.telefonoEvento || eu.usuario?.telefono || null,
        })),
        comprobantes: (ee?.empresaeventocomprobantes ?? []).map((c: any) => ({
          id: c.id,
          tipoPago: c.tipoPago,
          estadoPago: c.estadoPago,
          montoPago: c.montoPago != null ? Number(c.montoPago) : null,
          cantidadParticipantes: c.cantidadParticipantes,
          observacion: c.observacion,
          url: c.urlComprobantePagoInscripcion,
          fechaCreacion: c.fechaCreacion,
        })),
      },
    };
  }

  // Alta directa: el administrador inscribe una empresa y la deja habilitada sin
  // pasar por comprobante de pago. Reutiliza las validaciones del registro
  // público y la aprobación de pago (cuentas, QR y correo de credenciales).
  @Post('admin/empresas')
  async altaDirectaEmpresa(@Body() body: any) {
    // Se valida el monto antes de crear nada, para no dejar una inscripción a medias.
    const montoRecibido = this.leerMontoRecibido(body?.montoRecibido);
    const registro = await this.registroPublico(body, { altaAdmin: true });
    const aprobado: any = await this.aprobarPago(String(registro.empresaeventoId), montoRecibido != null ? { montoRecibido } : {});
    return {
      ok: true,
      empresaeventoId: registro.empresaeventoId,
      empresa: registro.empresa,
      participantes: registro.participantes,
      correosFallidos: aprobado.correosFallidos ?? [],
      credencialesEnviadas: aprobado.credencialesEnviadas ?? false,
    };
  }

  @Put('admin/empresas/:id')
  async updateEmpresa(@Param('id') id: string, @Body() body: any) {
    try {
      const actual = await this.prisma.empresa.findUnique({ where: { id: Number(id) } });
      if (!actual) throw new BadRequestException('Empresa no encontrada');
      const correoNuevo = normalizarCorreo(body.correoCorporativo ?? actual.correoCorporativo);
      exigir(
        errorNombreEmpresa(body.nombre ?? actual.nombre),
        errorTexto(body.rubro ?? actual.rubro, 'El rubro', { min: 3, max: 55 }),
        errorTexto(body.descripcion, 'La descripción', { min: 10, max: 1000, minLetras: 5, obligatorio: false }),
        errorTelefono(body.telefonoWhatsapp ?? actual.telefonoWhatsapp),
        errorCorreo(correoNuevo, 'El correo corporativo'),
      );
      const sitio = body.sitioWeb === undefined ? actual.sitioWeb : normalizarSitioWeb(body.sitioWeb);
      if (sitio === false) throw new BadRequestException('El sitio web no es válido.');
      if (correoNuevo !== normalizarCorreo(actual.correoCorporativo)) {
        const otraEmpresa = await this.prisma.empresa.findFirst({
          where: { id: { not: actual.id }, estaActivo: 1, correoCorporativo: { equals: correoNuevo, mode: 'insensitive' } }, select: { id: true },
        });
        const usuario = await this.prisma.usuario.findFirst({
          where: { estaActivo: 1, correo: { equals: correoNuevo, mode: 'insensitive' } }, select: { id: true },
        });
        if (otraEmpresa || usuario) throw new BadRequestException('Ese correo ya lo usa otra empresa o una persona registrada. El correo corporativo debe ser único.');
      }
      return await this.prisma.empresa.update({
        where: { id: Number(id) },
        data: {
          nombre: String(body.nombre ?? actual.nombre).trim().replace(/\s+/g, ' '),
          rubro: String(body.rubro ?? actual.rubro).trim(),
          sitioWeb: sitio || null,
          descripcion: body.descripcion === undefined ? actual.descripcion : (String(body.descripcion ?? '').trim() || null),
          telefonoWhatsapp: String(body.telefonoWhatsapp ?? actual.telefonoWhatsapp).trim(),
          correoCorporativo: correoNuevo,
          urlFotoPerfil: body.urlFotoPerfil === undefined ? actual.urlFotoPerfil : (body.urlFotoPerfil || null),
        },
      });
    } catch (error) {
      throw new BadRequestException(error instanceof Error ? error.message : 'Error al actualizar empresa');
    }
  }

  @Delete('admin/empresas/:id')
  async deleteEmpresa(@Param('id') id: string) {
    const empresaId = Number(id);
    const eventoId = await this.getPrincipalEventoId();
    const inscripciones = await this.prisma.empresaevento.findMany({
      where: { empresa_id: empresaId, ...(eventoId ? { evento_id: eventoId } : {}), estaActivo: 1 },
      select: { id: true, empresa_usuario: { where: { estaActivo: 1 }, select: { id: true, usuario_id: true } } },
    });
    if (inscripciones.length === 0) throw new BadRequestException('La empresa ya no está activa en este evento');
    const eeIds = inscripciones.map((ee) => ee.id);
    const euIds = inscripciones.flatMap((ee) => ee.empresa_usuario.map((eu) => eu.id));
    const usuarioIds = [...new Set(inscripciones.flatMap((ee) => ee.empresa_usuario.map((eu) => eu.usuario_id)))];
    await this.prisma.$transaction(async (tx) => {
      await tx.empresa_usuario.updateMany({ where: { id: { in: euIds } }, data: { estaActivo: 0 } });
      await tx.empresaevento.updateMany({ where: { id: { in: eeIds } }, data: { estaActivo: 0 } });
      for (const usuarioId of usuarioIds) {
        const otroVinculo = await tx.empresa_usuario.findFirst({ where: { usuario_id: usuarioId, estaActivo: 1 } });
        if (!otroVinculo) await tx.usuario.update({ where: { id: usuarioId }, data: { estaActivo: 0 } });
      }
      const otraInscripcion = await tx.empresaevento.findFirst({ where: { empresa_id: empresaId, estaActivo: 1 } });
      if (!otraInscripcion) await tx.empresa.update({ where: { id: empresaId }, data: { estaActivo: 0 } });
    });
    return { ok: true, empresaId, inscripcionesDesactivadas: eeIds.length, participantesDesactivados: euIds.length };
  }

  // Alternativa reversible a eliminar: bloquea el acceso de la empresa al
  // evento actual (INHABILITADO) sin tocar estaActivo ni su historial. Se
  // puede revertir con el mismo endpoint. No se confunde con NO_HABILITADO
  // (pago aún no aprobado) porque usa un valor propio.
  @Put('admin/empresas/:id/inhabilitar')
  async toggleInhabilitarEmpresa(@Param('id') id: string) {
    const empresaId = Number(id);
    const eventoId = await this.getPrincipalEventoId();
    const inscripcion = await this.prisma.empresaevento.findFirst({
      where: { empresa_id: empresaId, ...(eventoId ? { evento_id: eventoId } : {}), estaActivo: 1 },
    });
    if (!inscripcion) throw new BadRequestException('La empresa no está activa en este evento.');
    const inhabilitando = inscripcion.estadoHabilitacionAcceso !== 'INHABILITADO';
    const actualizada = await this.prisma.empresaevento.update({
      where: { id: inscripcion.id },
      data: {
        estadoHabilitacionAcceso: inhabilitando
          ? 'INHABILITADO'
          // Al reactivar, se restaura según si ya tenía el pago aprobado o no.
          : (inscripcion.estadoVerificacionPago === 'COMPLETADO' ? 'HABILITADO' : 'NO_HABILITADO'),
      },
    });
    return { ok: true, inhabilitada: inhabilitando, estadoHabilitacionAcceso: actualizada.estadoHabilitacionAcceso };
  }

  @Get(['admin/empresas/:id/participantes', 'tecnico/empresas/:id/participantes'])
  async getAdminEmpresaParticipantes(@Param('id') id: string) {
    const eventoId = await this.getPrincipalEventoId();
    const registros = await this.prisma.empresa_usuario.findMany({
      where: {
        empresa_id: Number(id),
        ...(eventoId ? { empresaevento: { evento_id: eventoId, estaActivo: 1 } } : {}),
      },
      include: { usuario: true },
    });
    return registros.map((eu) => ({
      id: eu.id,
      usuarioId: eu.usuario_id,
      nombres: eu.usuario.nombres,
      apellidoPaterno: eu.usuario.apellidoPaterno,
      correo: eu.usuario.correo,
      cargo: eu.cargo,
      esResponsable: eu.esResponsable === 1,
      estaActivo: eu.usuario.estaActivo,
    }));
  }

  @Put('admin/participantes/:usuarioId/password-temporal')
  async cambiarPasswordParticipanteAdmin(
    @Param('usuarioId') usuarioId: string,
    @Body() body: { nuevaContrasenia?: string },
  ) {
    const usuario = await this.prisma.usuario.findFirst({
      where: {
        id: Number(usuarioId), estaActivo: 1,
        empresa_usuario: { some: { estaActivo: 1 } },
      },
      select: { id: true, correo: true },
    });
    if (!usuario) throw new BadRequestException('Participante activo no encontrado');
    // Las contraseñas existentes están cifradas y no pueden mostrarse. Se genera
    // o asigna una nueva y solo se devuelve en esta respuesta para entrega segura.
    const nuevaContrasenia = body.nuevaContrasenia?.trim()
      ? validarPasswordSegura(body.nuevaContrasenia)
      : `Rn!${randomBytes(7).toString('base64url')}9aA`;
    await this.prisma.usuario.update({
      where: { id: usuario.id },
      data: { contrasenia: await bcrypt.hash(nuevaContrasenia, 10), creadoModificadoFecha: new Date() },
    });
    return { ok: true, correo: usuario.correo, nuevaContrasenia };
  }

  @Put('admin/participantes/:usuarioId/correo')
  async actualizarCorreoParticipanteAdmin(
    @Param('usuarioId') usuarioId: string,
    @Body() body: { correo?: string },
  ) {
    const correo = normalizarCorreo(body.correo);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo)) throw new BadRequestException('El correo no es válido');
    exigir(errorCorreo(correo));
    // Un correo por registro: no puede ser el correo corporativo de una empresa.
    const esCorporativo = await this.prisma.empresa.findFirst({
      where: { estaActivo: 1, correoCorporativo: { equals: correo, mode: 'insensitive' } }, select: { nombre: true },
    });
    if (esCorporativo) throw new BadRequestException(`Ese correo es el correo corporativo de ${esCorporativo.nombre}. Cada persona necesita su propio correo.`);
    const usuario = await this.prisma.usuario.findFirst({
      where: { id: Number(usuarioId), estaActivo: 1, empresa_usuario: { some: { estaActivo: 1 } } },
      select: { id: true },
    });
    if (!usuario) throw new BadRequestException('Participante activo no encontrado');
    const enUso = await this.prisma.usuario.findFirst({
      where: { correo: { equals: correo, mode: 'insensitive' }, estaActivo: 1, id: { not: usuario.id } },
      select: { id: true },
    });
    if (enUso) throw new BadRequestException('Ese correo ya está en uso por otro usuario');
    const actualizado = await this.prisma.usuario.update({
      where: { id: usuario.id },
      data: { correo, creadoModificadoFecha: new Date() },
      select: { id: true, correo: true },
    });
    return { ok: true, correo: actualizado.correo };
  }

  @Post('admin/participantes/:usuarioId/reenviar-credenciales')
  async reenviarCredencialesParticipanteAdmin(@Param('usuarioId') usuarioId: string) {
    const participante = await this.prisma.usuario.findFirst({
      where: { id: Number(usuarioId), estaActivo: 1, empresa_usuario: { some: { estaActivo: 1 } } },
      select: {
        id: true, correo: true, nombres: true, apellidoPaterno: true, contrasenia: true,
        empresa_usuario: { where: { estaActivo: 1 }, select: { empresa: { select: { nombre: true } } }, take: 1 },
      },
    });
    if (!participante) throw new BadRequestException('Participante activo no encontrado');

    const pwd = `Rn!${randomBytes(7).toString('base64url')}9aA`;
    const hashed = await bcrypt.hash(pwd, 10);
    await this.prisma.usuario.update({
      where: { id: participante.id },
      data: { contrasenia: hashed, creadoModificadoFecha: new Date() },
    });

    const eventoId = await this.getPrincipalEventoId();
    const evento = eventoId
      ? await this.prisma.evento.findUnique({ where: { id: eventoId }, select: { nombre: true, edicion: true } })
      : null;
    const empresaNombre = participante.empresa_usuario[0]?.empresa?.nombre ?? 'tu empresa';
    const envio = await this.enviarCredencialesParticipante(participante, pwd, empresaNombre, evento);
    if (!envio.ok) {
      // Si el correo no salió, se conserva la contraseña anterior para no dejar
      // al participante sin acceso por un fallo temporal de correo.
      await this.prisma.usuario.update({ where: { id: participante.id }, data: { contrasenia: participante.contrasenia } });
      throw new BadRequestException(`No se pudo enviar el correo (${envio.error ?? 'error desconocido'}). La contraseña anterior continúa vigente.`);
    }
    return { ok: true, correoEnviado: true, correo: participante.correo };
  }

  // ─── PAGOS ───────────────────────────────────────────────────────────────────

  @Get('admin/pagos/pendientes')
  async getPagosPendientes() {
    const eventoId = await this.getPrincipalEventoId();
    const pagos = await this.prisma.empresaevento.findMany({
      where: { ...(eventoId ? { evento_id: eventoId } : {}), estadoVerificacionPago: 'PENDIENTE', estaActivo: 1 },
      orderBy: { fechaHoraEnvioComprobante: 'desc' },
      include: {
        empresa: { include: { ciudad: true } },
        evento: true,
        empresaeventocomprobantes: { where: { estaActivo: 1 } },
      },
    });
    return pagos;
  }

  @Get('admin/pagos/:id')
  async getPagoById(@Param('id') id: string) {
    const pago = await this.prisma.empresaevento.findUnique({
      where: { id: Number(id) },
      include: {
        empresa: { include: { ciudad: true } },
        evento: true,
        empresaeventocomprobantes: { where: { estaActivo: 1 } },
        empresa_usuario: { include: { usuario: true } },
      },
    });
    if (!pago) throw new BadRequestException('Pago no encontrado');
    return {
      ...pago,
      empresa_usuario: pago.empresa_usuario.map((eu: any) => ({
        ...eu,
        usuario: this.datosUsuarioDeInscripcion(eu),
      })),
    };
  }

  @Get('admin/pagos')
  async getPagos(
    @Query('estado') estado?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('tipo') tipo?: string,
  ) {
    const take = Number(limit) || 15;
    const skip = (Number(page) - 1) * take || 0;
    const eventoId = await this.getPrincipalEventoId();
    const where: any = { estaActivo: 1 };
    if (eventoId) where.evento_id = eventoId;
    if (estado) where.estadoVerificacionPago = estado;
    // Por defecto solo empresas: el registro de foro es un empresaevento
    // "sintético" (mismo mecanismo de pago) que se gestiona aparte en
    // /admin/foro para no mezclarse con la verificación de empresas.
    const tipoUpper = String(tipo ?? '').toUpperCase();
    if (tipoUpper === 'FORO') where.empresa_usuario = { some: { usuario: { rolEvento: 'FORO' } } };
    else where.empresa_usuario = { some: { usuario: { rolEvento: { not: 'FORO' } } } };

    const pagos = await this.prisma.empresaevento.findMany({
      where,
      skip,
      take,
      orderBy: { fechaCreacion: 'desc' },
      include: {
        empresa: { include: { ciudad: true } },
        evento: true,
        empresaeventocomprobantes: { where: { estaActivo: 1 } },
        // Para el foro, la "empresa" es solo un cascarón: lo que importa es la persona.
        empresa_usuario: { where: { esResponsable: 1 }, take: 1, include: { usuario: { select: { id: true, nombres: true, apellidoPaterno: true, apellidoMaterno: true, correo: true } } } },
      },
    });
    const total = await this.prisma.empresaevento.count({ where });
    return { data: pagos, total, page: Number(page) || 1, limit: take };
  }

  // Monto realmente recibido al aprobar un pago. Es opcional: si no se envía se
  // da por bueno el monto esperado del paquete.
  private leerMontoRecibido(valor: any): number | null {
    if (valor === undefined || valor === null || valor === '') return null;
    const monto = Number(String(valor).replace(',', '.'));
    if (!Number.isFinite(monto) || monto <= 0 || monto > 10_000_000)
      throw new BadRequestException('El monto recibido no es válido.');
    return Math.round(monto * 100) / 100;
  }

  @Put('admin/pagos/:id/aprobar')
  async aprobarPago(@Param('id') id: string, @Body() body?: { montoRecibido?: number | string }) {
    const montoRecibido = this.leerMontoRecibido(body?.montoRecibido);
    const pagoId = Number(id);

    const ee = await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.empresaevento.updateMany({
        where: { id: pagoId, estadoVerificacionPago: { in: ['PENDIENTE', 'OBSERVADO', 'COMPLETADO'] }, estaActivo: 1 },
        data: { estadoVerificacionPago: 'PROCESANDO' },
      });
      if (claimed.count !== 1) throw new BadRequestException('El pago ya fue procesado o no está disponible.');
      const previo = await tx.empresaevento.findUnique({ where: { id: pagoId }, select: { estadoHabilitacionAcceso: true, montoPagado: true, montoEsperado: true } });
      const aprobado = await tx.empresaevento.update({
      where: { id: pagoId },
      data: {
        estadoVerificacionPago: 'COMPLETADO',
        // Control real del dinero: si lo recibido difiere del monto esperado, se
        // guarda lo recibido en montoPagado (de ahí salen los totales) y se
        // conserva el monto esperado del paquete para ver la diferencia.
        ...(montoRecibido != null ? {
          montoPagado: montoRecibido,
          montoEsperado: Number(previo?.montoPagado ?? montoRecibido) !== montoRecibido
            ? (previo?.montoEsperado ?? previo?.montoPagado ?? null) : (previo?.montoEsperado ?? null),
        } : {}),
        // Si un admin la inhabilitó a mano, aprobar el pago no debe revertir esa
        // decisión por sí solo: se mantiene inhabilitada hasta que la reactiven.
        ...(previo?.estadoHabilitacionAcceso === 'INHABILITADO' ? {} : { estadoHabilitacionAcceso: 'HABILITADO' }),
        fechaHoraVerificacionPago: new Date(),
        observacionSobreComprobante: null,
      },
      include: {
        evento: true,
        empresa: true,
        empresa_usuario: { include: { usuario: true } },
      },
    });
      await (tx.empresaeventocomprobantes as any).updateMany({
        where: { empresaEvento_id: pagoId, tipoPago: 'INICIAL', estaActivo: 1 },
        data: { estadoPago: 'COMPLETADO' },
      });
      return aprobado;
    }, { isolationLevel: 'Serializable' });

    // Generar credenciales únicas y enviar correo a cada participante
    const isDevEmail = !process.env.MAIL_USER || process.env.MAIL_USER === 'tu_correo@gmail.com';
    const transporter = isDevEmail ? null : createMailTransporter();

    // Also update initial comprobante status
    const codigoEmpresa = await this.asegurarCodigoEmpresa((ee as any).empresa.id, (ee as any).empresa.codigo);
    const correosFallidos: string[] = [];

    for (const eu of (ee as any).empresa_usuario.filter((e: any) => e.estaActivo !== 0)) {
      const u = this.datosUsuarioDeInscripcion(eu);
      const otrasInscripciones = await this.prisma.empresa_usuario.count({
        where: { usuario_id: u.id, id: { not: eu.id } },
      });
      const usuarioReutilizado = otrasInscripciones > 0;
      const pwd = usuarioReutilizado ? null : generarPasswordTemporal();
      const hashed = pwd ? await bcrypt.hash(pwd, 10) : null;
      // La contraseña nueva se guarda siempre, aunque luego falle el correo: así
      // la cuenta nunca queda con la contraseña provisional. Si el correo falla,
      // el admin usa "Reenviar credenciales" o vuelve a aprobar.
      if (hashed) {
        await this.prisma.usuario.update({
          where: { id: u.id },
          data: { contrasenia: hashed, creadoModificadoFecha: new Date() },
        });
      }

      let qrUrl = '';
      try {
        qrUrl = await this.generarCredencialQR(eu.id, codigoEmpresa, `${u.nombres} ${u.apellidoPaterno}`);
      } catch (qrErr) {
        console.warn(`[WARN] No se pudo generar credencial QR para euId=${eu.id}:`, qrErr instanceof Error ? qrErr.message : qrErr);
      }

      const esEncargado = eu.esResponsable === 1;
      const encargadoBanner = esEncargado
        ? `<div style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:10px;padding:14px 18px;margin-bottom:20px;display:flex;align-items:center;gap:10px">
            <span style="font-size:20px">⭐</span>
            <div>
              <p style="margin:0;font-weight:700;color:#166534;font-size:14px">Eres el Encargado de la empresa</p>
              <p style="margin:4px 0 0;color:#15803d;font-size:12px">Podrás gestionar reuniones, ver mesas asignadas y el directorio de empresas.</p>
            </div>
          </div>`
        : '';

      if (isDevEmail || !transporter) {
        console.warn(`[WARN] No se enviaron las credenciales de ${u.correo}; solicita un restablecimiento seguro.`);
        correosFallidos.push(u.correo);
        continue;
      }

      try {
        await transporter.sendMail({
          from: process.env.MAIL_FROM,
          to: u.correo,
          subject: `¡Tu acceso ha sido aprobado! — ${(ee as any).evento?.nombre ?? 'Rueda de Negocios'}`,
          attachments: EMAIL_LOGO_ATTACHMENTS,
          html: `
            <div style="font-family:sans-serif;max-width:520px;margin:0 auto;padding:32px;background:#f9fafb;border-radius:12px">
              ${EMAIL_LOGO_HTML}
              <h2 style="color:#449D3A;margin-bottom:4px">¡Bienvenido/a a la Rueda de Negocios!</h2>
              <p style="color:#374151;margin-bottom:20px">
                Hola <strong>${u.nombres} ${u.apellidoPaterno}</strong>, tu registro como parte de
                <strong>${(ee as any).empresa?.nombre ?? ''}</strong> ha sido <strong style="color:#449D3A">aprobado</strong>.
              </p>
              ${encargadoBanner}
              <div style="background:#fff;border:1px solid #e5e7eb;border-radius:10px;padding:20px;margin-bottom:20px">
                <p style="color:#6b7280;font-size:13px;margin:0 0 12px;font-weight:600;text-transform:uppercase;letter-spacing:.5px">Tus credenciales de acceso</p>
                <table style="width:100%;border-collapse:collapse">
                  <tr><td style="padding:6px 0;color:#6b7280;font-size:13px;width:110px">Código empresa</td><td style="padding:6px 0;font-weight:700;color:#111827">${codigoEmpresa}</td></tr>
                  <tr><td style="padding:6px 0;color:#6b7280;font-size:13px">Correo</td><td style="padding:6px 0;font-weight:700;color:#111827;overflow-wrap:anywhere;word-break:break-word">${u.correo}</td></tr>
                  ${pwd
                    ? `<tr><td style="padding:6px 0;color:#6b7280;font-size:13px">Contraseña</td><td style="padding:6px 0;font-weight:700;color:#111827;font-size:18px;letter-spacing:2px">${pwd}</td></tr>`
                    : '<tr><td colspan="2" style="padding:6px 0;color:#166534;font-size:13px;font-weight:700">Usa la misma contraseña de tu cuenta existente.</td></tr>'}
                </table>
              </div>
              ${qrUrl ? `
              <div style="background:#fff;border:1px solid #e5e7eb;border-radius:10px;padding:20px;margin-bottom:20px;text-align:center">
                <p style="color:#6b7280;font-size:13px;margin:0 0 12px;font-weight:600;text-transform:uppercase;letter-spacing:.5px">Tu credencial digital</p>
                <img src="${qrUrl}" alt="Código QR de acceso" width="180" height="180" style="border-radius:8px" />
                <p style="color:#9ca3af;font-size:11px;margin:10px 0 0">Preséntala en el evento. También la encontrarás en tu perfil.</p>
              </div>` : ''}
              <p style="color:#9ca3af;font-size:12px;margin:0">${usuarioReutilizado ? 'Tu cuenta ahora también tiene acceso a este evento.' : 'Por seguridad, te recomendamos cambiar tu contraseña después del primer inicio de sesión.'}</p>
            </div>
          `,
        });
      } catch (emailErr) {
        console.warn(`[WARN] No se pudo enviar email a ${u.correo}:`, emailErr instanceof Error ? emailErr.message : emailErr);
        correosFallidos.push(u.correo);
      }
    }

    // Resumen al correo corporativo (sin contraseñas: cada persona recibe las suyas).
    const activos = (ee as any).empresa_usuario.filter((e: any) => e.estaActivo !== 0).map((eu: any) => ({ eu, u: this.datosUsuarioDeInscripcion(eu) }));
    const corp = ccCorporativo((ee as any).empresa?.correoCorporativo, ...activos.map((x: any) => x.u.correo));
    if (corp && transporter) {
      try {
        const filas = activos.map(({ eu, u }: any) =>
          `<tr><td style="padding:6px 0;color:#111827;font-size:13px">${u.nombres} ${u.apellidoPaterno}${eu.esResponsable === 1 ? ' <strong style="color:#449D3A">(encargado)</strong>' : ''}</td><td style="padding:6px 0;color:#6b7280;font-size:13px;overflow-wrap:anywhere">${u.correo}</td></tr>`).join('');
        await transporter.sendMail({
          from: process.env.MAIL_FROM,
          to: corp,
          subject: `Inscripción aprobada — ${(ee as any).evento?.nombre ?? 'Rueda de Negocios'}`,
          attachments: EMAIL_LOGO_ATTACHMENTS,
          html: `
            <div style="font-family:sans-serif;max-width:540px;margin:0 auto;padding:32px;background:#f9fafb;border-radius:12px">
              ${EMAIL_LOGO_HTML}
              <h2 style="color:#449D3A;margin-bottom:4px">¡Inscripción aprobada!</h2>
              <p style="color:#374151;margin-bottom:20px">La inscripción de <strong>${(ee as any).empresa?.nombre ?? ''}</strong> en la <strong>${(ee as any).evento?.nombre ?? 'Rueda de Negocios'}</strong> fue <strong style="color:#449D3A">aprobada</strong>. Código de empresa: <strong>${codigoEmpresa}</strong>.</p>
              <div style="background:#fff;border:1px solid #e5e7eb;border-radius:10px;padding:20px;margin-bottom:20px">
                <p style="color:#6b7280;font-size:13px;margin:0 0 12px;font-weight:600;text-transform:uppercase;letter-spacing:.5px">Participantes habilitados</p>
                <table style="width:100%;border-collapse:collapse">${filas}</table>
              </div>
              <p style="color:#374151;font-size:14px;margin:0 0 12px">Cada participante recibió sus credenciales de acceso en su propio correo.</p>
              <p style="color:#9ca3af;font-size:12px;margin:0">En la próxima edición podrán volver a inscribirse con este correo corporativo desde "¿Ya fue parte de una edición anterior?".</p>
            </div>`,
        });
      } catch (err) {
        console.warn(`[WARN] No se pudo enviar el resumen al correo corporativo ${corp}:`, err instanceof Error ? err.message : err);
      }
    }

    await this.notificar((ee as any).id, 'pago:aprobado', 'Pago aprobado',
      'Tu pago de inscripción fue aprobado. ¡Ya tienes acceso al evento!');
    return { ...ee, correosFallidos, credencialesEnviadas: correosFallidos.length === 0 };
  }

  @Put('admin/pagos/:id/observar')
  async observarPago(@Param('id') id: string, @Body() body: { observacion: string }) {
    if (!body.observacion?.trim()) throw new BadRequestException('La observación es requerida');
    exigir(errorTexto(body.observacion, 'La observación', { min: 5, max: 500, minLetras: 3 }));

    const ee: any = await this.prisma.empresaevento.update({
      where: { id: Number(id) },
      data: {
        estadoVerificacionPago: 'OBSERVADO',
        estadoHabilitacionAcceso: 'NO_HABILITADO',
        observacionSobreComprobante: body.observacion,
      },
      include: {
        empresa: true,
        evento: true,
        empresa_usuario: {
          where: { esResponsable: 1 },
          include: { usuario: { select: { nombres: true, apellidoPaterno: true, correo: true } } },
        },
      },
    } as any);

    const encargado = ee.empresa_usuario?.[0]?.usuario;
    if (encargado?.correo) {
      try {
        const transporter = createMailTransporter();
        const baseUrl = process.env.WEB_URL || 'http://localhost:3000';
        const trackingUrl = `${baseUrl}/seguimiento?ee=${ee.id}&t=${this.seguimientoToken(ee.id)}`;
        await transporter.sendMail({
          from: process.env.MAIL_FROM,
          to: encargado.correo,
          cc: ccCorporativo(ee.empresa?.correoCorporativo, encargado.correo),
          subject: `Comprobante con observaciones — ${ee.evento?.nombre ?? 'Rueda de Negocios'}`,
          attachments: EMAIL_LOGO_ATTACHMENTS,
          html: `${EMAIL_LOGO_HTML}
            <div style="font-family:sans-serif;max-width:520px;margin:0 auto;padding:32px;background:#f9fafb;border-radius:12px">
              <h2 style="color:#d97706;margin-bottom:4px">Comprobante con observaciones</h2>
              <p style="color:#374151;margin-bottom:20px">
                Hola <strong>${encargado.nombres} ${encargado.apellidoPaterno}</strong>, el comprobante de pago de
                <strong>${ee.empresa?.nombre ?? ''}</strong> para el evento <strong>${ee.evento?.nombre ?? 'Rueda de Negocios'}</strong> ha sido revisado y presenta observaciones.
              </p>
              <div style="background:#fff;border:2px solid #fbbf24;border-radius:10px;padding:20px;margin-bottom:20px">
                <p style="color:#92400e;font-size:13px;margin:0 0 8px;font-weight:700;text-transform:uppercase">Observación del equipo:</p>
                <p style="color:#374151;font-size:14px;margin:0">${body.observacion}</p>
              </div>
              <p style="color:#374151;font-size:14px;margin-bottom:20px">
                Puedes subir un nuevo comprobante corregido directamente desde el enlace de seguimiento de tu inscripción:
              </p>
              <a href="${trackingUrl}" style="display:inline-block;background:#d97706;color:#fff;text-decoration:none;font-weight:700;padding:14px 28px;border-radius:10px;font-size:14px;margin-bottom:20px">
                Ver seguimiento y subir nuevo comprobante →
              </a>
              <p style="color:#6b7280;font-size:13px;margin:0">
                Si tienes dudas o necesitas ayuda, puedes responder a este correo o contactarnos directamente en
                <a href="mailto:${process.env.MAIL_FROM}" style="color:#449D3A;font-weight:700">${process.env.MAIL_FROM}</a>.
              </p>
            </div>
          `,
        });
      } catch (_) { /* no bloquear si falla el correo */ }
    }

    return ee;
  }

  @Put('admin/pagos/:id/rechazar')
  async rechazarPago(@Param('id') id: string, @Body() body: { motivo: string }) {
    if (!body.motivo?.trim()) throw new BadRequestException('El motivo de rechazo es requerido');
    exigir(errorTexto(body.motivo, 'El motivo de rechazo', { min: 5, max: 500, minLetras: 3 }));

    const ee: any = await this.prisma.empresaevento.update({
      where: { id: Number(id) },
      data: {
        estadoVerificacionPago: 'RECHAZADO',
        estadoHabilitacionAcceso: 'NO_HABILITADO',
        motivoRechazoAcceso: body.motivo,
        observacionSobreComprobante: body.motivo,
      },
      include: {
        empresa: true,
        evento: true,
        empresa_usuario: {
          where: { esResponsable: 1 },
          include: { usuario: { select: { nombres: true, apellidoPaterno: true, correo: true } } },
        },
      },
    } as any);

    const encargado = ee.empresa_usuario?.[0]?.usuario;
    if (encargado?.correo) {
      try {
        const transporter = createMailTransporter();
        await transporter.sendMail({
          from: process.env.MAIL_FROM,
          to: encargado.correo,
          cc: ccCorporativo(ee.empresa?.correoCorporativo, encargado.correo),
          subject: `Comprobante de pago rechazado — ${ee.evento?.nombre ?? 'Rueda de Negocios'}`,
          attachments: EMAIL_LOGO_ATTACHMENTS,
          html: `${EMAIL_LOGO_HTML}
            <div style="font-family:sans-serif;max-width:520px;margin:0 auto;padding:32px;background:#f9fafb;border-radius:12px">
              <h2 style="color:#dc2626;margin-bottom:4px">Comprobante rechazado</h2>
              <p style="color:#374151;margin-bottom:20px">
                Hola <strong>${encargado.nombres} ${encargado.apellidoPaterno}</strong>, lamentamos informarte que el comprobante de pago de
                <strong>${ee.empresa?.nombre ?? ''}</strong> para el evento <strong>${ee.evento?.nombre ?? 'Rueda de Negocios'}</strong> ha sido rechazado.
              </p>
              <div style="background:#fff;border:2px solid #fca5a5;border-radius:10px;padding:20px;margin-bottom:20px">
                <p style="color:#991b1b;font-size:13px;margin:0 0 8px;font-weight:700;text-transform:uppercase">Motivo del rechazo:</p>
                <p style="color:#374151;font-size:14px;margin:0">${body.motivo}</p>
              </div>
              <p style="color:#6b7280;font-size:13px;margin:0">
                Si tienes dudas o crees que hay un error, puedes responder a este correo o contactarnos directamente en
                <a href="mailto:${process.env.MAIL_FROM}" style="color:#449D3A;font-weight:700">${process.env.MAIL_FROM}</a>.
              </p>
            </div>
          `,
        });
      } catch (_) { /* no bloquear si falla el correo */ }
    }

    await this.notificar((ee as any).id, 'pago:rechazado', 'Pago rechazado',
      `Tu comprobante de pago fue rechazado. Motivo: ${(body as any).motivo}`);
    // Con el pago rechazado esos correos y teléfonos quedan libres para volver a
    // registrarse (el aviso de arriba ya salió con los datos originales).
    await this.liberarIdentificadoresRechazo(Number((ee as any).id));
    return ee;
  }

  private async liberarRechazadosPrevios() {
    const rechazados = await this.prisma.empresaevento.findMany({
      where: { estadoVerificacionPago: 'RECHAZADO', estaActivo: 1, empresa: { NOT: { correoCorporativo: { endsWith: '@correo-liberado.invalid' } } } },
      select: { id: true },
    });
    for (const r of rechazados) await this.liberarIdentificadoresRechazo(r.id);
  }

  // Un pago rechazado deja la inscripción en el historial, pero sus personas y
  // su empresa dejan de "ocupar" correo y teléfono: se reemplazan por valores
  // generados e irrepetibles, sin borrar nada. Así esas personas pueden volver
  // a registrarse con los mismos datos y el sistema sigue sin admitir repetidos.
  // Si una persona tiene otra inscripción activa, su cuenta no se toca.
  private async liberarIdentificadoresRechazo(eeId: number) {
    const sufijo = `${Date.now().toString(36)}${randomBytes(2).toString('hex')}`;
    const vinculos = await this.prisma.empresa_usuario.findMany({
      where: { empresaevento_id: eeId },
      select: { id: true, usuario_id: true, empresa_id: true },
    });
    await this.prisma.$transaction(async (tx) => {
      for (const v of vinculos) {
        await tx.empresa_usuario.update({ where: { id: v.id }, data: { telefonoEvento: null } });
        const otras = await tx.empresa_usuario.count({
          where: { usuario_id: v.usuario_id, estaActivo: 1, empresaevento_id: { not: eeId }, empresaevento: { estaActivo: 1 } },
        });
        if (otras > 0) continue;
        await tx.usuario.update({
          where: { id: v.usuario_id },
          data: {
            correo: `rechazado-${v.usuario_id}-${sufijo}@correo-liberado.invalid`,
            telefono: `LIBERADO-${v.usuario_id}`,
            estaActivo: 0, creadoModificadoFecha: new Date(),
          },
        });
      }
      const empresaIds = [...new Set(vinculos.map((v) => v.empresa_id))];
      for (const empresaId of empresaIds) {
        await tx.empresa.update({
          where: { id: empresaId },
          data: {
            correoCorporativo: `rechazado-${empresaId}-${sufijo}@correo-liberado.invalid`,
            telefonoWhatsapp: `LIBERADO-${empresaId}`,
          },
        });
      }
    });
  }

  // ─── ACTIVIDADES DEL PROGRAMA ────────────────────────────────────────────────

  @Get('admin/actividades')
  async getActividades(@Query('eventoId') eventoId?: string) {
    const eId = eventoId ? Number(eventoId) : await this.getPrincipalEventoId();
    if (!eId) return [];

    return await this.prisma.actividadprograma.findMany({
      where: { evento_id: eId, estaActivo: 1 },
      orderBy: [{ fechaActividad: 'asc' }, { horaInicioActividad: 'asc' }],
    });
  }

  private validarCamposActividad(body: any) {
    exigir(
      errorTexto(body.nombreActividad, 'El nombre de la actividad', { min: 3, max: 150 }),
      errorTexto(body.descripcionActividad, 'La descripción', { min: 10, max: 450, minLetras: 5 }),
      errorTexto(body.nombreSalaEspacio, 'La sala o espacio', { min: 2, max: 155, minLetras: 1 }),
      errorEntero(body.capacidadPersonasSala, 'La capacidad de la sala', 1, 10000),
      errorTexto(body.tipoActividad, 'El tipo de actividad', { min: 3, max: 45 }),
      errorTexto(body.nombreCompletoPilaExpositor, 'El expositor', { min: 3, max: 200, obligatorio: false }),
      errorTexto(body.organizacionDelExpositor, 'La organización del expositor', { min: 2, max: 150, obligatorio: false }),
    );
    const ini = minutosHora(body.horaInicioActividad);
    const fin = minutosHora(body.horaFinActividad);
    if (ini == null || fin == null) throw new BadRequestException('La hora de inicio y de fin deben tener el formato HH:MM.');
    if (fin <= ini) throw new BadRequestException('La hora de fin debe ser posterior a la hora de inicio.');
    if (fin - ini < 10) throw new BadRequestException('La actividad debe durar al menos 10 minutos.');
  }

  @Post('admin/actividades')
  async createActividad(@Body() body: any) {
    try {
      const eventoId = body.evento_id ? Number(body.evento_id) : await this.getPrincipalEventoId();
      if (!eventoId) throw new BadRequestException('No hay evento principal configurado');
      const evento = await this.prisma.evento.findUnique({ where: { id: eventoId } });
      if (!evento || evento.estaActivo === 0) throw new BadRequestException('Evento no encontrado');
      if (!String(body.nombreActividad ?? '').trim() || !String(body.descripcionActividad ?? '').trim() ||
          !String(body.nombreSalaEspacio ?? '').trim() || !(Number(body.capacidadPersonasSala) > 0) ||
          !body.fechaActividad || !body.horaInicioActividad || !body.horaFinActividad)
        throw new BadRequestException('Nombre, descripción, sala, capacidad, fecha y horario son obligatorios');
      this.validarFechaActividad(evento, body.fechaActividad);
      this.validarCamposActividad(body);

      // La hora de una actividad es "de reloj de pared", no un instante: las
      // 14:00 son las 14:00 del programa. Construirla con el constructor local
      // la interpretaba en la zona del servidor (UTC en el VPS, UTC-4 en un
      // equipo local), así que la hora guardada cambiaba según dónde corriera
      // el backend. Con Date.UTC se almacena exactamente lo que se escribió.
      const parseTime = (t: string) => {
        const [h, m] = t.split(':');
        return new Date(Date.UTC(1970, 0, 1, Number(h), Number(m), 0));
      };

      return await this.prisma.actividadprograma.create({
        data: {
          evento_id: eventoId,
          tipoActividad: body.tipoActividad,
          nombreActividad: body.nombreActividad,
          descripcionActividad: body.descripcionActividad,
          nombreSalaEspacio: body.nombreSalaEspacio,
          capacidadPersonasSala: Number(body.capacidadPersonasSala) || 0,
          fechaActividad: new Date(body.fechaActividad),
          horaInicioActividad: parseTime(body.horaInicioActividad),
          horaFinActividad: parseTime(body.horaFinActividad),
          nombreCompletoPilaExpositor: body.nombreCompletoPilaExpositor || null,
          organizacionDelExpositor: body.organizacionDelExpositor || null,
          urlImagenBannerActividad: body.urlImagenBannerActividad || null,
          estadoActividad: body.estadoActividad || 'Activo',
          estaActivo: 1,
        },
      });
    } catch (error) {
      throw new BadRequestException(error instanceof Error ? error.message : 'Error al crear actividad');
    }
  }

  @Put('admin/actividades/:id')
  async updateActividad(@Param('id') id: string, @Body() body: any) {
    try {
      const evento = await this.getPrincipalEvento();
      const eventoId = evento?.id ?? null;
      const existente = await this.prisma.actividadprograma.findFirst({
        where: { id: Number(id), evento_id: eventoId!, estaActivo: 1 },
      });
      if (!evento || !existente) throw new BadRequestException('Actividad no encontrada en el evento activo');
      if (!String(body.nombreActividad ?? '').trim() || !String(body.descripcionActividad ?? '').trim() ||
          !String(body.nombreSalaEspacio ?? '').trim() || !(Number(body.capacidadPersonasSala) > 0) ||
          !body.fechaActividad || !body.horaInicioActividad || !body.horaFinActividad)
        throw new BadRequestException('Nombre, descripción, sala, capacidad, fecha y horario son obligatorios');
      this.validarFechaActividad(evento, body.fechaActividad);
      this.validarCamposActividad(body);
      // Misma razón que al crear: hora de pared, independiente del servidor.
      const parseTime = (t: string) => {
        const [h, m] = t.split(':');
        return new Date(Date.UTC(1970, 0, 1, Number(h), Number(m), 0));
      };

      const nuevaFecha = new Date(body.fechaActividad);
      const nuevoInicio = parseTime(body.horaInicioActividad);
      const nuevoFin = parseTime(body.horaFinActividad);
      // Si se reprograma la actividad, el cronograma en vivo vuelve a seguir su
      // nuevo horario automáticamente (y se limpian las horas reales anteriores).
      const horarioCambio = existente.fechaActividad?.getTime() !== nuevaFecha.getTime()
        || existente.horaInicioActividad?.getTime() !== nuevoInicio.getTime()
        || existente.horaFinActividad?.getTime() !== nuevoFin.getTime();

      return await this.prisma.actividadprograma.update({
        where: { id: Number(id) },
        data: {
          ...(horarioCambio ? { estadoEnVivo: 'PENDIENTE', enVivoManual: 0, horaInicioReal: null, horaFinReal: null } : {}),
          tipoActividad: body.tipoActividad,
          nombreActividad: body.nombreActividad,
          descripcionActividad: body.descripcionActividad,
          nombreSalaEspacio: body.nombreSalaEspacio,
          capacidadPersonasSala: Number(body.capacidadPersonasSala) || 0,
          fechaActividad: nuevaFecha,
          horaInicioActividad: nuevoInicio,
          horaFinActividad: nuevoFin,
          nombreCompletoPilaExpositor: body.nombreCompletoPilaExpositor || null,
          organizacionDelExpositor: body.organizacionDelExpositor || null,
          urlImagenBannerActividad: body.urlImagenBannerActividad || null,
          estadoActividad: body.estadoActividad,
          creadoModificadoFecha: new Date(),
        },
      });
    } catch (error) {
      throw new BadRequestException(error instanceof Error ? error.message : 'Error al actualizar actividad');
    }
  }

  @Delete('admin/actividades/:id')
  async deleteActividad(@Param('id') id: string) {
    const eventoId = await this.getPrincipalEventoId();
    const actividad = await this.prisma.actividadprograma.findFirst({
      where: { id: Number(id), evento_id: eventoId!, estaActivo: 1 },
      });
    if (!actividad) throw new BadRequestException('Actividad no encontrada en el evento activo');
    return await this.prisma.actividadprograma.update({
      where: { id: actividad.id },
      data: { estaActivo: 0 },
    });
  }

  // ─── NOTICIAS / COMUNICADOS ──────────────────────────────────────────────────

  @Get('admin/noticias')
  async getNoticias(@Query('eventoId') eventoId?: string) {
    const eId = eventoId ? Number(eventoId) : await this.getPrincipalEventoId();
    if (!eId) return [];

    return await this.prisma.noticia.findMany({
      where: { evento_id: eId, estaActivo: 1 },
      orderBy: { fechaCreacion: 'desc' },
      include: { usuario: { select: { id: true, nombres: true, apellidoPaterno: true } } },
    });
  }

  // BORRADOR: no se publica hasta que alguien lo edite y publique a mano.
  // PROGRAMADA: se publica sola cuando pasa fechaHoraPublicacion (ver
  // publicarNoticiasProgramadas, sondeada desde onModuleInit).
  // PUBLICADO: visible de inmediato.
  private datosPublicacionNoticia(body: any) {
    const estado = body.estadoPublicacion || 'PUBLICADO';
    if (!['BORRADOR', 'PROGRAMADA', 'PUBLICADO'].includes(estado))
      throw new BadRequestException('Estado de publicación inválido.');
    if (estado === 'PROGRAMADA') {
      if (!body.fechaHoraPublicacion) throw new BadRequestException('Indica la fecha y hora de publicación programada.');
      const fecha = new Date(body.fechaHoraPublicacion);
      if (Number.isNaN(fecha.getTime())) throw new BadRequestException('La fecha de publicación programada no es válida.');
      if (fecha.getTime() <= Date.now()) throw new BadRequestException('La fecha programada debe ser futura.');
      return { estadoPublicacion: estado, fechaHoraPublicacion: fecha };
    }
    return { estadoPublicacion: estado, fechaHoraPublicacion: new Date() };
  }

  private validarCamposNoticia(body: any) {
    exigir(
      errorTexto(body.tituloNoticia, 'El título', { min: 5, max: 105, minLetras: 3 }),
      errorTexto(body.contenidoNoticia, 'El contenido', { min: 10, max: 500, minLetras: 5 }),
      errorUrl(body.urlImagenNoticia, 'La imagen'),
    );
    if (body.tipoNoticia && !['COMUNICADO', 'NOTICIA', 'ANUNCIO', 'ALERTA', 'EVENTO', 'ACTUALIZACIÓN'].includes(String(body.tipoNoticia).toUpperCase()))
      throw new BadRequestException('El tipo debe ser Comunicado, Noticia, Anuncio o Alerta.');
  }

  @Post('admin/noticias')
  async createNoticia(@Body() body: any) {
    try {
      const eventoId = body.evento_id ? Number(body.evento_id) : await this.getPrincipalEventoId();
      if (!eventoId) throw new BadRequestException('No hay evento principal configurado');
      this.validarCamposNoticia(body);
      const publicacion = this.datosPublicacionNoticia(body);

      const noticia = await this.prisma.noticia.create({
        data: {
          evento_id: eventoId,
          usuario_id: Number(body.usuario_id) || 1,
          tituloNoticia: body.tituloNoticia,
          contenidoNoticia: body.contenidoNoticia,
          urlImagenNoticia: body.urlImagenNoticia || null,
          tipoNoticia: body.tipoNoticia || 'COMUNICADO',
          ...publicacion,
          estaActivo: 1,
        },
      });
      if (publicacion.estadoPublicacion === 'PUBLICADO') {
        this.notifGateway.emitirParaEvento(noticia.evento_id, noticia.tipoNoticia === 'COMUNICADO' ? 'comunicado:nuevo' : 'noticia:nueva', { titulo: noticia.tituloNoticia, mensaje: noticia.contenidoNoticia, referenciaId: noticia.id, referenciaTipo: 'noticia' });
      }
      return noticia;
    } catch (error) {
      throw new BadRequestException(error instanceof Error ? error.message : 'Error al crear noticia');
    }
  }

  @Put('admin/noticias/:id')
  async updateNoticia(@Param('id') id: string, @Body() body: any) {
    try {
      const antes = await this.prisma.noticia.findUnique({ where: { id: Number(id) }, select: { estadoPublicacion: true } });
      if (!antes) throw new BadRequestException('La publicación no existe');
      this.validarCamposNoticia(body);
      const publicacion = this.datosPublicacionNoticia(body);
      const noticia = await this.prisma.noticia.update({
        where: { id: Number(id) },
        data: {
          tituloNoticia: body.tituloNoticia,
          contenidoNoticia: body.contenidoNoticia,
          urlImagenNoticia: body.urlImagenNoticia || null,
          tipoNoticia: body.tipoNoticia,
          ...publicacion,
          creadoModificadoFecha: new Date(),
        },
      });
      if (publicacion.estadoPublicacion === 'PUBLICADO' && antes?.estadoPublicacion !== 'PUBLICADO') {
        this.notifGateway.emitirParaEvento(noticia.evento_id, noticia.tipoNoticia === 'COMUNICADO' ? 'comunicado:nuevo' : 'noticia:nueva', { titulo: noticia.tituloNoticia, mensaje: noticia.contenidoNoticia, referenciaId: noticia.id, referenciaTipo: 'noticia' });
      }
      return noticia;
    } catch (error) {
      throw new BadRequestException(error instanceof Error ? error.message : 'Error al actualizar noticia');
    }
  }

  @Delete('admin/noticias/:id')
  async deleteNoticia(@Param('id') id: string) {
    return await this.prisma.noticia.update({
      where: { id: Number(id) },
      data: { estaActivo: 0 },
    });
  }

  // ─── MESAS ───────────────────────────────────────────────────────────────────

  @Get('staff/empresas-sin-reunion')
  async getEmpresasSinReunionActual() {
    const eventoId = await this.getPrincipalEventoId();
    if (!eventoId) return { empresas: [], total: 0 };
    const [inscripciones, enCurso] = await Promise.all([
      this.prisma.empresaevento.findMany({
        where: {
          evento_id: eventoId, estaActivo: 1,
          estadoHabilitacionAcceso: 'HABILITADO', estadoVerificacionPago: 'COMPLETADO',
          empresa: { estaActivo: 1 },
        },
        include: { empresa: { select: { id: true, nombre: true, codigo: true, rubro: true, urlFotoPerfil: true } } },
        orderBy: { empresa: { nombre: 'asc' } },
      }),
      this.prisma.reunion.findMany({
        where: { evento_id: eventoId, estaActivo: 1, estadoReunion: 'EN_CURSO' },
        select: { solicitudreunion: { select: { empresaEvento_id: true, empresaEventorReceptora_id: true } } },
      }),
    ]);
    const ocupadas = new Set<number>();
    for (const reunion of enCurso) {
      if (reunion.solicitudreunion?.empresaEvento_id) ocupadas.add(reunion.solicitudreunion.empresaEvento_id);
      if (reunion.solicitudreunion?.empresaEventorReceptora_id) ocupadas.add(reunion.solicitudreunion.empresaEventorReceptora_id);
    }
    const empresas = inscripciones.filter((ee) => !ocupadas.has(ee.id)).map((ee) => ({ empresaeventoId: ee.id, ...ee.empresa }));
    return { empresas, total: empresas.length, ocupadas: ocupadas.size };
  }

  @Get('staff/empresas/:eeId/agenda')
  async getAgendaEmpresaStaff(@Param('eeId') eeId: string) {
    const eventoId = await this.getPrincipalEventoId();
    const id = Number(eeId);
    if (!eventoId || !id) throw new BadRequestException('Empresa o evento no válido');
    const inscripcion = await this.prisma.empresaevento.findFirst({
      where: { id, evento_id: eventoId, estaActivo: 1 },
      include: { empresa: { select: { id: true, nombre: true, codigo: true, urlFotoPerfil: true } } },
    });
    if (!inscripcion) throw new BadRequestException('La empresa no pertenece al evento activo');
    const reuniones = await this.prisma.reunion.findMany({
      where: {
        evento_id: eventoId, estaActivo: 1, estadoReunion: { not: 'CANCELADA' },
        solicitudreunion: { OR: [{ empresaEvento_id: id }, { empresaEventorReceptora_id: id }] },
      },
      orderBy: { fechaHoraInicioReunion: 'asc' },
      include: this.reunionInclude(),
    });
    return { empresa: inscripcion.empresa, empresaeventoId: id, reuniones };
  }

  @Get('admin/mesas/agenda')
  async getMesasAgenda() {
    const eventoId = await this.getPrincipalEventoId();
    if (!eventoId) return { mesas: [], eventoConfig: null };

    const evento = await this.prisma.evento.findUnique({
      where: { id: eventoId },
      select: {
        id: true, fechaInicioEvento: true, fechaFinEvento: true,
        duracionReunion: true, tiempoEntreReuniones: true,
        cantidadTotalMesasEvento: true, capacidadPersonasPorMesa: true,
      },
    });
    if (!evento) return { mesas: [], eventoConfig: null };

    const mesas = await this.prisma.mesa.findMany({
        where: {
          evento_id: eventoId,
          estaActivo: 1,
          OR: [
            { numeroMesa: { lte: evento.cantidadTotalMesasEvento } },
            { reunion: { some: { estaActivo: 1, estadoReunion: { in: ['EN_CURSO', 'PROGRAMADA', 'REPROGRAMADA'] } } } },
          ],
        },
        orderBy: { numeroMesa: 'asc' },
        include: {
          reunion: {
            where: this.filtroReunionOperativa(evento),
            orderBy: { fechaHoraInicioReunion: 'asc' },
            include: {
              solicitudreunion: {
                include: {
                  empresaevento_solicitudreunion_empresaEvento_idToempresaevento: {
                    include: {
                      empresa: { select: { id: true, nombre: true, rubro: true, urlFotoPerfil: true, sitioWeb: true } },
                      empresa_usuario: { select: { usuario: { select: { id: true, nombres: true, apellidoPaterno: true } } } },
                    },
                  },
                  empresaevento_solicitudreunion_empresaEventorReceptora_idToempresaevento: {
                    include: {
                      empresa: { select: { id: true, nombre: true, rubro: true, urlFotoPerfil: true, sitioWeb: true } },
                      empresa_usuario: { select: { usuario: { select: { id: true, nombres: true, apellidoPaterno: true } } } },
                    },
                  },
                },
              },
              resultadoreunion: {
                where: { estaActivo: 1 },
                select: { id: true, calificacionReunion: true, rangoAcuerdoComercial: true, observacionesPuntosTratados: true },
              },
            },
          },
          mesabloque: {
            where: { estaActivo: 1 },
            orderBy: { fechaHoraInicio: 'asc' },
          },
          _count: { select: { reunion: true } },
        },
      });

    const mesasConEstado = mesas.map((m) => ({
      ...m,
      estadoMesa: this.computeEstadoMesa(m.reunion),
    }));

    return { mesas: mesasConEstado, eventoConfig: evento };
  }

  @Get('admin/mesas')
  async getMesas() {
    const eventoId = await this.getPrincipalEventoId();
    if (!eventoId) return { mesas: [], eventoConfig: null };

    const evento = await this.prisma.evento.findUnique({
      where: { id: eventoId },
      select: {
        id: true, fechaInicioEvento: true, fechaFinEvento: true,
        duracionReunion: true, tiempoEntreReuniones: true,
        cantidadTotalMesasEvento: true, capacidadPersonasPorMesa: true,
      },
    });
    if (!evento) return { mesas: [], eventoConfig: null };

    // Auto-sync: mesas 1..targetCount → estaActivo=1; mesas >targetCount → estaActivo=0
    const targetCount = evento?.cantidadTotalMesasEvento ?? 0;
    if (targetCount > 0) {
      // Activar mesas en rango que estaban inactivas
      await this.prisma.mesa.updateMany({
        where: { evento_id: eventoId, numeroMesa: { lte: targetCount }, estaActivo: 0 },
        data: { estaActivo: 1 },
      });

      // Desactivar mesas fuera de rango (salvo las que tienen reunión activa)
      const ocupadas = await this.prisma.mesa.findMany({
        where: {
          evento_id: eventoId,
          numeroMesa: { gt: targetCount },
          estaActivo: 1,
          reunion: { some: { estaActivo: 1, estadoReunion: { in: ['EN_CURSO', 'PROGRAMADA', 'REPROGRAMADA'] } } },
        },
        select: { id: true },
      });
      const ocupadasIds = ocupadas.map((m) => m.id);
      const whereOut: any = { evento_id: eventoId, numeroMesa: { gt: targetCount }, estaActivo: 1 };
      if (ocupadasIds.length > 0) whereOut.id = { notIn: ocupadasIds };
      await this.prisma.mesa.updateMany({ where: whereOut, data: { estaActivo: 0 } });

      // Crear mesas faltantes en el rango 1..targetCount
      const existentes = (await this.prisma.mesa.findMany({
        where: { evento_id: eventoId, numeroMesa: { lte: targetCount } },
        select: { numeroMesa: true },
      })).map((m) => m.numeroMesa);
      const faltantes = Array.from({ length: targetCount }, (_, i) => i + 1).filter((n) => !existentes.includes(n));
      if (faltantes.length > 0) {
        await this.prisma.mesa.createMany({
          data: faltantes.map((n) => ({
            evento_id: eventoId,
            numeroMesa: n,
            capacidadPersonas: evento?.capacidadPersonasPorMesa ?? 4,
            estaActivo: 1,
            estaHabilitada: 1,
          })),
        });
      }
    }

    const mesas = await this.prisma.mesa.findMany({
      where: { evento_id: eventoId, estaActivo: 1 },
      orderBy: { numeroMesa: 'asc' },
      include: {
        tecnicoasignado: { select: { id: true, nombres: true, apellidoPaterno: true, apellidoMaterno: true, urlFotoPerfil: true } },
        // Solo reuniones vigentes/futuras en la tarjeta de cada mesa; las
        // finalizadas o canceladas no deben aparecer aquí (van al historial).
        reunion: {
          where: { ...this.filtroReunionOperativa(evento), estadoReunion: { notIn: ['FINALIZADA', 'CANCELADA'] } },
          orderBy: { fechaHoraInicioReunion: 'asc' },
          include: {
            solicitudreunion: {
              include: {
                empresaevento_solicitudreunion_empresaEvento_idToempresaevento: {
                  include: { empresa: { select: { id: true, nombre: true, rubro: true, urlFotoPerfil: true } } },
                },
                empresaevento_solicitudreunion_empresaEventorReceptora_idToempresaevento: {
                  include: { empresa: { select: { id: true, nombre: true, rubro: true, urlFotoPerfil: true } } },
                },
              },
            },
          },
        },
      },
    });

    // Solicitudes PENDIENTES con mesa elegida: la mesa queda "pre-reservada"
    // para que el administrador vea la intención aunque aún no se acepte.
    const solicitudesPendientes = await this.prisma.solicitudreunion.findMany({
      where: {
        estaActivo: 1,
        estadoSolicitud: 'PENDIENTE',
        mesa_id: { gt: 0 },
        fechaHoraInicioPropuesta: { gte: this.ventanaReunionesEvento(evento).start },
        fechaHoraFinPropuesta: { lte: this.ventanaReunionesEvento(evento).end },
        empresaevento_solicitudreunion_empresaEvento_idToempresaevento: {
          evento_id: eventoId, estaActivo: 1, empresa: { estaActivo: 1 },
        },
        empresaevento_solicitudreunion_empresaEventorReceptora_idToempresaevento: {
          evento_id: eventoId, estaActivo: 1, empresa: { estaActivo: 1 },
        },
      },
      include: {
        empresaevento_solicitudreunion_empresaEvento_idToempresaevento: { include: { empresa: { select: { nombre: true } } } },
        empresaevento_solicitudreunion_empresaEventorReceptora_idToempresaevento: { include: { empresa: { select: { nombre: true } } } },
      },
    });
    const pendientesPorMesa = new Map<number, any[]>();
    for (const s of solicitudesPendientes) {
      if (!s.mesa_id) continue;
      const arr = pendientesPorMesa.get(s.mesa_id) ?? [];
      arr.push({
        solicitudId: s.id,
        inicio: s.fechaHoraInicioPropuesta,
        fin: s.fechaHoraFinPropuesta,
        solicitante: (s as any).empresaevento_solicitudreunion_empresaEvento_idToempresaevento?.empresa?.nombre ?? '—',
        receptora: (s as any).empresaevento_solicitudreunion_empresaEventorReceptora_idToempresaevento?.empresa?.nombre ?? '—',
      });
      pendientesPorMesa.set(s.mesa_id, arr);
    }

    const mesasConEstado = mesas.map((m) => {
      let estadoMesa = this.computeEstadoMesa(m.reunion);
      const solicitudesEnEspera = pendientesPorMesa.get(m.id) ?? [];
      if (estadoMesa === 'LIBRE' && solicitudesEnEspera.length > 0) estadoMesa = 'PRE_RESERVADA';
      const reunionActual =
        m.reunion.find((r: any) => r.estadoReunion === 'EN_CURSO') ||
        m.reunion.find((r: any) => r.estadoReunion === 'PROGRAMADA' || r.estadoReunion === 'REPROGRAMADA') ||
        null;
      return { ...m, estadoMesa, reunionActual, solicitudesEnEspera };
    });

    return { mesas: mesasConEstado, eventoConfig: evento };
  }

  @Put('admin/evento/config')
  async updateEventoConfig(@Body() body: {
    tiempoEntreReuniones?: number;
    duracionReunion?: number;
    maxParticipantesPorEmpresa?: number;
    costoParticipanteExtra?: number;
    cantidadParticipantesIncluidos?: number;
    montoBaseIncripcionBolivianos?: number;
  }) {
    const eventoId = await this.getPrincipalEventoId();
    if (!eventoId) throw new BadRequestException('No hay evento principal configurado');
    const data: Record<string, any> = { creadoModificadoFecha: new Date() };
    if (body.tiempoEntreReuniones !== undefined) data.tiempoEntreReuniones = Number(body.tiempoEntreReuniones);
    if (body.duracionReunion !== undefined) data.duracionReunion = Number(body.duracionReunion);
    if (body.maxParticipantesPorEmpresa !== undefined) data.maxParticipantesPorEmpresa = Number(body.maxParticipantesPorEmpresa);
    if (body.costoParticipanteExtra !== undefined) data.costoParticipanteExtra = Number(body.costoParticipanteExtra);
    if (body.cantidadParticipantesIncluidos !== undefined) data.cantidadParticipantesIncluidos = Number(body.cantidadParticipantesIncluidos);
    if (body.montoBaseIncripcionBolivianos !== undefined) data.montoBaseIncripcionBolivianos = Number(body.montoBaseIncripcionBolivianos);
    return await this.prisma.evento.update({
      where: { id: eventoId },
      data,
      select: {
        duracionReunion: true, tiempoEntreReuniones: true,
        cantidadTotalMesasEvento: true, capacidadPersonasPorMesa: true,
        maxParticipantesPorEmpresa: true, costoParticipanteExtra: true,
        cantidadParticipantesIncluidos: true, montoBaseIncripcionBolivianos: true,
      },
    });
  }

  @Get('admin/evento/config')
  async getEventoConfig() {
    const eventoId = await this.getPrincipalEventoId();
    if (!eventoId) throw new BadRequestException('No hay evento principal configurado');
    return await this.prisma.evento.findUnique({
      where: { id: eventoId },
      select: {
        id: true, nombre: true, edicion: true,
        duracionReunion: true, tiempoEntreReuniones: true,
        cantidadTotalMesasEvento: true, capacidadPersonasPorMesa: true,
        maxParticipantesPorEmpresa: true, costoParticipanteExtra: true,
        cantidadParticipantesIncluidos: true, montoBaseIncripcionBolivianos: true,
        fechaInicioEvento: true, fechaFinEvento: true,
      },
    });
  }

  @Post('admin/mesas/generar')
  async generarMesas(@Body() body: { cantidad: number; capacidadPersonas?: number }) {
    const eventoId = await this.getPrincipalEventoId();
    if (!eventoId) throw new BadRequestException('No hay evento principal configurado');

    const existentes = await this.prisma.mesa.findMany({
      where: { evento_id: eventoId },
      orderBy: { numeroMesa: 'desc' },
      take: 1,
    });

    const ultimoNumero = existentes[0]?.numeroMesa ?? 0;
    const capacidad = body.capacidadPersonas || 4;

    const data = Array.from({ length: body.cantidad }, (_, i) => ({
      evento_id: eventoId,
      numeroMesa: ultimoNumero + i + 1,
      capacidadPersonas: capacidad,
      estaActivo: 1,
    }));

    await this.prisma.mesa.createMany({ data });
    return { creadas: body.cantidad, mensaje: `${body.cantidad} mesas generadas correctamente` };
  }

  @Get('admin/mesas/historial')
  async getMesasHistorial(@Query('q') q?: string) {
    const evento = await this.getPrincipalEvento();
    if (!evento) return [];

    const reuniones = await this.prisma.reunion.findMany({
      where: { ...this.filtroReunionOperativa(evento), estadoReunion: 'FINALIZADA' },
      orderBy: { fechaHoraFinReunion: 'desc' },
      include: {
        mesa: { select: { id: true, numeroMesa: true } },
        solicitudreunion: {
          include: {
            empresaevento_solicitudreunion_empresaEvento_idToempresaevento: {
              include: { empresa: { select: { id: true, nombre: true, rubro: true, urlFotoPerfil: true } } },
            },
            empresaevento_solicitudreunion_empresaEventorReceptora_idToempresaevento: {
              include: { empresa: { select: { id: true, nombre: true, rubro: true, urlFotoPerfil: true } } },
            },
          },
        },
        resultadoreunion: {
          where: { estaActivo: 1 },
          select: {
            id: true,
            empresaeventoCalificadora_id: true,
            calificacionReunion: true,
            rangoAcuerdoComercial: true,
            observacionesPuntosTratados: true,
          },
        },
      },
    });

    if (!q || !q.trim()) return reuniones;
    const qLower = q.toLowerCase();
    return reuniones.filter((r) => {
      if (String(r.mesa?.numeroMesa).includes(q)) return true;
      const ea = (r.solicitudreunion as any)?.empresaevento_solicitudreunion_empresaEvento_idToempresaevento?.empresa;
      const eb = (r.solicitudreunion as any)?.empresaevento_solicitudreunion_empresaEventorReceptora_idToempresaevento?.empresa;
      return ea?.nombre?.toLowerCase().includes(qLower) || eb?.nombre?.toLowerCase().includes(qLower);
    });
  }

  @Get('admin/mesas/:id')
  async getMesaById(@Param('id') id: string) {
    const eventoId = await this.getPrincipalEventoId();
    if (!eventoId) throw new BadRequestException('No hay evento principal');
    const [mesa, evento] = await Promise.all([
      this.prisma.mesa.findUnique({
        where: { id: Number(id) },
        include: {
          reunion: {
            where: { estaActivo: 1 },
            orderBy: { fechaHoraInicioReunion: 'asc' },
            include: {
              solicitudreunion: {
                include: {
                  empresaevento_solicitudreunion_empresaEvento_idToempresaevento: {
                    include: { empresa: { select: { id: true, nombre: true, rubro: true, urlFotoPerfil: true } } },
                  },
                  empresaevento_solicitudreunion_empresaEventorReceptora_idToempresaevento: {
                    include: { empresa: { select: { id: true, nombre: true, rubro: true, urlFotoPerfil: true } } },
                  },
                },
              },
              resultadoreunion: {
                where: { estaActivo: 1 },
                select: { id: true, calificacionReunion: true, rangoAcuerdoComercial: true, observacionesPuntosTratados: true },
              },
            },
          },
        },
      }),
      this.prisma.evento.findUnique({
        where: { id: eventoId },
        select: { tiempoEntreReuniones: true },
      }),
    ]);
    if (!mesa) throw new BadRequestException('Mesa no encontrada');
    return { ...mesa, estadoMesa: this.computeEstadoMesa(mesa.reunion) };
  }

  // El técnico tiene exactamente las mismas acciones de gestión de mesas que
  // el administrador: ambos prefijos de ruta llegan al mismo handler.
  @Put(['admin/mesas/:id/habilitar', 'tecnico/mesas/:id/habilitar'])
  async toggleHabilitarMesa(@Param('id') id: string, @Body() body: { estaHabilitada: number }) {
    return await this.prisma.mesa.update({
      where: { id: Number(id) },
      data: { estaHabilitada: Number(body.estaHabilitada), creadoModificadoFecha: new Date() },
    });
  }

  @Put('admin/mesas/:id')
  async updateMesa(@Param('id') id: string, @Body() body: any) {
    if (body.capacidadPersonas !== undefined && body.capacidadPersonas !== null && body.capacidadPersonas !== '')
      exigir(errorEntero(body.capacidadPersonas, 'La capacidad de la mesa', 1, 50));
    return await this.prisma.mesa.update({
      where: { id: Number(id) },
      data: {
        estaActivo: body.estaActivo !== undefined ? Number(body.estaActivo) : undefined,
        capacidadPersonas: body.capacidadPersonas ? Number(body.capacidadPersonas) : undefined,
        creadoModificadoFecha: new Date(),
      },
    });
  }

  @Delete('admin/mesas/:id')
  async deleteMesa(@Param('id') id: string) {
    return await this.prisma.mesa.update({
      where: { id: Number(id) },
      data: { estaActivo: 0 },
    });
  }

  @Put(['admin/mesas/:id/tecnico', 'tecnico/mesas/:id/tecnico'])
  async asignarTecnicoMesa(@Param('id') id: string, @Body() body: { usuarioId?: number | null }) {
    const eventoId = await this.getPrincipalEventoId();
    if (!eventoId) throw new BadRequestException('No hay un evento activo');
    const mesa = await this.prisma.mesa.findFirst({ where: { id: Number(id), evento_id: eventoId, estaActivo: 1 } });
    if (!mesa) throw new BadRequestException('Mesa no encontrada');

    const usuarioId = body.usuarioId ? Number(body.usuarioId) : null;
    let tecnico: { id: number; nombres: string; apellidoPaterno: string } | null = null;
    if (usuarioId) {
      const reunionActiva = await this.prisma.reunion.findFirst({
        where: { mesa_id: mesa.id, estaActivo: 1, estadoReunion: { in: ['PROGRAMADA', 'REPROGRAMADA', 'EN_CURSO'] } },
        select: { id: true },
      });
      if (!reunionActiva) throw new BadRequestException('Solo se puede asignar un técnico a una mesa con una reunión programada o en curso.');
      tecnico = await this.prisma.usuario.findFirst({
        where: { id: usuarioId, rolEvento: { in: ['TECNICO', 'TECNICO_EVENTOS'] }, estaActivo: 1 },
        select: { id: true, nombres: true, apellidoPaterno: true },
      });
      if (!tecnico) throw new BadRequestException('Técnico no encontrado');
    }

    const tecnicoAnteriorId = mesa.tecnicoAsignado_id;

    const actualizada = await this.prisma.mesa.update({
      where: { id: mesa.id },
      data: { tecnicoAsignado_id: usuarioId, creadoModificadoFecha: new Date() },
      include: { tecnicoasignado: { select: { id: true, nombres: true, apellidoPaterno: true, apellidoMaterno: true, urlFotoPerfil: true } } },
    });

    if (tecnico) {
      await this.notificarUsuarioStaff(
        tecnico.id, 'mesa:asignada', 'Mesa asignada',
        `Se te asignó el control de la Mesa ${mesa.numeroMesa}. Coordina las reuniones desde la app.`,
        mesa.id, 'mesa',
      );
    }
    if (tecnicoAnteriorId && tecnicoAnteriorId !== usuarioId) {
      await this.notificarUsuarioStaff(
        tecnicoAnteriorId, 'mesa:reasignada', 'Cambio de técnico',
        tecnico
          ? `Ya no estás a cargo de la Mesa ${mesa.numeroMesa}: se reasignó a ${tecnico.nombres} ${tecnico.apellidoPaterno}.`
          : `Ya no estás a cargo de la Mesa ${mesa.numeroMesa}.`,
        mesa.id, 'mesa',
      );
    }

    return actualizada;
  }

  @Delete(['admin/solicitudes/:id', 'tecnico/solicitudes/:id'])
  async eliminarSolicitudAdmin(@Param('id') id: string) {
    const sol = await this.prisma.solicitudreunion.findFirst({
      where: { id: Number(id), estaActivo: 1, estadoSolicitud: 'PENDIENTE' },
    });
    if (!sol) throw new BadRequestException('Solicitud no encontrada o ya no está pendiente');

    await this.prisma.solicitudreunion.update({
      where: { id: sol.id },
      data: { estadoSolicitud: 'CANCELADA', estaActivo: 0, creadoModificadoFecha: new Date() },
    });

    await Promise.all([
      this.notificar(sol.empresaEvento_id, 'solicitud:cancelada', 'Solicitud eliminada',
        'El equipo del evento eliminó esta solicitud de reunión.', sol.id, 'solicitudreunion'),
      this.notificar(sol.empresaEventorReceptora_id, 'solicitud:cancelada', 'Solicitud eliminada',
        'El equipo del evento eliminó esta solicitud de reunión.', sol.id, 'solicitudreunion'),
    ]);
    return { ok: true };
  }

  // ─── REUNIONES (admin) ───────────────────────────────────────────────────────

  @Put('admin/reuniones/:id/estado')
  async updateAdminReunionEstado(@Param('id') id: string, @Body() body: { estadoReunion: string; asistentes?: number; observaciones?: string }) {
    const reunionId = Number(id);
    const evento = await this.getPrincipalEvento();
    if (!evento) throw new BadRequestException('No hay un evento activo');
    const actual = await this.prisma.reunion.findFirst({
      where: { id: reunionId, ...this.filtroReunionOperativa(evento) },
      include: { solicitudreunion: true },
    });
    if (!actual || actual.estaActivo === 0) throw new BadRequestException('Reunión no encontrada');
    const transicionesAdmin: Record<string, string[]> = {
      PROGRAMADA: ['EN_CURSO', 'CANCELADA'],
      REPROGRAMADA: ['EN_CURSO', 'CANCELADA'],
      EN_CURSO: ['FINALIZADA'],
      FINALIZADA: [], CANCELADA: [],
    };
    if (!(transicionesAdmin[actual.estadoReunion] ?? []).includes(body.estadoReunion))
      throw new BadRequestException(`No se puede cambiar de ${actual.estadoReunion} a ${body.estadoReunion}`);
    const data: any = { estadoReunion: body.estadoReunion, creadoModificadoFecha: new Date() };
    if (body.asistentes !== undefined) data.cantidadAsistentesRegistrados = Number(body.asistentes);
    if (body.observaciones !== undefined) data.observacionesReunion = body.observaciones;
    const actualizada = await this.prisma.reunion.update({ where: { id: reunionId }, data });
    if (body.estadoReunion === 'FINALIZADA') await this.notificarParaCalificar(reunionId);
    if (body.estadoReunion === 'CANCELADA') {
      await this.prisma.mesabloque.updateMany({
        where: { reunion_id: reunionId, estaActivo: 1 },
        data: { estaOcupado: 0, estaActivo: 0, creadoModificadoFecha: new Date() },
      });
      const sol = actual.solicitudreunion;
      if (sol) {
        await this.prisma.solicitudreunion.update({
          where: { id: sol.id },
          data: { estadoSolicitud: 'CANCELADA', creadoModificadoFecha: new Date() },
        });
        const detalle = body.observaciones?.trim() ? ` Motivo: ${body.observaciones.trim()}` : '';
        await Promise.all([
          this.notificar(sol.empresaEvento_id, 'reunion:cancelada', 'Reunión cancelada por administración', `El equipo administrador canceló una reunión programada.${detalle}`, reunionId, 'reunion'),
          this.notificar(sol.empresaEventorReceptora_id, 'reunion:cancelada', 'Reunión cancelada por administración', `El equipo administrador canceló una reunión programada.${detalle}`, reunionId, 'reunion'),
        ]);
      }
    }
    return actualizada;
  }

  // ─── TÉCNICOS ────────────────────────────────────────────────────────────────

  private async enviarCredencialesTecnico(
    tecnico: { correo: string; nombres: string; apellidoPaterno: string },
    pwd: string,
    evento: { nombre: string; edicion: string } | null,
  ): Promise<{ ok: boolean; error: string | null }> {
    const isDevEmail = !process.env.MAIL_USER || process.env.MAIL_USER === 'tu_correo@gmail.com';
    if (isDevEmail) return { ok: false, error: 'El servicio de correo no está configurado.' };
    try {
      await createMailTransporter().sendMail({
        from: process.env.MAIL_FROM,
        to: tecnico.correo,
        subject: `Tus credenciales de Técnico — ${evento?.nombre ?? 'Rueda de Negocios'}`,
        attachments: EMAIL_LOGO_ATTACHMENTS,
        html: `${EMAIL_LOGO_HTML}
          <div style="font-family:sans-serif;max-width:520px;margin:0 auto;padding:32px;background:#f9fafb;border-radius:12px">
            <h2 style="color:#449D3A;margin-bottom:4px">¡Bienvenido/a al equipo técnico!</h2>
            <p style="color:#374151;margin-bottom:20px">
              Hola <strong>${tecnico.nombres} ${tecnico.apellidoPaterno}</strong>, estas son tus credenciales temporales
              para el evento <strong>${evento?.nombre ?? 'Rueda de Negocios'} ${evento?.edicion ?? ''}</strong>.
            </p>
            <div style="background:#fff;border:2px solid #bbf7d0;border-radius:10px;padding:20px;margin-bottom:20px">
              <p style="color:#166534;font-size:13px;margin:0 0 8px;font-weight:700;text-transform:uppercase">Tus credenciales de acceso:</p>
              <p style="color:#374151;font-size:14px;margin:0 0 4px"><strong>Correo:</strong> ${tecnico.correo}</p>
              <p style="color:#374151;font-size:14px;margin:0"><strong>Contraseña:</strong> <code style="background:#f0fdf4;padding:2px 8px;border-radius:6px;font-size:15px">${pwd}</code></p>
            </div>
            <p style="color:#6b7280;font-size:13px;margin:0">Esta contraseña reemplaza cualquier contraseña temporal anterior. Cámbiala después de iniciar sesión.</p>
          </div>`,
      });
      return { ok: true, error: null };
    } catch (error) {
      const mensaje = error instanceof Error ? error.message : 'Error desconocido al enviar el correo.';
      console.warn(`[WARN] No se pudo enviar credenciales a ${tecnico.correo}:`, mensaje);
      return { ok: false, error: mensaje.slice(0, 500) };
    }
  }

  private async enviarCredencialesParticipante(
    participante: { correo: string; nombres: string; apellidoPaterno: string },
    pwd: string,
    empresaNombre: string,
    evento: { nombre: string; edicion: string } | null,
  ): Promise<{ ok: boolean; error: string | null }> {
    const isDevEmail = !process.env.MAIL_USER || process.env.MAIL_USER === 'tu_correo@gmail.com';
    if (isDevEmail) return { ok: false, error: 'El servicio de correo no está configurado.' };
    try {
      await createMailTransporter().sendMail({
        from: process.env.MAIL_FROM,
        to: participante.correo,
        subject: `Tus credenciales de acceso — ${evento?.nombre ?? 'Rueda de Negocios'}`,
        attachments: EMAIL_LOGO_ATTACHMENTS,
        html: `${EMAIL_LOGO_HTML}
          <div style="font-family:sans-serif;max-width:520px;margin:0 auto;padding:32px;background:#f9fafb;border-radius:12px">
            <h2 style="color:#449D3A;margin-bottom:4px">Credenciales de acceso</h2>
            <p style="color:#374151;margin-bottom:20px">
              Hola <strong>${participante.nombres} ${participante.apellidoPaterno}</strong>, estas son tus credenciales
              para <strong>${empresaNombre}</strong> en el evento <strong>${evento?.nombre ?? 'Rueda de Negocios'} ${evento?.edicion ?? ''}</strong>.
            </p>
            <div style="background:#fff;border:2px solid #bbf7d0;border-radius:10px;padding:20px;margin-bottom:20px">
              <p style="color:#166534;font-size:13px;margin:0 0 8px;font-weight:700;text-transform:uppercase">Tus credenciales de acceso:</p>
              <p style="color:#374151;font-size:14px;margin:0 0 4px"><strong>Correo:</strong> ${participante.correo}</p>
              <p style="color:#374151;font-size:14px;margin:0"><strong>Contraseña:</strong> <code style="background:#f0fdf4;padding:2px 8px;border-radius:6px;font-size:15px">${pwd}</code></p>
            </div>
            <p style="color:#6b7280;font-size:13px;margin:0">Esta contraseña reemplaza cualquier contraseña anterior. Cámbiala después de iniciar sesión.</p>
          </div>`,
      });
      return { ok: true, error: null };
    } catch (error) {
      const mensaje = error instanceof Error ? error.message : 'Error desconocido al enviar el correo.';
      console.warn(`[WARN] No se pudo enviar credenciales a ${participante.correo}:`, mensaje);
      return { ok: false, error: mensaje.slice(0, 500) };
    }
  }

  private async validarCorreoDisponibleParaTecnico(correo: string, excluirUsuarioId?: number) {
    const coincidencias = await this.prisma.usuario.findMany({
      where: {
        correo: { equals: correo, mode: 'insensitive' },
        ...(excluirUsuarioId ? { id: { not: excluirUsuarioId } } : {}),
      },
      select: { rolEvento: true, estaActivo: true },
    });
    if (coincidencias.some((usuario) => !['TECNICO', 'TECNICO_EVENTOS'].includes(usuario.rolEvento))) {
      throw new BadRequestException('El correo pertenece a un usuario registrado y no puede utilizarse para un técnico.');
    }
    if (coincidencias.some((usuario) => usuario.estaActivo === 1)) {
      throw new BadRequestException('Ya existe un técnico activo con ese correo.');
    }
  }

  @Get(['admin/tecnicos', 'tecnico/tecnicos'])
  async getTecnicos() {
    return await this.prisma.usuario.findMany({
      where: { rolEvento: { in: ['TECNICO', 'TECNICO_EVENTOS'] }, estaActivo: 1 },
      orderBy: { fechaCreacion: 'desc' },
      select: {
        id: true,
        evento_id: true,
        nombres: true,
        apellidoPaterno: true,
        apellidoMaterno: true,
        correo: true,
        telefono: true,
        urlFotoPerfil: true,
        rolEvento: true,
        estaActivo: true,
        fechaCreacion: true,
        ultimoEnvioCredenciales: true,
        estadoUltimoEnvioCredenciales: true,
        errorUltimoEnvioCredenciales: true,
        evento: { select: { id: true, nombre: true, edicion: true } },
      },
    });
  }

  @Post('admin/tecnicos')
  async createTecnico(@Body() body: any) {
    try {
      const correo = normalizarCorreo(body.correo);
      const telefono = normalizarTelefono(body.telefono);
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo))
        throw new BadRequestException('El correo no es valido');
      if (telefono.length < 7) throw new BadRequestException('El telefono no es valido');
      validarPersonaStaff(body);
      await this.validarCorreoDisponibleParaTecnico(correo);
      const usuarios = await this.prisma.usuario.findMany({ where: { estaActivo: 1 }, select: { telefono: true } });
      if (usuarios.some((u) => normalizarTelefono(u.telefono) === telefono))
        throw new BadRequestException('Ya existe un usuario con ese telefono');

      const eventoId = await this.getPrincipalEventoId();
      if (!eventoId) throw new BadRequestException('No hay un evento principal activo');

      // Si el mismo técnico fue eliminado lógicamente, se reactiva su registro
      // para conservar historial y evitar cuentas duplicadas.
      const pwd = generarPasswordTemporal();
      const hashed = await bcrypt.hash(pwd, 10);
      const rolTecnico = body.rolEvento === 'TECNICO_EVENTOS' ? 'TECNICO_EVENTOS' : 'TECNICO';
      const inactivo = await this.prisma.usuario.findFirst({
        where: {
          correo: { equals: correo, mode: 'insensitive' },
          estaActivo: 0,
          rolEvento: { in: ['TECNICO', 'TECNICO_EVENTOS'] },
        },
        orderBy: { fechaCreacion: 'desc' },
      });
      const dataTecnico = {
          nombres: String(body.nombres).trim().replace(/\s+/g, ' '),
          apellidoPaterno: String(body.apellidoPaterno).trim().replace(/\s+/g, ' '),
          apellidoMaterno: String(body.apellidoMaterno ?? '').trim().replace(/\s+/g, ' ') || null,
          correo,
          contrasenia: hashed,
          telefono: String(body.telefono).trim(),
          urlFotoPerfil: body.urlFotoPerfil || '',
          rolEvento: rolTecnico,
          evento_id: null,
          estaActivo: 1,
          creadoModificadoFecha: new Date(),
          ultimoEnvioCredenciales: new Date(),
          estadoUltimoEnvioCredenciales: 'PENDIENTE',
          errorUltimoEnvioCredenciales: null,
      };
      const selectTecnico = {
        id: true, evento_id: true, nombres: true, apellidoPaterno: true, apellidoMaterno: true,
        correo: true, telefono: true, urlFotoPerfil: true, rolEvento: true,
        ultimoEnvioCredenciales: true, estadoUltimoEnvioCredenciales: true,
        evento: { select: { id: true, nombre: true, edicion: true } },
      } as const;
      const tecnico = inactivo
        ? await this.prisma.usuario.update({ where: { id: inactivo.id }, data: dataTecnico, select: selectTecnico })
        : await this.prisma.usuario.create({
        data: dataTecnico,
        select: {
          id: true, evento_id: true, nombres: true, apellidoPaterno: true, apellidoMaterno: true,
          correo: true, telefono: true, urlFotoPerfil: true, rolEvento: true,
          ultimoEnvioCredenciales: true, estadoUltimoEnvioCredenciales: true,
          evento: { select: { id: true, nombre: true, edicion: true } },
        },
      });

      const evento = await this.prisma.evento.findUnique({ where: { id: eventoId }, select: { nombre: true, edicion: true } });
      const envio = await this.enviarCredencialesTecnico(tecnico, pwd, evento);
      await this.prisma.usuario.update({
        where: { id: tecnico.id },
        data: {
          ultimoEnvioCredenciales: new Date(),
          estadoUltimoEnvioCredenciales: envio.ok ? 'ENVIADO' : 'FALLIDO',
          errorUltimoEnvioCredenciales: envio.error,
        },
      });

      return { ...tecnico, correoEnviado: envio.ok, reactivado: Boolean(inactivo) };
    } catch (error) {
      throw new BadRequestException(error instanceof Error ? error.message : 'Error al crear técnico');
    }
  }

  @Put('admin/tecnicos/:id')
  async updateTecnico(@Param('id') id: string, @Body() body: any) {
    try {
      const tecnicoId = Number(id);
      const correo = normalizarCorreo(body.correo);
      const telefono = normalizarTelefono(body.telefono);
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo)) throw new BadRequestException('El correo no es valido');
      if (telefono.length < 7) throw new BadRequestException('El telefono no es valido');
      validarPersonaStaff(body);
      if (body.contrasenia) validarPasswordSegura(body.contrasenia);
      await this.validarCorreoDisponibleParaTecnico(correo, tecnicoId);
      const otros = await this.prisma.usuario.findMany({ where: { id: { not: tecnicoId }, estaActivo: 1 }, select: { telefono: true } });
      if (otros.some((u) => normalizarTelefono(u.telefono) === telefono)) throw new BadRequestException('Ya existe un usuario con ese telefono');
      const data: any = {
        nombres: String(body.nombres).trim().replace(/\s+/g, ' '),
        apellidoPaterno: String(body.apellidoPaterno).trim().replace(/\s+/g, ' '),
        apellidoMaterno: String(body.apellidoMaterno ?? '').trim().replace(/\s+/g, ' ') || null,
        correo,
        telefono: String(body.telefono).trim(),
        urlFotoPerfil: body.urlFotoPerfil || undefined,
        creadoModificadoFecha: new Date(),
        rolEvento: body.rolEvento === 'TECNICO_EVENTOS' ? 'TECNICO_EVENTOS' : 'TECNICO',
        evento_id: null,
      };

      if (body.contrasenia) {
        data.contrasenia = await bcrypt.hash(body.contrasenia, 10);
      }

      return await this.prisma.usuario.update({
        where: { id: tecnicoId },
        data,
        select: {
          id: true, evento_id: true, nombres: true, apellidoPaterno: true, apellidoMaterno: true,
          correo: true, telefono: true, urlFotoPerfil: true, rolEvento: true,
          evento: { select: { id: true, nombre: true, edicion: true } },
        },
      });
    } catch (error) {
      throw new BadRequestException(error instanceof Error ? error.message : 'Error al actualizar técnico');
    }
  }

  @Post('admin/tecnicos/:id/reenviar-credenciales')
  async reenviarCredencialesTecnico(@Param('id') id: string) {
    const tecnico = await this.prisma.usuario.findFirst({
      where: {
        id: Number(id),
        estaActivo: 1,
        rolEvento: { in: ['TECNICO', 'TECNICO_EVENTOS'] },
      },
      select: {
        id: true, correo: true, nombres: true, apellidoPaterno: true, contrasenia: true,
      },
    });
    if (!tecnico) throw new BadRequestException('Técnico activo no encontrado.');

    const pwd = generarPasswordTemporal();
    const hashed = await bcrypt.hash(pwd, 10);
    await this.prisma.usuario.update({
      where: { id: tecnico.id },
      data: {
        contrasenia: hashed,
        ultimoEnvioCredenciales: new Date(),
        estadoUltimoEnvioCredenciales: 'PENDIENTE',
        errorUltimoEnvioCredenciales: null,
        creadoModificadoFecha: new Date(),
      },
    });

    const eventoId = await this.getPrincipalEventoId();
    const evento = eventoId
      ? await this.prisma.evento.findUnique({ where: { id: eventoId }, select: { nombre: true, edicion: true } })
      : null;
    const envio = await this.enviarCredencialesTecnico(tecnico, pwd, evento);
    if (!envio.ok) {
      // Si el correo no salió, se conserva la contraseña anterior para no dejar
      // al técnico sin acceso por un fallo temporal de correo.
      await this.prisma.usuario.update({
        where: { id: tecnico.id },
        data: {
          contrasenia: tecnico.contrasenia,
          ultimoEnvioCredenciales: new Date(),
          estadoUltimoEnvioCredenciales: 'FALLIDO',
          errorUltimoEnvioCredenciales: envio.error,
          creadoModificadoFecha: new Date(),
        },
      });
      throw new BadRequestException('No se pudo enviar el correo. La contraseña anterior continúa vigente.');
    }

    await this.prisma.usuario.update({
      where: { id: tecnico.id },
      data: {
        ultimoEnvioCredenciales: new Date(),
        estadoUltimoEnvioCredenciales: 'ENVIADO',
        errorUltimoEnvioCredenciales: null,
      },
    });
    return { ok: true, correoEnviado: true };
  }

  @Delete('admin/tecnicos/:id')
  async deleteTecnico(@Param('id') id: string) {
    return await this.prisma.usuario.update({
      where: { id: Number(id) },
      data: { estaActivo: 0 },
    });
  }

  // ─── PERFIL DE USUARIO ───────────────────────────────────────────────────────

  @Get('admin/perfil/:id')
  async getPerfil(@Param('id') id: string) {
    const user = await this.prisma.usuario.findUnique({
      where: { id: Number(id) },
      select: {
        id: true, nombres: true, apellidoPaterno: true, apellidoMaterno: true,
        correo: true, telefono: true, urlFotoPerfil: true, rolEvento: true,
      },
    });
    if (!user) throw new BadRequestException('Usuario no encontrado');
    return user;
  }

  @Put('admin/perfil/:id')
  async updatePerfil(@Param('id') id: string, @Body() body: any) {
    try {
      const actual = await this.prisma.usuario.findUnique({ where: { id: Number(id) } });
      if (!actual) throw new BadRequestException('Usuario no encontrado');
      const correo = normalizarCorreo(body.correo ?? actual.correo);
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo))
        throw new BadRequestException('El correo no es valido');
      const correoEnUso = await this.prisma.usuario.findFirst({
        where: { id: { not: Number(id) }, correo: { equals: correo, mode: 'insensitive' }, estaActivo: 1 },
        select: { id: true },
      });
      if (correoEnUso) throw new BadRequestException('Ya existe una cuenta con ese correo');
      const nombres = String(body.nombres ?? actual.nombres ?? '').trim();
      const apellidoPaterno = String(body.apellidoPaterno ?? actual.apellidoPaterno ?? '').trim();
      if (!nombres || !apellidoPaterno)
        throw new BadRequestException('Nombres y apellido paterno son obligatorios');
      exigir(
        errorCorreo(correo),
        errorNombrePersona(nombres, 'El nombre'),
        errorNombrePersona(apellidoPaterno, 'El apellido paterno'),
        body.apellidoMaterno !== undefined ? errorNombrePersona(body.apellidoMaterno, 'El apellido materno', false) : null,
        body.telefono !== undefined && String(body.telefono ?? '').trim() ? errorTelefono(body.telefono) : null,
      );
      if (body.nuevaContrasenia) validarPasswordSegura(body.nuevaContrasenia);
      const data: any = {
        nombres,
        apellidoPaterno,
        apellidoMaterno: body.apellidoMaterno === undefined ? actual.apellidoMaterno : (body.apellidoMaterno || null),
        correo,
        telefono: body.telefono === undefined ? actual.telefono : body.telefono,
        urlFotoPerfil: body.urlFotoPerfil || undefined,
        creadoModificadoFecha: new Date(),
      };

      const correoCambio = normalizarCorreo(actual.correo) !== correo;
      let credencialesEnviadas = false;
      if (correoCambio) {
        if (body.confirmarResetCorreo !== true)
          throw new BadRequestException('Confirma que deseas cambiar el correo y reiniciar la contraseña por seguridad.');
        const pwd = generarPasswordTemporal();
        const isDevEmail = !process.env.MAIL_USER || process.env.MAIL_USER === 'tu_correo@gmail.com';
        if (isDevEmail) throw new BadRequestException('No se puede cambiar el correo porque el servicio de correo no está configurado.');
        await createMailTransporter().sendMail({
          from: process.env.MAIL_FROM,
          to: correo,
          subject: 'Nuevas credenciales de administrador — Rueda de Negocios',
          attachments: EMAIL_LOGO_ATTACHMENTS,
          html: `${EMAIL_LOGO_HTML}<div style="font-family:Arial;max-width:520px;margin:auto"><h2 style="color:#449D3A">Tu correo fue actualizado</h2><p>Por seguridad reiniciamos tu contraseña.</p><p><strong>Correo:</strong> ${correo}</p><p><strong>Contraseña temporal:</strong> <code>${pwd}</code></p><p>Cambia esta contraseña después de iniciar sesión.</p></div>`,
        });
        data.contrasenia = await bcrypt.hash(pwd, 10);
        data.resetToken = null;
        data.resetTokenExpiry = null;
        credencialesEnviadas = true;
      }

      if (body.nuevaContrasenia) {
        const user = await this.prisma.usuario.findUnique({ where: { id: Number(id) } });
        if (!user) throw new BadRequestException('Usuario no encontrado');
        const valid = await bcrypt.compare(body.contraseniaActual, user.contrasenia);
        if (!valid) throw new BadRequestException('Contraseña actual incorrecta');
        data.contrasenia = await bcrypt.hash(body.nuevaContrasenia, 10);
      }

      const actualizado = await this.prisma.usuario.update({
        where: { id: Number(id) },
        data,
        select: {
          id: true, nombres: true, apellidoPaterno: true, apellidoMaterno: true,
          correo: true, telefono: true, urlFotoPerfil: true, rolEvento: true,
        },
      });
      return { ...actualizado, correoCambio, credencialesEnviadas };
    } catch (error) {
      throw new BadRequestException(error instanceof Error ? error.message : 'Error al actualizar perfil');
    }
  }

  // ─── ESTADÍSTICAS ────────────────────────────────────────────────────────────

  private valorAproximadoRango(rango: string | null | undefined): number {
    const valor = String(rango ?? '').toLowerCase();
    if (!valor || valor.includes('sin acuerdo') || valor.includes('no hubo acuerdo')) return 0;
    const numeros = valor.match(/\d[\d.,]*/g) ?? [];
    const importes = numeros.map((n) => Number(n.replace(/[.,]/g, ''))).filter(Number.isFinite);
    if (importes.length === 0) return 0;
    // Para "más de" se usa el piso del rango: estimación deliberadamente conservadora.
    return Math.min(...importes);
  }

  private async resumenImpactoEvento(evento: any) {
    const reunionOperativa = this.filtroReunionOperativa(evento);
    const [inscripciones, reuniones, resultados, asistenciasTodas] = await Promise.all([
      // Ranking e impacto miden la rueda de negocios: los usuarios foro no
      // agendan reuniones, así que se excluyen (tienen su propia sección).
      this.prisma.empresaevento.findMany({
        where: { evento_id: evento.id, estaActivo: 1, empresa_usuario: { none: { usuario: { rolEvento: 'FORO' } } } },
        select: {
          id: true,
          empresa: { select: { nombre: true, codigo: true } },
          empresa_usuario: { where: { estaActivo: 1 }, select: { id: true } },
        },
      }),
      this.prisma.reunion.findMany({
        where: { AND: [reunionOperativa, { estadoReunion: { not: 'CANCELADA' } }] },
        select: {
          id: true, estadoReunion: true,
          solicitudreunion: { select: { empresaEvento_id: true, empresaEventorReceptora_id: true } },
        },
      }),
      this.prisma.resultadoreunion.findMany({
        where: { estaActivo: 1, reunion: reunionOperativa },
        orderBy: { id: 'asc' },
        select: {
          id: true, reunion_id: true, empresaeventoCalificadora_id: true,
          calificacionReunion: true, rangoAcuerdoComercial: true,
        },
      }),
      this.prisma.asistenciaevento.findMany({
        where: { evento_id: evento.id, estaActivo: 1 },
        orderBy: { fechaHoraAsistencia: 'asc' },
        select: {
          fechaHoraAsistencia: true,
          empresa_usuario_id: true,
          empresa_usuario: { select: { empresaevento_id: true } },
        },
      }),
    ]);

    const idsEmpresas = new Set(inscripciones.map((ee) => ee.id));
    const asistencias = asistenciasTodas.filter((a) => idsEmpresas.has(a.empresa_usuario.empresaevento_id));

    const empresas = new Map<number, any>();
    for (const ee of inscripciones) {
      empresas.set(ee.id, {
        empresaEventoId: ee.id,
        nombre: ee.empresa.nombre,
        codigo: ee.empresa.codigo ?? '—',
        participantes: ee.empresa_usuario.length,
        reuniones: 0,
        estrellasDadas: 0,
        evaluacionesDadas: 0,
        promedioCalificacionDada: 0,
        dineroGenerado: 0,
        asistencias: [] as Date[],
        personasAsistentesIds: new Set<number>(),
      });
    }

    for (const reunion of reuniones) {
      const solicitud = reunion.solicitudreunion;
      for (const eeId of [solicitud?.empresaEvento_id, solicitud?.empresaEventorReceptora_id]) {
        const fila = eeId ? empresas.get(eeId) : null;
        if (fila) fila.reuniones += 1;
      }
    }

    const resultadoElegidoPorReunion = new Map<number, typeof resultados[number]>();
    for (const resultado of resultados) {
      const fila = empresas.get(resultado.empresaeventoCalificadora_id);
      if (fila) {
        fila.estrellasDadas += resultado.calificacionReunion;
        fila.evaluacionesDadas += 1;
        fila.dineroGenerado += this.valorAproximadoRango(resultado.rangoAcuerdoComercial);
      }
      const elegido = resultadoElegidoPorReunion.get(resultado.reunion_id);
      if (!elegido || resultado.calificacionReunion > elegido.calificacionReunion) {
        resultadoElegidoPorReunion.set(resultado.reunion_id, resultado);
      }
    }

    for (const asistencia of asistencias) {
      const fila = empresas.get(asistencia.empresa_usuario.empresaevento_id);
      if (fila) {
        fila.asistencias.push(asistencia.fechaHoraAsistencia);
        fila.personasAsistentesIds.add(asistencia.empresa_usuario_id);
      }
    }

    const ranking = [...empresas.values()].map((fila) => ({
      ...fila,
      personasAsistentes: fila.personasAsistentesIds.size,
      personasAsistentesIds: undefined,
      promedioCalificacionDada: fila.evaluacionesDadas > 0
        ? Number((fila.estrellasDadas / fila.evaluacionesDadas).toFixed(2))
        : 0,
    }));
    ranking.sort((a, b) => b.reuniones - a.reuniones || b.estrellasDadas - a.estrellasDadas || a.nombre.localeCompare(b.nombre, 'es'));

    // El total global cuenta una sola estimación por reunión: la enviada con la
    // mayor calificación (en empate, la primera respuesta por id). El ranking sí
    // refleja lo reportado individualmente por cada empresa.
    const totalGenerado = [...resultadoElegidoPorReunion.values()].reduce(
      (suma, resultado) => suma + this.valorAproximadoRango(resultado.rangoAcuerdoComercial), 0,
    );
    const promedioCalificacion = resultados.length > 0
      ? Number((resultados.reduce((suma, r) => suma + r.calificacionReunion, 0) / resultados.length).toFixed(2))
      : 0;
    const empresasAsistentes = ranking.filter((fila) => fila.asistencias.length > 0).length;
    const personasAsistentes = new Set(asistencias.map((asistencia) => asistencia.empresa_usuario_id)).size;
    const reunionesFinalizadas = reuniones.filter((r) => r.estadoReunion === 'FINALIZADA').length;
    const tasaRealizacion = reuniones.length > 0 ? reunionesFinalizadas / reuniones.length : 0;
    const tasaAsistencia = ranking.length > 0 ? empresasAsistentes / ranking.length : 0;
    const satisfaccion = promedioCalificacion / 5;
    const coberturaEncuestas = reunionesFinalizadas > 0
      ? Math.min(1, resultadoElegidoPorReunion.size / reunionesFinalizadas)
      : 0;
    const indiceExito = Math.round((tasaRealizacion * 0.35 + tasaAsistencia * 0.25 + satisfaccion * 0.25 + coberturaEncuestas * 0.15) * 100);

    return {
      ranking,
      totalGenerado,
      acuerdosRegistrados: [...resultadoElegidoPorReunion.values()].filter(
        (resultado) => this.valorAproximadoRango(resultado.rangoAcuerdoComercial) > 0,
      ).length,
      evaluacionesRegistradas: resultados.length,
      promedioCalificacion,
      empresasAsistentes,
      personasAsistentes,
      registrosAsistencia: asistencias.length,
      calificaciones: [1, 2, 3, 4, 5].map((estrella) => ({
        estrella,
        total: resultados.filter((r) => r.calificacionReunion === estrella).length,
      })),
      indiceExito,
      componentesIndice: {
        realizacion: Math.round(tasaRealizacion * 100),
        asistencia: Math.round(tasaAsistencia * 100),
        satisfaccion: Math.round(satisfaccion * 100),
        coberturaEncuestas: Math.round(coberturaEncuestas * 100),
      },
    };
  }

  @Get('admin/estadisticas')
  async getEstadisticas() {
    const evento = await this.getPrincipalEvento();
    const eventoId = evento?.id ?? null;

    const ef = eventoId ? { evento_id: eventoId } : {};
    const reunionOperativa = evento ? this.filtroReunionOperativa(evento) : null;

    const [
      empresasTotal,
      participantesTotal,
      reunionesProgramadas,
      reunionesFinalizadas,
      reunionesEnCurso,
      reunionesCanceladas,
      reunionesReprogramadas,
      pagosVerificados,
      pagosPendientes,
      pagosObservados,
      mesasActivas,
      mesasInhabilitadas,
      eventosInternos,
    ] = await Promise.all([
      eventoId ? this.prisma.empresaevento.count({ where: { evento_id: eventoId, estaActivo: 1 } }) : Promise.resolve(0),
      eventoId
        ? this.prisma.empresa_usuario.count({ where: { empresaevento: { evento_id: eventoId, estaActivo: 1 } } })
        : Promise.resolve(0),
      reunionOperativa ? this.prisma.reunion.count({ where: { AND: [reunionOperativa, { estadoReunion: 'PROGRAMADA' }] } }) : Promise.resolve(0),
      reunionOperativa ? this.prisma.reunion.count({ where: { AND: [reunionOperativa, { estadoReunion: 'FINALIZADA' }] } }) : Promise.resolve(0),
      reunionOperativa ? this.prisma.reunion.count({ where: { AND: [reunionOperativa, { estadoReunion: 'EN_CURSO' }] } }) : Promise.resolve(0),
      reunionOperativa ? this.prisma.reunion.count({ where: { AND: [reunionOperativa, { estadoReunion: 'CANCELADA' }] } }) : Promise.resolve(0),
      reunionOperativa ? this.prisma.reunion.count({ where: { AND: [reunionOperativa, { estadoReunion: 'REPROGRAMADA' }] } }) : Promise.resolve(0),
      this.prisma.empresaevento.count({ where: { ...ef, estadoVerificacionPago: 'COMPLETADO', estaActivo: 1 } }),
      this.prisma.empresaevento.count({ where: { ...ef, estadoVerificacionPago: 'PENDIENTE', estaActivo: 1 } }),
      this.prisma.empresaevento.count({ where: { ...ef, estadoVerificacionPago: 'OBSERVADO', estaActivo: 1 } }),
      eventoId ? this.prisma.mesa.count({ where: { evento_id: eventoId, estaActivo: 1 } }) : Promise.resolve(0),
      eventoId ? this.prisma.mesa.count({ where: { evento_id: eventoId, estaActivo: 0 } }) : Promise.resolve(0),
      evento ? this.prisma.actividadprograma.count({ where: this.filtroActividadOperativa(evento) }) : Promise.resolve(0),
    ]);

    const impacto = evento ? await this.resumenImpactoEvento(evento) : null;
    const topEmpresas = (impacto?.ranking ?? []).slice(0, 5).map((fila: any) => ({ nombre: fila.nombre, total: fila.reuniones }));

    const reunionesNoCanceladas = reunionesProgramadas + reunionesFinalizadas + reunionesEnCurso + reunionesReprogramadas;
    const reunionesTotal = reunionesNoCanceladas + reunionesCanceladas;
    const pagosTotal = pagosVerificados + pagosPendientes + pagosObservados;

    const mesas = eventoId
      ? await this.prisma.mesa.findMany({
          where: { evento_id: eventoId },
          orderBy: { numeroMesa: 'asc' },
          select: { id: true, numeroMesa: true, estaActivo: true },
        })
      : [];

    const empresasPorRubroRaw = eventoId
      ? await this.prisma.empresaevento.groupBy({
          by: ['empresa_id'],
          where: { evento_id: eventoId, estaActivo: 1 },
        }).then(async (ees) => {
          const ids = ees.map((e) => e.empresa_id);
          const rubros = await this.prisma.empresa.groupBy({
            by: ['rubro'],
            where: { id: { in: ids }, estaActivo: 1 },
            _count: { id: true },
            orderBy: { _count: { id: 'desc' } },
            take: 5,
          });
          return rubros;
        })
      : [];

    const fechaBolivia = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/La_Paz', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    const inicioDia = new Date(`${fechaBolivia}T00:00:00-04:00`);
    const finDia = new Date(`${fechaBolivia}T23:59:59.999-04:00`);
    const [participantesHoy, auspiciadoresHoy] = eventoId ? await Promise.all([
      this.prisma.asistenciaevento.findMany({
        where: { evento_id: eventoId, estaActivo: 1, fechaHoraAsistencia: { gte: inicioDia, lte: finDia } },
        select: { empresa_usuario_id: true },
      }),
      this.prisma.asistenciaauspiciador.findMany({
        where: { evento_id: eventoId, estaActivo: 1, fechaHoraAsistencia: { gte: inicioDia, lte: finDia } },
        select: { auspiciadorpersona_id: true },
      }),
    ]) : [[], []];
    const personasUnicasHoy = new Set([
      ...participantesHoy.map((asistencia) => `empresa-${asistencia.empresa_usuario_id}`),
      ...auspiciadoresHoy.map((asistencia) => `auspiciador-${asistencia.auspiciadorpersona_id}`),
    ]).size;

    // El widget "Asistencia empresarial" debe contemplar también a las
    // empresas auspiciadoras: son entidades separadas de `empresaevento`
    // (ver modelo `auspiciador`), con su propio registro de asistencia
    // (`asistenciaauspiciador`), y antes quedaban fuera del conteo total.
    const [auspiciadoresConPersonas, asistenciasAuspiciador] = eventoId ? await Promise.all([
      this.prisma.auspiciador.findMany({
        where: { evento_id: eventoId, estaActivo: 1 },
        select: { id: true, personas: { where: { estaActivo: 1 }, select: { id: true } } },
      }),
      this.prisma.asistenciaauspiciador.findMany({
        where: { evento_id: eventoId, estaActivo: 1 },
        select: { auspiciadorpersona_id: true, auspiciadorpersona: { select: { auspiciador_id: true } } },
      }),
    ]) : [[], []];
    const auspiciadoresTotal = auspiciadoresConPersonas.length;
    const auspiciadorPersonasTotal = auspiciadoresConPersonas.reduce((suma, a) => suma + a.personas.length, 0);
    const auspiciadoresAsistentesIds = new Set(asistenciasAuspiciador.map((a) => a.auspiciadorpersona.auspiciador_id));
    const auspiciadorPersonasAsistentesIds = new Set(asistenciasAuspiciador.map((a) => a.auspiciadorpersona_id));

    return {
      kpis: {
        empresasRegistradas: empresasTotal,
        participantesTotales: participantesTotal,
        reunionesProgramadas,
        reunionesNoCanceladas,
        reunionesRealizadas: reunionesFinalizadas,
        acuerdosRegistrados: impacto?.acuerdosRegistrados ?? 0,
        evaluacionesRegistradas: impacto?.evaluacionesRegistradas ?? 0,
        tasaAcuerdos: reunionesFinalizadas > 0 ? Math.round(((impacto?.acuerdosRegistrados ?? 0) / reunionesFinalizadas) * 100) : 0,
        tasaRealizacion: reunionesNoCanceladas > 0 ? Math.round((reunionesFinalizadas / reunionesNoCanceladas) * 100) : 0,
        pagosVerificados,
        pagosPendientes,
        mesasHabilitadas: mesasActivas,
        eventosInternos,
        asistentesHoy: personasUnicasHoy,
        empresasAsistentes: impacto?.empresasAsistentes ?? 0,
        personasAsistentes: impacto?.personasAsistentes ?? 0,
        totalGeneradoAprox: impacto?.totalGenerado ?? 0,
        promedioCalificacion: impacto?.promedioCalificacion ?? 0,
        indiceExito: impacto?.indiceExito ?? 0,
      },
      reunionesPorEstado: {
        programadas: reunionesProgramadas,
        enCurso: reunionesEnCurso,
        finalizadas: reunionesFinalizadas,
        canceladas: reunionesCanceladas,
        reprogramadas: reunionesReprogramadas,
        total: reunionesTotal,
      },
      topEmpresas,
      rankingEmpresas: impacto?.ranking ?? [],
      calificaciones: impacto?.calificaciones ?? [],
      asistencia: {
        empresasRegistradas: empresasTotal + auspiciadoresTotal,
        empresasAsistentes: (impacto?.empresasAsistentes ?? 0) + auspiciadoresAsistentesIds.size,
        empresasSinAsistencia: Math.max(0, (empresasTotal + auspiciadoresTotal) - ((impacto?.empresasAsistentes ?? 0) + auspiciadoresAsistentesIds.size)),
        personasRegistradas: participantesTotal + auspiciadorPersonasTotal,
        personasAsistentes: (impacto?.personasAsistentes ?? 0) + auspiciadorPersonasAsistentesIds.size,
        personasSinAsistencia: Math.max(0, (participantesTotal + auspiciadorPersonasTotal) - ((impacto?.personasAsistentes ?? 0) + auspiciadorPersonasAsistentesIds.size)),
        registros: (impacto?.registrosAsistencia ?? 0) + asistenciasAuspiciador.length,
      },
      indiceExito: {
        valor: impacto?.indiceExito ?? 0,
        componentes: impacto?.componentesIndice ?? { realizacion: 0, asistencia: 0, satisfaccion: 0, coberturaEncuestas: 0 },
        descripcion: 'Índice compuesto: realización de reuniones (35%), asistencia empresarial (25%), satisfacción (25%) y cobertura de encuestas (15%).',
      },
      pagosPorEstado: {
        verificados: pagosVerificados,
        pendientes: pagosPendientes,
        observados: pagosObservados,
        total: pagosTotal,
        porcentajeVerificados: pagosTotal > 0 ? Math.round((pagosVerificados / pagosTotal) * 100) : 0,
        porcentajePendientes: pagosTotal > 0 ? Math.round((pagosPendientes / pagosTotal) * 100) : 0,
        porcentajeObservados: pagosTotal > 0 ? Math.round((pagosObservados / pagosTotal) * 100) : 0,
      },
      mesas: mesas.map((m) => ({ id: m.id, numero: m.numeroMesa, activa: m.estaActivo === 1 })),
      mesasActivas,
      mesasInhabilitadas,
      empresasPorRubro: empresasPorRubroRaw.map((r) => ({ rubro: r.rubro, count: r._count.id })),
    };
  }

  // ─── REPORTES ────────────────────────────────────────────────────────────────
  // Filas planas listas para tabla / exportación CSV, siempre acotadas al evento principal.
  @Get('admin/reportes')
  async getReportes(@Query('tipo') tipo: string) {
    const evento = await this.getPrincipalEvento();
    const eventoId = evento?.id ?? null;
    if (!evento || !eventoId) return { tipo, filas: [] };
    const reunionOperativa = this.filtroReunionOperativa(evento);

    if (tipo === 'empresas') {
      const ees = await this.prisma.empresaevento.findMany({
        where: { evento_id: eventoId, estaActivo: 1 },
        include: {
          empresa: { include: { ciudad: { include: { pais: true } } } },
          empresa_usuario: { where: { estaActivo: 1 } },
        },
        orderBy: { fechaCreacion: 'asc' },
      });
      return {
        tipo,
        filas: ees.map((ee: any) => ({
          Empresa: ee.empresa.nombre,
          Rubro: ee.empresa.rubro,
          Ciudad: ee.empresa.ciudad?.nombre ?? '—',
          Pais: ee.empresa.ciudad?.pais?.nombre ?? '—',
          Participantes: ee.empresa_usuario.length,
          CuposPagados: ee.numeroParticipantes,
          EstadoPago: ee.estadoVerificacionPago,
          Acceso: ee.estadoHabilitacionAcceso,
          FechaRegistro: ee.fechaCreacion?.toISOString().slice(0, 10) ?? '—',
        })),
      };
    }

    if (tipo === 'reuniones') {
      const reuniones = await this.prisma.reunion.findMany({
        where: reunionOperativa,
        include: this.reunionInclude(),
        orderBy: { fechaHoraInicioReunion: 'asc' },
      });
      return {
        tipo,
        filas: reuniones.map((r: any) => {
          const sol = r.solicitudreunion;
          return {
            Fecha: r.fechaHoraInicioReunion?.toISOString().slice(0, 10) ?? '—',
            HoraInicio: new Date(r.fechaHoraInicioReunion).toLocaleTimeString('es-BO', { hour: '2-digit', minute: '2-digit' }),
            HoraFin: new Date(r.fechaHoraFinReunion).toLocaleTimeString('es-BO', { hour: '2-digit', minute: '2-digit' }),
            EmpresaSolicitante: sol?.empresaevento_solicitudreunion_empresaEvento_idToempresaevento?.empresa?.nombre ?? '—',
            EmpresaReceptora: sol?.empresaevento_solicitudreunion_empresaEventorReceptora_idToempresaevento?.empresa?.nombre ?? '—',
            Tipo: r.tipoReunion,
            Mesa: r.mesa?.numeroMesa ?? '—',
            Estado: r.estadoReunion,
          };
        }),
      };
    }

    if (tipo === 'ranking') {
      const impacto = await this.resumenImpactoEvento(evento);
      return {
        tipo,
        filas: impacto.ranking.map((fila: any) => ({
          Empresa: fila.nombre,
          Codigo: fila.codigo,
          Reuniones: fila.reuniones,
          EstrellasDadas: fila.estrellasDadas,
          EvaluacionesDadas: fila.evaluacionesDadas,
          PromedioCalificacionDada: fila.promedioCalificacionDada,
          DineroGeneradoAproxBs: fila.dineroGenerado,
        })),
      };
    }

    if (tipo === 'asistencia') {
      const impacto = await this.resumenImpactoEvento(evento);
      return {
        tipo,
        filas: impacto.ranking.map((fila: any) => {
          const dias = new Set((fila.asistencias as Date[]).map((fecha) =>
            new Intl.DateTimeFormat('en-CA', { timeZone: EVENT_TIME_ZONE }).format(new Date(fecha)),
          ));
          return {
            Empresa: fila.nombre,
            Codigo: fila.codigo,
            ParticipantesRegistrados: fila.participantes,
            PersonasAsistentes: fila.personasAsistentes,
            RegistrosAsistencia: fila.asistencias.length,
            DiasConAsistencia: dias.size,
            HorariosIngreso: fila.asistencias.length > 0
              ? fila.asistencias.map((fecha: Date) => new Date(fecha).toLocaleString('es-BO', {
                  timeZone: EVENT_TIME_ZONE, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
                })).join(' | ')
              : 'Sin asistencia',
          };
        }),
      };
    }

    if (tipo === 'resultados') {
      const resultados = await this.prisma.resultadoreunion.findMany({
        where: { estaActivo: 1, reunion: reunionOperativa },
        include: {
          reunion: { select: { fechaHoraInicioReunion: true, mesa: { select: { numeroMesa: true } } } },
          empresaevento_resultadoreunion_empresaeventoCalificadora_idToempresaevento: { select: { empresa: { select: { nombre: true } } } },
          empresaevento_resultadoreunion_empresaeventoCalificada_idToempresaevento: { select: { empresa: { select: { nombre: true } } } },
          empresa_usuario: { include: { usuario: { select: { nombres: true, apellidoPaterno: true } } } },
        },
        orderBy: { fechaCreacion: 'desc' },
      });
      return {
        tipo,
        filas: resultados.map((res: any) => ({
          FechaReunion: res.reunion?.fechaHoraInicioReunion?.toISOString().slice(0, 10) ?? '—',
          Mesa: res.reunion?.mesa?.numeroMesa ?? '—',
          EmpresaCalificadora: res.empresaevento_resultadoreunion_empresaeventoCalificadora_idToempresaevento?.empresa?.nombre ?? '—',
          EmpresaCalificada: res.empresaevento_resultadoreunion_empresaeventoCalificada_idToempresaevento?.empresa?.nombre ?? '—',
          Calificacion: `${res.calificacionReunion}/5`,
          RangoAcuerdo: res.rangoAcuerdoComercial ?? '—',
          Observaciones: res.observacionesPuntosTratados ?? '—',
          RegistradoPor: res.empresa_usuario?.usuario
            ? `${res.empresa_usuario.usuario.nombres} ${res.empresa_usuario.usuario.apellidoPaterno}`
            : '—',
        })),
      };
    }

    throw new BadRequestException('tipo debe ser: empresas, reuniones, resultados, ranking o asistencia');
  }

  // ─── TÉCNICO ─────────────────────────────────────────────────────────────────

  private reunionInclude() {
    return {
      solicitudreunion: {
        include: {
          empresaevento_solicitudreunion_empresaEvento_idToempresaevento: {
            include: {
              empresa: { select: { id: true, nombre: true, rubro: true, urlFotoPerfil: true } },
              empresa_usuario: { take: 1, include: { usuario: { select: { id: true, nombres: true, apellidoPaterno: true, correo: true } } } },
            },
          },
          empresaevento_solicitudreunion_empresaEventorReceptora_idToempresaevento: {
            include: {
              empresa: { select: { id: true, nombre: true, rubro: true, urlFotoPerfil: true } },
              empresa_usuario: { take: 1, include: { usuario: { select: { id: true, nombres: true, apellidoPaterno: true, correo: true } } } },
            },
          },
        },
      },
      mesa: { select: { id: true, numeroMesa: true, capacidadPersonas: true } },
      resultadoreunion: {
        where: { estaActivo: 1 },
        select: { id: true, empresaeventoCalificadora_id: true, calificacionReunion: true, rangoAcuerdoComercial: true, observacionesPuntosTratados: true },
      },
    };
  }

  private computeEstadoMesa(reuniones: any[]): string {
    const activas = (reuniones ?? []).filter((r: any) => r.estaActivo === 1);
    if (activas.some((r: any) => r.estadoReunion === 'EN_CURSO')) return 'EN_USO';
    if (activas.some((r: any) => r.estadoReunion === 'PROGRAMADA' || r.estadoReunion === 'REPROGRAMADA')) return 'RESERVADA';
    return 'LIBRE';
  }

  @Get('tecnico/dashboard')
  async getTecnicoDashboard() {
    const evento = await this.getPrincipalEvento();
    if (!evento) return { stats: {}, proximasReuniones: [], evento: null };

    const ahora = new Date();
    const ef = this.filtroReunionOperativa(evento);

    const [reunionesEnCurso, proximasReuniones, reunionesVirtuales, mesasActivas, todasReuniones, proximasActividades] =
      await Promise.all([
        this.prisma.reunion.count({ where: { ...ef, estadoReunion: 'EN_CURSO' } }),
        this.prisma.reunion.count({ where: { ...ef, estadoReunion: { in: ['PROGRAMADA', 'REPROGRAMADA'] }, fechaHoraInicioReunion: { gte: ahora } } }),
        this.prisma.reunion.count({ where: { ...ef, tipoReunion: { in: ['VIRTUAL', 'MIXTA'] }, estadoReunion: { not: 'CANCELADA' } } }),
        this.prisma.mesa.count({ where: { evento_id: evento.id, estaActivo: 1 } }),
        this.prisma.reunion.findMany({
          where: { ...ef, estadoReunion: { in: ['PROGRAMADA', 'REPROGRAMADA', 'EN_CURSO'] }, fechaHoraInicioReunion: { gte: ahora } },
          orderBy: { fechaHoraInicioReunion: 'asc' },
          take: 8,
          include: this.reunionInclude(),
        }),
        this.prisma.actividadprograma.findMany({
          where: this.filtroActividadOperativa(evento),
          orderBy: [{ fechaActividad: 'asc' }, { horaInicioActividad: 'asc' }],
          take: 4,
        }),
      ]);

    return {
      stats: { reunionesEnCurso, proximasReuniones, reunionesVirtuales, mesasActivas },
      proximasReuniones: todasReuniones,
      proximasActividades,
      evento,
    };
  }

  @Get('tecnico/mesas')
  async getTecnicoMesas() {
    const eventoConfig = await this.getPrincipalEvento();
    if (!eventoConfig) return { mesas: [], eventoConfig: null };
    const eventoId = eventoConfig.id;

    const mesas = await this.prisma.mesa.findMany({
        where: {
          evento_id: eventoId,
          estaActivo: 1,
          // Una mesa fuera del rango configurado igual debe verse si tiene una
          // reunión activa: si no, reconfigurar el total de mesas después de
          // agendar hace que esa reunión (y su mesa) desaparezcan del tablero
          // sin poder gestionarse. Coincide con el auto-sync de admin/mesas.
          OR: [
            { numeroMesa: { lte: eventoConfig.cantidadTotalMesasEvento } },
            { reunion: { some: { estaActivo: 1, estadoReunion: { in: ['EN_CURSO', 'PROGRAMADA', 'REPROGRAMADA'] } } } },
          ],
        },
        orderBy: { numeroMesa: 'asc' },
        include: {
          // El técnico tiene exactamente los mismos datos de mesa que el
          // administrador: incluye el técnico asignado para poder mostrarlo
          // y reasignarlo desde esta misma pantalla.
          tecnicoasignado: { select: { id: true, nombres: true, apellidoPaterno: true, apellidoMaterno: true, urlFotoPerfil: true } },
          // Solo reuniones vigentes/futuras; las finalizadas o canceladas
          // van al historial, no deben seguir apareciendo en la tarjeta.
          reunion: {
            where: { ...this.filtroReunionOperativa(eventoConfig), estadoReunion: { notIn: ['FINALIZADA', 'CANCELADA'] } },
            orderBy: { fechaHoraInicioReunion: 'asc' },
            include: this.reunionInclude(),
          },
          _count: { select: { reunion: true } },
        },
      });

    // Solicitudes PENDIENTES con mesa elegida: la mesa queda "pre-reservada"
    // para que el técnico vea la intención aunque aún no se acepte — si no,
    // en "Programadas" solo aparecen las reuniones ya confirmadas y las
    // solicitudes en espera de respuesta quedan invisibles en esta pantalla.
    const ventana = this.ventanaReunionesEvento(eventoConfig);
    const solicitudesPendientes = await this.prisma.solicitudreunion.findMany({
      where: {
        estaActivo: 1,
        estadoSolicitud: 'PENDIENTE',
        mesa_id: { gt: 0 },
        fechaHoraInicioPropuesta: { gte: ventana.start },
        fechaHoraFinPropuesta: { lte: ventana.end },
        empresaevento_solicitudreunion_empresaEvento_idToempresaevento: {
          evento_id: eventoId, estaActivo: 1, empresa: { estaActivo: 1 },
        },
        empresaevento_solicitudreunion_empresaEventorReceptora_idToempresaevento: {
          evento_id: eventoId, estaActivo: 1, empresa: { estaActivo: 1 },
        },
      },
      include: {
        empresaevento_solicitudreunion_empresaEvento_idToempresaevento: { include: { empresa: { select: { nombre: true } } } },
        empresaevento_solicitudreunion_empresaEventorReceptora_idToempresaevento: { include: { empresa: { select: { nombre: true } } } },
      },
    });
    const pendientesPorMesa = new Map<number, any[]>();
    for (const s of solicitudesPendientes) {
      if (!s.mesa_id) continue;
      const arr = pendientesPorMesa.get(s.mesa_id) ?? [];
      arr.push({
        solicitudId: s.id,
        inicio: s.fechaHoraInicioPropuesta,
        fin: s.fechaHoraFinPropuesta,
        solicitante: (s as any).empresaevento_solicitudreunion_empresaEvento_idToempresaevento?.empresa?.nombre ?? '—',
        receptora: (s as any).empresaevento_solicitudreunion_empresaEventorReceptora_idToempresaevento?.empresa?.nombre ?? '—',
      });
      pendientesPorMesa.set(s.mesa_id, arr);
    }

    const mesasConEstado = mesas.map((m) => {
      let estadoMesa = this.computeEstadoMesa(m.reunion);
      const solicitudesEnEspera = pendientesPorMesa.get(m.id) ?? [];
      if (estadoMesa === 'LIBRE' && solicitudesEnEspera.length > 0) estadoMesa = 'PRE_RESERVADA';
      const reunionActual =
        m.reunion.find((r: any) => r.estadoReunion === 'EN_CURSO') ||
        m.reunion.find((r: any) => r.estadoReunion === 'PROGRAMADA' || r.estadoReunion === 'REPROGRAMADA') ||
        null;
      return { ...m, estadoMesa, reunionActual, solicitudesEnEspera };
    });

    return { mesas: mesasConEstado, eventoConfig };
  }

  @Get('tecnico/reuniones')
  async getTecnicoReuniones(@Query('q') q?: string, @Query('estado') estado?: string, @Query('tipo') tipo?: string) {
    const evento = await this.getPrincipalEvento();
    if (!evento) return [];

    const where: any = this.filtroReunionOperativa(evento);
    if (estado && estado !== 'TODOS') where.estadoReunion = estado;
    if (tipo && tipo !== 'TODOS') where.tipoReunion = tipo;

    const reuniones = await this.prisma.reunion.findMany({
      where,
      orderBy: { fechaHoraInicioReunion: 'asc' },
      include: this.reunionInclude(),
    });

    if (q && q.trim()) {
      const lower = q.toLowerCase();
      return reuniones.filter((r) => {
        const sol = r.solicitudreunion as any;
        const ea = sol?.empresaevento_solicitudreunion_empresaEvento_idToempresaevento?.empresa;
        const eb = sol?.empresaevento_solicitudreunion_empresaEventorReceptora_idToempresaevento?.empresa;
        const mesaNum = String((r as any).mesa?.numeroMesa ?? '');
        return (
          ea?.nombre?.toLowerCase().includes(lower) ||
          eb?.nombre?.toLowerCase().includes(lower) ||
          mesaNum.includes(lower) ||
          r.estadoReunion.toLowerCase().includes(lower) ||
          r.tipoReunion.toLowerCase().includes(lower)
        );
      });
    }

    return reuniones;
  }

  @Put('tecnico/reuniones/:id/estado')
  async updateTecnicoReunionEstado(@Param('id') id: string, @Body() body: { estadoReunion: string; asistentes?: number; observaciones?: string }) {
    const reunionId = Number(id);
    const evento = await this.getPrincipalEvento();
    if (!evento) throw new BadRequestException('No hay un evento activo');
    const actual = await this.prisma.reunion.findFirst({
      where: { id: reunionId, ...this.filtroReunionOperativa(evento) },
      include: { solicitudreunion: true },
    });
    if (!actual || actual.estaActivo === 0) throw new BadRequestException('Reunión no encontrada');
    const transiciones: Record<string, string[]> = {
      PROGRAMADA: ['EN_CURSO', 'CANCELADA'],
      REPROGRAMADA: ['EN_CURSO', 'CANCELADA'],
      EN_CURSO: ['FINALIZADA'],
      FINALIZADA: [], CANCELADA: [],
    };
    if (!(transiciones[actual.estadoReunion] ?? []).includes(body.estadoReunion))
      throw new BadRequestException(`No se puede cambiar de ${actual.estadoReunion} a ${body.estadoReunion}`);
    const data: any = { estadoReunion: body.estadoReunion, creadoModificadoFecha: new Date() };
    if (body.asistentes !== undefined) data.cantidadAsistentesRegistrados = Number(body.asistentes);
    if (body.observaciones !== undefined) data.observacionesReunion = body.observaciones;
    const actualizada = await this.prisma.reunion.update({
      where: { id: reunionId },
      data,
      include: this.reunionInclude(),
    });
    // El técnico/admin puede terminar la reunión en cualquier momento: al hacerlo
    // se avisa a ambas empresas para que registren el resultado.
    if (body.estadoReunion === 'FINALIZADA') {
      await this.notificarParaCalificar(reunionId);
    }
    if (body.estadoReunion === 'CANCELADA') {
      await this.prisma.mesabloque.updateMany({
        where: { reunion_id: reunionId, estaActivo: 1 },
        data: { estaOcupado: 0, estaActivo: 0, creadoModificadoFecha: new Date() },
      });
      const sol = actual.solicitudreunion;
      if (sol) {
        await this.prisma.solicitudreunion.update({
          where: { id: sol.id },
          data: { estadoSolicitud: 'CANCELADA', creadoModificadoFecha: new Date() },
        });
        const detalle = body.observaciones?.trim() ? ` Motivo: ${body.observaciones.trim()}` : '';
        await Promise.all([
          this.notificar(sol.empresaEvento_id, 'reunion:cancelada', 'Reunión cancelada por el equipo técnico', `El equipo técnico canceló una reunión programada.${detalle}`, reunionId, 'reunion'),
          this.notificar(sol.empresaEventorReceptora_id, 'reunion:cancelada', 'Reunión cancelada por el equipo técnico', `El equipo técnico canceló una reunión programada.${detalle}`, reunionId, 'reunion'),
        ]);
      }
      return actualizada;
    }
    return actualizada;
  }

  // Admin/técnico edita el horario (y mesa, si es presencial) de una reunión
  // que ya administran, sin depender de la aprobación de las empresas (a
  // diferencia de empresa/reuniones/:id/cambiar-horario, que sí la requiere).
  @Delete('tecnico/reuniones/:id')
  async eliminarReunionStaff(@Param('id') id: string) {
    const evento = await this.getPrincipalEvento();
    if (!evento) throw new BadRequestException('No hay un evento activo');
    const reunionId=Number(id);
    const sol=await this.prisma.$transaction(async tx=>{
      const reunion=await tx.reunion.findFirst({where:{id:reunionId,...this.filtroReunionOperativa(evento)},include:{solicitudreunion:true}});
      if(!reunion||!reunion.estaActivo)throw new BadRequestException('Reunión no encontrada.');
      if(reunion.estadoReunion==='EN_CURSO'||reunion.estadoReunion==='FINALIZADA')throw new BadRequestException('Solo puedes eliminar reuniones pendientes o canceladas.');
      await tx.mesabloque.updateMany({where:{reunion_id:reunionId,estaActivo:1},data:{estaOcupado:0,estaActivo:0,creadoModificadoFecha:new Date()}});
      await tx.cambioreunion.updateMany({where:{reunion_id:reunionId,estado:'PENDIENTE'},data:{estado:'CANCELADA',estaActivo:0,creadoModificadoFecha:new Date()}});
      await tx.solicitudreunion.update({where:{id:reunion.solicitudReunion_id},data:{estadoSolicitud:'CANCELADA',estaActivo:0,creadoModificadoFecha:new Date()}});
      await tx.reunion.update({where:{id:reunionId},data:{estaActivo:0,estadoReunion:'CANCELADA',creadoModificadoFecha:new Date()}});
      return reunion.solicitudreunion;
    },{isolationLevel:'Serializable'});
    await Promise.all([sol.empresaEvento_id,sol.empresaEventorReceptora_id].map(ee=>this.notificar(ee,'reunion:cancelada','Reunión eliminada','El equipo eliminó una reunión de tu agenda.',reunionId,'reunion')));
    return {ok:true};
  }

  @Put('tecnico/reuniones/:id/reprogramar')
  async reprogramarReunionStaff(@Param('id') id: string, @Body() body: { inicio: string; mesaId?: number | null }) {
    const reunionId=Number(id);
    const evento=await this.getPrincipalEvento();
    if(!evento)throw new BadRequestException('No hay un evento activo.');
    const inicio=new Date(body.inicio), fin=new Date(inicio.getTime()+evento.duracionReunion*60000);
    if(!Number.isInteger(reunionId)||reunionId<=0||Number.isNaN(inicio.getTime())||inicio<=new Date()||
      !this.horarioDentroDe(this.generarCandidatosInicioTecnico(evento),inicio,fin))
      throw new BadRequestException('El horario debe ser futuro y pertenecer a un día configurado del evento.');
    const buffer=(evento.tiempoEntreReuniones||0)*60000;
    const desde=new Date(inicio.getTime()-buffer),hasta=new Date(fin.getTime()+buffer);
    let participantes:number[]=[];
    try {
      participantes=await this.prisma.$transaction(async tx=>{
        const r=await tx.reunion.findFirst({where:{id:reunionId,...this.filtroReunionOperativa(evento)},include:{solicitudreunion:true}});
        if(!r||!r.estaActivo)throw new BadRequestException('Reunión no encontrada.');
        if(!['PROGRAMADA','REPROGRAMADA'].includes(r.estadoReunion))throw new BadRequestException('Solo puedes editar reuniones pendientes.');
        const sol=r.solicitudreunion,empresas=[sol.empresaEvento_id,sol.empresaEventorReceptora_id];
        const conflicto=await tx.reunion.findFirst({where:{
          id:{not:reunionId},estaActivo:1,estadoReunion:{not:'CANCELADA'},
          fechaHoraInicioReunion:{lt:fin},fechaHoraFinReunion:{gt:inicio},
          solicitudreunion:{OR:[{empresaEvento_id:{in:empresas}},{empresaEventorReceptora_id:{in:empresas}}]}
        }});
        if(conflicto)throw new BadRequestException('Una empresa ya tiene una reunión en ese horario.');
        const solicitud=await tx.solicitudreunion.findFirst({where:{
          id:{not:sol.id},estaActivo:1,estadoSolicitud:'PENDIENTE',
          fechaHoraInicioPropuesta:{lt:fin},fechaHoraFinPropuesta:{gt:inicio},
          OR:[{empresaEvento_id:{in:empresas}},{empresaEventorReceptora_id:{in:empresas}}]
        }});
        if(solicitud)throw new BadRequestException('Una empresa tiene una solicitud pendiente en ese horario.');
        let mesaId:number|null=null;
        if(['PRESENCIAL','MIXTA'].includes(r.tipoReunion)){
          const elegida=body.mesaId===undefined?r.mesa_id:body.mesaId;
          if(elegida!==null&&(!Number.isInteger(Number(elegida))||Number(elegida)<=0))throw new BadRequestException('Mesa inválida.');
          const mesas=await tx.mesa.findMany({where:{evento_id:evento.id,estaActivo:1,estaHabilitada:1,...(elegida?{id:Number(elegida)}:{})},orderBy:{numeroMesa:'asc'}});
          for(const mesa of mesas){
            await tx.$queryRaw`SELECT 1::int AS locked FROM (SELECT pg_advisory_xact_lock(78421, ${mesa.id})) AS lock_row`;
            const ocupada=await tx.reunion.findFirst({where:{id:{not:reunionId},mesa_id:mesa.id,estaActivo:1,estadoReunion:{not:'CANCELADA'},fechaHoraInicioReunion:{lt:hasta},fechaHoraFinReunion:{gt:desde}}});
            const reservada=await tx.solicitudreunion.findFirst({where:{id:{not:sol.id},mesa_id:mesa.id,estaActivo:1,estadoSolicitud:'PENDIENTE',fechaHoraInicioPropuesta:{lt:hasta},fechaHoraFinPropuesta:{gt:desde}}});
            const bloqueada=await tx.mesabloque.findFirst({where:{mesa_id:mesa.id,estaActivo:1,estaOcupado:1,AND:[{OR:[{reunion_id:null},{reunion_id:{not:reunionId}}]},{fechaHoraInicio:{lt:hasta}},{OR:[{fechaHoraFin:null},{fechaHoraFin:{gt:desde}}]}]}});
            if(!ocupada&&!reservada&&!bloqueada){mesaId=mesa.id;break;}
          }
          if(!mesaId)throw new BadRequestException('La mesa está ocupada o inhabilitada. Selecciona otra mesa u horario.');
        }
        await tx.mesabloque.updateMany({where:{reunion_id:reunionId,estaActivo:1},data:{estaActivo:0,estaOcupado:0,creadoModificadoFecha:new Date()}});
        if(mesaId)await tx.mesabloque.create({data:{mesa_id:mesaId,reunion_id:reunionId,fechaHoraInicio:inicio,fechaHoraFin:fin,estaActivo:1,estaOcupado:1}});
        await tx.cambioreunion.updateMany({where:{reunion_id:reunionId,estado:'PENDIENTE'},data:{estado:'CANCELADA',estaActivo:0,creadoModificadoFecha:new Date()}});
        await tx.reunion.update({where:{id:reunionId},data:{fechaHoraInicioReunion:inicio,fechaHoraFinReunion:fin,mesa_id:mesaId,estadoReunion:'REPROGRAMADA',seEnvioNotificacionDeRetraso:0,creadoModificadoFecha:new Date()}});
        await tx.solicitudreunion.update({where:{id:sol.id},data:{mesa_id:mesaId,fechaHoraInicioPropuesta:inicio,fechaHoraFinPropuesta:fin,creadoModificadoFecha:new Date()}});
        return empresas;
      },{isolationLevel:'Serializable'});
    }catch(error){
      if(this.esConflictoAgenda(error))throw new BadRequestException('El horario acaba de cambiar. Actualiza la agenda e intenta nuevamente.');
      throw error;
    }
    await Promise.all(participantes.map(ee=>this.notificar(ee,'reunion:reprogramada-staff','Reunión reprogramada',
      'El equipo cambió tu reunión a '+this.fmtSlotAsistente(inicio.toISOString())+'.',reunionId,'reunion')));
    return {ok:true};
  }

  @Post('tecnico/reuniones/:id/finalizar-evaluar')
  async finalizarEvaluarReunionTecnico(
    @Param('id') id: string,
    @Body() body: {
      calificacionA: number; rangoA: string; observacionesA: string;
      calificacionB: number; rangoB: string; observacionesB: string;
    },
  ) {
    const reunionId = Number(id);
    const evento = await this.getPrincipalEvento();
    if (!evento) throw new BadRequestException('No hay un evento activo');
    const reunion = await this.prisma.reunion.findFirst({
      where: { id: reunionId, ...this.filtroReunionOperativa(evento) },
      include: { solicitudreunion: true },
    });
    if (!reunion?.solicitudreunion || reunion.estadoReunion !== 'EN_CURSO')
      throw new BadRequestException('La reunión no está en curso o no pertenece al evento activo');
    const campos = [
      { calificacion: Number(body.calificacionA), rango: body.rangoA, observaciones: body.observacionesA },
      { calificacion: Number(body.calificacionB), rango: body.rangoB, observaciones: body.observacionesB },
    ];
    if (campos.some((v) => v.calificacion < 1 || v.calificacion > 5 || !v.rango?.trim()))
      throw new BadRequestException('Completa la calificación y el rango de acuerdo de ambas empresas');
    const sol = reunion.solicitudreunion;
    const autores = await Promise.all([
      this.prisma.empresa_usuario.findFirst({ where: { empresaevento_id: sol.empresaEvento_id, estaActivo: 1 }, orderBy: { esResponsable: 'desc' } }),
      this.prisma.empresa_usuario.findFirst({ where: { empresaevento_id: sol.empresaEventorReceptora_id, estaActivo: 1 }, orderBy: { esResponsable: 'desc' } }),
    ]);
    if (!autores[0] || !autores[1]) throw new BadRequestException('Ambas empresas necesitan al menos un participante activo');
    await this.prisma.$transaction(async (tx) => {
      await tx.reunion.update({
        where: { id: reunionId },
        data: { estadoReunion: 'FINALIZADA', fechaHoraFinReal: new Date(), creadoModificadoFecha: new Date() },
      });
      const evaluaciones = [
        { calificadora: sol.empresaEvento_id, calificada: sol.empresaEventorReceptora_id, autor: autores[0]!.id, ...campos[0] },
        { calificadora: sol.empresaEventorReceptora_id, calificada: sol.empresaEvento_id, autor: autores[1]!.id, ...campos[1] },
      ];
      for (const ev of evaluaciones) {
        const existe = await tx.resultadoreunion.findFirst({
          where: { reunion_id: reunionId, empresaeventoCalificadora_id: ev.calificadora, estaActivo: 1 },
        });
        if (!existe) await tx.resultadoreunion.create({
          data: {
            reunion_id: reunionId, empresaeventoCalificadora_id: ev.calificadora,
            empresaeventoCalificada_id: ev.calificada, empresa_usuario_id: ev.autor,
            calificacionReunion: ev.calificacion, rangoAcuerdoComercial: ev.rango.trim(),
            observacionesPuntosTratados: (ev.observaciones ?? '').trim(), estaActivo: 1,
          },
        });
      }
    });
    return { ok: true };
  }

  @Get('tecnico/buscar')
  async tecnicoBuscar(@Query('q') q: string) {
    const evento = await this.getPrincipalEvento();
    if (!evento || !q?.trim()) return { empresas: [], reuniones: [], mesas: [] };
    const eventoId = evento.id;

    const lower = q.toLowerCase();

    const [empresasRaw, reunionesRaw, mesasRaw] = await Promise.all([
      this.prisma.empresaevento.findMany({
        where: { evento_id: eventoId, estaActivo: 1 },
        include: { empresa: { select: { id: true, codigo: true, nombre: true, rubro: true, ciudad: { select: { nombre: true } }, urlFotoPerfil: true } } },
        take: 20,
      }),
      this.prisma.reunion.findMany({
        where: this.filtroReunionOperativa(evento),
        include: this.reunionInclude(),
        take: 50,
      }),
      this.prisma.mesa.findMany({
        where: { evento_id: eventoId },
        orderBy: { numeroMesa: 'asc' },
        take: 50,
      }),
    ]);

    const empresas = empresasRaw
      .filter((ee) =>
        ee.empresa.nombre.toLowerCase().includes(lower) ||
        ee.empresa.rubro.toLowerCase().includes(lower) ||
        (ee.empresa.codigo || '').toLowerCase().includes(lower)
      )
      .map((ee) => ({
        ...ee.empresa,
        estadoPago: ee.estadoVerificacionPago,
        empresaeventoId: ee.id,
        estadoHabilitacionAcceso: ee.estadoHabilitacionAcceso,
      }));

    const reuniones = reunionesRaw.filter((r) => {
      const sol = r.solicitudreunion as any;
      const ea = sol?.empresaevento_solicitudreunion_empresaEvento_idToempresaevento?.empresa;
      const eb = sol?.empresaevento_solicitudreunion_empresaEventorReceptora_idToempresaevento?.empresa;
      return (
        ea?.nombre?.toLowerCase().includes(lower) ||
        eb?.nombre?.toLowerCase().includes(lower) ||
        String((r as any).mesa?.numeroMesa).includes(lower)
      );
    });

    const mesas = mesasRaw.filter((m) => String(m.numeroMesa).includes(q.trim()));

    return { empresas, reuniones, mesas };
  }

  @Get('tecnico/reuniones/:id')
  async getTecnicoReunionDetalle(@Param('id') id: string) {
    const evento = await this.getPrincipalEvento();
    if (!evento) throw new BadRequestException('No hay un evento activo');
    const reunion = await this.prisma.reunion.findFirst({
      where: { id: Number(id), ...this.filtroReunionOperativa(evento) },
      include: {
        ...this.reunionInclude(),
        solicitudreunion: {
          include: {
            empresaevento_solicitudreunion_empresaEvento_idToempresaevento: {
              include: {
                empresa: { select: { id: true, nombre: true, rubro: true, urlFotoPerfil: true, correoCorporativo: true } },
                empresa_usuario: { select: { usuario: { select: { id: true, nombres: true, apellidoPaterno: true } } } },
              },
            },
            empresaevento_solicitudreunion_empresaEventorReceptora_idToempresaevento: {
              include: {
                empresa: { select: { id: true, nombre: true, rubro: true, urlFotoPerfil: true, correoCorporativo: true } },
                empresa_usuario: { select: { usuario: { select: { id: true, nombres: true, apellidoPaterno: true } } } },
              },
            },
          },
        },
      },
    });
    if (!reunion) throw new BadRequestException('Reunión no encontrada en el evento activo');
    return reunion;
  }

  @Get('tecnico/mesas/historial')
  async getTecnicoMesasHistorial(@Query('q') q?: string) {
    const evento = await this.getPrincipalEvento();
    if (!evento) return [];

    const reuniones = await this.prisma.reunion.findMany({
      where: { ...this.filtroReunionOperativa(evento), estadoReunion: 'FINALIZADA' },
      orderBy: { fechaHoraFinReunion: 'desc' },
      include: {
        mesa: { select: { id: true, numeroMesa: true } },
        solicitudreunion: {
          include: {
            empresaevento_solicitudreunion_empresaEvento_idToempresaevento: {
              include: { empresa: { select: { id: true, nombre: true, rubro: true, urlFotoPerfil: true } } },
            },
            empresaevento_solicitudreunion_empresaEventorReceptora_idToempresaevento: {
              include: { empresa: { select: { id: true, nombre: true, rubro: true, urlFotoPerfil: true } } },
            },
          },
        },
        resultadoreunion: {
          where: { estaActivo: 1 },
          select: {
            id: true,
            empresaeventoCalificadora_id: true,
            calificacionReunion: true,
            rangoAcuerdoComercial: true,
            observacionesPuntosTratados: true,
          },
        },
      },
    });

    if (!q || !q.trim()) return reuniones;
    const qLower = q.toLowerCase();
    return reuniones.filter((r) => {
      if (String(r.mesa?.numeroMesa).includes(q)) return true;
      const ea = (r.solicitudreunion as any)?.empresaevento_solicitudreunion_empresaEvento_idToempresaevento?.empresa;
      const eb = (r.solicitudreunion as any)?.empresaevento_solicitudreunion_empresaEventorReceptora_idToempresaevento?.empresa;
      return ea?.nombre?.toLowerCase().includes(qLower) || eb?.nombre?.toLowerCase().includes(qLower);
    });
  }

  @Put('tecnico/reuniones/:id/link')
  async updateTecnicoReunionLink(@Param('id') id: string, @Body() body: { enlace: string }, @Req() req: any) {
    const evento = await this.getPrincipalEvento();
    if (!evento) throw new BadRequestException('No hay un evento activo');
    const reunion = await this.prisma.reunion.findFirst({
      where: { id: Number(id), ...this.filtroReunionOperativa(evento) },
      include: { solicitudreunion: { select: { id: true, empresaEvento_id: true, empresaEventorReceptora_id: true } } },
    });
    if (!reunion?.solicitudReunion_id || !['VIRTUAL', 'MIXTA'].includes(reunion.tipoReunion))
      throw new BadRequestException('Reunión virtual no encontrada');
    if (!['PROGRAMADA', 'REPROGRAMADA', 'EN_CURSO'].includes(reunion.estadoReunion))
      throw new BadRequestException('No se puede modificar el enlace de una reunión finalizada o cancelada');
    const enlace = this.normalizarEnlaceReunion(body.enlace, false)!;
    await this.prisma.solicitudreunion.update({
      where: { id: reunion.solicitudReunion_id },
      data: { enlaceReunionVirtual: enlace, creadoModificadoFecha: new Date() },
    });
    await this.prisma.notificacionstaff.updateMany({
      where: { referenciaId: reunion.id, tipoNotificacion: { in: ['staff:reunion-sin-enlace', 'staff:reunion-sin-enlace-urgente', 'staff:reunion-teams-responsable'] }, estaActivo: 1 },
      data: { estaActivo: 0 },
    });
    if (enlace.toLowerCase().includes('teams')) {
      const tecnico = await this.prisma.usuario.findUnique({
        where: { id: Number(req.user?.sub) },
        select: { nombres: true, apellidoPaterno: true },
      });
      const nombreTecnico = [tecnico?.nombres, tecnico?.apellidoPaterno].filter(Boolean).join(' ') || 'El técnico que agregó el enlace';
      await this.notificarStaff(
        reunion.evento_id,
        'staff:reunion-teams-responsable',
        'Responsable de iniciar la reunión de Teams',
        `${nombreTecnico} agregó el enlace y debe iniciar la sala de Teams para admitir a las empresas.`,
        reunion.id,
      );
    }
    for (const ee of [reunion.solicitudreunion.empresaEvento_id, reunion.solicitudreunion.empresaEventorReceptora_id]) {
      await this.notificar(
        ee, 'reunion:enlace-actualizado', 'Enlace virtual disponible',
        'El equipo técnico agregó el enlace de tu reunión virtual. Ya puedes abrirlo desde Mis reuniones.',
        reunion.id, 'reunion',
      );
    }
    return { ok: true, enlace };
  }

  @Get('tecnico/notificaciones-reuniones')
  async getNotificacionesReunionesStaff(@Req() req: any) {
    const eventoId = await this.getPrincipalEventoId();
    if (!eventoId) return { notificaciones: [], noLeidas: 0 };
    const usuarioId = Number(req.user?.sub) || 0;

    const [staff, personales, usuario] = await Promise.all([
      this.prisma.notificacionstaff.findMany({
        where: { evento_id: eventoId, estaActivo: 1 },
        orderBy: [{ urgente: 'desc' }, { fechaCreacion: 'desc' }],
        take: 50,
      }),
      usuarioId
        ? this.prisma.notificacionpersonal.findMany({
            where: { usuario_id: usuarioId, estaActivo: 1 },
            orderBy: { fechaCreacion: 'desc' },
            take: 50,
          })
        : Promise.resolve([]),
      usuarioId
        ? this.prisma.usuario.findUnique({ where: { id: usuarioId }, select: { ultimaVistaNotificaciones: true } })
        : Promise.resolve(null),
    ]);

    const combinadas = [...staff, ...personales.map((p) => ({ ...p, urgente: 0 }))]
      .sort((a, b) => b.fechaCreacion.getTime() - a.fechaCreacion.getTime())
      .slice(0, 50);
    const ultimaVista = usuario?.ultimaVistaNotificaciones ?? null;
    const noLeidas = ultimaVista
      ? combinadas.filter((n) => n.fechaCreacion.getTime() > ultimaVista.getTime()).length
      : combinadas.length;

    return { notificaciones: combinadas, noLeidas };
  }

  @Put('tecnico/notificaciones-reuniones/marcar-vistas')
  async marcarNotificacionesVistas(@Req() req: any) {
    const usuarioId = Number(req.user?.sub) || 0;
    if (usuarioId) await this.prisma.usuario.update({ where: { id: usuarioId }, data: { ultimaVistaNotificaciones: new Date() } });
    return { ok: true };
  }

  @Post('tecnico/reuniones/:id/mensaje')
  async sendTecnicoMensaje(@Param('id') id: string, @Body() body: { empresa: string; mensaje: string }, @Req() req: any) {
    if (!body.mensaje?.trim()) throw new BadRequestException('El mensaje no puede estar vacío');
    exigir(errorTexto(body.mensaje, 'El mensaje', { max: 1000, minLetras: 0 }));
    const evento = await this.getPrincipalEvento();
    if (!evento) throw new BadRequestException('No hay un evento activo');
    const reunion = await this.prisma.reunion.findFirst({
      where: { id: Number(id), ...this.filtroReunionOperativa(evento) },
      include: {
        solicitudreunion: {
          include: {
            empresaevento_solicitudreunion_empresaEvento_idToempresaevento: {
              include: { empresa_usuario: { take: 1, include: { usuario: { select: { nombres: true, correo: true } } } } },
            },
            empresaevento_solicitudreunion_empresaEventorReceptora_idToempresaevento: {
              include: { empresa_usuario: { take: 1, include: { usuario: { select: { nombres: true, correo: true } } } } },
            },
          },
        },
      },
    });
    const sol = reunion?.solicitudreunion as any;
    const ee = body.empresa === 'A'
      ? sol?.empresaevento_solicitudreunion_empresaEvento_idToempresaevento
      : sol?.empresaevento_solicitudreunion_empresaEventorReceptora_idToempresaevento;
    const usuario = ee?.empresa_usuario?.[0]?.usuario;
    if (!usuario?.correo) throw new BadRequestException('No se encontró el encargado de la empresa');

    // Mismo canal que "staff/mensajes": queda en la conversación "Equipo del
    // evento" de la empresa, no solo como notificación puntual de esta reunión.
    const usuarioId = Number(req.user?.sub) || 0;
    const staff = usuarioId
      ? await this.prisma.usuario.findUnique({ where: { id: usuarioId }, select: { nombres: true, apellidoPaterno: true, rolEvento: true } })
      : null;
    const rol = staff?.rolEvento === 'ADMINISTRADOR' ? 'ADMIN' : 'TECNICO';
    const nombreStaff = staff ? `${staff.nombres} ${staff.apellidoPaterno}`.trim() : 'Equipo del evento';
    const msg = await this.prisma.mensajeempresa.create({
      data: {
        evento_id: evento.id,
        emisorEe_id: 0,
        receptorEe_id: ee.id,
        empresa_usuario_id: null,
        remitenteUsuario_id: usuarioId,
        remitenteRol: rol,
        remitenteNombre: nombreStaff,
        contenido: body.mensaje.trim().slice(0, 1000),
        haSidoLeido: 0,
        estaActivo: 1,
      },
    });
    try { this.notifGateway.emitirParaEe(ee.id, 'mensaje:nuevo', { deEeId: 0 }); } catch {}

    await this.notificar(
      ee.id, 'mensaje:staff', 'Mensaje del equipo del evento',
      body.mensaje.trim().slice(0, 200), msg.id, 'mensajeempresa',
    );

    const transporter = createMailTransporter();
    await transporter.sendMail({
      from: process.env.MAIL_FROM,
      to: usuario.correo,
      subject: 'Mensaje del técnico — Rueda de Negocios',
      attachments: EMAIL_LOGO_ATTACHMENTS,
      html: `${EMAIL_LOGO_HTML}
        <div style="font-family:sans-serif;max-width:480px;margin:0 auto;padding:32px;background:#f9fafb;border-radius:12px">
          <h2 style="color:#449D3A;margin-bottom:8px">Mensaje del Técnico</h2>
          <p style="color:#374151;margin-bottom:16px">Hola <strong>${usuario.nombres}</strong>, el técnico del evento te ha enviado el siguiente mensaje:</p>
          <div style="background:#fff;border-left:4px solid #449D3A;padding:16px;border-radius:8px;margin-bottom:16px">
            <p style="color:#111827;margin:0;white-space:pre-wrap">${body.mensaje}</p>
          </div>
          <p style="color:#9ca3af;font-size:12px">Este es un mensaje automático del sistema de Rueda de Negocios.</p>
        </div>
      `,
    });
    return { ok: true };
  }

  @Get('tecnico/noticias')
  async getTecnicoNoticias() {
    const eventoId = await this.getPrincipalEventoId();
    if (!eventoId) return [];
    return await this.prisma.noticia.findMany({
      where: { evento_id: eventoId, estaActivo: 1, estadoPublicacion: 'PUBLICADO' },
      orderBy: { fechaCreacion: 'desc' },
      include: { usuario: { select: { id: true, nombres: true, apellidoPaterno: true } } },
    });
  }

  @Get('tecnico/actividades')
  async getTecnicoActividades() {
    const eventoId = await this.getPrincipalEventoId();
    if (!eventoId) return [];
    const ahora = new Date();
    return await this.prisma.actividadprograma.findMany({
      where: { evento_id: eventoId, estaActivo: 1, fechaActividad: { gte: new Date(ahora.toDateString()) } },
      orderBy: [{ fechaActividad: 'asc' }, { horaInicioActividad: 'asc' }],
      take: 6,
    });
  }

  // ── Técnico: agendar reuniones entre empresas directamente ─────────────────
  // El técnico elige dos empresas, horario y mesa; la reunión se crea ya
  // confirmada (solicitud ACEPTADA + reunión PROGRAMADA) y se notifica a ambas.

  @Get('tecnico/empresas-habilitadas')
  async getTecnicoEmpresasHabilitadas() {
    const eventoId = await this.getPrincipalEventoId();
    if (!eventoId) return [];
    const ees = await this.prisma.empresaevento.findMany({
      where: {
        evento_id: eventoId,
        estaActivo: 1,
        estadoVerificacionPago: 'COMPLETADO',
        estadoHabilitacionAcceso: 'HABILITADO',
        // El Foro es inscripción individual sin mesas ni matchmaking.
        empresa_usuario: { none: { usuario: { rolEvento: 'FORO' } } },
      },
      include: { empresa: { select: { nombre: true, codigo: true, rubro: true, urlFotoPerfil: true } } },
      orderBy: { empresa: { nombre: 'asc' } },
    });
    return ees.map((ee) => ({
      eeId: ee.id,
      nombre: ee.empresa.nombre,
      codigo: ee.empresa.codigo,
      rubro: ee.empresa.rubro,
      urlFotoPerfil: ee.empresa.urlFotoPerfil,
    }));
  }

  @Post('tecnico/reuniones/crear')
  async tecnicoCrearReunion(@Body() body: any) {
    const { eeAId, eeBId, tipo, inicio, mesaId, enlace, mensaje } = body;
    if (!eeAId || !eeBId || !tipo || !inicio)
      throw new BadRequestException('Campos requeridos: eeAId, eeBId, tipo, inicio');
    if (Number(eeAId) === Number(eeBId)) throw new BadRequestException('Elige dos empresas distintas');

    const eventoId = await this.getPrincipalEventoId();
    const evento = eventoId ? await this.prisma.evento.findUnique({ where: { id: eventoId } }) : null;
    if (!evento) throw new BadRequestException('No hay un evento activo');

    await this.verificarEE(Number(eeAId));
    await this.verificarEE(Number(eeBId));

    const iniDate = new Date(inicio);
    const finDate = new Date(iniDate.getTime() + evento.duracionReunion * 60000);
    if (Number.isNaN(iniDate.getTime()) || iniDate <= new Date() ||
        !this.horarioDentroDe(this.generarCandidatosInicioTecnico(evento), iniDate, finDate))
      throw new BadRequestException('El horario debe ser futuro y pertenecer a un día configurado del evento.');
    const tipoNormalizado = String(tipo).toUpperCase();
    if (!['PRESENCIAL', 'VIRTUAL'].includes(tipoNormalizado))
      throw new BadRequestException('El tipo de reunión debe ser PRESENCIAL o VIRTUAL');
    const enlaceNormalizado = tipoNormalizado === 'VIRTUAL'
      ? this.normalizarEnlaceReunion(enlace, true)
      : null;

    // Conflictos de agenda de ambas empresas
    for (const eeCheck of [Number(eeAId), Number(eeBId)]) {
      const conflicto = await this.prisma.reunion.findFirst({
        where: {
          estaActivo: 1,
          estadoReunion: { not: 'CANCELADA' },
          fechaHoraInicioReunion: { lt: finDate },
          fechaHoraFinReunion: { gt: iniDate },
          solicitudreunion: { OR: [{ empresaEvento_id: eeCheck }, { empresaEventorReceptora_id: eeCheck }] },
        },
      });
      if (conflicto)
        throw new BadRequestException('Una de las empresas ya tiene una reunión en ese horario. Elige otro horario.');
    }

    // Mesa: la elegida por el técnico o una automática balanceada
    let mesaAsignada: number | null = tipoNormalizado === 'PRESENCIAL' && mesaId ? Number(mesaId) : null;
    if (tipoNormalizado === 'PRESENCIAL' && !mesaAsignada) {
      mesaAsignada = await this.elegirMesaBalanceada(eventoId!, iniDate, finDate);
      if (!mesaAsignada) throw new BadRequestException('No hay mesas disponibles para ese horario');
    } else if (mesaAsignada) {
      // El id de mesa lo manda el cliente: verificar que sigue siendo una mesa
      // real y activa de este evento antes de asignarla (una mesa desactivada
      // por reconfigurar el total de mesas no debe volver a recibir reuniones).
      const mesaValida = await this.prisma.mesa.findFirst({
        where: { id: mesaAsignada, evento_id: eventoId!, estaActivo: 1, estaHabilitada: 1 },
      });
      if (!mesaValida) throw new BadRequestException('La mesa seleccionada no existe, no está activa o no está habilitada.');
      const ocupada = await this.prisma.reunion.findFirst({
        where: {
          mesa_id: mesaAsignada,
          estaActivo: 1,
          estadoReunion: { not: 'CANCELADA' },
          fechaHoraInicioReunion: { lt: finDate },
          fechaHoraFinReunion: { gt: iniDate },
        },
      });
      if (ocupada) throw new BadRequestException('La mesa seleccionada ya está ocupada en ese horario');
    }

    // La solicitud queda firmada por el encargado de la primera empresa
    const responsableA = await this.prisma.empresa_usuario.findFirst({
      where: { empresaevento_id: Number(eeAId), esResponsable: 1, estaActivo: 1 },
    });
    if (!responsableA) throw new BadRequestException('La primera empresa no tiene un encargado registrado');

    let resultado: any;
    try {
      resultado = await this.prisma.$transaction(async (tx) => {
      if (mesaAsignada) {
        await tx.$queryRaw`SELECT 1::int AS locked FROM (SELECT pg_advisory_xact_lock(78421, ${mesaAsignada})) AS lock_row`;
        const reservaPendiente = await tx.solicitudreunion.findFirst({
          where: {
            mesa_id: mesaAsignada, estaActivo: 1, estadoSolicitud: 'PENDIENTE', tipoReunion: 'PRESENCIAL',
            fechaHoraInicioPropuesta: { lt: finDate }, fechaHoraFinPropuesta: { gt: iniDate },
          },
        });
        if (reservaPendiente)
          throw new BadRequestException('La mesa seleccionada ya está reservada por una solicitud pendiente.');
      }
      const sol = await tx.solicitudreunion.create({ data: {
        empresaEvento_id: Number(eeAId),
        empresaEventorReceptora_id: Number(eeBId),
        empresa_usuarioResponsableSolicitud: responsableA.id,
        tipoReunion: tipoNormalizado,
        enlaceReunionVirtual: enlaceNormalizado,
        fechaHoraInicioPropuesta: iniDate,
        fechaHoraFinPropuesta: finDate,
        mensajeParaEmpresaReceptora: mensaje?.trim() || 'Reunión agendada por el equipo técnico del evento',
        estadoSolicitud: 'ACEPTADA',
        mesa_id: mesaAsignada,
        estaActivo: 1,
      }});
      const reunion = await tx.reunion.create({ data: {
        solicitudReunion_id: sol.id,
        mesa_id: mesaAsignada,
        evento_id: eventoId!,
        tipoReunion: tipoNormalizado,
        fechaHoraInicioReunion: iniDate,
        fechaHoraFinReunion: finDate,
        estadoReunion: 'PROGRAMADA',
        seEnvioNotificacionDeRetraso: 0,
        cantidadAsistentesRegistrados: 0,
        estaActivo: 1,
      }});
      return { sol, reunion };
      }, { isolationLevel: 'Serializable' });
    } catch (error) {
      this.errorAgendaAmigable(error);
    }
    const { reunion } = resultado;

    if (tipoNormalizado === 'VIRTUAL' && !enlaceNormalizado) {
      await this.notificarStaff(
        eventoId!,
        'staff:reunion-sin-enlace',
        'Reunión virtual sin enlace',
        'El equipo técnico agendó una reunión virtual sin enlace. Debe completarse antes del inicio.',
        reunion.id,
        false,
        5,
      );
    }

    const cuando = this.fmtSlotAsistente(iniDate.toISOString());
    for (const ee of [Number(eeAId), Number(eeBId)]) {
      await this.notificar(
        ee,
        'reunion:agendada',
        'Reunión agendada por el evento',
        `El equipo técnico agendó una reunión para el ${cuando}. Revisa los detalles en Reuniones.`,
        reunion.id,
        'reunion',
      );
    }
    return { ok: true, reunionId: reunion.id, inicio: iniDate.toISOString(), fin: finDate.toISOString() };
  }

  @Put('auth/cambiar-password')
  async cambiarPassword(@Body() body: { usuarioId: number; passwordActual: string; passwordNueva: string }) {
    try {
      validarPasswordSegura(body.passwordNueva);
      const user = await this.prisma.usuario.findUnique({ where: { id: body.usuarioId } });
      if (!user) throw new BadRequestException('Usuario no encontrado');
      const valid = await bcrypt.compare(body.passwordActual, user.contrasenia);
      if (!valid) throw new BadRequestException('Contraseña actual incorrecta');
      const hashed = await bcrypt.hash(body.passwordNueva, 10);
      return await this.prisma.usuario.update({
        where: { id: body.usuarioId },
        data: { contrasenia: hashed, creadoModificadoFecha: new Date() },
        select: { id: true },
      });
    } catch (error) {
      throw new BadRequestException(error instanceof Error ? error.message : 'Error al cambiar contraseña');
    }
  }

  // ── Reset de contraseña por email ──────────────────────────────────────────

  @Post('auth/solicitar-reset')
  async solicitarReset(@Body() body: { correo: string }) {
    try {
      // Obtener el usuario más reciente con ese correo (evita afectar duplicados históricos)
      const u = await this.prisma.usuario.findFirst({
        where: { correo: body.correo, estaActivo: 1 },
        select: { id: true, nombres: true, correo: true },
        orderBy: { id: 'desc' },
      });
      if (!u) throw new BadRequestException('No existe una cuenta registrada con ese correo electrónico.');

      const codigo = generarCodigo();
      const hashed = await bcrypt.hash(codigo, 10);
      const expiry = new Date(Date.now() + 15 * 60 * 1000); // 15 min

      await this.prisma.usuario.update({
        where: { id: u.id },
        data: { resetToken: hashed, resetTokenExpiry: expiry },
      });

      const transporter = createMailTransporter();
      await transporter.sendMail({
        from: process.env.MAIL_FROM,
        to: u.correo,
        subject: 'Código para restablecer tu contraseña — Rueda de Negocios',
        attachments: EMAIL_LOGO_ATTACHMENTS,
        html: `${EMAIL_LOGO_HTML}
          <div style="font-family:sans-serif;max-width:480px;margin:0 auto;padding:32px;background:#f9fafb;border-radius:12px">
            <h2 style="color:#449D3A;margin-bottom:8px">Restablece tu contraseña</h2>
            <p style="color:#374151;margin-bottom:24px">Hola <strong>${u.nombres}</strong>, recibimos una solicitud para cambiar tu contraseña.</p>
            <div style="background:#fff;border:2px solid #449D3A;border-radius:12px;padding:24px;text-align:center;margin-bottom:24px">
              <p style="color:#6b7280;font-size:13px;margin:0 0 8px">Tu código de verificación es:</p>
              <span style="font-size:36px;font-weight:700;color:#449D3A;letter-spacing:8px">${codigo}</span>
              <p style="color:#9ca3af;font-size:12px;margin:12px 0 0">Válido por <strong>15 minutos</strong></p>
            </div>
            <p style="color:#9ca3af;font-size:12px">Si no solicitaste esto, ignora este correo.</p>
          </div>
        `,
      });

      return { ok: true };
    } catch (error) {
      throw new BadRequestException(error instanceof Error ? error.message : 'Error al enviar correo');
    }
  }

  // ─── EMPRESA PARTICIPANTE ────────────────────────────────────────────────────

  // Helper privado: obtiene el contexto de empresa del usuario para el evento principal
  private async getEmpresaCtx(usuarioId: number) {
    const eventoId = await this.getPrincipalEventoId();
    const eu = await this.prisma.empresa_usuario.findFirst({
      where: {
        usuario_id: usuarioId,
        estaActivo: 1,
        ...(eventoId ? { empresaevento: { evento_id: eventoId, estaActivo: 1 } } : {}),
      },
      include: {
        empresa: true,
        empresaevento: { include: { evento: true } },
        usuario: { select: { id: true, nombres: true, apellidoPaterno: true, apellidoMaterno: true, correo: true, telefono: true, rolEvento: true, urlFotoPerfil: true } },
      },
    });
    if (!eu) throw new BadRequestException('No se encontró empresa para este usuario');
    if (eu.empresaevento?.estadoHabilitacionAcceso !== 'HABILITADO' || eu.empresaevento?.estadoVerificacionPago !== 'COMPLETADO')
      throw new ForbiddenException('Tu inscripción para el evento actual todavía no está aprobada.');
    (eu as any).usuario = this.datosUsuarioDeInscripcion(eu);
    return eu;
  }

  // Normaliza una ventana configurada y conserva compatibilidad con los eventos
  // históricos que se guardaron únicamente como fechas (00:00 a 00:00).
  private normalizarVentanaFechas(inicio: any, fin: any): { start: Date; end: Date } {
    const originalStart = new Date(inicio);
    const originalEnd = new Date(fin);
    // Compatibilidad con eventos guardados solo como fechas (00:00 a 00:00):
    // las fechas inicial y final son inclusivas, tal como se muestran en la
    // portada. Cada día usa la jornada predeterminada 08:00–18:00 BO.
    const esDiaCompletoHeredado = originalStart.getUTCHours() === 0 && originalStart.getUTCMinutes() === 0 &&
      originalEnd.getUTCHours() === 0 && originalEnd.getUTCMinutes() === 0 &&
      originalEnd.getTime() > originalStart.getTime() &&
      (originalEnd.getTime() - originalStart.getTime()) % (24 * 60 * 60000) === 0;
    if (!esDiaCompletoHeredado) return { start: originalStart, end: originalEnd };
    const start = new Date(Date.UTC(originalStart.getUTCFullYear(), originalStart.getUTCMonth(), originalStart.getUTCDate(), 12, 0, 0));
    const end = new Date(Date.UTC(originalEnd.getUTCFullYear(), originalEnd.getUTCMonth(), originalEnd.getUTCDate(), 22, 0, 0));
    return { start, end };
  }

  // Las jornadas de reuniones se configuran sobre el período de inscripciones.
  // Si un evento histórico no tiene ambos límites, se mantienen sus fechas del
  // evento como respaldo para no alterar agendas ya existentes.
  private ventanaReunionesEvento(evento: any): { start: Date; end: Date } {
    const ventanaEvento = this.normalizarVentanaFechas(evento.fechaInicioEvento, evento.fechaFinEvento);
    // Una logística ya guardada conserva sus propios días, pero solo los que
    // siguen dentro del rango actual del evento: si el admin acorta o mueve
    // las fechas, los días viejos fuera de rango dejan de ofrecerse aunque no
    // se haya vuelto a guardar la logística.
    try {
      const diasGuardados = JSON.parse(evento.horariosReunionJson || '[]');
      const fechasGuardadas = Array.isArray(diasGuardados)
        ? diasGuardados
            .filter((dia: any) => dia?.habilitado !== false && Array.isArray(dia?.rangos) && dia.rangos.length > 0)
            .map((dia: any) => String(dia?.fecha || ''))
            .filter((fecha: string) => /^\d{4}-\d{2}-\d{2}$/.test(fecha))
            .filter((fecha: string) => {
              const mediodia = this.fechaHoraBolivia(fecha, 12, 0);
              return mediodia >= ventanaEvento.start && mediodia < ventanaEvento.end;
            })
            .sort()
        : [];
      if (fechasGuardadas.length > 0) {
        return {
          start: this.fechaHoraBolivia(fechasGuardadas[0], 0, 0),
          end: this.fechaHoraBolivia(fechasGuardadas[fechasGuardadas.length - 1], 24, 0),
        };
      }
    } catch { /* configuración antigua o corrupta: aplicar las fechas del evento */ }
    return ventanaEvento;
  }

  private ventanaGeneralEvento(evento: any): { start: Date; end: Date } {
    return this.normalizarVentanaFechas(evento.fechaInicioEvento, evento.fechaFinEvento);
  }

  private fechaHoraBolivia(fecha: string, hora: number, minuto: number): Date {
    const [year, month, day] = fecha.split('-').map(Number);
    return new Date(Date.UTC(year, month - 1, day, hora + 4, minuto, 0, 0));
  }

  private fechasEvento(evento: any): string[] {
    return this.fechasDeVentana(this.ventanaGeneralEvento(evento));
  }

  private fechasReunionesEvento(evento: any): string[] {
    return this.fechasDeVentana(this.ventanaReunionesEvento(evento));
  }

  private fechasDeVentana({ start, end }: { start: Date; end: Date }): string[] {
    const primera = claveFechaBolivia(start);
    const ultima = claveFechaBolivia(new Date(end.getTime() - 1));
    const [year, month, day] = primera.split('-').map(Number);
    const cursor = new Date(Date.UTC(year, month - 1, day));
    const fechas: string[] = [];
    while (claveFechaUtc(cursor) <= ultima) {
      fechas.push(claveFechaUtc(cursor));
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
    return fechas;
  }

  // En eventos de varios días, cada fecha usa la misma hora diaria de inicio
  // y fin configurada por el administrador. No se ofrecen horarios nocturnos
  // solo porque el evento termina en una fecha posterior.
  private ventanasDiariasReunionesEvento(evento: any): { start: Date; end: Date }[] {
    const ventana = this.ventanaReunionesEvento(evento);
    if (evento.horariosReunionJson) {
      try {
        const dias = JSON.parse(evento.horariosReunionJson);
        if (Array.isArray(dias) && dias.length > 0) {
          const configuradas = dias.flatMap((dia: any) => {
            if (dia?.habilitado === false || !Array.isArray(dia?.rangos)) return [];
            return dia.rangos.map((rango: any) => {
              const [hi, mi] = String(rango.desde).split(':').map(Number);
              const [hf, mf] = String(rango.hasta).split(':').map(Number);
              return {
                start: this.fechaHoraBolivia(String(dia.fecha), hi, mi),
                end: this.fechaHoraBolivia(String(dia.fecha), hf, mf),
              };
            });
          }).filter((rango: any) => rango.end > rango.start && rango.start >= ventana.start && rango.end <= ventana.end);
          if (configuradas.length > 0) return configuradas;
        }
      } catch { /* configuración antigua o corrupta: usar la jornada heredada */ }
    }
    const inicioHora = horaMinutoBolivia(ventana.start);
    const finHora = horaMinutoBolivia(ventana.end);
    const finEsMedianoche = finHora.hora === 0 && finHora.minuto === 0;
    return this.fechasReunionesEvento(evento)
      .map((fecha) => {
        const start = this.fechaHoraBolivia(fecha, inicioHora.hora, inicioHora.minuto);
        const end = this.fechaHoraBolivia(fecha, finEsMedianoche ? 24 : finHora.hora, finHora.minuto);
        return {
          start: start < ventana.start ? ventana.start : start,
          end: end > ventana.end ? ventana.end : end,
        };
      })
      .filter((rango) => rango.end > rango.start);
  }

  private redondearInicio(inicio: Date, intervaloMs: number): Date {
    const fecha = claveFechaBolivia(inicio);
    const medianoche = this.fechaHoraBolivia(fecha, 0, 0);
    const offsetMs = inicio.getTime() - medianoche.getTime();
    return new Date(medianoche.getTime() + Math.ceil(offsetMs / intervaloMs) * intervaloMs);
  }

  private horarioDentroDe(horarios: { inicio: Date; fin: Date }[], inicio: Date, fin: Date): boolean {
    return horarios.some((slot) => slot.inicio.getTime() === inicio.getTime() && slot.fin.getTime() === fin.getTime());
  }

  private generarFranjas(evento: any): { inicio: Date; fin: Date }[] {
    const slots: { inicio: Date; fin: Date }[] = [];
    const durMs = evento.duracionReunion * 60000;
    const bufMs = evento.tiempoEntreReuniones * 60000;
    const intervalMs = durMs + bufMs;
    for (const { start, end } of this.ventanasDiariasReunionesEvento(evento)) {
      // Cada jornada comienza exactamente a la hora configurada. Redondear
      // desde medianoche desplazaba 08:00 a 08:10 cuando el bloque era 35 min.
      let current = new Date(start);
      while (current.getTime() + durMs <= end.getTime()) {
        slots.push({ inicio: new Date(current), fin: new Date(current.getTime() + durMs) });
        current = new Date(current.getTime() + intervalMs);
      }
    }
    return slots;
  }

  // Candidatos de inicio de reunión cada 5 minutos dentro de la ventana del evento.
  // A diferencia de generarFranjas (grilla fija duración+descanso, usada por la
  // pantalla "Mis horarios"), esto ofrece TODA la disponibilidad al solicitar una
  // reunión: cualquier inicio en minuto múltiplo de 5 cuya reunión completa quepa
  // en el evento. Los choques con reuniones/bloqueos se filtran por solapamiento.
  private generarCandidatosInicio(evento: any): { inicio: Date; fin: Date }[] {
    const PASO_MS = 5 * 60000;
    const durMs = evento.duracionReunion * 60000;
    const slots: { inicio: Date; fin: Date }[] = [];
    for (const { start, end } of this.ventanasDiariasReunionesEvento(evento)) {
      let current = this.redondearInicio(start, PASO_MS);
      while (current.getTime() + durMs <= end.getTime()) {
        slots.push({ inicio: new Date(current), fin: new Date(current.getTime() + durMs) });
        current = new Date(current.getTime() + PASO_MS);
      }
    }
    return slots;
  }

  // Jornada operativa especial para el equipo técnico: puede crear reuniones
  // a cualquier hora del día de Bolivia (00:00–24:00, cada 5 minutos), aunque
  // las empresas hayan declarado otros rangos. La única disponibilidad real
  // que se respeta es la de la mesa (ver /tecnico/mesas/:id/ocupacion). La
  // última hora de inicio debe permitir que la reunión termine antes o
  // exactamente a medianoche.
  private generarCandidatosInicioTecnico(evento: any): { inicio: Date; fin: Date }[] {
    const PASO_MS = 5 * 60000;
    const durMs = evento.duracionReunion * 60000;
    const slots: { inicio: Date; fin: Date }[] = [];
    for (const fecha of this.fechasReunionesEvento(evento)) {
      const start = this.fechaHoraBolivia(fecha, 0, 0);
      const end = this.fechaHoraBolivia(fecha, 24, 0);
      for (let current = start; current.getTime() + durMs <= end.getTime(); current = new Date(current.getTime() + PASO_MS)) {
        slots.push({ inicio: new Date(current), fin: new Date(current.getTime() + durMs) });
      }
    }
    return slots;
  }

  // Helper: verifica que eeId es un empresaevento habilitado del evento principal
  private async verificarEE(eeId: number, eventoEsperadoId?: number) {
    const eventoId = eventoEsperadoId ?? await this.getPrincipalEventoId();
    const ee = await this.prisma.empresaevento.findFirst({
      where: {
        id: eeId,
        ...(eventoId ? { evento_id: eventoId } : {}),
        estadoVerificacionPago: 'COMPLETADO', estadoHabilitacionAcceso: 'HABILITADO', estaActivo: 1,
      },
    });
    if (!ee) throw new BadRequestException('Empresa no habilitada o no pertenece al evento activo');
    return ee;
  }

  @Get('empresa/mi-empresa')
  async getEmpresaInfo(@Query('usuarioId') usuarioId: string) {
    if (!usuarioId) throw new BadRequestException('usuarioId requerido');
    const eu = await this.getEmpresaCtx(Number(usuarioId));
    const evento = eu.empresaevento?.evento ?? null;
    const ventana = evento ? this.ventanaReunionesEvento(evento) : null;
    return {
      empresaUsuarioId: eu.id,
      empresaeventoId: eu.empresaevento_id,
      puedeVerPaquete: eu.usuario.rolEvento !== 'FORO' && eu.empresa.rubro.toLowerCase() !== 'auspiciador',
      usuario: eu.usuario,
      empresa: {
        id: eu.empresa.id, nombre: eu.empresa.nombre, rubro: eu.empresa.rubro,
        correoCorporativo: eu.empresa.correoCorporativo, telefonoWhatsapp: eu.empresa.telefonoWhatsapp,
        sitioWeb: eu.empresa.sitioWeb, descripcion: eu.empresa.descripcion, urlFotoPerfil: eu.empresa.urlFotoPerfil,
        codigo: eu.empresa.codigo, oferta: eu.empresa.oferta, demanda: eu.empresa.demanda,
        interesesBusqueda: eu.empresa.interesesBusqueda,
      },
      esResponsable: eu.esResponsable === 1,
      urlCredencialQR: (eu as any).urlCredencialQR ?? null,
      evento: evento ? {
        ...evento,
        fechaInicioReuniones: ventana?.start ?? evento.fechaInicioEvento,
        fechaFinReuniones: ventana?.end ?? evento.fechaFinEvento,
      } : null,
      estadoPago: eu.empresaevento?.estadoVerificacionPago ?? 'PENDIENTE',
      estadoAcceso: eu.empresaevento?.estadoHabilitacionAcceso ?? 'PENDIENTE',
      tipoParticipacion: eu.empresaevento?.tipoParticipacion ?? null,
      horariosConfigurados: !!eu.empresaevento?.horariosDisponibilidadJson,
      numeroParticipantes: eu.empresaevento?.numeroParticipantes ?? null,
    };
  }

  @Get('empresa/evento')
  async getEmpresaEvento() {
    const eventoId = await this.getPrincipalEventoId();
    if (!eventoId) throw new BadRequestException('No hay evento activo');
    const evento = await this.prisma.evento.findUnique({ where: { id: eventoId } });
    if (!evento) throw new BadRequestException('No hay evento activo');
    const ventana = this.ventanaReunionesEvento(evento);
    return { ...evento, fechaInicioReuniones: ventana.start, fechaFinReuniones: ventana.end };
  }

  @Get('empresa/actividades')
  async getEmpresaActividades() {
    const eventoId = await this.getPrincipalEventoId();
    if (!eventoId) return [];
    const acts = await this.prisma.actividadprograma.findMany({
      where: { evento_id: eventoId, estaActivo: 1, estadoActividad: { not: 'Inactivo' } },
      orderBy: [{ fechaActividad: 'asc' }, { horaInicioActividad: 'asc' }],
    });
    return acts.map((a) => ({
      id: a.id,
      nombreActividad: a.nombreActividad,
      descripcionActividad: a.descripcionActividad,
      tipoActividad: a.tipoActividad,
      estadoActividad: a.estadoActividad,
      fechaActividad: a.fechaActividad,
      horaInicioActividad: a.horaInicioActividad,
      horaFinActividad: a.horaFinActividad,
      lugarActividad: (a as any).nombreSalaEspacio ?? null,
      nombreResponsableActividad: (a as any).nombreCompletoPilaExpositor ?? null,
      organizacion: (a as any).organizacionDelExpositor ?? null,
    }));
  }

  @Get('empresa/comunicados')
  async getEmpresaComunicados() {
    const eventoId = await this.getPrincipalEventoId();
    if (!eventoId) return [];
    const noticias = await this.prisma.noticia.findMany({
      where: { evento_id: eventoId, estaActivo: 1, estadoPublicacion: 'PUBLICADO' },
      orderBy: { fechaHoraPublicacion: 'desc' },
      include: { usuario: { select: { id: true, nombres: true, apellidoPaterno: true } } },
    });
    return noticias.map((n) => ({
      id: n.id,
      titulo: n.tituloNoticia,
      contenido: n.contenidoNoticia,
      urlImagen: (n as any).urlImagenNoticia ?? null,
      tipoNoticia: n.tipoNoticia,
      fechaHoraPublicacion: n.fechaHoraPublicacion,
      usuario: n.usuario,
    }));
  }

  // Rubros complementarios para la recomendación de reuniones (reglas simples de afinidad).
  // Afinidad ALTA = mismo rubro; MEDIA = rubro complementario según este mapa (se evalúa en ambas direcciones).
  private static readonly RUBROS_COMPLEMENTARIOS: Record<string, string[]> = {
    'Agricultura y Producción de Granos':        ['Agroindustria', 'Logística, Transporte y Comercio Exterior', 'Energía y Tecnología', 'Servicios Financieros e Inversión', 'Industria y Manufactura'],
    'Ganadería y Producción Pecuaria':           ['Agroindustria', 'Logística, Transporte y Comercio Exterior', 'Servicios Financieros e Inversión', 'Energía y Tecnología', 'Industria y Manufactura'],
    'Agroindustria':                             ['Agricultura y Producción de Granos', 'Ganadería y Producción Pecuaria', 'Piscicultura', 'Industria y Manufactura', 'Logística, Transporte y Comercio Exterior', 'Servicios Financieros e Inversión'],
    'Bioeconomía Amazónica':                     ['Forestal y Maderero', 'Turismo', 'Agroindustria', 'Energía y Tecnología', 'Servicios Empresariales'],
    'Forestal y Maderero':                       ['Bioeconomía Amazónica', 'Industria y Manufactura', 'Logística, Transporte y Comercio Exterior', 'Servicios Financieros e Inversión'],
    'Piscicultura':                              ['Agroindustria', 'Logística, Transporte y Comercio Exterior', 'Bioeconomía Amazónica', 'Servicios Financieros e Inversión'],
    'Turismo':                                   ['Bioeconomía Amazónica', 'Servicios Empresariales', 'Logística, Transporte y Comercio Exterior', 'Energía y Tecnología'],
    'Industria y Manufactura':                   ['Agroindustria', 'Forestal y Maderero', 'Logística, Transporte y Comercio Exterior', 'Energía y Tecnología', 'Servicios Financieros e Inversión'],
    'Logística, Transporte y Comercio Exterior': ['Agricultura y Producción de Granos', 'Ganadería y Producción Pecuaria', 'Agroindustria', 'Forestal y Maderero', 'Piscicultura', 'Industria y Manufactura'],
    'Energía y Tecnología':                      ['Industria y Manufactura', 'Agricultura y Producción de Granos', 'Bioeconomía Amazónica', 'Servicios Empresariales', 'Turismo'],
    'Servicios Empresariales':                   ['Servicios Financieros e Inversión', 'Turismo', 'Energía y Tecnología', 'Industria y Manufactura'],
    'Servicios Financieros e Inversión':         ['Servicios Empresariales', 'Agricultura y Producción de Granos', 'Ganadería y Producción Pecuaria', 'Agroindustria', 'Industria y Manufactura', 'Logística, Transporte y Comercio Exterior'],
  };

  private calcularAfinidad(miRubro: string | null, otroRubro: string | null): 'alta' | 'media' | null {
    if (!miRubro || !otroRubro) return null;
    if (miRubro === otroRubro) return 'alta';
    const directa = AppController.RUBROS_COMPLEMENTARIOS[miRubro]?.includes(otroRubro);
    const inversa = AppController.RUBROS_COMPLEMENTARIOS[otroRubro]?.includes(miRubro);
    return directa || inversa ? 'media' : null;
  }

  // Directorio único de empresas participantes: ver perfil (oferta, demanda,
  // contacto, código) y, si el usuario es encargado, solicitar reunión.
  // Admite filtros de oferta/demanda/lugar. Ordenado por afinidad (alta > media
  // > sin afinidad) y luego nombre, para que los encargados vean primero a las
  // empresas más relevantes al decidir con quién reunirse.
  @Get('empresa/directorio')
  async getDirectorioParticipantes(
    @Query('eeId') eeId: string,
    @Query('oferta') oferta?: string,
    @Query('demanda') demanda?: string,
    @Query('lugar') lugar?: string,
  ) {
    if (!eeId) throw new BadRequestException('eeId requerido');
    const eventoId = await this.getPrincipalEventoId();
    if (!eventoId) return [];

    const [miEe, ees] = await Promise.all([
      this.prisma.empresaevento.findUnique({ where: { id: Number(eeId) }, include: { empresa: true } }),
      this.prisma.empresaevento.findMany({
        where: {
          evento_id: eventoId,
          estaActivo: 1,
          estadoVerificacionPago: 'COMPLETADO',
          estadoHabilitacionAcceso: 'HABILITADO',
          id: { not: Number(eeId) },
          // El Foro es inscripción individual sin mesas ni matchmaking: nunca
          // debe aparecer como candidata para solicitar una reunión. No basta
          // con mirar el paquete (hay inscripciones Foro sin paquete_id); lo
          // confiable es el rolEvento de quien se inscribió.
          empresa_usuario: { none: { usuario: { rolEvento: 'FORO' } } },
          empresa: {
            ...(oferta ? { oferta: { contains: oferta, mode: 'insensitive' } } : {}),
            ...(demanda ? { demanda: { contains: demanda, mode: 'insensitive' } } : {}),
            ...(lugar
              ? { ciudad: { OR: [{ nombre: { contains: lugar, mode: 'insensitive' } }, { pais: { nombre: { contains: lugar, mode: 'insensitive' } } }] } }
              : {}),
          },
        },
        include: {
          empresa: { include: { ciudad: { include: { pais: true } } } },
          paquete: { select: { nombre: true, nivelMesa: true, apareceEnCatalogo: true, destacadoEnListados: true } },
        },
      }),
    ]);

    const miRubro = miEe?.empresa?.rubro ?? null;
    const mapped = ees
      // El paquete decide si la empresa figura en el catálogo de participantes.
      // Las inscripciones sin paquete (previas a los paquetes) siempre figuran.
      .filter((ee) => (ee.paquete?.apareceEnCatalogo ?? 1) === 1)
      .map((ee) => ({
      destacado: (ee.paquete?.destacadoEnListados ?? 0) === 1,
      paquete: ee.paquete?.nombre ?? null,
      nivelMesa: ee.paquete?.nivelMesa ?? 'NORMAL',
      empresaeventoId: ee.id,
      empresaId: ee.empresa_id,
      codigo: ee.empresa.codigo,
      nombre: ee.empresa.nombre,
      rubro: ee.empresa.rubro,
      descripcion: ee.empresa.descripcion,
      oferta: ee.empresa.oferta,
      demanda: ee.empresa.demanda,
      urlFotoPerfil: ee.empresa.urlFotoPerfil,
      sitioWeb: ee.empresa.sitioWeb,
      urlPdf: ee.empresa.urlPdf,
      correoCorporativo: ee.empresa.correoCorporativo,
      telefonoWhatsapp: ee.empresa.telefonoWhatsapp,
      ciudad: ee.empresa.ciudad?.nombre ?? null,
      pais: ee.empresa.ciudad?.pais?.nombre ?? null,
      tipoParticipacion: ee.tipoParticipacion,
      afinidad: this.calcularAfinidad(miRubro, ee.empresa.rubro),
    }));
    const peso = { alta: 2, media: 1 } as Record<string, number>;
    return mapped.sort((a, b) => {
      // La afinidad/recomendación es la prioridad principal. El posicionamiento
      // del paquete solo desempata empresas con el mismo nivel de afinidad.
      const pa = a.afinidad ? peso[a.afinidad] : 0;
      const pb = b.afinidad ? peso[b.afinidad] : 0;
      if (pa !== pb) return pb - pa;
      if (a.destacado !== b.destacado) return a.destacado ? -1 : 1;
      return (a.nombre ?? '').localeCompare(b.nombre ?? '', 'es');
    });
  }

  // Perfil completo de UNA empresa participante, para la vista dedicada de perfil
  // (separada de la solicitud de reunión). Incluye afinidad respecto al que mira.
  @Get(['empresa/perfil-empresa/:eeId', 'staff/empresas/:eeId/perfil'])
  async getPerfilEmpresaDetalle(@Param('eeId') eeId: string, @Query('miEeId') miEeId?: string) {
    const id = Number(eeId);
    if (!id) throw new BadRequestException('eeId requerido');
    const eventoId = await this.getPrincipalEventoId();
    if (!eventoId) throw new BadRequestException('No hay evento activo');
    const ee: any = await this.prisma.empresaevento.findFirst({
      where: { id, evento_id: eventoId, estaActivo: 1 },
      include: {
        empresa: { include: { ciudad: { include: { pais: true } } } },
        empresa_usuario: {
          where: { estaActivo: 1 },
          include: { usuario: { select: { nombres: true, apellidoPaterno: true } } },
        },
      },
    });
    if (!ee) throw new BadRequestException('Empresa no encontrada');

    let miRubro: string | null = null;
    if (miEeId) {
      const miEe = await this.prisma.empresaevento.findUnique({
        where: { id: Number(miEeId) }, include: { empresa: { select: { rubro: true } } },
      });
      miRubro = miEe?.empresa?.rubro ?? null;
    }
    const encargado = ee.empresa_usuario?.find((eu: any) => eu.esResponsable === 1)?.usuario ?? null;

    return {
      empresaeventoId: ee.id,
      codigo: ee.empresa.codigo,
      nombre: ee.empresa.nombre,
      rubro: ee.empresa.rubro,
      descripcion: ee.empresa.descripcion,
      oferta: ee.empresa.oferta,
      demanda: ee.empresa.demanda,
      interesesBusqueda: ee.empresa.interesesBusqueda,
      urlFotoPerfil: ee.empresa.urlFotoPerfil,
      sitioWeb: ee.empresa.sitioWeb,
      urlPdf: ee.empresa.urlPdf,
      correoCorporativo: ee.empresa.correoCorporativo,
      telefonoWhatsapp: ee.empresa.telefonoWhatsapp,
      ciudad: ee.empresa.ciudad?.nombre ?? null,
      pais: ee.empresa.ciudad?.pais?.nombre ?? null,
      tipoParticipacion: ee.tipoParticipacion,
      numeroParticipantes: ee.numeroParticipantes,
      encargado: encargado ? `${encargado.nombres} ${encargado.apellidoPaterno}` : null,
      afinidad: this.calcularAfinidad(miRubro, ee.empresa.rubro),
    };
  }

  // Coincidencia simple por palabras clave (>=4 letras, sin tildes) entre dos textos.
  private hayCoincidenciaTexto(a: string | null | undefined, b: string | null | undefined): boolean {
    if (!a || !b) return false;
    const setA = new Set(this.palabrasOportunidad(a));
    const palabrasB = this.palabrasOportunidad(b);
    return palabrasB.some((w) => setA.has(w));
  }

  private palabrasOportunidad(texto: string | null | undefined): string[] {
    if (!texto) return [];
    return [...new Set(
      texto.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .split(/[^a-z0-9]+/).filter((palabra) => palabra.length >= 4),
    )];
  }

  private evaluarParejaOportunidad(a: any, b: any): { motivos: string[]; puntaje: number } {
    const motivos: string[] = [];
    let puntaje = 0;
    if (this.hayCoincidenciaTexto(a.oferta, b.demanda)) {
      motivos.push(`${a.nombre} ofrece lo que busca ${b.nombre}`);
      puntaje += 4;
    }
    if (this.hayCoincidenciaTexto(b.oferta, a.demanda)) {
      motivos.push(`${b.nombre} ofrece lo que busca ${a.nombre}`);
      puntaje += 4;
    }
    if (this.hayCoincidenciaTexto(a.interesesBusqueda, b.rubro)
      || this.hayCoincidenciaTexto(b.interesesBusqueda, a.rubro)) {
      motivos.push('Coincidencia de rubro e intereses');
      puntaje += 2;
    }
    if (!motivos.length && this.calcularAfinidad(a.rubro, b.rubro) === 'alta') {
      motivos.push('Empresas del mismo rubro');
      puntaje = 1;
    }
    return { motivos, puntaje };
  }

  // Oportunidades: empresas cuyo interés declarado coincide con mi rubro, o cuya
  // oferta/demanda tiene palabras en común con mi demanda/oferta. Reglas simples
  // (sin IA), pensado como apoyo para decidir con quién conviene reunirse.
  @Get('empresa/oportunidades')
  async getOportunidades(@Query('eeId') eeId: string) {
    if (!eeId) throw new BadRequestException('eeId requerido');
    const eventoId = await this.getPrincipalEventoId();
    if (!eventoId) return [];

    const miEe = await this.prisma.empresaevento.findUnique({ where: { id: Number(eeId) }, include: { empresa: true } });
    if (!miEe) return [];
    const mi = miEe.empresa;

    const ees = await this.prisma.empresaevento.findMany({
      where: {
        evento_id: eventoId, estaActivo: 1,
        estadoVerificacionPago: 'COMPLETADO', estadoHabilitacionAcceso: 'HABILITADO',
        id: { not: Number(eeId) },
        // Foro y auspiciador no son empresas buscando negocio: su "rubro" es
        // en realidad una marca de tipo de cuenta, así que coincidir por ese
        // texto generaba sugerencias sin sentido (p. ej. dos auspiciadores
        // "con el mismo rubro").
        empresa: { rubro: { notIn: ['Auspiciador', 'Foro'] } },
        empresa_usuario: { none: { usuario: { rolEvento: 'FORO' } } },
      },
      include: { empresa: { include: { ciudad: { include: { pais: true } } } } },
    });

    const resultados = ees
      .map((ee) => {
        const otra = ee.empresa;
        const motivos: string[] = [];
        if (otra.interesesBusqueda && this.hayCoincidenciaTexto(otra.interesesBusqueda, mi.rubro)) {
          motivos.push(`Busca empresas del rubro "${mi.rubro}"`);
        }
        if (mi.interesesBusqueda && this.hayCoincidenciaTexto(mi.interesesBusqueda, otra.rubro)) {
          motivos.push(`Coincide con tu interés declarado`);
        }
        if (this.hayCoincidenciaTexto(otra.oferta, mi.demanda)) motivos.push('Su oferta coincide con lo que buscas');
        if (this.hayCoincidenciaTexto(otra.demanda, mi.oferta)) motivos.push('Busca lo que tu empresa ofrece');
        if (motivos.length === 0 && this.calcularAfinidad(mi.rubro, otra.rubro) === 'alta') {
          motivos.push('Mismo rubro que tu empresa');
        }
        return { ee, motivos };
      })
      .filter((r) => r.motivos.length > 0)
      .map(({ ee, motivos }) => ({
        empresaeventoId: ee.id,
        empresaId: ee.empresa_id,
        codigo: ee.empresa.codigo,
        nombre: ee.empresa.nombre,
        rubro: ee.empresa.rubro,
        oferta: ee.empresa.oferta,
        demanda: ee.empresa.demanda,
        urlFotoPerfil: ee.empresa.urlFotoPerfil,
        ciudad: ee.empresa.ciudad?.nombre ?? null,
        pais: ee.empresa.ciudad?.pais?.nombre ?? null,
        motivos,
      }))
      .sort((a, b) => b.motivos.length - a.motivos.length || a.nombre.localeCompare(b.nombre, 'es'))
      // Una empresa necesita una lista accionable, no las otras N-1 fichas del evento.
      // El cálculo sigue evaluando todas sus posibles contrapartes (O(N)), pero solo
      // devuelve las mejores coincidencias para mantener estable la interfaz.
      .slice(0, 30);

    return resultados;
  }

  // ── Asistente virtual rule-based ─────────────────────────────────────────────
  @Get('staff/oportunidades')
  async getOportunidadesStaff() {
    const eventoId = await this.getPrincipalEventoId();
    if (!eventoId) return [];
    const inscripciones = await this.prisma.empresaevento.findMany({
      where: {
        evento_id: eventoId, estaActivo: 1, estadoVerificacionPago: 'COMPLETADO', estadoHabilitacionAcceso: 'HABILITADO',
        // Mismo motivo que en empresa/oportunidades: foro/auspiciador no
        // tienen un rubro real, así que se excluyen del cálculo de afinidad.
        empresa: { estaActivo: 1, rubro: { notIn: ['Auspiciador', 'Foro'] } },
        empresa_usuario: { none: { usuario: { rolEvento: 'FORO' } } },
      },
      include: { empresa: true }, orderBy: { empresa: { nombre: 'asc' } },
    });
    if (inscripciones.length < 2) return [];

    // Antes se recorrían todas las parejas posibles: N*(N-1)/2. Con 28 empresas
    // podían aparecer 378 combinaciones y con 200 serían 19.900. Estos índices
    // generan candidatos únicamente cuando comparten palabras o rubro.
    const preparadas = inscripciones.map((inscripcion, indice) => ({
      indice,
      inscripcion,
      oferta: this.palabrasOportunidad(inscripcion.empresa.oferta),
      demanda: this.palabrasOportunidad(inscripcion.empresa.demanda),
      intereses: this.palabrasOportunidad(inscripcion.empresa.interesesBusqueda),
      rubro: this.palabrasOportunidad(inscripcion.empresa.rubro),
      rubroExacto: String(inscripcion.empresa.rubro ?? '').trim().toLocaleLowerCase('es'),
    }));
    const crearIndice = (selector: (item: typeof preparadas[number]) => string[]) => {
      const indice = new Map<string, number[]>();
      preparadas.forEach((item) => selector(item).forEach((palabra) => {
        const actuales = indice.get(palabra) ?? [];
        actuales.push(item.indice);
        indice.set(palabra, actuales);
      }));
      return indice;
    };
    const ofertas = crearIndice((item) => item.oferta);
    const demandas = crearIndice((item) => item.demanda);
    const intereses = crearIndice((item) => item.intereses);
    const rubros = crearIndice((item) => item.rubro);
    const rubrosExactos = new Map<string, number[]>();
    preparadas.forEach((item) => {
      if (!item.rubroExacto) return;
      const actuales = rubrosExactos.get(item.rubroExacto) ?? [];
      actuales.push(item.indice);
      rubrosExactos.set(item.rubroExacto, actuales);
    });

    const agregarDesdeIndice = (
      destino: Set<number>, indice: Map<string, number[]>, palabras: string[], propio: number, limite = 8,
    ) => {
      let agregados = 0;
      for (const palabra of palabras) {
        for (const candidato of indice.get(palabra) ?? []) {
          if (candidato === propio || destino.has(candidato)) continue;
          destino.add(candidato);
          agregados += 1;
          if (agregados >= limite) return;
        }
      }
    };

    const rankings = preparadas.map((item) => {
      const candidatos = new Set<number>();
      agregarDesdeIndice(candidatos, demandas, item.oferta, item.indice);
      agregarDesdeIndice(candidatos, ofertas, item.demanda, item.indice);
      agregarDesdeIndice(candidatos, rubros, item.intereses, item.indice);
      agregarDesdeIndice(candidatos, intereses, item.rubro, item.indice);
      for (const candidato of (rubrosExactos.get(item.rubroExacto) ?? []).slice(0, 9)) {
        if (candidato !== item.indice) candidatos.add(candidato);
      }

      return [...candidatos].map((indiceB) => {
        const otra = preparadas[indiceB];
        const evaluacion = this.evaluarParejaOportunidad(item.inscripcion.empresa, otra.inscripcion.empresa);
        const primero = item.inscripcion.id < otra.inscripcion.id ? item : otra;
        const segundo = item.inscripcion.id < otra.inscripcion.id ? otra : item;
        return {
          clave: `${primero.inscripcion.id}-${segundo.inscripcion.id}`,
          puntaje: evaluacion.puntaje,
          empresaA: { empresaeventoId: primero.inscripcion.id, nombre: primero.inscripcion.empresa.nombre, codigo: primero.inscripcion.empresa.codigo, rubro: primero.inscripcion.empresa.rubro },
          empresaB: { empresaeventoId: segundo.inscripcion.id, nombre: segundo.inscripcion.empresa.nombre, codigo: segundo.inscripcion.empresa.codigo, rubro: segundo.inscripcion.empresa.rubro },
          motivos: evaluacion.motivos,
        };
      }).filter((pareja) => pareja.motivos.length > 0)
        .sort((a, b) => b.puntaje - a.puntaje
          || a.empresaA.nombre.localeCompare(b.empresaA.nombre, 'es')
          || a.empresaB.nombre.localeCompare(b.empresaB.nombre, 'es'))
        .slice(0, 3);
    });

    // Selección por rondas: primero intenta dar una recomendación a cada empresa
    // y recién después añade segundas/terceras opciones. El resultado crece como
    // máximo de forma lineal (hasta una oportunidad por empresa, tope 200).
    const limiteTotal = Math.min(200, Math.max(12, inscripciones.length));
    const seleccionadas = new Map<string, (typeof rankings)[number][number]>();
    for (let nivel = 0; nivel < 3 && seleccionadas.size < limiteTotal; nivel += 1) {
      for (const ranking of rankings) {
        const pareja = ranking[nivel];
        if (pareja) seleccionadas.set(pareja.clave, pareja);
        if (seleccionadas.size >= limiteTotal) break;
      }
    }

    return [...seleccionadas.values()]
      .sort((a, b) => b.puntaje - a.puntaje
        || a.empresaA.nombre.localeCompare(b.empresaA.nombre, 'es')
        || a.empresaB.nombre.localeCompare(b.empresaB.nombre, 'es'))
      .map(({ clave: _clave, puntaje: _puntaje, ...pareja }) => pareja);
  }

  // Tarjeta de reunión para el chat del asistente: junta en un solo objeto lo
  // que antes iba disperso en una línea de texto (empresa, tipo, horario,
  // lugar/enlace) para que el front la pinte como un cuadro, no como texto plano.
  private formatearReunionParaAsistente(
    reunion: any, eeId: number,
    fmtFecha: (d: Date | null) => string, fmtHora: (d: Date | null) => string,
  ) {
    const sr = reunion.solicitudreunion;
    const contraparteEmpresa = sr.empresaEvento_id === eeId
      ? sr.empresaevento_solicitudreunion_empresaEventorReceptora_idToempresaevento?.empresa
      : sr.empresaevento_solicitudreunion_empresaEvento_idToempresaevento?.empresa;
    const esVirtual = reunion.tipoReunion === 'VIRTUAL';
    return {
      empresa: contraparteEmpresa?.nombre ?? 'Empresa',
      fecha: fmtFecha(reunion.fechaHoraInicioReunion),
      horaInicio: fmtHora(reunion.fechaHoraInicioReunion),
      horaFin: fmtHora(reunion.fechaHoraFinReunion),
      tipo: esVirtual ? 'Virtual' : 'Presencial',
      lugar: esVirtual
        ? (sr.enlaceReunionVirtual ? 'Enlace de videollamada' : 'Enlace pendiente de asignar')
        : (reunion.mesa ? `Mesa ${reunion.mesa.numeroMesa}` : 'Mesa por confirmar'),
      enlace: esVirtual ? (sr.enlaceReunionVirtual ?? null) : null,
      estado: reunion.estadoReunion,
    };
  }

  @Post('empresa/asistente')
  async asistente(@Body() body: { eeId: number; euId?: number; mensaje: string; contexto?: any }, @Req() req: any) {
    const { eeId, mensaje = '' } = body;
    if (!eeId) throw new BadRequestException('eeId requerido');
    const msg = mensaje.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

    // El asistente debe responder sobre el evento de la sesión de la empresa,
    // incluso si el administrador cambia el evento principal mientras conversa.
    const inscripcion = await this.prisma.empresaevento.findFirst({
      where: { id: Number(eeId), estaActivo: 1, empresa: { estaActivo: 1 } },
      select: { evento_id: true },
    });
    const eventoId = inscripcion?.evento_id;
    if (!eventoId) return { respuesta: 'Tu empresa no tiene una inscripción activa para este evento.' };
    const evento = await this.prisma.evento.findUnique({ where: { id: eventoId } });
    if (!evento) return { respuesta: 'No hay un evento activo en este momento.' };

    // Un participante (no encargado) solo puede usar opciones informativas de
    // solo lectura: no gestiona el directorio, ni agenda, ni ve pagos o
    // cupos, eso es tarea exclusiva del encargado. Las opciones restringidas
    // de abajo quedan condicionadas a `esEncargado`; el menú de respaldo al
    // final también cambia para dejar claro qué sí puede pedir.
    // El rol sale de la sesión (JWT), nunca de lo que mande el cliente: si no
    // se puede comprobar que es el encargado, se trata como participante.
    const euSesion = await this.prisma.empresa_usuario.findFirst({
      where: { usuario_id: Number(req?.user?.sub), empresaevento_id: Number(eeId), estaActivo: 1 },
      select: { esResponsable: true },
    });
    const esEncargado = euSesion?.esResponsable === 1;
    const opcionesParticipante = [
      'Mi próxima reunión', 'Todas mis reuniones aceptadas', 'Mi próxima mesa',
      'Fecha y horario del evento', 'Mapa del recinto', 'Cronograma de charlas',
    ];
    const menuParticipante = () => ({
      respuesta: `Como participante puedo ayudarte con estas opciones:\n${opcionesParticipante.map((o, i) => `${i + 1}. ${o}`).join('\n')}`,
      opciones: opcionesParticipante,
    });

    const fmtFecha = (d: Date | null) =>
      d ? new Date(d).toLocaleDateString('es-BO', { timeZone: EVENT_TIME_ZONE, weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' }) : '—';
    const fmtHora = (d: Date | null) =>
      d ? new Date(d).toLocaleTimeString('es-BO', { timeZone: EVENT_TIME_ZONE, hour: '2-digit', minute: '2-digit' }) : '—';

    // ── agendar reunión (flujo multi-paso) ───────────────────────────────────
    if (esEncargado && /(lista|listar|ver|mostrar|cuales|cuantas|todas)?\s*(las\s+)?empresas(\s+(participantes|registradas))?/i.test(msg) && !/reunion con/i.test(msg)) {
      const empresas = await this.prisma.empresaevento.findMany({
        where: { evento_id: eventoId, estaActivo: 1, estadoHabilitacionAcceso: 'HABILITADO', empresa: { estaActivo: 1 } },
        include: { empresa: { select: { nombre: true, codigo: true, rubro: true } } },
        orderBy: { empresa: { nombre: 'asc' } },
      });
      if (!empresas.length) return { respuesta: 'No hay empresas habilitadas en este evento.' };
      return { respuesta: `Hay ${empresas.length} empresa(s) habilitada(s):\n${empresas.map((e, i) => `${i + 1}. ${e.empresa.nombre}${e.empresa.codigo ? ` (${e.empresa.codigo})` : ''}${e.empresa.rubro ? ` · ${e.empresa.rubro}` : ''}`).join('\n')}` };
    }

    // Búsqueda directa sin obligar a iniciar antes el flujo de agendamiento.
    // Acepta tanto el código visible (RB-...) como el nombre de la empresa.
    const codigoBuscado = msg.match(/\brb-[a-z0-9]+-\d+\b/i)?.[0];
    const busquedaExplicita = msg.match(/(?:buscar|busca|encontrar|encuentra|datos de|informacion de)\s+(?:la\s+)?(?:empresa\s+)?(.+)$/i)?.[1]?.trim();
    const terminoEmpresa = codigoBuscado || busquedaExplicita;
    const esComandoDeAgendamiento = RE_AGENDAR_REUNION.test(msg);
    if (esEncargado && terminoEmpresa && !esComandoDeAgendamiento) {
      const encontrada = await this.prisma.empresaevento.findFirst({
        where: {
          evento_id: eventoId,
          estaActivo: 1,
          estadoHabilitacionAcceso: 'HABILITADO',
          empresa: {
            estaActivo: 1,
            OR: [
              { codigo: { equals: terminoEmpresa, mode: 'insensitive' } },
              { nombre: { contains: terminoEmpresa, mode: 'insensitive' } },
            ],
          },
        },
        include: { empresa: { select: { nombre: true, codigo: true, rubro: true, oferta: true } } },
        orderBy: { empresa: { nombre: 'asc' } },
      });
      if (!encontrada) return { respuesta: `No encontré una empresa habilitada con el nombre o código "${terminoEmpresa}" en este evento.` };
      const empresa = encontrada.empresa;
      return {
        respuesta: `${empresa.nombre}${empresa.codigo ? ` (${empresa.codigo})` : ''}${empresa.rubro ? ` · ${empresa.rubro}` : ''}${empresa.oferta ? `\nOferta: ${empresa.oferta}` : ''}\n\nSi quieres reunirte con esta empresa, escribe "agendar reunión con ${empresa.codigo || empresa.nombre}".`,
      };
    }

    if (esEncargado) {
      const respAgendar = await this.asistenteAgendarReunion(Number(eeId), body.euId, msg, body.contexto, eventoId);
      if (respAgendar) return respAgendar;
    } else if (esComandoDeAgendamiento) {
      return { respuesta: 'Solo el encargado de tu empresa puede agendar reuniones. Pídele que lo haga desde su cuenta.', opciones: opcionesParticipante };
    }

    // ── solicitudes de reunión (enviadas / recibidas) ────────────────────────
    // Van antes que "reuniones" porque "solicitudes de reunión" también
    // contiene la palabra reunión.
    const incluirEmpresas = {
      empresaevento_solicitudreunion_empresaEvento_idToempresaevento: { include: { empresa: { select: { nombre: true } } } },
      empresaevento_solicitudreunion_empresaEventorReceptora_idToempresaevento: { include: { empresa: { select: { nombre: true } } } },
      mesa: { select: { numeroMesa: true } },
    };
    const lineaSolicitud = (s: any, i: number, otra: string) =>
      `${i + 1}. ${otra} — ${fmtFecha(s.fechaHoraInicioPropuesta)} a las ${fmtHora(s.fechaHoraInicioPropuesta)} · ${s.tipoReunion === 'VIRTUAL' ? 'Virtual' : `Presencial${s.mesa?.numeroMesa ? ` (Mesa ${s.mesa.numeroMesa})` : ''}`}`;
    const quiereEnviadas = /enviad|esperando|por confirmar|sin confirmar|mis solicitudes|que (yo )?(envie|pedi|solicite)/.test(msg);
    const quiereRecibidas = /recibid|me (enviaron|pidieron|solicitaron)|por responder/.test(msg);
    if (esEncargado && (quiereEnviadas || quiereRecibidas || /solicitud|pedido|pendiente/.test(msg))) {
      const ahora = new Date();
      const verEnviadas = quiereEnviadas || !quiereRecibidas;
      const verRecibidas = quiereRecibidas || !quiereEnviadas;
      const partes: string[] = [];
      if (verRecibidas) {
        const recibidas = await this.prisma.solicitudreunion.findMany({
          where: { estaActivo: 1, estadoSolicitud: 'PENDIENTE', empresaEventorReceptora_id: eeId, fechaHoraInicioPropuesta: { gte: ahora } },
          include: incluirEmpresas, orderBy: { fechaHoraInicioPropuesta: 'asc' }, take: 15,
        });
        partes.push(recibidas.length
          ? `📥 Solicitudes RECIBIDAS que esperan tu respuesta (${recibidas.length}):\n${recibidas.map((r: any, i) => lineaSolicitud(r, i, r.empresaevento_solicitudreunion_empresaEvento_idToempresaevento?.empresa?.nombre ?? 'Empresa')).join('\n')}\nAcéptalas o recházalas en la sección Solicitudes.`
          : '📥 No tienes solicitudes recibidas pendientes de responder.');
      }
      if (verEnviadas) {
        const enviadas = await this.prisma.solicitudreunion.findMany({
          where: { estaActivo: 1, estadoSolicitud: 'PENDIENTE', empresaEvento_id: eeId, fechaHoraInicioPropuesta: { gte: ahora } },
          include: incluirEmpresas, orderBy: { fechaHoraInicioPropuesta: 'asc' }, take: 15,
        });
        partes.push(enviadas.length
          ? `📤 Solicitudes ENVIADAS esperando confirmación (${enviadas.length}):\n${enviadas.map((r: any, i) => lineaSolicitud(r, i, r.empresaevento_solicitudreunion_empresaEventorReceptora_idToempresaevento?.empresa?.nombre ?? 'Empresa')).join('\n')}\nTe avisaremos cuando la otra empresa responda.`
          : '📤 No tienes solicitudes enviadas esperando confirmación.');
      }
      return { respuesta: partes.join('\n\n') };
    }

    // "reunión" / "reuniones" solo: ofrecer las opciones relacionadas.
    if (/^(mis\s+|ver\s+)?reunion(es)?\??$/.test(msg.trim())) {
      const opciones = esEncargado
        ? ['Agendar una reunión', 'Mi próxima reunión', 'Todas mis reuniones aceptadas', 'Solicitudes enviadas', 'Solicitudes recibidas']
        : ['Mi próxima reunión', 'Todas mis reuniones aceptadas', 'Mi próxima mesa'];
      return { respuesta: `¿Qué necesitas sobre tus reuniones?\n${opciones.map((o, i) => `${i + 1}. ${o}`).join('\n')}`, opciones };
    }

    // Listado y total: una reunión existe únicamente después de aceptar la solicitud.
    if (/(todas|total|lista|listar|cuantas|cuántas|mis)\s+(las\s+)?reuniones|reuniones\s+(aceptadas|agendadas|confirmadas)/i.test(msg)) {
      const reuniones = await this.prisma.reunion.findMany({
        where: { AND: [this.filtroReunionOperativa(evento), {
          estadoReunion: { in: ['PROGRAMADA', 'REPROGRAMADA', 'EN_CURSO'] },
          solicitudreunion: { OR: [{ empresaEvento_id: eeId }, { empresaEventorReceptora_id: eeId }] },
        }] },
        orderBy: { fechaHoraInicioReunion: 'asc' },
        include: {
          mesa: true,
          solicitudreunion: { include: {
            empresaevento_solicitudreunion_empresaEvento_idToempresaevento: { include: { empresa: true } },
            empresaevento_solicitudreunion_empresaEventorReceptora_idToempresaevento: { include: { empresa: true } },
          } },
        },
      });
      if (!reuniones.length) return { respuesta: 'No tienes reuniones aceptadas para este evento.' };
      const reunionCards = reuniones.map((reunion: any) => this.formatearReunionParaAsistente(reunion, eeId, fmtFecha, fmtHora));
      return {
        respuesta: `Tienes ${reuniones.length} reunión(es) aceptada(s). Aquí el detalle:`,
        reuniones: reunionCards,
      };
    }

    // ── próxima reunión ──────────────────────────────────────────────────────
    if (/reunion|reunione|cuando me reun/i.test(msg)) {
      const ahora = new Date();
      const reunion = await this.prisma.reunion.findFirst({
        where: { AND: [this.filtroReunionOperativa(evento), {
          estadoReunion: { in: ['PROGRAMADA', 'REPROGRAMADA', 'EN_CURSO'] },
          solicitudreunion: { OR: [{ empresaEvento_id: eeId }, { empresaEventorReceptora_id: eeId }] },
          fechaHoraInicioReunion: { gte: ahora },
        }] },
        orderBy: { fechaHoraInicioReunion: 'asc' },
        include: {
          mesa: true,
          solicitudreunion: {
            include: {
              empresaevento_solicitudreunion_empresaEvento_idToempresaevento: { include: { empresa: true } },
              empresaevento_solicitudreunion_empresaEventorReceptora_idToempresaevento: { include: { empresa: true } },
            },
          },
        },
      });
      if (!reunion) return { respuesta: 'No tienes reuniones programadas próximamente.' };
      const card = this.formatearReunionParaAsistente(reunion, eeId, fmtFecha, fmtHora);
      return {
        respuesta: 'Esta es tu próxima reunión:',
        reuniones: [card],
      };
    }

    // ── mesa asignada ────────────────────────────────────────────────────────
    if (/mesa|donde.*(reunion|me toca)|lugar.*reunion/i.test(msg)) {
      const reunion = await this.prisma.reunion.findFirst({
        where: { AND: [this.filtroReunionOperativa(evento), {
          estadoReunion: { in: ['PROGRAMADA', 'REPROGRAMADA', 'EN_CURSO'] },
          solicitudreunion: { OR: [{ empresaEvento_id: eeId }, { empresaEventorReceptora_id: eeId }] },
          mesa_id: { gt: 0 },
          fechaHoraFinReunion: { gte: new Date() },
        }] },
        include: { mesa: true },
        orderBy: { fechaHoraInicioReunion: 'asc' },
      });
      if (!reunion) return { respuesta: 'Aún no tienes una mesa asignada para una reunión próxima.' };
      return { respuesta: `Tu próxima mesa es la Mesa ${(reunion as any).mesa.numeroMesa}, el ${fmtFecha(reunion.fechaHoraInicioReunion)} a las ${fmtHora(reunion.fechaHoraInicioReunion)}.` };
    }

    // ── mapa / recinto ───────────────────────────────────────────────────────
    if (/mapa|recinto|ubicacion|donde es|donde esta/i.test(msg)) {
      if ((evento as any).urlImagenMapaRecinto) {
        return { respuesta: `Aquí tienes el mapa del recinto.`, imageUrl: (evento as any).urlImagenMapaRecinto };
      }
      return { respuesta: 'El mapa del recinto aún no está disponible. Consulta con el administrador.' };
    }

    // ── cronograma / charlas ─────────────────────────────────────────────────
    if (/cronograma|charla|conferencia|agenda del evento|programa del evento|programacion|^agenda$|^programa$/i.test(msg.trim())) {
      if ((evento as any).urlImagenCronogramaCharlas) {
        return { respuesta: 'Aquí tienes el cronograma de charlas del evento.', imageUrl: (evento as any).urlImagenCronogramaCharlas };
      }
      return { respuesta: 'El cronograma de charlas aún no está disponible.' };
    }

    // ── fecha / horario del evento ───────────────────────────────────────────
    if (/fecha|cuando|horario|inicio|fin del evento/i.test(msg)) {
      const ventana = this.ventanaReunionesEvento(evento);
      const ini = fmtFecha(ventana.start);
      const fin = fmtFecha(ventana.end);
      return { respuesta: `El evento "${evento.nombre}" se realiza desde el ${ini} a las ${fmtHora(ventana.start)} hasta el ${fin} a las ${fmtHora(ventana.end)}.` };
    }

    // ── estado de pago / monto ───────────────────────────────────────────────
    if (esEncargado && /pago|monto|inscripcion|precio|cuanto cuesta|cuanto es/i.test(msg)) {
      const ee = await this.prisma.empresaevento.findUnique({
        where: { id: eeId }, include: { paquete: { select: { nombre: true, costo: true } } },
      });
      const estado = ee?.estadoVerificacionPago ?? 'PENDIENTE';
      const estadoTexto: Record<string, string> = {
        COMPLETADO: 'aprobado',
        PENDIENTE: 'pendiente de verificación',
        RECHAZADO: 'rechazado',
        OBSERVADO: 'observado — revisar comentarios',
      };
      return {
        respuesta: `Tu inscripción corresponde al paquete ${ee?.paquete?.nombre ?? 'sin paquete identificado'}. Estado: ${estadoTexto[estado] ?? estado}.${ee?.montoPagado != null ? ` Monto registrado: Bs. ${ee.montoPagado}.` : ''}`,
      };
    }

    // ── cupos / participantes ────────────────────────────────────────────────
    if (esEncargado && /cupo|participante|slot|espacio/i.test(msg)) {
      const ee = await this.prisma.empresaevento.findUnique({ where: { id: eeId } });
      if (!ee) return { respuesta: 'No se pudo obtener información de cupos.' };
      const usados = await this.prisma.empresa_usuario.count({
        where: { empresaevento_id: eeId, estaActivo: 1 },
      });
      const total = ee.numeroParticipantes ?? 0;
      const disponibles = total - usados;
      return {
        respuesta: `Tienes ${usados} participante(s) registrado(s) de ${total} cupo(s) totales. Cupos disponibles: ${Math.max(0, disponibles)}.`,
      };
    }

    // ── ayuda / comando no reconocido ────────────────────────────────────────
    const textoOriginal = mensaje.trim();
    const esSaludo = !textoOriginal || /^(hola|buen(os|as)?\s*(dias|tardes|noches)?|menu|ayuda|opciones|inicio|hey)\b/.test(msg.trim());
    const prefijo = esSaludo ? '' : `No entendí "${textoOriginal.length > 60 ? textoOriginal.slice(0, 60) + '…' : textoOriginal}". `;
    if (!esEncargado) {
      const m = menuParticipante();
      return { ...m, respuesta: prefijo + m.respuesta };
    }
    const opcionesMenuPrincipal = [
      'Agendar una reunión', 'Mi próxima reunión', 'Todas mis reuniones aceptadas',
      'Mi próxima mesa', 'Solicitudes enviadas', 'Solicitudes recibidas',
      'Fecha y horario del evento', 'Cupos disponibles',
    ];
    return {
      respuesta: `${prefijo}Elige una opción:\n${opcionesMenuPrincipal.map((o, i) => `${i + 1}. ${o}`).join('\n')}`,
      opciones: opcionesMenuPrincipal,
    };
  }

  private fmtSlotAsistente(iso: string) {
    const d = new Date(iso);
    const fecha = d.toLocaleDateString('es-BO', { timeZone: EVENT_TIME_ZONE, weekday: 'short', day: '2-digit', month: '2-digit' });
    const hora = d.toLocaleTimeString('es-BO', { timeZone: EVENT_TIME_ZONE, hour: '2-digit', minute: '2-digit' });
    return `${fecha} ${hora}`;
  }

  // Flujo conversacional para agendar reuniones desde el asistente.
  // Stateless en el servidor: el estado del diálogo viaja en `contexto` (round-trip con el cliente)
  // y la creación final pasa por crearSolicitud(), que re-valida todo.
  private async asistenteAgendarReunion(
    eeId: number,
    euId: number | undefined,
    msg: string,
    contexto: any,
    eventoId: number,
  ): Promise<{ respuesta: string; contexto?: any; opciones?: string[]; sinIndice?: boolean } | null> {
    // Si a mitad del flujo pide otra cosa del menú, se abandona el agendamiento
    // y se responde esa consulta (el contexto queda limpio en el cliente).
    const otraConsulta = /solicitud|enviad|recibid|^menu$|^ayuda$|^inicio$|mis reuniones|proxima reunion|reuniones aceptadas|proxima mesa|cronograma|mapa|cupos|fecha y horario/.test(msg);
    const enFlujo = contexto?.flujo === 'agendar' && !(otraConsulta && !RE_AGENDAR_REUNION.test(msg));
    const quiereAgendar = RE_AGENDAR_REUNION.test(msg);
    if (!enFlujo && !quiereAgendar) return null;

    const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

    if (enFlujo && /cancelar|salir|olvidalo|dejalo|ya no/.test(msg)) {
      return { respuesta: 'Listo, cancelé el agendamiento. ¿Te ayudo con algo más?', contexto: null };
    }

    // Cualquier participante activo puede agendar; euId conserva la autoría.
    if (!euId) {
      return { respuesta: 'Para agendar reuniones necesito identificar tu cuenta. Cierra sesión y vuelve a entrar, luego intenta de nuevo.', contexto: null };
    }
    const eu = await this.prisma.empresa_usuario.findFirst({
      where: { id: Number(euId), empresaevento_id: eeId, estaActivo: 1 },
    });
    if (!eu) {
      return { respuesta: 'Tu participante no está habilitado en esta empresa para el evento actual.', contexto: null };
    }

    const buscarEmpresas = (term: string) =>
      this.prisma.empresaevento.findMany({
        where: {
          evento_id: eventoId,
          estaActivo: 1,
          estadoVerificacionPago: 'COMPLETADO',
          estadoHabilitacionAcceso: 'HABILITADO',
          id: { not: eeId },
          // Igual que en empresa/directorio: el Foro no agenda reuniones.
          empresa_usuario: { none: { usuario: { rolEvento: 'FORO' } } },
          empresa: {
            estaActivo: 1,
            OR: [
              { nombre: { contains: term, mode: 'insensitive' } },
              { codigo: { equals: term, mode: 'insensitive' } },
            ],
          },
        },
        include: { empresa: { select: { nombre: true, codigo: true } } },
        take: 100,
        orderBy: { empresa: { nombre: 'asc' } },
      });

    const PAGINA_HORARIOS = 12;
    const esPedidoDeMas = (texto: string) => /ver\s*m[aá]s|m[aá]s\s*(horarios|opciones|mesas)|mostrar\s*m[aá]s/i.test(texto);

    const presentarHorarios = async (receptoraEeId: number, receptoraNombre: string, paginaInicio = 0, duracionMinFija?: number) => {
      let slotsTodos: string[];
      let duracionMin: number;
      if (paginaInicio > 0 && contexto?.slotsTodos && contexto.receptoraEeId === receptoraEeId) {
        // Páginas siguientes reutilizan la lista ya calculada en vez de recalcular.
        slotsTodos = contexto.slotsTodos;
        duracionMin = duracionMinFija ?? contexto.duracionMin;
      } else {
        const disp: any = await this.getHorariosDisponibles(String(eeId), String(receptoraEeId));
        const todos: any[] = disp.horarios ?? [];
        slotsTodos = todos.map((h: any) => h.inicio);
        duracionMin = disp.duracionMinutos;
      }
      if (slotsTodos.length === 0) {
        return {
          respuesta: `${receptoraNombre} no tiene horarios disponibles por ahora. Intenta más tarde o escribe el nombre de otra empresa.`,
          contexto: { flujo: 'agendar', paso: 'empresa' },
        };
      }
      const pagina = slotsTodos.slice(paginaInicio, paginaInicio + PAGINA_HORARIOS);
      const hayMas = paginaInicio + PAGINA_HORARIOS < slotsTodos.length;
      const opcionesHorario = pagina.map((slot) => this.fmtSlotAsistente(slot));
      const opciones = hayMas ? [...opcionesHorario, 'Ver más horarios'] : opcionesHorario;
      return {
        respuesta: `Estos son los próximos horarios disponibles con ${receptoraNombre}:\n${opcionesHorario.map((opcion) => `• ${opcion}`).join('\n')}\n\nToca un horario o escribe una hora (ej: "9", "15" o "15:30") y te muestro las opciones de esa hora${hayMas ? '. También puedes pedir "ver más"' : ''}. Escribe "cancelar" para salir.`,
        contexto: {
          flujo: 'agendar', paso: 'horario', receptoraEeId, receptoraNombre,
          slots: pagina, slotsTodos, horarioOpciones: opciones, paginaInicio, duracionMin,
        },
        opciones,
        sinIndice: true,
      };
    };

    const procesarBusqueda = async (term: string) => {
      const encontradas: any[] = await buscarEmpresas(term);
      if (encontradas.length === 0) {
        // Se vuelve a mostrar la lista completa para que pueda elegir de ella.
        const todas: any[] = await buscarEmpresas('');
        if (!todas.length) return { respuesta: 'No hay otras empresas habilitadas para agendar en este evento.', contexto: null };
        return {
          respuesta: `No encontré ninguna empresa que se llame "${term}". Estas son las empresas disponibles:\n${todas.map((e, i) => `${i + 1}. ${e.empresa.nombre}`).join('\n')}\n\nElige un número, escribe el nombre o "cancelar".`,
          contexto: { flujo: 'agendar', paso: 'empresa', candidatos: todas.map((e) => ({ id: e.id, nombre: e.empresa.nombre, codigo: e.empresa.codigo })) },
          opciones: todas.map((e) => e.empresa.nombre),
        };
      }
      if (encontradas.length === 1) {
        return presentarHorarios(encontradas[0].id, encontradas[0].empresa.nombre);
      }
      return {
        respuesta: `Encontré varias empresas:\n${encontradas.map((e, i) => `${i + 1}. ${e.empresa.nombre}${e.empresa.codigo ? ` (${e.empresa.codigo})` : ''}`).join('\n')}\n\n¿Cuál eliges? Responde con el número, el nombre o el código.`,
        contexto: {
          flujo: 'agendar', paso: 'empresa',
          candidatos: encontradas.map((e) => ({ id: e.id, nombre: e.empresa.nombre, codigo: e.empresa.codigo })),
        },
        opciones: encontradas.map((e) => e.empresa.nombre),
      };
    };

    // ── inicio del flujo ─────────────────────────────────────────────────────
    if (!enFlujo) {
      // "agendar con Chuky", "quiero una reunión con X", "agendar X".
      const term = msg
        .replace(/[¿?¡!.,]/g, ' ')
        .replace(/\b(quiero|quisiera|deseo|me gustaria|por favor|porfa|agendar|agenda|programar|solicitar|pedir|crear|hacer|coordinar|nueva|una|otra|reunion(es)?|cita|con|la|el|empresa)\b/g, ' ')
        .replace(/\s+/g, ' ').trim();
      if (!term) {
        const sugeridas: any[] = await buscarEmpresas('');
        if (sugeridas.length > 0) {
          const opciones = sugeridas.map((e) => e.empresa.nombre);
          return {
            respuesta: `Elige una empresa:\n${opciones.map((opcion, i) => `${i + 1}. ${opcion}`).join('\n')}\n\nTambién puedes escribir el nombre de otra empresa o "cancelar".`,
            contexto: {
              flujo: 'agendar', paso: 'empresa',
              candidatos: sugeridas.map((e) => ({ id: e.id, nombre: e.empresa.nombre, codigo: e.empresa.codigo })),
            },
            opciones,
          };
        }
        return {
          respuesta: 'No hay otras empresas habilitadas para agendar en este evento.',
          contexto: { flujo: 'agendar', paso: 'empresa' },
          opciones: ['Cancelar agendamiento'],
        };
      }
      return procesarBusqueda(term);
    }

    // ── pasos del flujo en curso ─────────────────────────────────────────────
    const paso = contexto.paso;

    if (paso === 'empresa') {
      const candidatos: { id: number; nombre: string; codigo?: string | null }[] = contexto.candidatos ?? [];
      if (candidatos.length > 0) {
        const idx = parseInt(msg, 10);
        let elegido = !isNaN(idx) ? candidatos[idx - 1] : undefined;
        if (!elegido) elegido = candidatos.find((c) =>
          msg.includes(norm(c.nombre)) || norm(c.nombre).includes(msg.trim()) || norm(c.codigo ?? '') === msg.trim()
        );
        if (!elegido) {
          if (isNaN(idx) && msg.trim()) return procesarBusqueda(msg.trim());
          return {
            respuesta: `No hay una empresa con el número ${msg.trim()}. Elige un número del 1 al ${candidatos.length}, escribe el nombre de la empresa, o "cancelar".`,
            contexto,
            opciones: candidatos.map((c) => c.nombre),
          };
        }
        return presentarHorarios(elegido.id, elegido.nombre);
      }
      return procesarBusqueda(msg.trim());
    }

    if (paso === 'hora') {
      const slots: string[] = contexto.slots ?? [];
      const m = msg.match(/\b(\d{1,2})(?:[:.](\d{2}))?\s*(a\.?\s*m\.?|p\.?\s*m\.?)?\b/i);
      if (!m) return { respuesta: 'Indica una hora, por ejemplo "1", "9 a. m." o "3 p. m.".', contexto };
      const pedida = Number(m[1]);
      const periodo = m[3]?.toLowerCase().replace(/[.\s]/g, '');
      const horas = periodo ? [periodo === 'pm' ? (pedida % 12) + 12 : pedida % 12] : [...new Set([pedida % 12, (pedida % 12) + 12])];
      const disponibles = horas.filter((hora) => slots.some((s) => horaMinutoBolivia(new Date(s)).hora === hora));
      if (!disponibles.length) return { respuesta: 'Esa hora no está disponible. Indica otra hora dentro del horario mostrado.', contexto };
      if (disponibles.length > 1) {
        const opciones = disponibles.map((hora) => new Date(slots.find((s) => horaMinutoBolivia(new Date(s)).hora === hora)!).toLocaleTimeString('es-BO', { timeZone: EVENT_TIME_ZONE, hour: 'numeric', hour12: true }));
        return { respuesta: `Hay disponibilidad en ambos horarios. ¿Cuál prefieres?\n${opciones.map((o, i) => `${i + 1}. ${o}`).join('\n')}`, contexto: { ...contexto, paso: 'periodo', horas: disponibles }, opciones };
      }
      const candidatos = slots.filter((s) => horaMinutoBolivia(new Date(s)).hora === disponibles[0]);
      const opciones = candidatos.map((s) => new Date(s).toLocaleTimeString('es-BO', { timeZone: EVENT_TIME_ZONE, hour: 'numeric', minute: '2-digit', hour12: true }));
      return { respuesta: `Elige un intervalo disponible:\n${opciones.map((o, i) => `${i + 1}. ${o}`).join('\n')}`, contexto: { ...contexto, paso: 'horario', slots: candidatos, horarioOpciones: opciones }, opciones };
    }

    if (paso === 'periodo') {
      const horas: number[] = contexto.horas ?? [];
      const indice = Number(msg) - 1;
      const hora = horas[indice] ?? (/p/.test(msg) ? horas.find((h) => h >= 12) : /a/.test(msg) ? horas.find((h) => h < 12) : undefined);
      if (hora == null) return { respuesta: 'Elige la opción de la mañana o de la tarde.', contexto };
      const candidatos = (contexto.slots ?? []).filter((s: string) => horaMinutoBolivia(new Date(s)).hora === hora);
      const opciones = candidatos.map((s: string) => new Date(s).toLocaleTimeString('es-BO', { timeZone: EVENT_TIME_ZONE, hour: 'numeric', minute: '2-digit', hour12: true }));
      return { respuesta: `Elige un intervalo disponible:\n${opciones.map((o: string, i: number) => `${i + 1}. ${o}`).join('\n')}`, contexto: { ...contexto, paso: 'horario', slots: candidatos, horarioOpciones: opciones }, opciones };
    }

    if (paso === 'horario') {
      const slots: string[] = contexto.slots ?? [];
      const slotsTodos: string[] = contexto.slotsTodos ?? slots;
      const horarioOpciones: string[] = contexto.horarioOpciones ?? [];
      const paginaInicio: number = contexto.paginaInicio ?? 0;
      const minutosDelDia = (iso: string) => { const [h, m] = horaMinutoBolivia(new Date(iso)).hhmm.split(':').map(Number); return h * 60 + m; };
      // Muestra una lista concreta de horarios para elegir tocando la opción.
      const mostrar = (lista: string[], encabezado: string) => {
        const opciones = lista.map((x) => this.fmtSlotAsistente(x));
        return {
          respuesta: `${encabezado}\n${opciones.map((o) => `• ${o}`).join('\n')}\n\nToca el horario que prefieras, escribe otra hora o "cancelar".`,
          contexto: { ...contexto, slots: lista, horarioOpciones: opciones },
          opciones,
          sinIndice: true,
        };
      };

      if (esPedidoDeMas(msg)) {
        if (paginaInicio + PAGINA_HORARIOS >= slotsTodos.length)
          return { respuesta: 'Ya no hay más horarios disponibles. Elige uno de los que te mostré o escribe una hora (ej: "10" o "16:30").', contexto, opciones: horarioOpciones, sinIndice: true };
        return presentarHorarios(contexto.receptoraEeId, contexto.receptoraNombre, paginaInicio + PAGINA_HORARIOS);
      }

      let iso: string | undefined;
      // 1) La opción tocada (texto exacto de la lista mostrada).
      const msgNorm = msg.trim().toLowerCase();
      const exactIdx = horarioOpciones.findIndex((o) => o.toLowerCase() === msgNorm);
      if (exactIdx !== -1 && slots[exactIdx]) iso = slots[exactIdx];

      // 2) Una hora escrita ("9", "15", "5:30", "3 pm"): se buscan TODOS los
      //    horarios libres de esa hora; si no hay, los más cercanos.
      if (!iso) {
        // Día opcional: "lunes 15", "13/09 15", "el martes a las 10".
        const DIAS: Record<string, string> = { lun: 'lun', mar: 'mar', mie: 'mie', jue: 'jue', vie: 'vie', sab: 'sab', dom: 'dom' };
        const diaSemana = msg.match(/\b(lun|mar|mie|jue|vie|sab|dom)[a-z]*\b/)?.[1];
        const fechaDm = msg.match(/\b(\d{1,2})\/(\d{1,2})\b/);
        const textoHora = msg.replace(/\b(\d{1,2})\/(\d{1,2})\b/, ' ').replace(/\b(lun|mar|mie|jue|vie|sab|dom)[a-z]*\b/, ' ').trim();
        const etiquetaDia = (x: string) => this.fmtSlotAsistente(x).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
        const delDia = (x: string) => {
          const et = etiquetaDia(x);
          if (diaSemana && !et.startsWith(DIAS[diaSemana])) return false;
          if (fechaDm && !et.includes(`${fechaDm[1].padStart(2, '0')}/${fechaDm[2].padStart(2, '0')}`)) return false;
          return true;
        };
        const NOMBRE_DIA: Record<string, string> = { lun: 'lunes', mar: 'martes', mie: 'miércoles', jue: 'jueves', vie: 'viernes', sab: 'sábado', dom: 'domingo' };
        const textoDia = fechaDm ? ` el ${fechaDm[1].padStart(2, '0')}/${fechaDm[2].padStart(2, '0')}` : diaSemana ? ` el ${NOMBRE_DIA[diaSemana]}` : '';
        if ((diaSemana || fechaDm) && !textoHora) {
          const deEseDia = slotsTodos.filter(delDia);
          if (!deEseDia.length) return { respuesta: `No hay horarios libres${textoDia} con ${contexto.receptoraNombre}. Prueba otro día o escribe una hora.`, contexto, opciones: horarioOpciones, sinIndice: true };
          return mostrar(deEseDia.slice(0, 12), `Horarios disponibles${textoDia} con ${contexto.receptoraNombre}${deEseDia.length > 12 ? ` (${deEseDia.length} en total; te muestro los primeros 12, escribe también una hora para filtrar, ej: "${diaSemana ?? fechaDm![0]} 15")` : ''}:`);
        }
        const pedida = parsearHoraEscrita(textoHora || msg);
        if (!pedida) {
          return {
            respuesta: 'No reconocí ese horario. Toca una opción o escribe una hora, por ejemplo "9", "15", "15:30" o "3 pm".',
            contexto, opciones: horarioOpciones, sinIndice: true,
          };
        }
        const coinciden = slotsTodos.filter((x) => {
          if (!delDia(x)) return false;
          const t = minutosDelDia(x);
          return pedida.horas.includes(Math.floor(t / 60)) && (pedida.minutos == null || t % 60 === pedida.minutos);
        });
        if (coinciden.length === 1 && pedida.minutos != null) iso = coinciden[0];
        else if (coinciden.length) {
          const rango = pedida.minutos != null ? `a las ${pedida.texto}` : `a las ${pedida.horas.map((h) => `${h}:xx`).join(' o ')}`;
          const extra = coinciden.length > 12 ? ` (${coinciden.length} en total; te muestro los primeros 12. Para otro día escribe también el día, ej: "lunes ${pedida.texto}" o "13/09 ${pedida.texto}")` : '';
          return mostrar(coinciden.slice(0, 12), `Horarios disponibles${textoDia} con ${contexto.receptoraNombre} ${rango}${extra}:`);
        } else {
          const objetivos = pedida.horas.map((h) => h * 60 + (pedida.minutos ?? 0));
          const base = slotsTodos.filter(delDia).length ? slotsTodos.filter(delDia) : slotsTodos;
          const cercanos = [...base]
            .sort((a, b) => Math.min(...objetivos.map((o) => Math.abs(minutosDelDia(a) - o))) - Math.min(...objetivos.map((o) => Math.abs(minutosDelDia(b) - o))) || a.localeCompare(b))
            .slice(0, 6)
            .sort((a, b) => a.localeCompare(b));
          if (!cercanos.length) return { respuesta: 'Ya no quedan horarios libres con esta empresa.', contexto: null };
          return mostrar(cercanos, `No hay horarios libres${textoDia} a las ${pedida.texto} con ${contexto.receptoraNombre}. Los más cercanos son:`);
        }
      }

      return {
        respuesta: `Perfecto: ${this.fmtSlotAsistente(iso!)} con ${contexto.receptoraNombre}. ¿La reunión será presencial o virtual?`,
        contexto: { ...contexto, paso: 'tipo', inicio: iso },
        opciones: ['Presencial', 'Virtual'],
      };
    }

    if (paso === 'tipo') {
      const tipo = /virtual|online|en linea|videollamada|zoom|meet|remot/.test(msg) ? 'VIRTUAL'
        : /presencial|en persona|fisic|cara a cara/.test(msg) ? 'PRESENCIAL' : null;
      if (!tipo) {
        return { respuesta: 'Toca "Presencial" o "Virtual" (también puedes escribir 1 o 2), o "cancelar".', contexto, opciones: ['Presencial', 'Virtual'] };
      }
      // Una reunión virtual no usa mesa física: se salta directo a confirmar.
      if (tipo === 'VIRTUAL') {
        return {
          respuesta: `Resumen de tu solicitud:\n• Empresa: ${contexto.receptoraNombre}\n• Horario: ${this.fmtSlotAsistente(contexto.inicio)}\n• Tipo: Virtual\n\n¿Envío la solicitud?`,
          contexto: { ...contexto, paso: 'confirmar', tipo, mesaId: null },
          opciones: ['Sí, enviar', 'No, cancelar'],
        };
      }
      const finDate = new Date(new Date(contexto.inicio).getTime() + (Number(contexto.duracionMin) || 20) * 60000);
      const mesasDisp: any[] = await this.getMesasDisponiblesEmpresa(contexto.inicio, finDate.toISOString());
      const mesasTodas = mesasDisp.map((m: any) => ({ id: m.id, numeroMesa: m.numeroMesa })).sort((a, b) => a.numeroMesa - b.numeroMesa);
      if (mesasTodas.length === 0) {
        return {
          respuesta: `No encontré mesas libres para ese horario en este momento, pero puedo intentar asignarte una automáticamente al confirmar.\n\nResumen de tu solicitud:\n• Empresa: ${contexto.receptoraNombre}\n• Horario: ${this.fmtSlotAsistente(contexto.inicio)}\n• Tipo: Presencial\n• Mesa: se asignará automáticamente\n\n¿Envío la solicitud?`,
          contexto: { ...contexto, paso: 'confirmar', tipo, mesaId: null },
          opciones: ['Sí, enviar', 'No, cancelar'],
        };
      }
      // Todas las mesas libres en una sola lista: el número que se escribe es
      // el NÚMERO DE MESA (no la posición en la lista).
      const mesaOpciones = [MESA_AUTOMATICA, ...mesasTodas.map((m) => `Mesa ${m.numeroMesa}`)];
      return {
        respuesta: `¿En qué mesa prefieres la reunión? Mesas libres a esa hora: ${mesasTodas.map((m) => m.numeroMesa).join(', ')}.\n\nToca una mesa o escribe su número (ej: "${mesasTodas[0].numeroMesa}" o "mesa ${mesasTodas[0].numeroMesa}"). Si te da igual, elige "${MESA_AUTOMATICA}".`,
        contexto: { ...contexto, paso: 'mesa', tipo, mesasTodas, mesaOpciones },
        opciones: mesaOpciones,
        sinIndice: true,
      };
    }

    if (paso === 'mesa') {
      const mesasTodas: { id: number; numeroMesa: number }[] = contexto.mesasTodas ?? contexto.mesas ?? [];
      const mesaOpciones: string[] = contexto.mesaOpciones ?? [MESA_AUTOMATICA, ...mesasTodas.map((m) => `Mesa ${m.numeroMesa}`)];
      const libres = mesasTodas.map((m) => m.numeroMesa).join(', ');
      const repetir = (texto: string) => ({ respuesta: texto, contexto: { ...contexto, mesaOpciones }, opciones: mesaOpciones, sinIndice: true });

      let mesaId: number | null | undefined;
      if (/automat|cualquiera|me da igual|indistinto/i.test(msg)) mesaId = null;
      else {
        const numero = msg.match(/(\d+)/)?.[1];
        if (!numero) {
          if (esPedidoDeMas(msg)) return repetir(`Estas son todas las mesas libres a esa hora: ${libres}. Toca una o escribe su número.`);
          return repetir(`No reconocí esa mesa. Escribe el número de mesa (mesas libres: ${libres}) o elige "${MESA_AUTOMATICA}".`);
        }
        const n = Number(numero);
        const libre = mesasTodas.find((m) => m.numeroMesa === n);
        if (libre) mesaId = libre.id;
        else {
          const evInsc = await this.prisma.empresaevento.findUnique({ where: { id: eeId }, select: { evento_id: true } });
          const existe = await this.prisma.mesa.findFirst({ where: { evento_id: evInsc?.evento_id ?? eventoId, numeroMesa: n, estaActivo: 1 }, select: { estaHabilitada: true } });
          if (!existe) return repetir(`El evento no tiene una Mesa ${n}. Mesas libres a esa hora: ${libres}.`);
          return repetir(existe.estaHabilitada === 1
            ? `La Mesa ${n} ya está ocupada a esa hora. Mesas libres: ${libres}.`
            : `La Mesa ${n} no está habilitada. Mesas libres: ${libres}.`);
        }
      }
      const mesaTexto = mesaId === null ? 'se asignará automáticamente' : `Mesa ${mesasTodas.find((m) => m.id === mesaId)?.numeroMesa}`;
      return {
        respuesta: `Resumen de tu solicitud:\n• Empresa: ${contexto.receptoraNombre}\n• Horario: ${this.fmtSlotAsistente(contexto.inicio)}\n• Tipo: Presencial\n• Mesa: ${mesaTexto}\n\n¿Envío la solicitud?`,
        contexto: { ...contexto, paso: 'confirmar', mesaId },
        opciones: ['Sí, enviar', 'No, cancelar'],
      };
    }

    if (paso === 'confirmar') {
      if (/(^|\s)no(\s|$|,)/.test(msg) || /cancelar/.test(msg)) {
        return { respuesta: 'Solicitud cancelada. ¿Te ayudo con algo más?', contexto: null };
      }
      if (!/(^|\s)(si|sii+|confirmo|enviar|enviala|adelante|dale|ok|listo)(\s|$|,)/.test(msg)) {
        return { respuesta: 'Responde "sí" para enviar la solicitud o "no" para cancelar.', contexto, opciones: ['Sí, enviar', 'No, cancelar'] };
      }
      const iniDate = new Date(contexto.inicio);
      const finDate = new Date(iniDate.getTime() + (Number(contexto.duracionMin) || 20) * 60000);
      try {
        await this.crearSolicitud({
          eeId,
          eeReceptoraId: contexto.receptoraEeId,
          euId,
          tipo: contexto.tipo,
          inicio: contexto.inicio,
          fin: finDate.toISOString(),
          mesaId: contexto.mesaId ?? undefined,
          mensaje: 'Solicitud enviada desde el asistente virtual',
        });
        return {
          respuesta: `¡Listo! Envié la solicitud de reunión a ${contexto.receptoraNombre} para el ${this.fmtSlotAsistente(contexto.inicio)}. Te avisaré cuando respondan; puedes ver el estado en la sección Solicitudes.`,
          contexto: null,
        };
      } catch (e: any) {
        return {
          respuesta: `No pude crear la solicitud: ${e?.message ?? 'error desconocido'}. Escribe "agendar reunión" para intentar con otro horario.`,
          contexto: null,
        };
      }
    }

    // Contexto desconocido: reiniciar el flujo
    return {
      respuesta: '¿Con qué empresa quieres agendar la reunión? Escribe su nombre.',
      contexto: { flujo: 'agendar', paso: 'empresa' },
    };
  }

  // ── Notificaciones persistentes (campanita) ─────────────────────────────────
  @Get('empresa/notificaciones')
  async getNotificacionesEmpresa(@Query('eeId') eeId: string) {
    if (!eeId) throw new BadRequestException('eeId requerido');
    const notifs = await this.prisma.notificacion.findMany({
      where: { empresaevento_id: Number(eeId), estaActivo: 1, NOT: { tipoNotificacion: { startsWith: 'mensaje' } } },
      orderBy: { fechaCreacion: 'desc' },
      take: 30,
    });
    const noLeidas = await this.prisma.notificacion.count({
      where: { empresaevento_id: Number(eeId), estaActivo: 1, haSidoLeida: 0, NOT: { tipoNotificacion: { startsWith: 'mensaje' } } },
    });
    return {
      noLeidas,
      notificaciones: notifs.map((n) => ({
        id: n.id,
        titulo: n.tituloNotificacion,
        mensaje: n.mensajeNotificacion,
        tipo: n.tipoNotificacion,
        referenciaId: n.referenciaId,
        referenciaTipo: n.referenciaNombreTabla,
        leida: n.haSidoLeida === 1,
        fecha: n.fechaCreacion,
      })),
    };
  }

  @Put('empresa/notificaciones/leidas')
  async marcarNotificacionesLeidas(@Body() body: { eeId: number }) {
    if (!body.eeId) throw new BadRequestException('eeId requerido');
    await this.prisma.notificacion.updateMany({
      where: { empresaevento_id: Number(body.eeId), estaActivo: 1, haSidoLeida: 0 },
      data: { haSidoLeida: 1, creadoModificadoFecha: new Date() },
    });
    return { ok: true };
  }

  // ── Mensajería entre empresas ───────────────────────────────────────────────

  @Get('empresa/mensajes/conversaciones')
  async getConversaciones(@Query('eeId') eeId: string, @Req() req: any) {
    if (!eeId) throw new BadRequestException('eeId requerido');
    const id = Number(eeId);
    const eventoId = await this.mensajeria.evento(req.user);
    let msgs = await this.prisma.mensajeempresa.findMany({
      where: { evento_id: eventoId, OR: [{ emisorEe_id: id }, { receptorEe_id: id }] },
      orderBy: { fechaCreacion: 'desc' },
    });
    msgs = await this.mensajeria.visibles(req.user.sub, eventoId, 'empresa', id, msgs);
    // Agrupar por contraparte: último mensaje + cantidad de no leídos
    const porContraparte = new Map<number, { ultimo: any; noLeidos: number }>();
    for (const m of msgs) {
      const otro = m.emisorEe_id === id ? m.receptorEe_id : m.emisorEe_id;
      if (!porContraparte.has(otro)) porContraparte.set(otro, { ultimo: m, noLeidos: 0 });
      if (m.receptorEe_id === id && m.haSidoLeido === 0 && m.estaActivo === 1) porContraparte.get(otro)!.noLeidos++;
    }
    const ids = [...porContraparte.keys()];
    const ees = ids.length
      ? await this.prisma.empresaevento.findMany({
          where: { id: { in: ids } },
          include: { empresa: { select: { nombre: true, urlFotoPerfil: true, codigo: true } } },
        })
      : [];
    const empresaPorEe = new Map(ees.map((e) => [e.id, e.empresa]));
    return ids
      .map((otro) => {
        const { ultimo, noLeidos } = porContraparte.get(otro)!;
        const esStaff = otro === 0; // emisorEe_id 0 = equipo del evento (admin/técnico)
        const emp = empresaPorEe.get(otro);
        return {
          eeId: otro,
          nombre: esStaff ? 'Equipo del evento' : (emp?.nombre ?? 'Empresa'),
          codigo: esStaff ? null : (emp?.codigo ?? null),
          urlFotoPerfil: esStaff ? null : (emp?.urlFotoPerfil ?? null),
          esStaff,
          ultimoMensaje: ultimo.estaActivo === 0 ? 'Mensaje eliminado' : ultimo.contenido,
          esMio: ultimo.emisorEe_id === id,
          fecha: ultimo.fechaCreacion,
          noLeidos,
        };
      })
      .sort((a, b) => new Date(b.fecha).getTime() - new Date(a.fecha).getTime());
  }

  @Get('empresa/equipo')
  async directorioEquipo() {
    return this.prisma.usuario.findMany({
      where: { estaActivo: 1, rolEvento: { in: ['ADMINISTRADOR', 'TECNICO', 'TECNICO_EVENTOS'] } },
      select: { id: true, nombres: true, apellidoPaterno: true, rolEvento: true },
      orderBy: { nombres: 'asc' },
    });
  }

  @Get('empresa/mensajes')
  async getMensajes(@Query('eeId') eeId: string, @Query('otroEeId') otroEeId: string, @Req() req: any) {
    if (!eeId || !otroEeId) throw new BadRequestException('eeId y otroEeId requeridos');
    const a = Number(eeId);
    const b = Number(otroEeId);
    const { eventoId } = await this.mensajeria.contexto(req.user, 'empresa', a, b);
    // Al abrir la conversación, los mensajes entrantes quedan leídos
    await this.prisma.mensajeempresa.updateMany({
      where: { evento_id: eventoId, emisorEe_id: b, receptorEe_id: a, haSidoLeido: 0, estaActivo: 1 },
      data: { haSidoLeido: 1, creadoModificadoFecha: new Date() },
    });
    let msgs = await this.prisma.mensajeempresa.findMany({
      where: {
        evento_id: eventoId,
        OR: [
          { emisorEe_id: a, receptorEe_id: b },
          { emisorEe_id: b, receptorEe_id: a },
        ],
      },
      orderBy: { fechaCreacion: 'desc' },
      take: 200,
    });
    msgs = await this.mensajeria.visibles(req.user.sub, eventoId, req.user.role === 'EMPRESA' ? 'empresa' : 'staff', req.user.role === 'EMPRESA' ? Number(eeId) : 0, msgs.reverse());
    const euIds = [...new Set(msgs.map((m) => m.empresa_usuario_id).filter((x): x is number => !!x))];
    const eus = euIds.length
      ? await this.prisma.empresa_usuario.findMany({
          where: { id: { in: euIds } },
          include: { usuario: { select: { nombres: true, apellidoPaterno: true } } },
        })
      : [];
    const autorPorEu = new Map(eus.map((e) => [e.id, `${e.usuario.nombres} ${e.usuario.apellidoPaterno}`]));
    return msgs.map((m) => {
      // Mensajes del equipo del evento: mostrar el nombre/rol del staff que escribió.
      const autorStaff = m.remitenteRol
        ? `${m.remitenteNombre ?? 'Equipo del evento'} · ${m.remitenteRol === 'ADMIN' ? 'Administrador' : 'Técnico'}`
        : null;
      return {
        id: m.id,
        esMio: m.emisorEe_id === a,
        esStaff: m.emisorEe_id === 0,
        contenido: m.estaActivo === 0 ? 'Mensaje eliminado' : m.contenido,
        eliminado: m.estaActivo === 0,
        editado: !!m.fechaEdicion,
        puedeModificar: m.estaActivo === 1 && (m.remitenteUsuario_id === req.user.sub || req.user.euIds?.includes(m.empresa_usuario_id)),
        autor: autorStaff ?? (m.empresa_usuario_id ? autorPorEu.get(m.empresa_usuario_id) ?? null : null),
        fecha: m.fechaCreacion,
      };
    });
  }

  @Post('empresa/mensajes')
  async enviarMensajeEmpresa(@Body() body: { eeId: number; euId: number; receptorEeId: number; contenido: string }, @Req() req?: any) {
    const { eeId, euId, receptorEeId, contenido } = body;
    if (!eeId || !euId || receptorEeId == null || !Number.isInteger(Number(receptorEeId)) || Number(receptorEeId) < 0 || !contenido?.trim())
      throw new BadRequestException('eeId, euId, receptorEeId y contenido son requeridos');
    exigir(errorTexto(contenido, 'El mensaje', { max: 1000, minLetras: 0 }));
    if (Number(eeId) === Number(receptorEeId))
      throw new BadRequestException('No puedes enviarte mensajes a tu propia empresa');
    if (req?.user) await this.mensajeria.contexto(req.user, 'empresa', Number(eeId), Number(receptorEeId));
    const eventoId = await this.getPrincipalEventoId();
    if (!eventoId) throw new BadRequestException('No hay un evento activo');
    const eu = await this.prisma.empresa_usuario.findFirst({
      where: { id: Number(euId), empresaevento_id: Number(eeId), estaActivo: 1 },
    });
    if (!eu) throw new BadRequestException('No tienes permiso para esta empresa');
    // Solo el encargado puede enviar mensajes en nombre de la empresa.
    if (eu.esResponsable !== 1)
      throw new BadRequestException('Solo el encargado de la empresa puede enviar mensajes');
    // Una empresa nunca inicia una conversación con el equipo del evento (0):
    // solo puede responder si un administrador o técnico le escribió primero.
    if (Number(receptorEeId) === 0) {
      const hiloDelEquipo = await this.prisma.mensajeempresa.findFirst({
        where: { evento_id: eventoId, emisorEe_id: 0, receptorEe_id: Number(eeId), estaActivo: 1 },
        select: { id: true },
      });
      if (!hiloDelEquipo)
        throw new ForbiddenException('Solo puedes responder a una conversación que el equipo del evento haya iniciado.');
      const respuesta = await this.prisma.mensajeempresa.create({
        data: {
          evento_id: eventoId, emisorEe_id: Number(eeId), receptorEe_id: 0,
          empresa_usuario_id: Number(euId), contenido: contenido.trim().slice(0, 1000),
          haSidoLeido: 0, estaActivo: 1,
        },
      });
      const empresaEmisora = await this.prisma.empresaevento.findUnique({
        where: { id: Number(eeId) }, select: { empresa: { select: { nombre: true } } },
      });
      try { this.notifGateway.emitirParaStaff('mensaje:nuevo', { deEeId: Number(eeId), titulo: 'Respuesta de empresa', mensaje: `${empresaEmisora?.empresa?.nombre ?? 'Una empresa'} respondió al equipo.` }); } catch {}
      return { ok: true, id: respuesta.id, fecha: respuesta.fechaCreacion };
    }
    await this.verificarEE(Number(receptorEeId));
    const msg = await this.prisma.mensajeempresa.create({
      data: {
        evento_id: eventoId,
        emisorEe_id: Number(eeId),
        receptorEe_id: Number(receptorEeId),
        empresa_usuario_id: Number(euId),
        contenido: contenido.trim().slice(0, 1000),
        haSidoLeido: 0,
        estaActivo: 1,
      },
    });
    const emisor = await this.prisma.empresaevento.findUnique({
      where: { id: Number(eeId) },
      select: { empresa: { select: { nombre: true } } },
    });
    await this.notificar(
      Number(receptorEeId),
      'mensaje:empresa',
      'Nuevo mensaje',
      `${emisor?.empresa?.nombre ?? 'Otra empresa'}: ${contenido.trim().slice(0, 200)}`,
      msg.id,
      'mensajeempresa',
    );
    // Evento especifico para que una conversacion abierta se refresque al instante.
    try { this.notifGateway.emitirParaEe(Number(receptorEeId), 'mensaje:nuevo', { deEeId: Number(eeId) }); } catch {}
    return { ok: true, id: msg.id, fecha: msg.fechaCreacion };
  }

  // ── Tickets de soporte: contacto directo empresa → equipo del evento ───────
  // Se conserva la consulta del historial; crear tickets que envíen mensajes
  // al equipo está bloqueado, igual que el envío directo a receptor 0.

  @Get('empresa/mensajes/soporte/estado')
  async getEstadoTicketSoporte(@Query('eeId') eeId: string) {
    if (!eeId) throw new BadRequestException('eeId requerido');
    const ticket = await this.prisma.ticketsoporte.findFirst({
      where: { empresaevento_id: Number(eeId), estado: 'ABIERTO', estaActivo: 1 },
      orderBy: { fechaApertura: 'desc' },
    });
    return { ticket };
  }

  @Post('empresa/mensajes/soporte')
  async abrirTicketSoporte(@Body() _body: { eeId: number; euId: number; contenido: string }) {
    throw new ForbiddenException('Los mensajes directos solo se pueden enviar entre empresas.');
  }

  @Get('staff/tickets')
  async getTicketsSoporte(@Query('estado') estado?: string) {
    const eventoId = await this.getPrincipalEventoId();
    if (!eventoId) return [];
    const where: any = { evento_id: eventoId, estaActivo: 1 };
    if (estado && estado !== 'TODOS') where.estado = estado;
    const tickets = await this.prisma.ticketsoporte.findMany({
      where,
      orderBy: [{ estado: 'asc' }, { fechaApertura: 'desc' }],
      include: {
        empresaevento: { include: { empresa: { select: { nombre: true, urlFotoPerfil: true, codigo: true } } } },
        cerradoPor: { select: { nombres: true, apellidoPaterno: true } },
      },
    });
    return tickets.map((t) => ({
      id: t.id,
      estado: t.estado,
      fechaApertura: t.fechaApertura,
      fechaCierre: t.fechaCierre,
      eeId: t.empresaevento_id,
      empresaNombre: t.empresaevento.empresa.nombre,
      empresaUrlFoto: t.empresaevento.empresa.urlFotoPerfil,
      empresaCodigo: t.empresaevento.empresa.codigo,
      cerradoPor: t.cerradoPor ? `${t.cerradoPor.nombres} ${t.cerradoPor.apellidoPaterno}` : null,
    }));
  }

  @Put('staff/tickets/:id/cerrar')
  async cerrarTicketSoporte(@Param('id') id: string, @Req() req: any) {
    const ticket = await this.prisma.ticketsoporte.findFirst({
      where: { id: Number(id), estado: 'ABIERTO', estaActivo: 1 },
    });
    if (!ticket) throw new BadRequestException('Ticket no encontrado o ya está cerrado');
    const usuarioId = Number(req.user?.sub) || null;
    await this.prisma.ticketsoporte.update({
      where: { id: ticket.id },
      data: { estado: 'CERRADO', fechaCierre: new Date(), cerradoPorUsuario_id: usuarioId },
    });
    const staff = usuarioId
      ? await this.prisma.usuario.findUnique({ where: { id: usuarioId }, select: { nombres: true, apellidoPaterno: true, rolEvento: true } })
      : null;
    const rol = staff?.rolEvento === 'ADMINISTRADOR' ? 'ADMIN' : 'TECNICO';
    const nombreStaff = staff ? `${staff.nombres} ${staff.apellidoPaterno}`.trim() : 'Equipo del evento';
    const cierre = await this.prisma.mensajeempresa.create({
      data: {
        evento_id: ticket.evento_id, emisorEe_id: 0, receptorEe_id: ticket.empresaevento_id,
        empresa_usuario_id: null, remitenteRol: rol, remitenteNombre: nombreStaff,
        contenido: 'El equipo técnico cerró este ticket de soporte. Si necesitas algo más, puedes abrir uno nuevo.',
        haSidoLeido: 0, estaActivo: 1,
      },
    });
    try { this.notifGateway.emitirParaEe(ticket.empresaevento_id, 'mensaje:nuevo', { deEeId: 0 }); } catch {}
    await this.notificar(
      ticket.empresaevento_id, 'ticket:cerrado', 'Ticket de soporte cerrado',
      'El equipo técnico cerró tu ticket de soporte.', cierre.id, 'mensajeempresa',
    );
    return { ok: true };
  }

  // ── Mensajería: bandeja de admin/técnico ────────────────────────────────────
  // El staff comparte un único buzón (emisorEe_id/receptorEe_id = 0 = "equipo
  // del evento"): tanto lo que el staff envía (POST staff/mensajes) como lo
  // que una empresa le escribe al staff (POST empresa/mensajes con
  // receptorEeId=0) aparece aquí, agrupado por empresa.

  @Get('staff/mensajes/conversaciones')
  async getConversacionesStaff(@Req() req: any) {
    const eventoId = await this.getPrincipalEventoId();
    if (!eventoId) return [];
    let msgs = await this.prisma.mensajeempresa.findMany({
      where: { evento_id: eventoId, OR: [{ emisorEe_id: 0 }, { receptorEe_id: 0 }] },
      orderBy: { fechaCreacion: 'desc' },
    });
    msgs = await this.mensajeria.visibles(req.user.sub, eventoId, 'staff', 0, msgs);
    const porEmpresa = new Map<number, any[]>();
    for (const m of msgs) {
      const eeId = m.emisorEe_id === 0 ? m.receptorEe_id : m.emisorEe_id;
      if (!porEmpresa.has(eeId)) porEmpresa.set(eeId, []);
      porEmpresa.get(eeId)!.push(m);
    }
    const ids = [...porEmpresa.keys()];
    const ees = ids.length
      ? await this.prisma.empresaevento.findMany({
          where: { id: { in: ids } },
          include: { empresa: { select: { nombre: true, urlFotoPerfil: true, codigo: true } } },
        })
      : [];
    const empresaPorEe = new Map(ees.map((e) => [e.id, e.empresa]));
    return ids
      .map((eeId) => {
        const lista = porEmpresa.get(eeId)!;
        const ultimo = lista[0];
        const emp = empresaPorEe.get(eeId);
        const noLeidos = lista.filter((m) => m.receptorEe_id === 0 && m.haSidoLeido === 0).length;
        return {
          eeId,
          nombre: emp?.nombre ?? 'Empresa',
          codigo: emp?.codigo ?? null,
          urlFotoPerfil: emp?.urlFotoPerfil ?? null,
          ultimoMensaje: ultimo.contenido,
          esMio: ultimo.emisorEe_id === 0,
          fecha: ultimo.fechaCreacion,
          noLeidos,
        };
      })
      .sort((a, b) => new Date(b.fecha).getTime() - new Date(a.fecha).getTime());
  }

  @Get('staff/mensajes/no-leidos')
  async getNoLeidosStaff(@Req() req: any) {
    const eventoId = await this.getPrincipalEventoId();
    if (!eventoId) return { count: 0 };
    const messages = await this.prisma.mensajeempresa.findMany({
      where: { evento_id: eventoId, estaActivo: 1, receptorEe_id: 0, haSidoLeido: 0 },
    });
    const directos = await this.prisma.mensajeinterno.count({
      where: { evento_id: eventoId, estaActivo: 1, destinatario_id: Number(req.user.sub), haSidoLeido: 0 },
    });
    return { count: (await this.mensajeria.visibles(req.user.sub, eventoId, 'staff', 0, messages)).length + directos };
  }

  @Get('staff/mensajes')
  async getMensajesStaff(@Query('eeId') eeId: string, @Req() req: any) {
    if (!eeId) throw new BadRequestException('eeId requerido');
    const eventoId = await this.getPrincipalEventoId();
    if (!eventoId) return [];
    const id = Number(eeId);
    await this.mensajeria.contexto(req.user, 'staff', 0, id);
    // Al abrir la conversación, los mensajes entrantes (de la empresa hacia el
    // staff) quedan leídos.
    await this.prisma.mensajeempresa.updateMany({
      where: { evento_id: eventoId, emisorEe_id: id, receptorEe_id: 0, haSidoLeido: 0, estaActivo: 1 },
      data: { haSidoLeido: 1, creadoModificadoFecha: new Date() },
    });
    let msgs = await this.prisma.mensajeempresa.findMany({
      where: {
        evento_id: eventoId,
        OR: [{ emisorEe_id: 0, receptorEe_id: id }, { emisorEe_id: id, receptorEe_id: 0 }],
      },
      orderBy: { fechaCreacion: 'desc' },
      take: 200,
    });
    msgs = await this.mensajeria.visibles(req.user.sub, eventoId, req.user.role === 'EMPRESA' ? 'empresa' : 'staff', req.user.role === 'EMPRESA' ? Number(eeId) : 0, msgs.reverse());
    const euIds = [...new Set(msgs.map((m) => m.empresa_usuario_id).filter((x): x is number => !!x))];
    const eus = euIds.length
      ? await this.prisma.empresa_usuario.findMany({
          where: { id: { in: euIds } },
          include: { usuario: { select: { nombres: true, apellidoPaterno: true } } },
        })
      : [];
    const autorPorEu = new Map(eus.map((e) => [e.id, `${e.usuario.nombres} ${e.usuario.apellidoPaterno}`]));
    return msgs.map((m) => ({
      id: m.id,
      esMio: m.emisorEe_id === 0,
      contenido: m.estaActivo === 0 ? 'Mensaje eliminado' : m.contenido,
        eliminado: m.estaActivo === 0,
        editado: !!m.fechaEdicion,
        puedeModificar: m.estaActivo === 1 && (m.remitenteUsuario_id === req.user.sub || req.user.euIds?.includes(m.empresa_usuario_id)),
      autor: m.emisorEe_id === 0
        ? (m.remitenteNombre ? `${m.remitenteNombre} · ${m.remitenteRol === 'ADMIN' ? 'Administrador' : 'Técnico'}` : null)
        : (m.empresa_usuario_id ? autorPorEu.get(m.empresa_usuario_id) ?? null : null),
      fecha: m.fechaCreacion,
    }));
  }

  // Admin/técnico envía un mensaje a una empresa (una sola vía). Aparece en la
  // sección Mensajes de la empresa como conversación "Equipo del evento".
  @Post('staff/mensajes')
  async enviarMensajeStaff(@Body() body: { usuarioId: number; receptorEeId: number; contenido: string }, @Req() req: any) {
    const usuarioId = req.user.sub;
    const { receptorEeId, contenido } = body;
    if (!usuarioId || !receptorEeId || !contenido?.trim())
      throw new BadRequestException('usuarioId, receptorEeId y contenido son requeridos');
    exigir(errorTexto(contenido, 'El mensaje', { max: 1000, minLetras: 0 }));
    const usuario = await this.prisma.usuario.findUnique({
      where: { id: Number(usuarioId) },
      select: { nombres: true, apellidoPaterno: true, apellidoMaterno: true, rolEvento: true },
    });
    if (!usuario) throw new BadRequestException('Usuario no encontrado');
    if (!['ADMINISTRADOR', 'TECNICO', 'TECNICO_EVENTOS'].includes(usuario.rolEvento))
      throw new BadRequestException('Solo administradores o técnicos pueden usar esta función');
    const eventoId = await this.getPrincipalEventoId();
    if (!eventoId) throw new BadRequestException('No hay un evento activo');
    await this.verificarEE(Number(receptorEeId));

    const rol = usuario.rolEvento === 'ADMINISTRADOR' ? 'ADMIN' : 'TECNICO';
    // Nombre y apellidos completos: la empresa ve quién le escribe.
    const nombre = `${usuario.nombres} ${usuario.apellidoPaterno} ${usuario.apellidoMaterno ?? ''}`.replace(/\s+/g, ' ').trim();
    const msg = await this.prisma.mensajeempresa.create({
      data: {
        evento_id: eventoId,
        emisorEe_id: 0, // centinela: equipo del evento
        receptorEe_id: Number(receptorEeId),
        empresa_usuario_id: null,
        remitenteUsuario_id: usuarioId,
        remitenteRol: rol,
        remitenteNombre: nombre,
        contenido: contenido.trim().slice(0, 1000),
        haSidoLeido: 0,
        estaActivo: 1,
      },
    });
    // Aviso en tiempo real + campanita a la empresa
    try {
      this.notifGateway.emitirParaEe(Number(receptorEeId), 'mensaje:nuevo', { deEeId: 0 });
    } catch {}
    await this.notificar(
      Number(receptorEeId),
      'mensaje:staff',
      'Mensaje del equipo del evento',
      contenido.trim().slice(0, 200),
      msg.id,
      'mensajeempresa',
    );
    return { ok: true, id: msg.id, fecha: msg.fechaCreacion };
  }

  // ── Chat interno del equipo (admin + técnicos) ──────────────────────────────
  // Un solo canal compartido por evento, no conversaciones 1 a 1: todo el
  // staff ve y puede escribir en el mismo tablón para coordinarse.

  @Get('staff/chat-interno')
  async getChatInterno(@Req() req: any) {
    const eventoId = await this.getPrincipalEventoId();
    if (!eventoId) return [];
    let mensajes = await this.prisma.mensajeinterno.findMany({
      // Los mensajes 1 a 1 (con destinatario) no son del tablón compartido.
      where: { evento_id: eventoId, destinatario_id: null },
      orderBy: { fechaCreacion: 'desc' },
      take: 300,
    });
    mensajes = await this.mensajeria.visibles(req.user.sub, eventoId, 'interno', 0, mensajes);
    return mensajes.reverse().map(m => ({ ...m, contenido: m.estaActivo === 0 ? 'Mensaje eliminado' : m.contenido, eliminado: m.estaActivo === 0, editado: !!m.fechaEdicion, puedeModificar: m.estaActivo === 1 && m.usuario_id === req.user.sub }));
  }

  @Post('staff/chat-interno')
  async enviarChatInterno(@Body() body: { usuarioId: number; contenido: string }, @Req() req: any) {
    const usuarioId = req.user.sub;
    const { contenido } = body;
    if (!usuarioId || !contenido?.trim())
      throw new BadRequestException('usuarioId y contenido son requeridos');
    exigir(errorTexto(contenido, 'El mensaje', { max: 1000, minLetras: 0 }));
    const usuario = await this.prisma.usuario.findUnique({
      where: { id: Number(usuarioId) },
      select: { nombres: true, apellidoPaterno: true, rolEvento: true },
    });
    if (!usuario) throw new BadRequestException('Usuario no encontrado');
    if (!['ADMINISTRADOR', 'TECNICO', 'TECNICO_EVENTOS'].includes(usuario.rolEvento))
      throw new BadRequestException('Solo el equipo del evento puede usar este chat');
    const eventoId = await this.getPrincipalEventoId();
    if (!eventoId) throw new BadRequestException('No hay un evento activo');

    const rol = usuario.rolEvento === 'ADMINISTRADOR' ? 'ADMIN' : 'TECNICO';
    const msg = await this.prisma.mensajeinterno.create({
      data: {
        evento_id: eventoId,
        usuario_id: Number(usuarioId),
        autorNombre: `${usuario.nombres} ${usuario.apellidoPaterno}`.trim(),
        autorRol: rol,
        contenido: contenido.trim().slice(0, 1000),
        estaActivo: 1,
      },
    });
    try { this.notifGateway.emitirParaStaff('chat-interno:nuevo', { id: msg.id, titulo: 'Chat del equipo', mensaje: 'Hay un nuevo mensaje del equipo.', excludeUserId: usuarioId }); } catch {}
    return msg;
  }

  // ── Mensajes 1 a 1 dentro del equipo ────────────────────────────────────────
  // Un administrador puede escribirle a cualquiera del equipo; un técnico solo a
  // otros técnicos (y a empresas por staff/mensajes). Un técnico únicamente
  // puede contestar a un administrador si este le escribió primero.

  private etiquetaRolStaff(rol: string) {
    return rol === 'ADMINISTRADOR' ? 'Administrador' : 'Técnico';
  }

  @Get('staff/directo/destinatarios')
  async destinatariosDirecto(@Query('tipo') tipo: string, @Req() req: any) {
    if (tipo !== 'administradores' && tipo !== 'tecnicos') throw new BadRequestException('Tipo de destinatario inválido');
    if (tipo === 'administradores' && req.user.role !== 'ADMINISTRADOR')
      throw new ForbiddenException('Solo un administrador puede escribirle a otros administradores.');
    const usuarios = await this.prisma.usuario.findMany({
      where: {
        estaActivo: 1, id: { not: Number(req.user.sub) },
        rolEvento: { in: tipo === 'administradores' ? ['ADMINISTRADOR'] : ['TECNICO', 'TECNICO_EVENTOS'] },
      },
      select: { id: true, nombres: true, apellidoPaterno: true, apellidoMaterno: true, urlFotoPerfil: true, rolEvento: true },
      orderBy: { nombres: 'asc' },
    });
    return usuarios.map((u) => ({
      id: u.id,
      nombre: `${u.nombres} ${u.apellidoPaterno} ${u.apellidoMaterno ?? ''}`.replace(/\s+/g, ' ').trim(),
      rol: this.etiquetaRolStaff(u.rolEvento),
      urlFotoPerfil: u.urlFotoPerfil,
    }));
  }

  @Get('staff/directo/conversaciones')
  async conversacionesDirecto(@Req() req: any) {
    const eventoId = await this.getPrincipalEventoId();
    if (!eventoId) return [];
    const yo = Number(req.user.sub);
    const msgs = await this.prisma.mensajeinterno.findMany({
      where: { evento_id: eventoId, estaActivo: 1, destinatario_id: { not: null }, OR: [{ usuario_id: yo }, { destinatario_id: yo }] },
      orderBy: { fechaCreacion: 'desc' }, take: 500,
    });
    const porPersona = new Map<number, { ultimo: any; noLeidos: number }>();
    for (const m of msgs) {
      const otro = m.usuario_id === yo ? m.destinatario_id! : m.usuario_id;
      if (!porPersona.has(otro)) porPersona.set(otro, { ultimo: m, noLeidos: 0 });
      if (m.destinatario_id === yo && m.haSidoLeido === 0) porPersona.get(otro)!.noLeidos++;
    }
    const ids = [...porPersona.keys()];
    const usuarios = ids.length
      ? await this.prisma.usuario.findMany({
          where: { id: { in: ids } },
          select: { id: true, nombres: true, apellidoPaterno: true, apellidoMaterno: true, urlFotoPerfil: true, rolEvento: true },
        })
      : [];
    const porId = new Map(usuarios.map((u) => [u.id, u]));
    return ids.map((id) => {
      const u = porId.get(id);
      const { ultimo, noLeidos } = porPersona.get(id)!;
      return {
        usuarioId: id,
        nombre: u ? `${u.nombres} ${u.apellidoPaterno} ${u.apellidoMaterno ?? ''}`.replace(/\s+/g, ' ').trim() : 'Usuario',
        rol: u ? this.etiquetaRolStaff(u.rolEvento) : 'Equipo',
        urlFotoPerfil: u?.urlFotoPerfil ?? null,
        ultimoMensaje: ultimo.contenido, esMio: ultimo.usuario_id === yo, fecha: ultimo.fechaCreacion, noLeidos,
      };
    }).sort((a, b) => new Date(b.fecha).getTime() - new Date(a.fecha).getTime());
  }

  @Get('staff/directo')
  async mensajesDirecto(@Query('conId') conId: string, @Req() req: any) {
    const eventoId = await this.getPrincipalEventoId();
    const otro = Number(conId);
    if (!eventoId || !otro) return [];
    const yo = Number(req.user.sub);
    await this.prisma.mensajeinterno.updateMany({
      where: { evento_id: eventoId, usuario_id: otro, destinatario_id: yo, haSidoLeido: 0 },
      data: { haSidoLeido: 1 },
    });
    const msgs = await this.prisma.mensajeinterno.findMany({
      where: { evento_id: eventoId, estaActivo: 1, OR: [{ usuario_id: yo, destinatario_id: otro }, { usuario_id: otro, destinatario_id: yo }] },
      orderBy: { fechaCreacion: 'asc' }, take: 300,
    });
    return msgs.map((m) => ({
      id: m.id, esMio: m.usuario_id === yo, contenido: m.contenido,
      autor: `${m.autorNombre} · ${m.autorRol === 'ADMIN' ? 'Administrador' : 'Técnico'}`, fecha: m.fechaCreacion,
    }));
  }

  @Post('staff/directo')
  async enviarDirecto(@Body() body: { receptorId: number; contenido: string }, @Req() req: any) {
    const yo = Number(req.user.sub);
    const receptorId = Number(body.receptorId);
    if (!receptorId || !body.contenido?.trim()) throw new BadRequestException('receptorId y contenido son requeridos');
    exigir(errorTexto(body.contenido, 'El mensaje', { max: 1000, minLetras: 0 }));
    if (receptorId === yo) throw new BadRequestException('No puedes escribirte a ti mismo.');
    const eventoId = await this.getPrincipalEventoId();
    if (!eventoId) throw new BadRequestException('No hay un evento activo');
    const [emisor, receptor] = await Promise.all([
      this.prisma.usuario.findFirst({ where: { id: yo, estaActivo: 1 }, select: { nombres: true, apellidoPaterno: true, apellidoMaterno: true, rolEvento: true } }),
      this.prisma.usuario.findFirst({ where: { id: receptorId, estaActivo: 1 }, select: { rolEvento: true } }),
    ]);
    const ROLES = ['ADMINISTRADOR', 'TECNICO', 'TECNICO_EVENTOS'];
    if (!emisor || !ROLES.includes(emisor.rolEvento)) throw new ForbiddenException('Solo el equipo del evento puede usar esta función');
    if (!receptor || !ROLES.includes(receptor.rolEvento)) throw new BadRequestException('El destinatario no pertenece al equipo del evento.');
    // Un técnico no inicia conversaciones con administradores: solo responde.
    if (emisor.rolEvento !== 'ADMINISTRADOR' && receptor.rolEvento === 'ADMINISTRADOR') {
      const previo = await this.prisma.mensajeinterno.findFirst({
        where: { evento_id: eventoId, usuario_id: receptorId, destinatario_id: yo, estaActivo: 1 }, select: { id: true },
      });
      if (!previo) throw new ForbiddenException('Solo puedes responder a un administrador que te escribió primero.');
    }
    const msg = await this.prisma.mensajeinterno.create({
      data: {
        evento_id: eventoId, usuario_id: yo, destinatario_id: receptorId, haSidoLeido: 0,
        autorNombre: `${emisor.nombres} ${emisor.apellidoPaterno} ${emisor.apellidoMaterno ?? ''}`.replace(/\s+/g, ' ').trim(),
        autorRol: emisor.rolEvento === 'ADMINISTRADOR' ? 'ADMIN' : 'TECNICO',
        contenido: body.contenido.trim().slice(0, 1000), estaActivo: 1,
      },
    });
    try { this.notifGateway.emitirParaUsuario(receptorId, 'mensajes:actualizados', { eventoId }); } catch {}
    return { ok: true, id: msg.id, fecha: msg.fechaCreacion };
  }

  @Get('empresa/horarios')
  async getHorariosDisponibles(
    @Query('eeId') eeId: string,
    @Query('eeReceptoraId') eeReceptoraIdRaw: string,
    @Query('excludeReunionId') excludeReunionId?: string,
    @Query('solicitudId') solicitudId?: string,
    ignorarDisponibilidadPersonalizada = false,
    usarJornadaTecnica = false,
  ) {
    if (!eeId || Number.isNaN(Number(eeId))) throw new BadRequestException('eeId requerido');
    let eeReceptoraId = eeReceptoraIdRaw;
    // Al editar una solicitud, el frontend puede mandar solo el id de la solicitud;
    // aquí se deduce la empresa receptora (evita depender de que la lista traiga el id).
    if ((!eeReceptoraId || Number.isNaN(Number(eeReceptoraId))) && solicitudId) {
      const sol = await this.prisma.solicitudreunion.findUnique({
        where: { id: Number(solicitudId) },
        select: { empresaEvento_id: true, empresaEventorReceptora_id: true },
      });
      if (sol) {
        eeReceptoraId = String(sol.empresaEvento_id === Number(eeId) ? sol.empresaEventorReceptora_id : sol.empresaEvento_id);
      }
    }
    if (!eeReceptoraId || Number.isNaN(Number(eeReceptoraId)))
      throw new BadRequestException('No se pudo determinar la empresa receptora');
    const [inscripcionA, inscripcionB] = await Promise.all([
      this.prisma.empresaevento.findUnique({
        where: { id: Number(eeId) },
        select: { evento_id: true, estaActivo: true, horariosDisponibilidadJson: true },
      }),
      this.prisma.empresaevento.findUnique({
        where: { id: Number(eeReceptoraId) },
        select: { evento_id: true, estaActivo: true, horariosDisponibilidadJson: true },
      }),
    ]);
    if (!inscripcionA || !inscripcionB || inscripcionA.estaActivo === 0 || inscripcionB.estaActivo === 0)
      throw new BadRequestException('Una de las empresas ya no está activa en el evento.');
    if (inscripcionA.evento_id !== inscripcionB.evento_id)
      throw new BadRequestException('Las empresas deben pertenecer al mismo evento.');
    const eventoId = inscripcionA.evento_id;
    const evento = await this.prisma.evento.findUnique({ where: { id: eventoId } });
    if (!evento) return { duracionMinutos: 0, horarios: [] };

    // La agenda usa una grilla fija de duración + descanso configurados. Lo
    // ocupado o pendiente se conserva en la respuesta para mostrarlo en rojo.
    const franjas = usarJornadaTecnica ? this.generarCandidatosInicioTecnico(evento) : this.generarFranjas(evento);
    if (franjas.length === 0) return { duracionMinutos: evento.duracionReunion, horarios: [] };

    const excludeId = excludeReunionId ? Number(excludeReunionId) : undefined;

    const [bloqueosA, bloqueosB, rangosReceptora] = await Promise.all([
      this.prisma.empresa_bloqueo.findMany({ where: { empresaevento_id: Number(eeId), estaActivo: 1 } }),
      this.prisma.empresa_bloqueo.findMany({ where: { empresaevento_id: Number(eeReceptoraId), estaActivo: 1 } }),
      this.prisma.empresa_horario.findMany({ where: { empresaevento_id: Number(eeReceptoraId), estaActivo: 1 } }),
    ]);

    const reunionesA = await this.prisma.reunion.findMany({
      where: {
        evento_id: eventoId, estaActivo: 1,
        estadoReunion: { not: 'CANCELADA' },
        ...(excludeId ? { id: { not: excludeId } } : {}),
        solicitudreunion: { OR: [{ empresaEvento_id: Number(eeId) }, { empresaEventorReceptora_id: Number(eeId) }] },
      },
      select: { fechaHoraInicioReunion: true, fechaHoraFinReunion: true },
    });
    const reunionesB = await this.prisma.reunion.findMany({
      where: {
        evento_id: eventoId, estaActivo: 1,
        estadoReunion: { not: 'CANCELADA' },
        ...(excludeId ? { id: { not: excludeId } } : {}),
        solicitudreunion: { OR: [{ empresaEvento_id: Number(eeReceptoraId) }, { empresaEventorReceptora_id: Number(eeReceptoraId) }] },
      },
      select: { fechaHoraInicioReunion: true, fechaHoraFinReunion: true },
    });
    const [solicitudesPendientesA, solicitudesPendientesB] = await Promise.all([
      this.prisma.solicitudreunion.findMany({
        where: {
          ...(solicitudId ? { id: { not: Number(solicitudId) } } : {}),
          OR: [{ empresaEvento_id: Number(eeId) }, { empresaEventorReceptora_id: Number(eeId) }],
          estadoSolicitud: 'PENDIENTE', estaActivo: 1,
        },
        select: { fechaHoraInicioPropuesta: true, fechaHoraFinPropuesta: true },
      }),
      this.prisma.solicitudreunion.findMany({
        where: {
          ...(solicitudId ? { id: { not: Number(solicitudId) } } : {}),
          OR: [{ empresaEvento_id: Number(eeReceptoraId) }, { empresaEventorReceptora_id: Number(eeReceptoraId) }],
          estadoSolicitud: 'PENDIENTE', estaActivo: 1,
        },
        select: { fechaHoraInicioPropuesta: true, fechaHoraFinPropuesta: true },
      }),
    ]);

    // Solapamiento contra reuniones existentes, respetando el descanso configurado
    // entre reuniones: una reunión existente "ocupa" su horario ± tiempoEntreReuniones.
    const bufMs = (evento.tiempoEntreReuniones ?? 0) * 60000;
    const solapaCon = (r: { fechaHoraInicioReunion: Date; fechaHoraFinReunion: Date }, ini: Date, fin: Date) =>
      r.fechaHoraInicioReunion.getTime() - bufMs < fin.getTime() &&
      r.fechaHoraFinReunion.getTime() + bufMs > ini.getTime();
    const solapaSolicitud = (s: { fechaHoraInicioPropuesta: Date; fechaHoraFinPropuesta: Date }, ini: Date, fin: Date) =>
      s.fechaHoraInicioPropuesta.getTime() - bufMs < fin.getTime() &&
      s.fechaHoraFinPropuesta.getTime() + bufMs > ini.getTime();

    const hhmmDe = (d: Date) => {
      const bolivia = new Date(d.getTime() - 4 * 60 * 60000);
      return `${String(bolivia.getUTCHours()).padStart(2, '0')}:${String(bolivia.getUTCMinutes()).padStart(2, '0')}`;
    };
    const dentroDeRangoReceptora = (ini: Date, fin: Date) => {
      if (rangosReceptora.length === 0) return true;
      const iniHHMM = hhmmDe(ini);
      const finHHMM = hhmmDe(fin);
      // La reunión completa debe caber dentro de algún rango declarado por la receptora.
      return rangosReceptora.some((r) => iniHHMM >= r.desde_hora && finHHMM <= r.hasta_hora && iniHHMM < finHHMM);
    };

    // Bloqueos por solapamiento (no por timestamp exacto): un bloqueo guarda su
    // ventana inicio–fin, así que cualquier candidato que la toque queda descartado.
    // Esto además sobrevive a cambios posteriores en la config del evento.
    const dentroDeDisponibilidadPorDia = (json: string | null | undefined, ini: Date, fin: Date) => {
      if (!json) return true;
      try {
        const dias = JSON.parse(json);
        const dia = Array.isArray(dias) ? dias.find((d: any) => d?.fecha === claveFechaBolivia(ini)) : null;
        if (!dia) return true;
        if (dia.habilitado === false) return false;
        const iniHHMM = hhmmDe(ini), finHHMM = hhmmDe(fin);
        return Array.isArray(dia.rangos) && dia.rangos.some((r: any) => iniHHMM >= r.desde && finHHMM <= r.hasta);
      } catch { return true; }
    };

    const chocaConBloqueo = (bloqueos: { inicio: Date; fin: Date }[], ini: Date, fin: Date) =>
      bloqueos.some((b) => new Date(b.inicio) < fin && new Date(b.fin) > ini);

    const ahora = new Date();
    const agenda = franjas.map((f) => {
      const pasado = f.inicio <= ahora;
      const reunionOcupada = reunionesA.some((r) => solapaCon(r, f.inicio, f.fin)) ||
        reunionesB.some((r) => solapaCon(r, f.inicio, f.fin));
      const solicitudPendiente = solicitudesPendientesA.some((s) => solapaSolicitud(s, f.inicio, f.fin)) ||
        solicitudesPendientesB.some((s) => solapaSolicitud(s, f.inicio, f.fin));
      const fueraDisponibilidad = !ignorarDisponibilidadPersonalizada && (
        chocaConBloqueo(bloqueosA as any, f.inicio, f.fin) ||
        chocaConBloqueo(bloqueosB as any, f.inicio, f.fin) ||
        !dentroDeRangoReceptora(f.inicio, f.fin) ||
        !dentroDeDisponibilidadPorDia(inscripcionA?.horariosDisponibilidadJson, f.inicio, f.fin) ||
        !dentroDeDisponibilidadPorDia(inscripcionB?.horariosDisponibilidadJson, f.inicio, f.fin)
      );
      const disponible = !pasado && !reunionOcupada && !solicitudPendiente && !fueraDisponibilidad;
      // "pasado" va primero: una franja que ya pasó nunca debe mostrarse como
      // seleccionable aunque también coincida con una reunión u otra causa.
      const estado = disponible ? 'DISPONIBLE'
        : pasado ? 'PASADO'
        : solicitudPendiente ? 'PENDIENTE'
        : reunionOcupada ? 'OCUPADO'
        : 'NO_DISPONIBLE';
      return { inicio: f.inicio.toISOString(), fin: f.fin.toISOString(), disponible, estado };
    });
    const disponibles = agenda.filter((f) => f.disponible);

    return {
      duracionMinutos: evento.duracionReunion,
      tiempoEntreReuniones: evento.tiempoEntreReuniones,
      horarios: disponibles.map((f) => ({ inicio: f.inicio, fin: f.fin })),
      agenda,
    };
  }

  // El personal técnico usa el mismo cálculo de disponibilidad que las empresas,
  // pero mediante una ruta de su rol (las rutas /empresa están protegidas).
  @Get('tecnico/horarios')
  async getHorariosDisponiblesTecnico(
    @Query('eeId') eeId: string,
    @Query('eeReceptoraId') eeReceptoraId: string,
    @Query('excludeReunionId') excludeReunionId?: string,
  ) {
    return this.getHorariosDisponibles(eeId, eeReceptoraId, excludeReunionId, undefined, true, true);
  }

  @Get('empresa/mesas-disponibles')
  async getMesasDisponiblesEmpresa(
    @Query('inicio') inicio: string,
    @Query('fin') fin: string,
  ) {
    if (!inicio || !fin) throw new BadRequestException('inicio y fin requeridos');
    const eventoId = await this.getPrincipalEventoId();
    if (!eventoId) return [];
    const iniDate = new Date(inicio);
    const finDate = new Date(fin);

    // Tiempo de limpieza entre reuniones en la misma mesa (lo configura el admin
    // en tiempoEntreReuniones). Una mesa solo aparece libre si no tiene otra
    // reunión que se solape con [inicio - limpieza, fin + limpieza].
    const evento = await this.prisma.evento.findUnique({
      where: { id: eventoId },
      select: { tiempoEntreReuniones: true, cantidadTotalMesasEvento: true, capacidadPersonasPorMesa: true },
    });
    if (evento) {
      await this.sincronizarMesasEvento(eventoId, evento.cantidadTotalMesasEvento, evento.capacidadPersonasPorMesa);
    }
    const bufMs = (evento?.tiempoEntreReuniones ?? 0) * 60000;
    const iniConBuffer = new Date(iniDate.getTime() - bufMs);
    const finConBuffer = new Date(finDate.getTime() + bufMs);

    const todasMesas = await this.prisma.mesa.findMany({
      where: { evento_id: eventoId, estaActivo: 1, estaHabilitada: 1 },
      orderBy: { numeroMesa: 'asc' },
    });
    // Deduplicate by numeroMesa — keep lowest ID per number
    const seenMesa = new Map<number, typeof todasMesas[0]>();
    for (const m of todasMesas) {
      if (!seenMesa.has(m.numeroMesa)) seenMesa.set(m.numeroMesa, m);
    }
    const mesasUnicas = [...seenMesa.values()];
    const [reunionesEnSlot, solicitudesPendientes] = await Promise.all([
      this.prisma.reunion.findMany({
        where: {
          evento_id: eventoId, estaActivo: 1,
          estadoReunion: { not: 'CANCELADA' },
          fechaHoraInicioReunion: { lt: finConBuffer },
          fechaHoraFinReunion: { gt: iniConBuffer },
        },
        select: { mesa_id: true },
      }),
      this.prisma.solicitudreunion.findMany({
        where: {
          estaActivo: 1, estadoSolicitud: 'PENDIENTE', tipoReunion: 'PRESENCIAL',
          mesa_id: { not: null },
          fechaHoraInicioPropuesta: { lt: finConBuffer },
          fechaHoraFinPropuesta: { gt: iniConBuffer },
          empresaevento_solicitudreunion_empresaEvento_idToempresaevento: { evento_id: eventoId },
        },
        select: { mesa_id: true },
      }),
    ]);
    const ocupadasIds = new Set([
      ...reunionesEnSlot.map((r) => r.mesa_id).filter((id): id is number => id != null),
      ...solicitudesPendientes.map((s) => s.mesa_id).filter((id): id is number => id != null),
    ]);
    return mesasUnicas
      .filter((m) => !ocupadasIds.has(m.id))
      .map((m) => ({ id: m.id, numeroMesa: m.numeroMesa, capacidadPersonas: m.capacidadPersonas }));
  }

  @Get('tecnico/mesas-disponibles')
  async getMesasDisponiblesTecnico(
    @Query('inicio') inicio: string,
    @Query('fin') fin: string,
  ) {
    return this.getMesasDisponiblesEmpresa(inicio, fin);
  }

  // Ventanas ocupadas de UNA mesa en UNA fecha (reuniones confirmadas +
  // solicitudes pendientes), ya con el tiempo de limpieza (tiempoEntreReuniones)
  // aplicado a cada lado. Es la única restricción real que el técnico debe
  // respetar al agendar: puede elegir cualquier hora del día, salvo que choque
  // con una de estas ventanas en la mesa elegida.
  @Get('tecnico/mesas/:id/ocupacion')
  async getOcupacionMesaTecnico(
    @Param('id') id: string,
    @Query('fecha') fecha: string,
  ) {
    if (!fecha) throw new BadRequestException('fecha requerida (YYYY-MM-DD)');
    const eventoId = await this.getPrincipalEventoId();
    if (!eventoId) return { ocupado: [] };
    const evento = await this.prisma.evento.findUnique({
      where: { id: eventoId },
      select: { tiempoEntreReuniones: true },
    });
    const inicioDia = this.fechaHoraBolivia(fecha, 0, 0);
    const finDia = this.fechaHoraBolivia(fecha, 24, 0);
    const bufMs = (evento?.tiempoEntreReuniones ?? 0) * 60000;
    const [reuniones, pendientes] = await Promise.all([
      this.prisma.reunion.findMany({
        where: {
          mesa_id: Number(id), estaActivo: 1, estadoReunion: { not: 'CANCELADA' },
          fechaHoraInicioReunion: { lt: finDia }, fechaHoraFinReunion: { gt: inicioDia },
        },
        select: { fechaHoraInicioReunion: true, fechaHoraFinReunion: true },
      }),
      this.prisma.solicitudreunion.findMany({
        where: {
          mesa_id: Number(id), estaActivo: 1, estadoSolicitud: 'PENDIENTE', tipoReunion: 'PRESENCIAL',
          fechaHoraInicioPropuesta: { lt: finDia }, fechaHoraFinPropuesta: { gt: inicioDia },
        },
        select: { fechaHoraInicioPropuesta: true, fechaHoraFinPropuesta: true },
      }),
    ]);
    const ocupado = [
      ...reuniones.map((r) => ({
        inicio: new Date(r.fechaHoraInicioReunion.getTime() - bufMs),
        fin: new Date(r.fechaHoraFinReunion.getTime() + bufMs),
      })),
      ...pendientes.map((s) => ({
        inicio: new Date(s.fechaHoraInicioPropuesta.getTime() - bufMs),
        fin: new Date(s.fechaHoraFinPropuesta.getTime() + bufMs),
      })),
    ];
    return { ocupado: ocupado.map((o) => ({ inicio: o.inicio.toISOString(), fin: o.fin.toISOString() })) };
  }

  // ── Horarios disponibles (blocklist) ──────────────────────────────────────

  @Get('empresa/horarios-empresa/rangos')
  async getRangosHorario(@Query('eeId') eeId: string) {
    if (!eeId) throw new BadRequestException('eeId requerido');
    return this.prisma.empresa_horario.findMany({
      where: { empresaevento_id: Number(eeId), estaActivo: 1 },
      orderBy: { desde_hora: 'asc' },
    });
  }

  @Get('empresa/horarios-empresa/dias')
  async getDisponibilidadPorDia(@Query('eeId') eeId: string) {
    if (!eeId) throw new BadRequestException('eeId requerido');
    const inscripcion = await this.prisma.empresaevento.findUnique({
      where: { id: Number(eeId) }, include: { evento: true },
    });
    if (!inscripcion) throw new BadRequestException('Inscripción no encontrada');
    const ventanas = this.ventanasDiariasReunionesEvento(inscripcion.evento);
    const porFecha = new Map<string, { desde: string; hasta: string }[]>();
    for (const ventana of ventanas) {
      const fecha = claveFechaBolivia(ventana.start);
      const rangos = porFecha.get(fecha) ?? [];
      rangos.push({ desde: horaMinutoBolivia(ventana.start).hhmm, hasta: horaMinutoBolivia(ventana.end).hhmm });
      porFecha.set(fecha, rangos);
    }
    let dias: any[] = [];
    try { dias = JSON.parse(inscripcion.horariosDisponibilidadJson || '[]'); } catch { dias = []; }
    const configurado = Array.isArray(dias) && dias.length > 0;
    if (!configurado) dias = this.fechasReunionesEvento(inscripcion.evento).map((fecha) => ({
      fecha, habilitado: true, rangos: porFecha.get(fecha) ?? [],
    }));
    // Rangos horarios de reuniones definidos por el admin para cada día del
    // evento, para que la empresa vea contra qué límite debe configurar su
    // propia disponibilidad (independiente de si ya la configuró o no).
    const ventanasEvento = this.fechasReunionesEvento(inscripcion.evento).map((fecha) => ({
      fecha, rangos: porFecha.get(fecha) ?? [],
    }));
    return { configurado, dias, ventanasEvento };
  }

  @Post('empresa/horarios-empresa/dias')
  async guardarDisponibilidadPorDia(@Body() body: { eeId: number; dias: any[] }) {
    if (!body.eeId) throw new BadRequestException('eeId requerido');
    const inscripcion = await this.prisma.empresaevento.findUnique({
      where: { id: Number(body.eeId) }, include: { evento: true },
    });
    if (!inscripcion) throw new BadRequestException('Inscripción no encontrada');
    const ventanas = this.ventanasDiariasReunionesEvento(inscripcion.evento);
    const primera = ventanas[0];
    const dias = this.normalizarHorariosPorDia(
      body.dias,
      this.fechasReunionesEvento(inscripcion.evento),
      primera ? horaMinutoBolivia(primera.start).hhmm : '08:00',
      primera ? horaMinutoBolivia(primera.end).hhmm : '18:00',
      false,
    );
    const ventanasPorFecha = new Map<string, { desde: string; hasta: string }[]>();
    for (const ventana of ventanas) {
      const fecha = claveFechaBolivia(ventana.start);
      const actuales = ventanasPorFecha.get(fecha) ?? [];
      actuales.push({ desde: horaMinutoBolivia(ventana.start).hhmm, hasta: horaMinutoBolivia(ventana.end).hhmm });
      ventanasPorFecha.set(fecha, actuales);
    }
    const fueraDelEvento = dias.some((dia) => dia.habilitado && dia.rangos.some((rango) =>
      !(ventanasPorFecha.get(dia.fecha) ?? []).some((ventana) =>
        rango.desde >= ventana.desde && rango.hasta <= ventana.hasta
      )
    ));
    if (fueraDelEvento)
      throw new BadRequestException('Tu disponibilidad debe estar dentro de los horarios de reuniones definidos para cada día.');
    await this.prisma.empresaevento.update({
      where: { id: inscripcion.id },
      data: { horariosDisponibilidadJson: JSON.stringify(dias), creadoModificadoFecha: new Date() },
    });
    return { ok: true, configurado: true, dias };
  }

  @Post('empresa/horarios-empresa/rangos')
  async aplicarRangosHorario(@Body() body: { eeId: number; rangos: { desde: string; hasta: string }[] }) {
    const { eeId, rangos = [] } = body;
    if (!eeId) throw new BadRequestException('eeId requerido');

    const formatoHora = /^([01]\d|2[0-3]):[0-5]\d$/;
    const normalizados: { desde: string; hasta: string }[] = [];
    let huboChoque = false;
    for (const rango of rangos) {
      if (!formatoHora.test(rango.desde) || !formatoHora.test(rango.hasta) || rango.desde >= rango.hasta)
        throw new BadRequestException('Cada rango debe tener horas válidas y la hora inicial debe ser menor a la final.');
      const sinChoque = normalizados.filter((anterior) => {
        const choca = rango.desde < anterior.hasta && rango.hasta > anterior.desde;
        if (choca) huboChoque = true;
        return !choca;
      });
      normalizados.splice(0, normalizados.length, ...sinChoque, rango);
    }

    // Persist ranges
    await this.prisma.empresa_horario.updateMany({ where: { empresaevento_id: Number(eeId), estaActivo: 1 }, data: { estaActivo: 0 } });
    for (const r of normalizados) {
      await this.prisma.empresa_horario.create({
        data: { empresaevento_id: Number(eeId), desde_hora: r.desde, hasta_hora: r.hasta },
      });
    }

    // Recompute blocks: block every franja outside any saved range
    await this.prisma.empresa_bloqueo.updateMany({ where: { empresaevento_id: Number(eeId), estaActivo: 1 }, data: { estaActivo: 0 } });
    if (normalizados.length > 0) {
      const eventoId = await this.getPrincipalEventoId();
      const evento = eventoId ? await this.prisma.evento.findUnique({ where: { id: eventoId } }) : null;
      if (evento) {
        const franjas = this.generarFranjas(evento);
        for (const f of franjas) {
          const { hhmm } = horaMinutoBolivia(f.inicio);
          const dentroDeRango = normalizados.some((r) => hhmm >= r.desde && hhmm < r.hasta);
          if (!dentroDeRango) {
            await this.prisma.empresa_bloqueo.create({
              data: { empresaevento_id: Number(eeId), inicio: f.inicio, fin: f.fin },
            });
          }
        }
      }
    }
    return { ok: true, huboChoque, rangos: normalizados, mensaje: huboChoque ? 'Se detectó un choque de horarios. Se reemplazó el rango anterior por el nuevo.' : 'Horarios guardados correctamente.' };
  }

  @Get('empresa/horarios-empresa')
  async getHorariosEmpresa(@Query('eeId') eeId: string) {
    if (!eeId) throw new BadRequestException('eeId requerido');
    const eventoId = await this.getPrincipalEventoId();
    if (!eventoId) return [];
    const evento = await this.prisma.evento.findUnique({ where: { id: eventoId } });
    if (!evento) return [];

    const franjas = this.generarFranjas(evento);
    const bloqueos = await this.prisma.empresa_bloqueo.findMany({
      where: { empresaevento_id: Number(eeId), estaActivo: 1 },
    });

    return franjas.map((f) => {
      const inicio = f.inicio.toISOString();
      const fin = f.fin.toISOString();
      const bloqueado = bloqueos.some(
        (b) => new Date(b.inicio) < f.fin && new Date(b.fin) > f.inicio,
      );
      return { inicio, fin, disponible: !bloqueado };
    });
  }

  @Delete('empresa/horarios-empresa/todos')
  async resetHorariosEmpresa(@Query('eeId') eeId: string) {
    if (!eeId) throw new BadRequestException('eeId requerido');
    await this.prisma.empresa_bloqueo.updateMany({ where: { empresaevento_id: Number(eeId), estaActivo: 1 }, data: { estaActivo: 0 } });
    return { ok: true };
  }

  @Put('empresa/horarios-empresa/toggle')
  async toggleHorarioEmpresa(@Body() body: { eeId: number; inicio: string; fin: string }) {
    const { eeId, inicio, fin } = body;
    if (!eeId || !inicio || !fin) throw new BadRequestException('eeId, inicio y fin requeridos');

    const iniDate = new Date(inicio);
    const finDate = new Date(fin);
    const existing = await this.prisma.empresa_bloqueo.findFirst({
      where: { empresaevento_id: eeId, inicio: iniDate, estaActivo: 1 },
    });

    if (existing) {
      await this.prisma.empresa_bloqueo.update({ where: { id: existing.id }, data: { estaActivo: 0 } });
      return { disponible: true };
    } else {
      await this.prisma.empresa_bloqueo.create({
        data: { empresaevento_id: eeId, inicio: iniDate, fin: finDate },
      });
      return { disponible: false };
    }
  }

  // Elige una mesa libre en el horario dado, priorizando la que menos reuniones
  // tenga asignadas en todo el evento (en vez de siempre la de número más bajo).
  // Entre empatadas, se sortea para no favorecer siempre a la misma.
  private async elegirMesaBalanceada(
    eventoId: number,
    iniDate: Date,
    finDate: Date,
    excluirSolicitudId?: number,
  ): Promise<number | null> {
    // Respetar el tiempo de limpieza entre reuniones de la misma mesa.
    const evento = await this.prisma.evento.findUnique({ where: { id: eventoId }, select: { tiempoEntreReuniones: true } });
    const bufMs = (evento?.tiempoEntreReuniones ?? 0) * 60000;
    const iniConBuffer = new Date(iniDate.getTime() - bufMs);
    const finConBuffer = new Date(finDate.getTime() + bufMs);
    const [mesas, reunionesOcupadas, solicitudesOcupadas, conteos] = await Promise.all([
      this.prisma.mesa.findMany({
        where: { evento_id: eventoId, estaActivo: 1, estaHabilitada: 1 },
        select: { id: true },
      }),
      this.prisma.reunion.findMany({
        where: {
          evento_id: eventoId, estaActivo: 1, estadoReunion: { not: 'CANCELADA' },
          mesa_id: { not: null }, fechaHoraInicioReunion: { lt: finConBuffer }, fechaHoraFinReunion: { gt: iniConBuffer },
        },
        select: { mesa_id: true },
      }),
      this.prisma.solicitudreunion.findMany({
        where: {
          ...(excluirSolicitudId ? { id: { not: excluirSolicitudId } } : {}),
          estaActivo: 1, estadoSolicitud: 'PENDIENTE', tipoReunion: 'PRESENCIAL', mesa_id: { not: null },
          fechaHoraInicioPropuesta: { lt: finConBuffer }, fechaHoraFinPropuesta: { gt: iniConBuffer },
          empresaevento_solicitudreunion_empresaEvento_idToempresaevento: { evento_id: eventoId },
        },
        select: { mesa_id: true },
      }),
      this.prisma.reunion.groupBy({
        by: ['mesa_id'],
        where: { evento_id: eventoId, estaActivo: 1, estadoReunion: { not: 'CANCELADA' } },
        _count: { id: true },
      }),
    ]);
    const ocupadas = new Set([
      ...reunionesOcupadas.map((r) => r.mesa_id).filter((id): id is number => id != null),
      ...solicitudesOcupadas.map((s) => s.mesa_id).filter((id): id is number => id != null),
    ]);
    const mesasLibres = mesas.filter((m) => !ocupadas.has(m.id));
    if (mesasLibres.length === 0) return null;

    const usoPorMesa = new Map<number, number>(
      conteos.filter((c) => c.mesa_id != null).map((c) => [c.mesa_id as number, c._count.id]),
    );
    const ranked = mesasLibres
      .map((m) => ({ id: m.id, uso: usoPorMesa.get(m.id) ?? 0, rnd: Math.random() }))
      .sort((a, b) => a.uso - b.uso || a.rnd - b.rnd);
    return ranked[0].id;
  }

  @Post('empresa/solicitudes')
  async crearSolicitud(@Body() body: any) {
    const { eeId, eeReceptoraId, euId, tipo, inicio, fin, mesaId, mensaje } = body;
    if (!eeId || !eeReceptoraId || !euId || !tipo || !inicio || !fin)
      throw new BadRequestException('Campos requeridos: eeId, eeReceptoraId, euId, tipo, inicio, fin');
    if (Number(eeId) === Number(eeReceptoraId))
      throw new BadRequestException('No puedes solicitar una reunión contigo mismo');

    const tipoNormalizado = String(tipo).toUpperCase();
    if (!['PRESENCIAL', 'VIRTUAL'].includes(tipoNormalizado))
      throw new BadRequestException('El tipo de reunión debe ser PRESENCIAL o VIRTUAL');
    exigir(errorTexto(mensaje, 'El mensaje para la empresa', { min: 3, max: 505, minLetras: 2, obligatorio: false }));
    // El enlace virtual se asigna luego desde el panel técnico.
    const enlaceNormalizado = null;
    const eventoId = await this.getPrincipalEventoId();
    if (!eventoId) throw new BadRequestException('No hay un evento activo');
    await this.verificarEE(Number(eeId), eventoId);
    await this.verificarEE(Number(eeReceptoraId), eventoId);

    // Verificar pertenencia del eu al eeId
    const euRecord = await this.prisma.empresa_usuario.findFirst({
      where: { id: Number(euId), empresaevento_id: Number(eeId) },
    });
    if (!euRecord) throw new BadRequestException('No tienes permiso para esta empresa');

    const iniDate = new Date(inicio);
    const finDate = new Date(fin);

    // La disponibilidad se rige por las jornadas de reunión configuradas.
    const eventoCfg = eventoId
      ? await this.prisma.evento.findUnique({
          where: { id: eventoId },
          select: {
            fechaInicioEvento: true, fechaFinEvento: true,
            fechaInicioSolicitudes: true, fechaFinSolicitudes: true,
            duracionReunion: true, tiempoEntreReuniones: true,
            horariosReunionJson: true,
          },
        })
      : null;
    const ahora = new Date();
    if (!eventoCfg || Number.isNaN(iniDate.getTime()) || Number.isNaN(finDate.getTime()) || iniDate <= ahora)
      throw new BadRequestException('El horario de la reunión debe ser futuro y pertenecer al evento activo.');
    if (!this.horarioDentroDe(this.generarFranjas(eventoCfg), iniDate, finDate))
      throw new BadRequestException('El horario o la duración no corresponden a la jornada configurada del evento.');
    const disponibilidad = await this.getHorariosDisponibles(String(eeId), String(eeReceptoraId));
    if (!disponibilidad.agenda?.some((slot: any) =>
      slot.disponible && new Date(slot.inicio).getTime() === iniDate.getTime() && new Date(slot.fin).getTime() === finDate.getTime()
    )) throw new BadRequestException('Ese horario ya no está disponible para una de las empresas. Actualiza la agenda y elige otro.');
    // Evitar duplicado exacto: mismo emisor → mismo receptor, mismo horario, estado activo
    const duplicado = await this.prisma.solicitudreunion.findFirst({
      where: {
        estaActivo: 1,
        estadoSolicitud: { notIn: ['RECHAZADA', 'CANCELADA'] },
        fechaHoraInicioPropuesta: iniDate,
        empresaEvento_id: Number(eeId),
        empresaEventorReceptora_id: Number(eeReceptoraId),
      },
    });
    if (duplicado) throw new BadRequestException('Ya enviaste una solicitud para ese horario a esta empresa');

    let mesaAsignada: number | null = null;
    if (tipoNormalizado === 'PRESENCIAL') {
      mesaAsignada = mesaId ? Number(mesaId) : await this.elegirMesaBalanceada(eventoId, iniDate, finDate);
      if (!mesaAsignada) throw new BadRequestException('No hay mesas disponibles para ese horario');
      const mesaValida = await this.prisma.mesa.findFirst({
        where: { id: mesaAsignada, evento_id: eventoId, estaActivo: 1, estaHabilitada: 1 },
        select: { id: true },
      });
      if (!mesaValida) throw new BadRequestException('La mesa seleccionada no pertenece al evento activo o ya no está habilitada.');
    }
    const bufferMesaMs = (eventoCfg.tiempoEntreReuniones ?? 0) * 60000;
    const iniMesaConBuffer = new Date(iniDate.getTime() - bufferMesaMs);
    const finMesaConBuffer = new Date(finDate.getTime() + bufferMesaMs);
    let sol: any;
    try {
      sol = await this.prisma.$transaction(async (tx) => {
        if (mesaAsignada) {
          await tx.$queryRaw`SELECT 1::int AS locked FROM (SELECT pg_advisory_xact_lock(78421, ${mesaAsignada})) AS lock_row`;
          const [reunionOcupada, solicitudOcupada] = await Promise.all([
            tx.reunion.findFirst({
              where: {
                mesa_id: mesaAsignada, estaActivo: 1, estadoReunion: { not: 'CANCELADA' },
                fechaHoraInicioReunion: { lt: finMesaConBuffer }, fechaHoraFinReunion: { gt: iniMesaConBuffer },
              },
            }),
            tx.solicitudreunion.findFirst({
              where: {
                mesa_id: mesaAsignada, estaActivo: 1, estadoSolicitud: 'PENDIENTE', tipoReunion: 'PRESENCIAL',
                fechaHoraInicioPropuesta: { lt: finMesaConBuffer }, fechaHoraFinPropuesta: { gt: iniMesaConBuffer },
                empresaevento_solicitudreunion_empresaEvento_idToempresaevento: { evento_id: eventoId },
              },
            }),
          ]);
          if (reunionOcupada || solicitudOcupada)
            throw new BadRequestException('La mesa seleccionada acaba de ser reservada. Elige otra mesa.');
        }
        return tx.solicitudreunion.create({
          data: {
            empresaEvento_id: Number(eeId),
            empresaEventorReceptora_id: Number(eeReceptoraId),
            empresa_usuarioResponsableSolicitud: Number(euId),
            tipoReunion: tipoNormalizado,
            enlaceReunionVirtual: enlaceNormalizado,
            fechaHoraInicioPropuesta: iniDate,
            fechaHoraFinPropuesta: finDate,
            mensajeParaEmpresaReceptora: mensaje || null,
            estadoSolicitud: 'PENDIENTE',
            mesa_id: mesaAsignada,
            estaActivo: 1,
          },
        });
      }, { isolationLevel: 'Serializable' });
    } catch (error) {
      this.errorAgendaAmigable(error);
    }

    const emisora = await this.prisma.empresaevento.findUnique({
      where: { id: Number(eeId) },
      include: { empresa: { select: { nombre: true } } },
    });
    await this.notificar(Number(eeReceptoraId), 'solicitud:nueva', 'Nueva solicitud de reunión',
      `${(emisora as any)?.empresa?.nombre ?? 'Una empresa'} te envió una solicitud de reunión. Revísala en Solicitudes.`,
      sol.id, 'solicitudreunion');

    return { ...sol, mesaId: mesaAsignada };
  }

  @Get('empresa/solicitudes')
  async getSolicitudesEmpresa(@Query('eeId') eeId: string) {
    if (!eeId) throw new BadRequestException('eeId requerido');
    const inscripcion = await this.prisma.empresaevento.findFirst({
      where: { id: Number(eeId), estaActivo: 1, empresa: { estaActivo: 1 } },
      include: { evento: true },
    });
    if (!inscripcion?.evento) throw new BadRequestException('Inscripción no activa');
    const solicitudes = await this.prisma.solicitudreunion.findMany({
      where: { AND: [this.filtroSolicitudOperativa(inscripcion.evento), {
        OR: [
          { empresaEvento_id: Number(eeId) },
          { empresaEventorReceptora_id: Number(eeId) },
        ],
      }] },
      include: {
        empresaevento_solicitudreunion_empresaEvento_idToempresaevento: {
          include: { empresa: { select: { id: true, codigo: true, nombre: true, rubro: true, urlFotoPerfil: true } } },
        },
        empresaevento_solicitudreunion_empresaEventorReceptora_idToempresaevento: {
          include: { empresa: { select: { id: true, codigo: true, nombre: true, rubro: true, urlFotoPerfil: true } } },
        },
        mesa: { select: { id: true, numeroMesa: true } },
        reunion: {
          where: { estaActivo: 1 },
          select: { id: true, estadoReunion: true, mesa_id: true, mesa: { select: { numeroMesa: true } } },
        },
      },
      orderBy: { fechaCreacion: 'desc' },
    });

    // Detectar conflictos: solicitudes recibidas PENDIENTE que colisionan con otra del mismo receptor+horario
    return await Promise.all(solicitudes.map(async (s) => {
      let tieneConflicto = false;
      if (s.estadoSolicitud === 'PENDIENTE') {
        const colision = await this.prisma.solicitudreunion.findFirst({
          where: {
            id: { not: s.id },
            estaActivo: 1,
            estadoSolicitud: 'PENDIENTE',
            OR: [
              ...(s.mesa_id ? [{ mesa_id: s.mesa_id }] : []),
              { empresaEvento_id: s.empresaEvento_id },
            ],
            fechaHoraInicioPropuesta: { lt: s.fechaHoraFinPropuesta },
            fechaHoraFinPropuesta: { gt: s.fechaHoraInicioPropuesta },
          },
        });
        tieneConflicto = !!colision;
      }
      return {
        id: s.id,
        tipo: s.tipoReunion,
        inicio: s.fechaHoraInicioPropuesta,
        fin: s.fechaHoraFinPropuesta,
        estado: s.estadoSolicitud,
        enlace: s.enlaceReunionVirtual,
        mensaje: s.mensajeParaEmpresaReceptora,
        motivo: s.motivoRechazoSolicitud,
        mesa_id: s.mesa_id,
        mesa: (s as any).mesa ?? null,
        fechaCreacion: s.fechaCreacion,
        esMiSolicitud: s.empresaEvento_id === Number(eeId),
        solicitanteEeId: s.empresaEvento_id,
        receptoraEeId: s.empresaEventorReceptora_id,
        tieneConflicto,
        solicitante: (s as any).empresaevento_solicitudreunion_empresaEvento_idToempresaevento?.empresa,
        receptora: (s as any).empresaevento_solicitudreunion_empresaEventorReceptora_idToempresaevento?.empresa,
        reunion: (s as any).reunion?.[0] ?? null,
      };
    }));
  }

  @Put('empresa/solicitudes/:id/editar')
  async editarSolicitudPendiente(@Param('id') id: string, @Body() body: any) {
    const { eeId, tipo, inicio, fin, mesaId, mensaje } = body;
    if (!eeId || !tipo || !inicio || !fin)
      throw new BadRequestException('eeId, tipo, inicio y fin son requeridos');
    exigir(errorTexto(mensaje, 'El mensaje para la empresa', { min: 3, max: 505, minLetras: 2, obligatorio: false }));
    const sol = await this.prisma.solicitudreunion.findFirst({
      where: { id: Number(id), estaActivo: 1, estadoSolicitud: 'PENDIENTE' },
    });
    if (!sol) throw new BadRequestException('Solicitud no encontrada o ya procesada');
    if (sol.empresaEvento_id !== Number(eeId))
      throw new BadRequestException('Solo la empresa que envió la solicitud puede editarla');

    const iniDate = new Date(inicio);
    const finDate = new Date(fin);
    const eventoId = await this.getPrincipalEventoId();
    if (!eventoId) throw new BadRequestException('No hay un evento activo');
    const evento = await this.prisma.evento.findUnique({ where: { id: eventoId } });
    if (!evento || Number.isNaN(iniDate.getTime()) || Number.isNaN(finDate.getTime()) || iniDate <= new Date())
      throw new BadRequestException('El horario de la reunión debe ser futuro y pertenecer al evento activo.');
    if (!this.horarioDentroDe(this.generarFranjas(evento), iniDate, finDate))
      throw new BadRequestException('El horario o la duración no corresponden a la jornada configurada del evento.');
    const disponibilidad = await this.getHorariosDisponibles(String(eeId), String(sol.empresaEventorReceptora_id), undefined, String(sol.id));
    if (!disponibilidad.agenda?.some((slot: any) =>
      slot.disponible && new Date(slot.inicio).getTime() === iniDate.getTime() && new Date(slot.fin).getTime() === finDate.getTime()
    )) throw new BadRequestException('Ese horario ya no está disponible para una de las empresas. Actualiza la agenda y elige otro.');
    await this.verificarEE(sol.empresaEvento_id, eventoId);
    await this.verificarEE(sol.empresaEventorReceptora_id, eventoId);
    const tipoNormalizado = String(tipo).toUpperCase();
    if (!['PRESENCIAL', 'VIRTUAL'].includes(tipoNormalizado))
      throw new BadRequestException('El tipo de reunión debe ser PRESENCIAL o VIRTUAL');
    // Editar una solicitud no permite que una empresa reemplace el enlace
    // operativo que ya hubiera agregado el equipo técnico.
    const enlaceNormalizado = sol.enlaceReunionVirtual;
    let mesaAsignada: number | null = null;
    if (tipoNormalizado === 'PRESENCIAL') {
      mesaAsignada = mesaId ? Number(mesaId) : await this.elegirMesaBalanceada(eventoId, iniDate, finDate, sol.id);
      if (!mesaAsignada) throw new BadRequestException('No hay mesas disponibles para ese horario');
      const mesaValida = await this.prisma.mesa.findFirst({
        where: { id: mesaAsignada, evento_id: eventoId, estaActivo: 1, estaHabilitada: 1 },
        select: { id: true },
      });
      if (!mesaValida) throw new BadRequestException('La mesa seleccionada no pertenece al evento activo o ya no está habilitada.');
    }
    const bufferMesaMs = (evento.tiempoEntreReuniones ?? 0) * 60000;
    const iniMesaConBuffer = new Date(iniDate.getTime() - bufferMesaMs);
    const finMesaConBuffer = new Date(finDate.getTime() + bufferMesaMs);

    let actualizada: any;
    try {
      actualizada = await this.prisma.$transaction(async (tx) => {
        if (mesaAsignada) {
          await tx.$queryRaw`SELECT 1::int AS locked FROM (SELECT pg_advisory_xact_lock(78421, ${mesaAsignada})) AS lock_row`;
          const [reunionOcupada, solicitudOcupada] = await Promise.all([
            tx.reunion.findFirst({ where: {
              mesa_id: mesaAsignada, estaActivo: 1, estadoReunion: { not: 'CANCELADA' },
              fechaHoraInicioReunion: { lt: finMesaConBuffer }, fechaHoraFinReunion: { gt: iniMesaConBuffer },
            } }),
            tx.solicitudreunion.findFirst({ where: {
              id: { not: sol.id }, mesa_id: mesaAsignada, estaActivo: 1,
              estadoSolicitud: 'PENDIENTE', tipoReunion: 'PRESENCIAL',
              fechaHoraInicioPropuesta: { lt: finMesaConBuffer }, fechaHoraFinPropuesta: { gt: iniMesaConBuffer },
              empresaevento_solicitudreunion_empresaEvento_idToempresaevento: { evento_id: eventoId },
            } }),
          ]);
          if (reunionOcupada || solicitudOcupada)
            throw new BadRequestException('La mesa seleccionada acaba de ser reservada. Elige otra mesa.');
        }
        return tx.solicitudreunion.update({
          where: { id: Number(id) },
          data: {
            tipoReunion: tipoNormalizado, fechaHoraInicioPropuesta: iniDate, fechaHoraFinPropuesta: finDate,
            mesa_id: mesaAsignada, enlaceReunionVirtual: enlaceNormalizado,
            mensajeParaEmpresaReceptora: mensaje || null, creadoModificadoFecha: new Date(),
          },
        });
      }, { isolationLevel: 'Serializable' });
    } catch (error) {
      this.errorAgendaAmigable(error);
    }
    await this.notificar(sol.empresaEventorReceptora_id, 'solicitud:editada', 'Solicitud actualizada',
      'La otra empresa modificó la hora o los detalles de su solicitud. Revísala nuevamente antes de aceptarla.',
      sol.id, 'solicitudreunion');
    return { ok: true, solicitud: actualizada };
  }

  @Put('empresa/solicitudes/:id/aceptar')
  async aceptarSolicitud(@Param('id') id: string, @Body() body: { eeId: number }) {
    const sol = await this.prisma.solicitudreunion.findFirst({
      where: { id: Number(id), estaActivo: 1, estadoSolicitud: 'PENDIENTE' },
    });
    if (!sol) throw new BadRequestException('Solicitud no encontrada o ya procesada');
    if (sol.empresaEventorReceptora_id !== Number(body.eeId))
      throw new BadRequestException('No tienes permiso para aceptar esta solicitud');

    const eventoId = await this.getPrincipalEventoId();
    if (!eventoId) throw new BadRequestException('No hay un evento activo');
    await this.verificarEE(sol.empresaEvento_id, eventoId);
    await this.verificarEE(sol.empresaEventorReceptora_id, eventoId);
    const iniDate = sol.fechaHoraInicioPropuesta;
    const finDate = sol.fechaHoraFinPropuesta;
    if (iniDate <= new Date())
      throw new BadRequestException('El horario propuesto ya pasó. La empresa solicitante debe editar la solicitud.');

    // Las reuniones virtuales no consumen una mesa fisica.
    let mesaId: number | null = sol.tipoReunion === 'PRESENCIAL' ? sol.mesa_id ?? null : null;
    if (sol.tipoReunion === 'PRESENCIAL' && !mesaId) {
      // Compatibilidad con solicitudes antiguas: asignar considerando también
      // las reservas pendientes, sin contar la propia solicitud.
      mesaId = await this.elegirMesaBalanceada(eventoId, iniDate, finDate, sol.id);
      if (!mesaId) throw new BadRequestException('No hay mesas disponibles para ese horario.');
    } else if (mesaId) {
      // La mesa se eligió cuando se creó la solicitud, que puede haber sido
      // hace días: verificar que sigue siendo una mesa real y activa antes de
      // confirmar la reunión (pudo desactivarse al reconfigurar el evento).
      const mesaValida = await this.prisma.mesa.findFirst({
        where: { id: mesaId, evento_id: eventoId, estaActivo: 1 },
      });
      if (!mesaValida) throw new BadRequestException('La mesa elegida por la empresa solicitante ya no está activa. Rechaza esta solicitud y solicita que elijan otra mesa.');
      // Verificar que la mesa elegida por el solicitante sigue libre
      const ocupada = await this.prisma.reunion.findFirst({
        where: {
          mesa_id: mesaId, estaActivo: 1, estadoReunion: { not: 'CANCELADA' },
          fechaHoraInicioReunion: { lt: finDate },
          fechaHoraFinReunion: { gt: iniDate },
        },
      });
      if (ocupada) throw new BadRequestException('La mesa elegida por la empresa solicitante ya está ocupada. Rechaza esta solicitud y solicita que elijan otro horario o mesa.');
    }

    // Verificar disponibilidad de ambas empresas
    for (const eeCheck of [sol.empresaEvento_id, sol.empresaEventorReceptora_id]) {
      const conflicto = await this.prisma.reunion.findFirst({
        where: {
          estaActivo: 1, estadoReunion: { not: 'CANCELADA' },
          fechaHoraInicioReunion: { lt: finDate },
          fechaHoraFinReunion: { gt: iniDate },
          solicitudreunion: {
            OR: [
              { empresaEvento_id: eeCheck },
              { empresaEventorReceptora_id: eeCheck },
            ],
          },
        },
      });
      if (conflicto) throw new BadRequestException('Una de las empresas ya tiene una reunión confirmada en ese horario. Rechaza esta solicitud y elige otro horario.');
    }

    let reunion: any;
    try {
      reunion = await this.prisma.$transaction(async (tx) => {
        if (mesaId) {
          await tx.$queryRaw`SELECT 1::int AS locked FROM (SELECT pg_advisory_xact_lock(78421, ${mesaId})) AS lock_row`;
          const [mesaOcupada, otraReserva] = await Promise.all([
            tx.reunion.findFirst({
              where: {
                mesa_id: mesaId, estaActivo: 1, estadoReunion: { not: 'CANCELADA' },
                fechaHoraInicioReunion: { lt: finDate }, fechaHoraFinReunion: { gt: iniDate },
              },
            }),
            tx.solicitudreunion.findFirst({
              where: {
                id: { not: sol.id }, mesa_id: mesaId, estaActivo: 1,
                estadoSolicitud: 'PENDIENTE', tipoReunion: 'PRESENCIAL',
                fechaHoraInicioPropuesta: { lt: finDate }, fechaHoraFinPropuesta: { gt: iniDate },
              },
            }),
          ]);
          if (mesaOcupada || otraReserva)
            throw new BadRequestException('La mesa elegida ya fue ocupada o reservada. La empresa solicitante debe editar la solicitud.');
        }
        const creada = await tx.reunion.create({
          data: {
            solicitudReunion_id: Number(id),
            mesa_id: mesaId,
            evento_id: eventoId,
            tipoReunion: sol.tipoReunion,
            fechaHoraInicioReunion: iniDate,
            fechaHoraFinReunion: finDate,
            estadoReunion: 'PROGRAMADA',
            seEnvioNotificacionDeRetraso: 0,
            cantidadAsistentesRegistrados: 0,
            estaActivo: 1,
          },
        });
        await tx.solicitudreunion.update({
          where: { id: Number(id) },
          data: { estadoSolicitud: 'ACEPTADA', creadoModificadoFecha: new Date() },
        });
        // Retirar de la campanita el aviso pendiente que originó esta solicitud.
        await tx.notificacion.updateMany({
          where: {
            empresaevento_id: sol.empresaEventorReceptora_id,
            referenciaId: sol.id,
            referenciaNombreTabla: 'solicitudreunion',
            tipoNotificacion: { in: ['solicitud:nueva', 'solicitud:editada'] },
            estaActivo: 1,
          },
          data: { estaActivo: 0, haSidoLeida: 1, creadoModificadoFecha: new Date() },
        });
        return creada;
      }, { isolationLevel: 'Serializable' });
    } catch (error) {
      this.errorAgendaAmigable(error);
    }

    await this.notificar(sol.empresaEvento_id, 'solicitud:aceptada', 'Solicitud aceptada',
      'Tu solicitud de reunión fue aceptada. Revisa el horario en Reuniones.', reunion.id, 'reunion');
    await this.notificar(sol.empresaEventorReceptora_id, 'solicitud:aceptada', 'Reunión confirmada',
      'Aceptaste una solicitud de reunión. Revisa los detalles en Reuniones.', reunion.id, 'reunion');

    if (mesaId) {
      const pendientesEnConflicto = await this.prisma.solicitudreunion.findMany({
        where: {
          id: { not: sol.id }, mesa_id: mesaId, estaActivo: 1,
          estadoSolicitud: 'PENDIENTE', tipoReunion: 'PRESENCIAL',
          fechaHoraInicioPropuesta: { lt: finDate }, fechaHoraFinPropuesta: { gt: iniDate },
        },
        select: { id: true, empresaEvento_id: true },
      });
      for (const pendiente of pendientesEnConflicto) {
        await this.notificar(
          pendiente.empresaEvento_id,
          'solicitud:mesa-no-disponible',
          'Debes cambiar la mesa de tu solicitud',
          'Otra reunión confirmó esa mesa y horario. Edita tu solicitud para elegir una mesa u horario disponible.',
          pendiente.id,
          'solicitudreunion',
        );
      }
    }
    if (sol.tipoReunion === 'VIRTUAL' && !sol.enlaceReunionVirtual) {
      await this.notificarStaff(
        eventoId,
        'staff:reunion-sin-enlace',
        'Reunión virtual sin enlace',
        'Se confirmó una reunión virtual sin enlace. El equipo técnico debe agregarlo antes del inicio.',
        reunion.id,
        false,
        5,
      );
    }
    return { ok: true, reunion };
  }

  @Put('empresa/solicitudes/:id/rechazar')
  async rechazarSolicitud(@Param('id') id: string, @Body() body: { eeId: number; motivo?: string }) {
    const sol = await this.prisma.solicitudreunion.findFirst({
      where: { id: Number(id), estaActivo: 1, estadoSolicitud: 'PENDIENTE' },
    });
    if (!sol) throw new BadRequestException('Solicitud no encontrada o ya en estado final');
    if (sol.empresaEventorReceptora_id !== Number(body.eeId))
      throw new BadRequestException('Solo la empresa receptora puede rechazar esta solicitud');
    exigir(errorTexto(body.motivo, 'El motivo', { min: 5, max: 505, minLetras: 3, obligatorio: false }));

    await this.prisma.$transaction([
      this.prisma.solicitudreunion.update({
        where: { id: Number(id) },
        data: { estadoSolicitud: 'RECHAZADA', motivoRechazoSolicitud: body.motivo || null, creadoModificadoFecha: new Date() },
      }),
      this.prisma.notificacion.updateMany({
        where: {
          empresaevento_id: sol.empresaEventorReceptora_id,
          referenciaId: sol.id,
          referenciaNombreTabla: 'solicitudreunion',
          tipoNotificacion: { in: ['solicitud:nueva', 'solicitud:editada'] },
          estaActivo: 1,
        },
        data: { haSidoLeida: 1, estaActivo: 0, creadoModificadoFecha: new Date() },
      }),
    ]);
    await this.notificar(sol.empresaEvento_id, 'solicitud:rechazada', 'Solicitud rechazada',
      `Tu solicitud de reunión fue rechazada.${body.motivo ? ' Motivo: ' + body.motivo : ''}`, sol.id, 'solicitudreunion');
    return { ok: true };
  }

  @Put('empresa/solicitudes/:id/cancelar')
  async cancelarSolicitud(@Param('id') id: string, @Body() body: { eeId: number }) {
    if (!body.eeId) throw new BadRequestException('eeId requerido');
    const sol = await this.prisma.solicitudreunion.findFirst({
      where: { id: Number(id), estaActivo: 1, estadoSolicitud: 'PENDIENTE' },
    });
    if (!sol) throw new BadRequestException('Solicitud no encontrada o ya en estado final');
    if (sol.empresaEvento_id !== Number(body.eeId))
      throw new BadRequestException('Solo la empresa solicitante puede cancelar esta solicitud');

    await this.prisma.$transaction([
      this.prisma.solicitudreunion.update({
        where: { id: Number(id) },
        data: { estadoSolicitud: 'CANCELADA', creadoModificadoFecha: new Date() },
      }),
      this.prisma.notificacion.updateMany({
        where: {
          empresaevento_id: sol.empresaEventorReceptora_id,
          referenciaId: sol.id,
          referenciaNombreTabla: 'solicitudreunion',
          tipoNotificacion: { in: ['solicitud:nueva', 'solicitud:editada'] },
          estaActivo: 1,
        },
        data: { haSidoLeida: 1, estaActivo: 0, creadoModificadoFecha: new Date() },
      }),
    ]);
    await this.notificar(sol.empresaEventorReceptora_id, 'solicitud:cancelada', 'Solicitud cancelada',
      'La empresa solicitante canceló la solicitud de reunión antes de que fuera aceptada.', sol.id, 'solicitudreunion');
    return { ok: true };
  }

  @Put('empresa/reuniones/:id/cancelar')
  async cancelarReunionEmpresa(
    @Param('id') id: string,
    @Body() body: { eeId: number; motivo?: string },
  ) {
    const eeId = Number(body.eeId);
    if (!eeId) throw new BadRequestException('eeId requerido');
    const reunion = await this.prisma.reunion.findFirst({
      where: {
        id: Number(id), estaActivo: 1,
        estadoReunion: { in: ['PROGRAMADA', 'REPROGRAMADA'] },
      },
      include: {
        solicitudreunion: {
          include: {
            empresaevento_solicitudreunion_empresaEvento_idToempresaevento: { include: { empresa: { select: { nombre: true } } } },
            empresaevento_solicitudreunion_empresaEventorReceptora_idToempresaevento: { include: { empresa: { select: { nombre: true } } } },
          },
        },
      },
    });
    if (!reunion?.solicitudreunion)
      throw new BadRequestException('Reunión no encontrada o ya no se puede cancelar');
    const sol = reunion.solicitudreunion as any;
    if (![sol.empresaEvento_id, sol.empresaEventorReceptora_id].includes(eeId))
      throw new BadRequestException('No tienes permiso para cancelar esta reunión');
    const contraparteId = sol.empresaEvento_id === eeId ? sol.empresaEventorReceptora_id : sol.empresaEvento_id;
    const cancela = sol.empresaEvento_id === eeId
      ? sol.empresaevento_solicitudreunion_empresaEvento_idToempresaevento?.empresa?.nombre
      : sol.empresaevento_solicitudreunion_empresaEventorReceptora_idToempresaevento?.empresa?.nombre;
    const motivo = String(body.motivo ?? '').trim().slice(0, 300);
    const observacion = `Cancelada por ${cancela || 'una empresa'}.${motivo ? ` Motivo: ${motivo}` : ''}`;
    await this.prisma.$transaction(async (tx) => {
      await tx.reunion.update({
        where: { id: reunion.id },
        data: { estadoReunion: 'CANCELADA', observacionesReunion: observacion, creadoModificadoFecha: new Date() },
      });
      await tx.solicitudreunion.update({
        where: { id: sol.id },
        data: { estadoSolicitud: 'CANCELADA', creadoModificadoFecha: new Date() },
      });
      await tx.mesabloque.updateMany({
        where: { reunion_id: reunion.id, estaActivo: 1 },
        data: { estaOcupado: 0, estaActivo: 0, creadoModificadoFecha: new Date() },
      });
    });
    await this.notificar(contraparteId, 'reunion:cancelada', 'Reunión cancelada',
      `${cancela || 'La otra empresa'} canceló la reunión.${motivo ? ` Motivo: ${motivo}` : ''} El equipo técnico puede ver la cancelación y ayudarte si es necesario.`,
      reunion.id, 'reunion');
    return { ok: true };
  }

  @Get('empresa/reuniones')
  async getReunionesEmpresa(@Query('eeId') eeId: string) {
    if (!eeId) throw new BadRequestException('eeId requerido');
    const inscripcion = await this.prisma.empresaevento.findFirst({
      where: { id: Number(eeId), estaActivo: 1, empresa: { estaActivo: 1 } },
      include: { evento: true },
    });
    if (!inscripcion?.evento) throw new BadRequestException('Inscripción no activa');
    const reuniones = await this.prisma.reunion.findMany({
      where: { AND: [this.filtroReunionOperativa(inscripcion.evento), {
        estadoReunion: { not: 'CANCELADA' },
        solicitudreunion: {
          estaActivo: 1,
          OR: [
            { empresaEvento_id: Number(eeId) },
            { empresaEventorReceptora_id: Number(eeId) },
          ],
        },
      }] },
      include: {
        mesa: { select: { id: true, numeroMesa: true } },
        solicitudreunion: {
          include: {
            empresaevento_solicitudreunion_empresaEvento_idToempresaevento: {
              include: { empresa: { select: { id: true, codigo: true, nombre: true, rubro: true, urlFotoPerfil: true } } },
            },
            empresaevento_solicitudreunion_empresaEventorReceptora_idToempresaevento: {
              include: { empresa: { select: { id: true, codigo: true, nombre: true, rubro: true, urlFotoPerfil: true } } },
            },
          },
        },
        resultadoreunion: {
          where: { estaActivo: 1, empresaeventoCalificadora_id: Number(eeId) },
          select: { id: true, calificacionReunion: true, rangoAcuerdoComercial: true },
        },
        cambioreunion: {
          where: { estaActivo: 1, estado: 'PENDIENTE' },
          orderBy: { fechaCreacion: 'desc' },
          take: 1,
        },
      },
      orderBy: { fechaHoraInicioReunion: 'asc' },
    });

    const mapeadas = reuniones.map((r) => {
      const sol = (r as any).solicitudreunion;
      const solicitanteEe = sol?.empresaevento_solicitudreunion_empresaEvento_idToempresaevento;
      const receptoraEe = sol?.empresaevento_solicitudreunion_empresaEventorReceptora_idToempresaevento;
      const yoSolicite = solicitanteEe?.id === Number(eeId);
      const contraparte = yoSolicite ? receptoraEe?.empresa : solicitanteEe?.empresa;
      return {
        id: r.id,
        tipo: r.tipoReunion,
        inicio: r.fechaHoraInicioReunion,
        fin: r.fechaHoraFinReunion,
        estado: r.estadoReunion,
        mesa: r.mesa,
        enlace: r.estadoReunion === 'EN_CURSO' && r.fechaHoraInicioReunion <= new Date()
          ? ((r as any).enlaceReunionVirtual ?? sol?.enlaceReunionVirtual ?? null)
          : null,
        enlaceConfigurado: Boolean((r as any).enlaceReunionVirtual ?? sol?.enlaceReunionVirtual),
        mensaje: sol?.mensajeParaEmpresaReceptora ?? null,
        contraparte,
        miResultado: (r as any).resultadoreunion?.[0] ?? null,
        solicitanteEeId: solicitanteEe?.id,
        receptoraEeId: receptoraEe?.id,
        // true = la solicité yo; false = me la solicitaron a mí
        yoSolicite,
        cambioPendiente: (r as any).cambioreunion?.[0] ?? null,
        // ee que pidió iniciar antes de la hora (para el consentimiento mutuo)
        inicioAnticipadoPor: (r as any).inicioAnticipadoPor ?? null,
      };
    });

    // Prioridad: primero las que yo solicité, luego las que me solicitaron;
    // dentro de cada grupo, orden cronológico.
    return mapeadas.sort((a, b) => {
      if (a.yoSolicite !== b.yoSolicite) return a.yoSolicite ? -1 : 1;
      return new Date(a.inicio).getTime() - new Date(b.inicio).getTime();
    });
  }

  @Put('empresa/reuniones/:id/cambiar-horario')
  async cambiarHorarioReunion(
    @Param('id') id: string,
    @Body() body: { eeId: number; inicio: string; tipoReunion?: string; mensaje?: string; mesaId?: number },
  ) {
    const { eeId, inicio } = body;
    if (!eeId || !inicio) throw new BadRequestException('eeId e inicio requeridos');

    // Sin tope de intentos: si la contraparte rechaza (o la propuesta se
    // cancela), se puede proponer otro cambio. Solo una propuesta pendiente a
    // la vez (se valida más abajo).

    const reunion = await this.prisma.reunion.findFirst({
      where: {
        id: Number(id), estaActivo: 1, estadoReunion: { in: ['PROGRAMADA', 'REPROGRAMADA'] },
        solicitudreunion: { OR: [{ empresaEvento_id: Number(eeId) }, { empresaEventorReceptora_id: Number(eeId) }] },
      },
      include: { solicitudreunion: true, mesabloque: { where: { estaActivo: 1 } } },
    });
    if (!reunion) throw new BadRequestException('Reunión no encontrada o no tienes permiso para cambiarla');

    const eventoId = await this.getPrincipalEventoId();
    const evento = await this.prisma.evento.findUnique({ where: { id: eventoId! } });
    if (!evento) throw new BadRequestException('No hay evento activo');

    const iniDate = new Date(inicio);
    const finDate = new Date(iniDate.getTime() + evento.duracionReunion * 60000);
    if (Number.isNaN(iniDate.getTime()) || iniDate <= new Date() ||
        !this.horarioDentroDe(this.generarFranjas(evento), iniDate, finDate))
      throw new BadRequestException('El nuevo horario debe ser futuro y pertenecer a la jornada del evento.');
    const sol = (reunion as any).solicitudreunion;
    const tipoPropuesto = String(body.tipoReunion ?? reunion.tipoReunion).toUpperCase();
    if (!['PRESENCIAL', 'VIRTUAL'].includes(tipoPropuesto))
      throw new BadRequestException('El tipo de reunión debe ser PRESENCIAL o VIRTUAL');
    const mensajePropuesto = String(body.mensaje ?? sol.mensajeParaEmpresaReceptora ?? '').trim().slice(0, 500) || null;
    const eeA = sol.empresaEvento_id;
    const eeB = sol.empresaEventorReceptora_id;
    const disponibilidad = await this.getHorariosDisponibles(String(eeA), String(eeB), String(reunion.id));
    if (!disponibilidad.agenda?.some((slot: any) =>
      slot.disponible && new Date(slot.inicio).getTime() === iniDate.getTime() && new Date(slot.fin).getTime() === finDate.getTime()
    )) throw new BadRequestException('El nuevo horario ya no está disponible para una de las empresas.');

    const [bloqueosA, bloqueosB, reunionesA, reunionesB] = await Promise.all([
      this.prisma.empresa_bloqueo.findMany({ where: { empresaevento_id: eeA, estaActivo: 1 } }),
      this.prisma.empresa_bloqueo.findMany({ where: { empresaevento_id: eeB, estaActivo: 1 } }),
      this.prisma.reunion.findMany({
        where: { estaActivo: 1, estadoReunion: { not: 'CANCELADA' }, id: { not: Number(id) }, solicitudreunion: { OR: [{ empresaEvento_id: eeA }, { empresaEventorReceptora_id: eeA }] } },
        select: { fechaHoraInicioReunion: true, fechaHoraFinReunion: true },
      }),
      this.prisma.reunion.findMany({
        where: { estaActivo: 1, estadoReunion: { not: 'CANCELADA' }, id: { not: Number(id) }, solicitudreunion: { OR: [{ empresaEvento_id: eeB }, { empresaEventorReceptora_id: eeB }] } },
        select: { fechaHoraInicioReunion: true, fechaHoraFinReunion: true },
      }),
    ]);

    const solapaCon = (r: any, ini: Date, fin: Date) => r.fechaHoraInicioReunion < fin && r.fechaHoraFinReunion > ini;

    if (
      reunionesA.some((r) => solapaCon(r, iniDate, finDate)) ||
      reunionesB.some((r) => solapaCon(r, iniDate, finDate)) ||
      bloqueosA.some((b) => new Date(b.inicio) < finDate && new Date(b.fin) > iniDate) ||
      bloqueosB.some((b) => new Date(b.inicio) < finDate && new Date(b.fin) > iniDate)
    ) {
      throw new BadRequestException('Ese horario ya no está disponible para una de las empresas');
    }

    // Para PRESENCIAL se conserva la mesa solo si sigue disponible; para
    // VIRTUAL no se reserva ninguna mesa fisica.
    let mesaId = tipoPropuesto === 'PRESENCIAL' ? reunion.mesa_id : null;
    // Mesa elegida por quien propone: debe existir, estar habilitada y libre
    // en el nuevo horario (con el tiempo de limpieza entre reuniones).
    if (tipoPropuesto === 'PRESENCIAL' && body.mesaId) {
      const elegida = Number(body.mesaId);
      const mesa = await this.prisma.mesa.findFirst({ where: { id: elegida, evento_id: eventoId!, estaActivo: 1, estaHabilitada: 1 } });
      if (!mesa) throw new BadRequestException('La mesa elegida no existe o no está habilitada.');
      const bufMs = (evento.tiempoEntreReuniones ?? 0) * 60000;
      const [choque, solicitudChoque] = await Promise.all([
        this.prisma.reunion.findFirst({ where: {
          id: { not: reunion.id }, mesa_id: elegida, estaActivo: 1, estadoReunion: { not: 'CANCELADA' },
          fechaHoraInicioReunion: { lt: new Date(finDate.getTime() + bufMs) }, fechaHoraFinReunion: { gt: new Date(iniDate.getTime() - bufMs) },
        } }),
        this.prisma.solicitudreunion.findFirst({ where: {
          mesa_id: elegida, estaActivo: 1, estadoSolicitud: 'PENDIENTE', tipoReunion: 'PRESENCIAL',
          fechaHoraInicioPropuesta: { lt: new Date(finDate.getTime() + bufMs) }, fechaHoraFinPropuesta: { gt: new Date(iniDate.getTime() - bufMs) },
        } }),
      ]);
      if (choque || solicitudChoque) throw new BadRequestException('Esa mesa ya no está disponible en el nuevo horario. Elige otra.');
      mesaId = elegida;
    } else if (tipoPropuesto === 'PRESENCIAL') {
      const [reunionOcupada, solicitudOcupada] = mesaId ? await Promise.all([
        this.prisma.reunion.findFirst({ where: {
          id: { not: reunion.id }, mesa_id: mesaId, estaActivo: 1, estadoReunion: { not: 'CANCELADA' },
          fechaHoraInicioReunion: { lt: finDate }, fechaHoraFinReunion: { gt: iniDate },
        } }),
        this.prisma.solicitudreunion.findFirst({ where: {
          mesa_id: mesaId, estaActivo: 1, estadoSolicitud: 'PENDIENTE', tipoReunion: 'PRESENCIAL',
          fechaHoraInicioPropuesta: { lt: finDate }, fechaHoraFinPropuesta: { gt: iniDate },
        } }),
      ]) : [null, null];
      if (!mesaId || reunionOcupada || solicitudOcupada) {
        mesaId = await this.elegirMesaBalanceada(eventoId!, iniDate, finDate);
      }
      if (!mesaId) throw new BadRequestException('No hay mesas disponibles en ese horario');
    }

    // Una reunión aceptada solo cambia después del acuerdo de la contraparte.
    const pendiente = await this.prisma.cambioreunion.findFirst({
      where: { reunion_id: Number(id), estado: 'PENDIENTE', estaActivo: 1 },
    });
    if (pendiente) throw new BadRequestException('Ya existe una propuesta de cambio pendiente para esta reunión');
    const propuesta = await this.prisma.cambioreunion.create({
      data: {
        reunion_id: Number(id), solicitadoPorEe_id: Number(eeId),
        tipoReunion: tipoPropuesto, fechaHoraInicio: iniDate, fechaHoraFin: finDate,
        mesa_id: mesaId, enlaceReunionVirtual: sol.enlaceReunionVirtual,
        mensaje: mensajePropuesto, estado: 'PENDIENTE',
        // Cómo está hoy la reunión, para poder mostrar "antes" aunque luego cambie.
        inicioAnterior: reunion.fechaHoraInicioReunion, finAnterior: reunion.fechaHoraFinReunion,
        tipoAnterior: reunion.tipoReunion, mesaAnterior_id: reunion.mesa_id,
      },
    });
    const contraparte = Number(eeId) === eeA ? eeB : eeA;
    const nuevaHoraPropuesta = this.fmtSlotAsistente(iniDate.toISOString());
    const horaActual = this.fmtSlotAsistente(reunion.fechaHoraInicioReunion.toISOString());
    const proponente = await this.prisma.empresaevento.findUnique({ where: { id: Number(eeId) }, select: { empresa: { select: { nombre: true } } } });
    await this.notificar(contraparte, 'reunion:cambio-solicitado', 'Solicitud de cambio en la reunión',
      `${proponente?.empresa?.nombre ?? 'La otra empresa'} propone cambiar la reunión de ${horaActual} a ${nuevaHoraPropuesta} (${tipoPropuesto.toLowerCase()}). Responde desde Reuniones › Cambios; si no hay acuerdo, la reunión se mantiene como estaba.`,
      reunion.id, 'reunion');
    return { ok: true, pendienteAprobacion: true, propuesta };
  }

  // Estado de cada propuesta de cambio de horario/modalidad de la empresa
  // (recibidas y enviadas) para la pestaña "Cambios" de Reuniones. Las
  // pendientes cuya reunión ya empezó, se canceló o dejó de ser editable se
  // marcan VENCIDA y se avisa a quien las propuso.
  @Get('empresa/reuniones/cambios')
  async listarCambiosReunion(@Query('eeId') eeId: string) {
    const ee = Number(eeId);
    if (!ee) throw new BadRequestException('eeId requerido');
    const cambios = await this.prisma.cambioreunion.findMany({
      where: {
        estaActivo: 1,
        reunion: { solicitudreunion: { OR: [{ empresaEvento_id: ee }, { empresaEventorReceptora_id: ee }] } },
      },
      orderBy: { fechaCreacion: 'desc' },
      take: 100,
      include: {
        reunion: {
          include: {
            mesa: { select: { numeroMesa: true } },
            solicitudreunion: {
              include: {
                empresaevento_solicitudreunion_empresaEvento_idToempresaevento: { include: { empresa: { select: { nombre: true, rubro: true, urlFotoPerfil: true } } } },
                empresaevento_solicitudreunion_empresaEventorReceptora_idToempresaevento: { include: { empresa: { select: { nombre: true, rubro: true, urlFotoPerfil: true } } } },
              },
            },
          },
        },
      },
    });
    const ahora = new Date();
    const resultado: any[] = [];
    // Número visible de cada mesa mencionada (la anterior y la propuesta).
    const idsMesa = [...new Set(cambios.flatMap((c) => [c.mesa_id, c.mesaAnterior_id]).filter((m): m is number => typeof m === 'number'))];
    const mesasPorId = idsMesa.length ? await this.prisma.mesa.findMany({ where: { id: { in: idsMesa } }, select: { id: true, numeroMesa: true } }) : [];
    const numeroMesa = new Map(mesasPorId.map((m) => [m.id, m.numeroMesa]));
    // Por reunión: la propuesta más reciente y si hay una pendiente, para
    // ofrecer "Proponer otro horario" a ambas empresas tras cualquier respuesta.
    const ultimaPorReunion = new Map<number, number>();
    const conPendiente = new Set<number>();
    for (const c of cambios) {
      if (!ultimaPorReunion.has(c.reunion_id)) ultimaPorReunion.set(c.reunion_id, c.id);
      if (c.estado === 'PENDIENTE') conPendiente.add(c.reunion_id);
    }
    for (const c of cambios) {
      let estado = c.estado;
      const r: any = c.reunion;
      const editable = r.estaActivo === 1 && ['PROGRAMADA', 'REPROGRAMADA'].includes(r.estadoReunion) && r.fechaHoraInicioReunion > ahora;
      if (estado === 'PENDIENTE' && !editable) {
        estado = 'VENCIDA';
        await this.prisma.cambioreunion.update({ where: { id: c.id }, data: { estado: 'VENCIDA', creadoModificadoFecha: new Date() } });
        await this.notificar(c.solicitadoPorEe_id, 'reunion:cambio-vencido', 'Solicitud de cambio vencida',
          'Tu solicitud de cambio ya no puede responderse porque la reunión cambió o está por comenzar. La reunión sigue con su horario original.',
          c.reunion_id, 'reunion');
      }
      const sol = r.solicitudreunion;
      const solicitante = sol.empresaevento_solicitudreunion_empresaEvento_idToempresaevento;
      const receptora = sol.empresaevento_solicitudreunion_empresaEventorReceptora_idToempresaevento;
      const esMia = c.solicitadoPorEe_id === ee;
      const yoSoySolicitante = solicitante.id === ee;
      const contraparte = (yoSoySolicitante ? receptora : solicitante).empresa;
      const proponente = (c.solicitadoPorEe_id === solicitante.id ? solicitante : receptora).empresa;
      resultado.push({
        id: c.id, reunionId: c.reunion_id, estado, direccion: esMia ? 'enviada' : 'recibida',
        contraparte, proponente: proponente.nombre,
        // "actual" es cómo estaba la reunión al proponer el cambio (se conserva
        // aunque luego se acepte); en propuestas antiguas sin instantánea se usa
        // el estado vigente de la reunión.
        actual: {
          inicio: c.inicioAnterior ?? r.fechaHoraInicioReunion, fin: c.finAnterior ?? r.fechaHoraFinReunion,
          tipo: c.tipoAnterior ?? r.tipoReunion,
          mesa: c.inicioAnterior ? (numeroMesa.get(c.mesaAnterior_id ?? -1) ?? null) : (r.mesa?.numeroMesa ?? null),
        },
        propuesto: { inicio: c.fechaHoraInicio, fin: c.fechaHoraFin, tipo: c.tipoReunion, mesa: numeroMesa.get(c.mesa_id ?? -1) ?? null },
        mensaje: c.mensaje, motivoRechazo: c.motivoRechazo,
        fechaCreacion: c.fechaCreacion, fechaRespuesta: estado === 'PENDIENTE' ? null : c.creadoModificadoFecha,
        // Tras aceptar, rechazar o cancelar, ambas empresas pueden proponer otro
        // cambio mientras la reunión siga editable y no haya otra pendiente.
        puedeReintentar: ['ACEPTADA', 'RECHAZADA', 'CANCELADA'].includes(estado) && editable
          && ultimaPorReunion.get(c.reunion_id) === c.id && !conPendiente.has(c.reunion_id),
      });
    }
    return resultado;
  }

  @Put('empresa/reuniones/cambios/:cambioId/cancelar')
  async cancelarCambioReunion(@Param('cambioId') cambioId: string, @Body() body: { eeId: number }) {
    const cambio = await this.prisma.cambioreunion.findFirst({
      where: { id: Number(cambioId), estado: 'PENDIENTE', estaActivo: 1 },
      include: { reunion: { include: { solicitudreunion: true } } },
    });
    if (!cambio) throw new BadRequestException('La propuesta ya no está pendiente');
    if (cambio.solicitadoPorEe_id !== Number(body.eeId))
      throw new BadRequestException('Solo quien propuso el cambio puede cancelarlo');
    await this.prisma.cambioreunion.update({
      where: { id: cambio.id }, data: { estado: 'CANCELADA', creadoModificadoFecha: new Date() },
    });
    const sol = cambio.reunion.solicitudreunion;
    const contraparte = sol.empresaEvento_id === cambio.solicitadoPorEe_id ? sol.empresaEventorReceptora_id : sol.empresaEvento_id;
    const quien = await this.prisma.empresaevento.findUnique({ where: { id: cambio.solicitadoPorEe_id }, select: { empresa: { select: { nombre: true } } } });
    await this.notificar(contraparte, 'reunion:cambio-cancelado', 'Solicitud de cambio cancelada',
      `${quien?.empresa?.nombre ?? 'La otra empresa'} retiró su propuesta de cambio. La reunión se mantiene como estaba.`,
      cambio.reunion_id, 'reunion');
    return { ok: true, estado: 'CANCELADA' };
  }

  @Put('empresa/reuniones/cambios/:cambioId/responder')
  async responderCambioReunion(
    @Param('cambioId') cambioId: string,
    @Body() body: { eeId: number; aceptar: boolean; motivo?: string },
  ) {
    const cambio = await this.prisma.cambioreunion.findFirst({
      where: { id: Number(cambioId), estado: 'PENDIENTE', estaActivo: 1 },
      include: { reunion: { include: { solicitudreunion: true } } },
    });
    if (!cambio) throw new BadRequestException('La propuesta ya no está pendiente');
    const sol = cambio.reunion.solicitudreunion;
    const participantes = [sol.empresaEvento_id, sol.empresaEventorReceptora_id];
    if (!participantes.includes(Number(body.eeId)) || cambio.solicitadoPorEe_id === Number(body.eeId))
      throw new BadRequestException('Solo la contraparte puede responder esta propuesta');

    if (!body.aceptar) {
      const motivo = String(body.motivo ?? '').trim().slice(0, 500);
      if (motivo.length < 3) throw new BadRequestException('Indica el motivo del rechazo para que la otra empresa lo sepa.');
      await this.prisma.cambioreunion.update({
        where: { id: cambio.id },
        data: { estado: 'RECHAZADA', motivoRechazo: motivo, creadoModificadoFecha: new Date() },
      });
      const quien = await this.prisma.empresaevento.findUnique({ where: { id: Number(body.eeId) }, select: { empresa: { select: { nombre: true } } } });
      await this.notificar(cambio.solicitadoPorEe_id, 'reunion:cambio-rechazado', 'Cambio rechazado',
        `${quien?.empresa?.nombre ?? 'La otra empresa'} rechazó tu propuesta de cambio. Motivo: ${motivo}. La reunión se mantiene en su horario original; puedes proponer otro desde Reuniones › Cambios.`,
        cambio.reunion_id, 'reunion');
      return { ok: true, estado: 'RECHAZADA' };
    }

    const mesaId = cambio.tipoReunion === 'PRESENCIAL'
      ? (cambio.mesa_id ?? cambio.reunion.mesa_id)
      : null;
    if (cambio.tipoReunion === 'PRESENCIAL' && !mesaId)
      throw new BadRequestException('La propuesta presencial no tiene una mesa asignada');
    if (mesaId) {
      const conflicto = await this.prisma.reunion.findFirst({
        where: {
          id: { not: cambio.reunion_id }, mesa_id: mesaId, estaActivo: 1,
          estadoReunion: { not: 'CANCELADA' },
          fechaHoraInicioReunion: { lt: cambio.fechaHoraFin },
          fechaHoraFinReunion: { gt: cambio.fechaHoraInicio },
        },
      });
      if (conflicto) throw new BadRequestException('La mesa u horario propuesto ya no está disponible');
    }

    try {
      await this.prisma.$transaction(async (tx) => {
      if (mesaId) await tx.$queryRaw`SELECT 1::int AS locked FROM (SELECT pg_advisory_xact_lock(78421, ${mesaId})) AS lock_row`;
      await tx.mesabloque.updateMany({
        where: { reunion_id: cambio.reunion_id, estaActivo: 1 },
        data: { estaOcupado: 0, estaActivo: 0, creadoModificadoFecha: new Date() },
      });
      if (cambio.tipoReunion === 'PRESENCIAL') {
        await tx.mesabloque.create({
          data: {
            mesa_id: mesaId!, reunion_id: cambio.reunion_id,
            fechaHoraInicio: cambio.fechaHoraInicio, fechaHoraFin: cambio.fechaHoraFin,
            estaOcupado: 1, estaActivo: 1,
          },
        });
      }
      await tx.reunion.update({
        where: { id: cambio.reunion_id },
        data: {
          tipoReunion: cambio.tipoReunion, mesa_id: mesaId,
          fechaHoraInicioReunion: cambio.fechaHoraInicio, fechaHoraFinReunion: cambio.fechaHoraFin,
          estadoReunion: 'REPROGRAMADA', seEnvioNotificacionDeRetraso: 0,
          creadoModificadoFecha: new Date(),
        },
      });
      await tx.solicitudreunion.update({
        where: { id: sol.id },
        data: {
          tipoReunion: cambio.tipoReunion, mesa_id: mesaId,
          fechaHoraInicioPropuesta: cambio.fechaHoraInicio, fechaHoraFinPropuesta: cambio.fechaHoraFin,
          enlaceReunionVirtual: cambio.enlaceReunionVirtual,
          mensajeParaEmpresaReceptora: cambio.mensaje, creadoModificadoFecha: new Date(),
        },
      });
      await tx.cambioreunion.update({
        where: { id: cambio.id },
        data: { estado: 'ACEPTADA', creadoModificadoFecha: new Date() },
      });
      }, { isolationLevel: 'Serializable' });
    } catch (error) {
      this.errorAgendaAmigable(error);
    }
    const modalidadAnterior = cambio.reunion.tipoReunion === 'PRESENCIAL' ? 'presencial' : 'virtual';
    const modalidadNueva = cambio.tipoReunion === 'PRESENCIAL' ? 'presencial' : 'virtual';
    const modalidadCambio = modalidadAnterior !== modalidadNueva;
    const nuevaHora = this.fmtSlotAsistente(cambio.fechaHoraInicio.toISOString());
    for (const ee of participantes) {
      await this.notificar(ee, 'reunion:cambio-aceptado', modalidadCambio ? 'Modalidad de reunión cambiada' : 'Cambio de reunión acordado',
        modalidadCambio
          ? `Ambas empresas aceptaron el cambio. La reunión ahora es ${modalidadNueva} (antes ${modalidadAnterior}) el ${nuevaHora}; la agenda y la mesa ya fueron actualizadas.`
          : `Ambas empresas aceptaron el cambio. La reunión quedó para el ${nuevaHora}; la agenda y la mesa ya fueron actualizadas.`,
        cambio.reunion_id, 'reunion');
    }
    return { ok: true, estado: 'ACEPTADA' };
  }

  @Put('empresa/reuniones/:id/finalizar')
  async finalizarReunion(
    @Param('id') id: string,
    @Body() body: { eeId: number },
  ) {
    const { eeId } = body;
    if (!eeId) throw new BadRequestException('eeId requerido');
    const reunion = await this.prisma.reunion.findFirst({
      where: {
        id: Number(id), estaActivo: 1,
        estadoReunion: 'EN_CURSO',
        solicitudreunion: { OR: [{ empresaEvento_id: Number(eeId) }, { empresaEventorReceptora_id: Number(eeId) }] },
      },
    });
    if (!reunion) throw new BadRequestException('Reunión no encontrada o no se puede finalizar');
    const actualizada = await this.prisma.reunion.update({
      where: { id: Number(id) },
      data: { estadoReunion: 'FINALIZADA', fechaHoraFinReal: new Date(), creadoModificadoFecha: new Date() },
    });
    await this.notificarParaCalificar(Number(id));
    return actualizada;
  }

  // Al terminar una reunión, avisa a ambos encargados para que registren el
  // resultado (calificación, rango de acuerdo, observaciones). Aparece como
  // notificación/campanita apenas entren a la app si no estaban dentro.
  private async notificarParaCalificar(reunionId: number) {
    try {
      const r = await this.prisma.reunion.findUnique({
        where: { id: reunionId },
        include: { solicitudreunion: { select: { empresaEvento_id: true, empresaEventorReceptora_id: true } } },
      });
      const sol = (r as any)?.solicitudreunion;
      if (!sol) return;
      for (const ee of [sol.empresaEvento_id, sol.empresaEventorReceptora_id]) {
        // Evitar duplicar si ya se envió antes para esta reunión.
        const ya = await this.prisma.notificacion.findFirst({
          where: { empresaevento_id: ee, tipoNotificacion: 'reunion:calificar', referenciaId: reunionId, estaActivo: 1 },
        });
        if (ya) continue;
        await this.notificar(
          ee, 'reunion:calificar', 'Califica tu reunión',
          'Tu reunión terminó. Registra el resultado: calificación, rango de acuerdo y observaciones en la sección Resultados.',
          reunionId, 'reunion',
        );
      }
    } catch {}
  }

  // Iniciar la reunión: si ya es la hora basta un encargado; antes de la hora
  // se requiere que AMBAS empresas presionen "Iniciar ahora" (consentimiento mutuo).
  @Put('empresa/reuniones/:id/iniciar')
  async iniciarReunion(@Param('id') id: string, @Body() body: { eeId: number }) {
    const { eeId } = body;
    if (!eeId) throw new BadRequestException('eeId requerido');

    const reunion = await this.prisma.reunion.findFirst({
      where: {
        id: Number(id), estaActivo: 1,
        estadoReunion: { in: ['PROGRAMADA', 'REPROGRAMADA'] },
        solicitudreunion: { OR: [{ empresaEvento_id: Number(eeId) }, { empresaEventorReceptora_id: Number(eeId) }] },
      },
      include: {
        solicitudreunion: {
          include: {
            empresaevento_solicitudreunion_empresaEvento_idToempresaevento: { include: { empresa: { select: { nombre: true } } } },
            empresaevento_solicitudreunion_empresaEventorReceptora_idToempresaevento: { include: { empresa: { select: { nombre: true } } } },
          },
        },
      },
    });
    if (!reunion) throw new BadRequestException('Reunión no encontrada o ya no se puede iniciar');

    const sol = (reunion as any).solicitudreunion;
    const soyA = sol.empresaEvento_id === Number(eeId);
    const contraparteEeId = soyA ? sol.empresaEventorReceptora_id : sol.empresaEvento_id;
    const miNombre = soyA
      ? sol.empresaevento_solicitudreunion_empresaEvento_idToempresaevento?.empresa?.nombre
      : sol.empresaevento_solicitudreunion_empresaEventorReceptora_idToempresaevento?.empresa?.nombre;
    if (['VIRTUAL', 'MIXTA'].includes(reunion.tipoReunion) && !sol.enlaceReunionVirtual) {
      await this.notificarStaff(
        reunion.evento_id,
        'staff:reunion-sin-enlace-urgente',
        'URGENTE: reunión virtual sin enlace',
        `${miNombre ?? 'Una empresa'} intentó iniciar una reunión virtual que todavía no tiene enlace.`,
        reunion.id,
        true,
        ALERTA_URGENTE_ENLACE_COOLDOWN_MINUTOS,
      );
      throw new BadRequestException('Esta reunión virtual todavía no tiene enlace. Agrégalo o espera a que el equipo técnico lo complete; ya les enviamos una alerta urgente.');
    }

    const iniciar = async () => {
      const inicioReal = new Date();
      try {
        await this.prisma.$transaction(async (tx) => {
          await tx.$queryRaw`SELECT 1::int AS locked FROM (SELECT pg_advisory_xact_lock(78422, ${Number(id)})) AS lock_row`;
          const actual = await tx.reunion.findFirst({
            where: { id: Number(id), estaActivo: 1, estadoReunion: { in: ['PROGRAMADA', 'REPROGRAMADA'] } },
          });
          if (!actual) throw new BadRequestException('La reunión ya fue iniciada o ya no está disponible.');
          await tx.reunion.update({
            where: { id: Number(id) },
            data: {
              estadoReunion: 'EN_CURSO', inicioAnticipadoPor: null,
              fechaHoraInicioReal: inicioReal,
              creadoModificadoFecha: inicioReal,
            },
          });
        }, { isolationLevel: 'Serializable' });
      } catch (error) {
        this.errorAgendaAmigable(error);
      }
      await this.notificar(sol.empresaEvento_id, 'reunion:iniciada', 'Reunión iniciada',
        ['VIRTUAL', 'MIXTA'].includes(reunion.tipoReunion)
          ? 'Tu reunión virtual comenzó. Abre esta notificación para acceder al enlace y unirte.'
          : 'Tu reunión comenzó. ¡Éxitos en la negociación!',
        Number(id), 'reunion');
      await this.notificar(sol.empresaEventorReceptora_id, 'reunion:iniciada', 'Reunión iniciada',
        ['VIRTUAL', 'MIXTA'].includes(reunion.tipoReunion)
          ? 'Tu reunión virtual comenzó. Abre esta notificación para acceder al enlace y unirte.'
          : 'Tu reunión comenzó. ¡Éxitos en la negociación!',
        Number(id), 'reunion');
      return { ok: true, iniciada: true };
    };

    const ahora = new Date();
    const inicioProgramado = new Date(reunion.fechaHoraInicioReunion);
    // Ya es la hora: inicia directo.
    if (ahora >= inicioProgramado) {
      return iniciar();
    }

    const faltanMs = inicioProgramado.getTime() - ahora.getTime();
    if (faltanMs > VENTANA_INICIO_ANTICIPADO_MINUTOS * 60_000) {
      const hora = inicioProgramado.toLocaleTimeString('es-BO', {
        timeZone: EVENT_TIME_ZONE, hour: '2-digit', minute: '2-digit',
      });
      throw new BadRequestException(
        `La reunión está programada para las ${hora}. Podrás solicitar el inicio anticipado ${VENTANA_INICIO_ANTICIPADO_MINUTOS} minutos antes.`,
      );
    }

    // Antes de la hora: consentimiento mutuo
    const yaSolicito = (reunion as any).inicioAnticipadoPor;
    if (!yaSolicito) {
      await this.prisma.reunion.update({
        where: { id: Number(id) },
        data: { inicioAnticipadoPor: Number(eeId), creadoModificadoFecha: new Date() },
      });
      await this.notificar(contraparteEeId, 'reunion:inicio-solicitado', 'Quieren iniciar la reunión',
        `${miNombre ?? 'La otra empresa'} quiere iniciar la reunión antes de la hora. Presiona "Iniciar ahora" en Reuniones para aceptar.`,
        Number(id), 'reunion');
      return { ok: true, iniciada: false, esperandoContraparte: true };
    }
    if (yaSolicito === Number(eeId)) {
      return { ok: true, iniciada: false, esperandoContraparte: true };
    }
    // La contraparte ya lo había pedido: ambos de acuerdo → iniciar
    return iniciar();
  }

  @Post('empresa/resultados')
  async registrarResultado(@Body() body: any) {
    const { eeId, euId, reunionId, calificacion, rango, observaciones } = body;
    if (!eeId || !euId || !reunionId || !calificacion || !rango)
      throw new BadRequestException('Calificación y rango de acuerdo son obligatorios');
    // Antes un valor fuera de rango llegaba hasta la restricción de la base y
    // el usuario veía un error genérico 500.
    if (!Number.isInteger(Number(calificacion)) || Number(calificacion) < 1 || Number(calificacion) > 5)
      throw new BadRequestException('La calificación debe ser un número entero entre 1 y 5.');
    exigir(
      errorTexto(rango, 'El rango de acuerdo', { min: 1, max: 45, minLetras: 0 }),
      errorTexto(observaciones, 'La observación', { min: 5, max: 505, minLetras: 3, obligatorio: false }),
    );

    // Verificar que la reunión existe y la empresa participa
    const reunion = await this.prisma.reunion.findFirst({
      where: {
        id: Number(reunionId), estaActivo: 1,
        solicitudreunion: {
          OR: [
            { empresaEvento_id: Number(eeId) },
            { empresaEventorReceptora_id: Number(eeId) },
          ],
        },
      },
      include: {
        solicitudreunion: {
          select: { empresaEvento_id: true, empresaEventorReceptora_id: true },
        },
      },
    });
    if (!reunion) throw new BadRequestException('Reunión no encontrada o no participas en ella');
    if (reunion.estadoReunion !== 'FINALIZADA' && reunion.fechaHoraFinReunion > new Date())
      throw new BadRequestException('La reunión debe estar finalizada antes de registrar el resultado');

    const sol = (reunion as any).solicitudreunion;
    const eeContraria = sol.empresaEvento_id === Number(eeId)
      ? sol.empresaEventorReceptora_id
      : sol.empresaEvento_id;

    // Verificar que no haya un resultado previo de esta empresa para esta reunión
    const yaExiste = await this.prisma.resultadoreunion.findFirst({
      where: { reunion_id: Number(reunionId), empresaeventoCalificadora_id: Number(eeId), estaActivo: 1 },
    });
    if (yaExiste) throw new BadRequestException('Ya registraste un resultado para esta reunión');

    // Verificar euId pertenece al eeId
    const euRecord = await this.prisma.empresa_usuario.findFirst({
      where: { id: Number(euId), empresaevento_id: Number(eeId) },
    });
    if (!euRecord || euRecord.estaActivo !== 1)
      throw new BadRequestException('Tu participante no está habilitado para registrar el resultado');

    return this.prisma.resultadoreunion.create({
      data: {
        reunion_id: Number(reunionId),
        empresaeventoCalificadora_id: Number(eeId),
        empresaeventoCalificada_id: eeContraria,
        empresa_usuario_id: Number(euId),
        calificacionReunion: Number(calificacion),
        rangoAcuerdoComercial: rango,
        observacionesPuntosTratados: String(observaciones ?? '').trim(),
        estaActivo: 1,
      },
    });
  }

  @Get('empresa/resultados')
  async getResultadosEmpresa(@Query('eeId') eeId: string) {
    if (!eeId) throw new BadRequestException('eeId requerido');
    return this.prisma.resultadoreunion.findMany({
      where: { empresaeventoCalificadora_id: Number(eeId), estaActivo: 1 },
      include: {
        reunion: {
          select: {
            id: true, fechaHoraInicioReunion: true, fechaHoraFinReunion: true,
            tipoReunion: true, estadoReunion: true,
            mesa: { select: { numeroMesa: true } },
            solicitudreunion: {
              select: {
                empresaEvento_id: true, empresaEventorReceptora_id: true,
                empresaevento_solicitudreunion_empresaEvento_idToempresaevento: {
                  select: { empresa: { select: { id: true, nombre: true } } },
                },
                empresaevento_solicitudreunion_empresaEventorReceptora_idToempresaevento: {
                  select: { empresa: { select: { id: true, nombre: true } } },
                },
              },
            },
          },
        },
        empresaevento_resultadoreunion_empresaeventoCalificada_idToempresaevento: {
          select: { empresa: { select: { id: true, nombre: true } } },
        },
      },
      orderBy: { fechaCreacion: 'desc' },
    });
  }

  @Get('empresa/dashboard-stats')
  async getEmpresaDashboardStats(@Query('eeId') eeId: string) {
    if (!eeId) throw new BadRequestException('eeId requerido');
    const eventoId = await this.getPrincipalEventoId();
    const ahora = new Date();
    const inscripcion = await this.prisma.empresaevento.findFirst({
      where: {
        id: Number(eeId),
        estaActivo: 1,
        ...(eventoId ? { evento_id: eventoId } : {}),
        empresa: { estaActivo: 1 },
      },
      include: { evento: true },
    });
    if (!inscripcion?.evento) throw new BadRequestException('Inscripción no activa para el evento actual');
    const solicitudesOperativas = this.filtroSolicitudOperativa(inscripcion.evento);
    const reunionesOperativas = this.filtroReunionOperativa(inscripcion.evento);

    const [pendientesRecibidas, pendientesEnviadas, reunionesProximas, reunionesFinalizadas, pendientesEvaluar, nextReunion, comunicados, actividades] =
      await Promise.all([
        // Solicitudes recibidas pendientes
        this.prisma.solicitudreunion.count({
          where: { AND: [solicitudesOperativas, { empresaEventorReceptora_id: Number(eeId), estadoSolicitud: 'PENDIENTE' }] },
        }),
        // Solicitudes enviadas pendientes
        this.prisma.solicitudreunion.count({
          where: { AND: [solicitudesOperativas, { empresaEvento_id: Number(eeId), estadoSolicitud: 'PENDIENTE' }] },
        }),
        // Próximas reuniones: confirmadas pero todavía no terminaron.
        this.prisma.reunion.count({
          where: { AND: [reunionesOperativas, {
            estadoReunion: { in: ['PROGRAMADA', 'REPROGRAMADA', 'EN_CURSO'] },
            solicitudreunion: {
              OR: [{ empresaEvento_id: Number(eeId) }, { empresaEventorReceptora_id: Number(eeId) }],
            },
          }] },
        }),
        // Reuniones ya finalizadas (separado de las próximas: antes se mostraban juntas).
        this.prisma.reunion.count({
          where: { AND: [reunionesOperativas, {
            estadoReunion: 'FINALIZADA',
            solicitudreunion: {
              OR: [{ empresaEvento_id: Number(eeId) }, { empresaEventorReceptora_id: Number(eeId) }],
            },
          }] },
        }),
        // Reuniones finalizadas que este encargado todavía no evaluó.
        this.prisma.reunion.count({
          where: { AND: [reunionesOperativas, {
            estadoReunion: 'FINALIZADA',
            solicitudreunion: {
              OR: [{ empresaEvento_id: Number(eeId) }, { empresaEventorReceptora_id: Number(eeId) }],
            },
            resultadoreunion: {
              none: { empresaeventoCalificadora_id: Number(eeId), estaActivo: 1 },
            },
          }] },
        }),
        // Próxima reunión
        this.prisma.reunion.findFirst({
          where: { AND: [reunionesOperativas, {
            estadoReunion: { notIn: ['CANCELADA', 'FINALIZADA'] },
            fechaHoraInicioReunion: { gte: ahora },
            solicitudreunion: {
              OR: [{ empresaEvento_id: Number(eeId) }, { empresaEventorReceptora_id: Number(eeId) }],
            },
          }] },
          orderBy: { fechaHoraInicioReunion: 'asc' },
          include: {
            mesa: { select: { numeroMesa: true } },
            solicitudreunion: {
              include: {
                empresaevento_solicitudreunion_empresaEvento_idToempresaevento: {
                  include: { empresa: { select: { id: true, nombre: true } } },
                },
                empresaevento_solicitudreunion_empresaEventorReceptora_idToempresaevento: {
                  include: { empresa: { select: { id: true, nombre: true } } },
                },
              },
            },
          },
        }),
        // Últimos 3 comunicados publicados
        this.prisma.noticia.findMany({
          where: { ...(eventoId ? { evento_id: eventoId } : {}), estaActivo: 1, estadoPublicacion: 'PUBLICADO' },
          orderBy: { fechaHoraPublicacion: 'desc' },
          take: 3,
          select: { id: true, tituloNoticia: true, tipoNoticia: true, fechaHoraPublicacion: true },
        }),
        // Próximas 3 actividades
        this.prisma.actividadprograma.findMany({
          where: { ...(eventoId ? { evento_id: eventoId } : {}), estaActivo: 1, fechaActividad: { gte: ahora } },
          orderBy: [{ fechaActividad: 'asc' }, { horaInicioActividad: 'asc' }],
          take: 3,
          select: { id: true, nombreActividad: true, fechaActividad: true, horaInicioActividad: true, tipoActividad: true },
        }),
      ]);

    let proximaReunion = null;
    if (nextReunion) {
      const sol = (nextReunion as any).solicitudreunion;
      const solicitanteEe = sol?.empresaevento_solicitudreunion_empresaEvento_idToempresaevento;
      const receptoraEe = sol?.empresaevento_solicitudreunion_empresaEventorReceptora_idToempresaevento;
      const soyA = solicitanteEe?.id === Number(eeId);
      proximaReunion = {
        id: nextReunion.id,
        inicio: nextReunion.fechaHoraInicioReunion,
        fin: nextReunion.fechaHoraFinReunion,
        tipo: nextReunion.tipoReunion,
        estado: nextReunion.estadoReunion,
        mesa: nextReunion.mesa,
        contraparte: soyA ? receptoraEe?.empresa : solicitanteEe?.empresa,
        enlace: sol?.enlaceReunionVirtual ?? null,
      };
    }

    return {
      pendientesRecibidas,
      pendientesEnviadas,
      reunionesProximas,
      reunionesFinalizadas,
      reunionesTotal: reunionesProximas + reunionesFinalizadas,
      pendientesEvaluar,
      proximaReunion,
      comunicados: comunicados.map((c) => ({
        id: c.id,
        titulo: c.tituloNoticia,
        tipo: c.tipoNoticia,
        fecha: c.fechaHoraPublicacion,
      })),
      actividades: actividades.map((a) => ({
        id: a.id,
        nombre: a.nombreActividad,
        fecha: a.fechaActividad,
        hora: a.horaInicioActividad,
        tipo: a.tipoActividad,
      })),
    };
  }

  // ─── Participantes endpoints ───────────────────────────────────────────────

  @Get('empresa/participantes')
  async getEmpresaParticipantes(@Query('eeId') eeId: string) {
    if (!eeId) throw new BadRequestException('eeId requerido');

    const ee = await this.prisma.empresaevento.findFirst({
      where: { id: Number(eeId), estaActivo: 1 },
      include: {
        paquete: { select: { maxParticipantes: true, credencialesIncluidas: true, nombre: true, nivelMesa: true } },
        evento: { select: { maxParticipantesPorEmpresa: true } },
        // Se traen también los desactivados para poder reactivarlos: antes
        // desaparecían de la lista por completo, como si se hubieran borrado.
        empresa_usuario: {
          include: { usuario: { select: { id: true, nombres: true, apellidoPaterno: true, correo: true, telefono: true } } },
          orderBy: [{ estaActivo: 'desc' }, { id: 'asc' }],
        },
        empresaeventocomprobantes: {
          where: { estaActivo: 1 },
          orderBy: { fechaCreacion: 'asc' },
        },
      },
    });
    if (!ee) throw new BadRequestException('EmpresaEvento no encontrada');

    const activos = (ee as any).empresa_usuario.filter((eu: any) => eu.estaActivo === 1);
    const slotsUsados = activos.length;
    const slotsPagados = ee.numeroParticipantes;
    const slotsDisponibles = Math.max(0, slotsPagados - slotsUsados);
    // Ya no hay tope de personas por empresa: lo único que limita es cuántos
    // cupos extra se pueden comprar por tanda (QR configurados por el admin).
    const maxPorCompra = await this.maxCuposPorCompra(ee.evento_id);
    // `maxPermitidos` se mantiene (= pagados + una tanda) para las apps ya
    // instaladas, que lo usan para calcular cuántos cupos se pueden pedir.
    const maxPermitidos = slotsPagados + maxPorCompra;

    const pagos = (ee as any).empresaeventocomprobantes.map((c: any) => ({
      id: c.id, tipoPago: c.tipoPago, cantidadParticipantes: c.cantidadParticipantes,
      montoPago: c.montoPago, estadoPago: c.estadoPago, observacion: c.observacion,
      urlComprobante: c.urlComprobantePagoInscripcion, fechaCreacion: c.fechaCreacion,
    }));
    const pagoAdicionalPendiente = pagos.some(
      (p: any) => p.tipoPago === 'ADICIONAL' && p.estadoPago === 'PENDIENTE',
    );

    return {
      slotsUsados, slotsPagados, slotsDisponibles, maxPermitidos, maxPorCompra, pagoAdicionalPendiente,
      participantes: (ee as any).empresa_usuario.map((eu: any) => ({
        id: eu.id, esResponsable: eu.esResponsable === 1, cargo: eu.cargo, estaActivo: eu.estaActivo === 1,
        usuario: this.datosUsuarioDeInscripcion(eu),
      })),
      pagos,
    };
  }

  @Post('empresa/participantes')
  async agregarParticipante(@Body() body: { eeId: number; euEncargadoId: number; nombres: string; apellidoPaterno: string; correo: string; telefono?: string; cargo?: string }) {
    const { eeId, euEncargadoId, nombres, apellidoPaterno, cargo } = body;
    if (!eeId || !euEncargadoId || !nombres?.trim() || !apellidoPaterno?.trim() || !body.correo?.trim() || !body.telefono?.trim())
      throw new BadRequestException('Campos requeridos: eeId, euEncargadoId, nombres, apellidoPaterno, correo, telefono');
    const correo = normalizarCorreo(body.correo);
    const errDatos = errorNombrePersona(nombres, 'El nombre del participante')
      || errorNombrePersona(apellidoPaterno, 'El apellido paterno del participante')
      || errorCorreo(correo, 'El correo del participante')
      || errorTelefono(body.telefono, 'El teléfono del participante');
    if (errDatos) throw new BadRequestException(errDatos);
    const telefonoValidado = normalizarTelefono(body.telefono);
    if (telefonoValidado.length < 7)
      throw new BadRequestException('El teléfono del participante no es válido.');
    const errCargo = errorCargo(cargo, 'El cargo del participante');
    if (errCargo) throw new BadRequestException(errCargo);

    // Verificar que el encargado es responsable
    const encargado = await this.prisma.empresa_usuario.findFirst({
      where: { id: Number(euEncargadoId), empresaevento_id: Number(eeId), esResponsable: 1, estaActivo: 1 },
    });
    if (!encargado) throw new BadRequestException('Solo el Encargado puede agregar participantes');

    const ee = await this.prisma.empresaevento.findFirst({
      where: { id: Number(eeId), estaActivo: 1, estadoVerificacionPago: 'COMPLETADO', estadoHabilitacionAcceso: 'HABILITADO' },
      include: {
        paquete: { select: { maxParticipantes: true, credencialesIncluidas: true, nombre: true, nivelMesa: true } },
        evento: { select: { id: true, maxParticipantesPorEmpresa: true } },
        empresa_usuario: { where: { estaActivo: 1 } },
      },
    });
    if (!ee) throw new BadRequestException('EmpresaEvento no habilitada');

    const slotsUsados = (ee as any).empresa_usuario.length;
    const slotsPagados = ee.numeroParticipantes;

    // Solo cuentan los cupos pagados: no hay otro tope de participantes.
    if (slotsUsados >= slotsPagados) throw new BadRequestException('No hay cupos pagados disponibles. Solicita cupos adicionales.');

    const correoNorm = correo.trim().toLowerCase();
    const existeUser = await this.prisma.usuario.findFirst({
      where: { correo: { equals: correoNorm, mode: 'insensitive' } },
      include: {
        empresa_usuario: {
          where: { estaActivo: 1, empresaevento: { evento_id: ee.evento_id, estaActivo: 1 } },
          select: { id: true },
        },
      },
      orderBy: [{ estaActivo: 'desc' }, { id: 'desc' }],
    });
    if (existeUser && ['ADMINISTRADOR', 'TECNICO', 'TECNICO_EVENTOS'].includes(existeUser.rolEvento))
      throw new BadRequestException('Ese correo pertenece a una cuenta interna');
    if (existeUser?.empresa_usuario.length)
      throw new BadRequestException('Ese correo ya tiene una inscripción en el evento actual');
    const telefonoNorm = normalizarTelefono(body.telefono);
    if (telefonoNorm) {
      const participantesEvento = await this.prisma.empresa_usuario.findMany({
        where: {
          estaActivo: 1,
          empresaevento: { evento_id: ee.evento_id, estaActivo: 1 },
        },
        select: { usuario_id: true, telefonoEvento: true, usuario: { select: { telefono: true } } },
      });
      if (participantesEvento.some((vinculo) =>
        vinculo.usuario_id !== existeUser?.id &&
        normalizarTelefono(vinculo.telefonoEvento || vinculo.usuario.telefono) === telefonoNorm))
        throw new BadRequestException('Ese teléfono ya pertenece a otra cuenta');
    }

    const pwd = existeUser ? null : generarPasswordTemporal();
    const hashed = pwd ? await bcrypt.hash(pwd, 10) : null;

    const { nuevoUsuario, nuevoEu } = await this.prisma.$transaction(async (tx) => {
      const usadosActuales = await tx.empresa_usuario.count({ where: { empresaevento_id: Number(eeId), estaActivo: 1 } });
      if (usadosActuales >= slotsPagados)
        throw new BadRequestException('No quedan cupos disponibles para agregar otro participante.');
      const nuevoUsuario = existeUser
        ? await tx.usuario.update({
            where: { id: existeUser.id },
            data: { estaActivo: 1, creadoModificadoFecha: new Date() },
          })
        : await tx.usuario.create({ data: {
            nombres: nombres.trim(), apellidoPaterno: apellidoPaterno.trim(),
            correo: correoNorm, contrasenia: hashed!,
            telefono: body.telefono!.trim(),
            urlFotoPerfil: `https://ui-avatars.com/api/?name=${encodeURIComponent(nombres)}+${encodeURIComponent(apellidoPaterno)}&background=449D3A&color=fff&size=128`,
            rolEvento: 'EMPRESA', estaActivo: 1,
          }});
      const nuevoEu = await tx.empresa_usuario.create({ data: {
        empresa_id: ee.empresa_id, usuario_id: nuevoUsuario.id,
        empresaevento_id: Number(eeId), cargo: limpiarCargo(cargo),
        esResponsable: 0, estaActivo: 1,
        nombresEvento: nombres.trim(), apellidoPaternoEvento: apellidoPaterno.trim(),
        telefonoEvento: body.telefono!.trim(),
      }});
      return { nuevoUsuario, nuevoEu };
    }, { isolationLevel: 'Serializable' });

    // La empresa ya está habilitada: generamos la credencial QR del nuevo
    // participante igual que al aprobar el pago (antes quedaba sin QR).
    try {
      await this.generarCredencialQR(nuevoEu.id, '', `${nuevoUsuario.nombres} ${nuevoUsuario.apellidoPaterno}`);
    } catch (qrErr) {
      console.warn(`[WARN] No se pudo generar credencial QR para nuevo participante euId=${nuevoEu.id}:`, qrErr instanceof Error ? qrErr.message : qrErr);
    }

    console.warn(`[INFO] Participante ${correoNorm} ${existeUser ? 'vinculado al nuevo evento' : 'creado'}; las contraseñas nunca se registran.`);

    let credencialesEnviadas = false;
    let errorEnvio: string | null = null;
    if (pwd) {
      // Cuenta nueva: sí hay contraseña temporal que entregar. Se reutiliza el
      // mismo envío robusto que usa el admin al reenviar credenciales, para no
      // dejar al participante sin aviso si el correo falla silenciosamente.
      const eventoCfg = ee.evento?.id
        ? await this.prisma.evento.findUnique({ where: { id: ee.evento.id }, select: { nombre: true, edicion: true } })
        : null;
      const empresaNombreEnvio = await this.prisma.empresa.findUnique({ where: { id: ee.empresa_id }, select: { nombre: true } });
      const envio = await this.enviarCredencialesParticipante(
        { correo: correoNorm, nombres: nombres.trim(), apellidoPaterno: apellidoPaterno.trim() },
        pwd, empresaNombreEnvio?.nombre ?? 'tu empresa', eventoCfg,
      );
      credencialesEnviadas = envio.ok;
      errorEnvio = envio.error;
    } else {
      // Cuenta ya existente: no se cambia la contraseña, así que no hay nada
      // nuevo que enviarle por correo.
      credencialesEnviadas = true;
    }
    return {
      ok: true, participanteId: nuevoEu.id, correo: correoNorm, credencialesEnviadas, errorEnvio,
      reutilizado: Boolean(existeUser),
    };
  }

  @Post('empresa/participantes/:euId/reenviar-credenciales')
  async reenviarCredencialesParticipanteEmpresa(@Param('euId') euId: string, @Body() body: { eeId: number; euEncargadoId: number }) {
    const { eeId, euEncargadoId } = body;
    if (!eeId || !euEncargadoId) throw new BadRequestException('eeId y euEncargadoId requeridos');
    const encargado = await this.prisma.empresa_usuario.findFirst({
      where: { id: Number(euEncargadoId), empresaevento_id: Number(eeId), esResponsable: 1, estaActivo: 1 },
    });
    if (!encargado) throw new BadRequestException('Solo el Encargado puede reenviar credenciales');

    const eu = await this.prisma.empresa_usuario.findFirst({
      where: { id: Number(euId), empresaevento_id: Number(eeId), estaActivo: 1 },
      include: { usuario: { select: { id: true, correo: true, nombres: true, apellidoPaterno: true, contrasenia: true } } },
    });
    if (!eu) throw new BadRequestException('Participante no encontrado');

    const pwd = `Rn!${randomBytes(7).toString('base64url')}9aA`;
    const hashed = await bcrypt.hash(pwd, 10);
    await this.prisma.usuario.update({ where: { id: eu.usuario.id }, data: { contrasenia: hashed, creadoModificadoFecha: new Date() } });

    const eventoId = await this.getPrincipalEventoId();
    const evento = eventoId ? await this.prisma.evento.findUnique({ where: { id: eventoId }, select: { nombre: true, edicion: true } }) : null;
    const empresa = await this.prisma.empresa.findUnique({ where: { id: encargado.empresa_id }, select: { nombre: true } });
    const envio = await this.enviarCredencialesParticipante(eu.usuario, pwd, empresa?.nombre ?? 'tu empresa', evento);
    if (!envio.ok) {
      await this.prisma.usuario.update({ where: { id: eu.usuario.id }, data: { contrasenia: eu.usuario.contrasenia } });
      throw new BadRequestException(`No se pudo enviar el correo (${envio.error ?? 'error desconocido'}). La contraseña anterior continúa vigente.`);
    }
    return { ok: true, correoEnviado: true, correo: eu.usuario.correo };
  }

  @Put('empresa/participantes/:euId/desactivar')
  async desactivarParticipante(@Param('euId') euId: string, @Body() body: { eeId: number; euEncargadoId: number }) {
    const { eeId, euEncargadoId } = body;
    if (!eeId || !euEncargadoId) throw new BadRequestException('eeId y euEncargadoId requeridos');

    const encargado = await this.prisma.empresa_usuario.findFirst({
      where: { id: Number(euEncargadoId), empresaevento_id: Number(eeId), esResponsable: 1, estaActivo: 1 },
    });
    if (!encargado) throw new BadRequestException('Solo el Encargado puede desactivar participantes');

    if (Number(euId) === Number(euEncargadoId)) throw new BadRequestException('No puedes desactivarte a ti mismo');

    const eu = await this.prisma.empresa_usuario.findFirst({
      where: { id: Number(euId), empresaevento_id: Number(eeId), esResponsable: 0, estaActivo: 1 },
    });
    if (!eu) throw new BadRequestException('Participante no encontrado o no se puede desactivar');

    await this.prisma.empresa_usuario.update({
      where: { id: Number(euId) },
      data: { estaActivo: 0 },
    });
    await this.prisma.usuario.update({
      where: { id: eu.usuario_id },
      data: { estaActivo: 0 },
    });

    return { ok: true };
  }

  // La desactivación es lógica (el participante queda oculto del evento pero
  // no se borra); esto es lo que le devuelve el acceso sin tener que
  // registrarlo de nuevo desde cero.
  @Put('empresa/participantes/:euId/activar')
  async activarParticipante(@Param('euId') euId: string, @Body() body: { eeId: number; euEncargadoId: number }) {
    const { eeId, euEncargadoId } = body;
    if (!eeId || !euEncargadoId) throw new BadRequestException('eeId y euEncargadoId requeridos');

    const encargado = await this.prisma.empresa_usuario.findFirst({
      where: { id: Number(euEncargadoId), empresaevento_id: Number(eeId), esResponsable: 1, estaActivo: 1 },
    });
    if (!encargado) throw new BadRequestException('Solo el Encargado puede reactivar participantes');

    const ee = await this.prisma.empresaevento.findFirst({
      where: { id: Number(eeId), estaActivo: 1 },
      include: {
        paquete: { select: { maxParticipantes: true, credencialesIncluidas: true, nombre: true } },
        evento: { select: { maxParticipantesPorEmpresa: true } },
        empresa_usuario: { where: { estaActivo: 1 } },
      },
    });
    if (!ee) throw new BadRequestException('EmpresaEvento no encontrada');

    const eu = await this.prisma.empresa_usuario.findFirst({
      where: { id: Number(euId), empresaevento_id: Number(eeId), estaActivo: 0 },
    });
    if (!eu) throw new BadRequestException('Participante no encontrado o ya está activo');

    const slotsUsados = (ee as any).empresa_usuario.length;
    const slotsPagados = ee.numeroParticipantes;
    if (slotsUsados >= slotsPagados) throw new BadRequestException('No hay cupos pagados disponibles para reactivar a este participante.');

    await this.prisma.empresa_usuario.update({ where: { id: Number(euId) }, data: { estaActivo: 1 } });
    await this.prisma.usuario.update({ where: { id: eu.usuario_id }, data: { estaActivo: 1 } });
    return { ok: true };
  }

  // ─── Pagos adicionales endpoints ───────────────────────────────────────────

  @Get('empresa/pagos-adicionales/qr')
  async getQrPagoAdicional(@Query('eeId') eeId: string, @Query('cantidad') cantidad: string) {
    const ee = await this.prisma.empresaevento.findFirst({
      where: { id: Number(eeId), estaActivo: 1 },
      include: { evento: { include: { eventoreglaqr: { where: { estadoActivo: 1 }, orderBy: { rangoDesde: 'asc' } } } }, paquete: true },
    });
    if (!ee) throw new BadRequestException('Empresa no encontrada.');
    const nuevos = Math.max(1, Number(cantidad));
    const maxPorCompra = await this.maxCuposPorCompra(ee.evento_id);
    if (maxPorCompra < 1 || nuevos > maxPorCompra)
      throw new BadRequestException(maxPorCompra < 1 ? 'El organizador todavía no habilitó la compra de cupos adicionales.' : `Puedes pedir hasta ${maxPorCompra} cupo(s) adicional(es) por compra.`);
    const total = ee.numeroParticipantes + nuevos;
    // Un QR por cantidad de cupos adicionales (ya no por el total resultante
    // de participantes): se busca el que coincide exactamente con lo pedido.
    const regla = ee.evento.eventoreglaqr.find((r: any) => nuevos >= r.rangoDesde && nuevos <= r.rangoHasta);
    return { cantidad: nuevos, total, urlQR: regla?.urlQR || ee.paquete?.urlQR || null, monto: Number(ee.evento.costoParticipanteExtra) * nuevos };
  }

  @Get('admin/auditoria')
  async getAuditoria(@Query('page') page = '1', @Query('limit') limit = '50', @Query('usuarioId') usuarioId?: string) {
    const take = Math.min(Math.max(Number(limit) || 50, 1), 200);
    const offset = (Math.max(Number(page) || 1, 1) - 1) * take;
    return this.prisma.$queryRaw`
      SELECT a.id::text, a.usuario_id AS "usuarioId", a.rol, a.accion, a.ruta, a.metodo, a.ip,
             a.detalles, a.fecha_creacion AS "fechaCreacion",
             concat_ws(' ', u.nombres, u."apellidoPaterno") AS "actorNombre", u.correo AS "actorCorreo"
      FROM auditoria a LEFT JOIN usuario u ON u.id = a.usuario_id
      WHERE (${usuarioId ? Number(usuarioId) : null}::integer IS NULL OR a.usuario_id = ${usuarioId ? Number(usuarioId) : null})
      ORDER BY a.fecha_creacion DESC LIMIT ${take} OFFSET ${offset}`;
  }

  @Post('empresa/pagos-adicionales')
  async solicitarPagoAdicional(@Body() body: { eeId: number; euEncargadoId: number; cantidadParticipantes: number; urlComprobante: string }) {
    const { eeId, euEncargadoId, cantidadParticipantes, urlComprobante } = body;
    if (!eeId || !euEncargadoId || !cantidadParticipantes || !urlComprobante)
      throw new BadRequestException('Campos requeridos: eeId, euEncargadoId, cantidadParticipantes, urlComprobante');

    const encargado = await this.prisma.empresa_usuario.findFirst({
      where: { id: Number(euEncargadoId), empresaevento_id: Number(eeId), esResponsable: 1 },
    });
    if (!encargado) throw new BadRequestException('Solo el Encargado puede solicitar cupos adicionales');

    const ee = await this.prisma.empresaevento.findFirst({
      where: { id: Number(eeId), estaActivo: 1 },
      include: {
        paquete: { select: { maxParticipantes: true, credencialesIncluidas: true, nombre: true, nivelMesa: true } },
        evento: { select: { maxParticipantesPorEmpresa: true, costoParticipanteExtra: true } },
        empresa_usuario: { where: { estaActivo: 1 } },
      },
    });
    if (!ee) throw new BadRequestException('EmpresaEvento no encontrada');

    // El límite es por compra: hasta el mayor QR de cupos adicionales que el
    // administrador configuró; no hay tope sobre el total de participantes.
    const maxPorCompra = await this.maxCuposPorCompra(ee.evento_id);
    const cantidad = Number(cantidadParticipantes);
    if (!Number.isInteger(cantidad) || cantidad < 1)
      throw new BadRequestException('Indica cuántos cupos adicionales necesitas.');
    if (maxPorCompra < 1)
      throw new BadRequestException('El organizador todavía no habilitó la compra de cupos adicionales.');
    if (cantidad > maxPorCompra)
      throw new BadRequestException(`Puedes pedir hasta ${maxPorCompra} cupo(s) adicional(es) por compra. Si necesitas más, haz otra compra después de que se apruebe esta.`);

    const costo = ((ee as any).evento?.costoParticipanteExtra ?? 0) * Number(cantidadParticipantes);

    const comprobante = await this.prisma.empresaeventocomprobantes.create({
      data: {
        empresaEvento_id: Number(eeId),
        urlComprobantePagoInscripcion: urlComprobante,
        tipoPago: 'ADICIONAL',
        cantidadParticipantes: Number(cantidadParticipantes),
        montoPago: costo,
        estadoPago: 'PENDIENTE',
        estaActivo: 1,
      },
    });

    return { ok: true, comprobanteId: comprobante.id, montoPago: costo };
  }

  @Get('empresa/pagos-adicionales')
  async getPagosAdicionalesEmpresa(@Query('eeId') eeId: string) {
    if (!eeId) throw new BadRequestException('eeId requerido');
    const pagos = await this.prisma.empresaeventocomprobantes.findMany({
      where: { empresaEvento_id: Number(eeId), estaActivo: 1 },
      orderBy: { fechaCreacion: 'asc' },
    });
    return pagos.map((p: any) => ({
      id: p.id, tipoPago: p.tipoPago, cantidadParticipantes: p.cantidadParticipantes,
      montoPago: p.montoPago, montoEsperado: p.montoEsperado ?? null, estadoPago: p.estadoPago, observacion: p.observacion,
      urlComprobante: p.urlComprobantePagoInscripcion, fechaCreacion: p.fechaCreacion,
    }));
  }

  // ─── Admin pagos adicionales endpoints ────────────────────────────────────

  @Get('admin/finanzas/resumen')
  async getResumenFinanciero() {
    const eventoId = await this.getPrincipalEventoId();
    if (!eventoId) return { totalPaquetes: 0, totalAdicionales: 0, total: 0, cantidadPagosPaquetes: 0, cantidadPagosAdicionales: 0, diferenciaConEsperado: 0, pagosConDiferencia: 0 };

    const [pagosPaquetes, pagosAdicionales, pagosMejora] = await Promise.all([
      this.prisma.empresaevento.findMany({
        where: { evento_id: eventoId, estaActivo: 1, estadoVerificacionPago: 'COMPLETADO' },
        select: { id: true, montoPagado: true, montoEsperado: true },
      }),
      this.prisma.empresaeventocomprobantes.findMany({
        where: { estaActivo: 1, tipoPago: 'ADICIONAL', estadoPago: 'COMPLETADO', empresaevento: { evento_id: eventoId } },
        select: { montoPago: true, montoEsperado: true },
      }),
      this.prisma.empresaeventocomprobantes.findMany({
        where: { estaActivo: 1, tipoPago: 'MEJORA', estadoPago: 'COMPLETADO', empresaevento: { evento_id: eventoId } },
        select: { empresaEvento_id: true, montoPago: true, montoEsperado: true },
      }),
    ]);
    // `montoPagado` es lo realmente recibido (incluye las mejoras de paquete).
    const totalPaquetes = pagosPaquetes.reduce((suma, p) => suma + Number(p.montoPagado ?? 0), 0);
    const totalAdicionales = pagosAdicionales.reduce((suma, p) => suma + Number(p.montoPago ?? 0), 0);
    // Diferencia contra lo esperado según los paquetes: solo cuenta los pagos en
    // los que el administrador registró un monto distinto al aprobar.
    const mejorasPorEe = new Map<number, number>();
    for (const m of pagosMejora) mejorasPorEe.set(m.empresaEvento_id, (mejorasPorEe.get(m.empresaEvento_id) ?? 0) + Number(m.montoPago ?? 0));
    let diferencia = 0;
    let conDiferencia = 0;
    for (const p of pagosPaquetes) {
      if (p.montoEsperado == null) continue;
      const inscripcionReal = Number(p.montoPagado ?? 0) - (mejorasPorEe.get(p.id) ?? 0);
      const d = inscripcionReal - Number(p.montoEsperado);
      if (d !== 0) { diferencia += d; conDiferencia += 1; }
    }
    for (const p of [...pagosAdicionales, ...pagosMejora]) {
      if (p.montoEsperado == null) continue;
      const d = Number(p.montoPago ?? 0) - Number(p.montoEsperado);
      if (d !== 0) { diferencia += d; conDiferencia += 1; }
    }
    return {
      totalPaquetes,
      totalAdicionales,
      total: totalPaquetes + totalAdicionales,
      cantidadPagosPaquetes: pagosPaquetes.length,
      cantidadPagosAdicionales: pagosAdicionales.length,
      diferenciaConEsperado: Math.round(diferencia * 100) / 100,
      pagosConDiferencia: conDiferencia,
    };
  }

  @Get('admin/pagos-adicionales')
  async getPagosAdicionalesAdmin(@Query('estado') estado?: string) {
    const eventoId = await this.getPrincipalEventoId();
    const where: any = { estaActivo: 1, tipoPago: 'ADICIONAL' };
    if (estado) where.estadoPago = estado;
    if (eventoId) where.empresaevento = { evento_id: eventoId };
    const pagos = await this.prisma.empresaeventocomprobantes.findMany({
      where,
      orderBy: { fechaCreacion: 'desc' },
      include: {
        empresaevento: {
          include: { empresa: true },
        },
      },
    });
    return pagos.map((p: any) => ({
      id: p.id, tipoPago: p.tipoPago, cantidadParticipantes: p.cantidadParticipantes,
      montoPago: p.montoPago, montoEsperado: p.montoEsperado ?? null, estadoPago: p.estadoPago, observacion: p.observacion,
      urlComprobante: p.urlComprobantePagoInscripcion, fechaCreacion: p.fechaCreacion,
      empresa: p.empresaevento?.empresa ?? null,
      eeId: p.empresaEvento_id,
    }));
  }

  @Put('admin/pagos-adicionales/:id/aprobar')
  async aprobarPagoAdicional(@Param('id') id: string, @Body() body?: { montoRecibido?: number | string }) {
    const montoRecibido = this.leerMontoRecibido(body?.montoRecibido);
    const comp = await this.prisma.empresaeventocomprobantes.findFirst({
      where: { id: Number(id), tipoPago: 'ADICIONAL', estadoPago: 'PENDIENTE' },
      include: { empresaevento: { include: { paquete: { select: { maxParticipantes: true, credencialesIncluidas: true, nombre: true, nivelMesa: true } }, evento: { select: { maxParticipantesPorEmpresa: true } } } } },
    });
    if (!comp) throw new BadRequestException('Comprobante adicional no encontrado o ya procesado');

    const ee = (comp as any).empresaevento;
    const nuevoTotal = ee.numeroParticipantes + (comp as any).cantidadParticipantes;

    await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.empresaeventocomprobantes.updateMany({
        where: { id: Number(id), tipoPago: 'ADICIONAL', estadoPago: 'PENDIENTE' },
        data: {
          estadoPago: 'COMPLETADO',
          ...(montoRecibido != null ? {
            montoPago: montoRecibido,
            montoEsperado: Number((comp as any).montoPago ?? montoRecibido) !== montoRecibido ? ((comp as any).montoPago ?? null) : null,
          } : {}),
        },
      });
      if (claimed.count !== 1) throw new BadRequestException('El pago ya fue procesado por otro usuario');
      await tx.empresaevento.update({
        where: { id: ee.id },
        data: { numeroParticipantes: nuevoTotal, creadoModificadoFecha: new Date() },
      });
    }, { isolationLevel: 'Serializable' });
    await this.notificar(ee.id, 'pago-adicional:aprobado', 'Pago adicional aprobado',
      `Tu pago adicional fue aprobado. Ahora tienes ${nuevoTotal} cupos totales.`);
    return { ok: true, nuevoTotalSlots: nuevoTotal };
  }

  @Put('admin/pagos-adicionales/:id/rechazar')
  async rechazarPagoAdicional(@Param('id') id: string, @Body() body: { motivo?: string }) {
    const comp = await this.prisma.empresaeventocomprobantes.findFirst({
      where: { id: Number(id), tipoPago: 'ADICIONAL' },
    });
    if (!comp) throw new BadRequestException('Comprobante no encontrado');
    exigir(errorTexto(body.motivo, 'El motivo de rechazo', { min: 5, max: 500, minLetras: 3, obligatorio: false }));
    await this.prisma.empresaeventocomprobantes.update({
      where: { id: Number(id) },
      data: { estadoPago: 'RECHAZADO', observacion: body.motivo?.trim() || null },
    });
    await this.notificar((comp as any).empresaEvento_id, 'pago-adicional:rechazado', 'Pago adicional rechazado',
      `Tu pago adicional fue rechazado.${body.motivo ? ' Motivo: ' + body.motivo : ''}`);
    return { ok: true };
  }

  @Put('admin/pagos-adicionales/:id/observar')
  async observarPagoAdicional(@Param('id') id: string, @Body() body: { observacion: string }) {
    exigir(errorTexto(body.observacion, 'La observación', { min: 5, max: 500, minLetras: 3 }));
    await this.prisma.empresaeventocomprobantes.update({
      where: { id: Number(id) },
      data: { estadoPago: 'OBSERVADO', observacion: body.observacion },
    });
    return { ok: true };
  }

  // Pagos esperando revisión, para los badges rojos de Pagos (iniciales,
  // cupos adicionales y mejoras de paquete).
  @Get('admin/pagos-resumen')
  async getPagosResumenAdmin() {
    const eventoId = await this.getPrincipalEventoId();
    if (!eventoId) return { iniciales: 0, foro: 0, adicionales: 0, mejoras: 0, total: 0 };
    const comprobantes = (tipoPago: string) => this.prisma.empresaeventocomprobantes.count({
      where: { tipoPago, estadoPago: 'PENDIENTE', estaActivo: 1, empresaevento: { evento_id: eventoId, estaActivo: 1 } },
    });
    // Los pagos de Foro se cuentan aparte: se gestionan en Foro · Personal.
    const pendientesIniciales = (esForo: boolean) => this.prisma.empresaevento.count({
      where: {
        evento_id: eventoId, estaActivo: 1, estadoVerificacionPago: 'PENDIENTE',
        empresa_usuario: { some: { usuario: { rolEvento: esForo ? 'FORO' : { not: 'FORO' } } } },
      },
    });
    const [iniciales, foro, adicionales, mejoras] = await Promise.all([
      pendientesIniciales(false),
      pendientesIniciales(true),
      comprobantes('ADICIONAL'),
      comprobantes('MEJORA'),
    ]);
    return { iniciales, foro, adicionales, mejoras, total: iniciales + adicionales + mejoras };
  }

  // ─── Admin: mejoras de paquete ─────────────────────────────────────────────

  @Get('admin/pagos-mejora')
  async getPagosMejoraAdmin(@Query('estado') estado?: string) {
    const eventoId = await this.getPrincipalEventoId();
    const where: any = { estaActivo: 1, tipoPago: 'MEJORA' };
    if (estado) where.estadoPago = estado;
    if (eventoId) where.empresaevento = { evento_id: eventoId };
    const pagos = await this.prisma.empresaeventocomprobantes.findMany({
      where,
      orderBy: { fechaCreacion: 'desc' },
      include: {
        empresaevento: { include: { empresa: true, paquete: { select: { nombre: true } } } },
        paqueteDestino: { select: { id: true, nombre: true, costo: true } },
      },
    });
    return pagos.map((p: any) => ({
      id: p.id, montoPago: p.montoPago, montoEsperado: p.montoEsperado ?? null, estadoPago: p.estadoPago, observacion: p.observacion,
      urlComprobante: p.urlComprobantePagoInscripcion, fechaCreacion: p.fechaCreacion,
      empresa: p.empresaevento?.empresa ?? null,
      eeId: p.empresaEvento_id,
      paqueteActual: p.empresaevento?.paquete?.nombre ?? null,
      paqueteDestino: p.paqueteDestino,
    }));
  }

  @Put('admin/pagos-mejora/:id/aprobar')
  async aprobarMejoraPaquete(@Param('id') id: string, @Body() body?: { montoRecibido?: number | string }) {
    const montoRecibido = this.leerMontoRecibido(body?.montoRecibido);
    const comp = await this.prisma.empresaeventocomprobantes.findFirst({
      where: { id: Number(id), tipoPago: 'MEJORA', estadoPago: 'PENDIENTE' },
      include: { paqueteDestino: true, empresaevento: true },
    });
    if (!comp || !comp.paqueteDestino) throw new BadRequestException('Comprobante de mejora no encontrado o ya procesado');

    const destino = comp.paqueteDestino;
    const montoActual = Number(comp.empresaevento.montoPagado ?? 0);
    await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.empresaeventocomprobantes.updateMany({
        where: { id: Number(id), tipoPago: 'MEJORA', estadoPago: 'PENDIENTE' },
        data: {
          estadoPago: 'COMPLETADO',
          ...(montoRecibido != null ? {
            montoPago: montoRecibido,
            montoEsperado: Number(comp.montoPago ?? montoRecibido) !== montoRecibido ? (comp.montoPago ?? null) : null,
          } : {}),
        },
      });
      if (claimed.count !== 1) throw new BadRequestException('El pago ya fue procesado por otro usuario');
      await tx.empresaevento.update({
        where: { id: comp.empresaEvento_id },
        data: {
          paquete_id: destino.id,
          numeroParticipantes: Math.max(comp.empresaevento.numeroParticipantes, destino.credencialesIncluidas),
          montoPagado: montoActual + Number(montoRecibido ?? comp.montoPago ?? 0),
          creadoModificadoFecha: new Date(),
        },
      });
    }, { isolationLevel: 'Serializable' });
    await this.notificar(comp.empresaEvento_id, 'mejora-paquete:aprobada', 'Mejora de paquete aprobada',
      `Tu mejora al paquete ${destino.nombre} fue aprobada.`);
    return { ok: true, paquete: destino.nombre };
  }

  @Put('admin/pagos-mejora/:id/rechazar')
  async rechazarMejoraPaquete(@Param('id') id: string, @Body() body: { motivo?: string }) {
    const comp = await this.prisma.empresaeventocomprobantes.findFirst({
      where: { id: Number(id), tipoPago: 'MEJORA' },
    });
    if (!comp) throw new BadRequestException('Comprobante no encontrado');
    exigir(errorTexto(body.motivo, 'El motivo de rechazo', { min: 5, max: 500, minLetras: 3, obligatorio: false }));
    await this.prisma.empresaeventocomprobantes.update({
      where: { id: Number(id) },
      data: { estadoPago: 'RECHAZADO', observacion: body.motivo?.trim() || null },
    });
    await this.notificar(comp.empresaEvento_id, 'mejora-paquete:rechazada', 'Mejora de paquete rechazada',
      `Tu solicitud de mejora de paquete fue rechazada.${body.motivo ? ' Motivo: ' + body.motivo : ''}`);
    return { ok: true };
  }

  @Put('admin/pagos-mejora/:id/observar')
  async observarMejoraPaquete(@Param('id') id: string, @Body() body: { observacion: string }) {
    exigir(errorTexto(body.observacion, 'La observación', { min: 5, max: 500, minLetras: 3 }));
    await this.prisma.empresaeventocomprobantes.update({
      where: { id: Number(id) },
      data: { estadoPago: 'OBSERVADO', observacion: body.observacion },
    });
    return { ok: true };
  }

  @Get('empresa/perfil')
  async getEmpresaPerfil(@Query('usuarioId') usuarioId: string) {
    if (!usuarioId) throw new BadRequestException('usuarioId requerido');
    const eu = await this.getEmpresaCtx(Number(usuarioId));
    const evento = eu.empresaevento?.evento;
    return {
      empresaUsuarioId: eu.id,
      empresaeventoId: eu.empresaevento_id,
      usuario: eu.usuario,
      empresa: eu.empresa,
      cargo: eu.cargo,
      esResponsable: eu.esResponsable === 1,
      urlCredencialQR: (eu as any).urlCredencialQR ?? null,
      evento: evento ? { nombre: evento.nombre, edicion: evento.edicion, urlLogoEvento: evento.urlLogoEvento, urlLogoForo: evento.urlLogoForo } : null,
    };
  }

  // Encargado edita la ficha comercial de la empresa: oferta, demanda e
  // intereses de búsqueda (usados por Directorio y Oportunidades).
  @Put('empresa/perfil-comercial')
  async updateEmpresaPerfilComercial(@Body() body: { euId: number; oferta?: string; demanda?: string; interesesBusqueda?: string }) {
    const { euId } = body;
    if (!euId) throw new BadRequestException('euId requerido');
    const eu = await this.prisma.empresa_usuario.findUnique({
      where: { id: Number(euId) },
      select: { empresa_id: true, esResponsable: true },
    });
    if (!eu) throw new BadRequestException('Registro no encontrado');
    if (eu.esResponsable !== 1) throw new BadRequestException('Solo el encargado puede editar la ficha comercial de la empresa');
    exigir(
      errorTexto(body.oferta, 'La oferta', { min: 10, max: 500, minLetras: 5, obligatorio: false }),
      errorTexto(body.demanda, 'La demanda', { min: 10, max: 500, minLetras: 5, obligatorio: false }),
      errorTexto(body.interesesBusqueda, 'Los intereses de búsqueda', { min: 3, max: 600, minLetras: 3, obligatorio: false }),
    );
    return this.prisma.empresa.update({
      where: { id: eu.empresa_id },
      data: {
        oferta: body.oferta?.trim() || null,
        demanda: body.demanda?.trim() || null,
        interesesBusqueda: body.interesesBusqueda?.trim() || null,
        creado_modificado_fecha: new Date(),
      },
      select: { id: true, codigo: true, oferta: true, demanda: true, interesesBusqueda: true },
    });
  }

  @Put('empresa/perfil')
  async updateEmpresaPerfil(@Body() body: any) {
    const { euId, nombres, apellidoPaterno, apellidoMaterno, telefono, cargo, urlFotoPerfil } = body;
    if (!euId) throw new BadRequestException('euId requerido');
    const errPerfil = (nombres ? errorNombrePersona(nombres, 'El nombre') : null)
      || (apellidoPaterno ? errorNombrePersona(apellidoPaterno, 'El apellido paterno') : null)
      || errorNombrePersona(apellidoMaterno, 'El apellido materno', false)
      || (telefono ? errorTelefono(telefono) : null);
    if (errPerfil) throw new BadRequestException(errPerfil);
    // Si llega cargo, debe cumplir la regla (vacío = no se cambia).
    if (cargo !== undefined && limpiarCargo(cargo)) {
      const errCargo = errorCargo(cargo);
      if (errCargo) throw new BadRequestException(errCargo);
    }
    const eu = await this.prisma.empresa_usuario.findUnique({
      where: { id: Number(euId) },
      include: { usuario: true },
    });
    if (!eu) throw new BadRequestException('Registro no encontrado');
    return this.prisma.$transaction(async (tx) => {
      const vinculo = await tx.empresa_usuario.update({
        where: { id: Number(euId) },
        data: {
          nombresEvento: nombres || undefined,
          apellidoPaternoEvento: apellidoPaterno || undefined,
          apellidoMaternoEvento: apellidoMaterno || null,
          telefonoEvento: telefono || undefined,
          // El cargo es dato del participante en este evento: se edita junto al
          // resto de datos personales. Correo y contraseña no se tocan aquí.
          cargo: limpiarCargo(cargo) || undefined,
        },
      });
      const usuario = urlFotoPerfil !== undefined
        ? await tx.usuario.update({
            where: { id: eu.usuario_id },
            data: { urlFotoPerfil, creadoModificadoFecha: new Date() },
          })
        : eu.usuario;
      return this.datosUsuarioDeInscripcion({ ...vinculo, usuario });
    });
  }

  @Put('empresa/ficha/logo')
  async actualizarLogoEmpresa(@Body() body: { euId: number; urlFotoPerfil: string }) {
    if (!body.euId || !body.urlFotoPerfil) throw new BadRequestException('euId y urlFotoPerfil son requeridos');
    const eu = await this.prisma.empresa_usuario.findUnique({
      where: { id: Number(body.euId) }, select: { empresa_id: true, esResponsable: true, estaActivo: true },
    });
    if (!eu || eu.estaActivo === 0 || eu.esResponsable !== 1)
      throw new BadRequestException('Solo el encargado puede cambiar la imagen de la empresa');
    return this.prisma.empresa.update({
      where: { id: eu.empresa_id },
      data: { urlFotoPerfil: String(body.urlFotoPerfil).slice(0, 500), creado_modificado_fecha: new Date() },
      select: { id: true, urlFotoPerfil: true },
    });
  }

  // Encargado edita los datos generales de la empresa (nombre, sitio web,
  // descripción) directamente desde su card en el perfil. El rubro y el
  // correo corporativo quedan fuera a propósito: el rubro decide accesos
  // (auspiciador/foro) y el correo es de contacto verificado por el equipo
  // del evento, así que ambos solo los cambia el equipo organizador.
  @Put('empresa/ficha')
  async actualizarFichaEmpresa(@Body() body: { euId: number; nombre?: string; sitioWeb?: string; descripcion?: string }) {
    const { euId } = body;
    if (!euId) throw new BadRequestException('euId requerido');
    const eu = await this.prisma.empresa_usuario.findUnique({
      where: { id: Number(euId) }, select: { empresa_id: true, esResponsable: true, estaActivo: true },
    });
    if (!eu || eu.estaActivo === 0 || eu.esResponsable !== 1)
      throw new BadRequestException('Solo el encargado puede editar los datos de la empresa');
    let nombre: string | undefined;
    if (body.nombre !== undefined) {
      nombre = body.nombre.trim();
      if (!nombre) throw new BadRequestException('El nombre de la empresa es obligatorio.');
      if (nombre.length < 3 || nombre.length > 55) throw new BadRequestException('El nombre debe tener entre 3 y 55 caracteres.');
      exigir(errorNombreEmpresa(nombre));
      nombre = nombre.replace(/\s+/g, ' ');
    }
    let sitioWeb: string | null | undefined;
    if (body.sitioWeb !== undefined) {
      const s = normalizarSitioWeb(body.sitioWeb);
      if (s === false) throw new BadRequestException('El sitio web no es válido (ej: https://miempresa.com).');
      sitioWeb = s || null;
    }
    if (body.descripcion !== undefined)
      exigir(errorTexto(body.descripcion, 'La descripción', { min: 10, max: 1000, minLetras: 5, obligatorio: false }));
    return this.prisma.empresa.update({
      where: { id: eu.empresa_id },
      data: {
        ...(nombre !== undefined && { nombre }),
        ...(sitioWeb !== undefined && { sitioWeb }),
        ...(body.descripcion !== undefined && { descripcion: body.descripcion.trim() || null }),
        creado_modificado_fecha: new Date(),
      },
      select: { id: true, nombre: true, sitioWeb: true, descripcion: true },
    });
  }

  @Post('auth/confirmar-reset')
  async confirmarReset(@Body() body: { correo: string; codigo: string; nuevaContrasenia: string }) {
    try {
      if (!body.correo || !body.codigo || !body.nuevaContrasenia)
        throw new BadRequestException('Todos los campos son requeridos');

      // Obtener el usuario con token más reciente para ese correo
      validarPasswordSegura(body.nuevaContrasenia);
      const candidatos = await this.prisma.usuario.findMany({
        where: { correo: body.correo, estaActivo: 1, resetToken: { not: null } },
        select: { id: true, resetToken: true, resetTokenExpiry: true },
        orderBy: { id: 'desc' },
      });
      if (!candidatos.length) throw new BadRequestException('Código inválido o expirado');

      // Buscar el primer candidato cuyo token no haya expirado y cuyo código sea correcto
      let usuarioValido: (typeof candidatos)[0] | null = null;
      for (const c of candidatos) {
        const expired = !c.resetTokenExpiry || new Date(c.resetTokenExpiry) < new Date();
        if (expired) continue;
        const valid = await bcrypt.compare(body.codigo, c.resetToken!);
        if (valid) { usuarioValido = c; break; }
      }

      if (!usuarioValido) {
        // Verificar si algún candidato tiene el token correcto pero expirado
        for (const c of candidatos) {
          if (c.resetToken && await bcrypt.compare(body.codigo, c.resetToken)) {
            throw new BadRequestException('El código ha expirado. Solicita uno nuevo');
          }
        }
        throw new BadRequestException('Código incorrecto');
      }

      const hashed = await bcrypt.hash(body.nuevaContrasenia, 10);
      await this.prisma.usuario.update({
        where: { id: usuarioValido.id },
        data: { contrasenia: hashed, resetToken: null, resetTokenExpiry: null, creadoModificadoFecha: new Date() },
      });

      return { ok: true, message: 'Contraseña actualizada correctamente' };
    } catch (error) {
      throw new BadRequestException(error instanceof Error ? error.message : 'Error al restablecer contraseña');
    }
  }
}
