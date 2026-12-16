"use client";
import React, { useEffect, useState } from "react";
import { X, Plus, Trash2, AlertCircle } from "lucide-react";
import { RUBROS_CON_OTRO, OTRO } from "@/lib/rubros";
import { SOUTH_AMERICA } from "@/lib/paises";
import { dialDePais } from "@/lib/telefono";
import { soloNombre, textoLibre, sinEspacios, limpiarEspacios, LIMITES } from "@/lib/validaciones";
import TelefonoInput from "@/components/TelefonoInput";
import {
  EmpresaAlta, PersonaAlta, LIMITES_ALTA, empresaAltaVacia, personaAltaVacia,
  paisFinal, ciudadFinal, normalizarSitioWeb, validarAltaEmpresa,
} from "@/lib/validarAltaEmpresa";

const API = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3334";
const baseCls = "w-full border rounded-lg px-3 py-2 text-sm bg-gray-50 focus:outline-none focus:ring-1";
const cls = (err?: string) => `${baseCls} ${err ? "border-red-400 focus:ring-red-400" : "border-gray-200 focus:ring-[#449D3A] focus:border-[#449D3A]"}`;

function Campo({ label, error, opcional, children, contador }: { label: string; error?: string; opcional?: boolean; children: React.ReactNode; contador?: string }) {
  return (
    <div>
      <div className="flex items-end justify-between mb-1">
        <span className="text-xs font-semibold text-gray-600">{label}{opcional ? <span className="font-normal text-gray-400"> (opcional)</span> : <span className="text-red-500"> *</span>}</span>
        {contador && <span className="text-[10px] text-gray-400">{contador}</span>}
      </div>
      {children}
      {error && <p className="text-xs text-red-600 mt-1">{error}</p>}
    </div>
  );
}

