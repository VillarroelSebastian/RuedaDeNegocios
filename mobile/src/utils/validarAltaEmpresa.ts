// Validación del alta directa de empresa (admin). Mismas reglas que el
// registro público y que el backend (registroPublico). Copia idéntica en
// web/src/lib/validarAltaEmpresa.ts (solo cambian los imports).
import { correoValido, validarNombreEmpresa, validarNombrePersona, REGEX_TEXTO_LIBRE } from "./validaciones";
import { validarTelefonoCompleto } from "./telefono";
import { OTRO } from "../constants/rubros";

export type EmpresaAlta = {
  nombre: string; rubro: string; pais: string; paisOtro: string; ciudad: string; ciudadOtro: string;
  correoCorporativo: string; telefonoWhatsapp: string; sitioWeb: string; descripcion: string; oferta: string; demanda: string;
};
export type PersonaAlta = { nombres: string; apellidoPaterno: string; apellidoMaterno: string; cargo: string; correo: string; telefono: string };

// Límites = columnas de la base.
export const LIMITES_ALTA = { lugar: 45, cargo: 55, correo: 105, sitioWeb: 300, descripcion: 1000, oferta: 500, demanda: 500, montoMax: 10_000_000 } as const;
const REGEX_LUGAR = /^[a-zA-ZÀ-ÿñÑ\s.'-]+$/;

export const empresaAltaVacia = (): EmpresaAlta => ({
  nombre: "", rubro: "", pais: "", paisOtro: "", ciudad: "", ciudadOtro: "",
  correoCorporativo: "", telefonoWhatsapp: "", sitioWeb: "", descripcion: "", oferta: "", demanda: "",
});
export const personaAltaVacia = (): PersonaAlta => ({ nombres: "", apellidoPaterno: "", apellidoMaterno: "", cargo: "", correo: "", telefono: "" });

// País y ciudad que realmente se guardan (el texto escrito si eligieron "Otro").
export const paisFinal = (e: EmpresaAlta) => (e.pais === OTRO ? e.paisOtro : e.pais).replace(/\s+/g, " ").trim();
export const ciudadFinal = (e: EmpresaAlta) => (e.pais === OTRO || e.ciudad === OTRO ? e.ciudadOtro : e.ciudad).replace(/\s+/g, " ").trim();

// Sitio web opcional: vacío → null; sin esquema se antepone https://; inválido → false.
export function normalizarSitioWeb(valor: string): string | null | false {
  let t = (valor || "").trim();
  if (!t) return null;
  if (!/^https?:\/\//i.test(t)) t = `https://${t}`;
  if (t.length > LIMITES_ALTA.sitioWeb || !/^https?:\/\/([a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}(?::\d{1,5})?(?:[/?#]\S*)?$/i.test(t)) return false;
  return t;
}

export function validarAltaEmpresa(d: {
  paqueteId: number | null | ""; credenciales: number; monto: string; empresa: EmpresaAlta; personas: PersonaAlta[];
}): Record<string, string> {
  const e: Record<string, string> = {};
  const L = LIMITES_ALTA;
  if (!d.paqueteId) e.paquete = "Selecciona un paquete.";

  const monto = d.monto.trim().replace(",", ".");
  if (!monto) e.monto = "Escribe el monto que pagó la empresa.";
  else if (!/^\d+(\.\d{1,2})?$/.test(monto)) e.monto = "El monto debe ser un número con hasta 2 decimales.";
  else if (Number(monto) <= 0) e.monto = "El monto debe ser mayor a 0.";
  else if (Number(monto) > L.montoMax) e.monto = "El monto es demasiado alto.";

  const emp = d.empresa;
  const errNombre = validarNombreEmpresa(emp.nombre);
  if (errNombre) e.nombre = errNombre;
  if (!emp.rubro) e.rubro = "Selecciona un rubro.";

  if (!emp.pais) e.pais = "Selecciona un país.";
  else if (emp.pais === OTRO) {
    const p = emp.paisOtro.trim();
    if (p.length < 2 || p.length > L.lugar || !REGEX_LUGAR.test(p)) e.pais = `Escribe el nombre del país (solo letras, 2 a ${L.lugar} caracteres).`;
  }
  if (emp.pais && emp.pais !== OTRO && !emp.ciudad) e.ciudad = "Selecciona una ciudad.";
  else if (emp.pais === OTRO || emp.ciudad === OTRO) {
    const c = emp.ciudadOtro.trim();
    if (c.length < 2 || c.length > L.lugar || !REGEX_LUGAR.test(c)) e.ciudad = `Escribe el nombre de la ciudad (solo letras, 2 a ${L.lugar} caracteres).`;
  }

  if (!emp.correoCorporativo.trim()) e.correoCorporativo = "El correo corporativo es obligatorio.";
  else if (emp.correoCorporativo.trim().length > L.correo || !correoValido(emp.correoCorporativo)) e.correoCorporativo = "El correo corporativo no es válido (ejemplo: contacto@empresa.com).";
  const errTel = validarTelefonoCompleto(emp.telefonoWhatsapp, "El teléfono/WhatsApp");
  if (errTel) e.telefonoWhatsapp = errTel;
  if (normalizarSitioWeb(emp.sitioWeb) === false) e.sitioWeb = "El sitio web no es válido. Ejemplo: https://www.tuempresa.com";
  if (emp.descripcion.length > L.descripcion) e.descripcion = `La descripción no puede superar ${L.descripcion} caracteres.`;
  if (emp.oferta.length > L.oferta) e.oferta = `No puede superar ${L.oferta} caracteres.`;
  if (emp.demanda.length > L.demanda) e.demanda = `No puede superar ${L.demanda} caracteres.`;

  if (d.personas.length < 1) e.personas = "Registra al menos al encargado.";
  else if (d.paqueteId && d.personas.length > d.credenciales) e.personas = `El paquete incluye ${d.credenciales} credencial(es); quita ${d.personas.length - d.credenciales} persona(s).`;
  const correos = new Map<string, number>();
  const telefonos = new Map<string, number>();
  d.personas.forEach((p, i) => {
    const quien = i === 0 ? "del encargado" : `del participante ${i + 1}`;
    const k = (c: string) => `p${i}.${c}`;
    const n = validarNombrePersona(p.nombres, `El nombre ${quien}`); if (n) e[k("nombres")] = n;
    const a = validarNombrePersona(p.apellidoPaterno, `El apellido paterno ${quien}`); if (a) e[k("apellidoPaterno")] = a;
    if (p.apellidoMaterno.trim()) { const m = validarNombrePersona(p.apellidoMaterno, `El apellido materno ${quien}`); if (m) e[k("apellidoMaterno")] = m; }
    const cargo = p.cargo.trim();
    if (cargo.length < 2) e[k("cargo")] = `El cargo ${quien} es obligatorio.`;
    else if (cargo.length > L.cargo || !REGEX_TEXTO_LIBRE.test(cargo)) e[k("cargo")] = `El cargo ${quien} admite hasta ${L.cargo} caracteres, sin símbolos especiales.`;
    const correo = p.correo.trim().toLowerCase();
    if (!correo) e[k("correo")] = `El correo ${quien} es obligatorio.`;
    else if (correo.length > L.correo || !correoValido(correo)) e[k("correo")] = `El correo ${quien} no es válido.`;
    else if (correos.has(correo)) e[k("correo")] = `Este correo ya está en el participante ${correos.get(correo)! + 1}.`;
    else correos.set(correo, i);
    const t = validarTelefonoCompleto(p.telefono, `El teléfono ${quien}`);
    const dig = p.telefono.replace(/\D/g, "");
    if (t) e[k("telefono")] = t;
    else if (telefonos.has(dig)) e[k("telefono")] = `Este teléfono ya está en el participante ${telefonos.get(dig)! + 1}.`;
    else telefonos.set(dig, i);
  });
  return e;
}
