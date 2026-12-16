"use client";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Building2, Search, RefreshCw, CheckCircle2, Circle, ChevronDown, UserRound, Mic2 } from "lucide-react";

const API = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3334";
const FILAS_INICIALES = 8;

type Persona = { id: number; nombre: string; cargo: string | null; cantidadAsistencias: number; ultimaAsistencia: string | null; dias: string[] };
type Empresa = { empresaEventoId: number; nombre: string; registrados: number; asistentes: number; totalAsistencias: number; personas: Persona[] };
type Filtro = "todas" | "con" | "sin";
type Vista = "empresas" | "foro";

const fechaCorta = (iso: string) => { const [, m, d] = iso.split("-"); return `${d}/${m}`; };
const textoAsistencias = (n: number) => `${n} ${n === 1 ? "asistencia" : "asistencias"}`;

// Una persona con cuántas asistencias registró y en qué días.
function FilaPersona({ p, icono }: { p: Persona; icono: React.ReactNode }) {
  const asistio = p.cantidadAsistencias > 0;
  return (
    <li className="flex items-start gap-2.5 py-2">
      {asistio ? <CheckCircle2 className="w-4 h-4 text-[#449D3A] shrink-0 mt-0.5" /> : <Circle className="w-4 h-4 text-gray-300 shrink-0 mt-0.5" />}
      {icono}
      <div className="flex-1 min-w-0">
        <p className="text-sm font-semibold text-gray-800 truncate">{p.nombre}</p>
        {p.cargo && <p className="text-[11px] text-gray-400 truncate">{p.cargo}</p>}
      </div>
      <div className="text-right shrink-0">
        <p className={`text-xs font-bold ${asistio ? "text-[#449D3A]" : "text-gray-400"}`}>{asistio ? textoAsistencias(p.cantidadAsistencias) : "Sin asistencia"}</p>
        {p.dias.length > 0 && <p className="text-[11px] text-gray-500">{p.dias.map(fechaCorta).join(" · ")}</p>}
      </div>
    </li>
  );
}