// Alta directa: crea la empresa y sus participantes y la deja habilitada sin
// comprobante de pago. Las credenciales de acceso se envían por correo.
export default function NuevaEmpresaModal({ abierto, onClose, onCreada }: { abierto: boolean; onClose: () => void; onCreada: (mensaje: string) => void }) {
  const [paquetes, setPaquetes] = useState<any[]>([]);
  const [paqueteId, setPaqueteId] = useState<number | "">("");
  const [empresa, setEmpresa] = useState<EmpresaAlta>(empresaAltaVacia());
  const [personas, setPersonas] = useState<PersonaAlta[]>([personaAltaVacia()]);
  // Monto realmente pagado; se precarga con el precio del paquete.
  const [montoPagado, setMontoPagado] = useState("");
  const [errores, setErrores] = useState<Record<string, string>>({});
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!abierto) return;
    fetch(`${API}/public/paquetes?tipo=EMPRESA`).then((r) => r.json()).then((d) => setPaquetes(Array.isArray(d) ? d : [])).catch(() => setPaquetes([]));
  }, [abierto]);

  if (!abierto) return null;
  const paquete = paquetes.find((p) => p.id === paqueteId);
  const maxPersonas = Math.max(1, paquete?.credencialesIncluidas ?? 1);
  const pais = paisFinal(empresa);
  const dial = dialDePais(pais);
  const paisEsOtro = empresa.pais === OTRO;
  const ciudadEsOtra = paisEsOtro || empresa.ciudad === OTRO;

  // Al corregir un campo se borra su error.
  const limpiar = (...claves: string[]) => setErrores((prev) => { const n = { ...prev }; claves.forEach((c) => delete n[c]); return n; });
  const setE = (campo: keyof EmpresaAlta, valor: string) => { setEmpresa((prev) => ({ ...prev, [campo]: valor })); limpiar(campo); };
  const setP = (i: number, campo: keyof PersonaAlta, valor: string) => {
    setPersonas((prev) => prev.map((p, j) => (j === i ? { ...p, [campo]: valor } : p)));
    limpiar(`p${i}.${campo}`, "personas");
  };

  const cerrar = () => { setErrores({}); setError(""); onClose(); };

  // Duplicados contra empresas/participantes ya inscritos en el evento.
  const verificarDuplicados = async (): Promise<Record<string, string>> => {
    const e: Record<string, string> = {};
    const q = async (params: string) => {
      try { const r = await fetch(`${API}/public/verificar-empresa?${params}`); return r.ok ? await r.json() : {}; } catch { return {}; }
    };
    const [porCorreo, porTel, ...porPersona] = await Promise.all([
      q(`correo=${encodeURIComponent(empresa.correoCorporativo.trim())}`),
      q(`telefono=${encodeURIComponent(empresa.telefonoWhatsapp)}&tipo=empresa`),
      ...personas.map((p) => q(`telefono=${encodeURIComponent(p.telefono)}&tipo=participante&correo=${encodeURIComponent(p.correo.trim())}`)),
    ]);
    if (porCorreo?.existe) e.correoCorporativo = `Este correo ya pertenece a "${porCorreo.nombreEmpresa}", inscrita en este evento.`;
    if (porTel?.existe) e.telefonoWhatsapp = `Este teléfono ya lo usa "${porTel.nombreEmpresa}" en este evento.`;
    porPersona.forEach((r, i) => { if (r?.existe) e[`p${i}.telefono`] = "Este teléfono ya lo usa otro participante del evento."; });
    return e;
  };

  const guardar = async () => {
    setError("");
    const e = validarAltaEmpresa({ paqueteId, credenciales: maxPersonas, monto: montoPagado, empresa, personas });
    setErrores(e);
    if (Object.keys(e).length) return setError(`Revisa ${Object.keys(e).length} campo(s) marcados en rojo.`);
    setEnviando(true);
    try {
      const dup = await verificarDuplicados();
      if (Object.keys(dup).length) { setErrores(dup); setError("Hay datos que ya están registrados en este evento."); return; }
      const res = await fetch(`${API}/admin/empresas`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          empresa: {
            nombre: limpiarEspacios(empresa.nombre),
            rubro: empresa.rubro,
            paisNombre: pais,
            ciudadNombre: ciudadFinal(empresa),
            correoCorporativo: empresa.correoCorporativo.trim().toLowerCase(),
            telefonoWhatsapp: empresa.telefonoWhatsapp,
            sitioWeb: normalizarSitioWeb(empresa.sitioWeb) || null,
            descripcion: empresa.descripcion.trim() || null,
            oferta: empresa.oferta.trim() || null,
            demanda: empresa.demanda.trim() || null,
          },
          participacion: { paquete_id: paqueteId },
          montoRecibido: montoPagado.trim().replace(",", "."),
          participantes: personas.map((p, i) => ({
            nombres: limpiarEspacios(p.nombres),
            apellidoPaterno: limpiarEspacios(p.apellidoPaterno),
            apellidoMaterno: limpiarEspacios(p.apellidoMaterno),
            cargo: limpiarEspacios(p.cargo),
            correo: p.correo.trim().toLowerCase(),
            telefono: p.telefono,
            esResponsable: i === 0,
          })),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(Array.isArray(data?.message) ? data.message.join(" ") : data?.message || "No se pudo crear la empresa.");
      const aviso = data.correosFallidos?.length
        ? ` No se pudo enviar el correo a: ${data.correosFallidos.join(", ")}. Usa "Generar contraseña" en sus participantes.`
        : " Las credenciales se enviaron por correo.";
      setEmpresa(empresaAltaVacia());
      setPersonas([personaAltaVacia()]);
      setPaqueteId("");
      setMontoPagado("");
      setErrores({});
      onCreada(`Empresa creada y habilitada.${aviso}`);
      onClose();
    } catch (err: any) {
      setError(err.message || "No se pudo crear la empresa.");
    } finally {
      setEnviando(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-3">
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-2xl max-h-[92vh] flex flex-col">
        <div className="flex items-center justify-between p-5 border-b border-gray-100">
          <div><h2 className="text-lg font-bold text-gray-900">Nueva empresa</h2><p className="text-xs text-gray-500">Se crea habilitada; no necesita comprobante de pago. <span className="text-red-500">*</span> obligatorio.</p></div>
          <button onClick={cerrar} aria-label="Cerrar"><X className="w-5 h-5 text-gray-400" /></button>
        </div>
        {/* Paquete y monto quedan siempre visibles; solo se desplaza lo de abajo. */}
        <div className="px-5 pt-4 pb-3 border-b border-gray-100 grid sm:grid-cols-[1fr_180px] gap-3">
          <Campo label="Paquete" error={errores.paquete}>
            <select value={paqueteId} onChange={(e) => {
              const id = e.target.value ? Number(e.target.value) : "";
              setPaqueteId(id);
              const elegido = paquetes.find((p) => p.id === id);
              setMontoPagado(elegido ? String(Number(elegido.costo)) : "");
              // Si el nuevo paquete tiene menos cupos, se recortan los participantes sobrantes.
              setPersonas((prev) => prev.slice(0, Math.max(1, elegido?.credencialesIncluidas ?? 1)));
              limpiar("paquete", "monto", "personas");
            }} className={cls(errores.paquete)}>
              <option value="">Selecciona un paquete…</option>
              {paquetes.map((p) => <option key={p.id} value={p.id}>{p.nombre} — Bs {Number(p.costo).toLocaleString("es-BO")} · {p.credencialesIncluidas} cred.</option>)}
            </select>
          </Campo>
          <Campo label="Monto pagado (Bs)" error={errores.monto}>
            <input inputMode="decimal" value={montoPagado} maxLength={12}
              onChange={(e) => { setMontoPagado(e.target.value.replace(/[^\d.,]/g, "")); limpiar("monto"); }}
              className={cls(errores.monto)} placeholder="Monto real" />
          </Campo>
          {paquete && montoPagado !== "" && !errores.monto && Number(montoPagado.replace(",", ".")) !== Number(paquete.costo) && (
            <p className="sm:col-span-2 text-xs text-amber-700">Se registrará Bs {Number(montoPagado.replace(",", ".")).toLocaleString("es-BO")} pagado frente a Bs {Number(paquete.costo).toLocaleString("es-BO")} del paquete.</p>
          )}
        </div>
        <div className="p-5 space-y-5 overflow-y-auto flex-1">
          <section className="space-y-3">
            <p className="text-sm font-bold text-gray-700">Datos de la empresa</p>
            <div className="grid sm:grid-cols-2 gap-3">
              <Campo label="Nombre de la empresa" error={errores.nombre} contador={`${empresa.nombre.length}/${LIMITES.nombreEmpresa}`}>
                <input className={cls(errores.nombre)} maxLength={LIMITES.nombreEmpresa} value={empresa.nombre} onChange={(e) => setE("nombre", textoLibre(e.target.value))} placeholder="Ej: AgroBeni S.R.L." />
              </Campo>
              <Campo label="Rubro" error={errores.rubro}>
                <select className={cls(errores.rubro)} value={empresa.rubro} onChange={(e) => setE("rubro", e.target.value)}>
                  <option value="">Selecciona un rubro…</option>{RUBROS_CON_OTRO.map((r) => <option key={r} value={r}>{r}</option>)}
                </select>
              </Campo>
              <Campo label="País" error={errores.pais}>
                <select className={cls(errores.pais)} value={empresa.pais} onChange={(e) => {
                  setEmpresa((prev) => ({ ...prev, pais: e.target.value, paisOtro: "", ciudad: "", ciudadOtro: "" }));
                  limpiar("pais", "ciudad");
                }}>
                  <option value="">Selecciona un país…</option>
                  {Object.keys(SOUTH_AMERICA).map((p) => <option key={p} value={p}>{p}</option>)}
                  <option value={OTRO}>Otro (escribir)</option>
                </select>
                {paisEsOtro && <input className={`${cls(errores.pais)} mt-2`} maxLength={LIMITES_ALTA.lugar} placeholder="Escribe el país" value={empresa.paisOtro} onChange={(e) => setE("paisOtro", e.target.value.replace(/[^a-zA-ZÀ-ÿñÑ\s.'-]/g, ""))} />}
              </Campo>
              <Campo label="Ciudad" error={errores.ciudad}>
                {!paisEsOtro && (
                  <select className={cls(errores.ciudad)} value={empresa.ciudad} disabled={!empresa.pais} onChange={(e) => { setEmpresa((prev) => ({ ...prev, ciudad: e.target.value, ciudadOtro: "" })); limpiar("ciudad"); }}>
                    <option value="">{empresa.pais ? "Selecciona una ciudad…" : "Primero elige el país"}</option>
                    {(SOUTH_AMERICA[empresa.pais] || []).map((c) => <option key={c} value={c}>{c}</option>)}
                    {empresa.pais && <option value={OTRO}>Otra (escribir)</option>}
                  </select>
                )}
                {ciudadEsOtra && <input className={`${cls(errores.ciudad)} ${paisEsOtro ? "" : "mt-2"}`} maxLength={LIMITES_ALTA.lugar} placeholder="Escribe la ciudad" value={empresa.ciudadOtro} onChange={(e) => setE("ciudadOtro", e.target.value.replace(/[^a-zA-ZÀ-ÿñÑ\s.'-]/g, ""))} />}
              </Campo>
              <Campo label="Correo corporativo" error={errores.correoCorporativo}>
                <input className={cls(errores.correoCorporativo)} type="email" maxLength={LIMITES_ALTA.correo} placeholder="contacto@empresa.com" value={empresa.correoCorporativo} onChange={(e) => setE("correoCorporativo", sinEspacios(e.target.value))} />
              </Campo>
              <Campo label="Teléfono / WhatsApp" error={errores.telefonoWhatsapp}>
                <TelefonoInput value={empresa.telefonoWhatsapp} onChange={(v) => setE("telefonoWhatsapp", v)} dialDefecto={dial} className={cls(errores.telefonoWhatsapp)} />
              </Campo>
              <div className="sm:col-span-2">
                <Campo label="Sitio web" opcional error={errores.sitioWeb}>
                  <input className={cls(errores.sitioWeb)} maxLength={LIMITES_ALTA.sitioWeb} placeholder="www.tuempresa.com" value={empresa.sitioWeb} onChange={(e) => setE("sitioWeb", sinEspacios(e.target.value))} />
                </Campo>
              </div>
              <div className="sm:col-span-2">
                <Campo label="Descripción" opcional error={errores.descripcion} contador={`${empresa.descripcion.length}/${LIMITES_ALTA.descripcion}`}>
                  <textarea rows={3} className={cls(errores.descripcion)} maxLength={LIMITES_ALTA.descripcion} value={empresa.descripcion} onChange={(e) => setE("descripcion", e.target.value)} placeholder="¿A qué se dedica la empresa?" />
                </Campo>
              </div>
              <Campo label="Qué ofrece" opcional error={errores.oferta} contador={`${empresa.oferta.length}/${LIMITES_ALTA.oferta}`}>
                <textarea rows={2} className={cls(errores.oferta)} maxLength={LIMITES_ALTA.oferta} value={empresa.oferta} onChange={(e) => setE("oferta", e.target.value)} />
              </Campo>
              <Campo label="Qué busca" opcional error={errores.demanda} contador={`${empresa.demanda.length}/${LIMITES_ALTA.demanda}`}>
                <textarea rows={2} className={cls(errores.demanda)} maxLength={LIMITES_ALTA.demanda} value={empresa.demanda} onChange={(e) => setE("demanda", e.target.value)} />
              </Campo>
            </div>
          </section>
          <section className="space-y-3">
            <p className="text-sm font-bold text-gray-700">Participantes <span className="font-normal text-gray-400">({personas.length}/{maxPersonas}{paquete ? "" : " — elige un paquete para ver los cupos"}; el primero es el encargado)</span></p>
            {errores.personas && <p className="text-xs text-red-600">{errores.personas}</p>}
            {personas.map((p, i) => {
              const er = (c: string) => errores[`p${i}.${c}`];
              return (
                <div key={i} className="border border-gray-100 rounded-xl p-3 relative">
                  <p className="text-xs font-bold text-[#449D3A] mb-2">{i === 0 ? "Encargado" : `Participante ${i + 1}`}</p>
                  <div className="grid sm:grid-cols-2 gap-2">
                    <Campo label="Nombres" error={er("nombres")}><input className={cls(er("nombres"))} maxLength={65} value={p.nombres} onChange={(e) => setP(i, "nombres", soloNombre(e.target.value))} /></Campo>
                    <Campo label="Apellido paterno" error={er("apellidoPaterno")}><input className={cls(er("apellidoPaterno"))} maxLength={65} value={p.apellidoPaterno} onChange={(e) => setP(i, "apellidoPaterno", soloNombre(e.target.value))} /></Campo>
                    <Campo label="Apellido materno" opcional error={er("apellidoMaterno")}><input className={cls(er("apellidoMaterno"))} maxLength={65} value={p.apellidoMaterno} onChange={(e) => setP(i, "apellidoMaterno", soloNombre(e.target.value))} /></Campo>
                    <Campo label="Cargo" error={er("cargo")}><input className={cls(er("cargo"))} maxLength={LIMITES_ALTA.cargo} value={p.cargo} onChange={(e) => setP(i, "cargo", textoLibre(e.target.value))} placeholder="Ej: Gerente comercial" /></Campo>
                    <Campo label="Correo" error={er("correo")}><input className={cls(er("correo"))} type="email" maxLength={LIMITES_ALTA.correo} value={p.correo} onChange={(e) => setP(i, "correo", sinEspacios(e.target.value))} /></Campo>
                    <Campo label="Teléfono" error={er("telefono")}><TelefonoInput value={p.telefono} onChange={(v) => setP(i, "telefono", v)} dialDefecto={dial} className={cls(er("telefono"))} /></Campo>
                  </div>
                  {i > 0 && <button type="button" onClick={() => { setPersonas((prev) => prev.filter((_, j) => j !== i)); setErrores({}); }} className="absolute -top-2 -right-2 bg-white border border-gray-200 rounded-full p-1" aria-label="Quitar"><Trash2 className="w-3.5 h-3.5 text-red-500" /></button>}
                </div>
              );
            })}
            {paquete && personas.length < maxPersonas && <button type="button" onClick={() => setPersonas((prev) => [...prev, personaAltaVacia()])} className="text-sm font-bold text-[#449D3A] flex items-center gap-1"><Plus className="w-4 h-4" />Agregar participante</button>}
          </section>
        </div>
        {error && <p className="mx-5 mb-0 mt-3 text-sm text-red-600 bg-red-50 border border-red-100 rounded-lg px-3 py-2 flex items-start gap-2"><AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />{error}</p>}
        <div className="p-5 border-t border-gray-100 flex justify-end gap-2 mt-3">
          <button onClick={cerrar} className="px-4 py-2 rounded-lg border border-gray-200 text-sm font-semibold text-gray-600">Cancelar</button>
          <button onClick={guardar} disabled={enviando} className="px-5 py-2 rounded-lg bg-[#449D3A] text-white text-sm font-bold disabled:opacity-50">{enviando ? "Creando…" : "Crear y habilitar"}</button>
        </div>
      </div>
    </div>
  );
}
