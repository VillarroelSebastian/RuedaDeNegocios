// Controles genéricos para textos libres y números de formularios.
// Devuelven el mensaje de error o null si el valor es válido.

export interface OpcionesTexto {
  min?: number;
  max: number;
  obligatorio?: boolean;
  /** Mínimo de letras que debe contener (evita textos de solo símbolos o números). */
  minLetras?: number;
}

const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

export function errorTexto(valor: unknown, etiqueta: string, op: OpcionesTexto): string | null {
  const { min = 1, max, obligatorio = true, minLetras = 2 } = op;
  const v = String(valor ?? '').trim();
  if (!v) return obligatorio ? `${etiqueta} es obligatorio.` : null;
  if (CONTROL.test(v)) return `${etiqueta} contiene caracteres no permitidos.`;
  if (v.length < min) return `${etiqueta} debe tener al menos ${min} caracteres.`;
  if (v.length > max) return `${etiqueta} no puede superar ${max} caracteres.`;
  const letras = (v.match(/[a-zA-ZÀ-ÿñÑ]/g) ?? []).length;
  if (letras < Math.min(minLetras, min)) return `${etiqueta} debe contener texto válido.`;
  if (/(.)\1{5,}/.test(v)) return `${etiqueta} tiene demasiados caracteres repetidos seguidos.`;
  return null;
}

export function errorEntero(valor: unknown, etiqueta: string, min: number, max: number): string | null {
  const s = String(valor ?? '').trim();
  if (!/^-?\d+$/.test(s)) return `${etiqueta} debe ser un número entero.`;
  const n = Number(s);
  if (n < min || n > max) return `${etiqueta} debe estar entre ${min} y ${max}.`;
  return null;
}

export function errorUrl(valor: unknown, etiqueta: string, obligatorio = false, max = 500): string | null {
  const v = String(valor ?? '').trim();
  if (!v) return obligatorio ? `${etiqueta} es obligatorio.` : null;
  if (v.length > max) return `${etiqueta} no puede superar ${max} caracteres.`;
  try {
    const u = new URL(v);
    if (!['http:', 'https:'].includes(u.protocol) || !u.hostname.includes('.')) throw new Error();
  } catch {
    return `${etiqueta} no es un enlace válido (debe empezar con https://).`;
  }
  return null;
}

/** Convierte "HH:MM" a minutos; null si no es una hora válida. */
export function minutosHora(valor: unknown): number | null {
  const m = String(valor ?? '').trim().match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (!m) return null;
  const h = Number(m[1]), mi = Number(m[2]);
  if (h > 23 || mi > 59) return null;
  return h * 60 + mi;
}
