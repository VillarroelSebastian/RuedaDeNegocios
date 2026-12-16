"use client";

// "¿Ya fuiste parte de una edición anterior?"
// Reinscripción rápida: el sistema busca el correo en ediciones anteriores,
// lo verifica con un código, y la persona solo elige un paquete de esta
// edición, confirma quién asiste (el encargado anterior u otro) y paga.
// Los datos de la empresa no se vuelven a escribir.

import React, { useEffect, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import {
  Mail, KeyRound, Package, Users, CreditCard, CheckCircle2, ChevronLeft, Building2,
  Upload, FileText, Plus, Trash2, Crown, RefreshCw,
} from "lucide-react";
import Modal, { useModal } from "@/components/ui/Modal";
import ImagenLightbox from "@/components/ui/ImagenLightbox";
import TelefonoInput from "@/components/TelefonoInput";
import AvisoInscripcionCerrada, { estadoInscripcion } from "@/components/AvisoInscripcionCerrada";
import { correoValido, validarNombrePersona, sinEspacios, soloNombre, textoLibre, REGEX_TEXTO_LIBRE, validarCargo } from "@/lib/validaciones";
import { validarTelefonoCompleto } from "@/lib/telefono";

const API = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3334";

type Paso = "correo" | "codigo" | "paquete" | "personas" | "pago" | "listo";
type Persona = {
  clave: string; incluir: boolean; nueva: boolean; esResponsable: boolean;
  nombres: string; apellidoPaterno: string; apellidoMaterno: string;
  cargo: string; correo: string; telefono: string;
};
type Datos = {
  token: string; tipo: "EMPRESA" | "FORO";
  edicionAnterior: { nombre: string; edicion: string };
  empresa: { nombre: string; rubro: string; codigo: string | null; correoCorporativo: string; telefonoWhatsapp: string; ciudad: string | null; pais: string | null; urlFotoPerfil: string | null };
  participantes: Omit<Persona, "clave" | "incluir" | "nueva">[];
};

const PASOS: { id: Paso; label: string; Icon: any }[] = [
  { id: "correo", label: "Correo", Icon: Mail },
  { id: "codigo", label: "Código", Icon: KeyRound },
  { id: "paquete", label: "Paquete", Icon: Package },
  { id: "personas", label: "Personas", Icon: Users },
  { id: "pago", label: "Pago", Icon: CreditCard },
];

const input = "w-full px-4 py-3 border border-gray-200 rounded-xl text-sm focus:outline-none focus:border-[#449D3A] bg-white";
const personaVacia = (): Persona => ({
  clave: Math.random().toString(36).slice(2), incluir: true, nueva: true, esResponsable: false,
  nombres: "", apellidoPaterno: "", apellidoMaterno: "", cargo: "", correo: "", telefono: "",
});

export default function ReinscripcionPage() {
  const { modal, generation, showModal, closeModal } = useModal();
  const [evento, setEvento] = useState<any>(null);
  const [cargando, setCargando] = useState(true);
  const [paso, setPaso] = useState<Paso>("correo");
  const [cambiandoEncargado, setCambiandoEncargado] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const ocupadoRef = useRef(false);

  const [correo, setCorreo] = useState("");
  const [codigo, setCodigo] = useState("");
  const [esperaReenvio, setEsperaReenvio] = useState(0);
  const [datos, setDatos] = useState<Datos | null>(null);
  const [paquetes, setPaquetes] = useState<any[]>([]);
  const [paqueteId, setPaqueteId] = useState<number | null>(null);
  const [personas, setPersonas] = useState<Persona[]>([]);
  const [profesion, setProfesion] = useState("");
  const [institucion, setInstitucion] = useState("");
  const [urlComprobante, setUrlComprobante] = useState("");
  const [subiendo, setSubiendo] = useState(false);
  const [resultado, setResultado] = useState<any>(null);

  useEffect(() => {
    fetch(`${API}/public/evento`).then((r) => (r.ok ? r.json() : null)).catch(() => null)
      .then((ev) => { if (ev?.id) setEvento(ev); })
      .finally(() => setCargando(false));
  }, []);

  useEffect(() => {
    if (esperaReenvio <= 0) return;
    const t = setTimeout(() => setEsperaReenvio((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [esperaReenvio]);

  const paquete = paquetes.find((p) => p.id === paqueteId) ?? null;
  const cupos = Number(paquete?.credencialesIncluidas ?? 1);
  const esForo = datos?.tipo === "FORO";
  const incluidas = personas.filter((p) => p.incluir);

  // Llamada con guardia contra doble clic y errores del servidor en modal.
  const llamar = async <T,>(fn: () => Promise<T>): Promise<T | null> => {
    if (ocupadoRef.current) return null;
    ocupadoRef.current = true; setOcupado(true);
    try { return await fn(); }
    catch (e: any) { showModal("error", "No se pudo continuar", e?.message || "Ocurrió un error. Intenta de nuevo."); return null; }
    finally { ocupadoRef.current = false; setOcupado(false); }
  };
  const post = async (ruta: string, body: any) => {
    const res = await fetch(`${API}${ruta}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new Error(Array.isArray(data?.message) ? data.message.join("\n") : data?.message || "Ocurrió un error.");
    return data;
  };

  /* ── Paso 1: pedir código ─────────────────────────────────── */
  const pedirCodigo = () => {
    if (!correoValido(correo)) return showModal("warning", "Correo no válido", "Escribe el correo corporativo de la empresa (por ejemplo contacto@empresa.com).");
    return llamar(async () => {
      await post("/public/reinscripcion/codigo", { correo });
      setCodigo(""); setEsperaReenvio(60); setPaso("codigo");
    });
  };

  /* ── Paso 2: verificar código ─────────────────────────────── */
  const verificar = () => {
    if (!/^\d{6}$/.test(codigo)) return showModal("warning", "Código incompleto", "El código tiene 6 números. Revisa tu correo (también la carpeta de spam).");
    return llamar(async () => {
      const d: Datos = await post("/public/reinscripcion/verificar", { correo, codigo });
      const lista = await fetch(`${API}/public/paquetes?tipo=${d.tipo}`).then((r) => (r.ok ? r.json() : [])).catch(() => []);
      setDatos(d);
      setPaquetes(Array.isArray(lista) ? lista : []);
      setPaqueteId(Array.isArray(lista) && lista.length ? lista[0].id : null);
      const previas = d.participantes.map((p) => ({ ...p, apellidoMaterno: p.apellidoMaterno || "", clave: Math.random().toString(36).slice(2), incluir: true, nueva: false }));
      setPersonas(previas.length ? previas : [{ ...personaVacia(), esResponsable: true }]);
      if (d.tipo === "FORO") {
        setProfesion(previas[0]?.cargo ?? "");
        setInstitucion(d.empresa.nombre ?? "");
      }
      setPaso("paquete");
    });
  };

  /* ── Paso 3 → 4: al elegir paquete se ajustan los cupos ───── */
  const confirmarPaquete = () => {
    if (!paquete) return showModal("warning", "Elige un paquete", "Selecciona el paquete de esta edición que quieres contratar.");
    if (!esForo) {
      // Si el paquete nuevo tiene menos cupos, se desmarcan los últimos
      // (manteniendo al encargado) para que elija a quién llevar.
      setPersonas((prev) => {
        let usados = 0;
        const ordenadas = [...prev].sort((a, b) => Number(b.esResponsable) - Number(a.esResponsable));
        const quedan = new Set(ordenadas.filter((p) => p.incluir && usados++ < cupos).map((p) => p.clave));
        return prev.map((p) => ({ ...p, incluir: quedan.has(p.clave) }));
      });
    }
    setPaso("personas");
  };

  const actualizar = (clave: string, cambios: Partial<Persona>) =>
    setPersonas((prev) => prev.map((p) => (p.clave === clave ? { ...p, ...cambios } : p)));
  const marcarEncargado = (clave: string) =>
    setPersonas((prev) => prev.map((p) => ({ ...p, esResponsable: p.clave === clave, incluir: p.clave === clave ? true : p.incluir })));
  // "Cambiar encargado": el anterior sale de la lista (no se usa su correo) y
  // queda como encargado otra persona de la edición anterior o una nueva.
  const cambiarEncargado = (clave: string | null) => {
    setPersonas((prev) => {
      const anterior = prev.find((p) => p.esResponsable);
      let lista = prev
        .filter((p) => !(anterior?.nueva && p.clave === anterior.clave))
        .map((p) => (p.esResponsable ? { ...p, esResponsable: false, incluir: false } : p));
      lista = clave
        ? lista.map((p) => (p.clave === clave ? { ...p, esResponsable: true, incluir: true } : p))
        : [{ ...personaVacia(), esResponsable: true }, ...lista];
      return lista;
    });
    setCambiandoEncargado(false);
  };
  const alternarIncluir = (p: Persona) => {
    if (!p.incluir && incluidas.length >= cupos)
      return showModal("warning", "Sin cupos libres", `Tu paquete incluye ${cupos} credencial(es). Quita a alguien o elige un paquete con más cupos.`);
    if (p.incluir && p.esResponsable)
      return showModal("warning", "Es el encargado", "El encargado siempre asiste. Si esta vez será otra persona, usa \"Cambiar encargado\".");
    actualizar(p.clave, { incluir: !p.incluir });
  };
  const agregarPersona = () => {
    if (incluidas.length >= cupos)
      return showModal("warning", "Sin cupos libres", `Tu paquete incluye ${cupos} credencial(es). Para registrar a alguien nuevo quita a otra persona o elige un paquete mayor.`);
    setPersonas((prev) => [...prev, personaVacia()]);
  };

  const validarPersonas = (): string | null => {
    if (esForo) {
      const p = personas[0];
      return validarNombrePersona(p.nombres, "Tus nombres")
        || validarNombrePersona(p.apellidoPaterno, "Tu apellido paterno")
        || (p.apellidoMaterno.trim() ? validarNombrePersona(p.apellidoMaterno, "Tu apellido materno") : null)
        || validarTelefonoCompleto(p.telefono, "Tu teléfono")
        || validarCargo(profesion, "La profesión u ocupación", false)
        || validarCargo(institucion, "La institución u organización", true, 55);
    }
    if (incluidas.length === 0) return "Selecciona al menos al encargado de la empresa.";
    if (incluidas.length > cupos) return `Tu paquete incluye ${cupos} credencial(es) y seleccionaste ${incluidas.length} personas.`;
    if (incluidas.filter((p) => p.esResponsable).length !== 1) return "Marca a una de las personas seleccionadas como encargada.";
    const correos = new Set<string>();
    const telefonos = new Set<string>();
    for (const [i, p] of incluidas.entries()) {
      const quien = p.nombres.trim() || `la persona ${i + 1}`;
      const err = validarNombrePersona(p.nombres, `Los nombres de ${quien}`)
        || validarNombrePersona(p.apellidoPaterno, `El apellido paterno de ${quien}`)
        || (p.apellidoMaterno.trim() ? validarNombrePersona(p.apellidoMaterno, `El apellido materno de ${quien}`) : null)
        || validarCargo(p.cargo, `El cargo de ${quien}`)
        || (!correoValido(p.correo) ? `El correo de ${quien} no es válido.` : null)
        || validarTelefonoCompleto(p.telefono, `El teléfono de ${quien}`);
      if (err) return err;
      const c = p.correo.trim().toLowerCase();
      // Un correo por registro: el corporativo (con el que se verificó) no puede ser de una persona.
      if (c === correo.trim().toLowerCase()) return `El correo de ${quien} es el correo corporativo de la empresa y cada persona necesita su propio correo. Quítala de la lista y agrégala como persona nueva con su correo personal.`;
      if (correos.has(c)) return `El correo ${c} está repetido.`;
      correos.add(c);
      const t = p.telefono.replace(/\D/g, '');
      if (telefonos.has(t)) return `El teléfono de ${quien} está repetido en otra persona.`;
      telefonos.add(t);
    }
    return null;
  };
  const confirmarPersonas = () => {
    const err = validarPersonas();
    if (err) return showModal("warning", "Revisa los datos", err);
    setPaso("pago");
  };

  /* ── Paso 5: comprobante y envío ──────────────────────────── */
  const subirComprobante = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) return showModal("error", "Archivo muy grande", "El archivo no debe superar los 10 MB.");
    setSubiendo(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch(`${API}/public/imagenes/upload`, { method: "POST", body: fd });
      const data = await res.json();
      if (!res.ok || !data.url) throw new Error(data?.message || "No se pudo guardar el archivo.");
      setUrlComprobante(data.url);
    } catch (error: any) {
      showModal("error", "Error al subir", error?.message || "No se pudo subir el comprobante.");
    } finally { setSubiendo(false); }
  };

  const enviar = () => {
    if (!urlComprobante) return showModal("warning", "Falta el comprobante", "Sube el comprobante de pago del paquete para completar la inscripción.");
    if (!datos || !paquete) return;
    return llamar(async () => {
      if (esForo) {
        const p = personas[0];
        await post("/public/registro-foro", {
          nombres: p.nombres.trim(),
          apellidoPaterno: `${p.apellidoPaterno} ${p.apellidoMaterno}`.replace(/\s+/g, " ").trim(),
          correo, telefono: p.telefono.trim(), profesion: profesion.trim(), institucion: institucion.trim(),
          paquete_id: paquete.id, comprobante: { urlComprobante },
        });
        setResultado({ foro: true });
      } else {
        const r = await post("/public/reinscripcion", {
          token: datos.token, paquete_id: paquete.id, comprobante: { urlComprobante },
          participantes: incluidas.map((p) => ({
            nombres: p.nombres.trim(), apellidoPaterno: p.apellidoPaterno.trim(), apellidoMaterno: p.apellidoMaterno.trim(),
            cargo: p.cargo.trim(), correo: p.correo.trim().toLowerCase(), telefono: p.telefono.trim(), esResponsable: p.esResponsable,
          })),
        });
        setResultado(r);
      }
      setPaso("listo");
      window.scrollTo(0, 0);
    });
  };

  /* ── Render ───────────────────────────────────────────────── */
  if (cargando) {
    return <div className="min-h-screen flex items-center justify-center"><div className="w-10 h-10 border-4 border-[#449D3A] border-t-transparent rounded-full animate-spin" /></div>;
  }
  if (!evento) {
    return <div className="min-h-screen flex items-center justify-center p-6 text-center text-gray-600">No hay un evento activo en este momento.</div>;
  }
  if (!estadoInscripcion(evento).abierta) return <AvisoInscripcionCerrada evento={evento} />;

  const indicePaso = PASOS.findIndex((p) => p.id === paso);

  return (
    <div className="min-h-screen bg-[#F9FAFB] flex flex-col">
      <Modal isOpen={modal.isOpen} onClose={closeModal} type={modal.type} title={modal.title} message={modal.message} onConfirm={modal.onConfirm} generation={generation} />
      <header className="w-full bg-white flex items-center justify-between px-4 sm:px-8 py-4 border-b border-gray-100 shadow-sm">
        <Link href="/" aria-label="Volver a la página principal" className="relative block h-10 w-40 sm:h-12 sm:w-48">
          <Image src="/assets/iconos/logo.png" alt="Logo" fill sizes="192px" className="object-contain object-left" priority />
        </Link>
        <Link href="/auth/login" className="text-sm font-semibold text-[#449D3A] hover:text-[#367d2e]">Iniciar sesión</Link>
      </header>

      <main className="flex-1 w-full max-w-3xl mx-auto px-4 py-8 sm:py-10">
        {paso !== "listo" && (
          <>
            <h1 className="text-2xl font-extrabold text-gray-900">¿Ya fuiste parte de una edición anterior?</h1>
            <p className="text-sm text-gray-500 mt-1 mb-6">
              Inscríbete en <strong>{evento.nombre}</strong> sin volver a llenar los datos de tu empresa: solo elige tu paquete, confirma quién asiste y paga.
            </p>
            <ol className="flex items-center gap-1 sm:gap-2 mb-8 overflow-x-auto">
              {PASOS.map((p, i) => (
                <li key={p.id} className="flex items-center gap-1 sm:gap-2 shrink-0">
                  <span className={`flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-xs font-bold ${i < indicePaso ? "bg-green-100 text-[#2f7a27]" : i === indicePaso ? "bg-[#449D3A] text-white" : "bg-gray-100 text-gray-400"}`}>
                    <p.Icon className="w-3.5 h-3.5" /> <span className="hidden sm:inline">{p.label}</span>
                  </span>
                  {i < PASOS.length - 1 && <span className="w-3 sm:w-6 h-px bg-gray-200" />}
                </li>
              ))}
            </ol>
          </>
        )}

        {/* Resumen de la participación anterior */}
        {datos && paso !== "listo" && (
          <div className="mb-6 flex items-center gap-4 rounded-2xl border border-green-200 bg-white p-4">
            {datos.empresa.urlFotoPerfil && !esForo ? (
              <ImagenLightbox src={datos.empresa.urlFotoPerfil} alt={datos.empresa.nombre} className="w-14 h-14 rounded-xl border border-gray-100 bg-white shrink-0" />
            ) : (
              <div className="w-14 h-14 rounded-xl bg-green-50 flex items-center justify-center shrink-0"><Building2 className="w-6 h-6 text-[#449D3A]" /></div>
            )}
            <div className="min-w-0">
              <p className="font-extrabold text-gray-900 truncate">{esForo ? `${personas[0]?.nombres ?? ""} ${personas[0]?.apellidoPaterno ?? ""}`.trim() : datos.empresa.nombre}</p>
              <p className="text-xs text-gray-500">
                {esForo ? "Foro · Personal" : [datos.empresa.rubro, [datos.empresa.ciudad, datos.empresa.pais].filter(Boolean).join(", ")].filter(Boolean).join(" · ")}
              </p>
              <p className="text-xs text-[#2f7a27] font-semibold mt-0.5">Participó en {datos.edicionAnterior.nombre}{datos.edicionAnterior.edicion ? ` (${datos.edicionAnterior.edicion})` : ""}</p>
            </div>
          </div>
        )}

        {paso === "correo" && (
          <section className="bg-white rounded-2xl border border-gray-100 p-6 shadow-sm">
            <label className="block text-sm font-semibold text-gray-700 mb-1.5">Correo corporativo de la empresa *</label>
            <div className="relative">
              <Mail className="absolute left-3.5 top-3.5 w-4 h-4 text-gray-400" />
              <input value={correo} onChange={(e) => setCorreo(sinEspacios(e.target.value).toLowerCase())} type="email" maxLength={105} autoComplete="email"
                onKeyDown={(e) => { if (e.key === "Enter") pedirCodigo(); }}
                className={`${input} pl-10`} placeholder="contacto@empresa.com" />
            </div>
            <p className="text-xs text-gray-400 mt-2">Usa el correo corporativo con el que la empresa se registró antes: ahí llegarán el código y todos los avisos de la inscripción. Si participaste en el Foro, usa tu correo de inscripción.</p>
            <button onClick={pedirCodigo} disabled={ocupado}
              className="mt-6 w-full bg-[#449D3A] text-white font-semibold py-3.5 rounded-xl hover:bg-[#367d2e] disabled:opacity-60">
              {ocupado ? "Buscando..." : "Buscar mi participación"}
            </button>
          </section>
        )}

        {paso === "codigo" && (
          <section className="bg-white rounded-2xl border border-gray-100 p-6 shadow-sm">
            <p className="text-sm text-gray-600 mb-4">Enviamos un código de 6 números a <strong>{correo}</strong>. Vence en 10 minutos.</p>
            <label className="block text-sm font-semibold text-gray-700 mb-1.5">Código de verificación *</label>
            <input value={codigo} onChange={(e) => setCodigo(e.target.value.replace(/\D/g, "").slice(0, 6))} inputMode="numeric" autoComplete="one-time-code"
              onKeyDown={(e) => { if (e.key === "Enter") verificar(); }}
              className={`${input} text-center text-2xl tracking-[0.5em] font-bold`} placeholder="••••••" />
            <div className="flex items-center justify-between mt-3 text-sm">
              <button onClick={() => setPaso("correo")} className="text-gray-500 hover:text-gray-800">Cambiar correo</button>
              <button onClick={pedirCodigo} disabled={esperaReenvio > 0 || ocupado}
                className="inline-flex items-center gap-1 font-semibold text-[#449D3A] disabled:text-gray-400">
                <RefreshCw className="w-3.5 h-3.5" /> {esperaReenvio > 0 ? `Reenviar en ${esperaReenvio}s` : "Reenviar código"}
              </button>
            </div>
            <button onClick={verificar} disabled={ocupado}
              className="mt-6 w-full bg-[#449D3A] text-white font-semibold py-3.5 rounded-xl hover:bg-[#367d2e] disabled:opacity-60">
              {ocupado ? "Verificando..." : "Verificar código"}
            </button>
          </section>
        )}

        {paso === "paquete" && (
          <section>
            <h2 className="text-lg font-extrabold text-gray-900 mb-1">Elige tu paquete para esta edición</h2>
            <p className="text-sm text-gray-500 mb-4">Los paquetes y precios son los de {evento.nombre}.</p>
            {paquetes.length === 0 ? (
              <p className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">Esta edición todavía no tiene paquetes disponibles. Vuelve a intentarlo más adelante.</p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {paquetes.map((p) => {
                  const beneficios = String(p.contenido ?? "").split("\n").filter(Boolean);
                  const activo = p.id === paqueteId;
                  return (
                    <button key={p.id} onClick={() => setPaqueteId(p.id)}
                      className={`text-left rounded-2xl border-2 p-5 bg-white transition-colors ${activo ? "border-[#449D3A] ring-2 ring-green-100" : "border-gray-100 hover:border-green-300"}`}>
                      <div className="flex items-start justify-between gap-2">
                        <p className="font-extrabold text-gray-900">{p.nombre}</p>
                        <p className="font-extrabold text-[#2f7a27] whitespace-nowrap">Bs. {Number(p.costo).toLocaleString("es-BO")}</p>
                      </div>
                      <p className="text-xs text-gray-500 mt-1">{p.credencialesIncluidas} credencial(es) · {String(p.tipoParticipacion ?? "PRESENCIAL").toLowerCase()}</p>
                      {p.descripcion && <p className="text-xs text-gray-500 mt-2">{p.descripcion}</p>}
                      {beneficios.length > 0 && (
                        <ul className="mt-2 space-y-1">{beneficios.slice(0, 6).map((b, i) => <li key={i} className="text-xs text-gray-600 flex gap-1.5"><CheckCircle2 className="w-3.5 h-3.5 text-[#449D3A] shrink-0 mt-px" />{b}</li>)}</ul>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
            <Navegacion onAtras={() => setPaso("codigo")} onSiguiente={confirmarPaquete} deshabilitado={!paquete} />
          </section>
        )}

        {paso === "personas" && (
          <section>
            {esForo ? (
              <div className="bg-white rounded-2xl border border-gray-100 p-6 shadow-sm space-y-4">
                <h2 className="text-lg font-extrabold text-gray-900">Confirma tus datos</h2>
                <CamposPersona p={personas[0]} correoFijo={correo} onCambio={(c) => actualizar(personas[0].clave, c)} sinCargo />
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-gray-600 mb-1">Profesión / ocupación</label>
                    <input value={profesion} onChange={(e) => setProfesion(textoLibre(e.target.value))} maxLength={55} className={input} />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-gray-600 mb-1">Institución *</label>
                    <input value={institucion} onChange={(e) => setInstitucion(textoLibre(e.target.value))} maxLength={55} className={input} />
                  </div>
                </div>
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-end justify-between gap-2 mb-4">
                  <div>
                    <h2 className="text-lg font-extrabold text-gray-900">¿Quiénes asistirán?</h2>
                    <p className="text-sm text-gray-500">Marca a las personas de la edición anterior que vuelven, corrige sus datos o registra a alguien nuevo.</p>
                  </div>
                  <span className={`rounded-full px-3 py-1 text-xs font-bold ${incluidas.length > cupos ? "bg-red-100 text-red-700" : "bg-green-100 text-[#2f7a27]"}`}>
                    {incluidas.length} de {cupos} credencial(es)
                  </span>
                </div>
                <div className="space-y-3">
                  {[...personas].sort((a, b) => Number(b.esResponsable) - Number(a.esResponsable)).map((p) => (
                    <div key={p.clave} className={`rounded-2xl border bg-white p-4 ${p.incluir ? "border-green-200" : "border-gray-100 opacity-70"}`}>
                      <div className="flex flex-wrap items-center gap-3 mb-3">
                        <label className="inline-flex items-center gap-2 text-sm font-bold text-gray-800 cursor-pointer">
                          <input type="checkbox" checked={p.incluir} onChange={() => alternarIncluir(p)} className="h-4 w-4 accent-[#449D3A]" />
                          {p.nueva ? "Persona nueva" : `${p.nombres} ${p.apellidoPaterno}`.trim() || "Participante"}
                        </label>
                        <button type="button" onClick={() => marcarEncargado(p.clave)}
                          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-bold ${p.esResponsable ? "bg-amber-100 text-amber-800" : "bg-gray-100 text-gray-500 hover:bg-gray-200"}`}>
                          <Crown className="w-3.5 h-3.5" /> {p.esResponsable ? "Encargado" : "Hacer encargado"}
                        </button>
                        {p.esResponsable && (
                          <button type="button" onClick={() => setCambiandoEncargado((v) => !v)}
                            className="inline-flex items-center gap-1 rounded-full border border-amber-300 px-2.5 py-1 text-xs font-bold text-amber-800 hover:bg-amber-50">
                            <RefreshCw className="w-3.5 h-3.5" /> Cambiar encargado
                          </button>
                        )}
                        {p.nueva && !p.esResponsable && (
                          <button type="button" onClick={() => setPersonas((prev) => prev.filter((x) => x.clave !== p.clave))}
                            className="ml-auto text-red-600 p-1" aria-label="Quitar persona"><Trash2 className="w-4 h-4" /></button>
                        )}
                      </div>
                      {p.esResponsable && cambiandoEncargado && (
                        <div className="mb-3 rounded-xl border border-amber-200 bg-amber-50 p-3">
                          <p className="text-xs font-semibold text-amber-900 mb-2">¿Quién será el encargado esta vez? {p.nueva ? "" : `${p.nombres} ${p.apellidoPaterno}`.trim() && `${p.nombres} ${p.apellidoPaterno} dejará de estar en la lista y su correo no se usará.`}</p>
                          <div className="flex flex-wrap gap-2">
                            {personas.filter((x) => !x.esResponsable && !x.nueva).map((x) => (
                              <button key={x.clave} type="button" onClick={() => cambiarEncargado(x.clave)}
                                className="rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-bold text-gray-800 hover:bg-amber-100">
                                {`${x.nombres} ${x.apellidoPaterno}`.trim() || "Participante"}
                              </button>
                            ))}
                            <button type="button" onClick={() => cambiarEncargado(null)}
                              className="inline-flex items-center gap-1 rounded-lg bg-[#449D3A] px-3 py-1.5 text-xs font-bold text-white hover:bg-[#367d2e]">
                              <Plus className="w-3.5 h-3.5" /> Registrar a una persona nueva como encargado
                            </button>
                          </div>
                        </div>
                      )}
                      {p.incluir && <CamposPersona p={p} onCambio={(c) => actualizar(p.clave, c)} />}
                    </div>
                  ))}
                </div>
                <button type="button" onClick={agregarPersona}
                  className="mt-3 inline-flex items-center gap-1.5 rounded-xl border border-dashed border-[#449D3A] px-4 py-2.5 text-sm font-bold text-[#449D3A] hover:bg-green-50">
                  <Plus className="w-4 h-4" /> Registrar a otra persona
                </button>
                <p className="text-xs text-gray-400 mt-2">Si necesitas más personas que los cupos de tu paquete, podrás pedir cupos adicionales cuando tu inscripción esté aprobada.</p>
              </>
            )}
            <Navegacion onAtras={() => setPaso("paquete")} onSiguiente={confirmarPersonas} />
          </section>
        )}

        {paso === "pago" && paquete && (
          <section className="bg-white rounded-2xl border border-gray-100 p-6 shadow-sm">
            <h2 className="text-lg font-extrabold text-gray-900 mb-1">Pago del paquete</h2>
            <p className="text-sm text-gray-500 mb-4">
              {paquete.nombre}: <span className="font-bold text-gray-800">Bs. {Number(paquete.costo).toLocaleString("es-BO")}</span>
              {!esForo && <> · {incluidas.length} persona(s)</>}. Paga con el QR y sube tu comprobante.
            </p>
            {paquete.urlQR ? (
              <div className="mb-5">
                <ImagenLightbox src={paquete.urlQR} alt="QR de pago" className="w-full max-w-[320px] mx-auto rounded-xl border border-gray-200 bg-white" imgClassName="!h-auto" />
                <p className="text-xs text-gray-400 text-center mt-2">Escanéalo con la app de tu banco o tócalo para ampliarlo.</p>
              </div>
            ) : (
              <p className="mb-5 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">Este paquete no tiene QR cargado; coordina el pago con el equipo del evento y sube el comprobante.</p>
            )}
            {urlComprobante ? (
              <div className="flex items-center gap-3 bg-green-50 border border-green-200 rounded-xl p-3">
                {urlComprobante.toLowerCase().includes(".pdf") ? (
                  <a href={urlComprobante} target="_blank" rel="noopener noreferrer" className="w-14 h-14 rounded-lg border border-green-200 bg-white flex items-center justify-center shrink-0"><FileText className="w-6 h-6 text-[#449D3A]" /></a>
                ) : (
                  <ImagenLightbox src={urlComprobante} alt="Comprobante" className="w-14 h-14 rounded-lg border border-green-200 bg-white shrink-0" />
                )}
                <p className="text-sm text-gray-700 flex-1">Comprobante cargado.</p>
                <label className="text-xs font-bold text-[#449D3A] cursor-pointer hover:underline">Cambiar<input type="file" accept="image/*,.pdf" className="hidden" onChange={subirComprobante} /></label>
              </div>
            ) : (
              <label className={`block w-full border-2 border-dashed rounded-xl p-6 text-center cursor-pointer ${subiendo ? "border-[#449D3A] bg-green-50" : "border-gray-200 hover:border-[#449D3A] hover:bg-green-50"}`}>
                <input type="file" accept="image/*,.pdf" className="hidden" onChange={subirComprobante} disabled={subiendo} />
                <Upload className={`w-6 h-6 mx-auto mb-2 ${subiendo ? "text-[#449D3A] animate-bounce" : "text-gray-400"}`} />
                <p className="text-sm font-semibold text-gray-600">{subiendo ? "Subiendo..." : "Haz clic para subir tu comprobante *"}</p>
              </label>
            )}
            <Navegacion onAtras={() => setPaso("personas")} onSiguiente={enviar} textoSiguiente={ocupado ? "Enviando..." : "Completar inscripción"} deshabilitado={ocupado || subiendo} />
          </section>
        )}

        {paso === "listo" && (
          <section className="text-center py-10">
            <div className="w-16 h-16 bg-green-50 rounded-full flex items-center justify-center mx-auto mb-5"><CheckCircle2 className="w-8 h-8 text-[#449D3A]" /></div>
            <h2 className="text-xl font-extrabold text-gray-900 mb-2">¡Inscripción recibida!</h2>
            <p className="text-sm text-gray-500 max-w-md mx-auto mb-6">
              Verificaremos tu comprobante y avisaremos al correo corporativo y al encargado cuando la inscripción esté aprobada. Si ya tenías cuenta, seguirás usando tu misma contraseña.
            </p>
            <div className="flex flex-col sm:flex-row gap-3 justify-center">
              {resultado?.empresaeventoId && resultado?.seguimientoToken && (
                <Link href={`/seguimiento?ee=${resultado.empresaeventoId}&t=${resultado.seguimientoToken}`}
                  className="inline-flex justify-center rounded-xl border border-gray-200 bg-white px-6 py-3 font-semibold text-gray-700 hover:bg-gray-50">Ver estado de mi inscripción</Link>
              )}
              <Link href="/auth/login" className="inline-flex justify-center rounded-xl bg-[#449D3A] px-6 py-3 font-semibold text-white hover:bg-[#367d2e]">Ir a iniciar sesión</Link>
            </div>
          </section>
        )}

        {paso === "correo" && (
          <div className="mt-6 text-center text-sm text-gray-500">
            ¿Es tu primera vez? <Link href="/registro" className="font-semibold text-[#449D3A]">Regístrate al evento</Link>
            <span className="mx-2">·</span>
            <Link href="/auth/login" className="inline-flex items-center gap-1 font-semibold text-gray-500 hover:text-[#449D3A]"><ChevronLeft className="w-4 h-4" /> Volver</Link>
          </div>
        )}
      </main>
    </div>
  );
}

