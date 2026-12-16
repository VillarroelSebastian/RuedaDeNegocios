// Validaciones de formularios de contenido (mismas reglas que el backend).
import { errorTexto, errorEntero, minutosHora } from './validarTexto';

export function validarActividad(f: any): string | null {
  const e = errorTexto(f.nombreActividad, 'El nombre de la actividad', { min: 3, max: 150 })
    || errorTexto(f.descripcionActividad, 'La descripción', { min: 10, max: 450, minLetras: 5 })
    || errorTexto(f.nombreSalaEspacio, 'La sala o espacio', { min: 2, max: 155, minLetras: 1 })
    || errorEntero(f.capacidadPersonasSala, 'La capacidad de la sala', 1, 10000)
    || errorTexto(f.nombreCompletoPilaExpositor, 'El expositor', { min: 3, max: 200, obligatorio: false })
    || errorTexto(f.organizacionDelExpositor, 'La organización del expositor', { min: 2, max: 150, obligatorio: false });
  if (e) return e;
  const ini = minutosHora(f.horaInicioActividad);
  const fin = minutosHora(f.horaFinActividad);
  if (ini == null || fin == null) return 'Indica la hora de inicio y de fin.';
  if (fin <= ini) return 'La hora de fin debe ser posterior a la hora de inicio.';
  if (fin - ini < 10) return 'La actividad debe durar al menos 10 minutos.';
  return null;
}

export function validarNoticia(f: any): string | null {
  return errorTexto(f.tituloNoticia, 'El título', { min: 5, max: 105, minLetras: 3 })
    || errorTexto(f.contenidoNoticia, 'El contenido', { min: 10, max: 500, minLetras: 5 });
}

export function validarObservacionResultado(texto: unknown): string | null {
  return errorTexto(texto, 'La observación', { min: 5, max: 505, minLetras: 3, obligatorio: false });
}

export function validarMotivo(texto: unknown, etiqueta = 'El motivo', obligatorio = true): string | null {
  return errorTexto(texto, etiqueta, { min: 5, max: 500, minLetras: 3, obligatorio });
}

export function validarMensaje(texto: unknown): string | null {
  return errorTexto(texto, 'El mensaje', { max: 1000, minLetras: 0 });
}