// Versión compacta de la vista de asistencia del admin: el técnico ve, sin
// salir del escaneo QR, qué empresas y qué usuarios del foro ya asistieron,
// quiénes fueron y cuántas veces registraron asistencia.
export default function ResumenAsistenciaMini({ refreshKey = 0 }: { refreshKey?: number }) {
  const [data, setData] = useState<any>(null);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState(false);
  const [vista, setVista] = useState<Vista>("empresas");
  const [busqueda, setBusqueda] = useState("");
  const [filtro, setFiltro] = useState<Filtro>("todas");
  const [verTodas, setVerTodas] = useState(false);
  const [abiertas, setAbiertas] = useState<Set<number>>(new Set());

  const cargar = useCallback(async () => {
    try {
      const res = await fetch(`${API}/tecnico/asistencia/resumen`, { cache: "no-store" });
      if (!res.ok) throw new Error();
      setData(await res.json());
      setError(false);
    } catch { setError(true); }
    finally { setCargando(false); }
  }, []);

  useEffect(() => {
    cargar();
    const iv = setInterval(cargar, 30000);
    return () => clearInterval(iv);
  }, [cargar, refreshKey]);

  const empresas: Empresa[] = data?.empresas ?? [];
  const foros: Persona[] = data?.foros ?? [];
  const q = busqueda.trim().toLowerCase();

  const empresasFiltradas = useMemo(() => empresas.filter((e) => {
    if (filtro === "con" && e.asistentes === 0) return false;
    if (filtro === "sin" && e.asistentes > 0) return false;
    return !q || e.nombre.toLowerCase().includes(q) || (e.personas ?? []).some((p) => p.nombre.toLowerCase().includes(q));
  }), [empresas, q, filtro]);

  const forosFiltrados = useMemo(() => foros.filter((p) => {
    if (filtro === "con" && p.cantidadAsistencias === 0) return false;
    if (filtro === "sin" && p.cantidadAsistencias > 0) return false;
    return !q || p.nombre.toLowerCase().includes(q);
  }), [foros, q, filtro]);

  const cambiarVista = (v: Vista) => { setVista(v); setBusqueda(""); setFiltro("todas"); setVerTodas(false); };
  const alternar = (id: number) => setAbiertas((prev) => { const s = new Set(prev); if (s.has(id)) s.delete(id); else s.add(id); return s; });

  const resumen = data?.empresa;
  const resumenForo = data?.foro;
  const esForo = vista === "foro";
  const total = esForo ? resumenForo?.registrados ?? 0 : resumen?.empresasRegistradas ?? 0;
  const con = esForo ? resumenForo?.asistentes ?? 0 : resumen?.empresasAsistentes ?? 0;
  const sin = esForo ? resumenForo?.sinAsistencia ?? 0 : resumen?.empresasSinAsistencia ?? 0;
  const pct = total ? Math.round((con / total) * 100) : 0;
  const cantidadFiltrada = esForo ? forosFiltrados.length : empresasFiltradas.length;

  return (
    <section className="bg-white border border-gray-200 rounded-2xl p-4 sm:p-5 mb-5">
      <div className="flex items-center justify-between gap-2 mb-3">
        <div className="min-w-0">
          <h2 className="font-extrabold text-gray-900">Asistencia del evento</h2>
          <p className="text-xs text-gray-500">Quién asistió y cuántas veces, por empresa y en el foro.</p>
        </div>
        <button onClick={cargar} aria-label="Actualizar resumen" className="p-2 rounded-lg border border-gray-200 text-gray-500 hover:bg-gray-50 shrink-0">
          <RefreshCw className="w-4 h-4" />
        </button>
      </div>

      {cargando ? (
        <p className="text-sm text-gray-400 py-4 text-center">Cargando resumen…</p>
      ) : error || !resumen ? (
        <p className="text-sm text-red-600 py-3 text-center">No se pudo cargar el resumen de asistencia.</p>
      ) : (
        <>
          <div className="flex bg-gray-100 rounded-xl p-1 mb-3">
            {([["empresas", `Empresas (${resumen.empresasRegistradas})`], ["foro", `Foro (${resumenForo?.registrados ?? 0})`]] as const).map(([k, l]) => (
              <button key={k} onClick={() => cambiarVista(k)}
                className={`flex-1 px-3 py-1.5 rounded-lg text-sm font-bold ${vista === k ? "bg-white shadow text-gray-900" : "text-gray-500"}`}>{l}</button>
            ))}
          </div>

          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="rounded-xl bg-gray-50 p-3"><p className="text-xl font-extrabold text-gray-900">{total}</p><p className="text-[11px] font-bold text-gray-400 uppercase">{esForo ? "Inscritos" : "Empresas"}</p></div>
            <div className="rounded-xl bg-green-50 p-3"><p className="text-xl font-extrabold text-[#449D3A]">{con}</p><p className="text-[11px] font-bold text-green-700 uppercase">Con asistencia</p></div>
            <div className="rounded-xl bg-amber-50 p-3"><p className="text-xl font-extrabold text-amber-600">{sin}</p><p className="text-[11px] font-bold text-amber-700 uppercase">Sin asistencia</p></div>
          </div>
          <div className="mt-3 h-2 rounded-full bg-gray-100 overflow-hidden"><div className="h-full bg-[#449D3A] transition-all" style={{ width: `${pct}%` }} /></div>
          <p className="text-[11px] text-gray-500 mt-1">
            {esForo
              ? `${pct}% de los inscritos al foro registraron asistencia`
              : `${pct}% de las empresas con al menos un asistente · ${resumen.asistentes} de ${resumen.registrados} personas`}
          </p>

          <div className="flex flex-col sm:flex-row gap-2 mt-4">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-2.5 w-3.5 h-3.5 text-gray-400" />
              <input value={busqueda} onChange={(e) => { setBusqueda(e.target.value); setVerTodas(false); }} placeholder={esForo ? "Buscar persona…" : "Buscar empresa o persona…"}
                className="w-full pl-8 pr-3 py-2 text-sm bg-gray-50 border border-gray-200 rounded-xl focus:outline-none focus:ring-1 focus:ring-[#449D3A]" />
            </div>
            <div className="flex bg-gray-100 rounded-xl p-1 shrink-0">
              {([["todas", "Todas"], ["con", "Con"], ["sin", "Sin"]] as const).map(([k, l]) => (
                <button key={k} onClick={() => { setFiltro(k); setVerTodas(false); }}
                  className={`flex-1 px-3 py-1 rounded-lg text-xs font-bold ${filtro === k ? "bg-white shadow text-gray-900" : "text-gray-500"}`}>{l}</button>
              ))}
            </div>
          </div>

          {esForo ? (
            <ul className="mt-3 divide-y divide-gray-50">
              {forosFiltrados.length === 0 && <li className="py-4 text-center text-sm text-gray-400">{foros.length === 0 ? "No hay inscritos al foro." : "Sin personas con ese filtro."}</li>}
              {(verTodas ? forosFiltrados : forosFiltrados.slice(0, FILAS_INICIALES)).map((p) => (
                <FilaPersona key={p.id} p={p} icono={<Mic2 className="w-3.5 h-3.5 text-gray-300 shrink-0 mt-0.5" />} />
              ))}
            </ul>
          ) : (
            <ul className="mt-3 divide-y divide-gray-50">
              {empresasFiltradas.length === 0 && <li className="py-4 text-center text-sm text-gray-400">Sin empresas con ese filtro.</li>}
              {(verTodas ? empresasFiltradas : empresasFiltradas.slice(0, FILAS_INICIALES)).map((e) => {
                const abierta = abiertas.has(e.empresaEventoId);
                return (
                  <li key={e.empresaEventoId}>
                    <button onClick={() => alternar(e.empresaEventoId)} aria-expanded={abierta}
                      className="w-full flex items-center gap-2.5 py-2 text-left hover:bg-gray-50 rounded-lg">
                      {e.asistentes > 0 ? <CheckCircle2 className="w-4 h-4 text-[#449D3A] shrink-0" /> : <Circle className="w-4 h-4 text-gray-300 shrink-0" />}
                      <Building2 className="w-3.5 h-3.5 text-gray-300 shrink-0" />
                      <span className="flex-1 min-w-0 truncate text-sm font-semibold text-gray-800">{e.nombre}</span>
                      <span className="text-right shrink-0">
                        <span className={`block text-xs font-bold ${e.asistentes > 0 ? "text-[#449D3A]" : "text-gray-400"}`}>{e.asistentes}/{e.registrados} personas</span>
                        <span className="block text-[11px] text-gray-500">{textoAsistencias(e.totalAsistencias ?? 0)}</span>
                      </span>
                      <ChevronDown className={`w-4 h-4 text-gray-400 shrink-0 transition-transform ${abierta ? "rotate-180" : ""}`} />
                    </button>
                    {abierta && (
                      <ul className="ml-6 mb-2 pl-3 border-l-2 border-gray-100 divide-y divide-gray-50">
                        {(e.personas ?? []).map((p) => (
                          <FilaPersona key={p.id} p={p} icono={<UserRound className="w-3.5 h-3.5 text-gray-300 shrink-0 mt-0.5" />} />
                        ))}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {cantidadFiltrada > FILAS_INICIALES && (
            <button onClick={() => setVerTodas((v) => !v)} className="mt-2 w-full text-xs font-bold text-[#449D3A] py-2 hover:bg-green-50 rounded-lg">
              {verTodas ? "Ver menos" : esForo ? `Ver las ${cantidadFiltrada} personas` : `Ver las ${cantidadFiltrada} empresas`}
            </button>
          )}
        </>
      )}
    </section>
  );
}
