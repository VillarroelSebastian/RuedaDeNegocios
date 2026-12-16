// Reglas de los paquetes de inscripción. Mismas reglas en web
// (lib/validarPaquete.ts) y móvil (utils/validarPaquete.ts).
const TEXTO = /^[a-zA-ZÀ-ÿñÑ0-9\s.,;:¡!¿?&%$+°"'()\/-]+$/;
const letras = (v: string) => (v.match(/[a-zA-ZÀ-ÿñÑ]/g) || []).length;
const montoValido = (v: unknown) => /^\d+(\.\d{1,2})?$/.test(String(v ?? '').trim().replace(',', '.'));

export type DatosPaquete = {
  nombre: unknown; objetivo?: unknown; descripcion?: unknown; contenido?: unknown; costo: unknown;
  credencialesIncluidas: unknown; maxParticipantes?: unknown; orden?: unknown; urlQR?: unknown; tipoPaquete?: unknown;
};

export function errorPaquete(d: DatosPaquete): string | null {
  const nombre = String(d.nombre ?? '').replace(/\s+/g, ' ').trim();
  if (!nombre) return 'Escribe el nombre del paquete.';
  if (nombre.length < 3 || nombre.length > 105) return 'El nombre del paquete debe tener entre 3 y 105 caracteres.';
  if (!TEXTO.test(nombre) || letras(nombre) < 2) return 'El nombre del paquete debe tener letras y sin símbolos especiales ni emojis.';
  for (const [campo, etiqueta, max] of [['objetivo', 'El objetivo', 205], ['descripcion', 'La descripción', 505]] as const) {
    const v = String((d as any)[campo] ?? '').replace(/\s+/g, ' ').trim();
    if (!v) continue;
    if (v.length < 5 || letras(v) < 3) return `${etiqueta} es muy corto (mínimo 5 caracteres).`;
    if (v.length > max) return `${etiqueta} no puede superar ${max} caracteres.`;
    if (!TEXTO.test(v)) return `${etiqueta} tiene caracteres no permitidos (emojis o símbolos especiales).`;
  }
  const lineas = String(d.contenido ?? '').split('\n').map((l) => l.trim()).filter(Boolean);
  if (lineas.join('\n').length > 2000) return 'Los beneficios no pueden superar 2000 caracteres en total.';
  if (lineas.length > 30) return 'Escribe como máximo 30 beneficios (uno por línea).';
  const mala = lineas.find((l) => l.length > 200 || !TEXTO.test(l) || letras(l) < 2);
  if (mala) return `Revisa el beneficio "${mala.slice(0, 40)}": hasta 200 caracteres, con letras y sin emojis.`;

  if (!montoValido(d.costo)) return 'El costo debe ser un número con hasta 2 decimales.';
  const costo = Number(String(d.costo).replace(',', '.'));
  if (costo <= 0) return 'El costo del paquete debe ser mayor a 0.';
  if (costo > 99999999.99) return 'El costo es demasiado alto (máximo 99.999.999,99).';
  if (!String(d.urlQR ?? '').trim()) return 'Sube el QR de pago del paquete: sin él no se puede pagar la inscripción.';

  const esForo = String(d.tipoPaquete ?? 'EMPRESA').toUpperCase() === 'FORO';
  const cred = Number(d.credencialesIncluidas);
  if (!Number.isInteger(cred) || cred < 1 || cred > 50) return 'Las credenciales incluidas deben ser un número entero entre 1 y 50.';
  if (esForo && cred !== 1) return 'Un paquete de Foro incluye exactamente 1 credencial (es personal).';
  const max = Number(d.maxParticipantes ?? cred);
  if (!Number.isInteger(max) || max < cred || max > 100)
    return `El máximo de participantes debe ser un entero entre ${cred} (las credenciales incluidas) y 100.`;
  const orden = Number(d.orden ?? 0);
  if (!Number.isInteger(orden) || orden < 0 || orden > 999) return 'El orden debe ser un número entero entre 0 y 999.';
  return null;
}
