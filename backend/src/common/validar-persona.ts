// Reglas únicas para datos de personas y empresas. Mismas reglas que
// validaciones.ts en web y móvil. Cada función devuelve el mensaje de error o null.
const LETRA = /[a-zA-ZÀ-ÿñÑ]/g;
const limpiar = (v: unknown) => String(v ?? '').replace(/\s+/g, ' ').trim();

export function errorNombrePersona(valor: unknown, etiqueta = 'El nombre', obligatorio = true, max = 65): string | null {
  const v = limpiar(valor);
  if (!v) return obligatorio ? `${etiqueta} es obligatorio.` : null;
  if (v.length < 2) return `${etiqueta} debe tener al menos 2 caracteres.`;
  if (v.length > max) return `${etiqueta} no debe superar los ${max} caracteres.`;
  if (!/^[a-zA-ZÀ-ÿñÑ\s'-]+$/.test(v)) return `${etiqueta} solo puede contener letras, tildes, espacios, apóstrofo y guion.`;
  if (!/^[a-zA-ZÀ-ÿñÑ]/.test(v) || !/[a-zA-ZÀ-ÿñÑ]$/.test(v)) return `${etiqueta} debe empezar y terminar con una letra.`;
  if ((v.match(LETRA) || []).length < 2) return `${etiqueta} debe tener al menos 2 letras.`;
  if (/(.)\1\1/i.test(v)) return `${etiqueta} no puede repetir la misma letra 3 veces seguidas.`;
  if (/[\s'-]{2,}/.test(v)) return `${etiqueta} no puede tener signos o espacios seguidos.`;
  return null;
}

export function errorCorreo(valor: unknown, etiqueta = 'El correo'): string | null {
  const v = String(valor ?? '').trim().toLowerCase();
  if (!v) return `${etiqueta} es obligatorio.`;
  if (v.length > 105) return `${etiqueta} no puede superar 105 caracteres.`;
  if (!/^[a-z0-9._%+-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(v) || /\.\./.test(v) || /^\.|\.@/.test(v))
    return `${etiqueta} no es válido (ejemplo: nombre@dominio.com).`;
  return null;
}

export function errorTelefono(valor: unknown, etiqueta = 'El teléfono'): string | null {
  const v = String(valor ?? '').trim();
  if (!v) return `${etiqueta} es obligatorio.`;
  if (v.length > 45 || !/^\+?[\d\s()-]+$/.test(v)) return `${etiqueta} solo puede contener números.`;
  const digitos = v.replace(/\D/g, '').length;
  if (digitos < 7) return `${etiqueta} debe tener al menos 7 dígitos.`;
  if (digitos > 15) return `${etiqueta} no puede tener más de 15 dígitos.`;
  return null;
}

export function errorNombreEmpresa(valor: unknown, etiqueta = 'El nombre de la empresa', max = 55): string | null {
  const v = limpiar(valor);
  if (!v) return `${etiqueta} es obligatorio.`;
  if (v.length < 3) return `${etiqueta} debe tener al menos 3 caracteres.`;
  if (v.length > max) return `${etiqueta} no debe superar los ${max} caracteres.`;
  if (!/^[a-zA-ZÀ-ÿñÑ0-9\s.,&\-'()]+$/.test(v)) return `${etiqueta} solo puede contener letras, números y . , & - ' ( ).`;
  if ((v.match(LETRA) || []).length < 2) return `${etiqueta} debe incluir al menos 2 letras.`;
  return null;
}