function Navegacion({ onAtras, onSiguiente, textoSiguiente = "Continuar", deshabilitado }: {
  onAtras: () => void; onSiguiente: () => void; textoSiguiente?: string; deshabilitado?: boolean;
}) {
  return (
    <div className="mt-8 flex gap-3">
      <button onClick={onAtras} className="flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-gray-200 bg-white py-3.5 text-sm font-semibold text-gray-600 hover:bg-gray-50">
        <ChevronLeft className="w-4 h-4" /> Atrás
      </button>
      <button onClick={onSiguiente} disabled={deshabilitado}
        className="flex-[2] bg-[#449D3A] text-white font-semibold py-3.5 rounded-xl hover:bg-[#367d2e] disabled:opacity-60">
        {textoSiguiente}
      </button>
    </div>
  );
}

function CamposPersona({ p, onCambio, correoFijo, sinCargo }: {
  p: Persona; onCambio: (c: Partial<Persona>) => void; correoFijo?: string; sinCargo?: boolean;
}) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
      <div>
        <label className="block text-xs font-semibold text-gray-600 mb-1">Nombres *</label>
        <input value={p.nombres} onChange={(e) => onCambio({ nombres: soloNombre(e.target.value) })} maxLength={65} className={input} />
      </div>
      <div>
        <label className="block text-xs font-semibold text-gray-600 mb-1">Apellido paterno *</label>
        <input value={p.apellidoPaterno} onChange={(e) => onCambio({ apellidoPaterno: soloNombre(e.target.value) })} maxLength={65} className={input} />
      </div>
      <div>
        <label className="block text-xs font-semibold text-gray-600 mb-1">Apellido materno</label>
        <input value={p.apellidoMaterno} onChange={(e) => onCambio({ apellidoMaterno: soloNombre(e.target.value) })} maxLength={65} className={input} />
      </div>
      {!sinCargo && (
        <div>
          <label className="block text-xs font-semibold text-gray-600 mb-1">Cargo *</label>
          <input value={p.cargo} onChange={(e) => onCambio({ cargo: textoLibre(e.target.value) })} maxLength={55} className={input} />
        </div>
      )}
      <div>
        <label className="block text-xs font-semibold text-gray-600 mb-1">Correo *</label>
        <input value={correoFijo ?? p.correo} disabled={Boolean(correoFijo) || !p.nueva} type="email" maxLength={105}
          onChange={(e) => onCambio({ correo: sinEspacios(e.target.value).toLowerCase() })}
          className={`${input} disabled:bg-gray-50 disabled:text-gray-500`} />
      </div>
      <div className={sinCargo ? "sm:col-span-2" : ""}>
        <label className="block text-xs font-semibold text-gray-600 mb-1">Teléfono *</label>
        <TelefonoInput value={p.telefono} onChange={(v) => onCambio({ telefono: v })} className="px-3 py-3 border border-gray-200 rounded-xl text-sm focus:outline-none focus:border-[#449D3A]" />
      </div>
    </div>
  );
}
