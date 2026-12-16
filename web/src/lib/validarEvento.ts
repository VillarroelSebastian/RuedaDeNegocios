// Validación de los datos de un evento (crear / editar).
//
// ESTE ARCHIVO SE COPIA TAL CUAL en:
//   backend/src/eventos/validar-evento.ts   (barrera final, en el servidor)
//   web/src/lib/validarEvento.ts            (aviso inmediato en el formulario web)
//   mobile/src/utils/validarEvento.ts       (aviso inmediato en la app)
// Si cambias una regla, cámbiala en los tres para que acepten y rechacen lo mismo.
// No depende de librerías ni de `URL` (React Native no la implementa completa).

export type ErrorCampo = { campo: string; mensaje: string };

export type DatosEventoValidar = {
  nombre?: string | null;
  edicion?: string | null;
  descripcion?: string | null;
  sobreElEvento?: string | null;
  pilaresEvento?: string | null;
  inicioEvento?: Date | null;
  finEvento?: Date | null;
  inicioInscripciones?: Date | null;
  finInscripciones?: Date | null;
  paisEvento?: string | null;
  ciudadEvento?: string | null;
  correoContacto?: string | null;
  telefonoContacto?: string | null;
  enlaceFacebook?: string | null;
  enlaceInstagram?: string | null;
  enlaceLinkedIn?: string | null;
  enlaceTiktok?: string | null;
  urlVideoEvento?: string | null;
  urlLogoEvento?: string | null;
  urlLogoForo?: string | null;
  urlImagenMapaRecinto?: string | null;
  imagenesCronograma?: string[] | null;
  horarios?: { fecha: string; rangos: { desde: string; hasta: string }[] }[] | null;
  cantidadTotalMesasEvento?: number | string | null;
  capacidadPersonasPorMesa?: number | string | null;
  duracionReunion?: number | string | null;
  tiempoEntreReuniones?: number | string | null;
  costoParticipanteExtra?: number | string | null;
  montoBaseIncripcionBolivianos?: number | string | null;
  cantidadParticipantesIncluidos?: number | string | null;
  maxParticipantesPorEmpresa?: number | string | null;
  reglasQR?: { cupos: number | string | null; urlQR?: string | null }[] | null;
};

export const PAISES_CIUDADES_EVENTO: Record<string, string[]> = {
  Bolivia: ['Trinidad', 'Beni', 'La Paz', 'Santa Cruz de la Sierra', 'Cochabamba', 'Sucre', 'Oruro', 'Potosí', 'Tarija', 'Cobija', 'Riberalta', 'Guayaramerín'],
  Argentina: ['Buenos Aires', 'Córdoba', 'Rosario', 'Mendoza', 'Tucumán', 'La Plata', 'Mar del Plata', 'Salta', 'Santa Fe', 'San Juan'],
  Brasil: ['São Paulo', 'Río de Janeiro', 'Brasilia', 'Salvador', 'Fortaleza', 'Manaus', 'Curitiba', 'Recife', 'Porto Alegre', 'Belo Horizonte'],
  Chile: ['Santiago', 'Valparaíso', 'Concepción', 'Antofagasta', 'Viña del Mar', 'Temuco', 'Rancagua', 'Talca'],
  Colombia: ['Bogotá', 'Medellín', 'Cali', 'Barranquilla', 'Cartagena', 'Cúcuta', 'Bucaramanga', 'Pereira'],
  Ecuador: ['Quito', 'Guayaquil', 'Cuenca', 'Manta', 'Ambato', 'Portoviejo', 'Machala'],
  Paraguay: ['Asunción', 'Ciudad del Este', 'Encarnación', 'Luque', 'San Lorenzo'],
  Perú: ['Lima', 'Arequipa', 'Trujillo', 'Cusco', 'Piura', 'Chiclayo', 'Iquitos'],
  Uruguay: ['Montevideo', 'Salto', 'Paysandú', 'Las Piedras', 'Rivera'],
  Venezuela: ['Caracas', 'Maracaibo', 'Valencia', 'Barquisimeto', 'Maracay'],
};

