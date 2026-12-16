// Validaciones compartidas para formularios que llena el usuario (registro,
// login, edición de perfil). Mismas reglas replicadas en móvil
// (mobile/src/utils/validaciones.ts) para mantener paridad web/móvil.

// Límites de caracteres para campos de texto largo.
export const LIMITES = {
  descripcion: 1000,
  oferta: 500,
  demanda: 500,
  nombreEmpresa: 55,
} as const;

// Formato de correo electrónico (sin espacios, con dominio y TLD).
export const REGEX_CORREO = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Dominios de nivel superior aceptados. Evita errores de tipeo comunes
// como "usuario@dominio.come" o "usuario@dominio.con", que el regex de
// formato por sí solo no puede detectar.
const TLDS_VALIDOS = new Set([
  'com', 'org', 'net', 'edu', 'gov', 'mil', 'int', 'info', 'biz', 'name', 'pro',
  'xyz', 'online', 'site', 'tech', 'app', 'dev', 'io', 'co', 'mobi', 'museum',
  'coop', 'aero', 'travel', 'jobs',
  'bo', 'ar', 'cl', 'pe', 'br', 'mx', 've', 'uy', 'py', 'ec', 'us', 'es', 'uk',
  'ca', 'de', 'fr', 'it',
]);

export function correoValido(v: string): boolean {
  const correo = (v || '').trim();
  if (!REGEX_CORREO.test(correo)) return false;
  const dominio = correo.split('@')[1] ?? '';
  const tld = dominio.split('.').pop()?.toLowerCase() ?? '';
  return TLDS_VALIDOS.has(tld);
}

