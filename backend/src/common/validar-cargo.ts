// Regla única para cargo / profesión (igual que validarCargo en web y móvil).
const REGEX_TEXTO = /^[a-zA-ZÀ-ÿñÑ0-9\s.,&\-'()/]+$/;

// Devuelve el mensaje de error o null si el valor es aceptable.
export function errorCargo(valor: unknown, etiqueta = 'El cargo', obligatorio = true, max = 55): string | null {
  const v = String(valor ?? '').replace(/\s+/g, ' ').trim();
  if (!v) return obligatorio ? `${etiqueta} es obligatorio.` : null;
  if (v.length < 2) return `${etiqueta} debe tener al menos 2 caracteres.`;
  if (v.length > max) return `${etiqueta} no puede superar ${max} caracteres.`;
  if (!REGEX_TEXTO.test(v)) return `${etiqueta} solo admite letras, números, espacios y . , - / ( ) &.`;
  if (!/^[a-zA-ZÀ-ÿñÑ]/.test(v)) return `${etiqueta} debe empezar con una letra.`;
  if ((v.match(/[a-zA-ZÀ-ÿñÑ]/g) || []).length < 2) return `${etiqueta} debe tener al menos 2 letras (ej: Gerente).`;
  if (/(.)\1{3,}/i.test(v)) return `${etiqueta} no puede repetir el mismo carácter 4 veces seguidas.`;
  if (/([.,&\-'()/])\1/.test(v)) return `${etiqueta} no puede tener signos repetidos seguidos.`;
  return null;
}

export const limpiarCargo = (valor: unknown) => String(valor ?? '').replace(/\s+/g, ' ').trim();