// Límites (también los usan los formularios para maxLength / min / max).
export const LIMITES_EVENTO = {
  nombre: { min: 5, max: 205 },
  edicion: { min: 1, max: 45 },
  descripcion: { min: 20, max: 505 },
  sobreElEvento: { min: 30, max: 2000 },
  pilares: { maxTotal: 1000, maxLineas: 12, minLinea: 3, maxLinea: 100 },
  correo: 105,
  url: 505,
  duracionMaximaDias: 30,
  mesas: { min: 1, max: 500 },
  capacidad: { min: 2, max: 20 },
  duracion: { min: 5, max: 240 },
  pausa: { min: 0, max: 120 },
  costoExtra: { min: 0, max: 10000 },
  montoBase: { min: 0, max: 1000000 },
  incluidos: { min: 1, max: 50 },
  maxPorEmpresa: { min: 1, max: 50 },
  cuposQR: { min: 1, max: 50 },
  imagenesCronograma: 12,
};

const HORA = /^(?:[01]\d|2[0-3]):[0-5]\d$|^24:00$/;
const URL_HTTP = /^https?:\/\/((?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,})(?::\d{1,5})?(?:[/?#][^\s]*)?$/i;
const URL_HTTP_IP = /^https?:\/\/(localhost|\d{1,3}(?:\.\d{1,3}){3})(?::\d{1,5})?(?:[/?#][^\s]*)?$/i;
const CORREO = /^[a-z0-9._%+-]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*\.[a-z]{2,}$/i;
// Letras latinas con tildes/ñ/ç (sin \p{L}: Hermes en móvil no lo garantiza).
const L_ = 'A-Za-z\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u024F';
const TEXTO_NOMBRE = new RegExp(`^[${L_}0-9\\s.,:;\\-–—&()'"/ºª°+!¡¿?#@]+$`);
const TEXTO_EDICION = new RegExp(`^[${L_}0-9\\s.\\-–ºª°/#]+$`);
const LETRA_G = new RegExp(`[${L_}]`, 'g');
const ALFANUM = new RegExp(`[${L_}0-9]`);
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

const texto = (v: unknown) => (typeof v === 'string' ? v.trim() : v == null ? '' : String(v).trim());
const minutos = (h: string) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3, 5));
const esImagen = (u: unknown) => { const t = texto(u); return URL_HTTP.test(t) || URL_HTTP_IP.test(t) || /^\/uploads\/[^\s]+$/.test(t); };
const fechaValida = (d: unknown): d is Date => d instanceof Date && !Number.isNaN(d.getTime());
const dominio = (url: string) => (url.match(URL_HTTP)?.[1] ?? '').toLowerCase().replace(/^www\./, '').replace(/^m\./, '');
const esDeDominio = (url: string, dominios: string[]) => {
  const host = dominio(url);
  return dominios.some((d) => host === d || host.endsWith(`.${d}`));
};

export function validarEvento(d: DatosEventoValidar, opciones: { esNuevo: boolean; ahora?: Date }): ErrorCampo[] {
  const errores: ErrorCampo[] = [];
  const error = (campo: string, mensaje: string) => { if (!errores.some((e) => e.campo === campo)) errores.push({ campo, mensaje }); };
  const L = LIMITES_EVENTO;
  const ahora = opciones.ahora ?? new Date();

  // Número entero dentro de un rango. Rechaza vacío, decimales, negativos y texto.
  const entero = (valor: unknown, campo: string, etiqueta: string, min: number, max: number): number | null => {
    const t = texto(valor);
    if (t === '') { error(campo, `${etiqueta} es obligatorio.`); return null; }
    if (!/^\d+$/.test(t)) { error(campo, `${etiqueta} debe ser un número entero sin decimales ni signos.`); return null; }
    const n = Number(t);
    if (n < min || n > max) { error(campo, `${etiqueta} debe estar entre ${min} y ${max}.`); return null; }
    return n;
  };
  const textoLibre = (valor: unknown, campo: string, etiqueta: string, min: number, max: number, obligatorio: boolean) => {
    const t = texto(valor);
    if (!t) { if (obligatorio) error(campo, `${etiqueta} es obligatorio.`); return; }
    if (CONTROL.test(t)) error(campo, `${etiqueta} contiene caracteres no permitidos.`);
    else if (t.length < min) error(campo, `${etiqueta} debe tener al menos ${min} caracteres.`);
    else if (t.length > max) error(campo, `${etiqueta} no puede superar ${max} caracteres.`);
  };
  const enlace = (valor: unknown, campo: string, etiqueta: string, dominios?: string[], nombreSitios?: string) => {
    const t = texto(valor);
    if (!t) return;
    if (/\s/.test(t) || !URL_HTTP.test(t)) error(campo, `${etiqueta} debe ser un enlace completo que empiece con https:// (sin espacios).`);
    else if (t.length > L.url) error(campo, `${etiqueta} no puede superar ${L.url} caracteres.`);
    else if (dominios && !esDeDominio(t, dominios)) error(campo, `${etiqueta} debe ser un enlace de ${nombreSitios ?? dominios[0]}.`);
  };
  const imagen = (valor: unknown, campo: string, etiqueta: string) => {
    const t = texto(valor);
    if (t && !esImagen(t)) error(campo, `${etiqueta}: la imagen no es válida, vuelve a subirla.`);
  };

  // ── Información general ────────────────────────────────────────────────
  const nombre = texto(d.nombre);
  if (!nombre) error('nombre', 'El nombre del evento es obligatorio.');
  else if (nombre.length < L.nombre.min || nombre.length > L.nombre.max) error('nombre', `El nombre debe tener entre ${L.nombre.min} y ${L.nombre.max} caracteres.`);
  else if (!TEXTO_NOMBRE.test(nombre)) error('nombre', 'El nombre contiene caracteres no permitidos (emojis o símbolos especiales).');
  else if ((nombre.match(LETRA_G) ?? []).length < 3) error('nombre', 'El nombre debe contener al menos 3 letras; no puede ser solo números o símbolos.');
  else if (/(.)\1{4,}/.test(nombre)) error('nombre', 'El nombre no puede repetir el mismo carácter tantas veces seguidas.');

  const edicion = texto(d.edicion);
  if (!edicion) error('edicion', 'La edición es obligatoria (por ejemplo: 2026 o 1.ª edición).');
  else if (edicion.length > L.edicion.max) error('edicion', `La edición no puede superar ${L.edicion.max} caracteres.`);
  else if (!TEXTO_EDICION.test(edicion)) error('edicion', 'La edición solo admite letras, números, espacios y los signos . - / º ª.');
  else if (!ALFANUM.test(edicion)) error('edicion', 'La edición debe contener letras o números.');

  textoLibre(d.descripcion, 'descripcion', 'La descripción', L.descripcion.min, L.descripcion.max, false);
  textoLibre(d.sobreElEvento, 'sobreElEvento', 'El texto «Sobre el evento»', L.sobreElEvento.min, L.sobreElEvento.max, false);

  const pilares = texto(d.pilaresEvento);
  if (pilares) {
    const lineas = pilares.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (pilares.length > L.pilares.maxTotal) error('pilaresEvento', `Los ejes no pueden superar ${L.pilares.maxTotal} caracteres en total.`);
    else if (lineas.length > L.pilares.maxLineas) error('pilaresEvento', `Puedes registrar como máximo ${L.pilares.maxLineas} ejes (uno por línea).`);
    else if (lineas.some((l) => l.length < L.pilares.minLinea || l.length > L.pilares.maxLinea)) error('pilaresEvento', `Cada eje debe tener entre ${L.pilares.minLinea} y ${L.pilares.maxLinea} caracteres.`);
    else if (new Set(lineas.map((l) => l.toLowerCase())).size !== lineas.length) error('pilaresEvento', 'Hay ejes repetidos.');
  }

  // ── Fechas ─────────────────────────────────────────────────────────────
  const ini = d.inicioEvento, fin = d.finEvento, iniIns = d.inicioInscripciones, finIns = d.finInscripciones;
  if (!fechaValida(ini)) error('fechaInicioEvento', 'La fecha y hora de inicio del evento es obligatoria.');
  if (!fechaValida(fin)) error('fechaFinEvento', 'La fecha y hora de fin del evento es obligatoria.');
  if (fechaValida(ini) && fechaValida(fin)) {
    if (fin.getTime() <= ini.getTime()) error('fechaFinEvento', 'El fin del evento debe ser posterior a su inicio.');
    else if (fin.getTime() - ini.getTime() < 60 * 60 * 1000) error('fechaFinEvento', 'El evento debe durar al menos 1 hora.');
    else if (fin.getTime() - ini.getTime() > L.duracionMaximaDias * 86400000) error('fechaFinEvento', `El evento no puede durar más de ${L.duracionMaximaDias} días.`);
  }
  if (opciones.esNuevo && fechaValida(ini) && ini.getTime() < ahora.getTime()) error('fechaInicioEvento', 'Un evento nuevo no puede empezar en el pasado.');
  if (fechaValida(ini) && ini.getUTCFullYear() > ahora.getUTCFullYear() + 5) error('fechaInicioEvento', 'La fecha de inicio está demasiado lejos (más de 5 años).');

  if (!fechaValida(iniIns)) error('fechaInicioSolicitudes', 'La apertura de inscripciones es obligatoria.');
  if (!fechaValida(finIns)) error('fechaFinSolicitudes', 'El cierre de inscripciones es obligatorio.');
  if (fechaValida(iniIns) && fechaValida(finIns) && finIns.getTime() <= iniIns.getTime())
    error('fechaFinSolicitudes', 'El cierre de inscripciones debe ser posterior a su apertura.');
  if (fechaValida(iniIns) && fechaValida(ini) && iniIns.getTime() >= ini.getTime())
    error('fechaInicioSolicitudes', 'Las inscripciones deben abrir antes del inicio del evento.');
  if (fechaValida(finIns) && fechaValida(fin) && finIns.getTime() > fin.getTime())
    error('fechaFinSolicitudes', 'Las inscripciones deben cerrar como máximo al finalizar el evento.');

  // ── Ubicación ──────────────────────────────────────────────────────────
  const pais = texto(d.paisEvento), ciudad = texto(d.ciudadEvento);
  if (pais && !PAISES_CIUDADES_EVENTO[pais]) error('paisEvento', 'Selecciona un país de la lista.');
  else if (pais && !ciudad) error('ciudadEvento', 'Selecciona la ciudad del evento.');
  else if (!pais && ciudad) error('paisEvento', 'Selecciona primero el país del evento.');
  else if (pais && ciudad && !PAISES_CIUDADES_EVENTO[pais].includes(ciudad)) error('ciudadEvento', `La ciudad no corresponde a ${pais}; elígela de la lista.`);

  // ── Contacto y enlaces ─────────────────────────────────────────────────
  const correo = texto(d.correoContacto);
  if (correo && (correo.length > L.correo || !CORREO.test(correo) || correo.includes('..')))
    error('correoContacto', 'El correo de contacto no tiene un formato válido (ejemplo: info@empresa.com).');
  const telefono = texto(d.telefonoContacto);
  if (telefono) {
    const digitos = telefono.replace(/\D/g, '');
    if (!/^\+?[\d\s()-]+$/.test(telefono)) error('telefonoContacto', 'El teléfono solo admite números, espacios, guiones y el signo + inicial.');
    else if (digitos.length < 7 || digitos.length > 15) error('telefonoContacto', 'El teléfono debe tener entre 7 y 15 dígitos.');
    else if (/^(\d)\1+$/.test(digitos)) error('telefonoContacto', 'El teléfono no es válido.');
  }
  enlace(d.enlaceFacebook, 'enlaceFacebook', 'El enlace de Facebook', ['facebook.com', 'fb.com', 'fb.me']);
  enlace(d.enlaceInstagram, 'enlaceInstagram', 'El enlace de Instagram', ['instagram.com']);
  enlace(d.enlaceLinkedIn, 'enlaceLinkedIn', 'El enlace de LinkedIn', ['linkedin.com', 'lnkd.in']);
  enlace(d.enlaceTiktok, 'enlaceTiktok', 'El enlace de TikTok', ['tiktok.com']);
  enlace(d.urlVideoEvento, 'urlVideoEvento', 'El enlace del video', ['youtube.com', 'youtu.be', 'vimeo.com', 'facebook.com', 'fb.watch', 'drive.google.com'], 'YouTube, Vimeo, Facebook o Google Drive');

  imagen(d.urlLogoEvento, 'urlLogoEvento', 'Logo del evento');
  imagen(d.urlLogoForo, 'urlLogoForo', 'Logo del foro');
  imagen(d.urlImagenMapaRecinto, 'urlImagenMapaRecinto', 'Mapa del recinto');
  const cronograma = d.imagenesCronograma ?? [];
  if (cronograma.length > L.imagenesCronograma) error('imagenesCronograma', `Puedes subir como máximo ${L.imagenesCronograma} imágenes de cronograma.`);
  else if (cronograma.some((u) => !esImagen(u))) error('imagenesCronograma', 'Una de las imágenes del cronograma no es válida; quítala y vuelve a subirla.');

  // ── Logística de reuniones ─────────────────────────────────────────────
  const mesas = entero(d.cantidadTotalMesasEvento, 'cantidadTotalMesasEvento', 'La cantidad de mesas', L.mesas.min, L.mesas.max);
  entero(d.capacidadPersonasPorMesa, 'capacidadPersonasPorMesa', 'La capacidad por mesa', L.capacidad.min, L.capacidad.max);
  const duracion = entero(d.duracionReunion, 'duracionReunion', 'La duración de la reunión (min)', L.duracion.min, L.duracion.max);
  entero(d.tiempoEntreReuniones, 'tiempoEntreReuniones', 'La pausa entre citas (min)', L.pausa.min, L.pausa.max);
  void mesas;

  if (d.horarios) {
    if (d.horarios.length === 0) error('horariosReunion', 'Configura los horarios de reuniones de cada día del evento.');
    for (const dia of d.horarios) {
      const rangos = [...(dia.rangos ?? [])].map((r) => ({ desde: texto(r.desde), hasta: texto(r.hasta) }));
      const etiqueta = `El día ${dia.fecha.split('-').reverse().join('/')}`;
      if (rangos.length === 0) { error('horariosReunion', `${etiqueta} necesita al menos un horario de reuniones.`); break; }
      if (rangos.some((r) => !HORA.test(r.desde) || !HORA.test(r.hasta))) { error('horariosReunion', `${etiqueta} tiene una hora incompleta o mal escrita; usa formato de 24 horas HH:mm (ej. 14:30).`); break; }
      if (rangos.some((r) => r.desde >= r.hasta)) { error('horariosReunion', `${etiqueta} tiene un horario cuyo inicio no es anterior a su fin.`); break; }
      rangos.sort((a, b) => a.desde.localeCompare(b.desde));
      if (rangos.some((r, i) => i > 0 && rangos[i - 1].hasta > r.desde)) { error('horariosReunion', `${etiqueta} tiene horarios que se superponen.`); break; }
      if (duracion && rangos.some((r) => minutos(r.hasta) - minutos(r.desde) < duracion)) { error('horariosReunion', `${etiqueta} tiene un horario más corto que la duración de una reunión (${duracion} min).`); break; }
    }
  }

  // ── Inscripción y cupos adicionales ────────────────────────────────────
  const costo = entero(d.costoParticipanteExtra, 'costoParticipanteExtra', 'El precio por participante adicional', L.costoExtra.min, L.costoExtra.max);
  if (d.montoBaseIncripcionBolivianos != null && texto(d.montoBaseIncripcionBolivianos) !== '') {
    const t = texto(d.montoBaseIncripcionBolivianos);
    if (!/^\d+(\.\d{1,2})?$/.test(t) || Number(t) > L.montoBase.max) error('montoBaseIncripcionBolivianos', `El monto base debe ser un importe válido entre 0 y ${L.montoBase.max} (máximo 2 decimales).`);
  }
  if (d.cantidadParticipantesIncluidos != null) entero(d.cantidadParticipantesIncluidos, 'cantidadParticipantesIncluidos', 'Los participantes incluidos', L.incluidos.min, L.incluidos.max);
  if (d.maxParticipantesPorEmpresa != null) entero(d.maxParticipantesPorEmpresa, 'maxParticipantesPorEmpresa', 'El máximo de participantes por empresa', L.maxPorEmpresa.min, L.maxPorEmpresa.max);

  if (costo != null && costo > 0) {
    const reglas = d.reglasQR ?? [];
    if (reglas.length === 0) error('reglasQR', 'Con precio por participante adicional, agrega al menos un QR de pago adicional.');
    const vistos = new Set<number>();
    reglas.forEach((r, i) => {
      const fila = `QR de pago adicional (fila ${i + 1})`;
      const t = texto(r.cupos);
      if (!/^\d+$/.test(t) || Number(t) < L.cuposQR.min || Number(t) > L.cuposQR.max) { error('reglasQR', `${fila}: los cupos deben ser un entero entre ${L.cuposQR.min} y ${L.cuposQR.max}.`); return; }
      if (vistos.has(Number(t))) { error('reglasQR', `${fila}: ya existe un QR para ${t} cupo(s); no se pueden repetir.`); return; }
      vistos.add(Number(t));
      if (!texto(r.urlQR)) { error('reglasQR', `${fila}: falta subir la imagen del QR.`); return; }
      if (!esImagen(r.urlQR)) error('reglasQR', `${fila}: la imagen del QR no es válida, vuelve a subirla.`);
    });
  }

  return errores;
}
