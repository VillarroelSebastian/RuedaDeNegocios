import { validarCargo, validarNombreEmpresa, validarNombrePersona, correoValido } from './validaciones';
import { validarTelefonoCompleto } from './telefono';

// Mismas reglas que el backend (extras.controller: datosAuspiciador / personasValidadas).
type Formulario = { nombreEmpresa: string; correoCorporativo: string; descripcion: string; tipoAporte: string; montoAporte: string; detalleAporte: string; cantidadIngresos: number };
type Persona = { nombres?: string; apellidoPaterno?: string; apellidoMaterno?: string; cargo: string; correo: string; telefono: string };

export function validarAuspiciador(form: Formulario, personas: Persona[]): string | null {
  const errNombre = validarNombreEmpresa(form.nombreEmpresa);
  if (errNombre) return errNombre;
  const corporativo = (form.correoCorporativo || '').trim().toLowerCase();
  if (!corporativo) return 'Escribe el correo corporativo del auspiciador.';
  if (corporativo.length > 105 || !correoValido(corporativo)) return 'El correo corporativo no es válido (ejemplo: contacto@empresa.com).';
  const descripcion = form.descripcion.trim();
  if (descripcion.length < 10 || (descripcion.match(/[a-zA-ZÀ-ÿñÑ]/g) || []).length < 5) return 'Escribe una descripción de la empresa de al menos 10 caracteres.';
  if (descripcion.length > 1000) return 'La descripción no puede superar 1000 caracteres.';
  if (!['DINERO', 'INSUMOS', 'AMBOS'].includes(form.tipoAporte)) return 'Selecciona un tipo de aporte válido.';
  if (form.tipoAporte !== 'INSUMOS') {
    const texto = String(form.montoAporte ?? '').trim().replace(',', '.');
    const monto = Number(texto);
    if (!/^\d+(\.\d{1,2})?$/.test(texto) || !Number.isFinite(monto) || monto <= 0 || monto > 99999999.99)
      return 'El monto debe estar entre 0.01 y 99999999.99, con hasta dos decimales.';
  }
  if (form.tipoAporte !== 'DINERO') {
    const detalle = form.detalleAporte.trim();
    if (detalle.length < 5 || (detalle.match(/[a-zA-ZÀ-ÿñÑ]/g) || []).length < 3) return 'Describe los insumos aportados (al menos 5 caracteres).';
    if (detalle.length > 505) return 'El detalle de los insumos no puede superar 505 caracteres.';
  }
  if (!Number.isInteger(form.cantidadIngresos) || form.cantidadIngresos < 1 || form.cantidadIngresos > 50 || personas.length !== form.cantidadIngresos) return 'Registra entre 1 y 50 personas, una por credencial.';
  const correos = new Map<string, number>();
  const telefonos = new Map<string, number>();
  for (const [i, p] of personas.entries()) {
    const prefijo = `Persona ${i + 1}: `;
    const errPersona = validarNombrePersona(p.nombres || '', 'los nombres')
      || validarNombrePersona(p.apellidoPaterno || '', 'el apellido paterno')
      || ((p.apellidoMaterno || '').trim() ? validarNombrePersona(p.apellidoMaterno || '', 'el apellido materno') : null)
      || validarCargo(p.cargo, 'el cargo', true, 105);
    if (errPersona) return prefijo + errPersona;
    const correo = p.correo.trim().toLowerCase();
    if (!correo || correo.length > 105 || !correoValido(correo)) return prefijo + 'escribe un correo válido (hasta 105 caracteres).';
    if (correo === corporativo) return prefijo + 'su correo es el mismo que el corporativo. Cada correo solo puede usarse una vez en el registro.';
    if (correos.has(correo)) return prefijo + `el correo ya está usado por la persona ${correos.get(correo)! + 1}.`;
    correos.set(correo, i);
    const errTel = validarTelefonoCompleto(p.telefono, 'el teléfono');
    if (errTel) return prefijo + errTel;
    const digitos = p.telefono.replace(/\D/g, '');
    if (telefonos.has(digitos)) return prefijo + `el teléfono ya está usado por la persona ${telefonos.get(digitos)! + 1}.`;
    telefonos.set(digitos, i);
  }
  return null;
}