// Caracteres permitidos en el nombre de la empresa: letras (con acentos y ñ),
// dígitos, espacios y puntuación básica de razón social (. , & - ' ( )).
const REGEX_NOMBRE_PERMITIDO = /^[a-zA-ZÀ-ÿ0-9\s.,&\-'()]+$/;

// Valida el nombre de la empresa. Devuelve un mensaje de error o null si es válido.
export function validarNombreEmpresa(valor: string): string | null {
  const v = (valor || '').trim();
  if (!v) return 'El nombre de la empresa es obligatorio.';
  if (v.length < 3) return 'El nombre de la empresa debe tener al menos 3 caracteres.';
  if (v.length > LIMITES.nombreEmpresa) return `El nombre no debe superar los ${LIMITES.nombreEmpresa} caracteres.`;
  if (!REGEX_NOMBRE_PERMITIDO.test(v)) return 'El nombre solo puede contener letras, números y . , & - \' ( ).';
  const letras = (v.match(/[a-zA-ZÀ-ÿ]/g) || []).length;
  if (letras < 2) return 'El nombre debe incluir al menos 2 letras (no puede ser solo números).';
  return null;
}

// Colapsa espacios repetidos y recorta extremos (para nombres, cargos, etc.).
export function limpiarEspacios(v: string): string {
  return (v || '').replace(/\s+/g, ' ').trim();
}

// Elimina TODO espacio en blanco (para correo y contraseña en el login).
export function sinEspacios(v: string): string {
  return (v || '').replace(/\s+/g, '');
}

// Nombres y apellidos de personas: letras con tilde y ñ, espacios, apóstrofo y
// guion (apellidos compuestos). Sin dígitos ni signos: un nombre no los lleva y
// así se evitan entradas basura en credenciales y listados.
const REGEX_NOMBRE_PERSONA = /^[a-zA-ZÀ-ÿñÑ\s'-]+$/;

export function validarNombrePersona(valor: string, etiqueta = 'El nombre', max = 65): string | null {
  const v = (valor || '').replace(/\s+/g, ' ').trim();
  if (!v) return `${etiqueta} es obligatorio.`;
  if (v.length < 2) return `${etiqueta} debe tener al menos 2 caracteres.`;
  if (v.length > max) return `${etiqueta} no debe superar los ${max} caracteres.`;
  if (!REGEX_NOMBRE_PERSONA.test(v)) return `${etiqueta} solo puede contener letras, tildes, espacios, apóstrofo y guion.`;
  // Mismas reglas que el backend (common/validar-persona.ts).
  if (!/^[a-zA-ZÀ-ÿñÑ]/.test(v) || !/[a-zA-ZÀ-ÿñÑ]$/.test(v)) return `${etiqueta} debe empezar y terminar con una letra.`;
  if ((v.match(/[a-zA-ZÀ-ÿñÑ]/g) || []).length < 2) return `${etiqueta} debe tener al menos 2 letras.`;
  if (/(.)\1\1/i.test(v)) return `${etiqueta} no puede repetir la misma letra 3 veces seguidas.`;
  if (/[\s'-]{2,}/.test(v)) return `${etiqueta} no puede tener signos o espacios seguidos.`;
  return null;
}

// Teléfono: solo dígitos (con un + inicial opcional, espacios, guiones y
// paréntesis como separadores). Sin letras: un número de contacto no las lleva.
const REGEX_TELEFONO = /^\+?[\d\s()-]+$/;

export function validarTelefono(valor: string, etiqueta = 'El teléfono'): string | null {
  const v = (valor || '').trim();
  if (!v) return `${etiqueta} es obligatorio.`;
  if (!REGEX_TELEFONO.test(v)) return `${etiqueta} solo puede contener números.`;
  const digitos = v.replace(/\D/g, '');
  if (digitos.length < 6) return `${etiqueta} debe tener al menos 6 dígitos.`;
  if (digitos.length > 15) return `${etiqueta} no debe superar los 15 dígitos.`;
  return null;
}

// Texto libre de formularios (profesión, institución, cargo...): letras con tilde,
// dígitos, espacios y puntuación básica. Sin emojis ni símbolos raros.
export const REGEX_TEXTO_LIBRE = /^[a-zA-ZÀ-ÿñÑ0-9\s.,&\-'()/]+$/;

// Filtros para aplicar MIENTRAS se escribe: descartan lo que el campo no admite.
export function soloNombre(v: string): string {
  return (v || '').replace(/[^a-zA-ZÀ-ÿñÑ\s'-]/g, '').replace(/\s{2,}/g, ' ').replace(/^\s+/, '');
}
export function textoLibre(v: string): string {
  return (v || '').replace(/[^a-zA-ZÀ-ÿñÑ0-9\s.,&\-'()/]/g, '').replace(/\s{2,}/g, ' ').replace(/^\s+/, '');
}
// Cargo / profesión: mismas reglas que el backend (common/validar-cargo.ts).
// Debe empezar con letra, tener al menos 2 letras (no solo números o signos),
// sin signos repetidos seguidos ni el mismo carácter 4 veces o más.
export function validarCargo(valor: string, etiqueta = 'El cargo', obligatorio = true, max = 55): string | null {
  const v = (valor || '').replace(/\s+/g, ' ').trim();
  if (!v) return obligatorio ? `${etiqueta} es obligatorio.` : null;
  if (v.length < 2) return `${etiqueta} debe tener al menos 2 caracteres.`;
  if (v.length > max) return `${etiqueta} no puede superar ${max} caracteres.`;
  if (!REGEX_TEXTO_LIBRE.test(v)) return `${etiqueta} solo admite letras, números, espacios y . , - / ( ) &.`;
  if (!/^[a-zA-ZÀ-ÿñÑ]/.test(v)) return `${etiqueta} debe empezar con una letra.`;
  if ((v.match(/[a-zA-ZÀ-ÿñÑ]/g) || []).length < 2) return `${etiqueta} debe tener al menos 2 letras.`;
  if (/(.)\1{3,}/i.test(v)) return `${etiqueta} no puede repetir el mismo carácter 4 veces seguidas.`;
  if (/([.,&\-'()/])\1/.test(v)) return `${etiqueta} no puede tener signos repetidos seguidos.`;
  return null;
}
