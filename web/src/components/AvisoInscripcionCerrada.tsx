import Link from "next/link";
import { AlertCircle } from "lucide-react";

// Período de inscripción del evento principal (fechaInicio/FinSolicitudes).
// El backend aplica la misma regla; aquí se avisa ANTES de llenar el formulario.
export function estadoInscripcion(evento: any): { abierta: boolean; aunNoAbre: boolean; limite: string | null } {
  const ahora = new Date();
  const aunNoAbre = Boolean(evento?.fechaInicioSolicitudes && ahora < new Date(evento.fechaInicioSolicitudes));
  const cerrada = Boolean(evento?.fechaFinSolicitudes && ahora > new Date(evento.fechaFinSolicitudes));
  if (!aunNoAbre && !cerrada) return { abierta: true, aunNoAbre: false, limite: null };
  const limite = new Date(aunNoAbre ? evento.fechaInicioSolicitudes : evento.fechaFinSolicitudes)
    .toLocaleString("es-BO", { timeZone: "America/La_Paz" });
  return { abierta: false, aunNoAbre, limite };
}

export default function AvisoInscripcionCerrada({ evento, quien }: { evento: any; quien?: string }) {
  const { abierta, aunNoAbre, limite } = estadoInscripcion(evento);
  if (abierta) return null;
  return (
    <div className="min-h-screen bg-[#F9FAFB] flex items-center justify-center p-4">
      <div className="w-full max-w-xl rounded-2xl border border-amber-300 bg-white p-8 text-center shadow-lg">
        <AlertCircle className="mx-auto h-12 w-12 text-amber-500" />
        <h1 className="mt-4 text-2xl font-extrabold text-gray-900">
          {aunNoAbre ? "Las inscripciones aún no están abiertas" : "El período de inscripción terminó"}
        </h1>
        <p className="mt-3 text-gray-600">
          {aunNoAbre ? `Podrás registrarte${quien ? ` ${quien}` : ""} a partir del ${limite}.` : `El plazo para registrarse${quien ? ` ${quien}` : ""} finalizó el ${limite}.`}
        </p>
        <Link href="/" className="mt-6 inline-flex rounded-xl bg-[#449D3A] px-5 py-3 font-bold text-white hover:bg-[#367d2e]">Volver al inicio</Link>
      </div>
    </div>
  );
}
