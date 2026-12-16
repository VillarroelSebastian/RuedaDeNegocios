"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";
import { useRouter } from "next/navigation";
import {
  User, Building2, Save, AlertCircle, CheckCircle2, Edit3,
  Users, UserPlus, UserX, CreditCard, AlertTriangle,
  KeyRound, Shield, X, Upload, FileText, Download, Camera, Eye, EyeOff,
} from "lucide-react";
import ImagenLightbox from "@/components/ui/ImagenLightbox";
import { LIMITES, validarNombreEmpresa, validarNombrePersona, validarTelefono } from "@/lib/validaciones";
import { RUBROS } from "@/lib/rubros";
import EliminarCuenta from "@/components/EliminarCuenta";
import TelefonoInput from "@/components/TelefonoInput";
import { soloNombre, sinEspacios, textoLibre, validarCargo } from "@/lib/validaciones";

import { normalizarSitioWeb } from '@/lib/validarAltaEmpresa';
import { errorTexto } from '@/lib/validarTexto';
const API = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3334";

// ─── Helpers ──────────────────────────────────────────────────────────────────

function estadoPagoBadge(estado: string) {
  const map: Record<string, { cls: string; label: string }> = {
    PENDIENTE:  { cls: "bg-amber-100 text-amber-700",  label: "Pendiente" },
    COMPLETADO: { cls: "bg-green-100 text-green-700",  label: "Aprobado" },
    RECHAZADO:  { cls: "bg-red-100 text-red-700",      label: "Rechazado" },
    OBSERVADO:  { cls: "bg-orange-100 text-orange-700",label: "Observado" },
  };
  const { cls, label } = map[estado] ?? map.PENDIENTE;
  return <span className={`text-xs font-bold px-2.5 py-1 rounded-full ${cls}`}>{label}</span>;
}

// ─── Modal: Agregar participante ──────────────────────────────────────────────

function AgregarParticipanteModal({ eeId, euEncargadoId, slotsDisponibles, maxPermitidos, slotsUsados, onClose, onOk }: any) {
  const [form, setForm] = useState({ nombres: "", apellidoPaterno: "", correo: "", telefono: "", cargo: "" });
  const [enviando, setEnviando] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const enviandoRef = useRef(false);

  const submit = async () => {
    if (enviandoRef.current) return;
    setErr(null);
    const errNom = validarNombrePersona(form.nombres, "El nombre");
    if (errNom) { setErr(errNom); return; }
    const errApe = validarNombrePersona(form.apellidoPaterno, "El apellido paterno");
    if (errApe) { setErr(errApe); return; }
    if (!form.correo.trim()) { setErr("El correo es requerido."); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.correo.trim())) {
      setErr("El correo electrónico no es válido");
      return;
    }
    const errTel = validarTelefono(form.telefono);
    if (errTel) { setErr(errTel); return; }
    const errCargo = validarCargo(form.cargo);
    if (errCargo) { setErr(errCargo); return; }
    enviandoRef.current = true;
    setEnviando(true);
    try {
      const res = await fetch(`${API}/empresa/participantes`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ eeId, euEncargadoId, ...form }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.message);
      onOk(`Participante agregado. Credenciales generadas para ${form.correo}`);
    } catch (e: any) {
      setErr(e.message);
    } finally {
      enviandoRef.current = false;
      setEnviando(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md p-6 space-y-4">
        <h3 className="font-extrabold text-gray-900">Agregar participante</h3>
        <p className="text-xs text-gray-500">
          Cupos disponibles: <span className="font-bold text-[#449D3A]">{slotsDisponibles}</span> · {slotsUsados} en uso de {slotsUsados + slotsDisponibles} pagados
        </p>
        {[
          { label: "Nombres *",             key: "nombres",         type: "text", required: true },
          { label: "Apellido paterno *",     key: "apellidoPaterno", type: "text", required: true },
          { label: "Correo electrónico *",   key: "correo",          type: "email", required: true },
          { label: "Teléfono *",             key: "telefono",        type: "tel", required: true },
          { label: "Cargo *",                key: "cargo",           type: "text", required: true },
        ].map(({ label, key, type, required }) => (
          <div key={key}>
            <label className="text-xs font-bold text-gray-500 uppercase tracking-wider mb-1 block">{label}</label>
            {key === "telefono" ? (
              <TelefonoInput value={(form as any)[key]} onChange={(v) => setForm((f) => ({ ...f, telefono: v }))}
                className="border border-gray-200 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#449D3A]/30 focus:border-[#449D3A]" />
            ) : (
              <input
                type={type}
                required={required}
                value={(form as any)[key]}
                maxLength={key === "correo" ? 105 : key === "cargo" ? 55 : 105}
                onChange={(e) => setForm((f) => ({
                  ...f,
                  [key]: key === "nombres" || key === "apellidoPaterno" ? soloNombre(e.target.value)
                    : key === "correo" ? sinEspacios(e.target.value).toLowerCase()
                    : key === "cargo" ? textoLibre(e.target.value) : e.target.value,
                }))}
                className="w-full border border-gray-200 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#449D3A]/30 focus:border-[#449D3A]"
              />
            )}
          </div>
        ))}
        {err && (
          <div className="flex items-center gap-2 bg-red-50 text-red-700 rounded-xl p-3 text-sm">
            <AlertCircle className="w-4 h-4 shrink-0" />{err}
          </div>
        )}
        <div className="flex gap-3">
          <button onClick={onClose} className="flex-1 py-2.5 rounded-xl border border-gray-200 text-sm font-bold text-gray-600 hover:bg-gray-50">Cancelar</button>
          <button onClick={submit} disabled={enviando} className="flex-1 py-2.5 rounded-xl bg-[#449D3A] hover:bg-[#3a8531] text-white text-sm font-bold disabled:opacity-50">
            {enviando ? "Agregando..." : "Agregar participante"}
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── Modal: Pago adicional ────────────────────────────────────────────────────

function PagoAdicionalModal({ eeId, euEncargadoId, maxPermitidos, slotsPagados, onClose, onOk }: any) {
  const [cantidad, setCantidad] = useState(1);
  const [urlComprobante, setUrlComprobante] = useState("");
  const [uploading, setUploading] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const enviandoRef = useRef(false);
  const [qrPago, setQrPago] = useState<string | null>(null);
  const [montoCalculado, setMontoCalculado] = useState<number>(0);

  const maxAdicionales = maxPermitidos - slotsPagados;

  useEffect(() => {
    fetch(`${API}/empresa/pagos-adicionales/qr?eeId=${eeId}&cantidad=${cantidad}`).then((r) => r.json()).then((d) => { setQrPago(d.urlQR || null); setMontoCalculado(Number(d.monto || 0)); }).catch(() => setQrPago(null));
  }, [eeId, cantidad]);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) { setErr("El archivo no debe superar 5 MB."); return; }
    setUploading(true); setErr(null); setPreviewUrl(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch(`${API}/public/imagenes/upload`, { method: "POST", body: fd });
      const data = await res.json();
      if (!data.url) throw new Error("No se obtuvo URL del archivo");
      setUrlComprobante(data.url);
      setPreviewUrl(data.url);
    } catch (e: any) {
      setErr(e.message || "Error al subir el comprobante");
    } finally {
      setUploading(false);
      e.target.value = "";
    }
  };

  const submit = async () => {
    if (enviandoRef.current) return;
    setErr(null);
    if (!urlComprobante.trim()) { setErr("Debes subir el comprobante de pago"); return; }
    if (cantidad < 1) { setErr("La cantidad debe ser al menos 1"); return; }
    enviandoRef.current = true;
    setEnviando(true);
    try {
      const res = await fetch(`${API}/empresa/pagos-adicionales`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ eeId, euEncargadoId, cantidadParticipantes: cantidad, urlComprobante }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.message);
      onOk("Solicitud de cupos adicionales enviada. Pendiente de aprobación por el administrador.");
    } catch (e: any) {
      setErr(e.message);
    } finally {
      enviandoRef.current = false;
      setEnviando(false);
    }
  };

  const isPdf = previewUrl && (previewUrl.includes(".pdf") || previewUrl.includes("/raw/upload/"));

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md p-6 space-y-4 max-h-[90vh] overflow-y-auto">
        <h3 className="font-extrabold text-gray-900">Solicitar cupos adicionales</h3>
        {maxAdicionales <= 0 ? (
          <>
            <div className="bg-amber-50 text-amber-700 rounded-xl p-4 text-sm">
              El organizador todavía no habilitó la compra de cupos adicionales. Escríbele al equipo del evento si necesitas más participantes.
            </div>
            <button onClick={onClose} className="w-full py-2.5 rounded-xl border border-gray-200 text-sm font-bold text-gray-600 hover:bg-gray-50">Cerrar</button>
          </>
        ) : (
          <>
            <p className="text-xs text-gray-500">
              Cupos actuales: {slotsPagados} pagados. Puedes pedir hasta{" "}
              <span className="font-bold text-[#449D3A]">{maxAdicionales}</span> cupos por compra; si necesitas más, haz otra compra cuando se apruebe esta.
            </p>
            <div>
              <label className="text-xs font-bold text-gray-500 uppercase tracking-wider mb-1 block">Cantidad de cupos adicionales</label>
              <input
                type="number" min={1} max={maxAdicionales} value={cantidad}
                onChange={(e) => setCantidad(Math.min(maxAdicionales, Math.max(1, Number(e.target.value))))}
                className="w-full border border-gray-200 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#449D3A]/30"
              />
            </div>
            <div>
              <label className="text-xs font-bold text-gray-500 uppercase tracking-wider mb-1 block">Comprobante de pago *</label>
              {qrPago && <div className="mb-3 rounded-xl border border-green-200 bg-green-50 p-3 text-center"><p className="text-xs font-bold text-green-800 mb-2">QR para {cantidad} participante{cantidad > 1 ? 's' : ''} adicional{cantidad > 1 ? 'es' : ''} · Bs {montoCalculado.toFixed(2)}</p><ImagenLightbox src={qrPago} alt="QR de pago adicional" className="mx-auto h-48 w-full" /><p className="mt-1 text-[11px] text-green-700">Toca la imagen para verla completa.</p></div>}

              {/* Preview */}
              {previewUrl && (
                <div className="mb-3 rounded-xl border border-gray-200 overflow-hidden bg-gray-50 h-40 flex items-center justify-center">
                  {isPdf ? (
                    <div className="flex flex-col items-center gap-2 text-gray-500">
                      <FileText className="w-10 h-10 text-[#449D3A]" />
                      <p className="text-xs font-semibold">Archivo PDF adjunto</p>
                    </div>
                  ) : (
                    <ImagenLightbox src={previewUrl} alt="Comprobante" className="w-full h-full" />
                  )}
                </div>
              )}

              {/* Upload zone */}
              <label className={`flex flex-col items-center justify-center w-full border-2 border-dashed rounded-xl p-5 cursor-pointer transition-all ${uploading ? "border-[#449D3A] bg-green-50" : "border-gray-200 hover:border-[#449D3A] hover:bg-green-50"}`}>
                <input type="file" accept="image/*,.pdf" className="hidden" onChange={handleFileChange} disabled={uploading} />
                <Upload className={`w-6 h-6 mb-1.5 ${uploading ? "text-[#449D3A] animate-bounce" : "text-gray-400"}`} />
                <p className={`text-sm font-semibold ${uploading ? "text-[#449D3A]" : "text-gray-600"}`}>
                  {uploading ? "Subiendo..." : previewUrl ? "Reemplazar comprobante" : "Subir comprobante"}
                </p>
                <p className="text-xs text-gray-400 mt-0.5">Imagen o PDF — Máx. 5 MB</p>
              </label>
            </div>
            {err && (
              <div className="flex items-center gap-2 bg-red-50 text-red-700 rounded-xl p-3 text-sm">
                <AlertCircle className="w-4 h-4 shrink-0" />{err}
              </div>
            )}
            <div className="flex gap-3">
              <button onClick={onClose} className="flex-1 py-2.5 rounded-xl border border-gray-200 text-sm font-bold text-gray-600 hover:bg-gray-50">Cancelar</button>
              <button onClick={submit} disabled={enviando || uploading || !urlComprobante} className="flex-1 py-2.5 rounded-xl bg-[#449D3A] hover:bg-[#3a8531] text-white text-sm font-bold disabled:opacity-50">
                {enviando ? "Enviando..." : "Solicitar cupos"}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

// ─── Main page ────────────────────────────────────────────────────────────────

export default function EmpresaPerfilPage() {
  const router = useRouter();
  const [ctx, setCtx] = useState<any>(null);
  // El rol FORO asiste al evento sin oferta comercial: no se le muestra la
  // ficha ni los campos de empresa asociados a ella.
  const [esForo, setEsForo] = useState(false);
  // El auspiciador entra con rol EMPRESA, pero su inscripción se crea con
  // rubro 'Auspiciador': como el foro, asiste sin oferta comercial ni paquete.
  const esAuspiciador = ctx?.empresa?.rubro === "Auspiciador";
  const sinPerfilComercial = esForo || esAuspiciador;
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Personal profile state
  const [editando, setEditando] = useState(false);
  const [form, setForm] = useState({ nombres: "", apellidoPaterno: "", apellidoMaterno: "", telefono: "" });
  const [guardando, setGuardando] = useState(false);
  const guardandoRef = useRef(false);
  const [exito, setExito] = useState<string | null>(null);
  const [errForm, setErrForm] = useState<string | null>(null);
  const [subiendoFoto, setSubiendoFoto] = useState(false);
  const [subiendoLogo, setSubiendoLogo] = useState(false);

  // Sube la foto y la guarda de inmediato en el perfil del usuario.
  const handleFotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !ctx) return;
    if (file.size > 5 * 1024 * 1024) { setErrForm("La imagen no debe superar 5 MB."); return; }
    setSubiendoFoto(true);
    setErrForm(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const up = await fetch(`${API}/public/imagenes/upload`, { method: "POST", body: fd });
      const upData = await up.json();
      if (!upData.url) throw new Error("No se pudo subir la imagen");

      const res = await fetch(`${API}/empresa/perfil`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ euId: ctx.empresaUsuarioId, urlFotoPerfil: upData.url }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message ?? "No se pudo guardar la foto");

      setCtx((prev: any) => ({ ...prev, usuario: { ...prev.usuario, urlFotoPerfil: upData.url } }));
      const raw = localStorage.getItem("empresaUser");
      if (raw) {
        const u = JSON.parse(raw);
        localStorage.setItem("empresaUser", JSON.stringify({ ...u, urlFotoPerfil: upData.url }));
        window.dispatchEvent(new CustomEvent("profileUpdated"));
      }
      setExito("Foto de perfil actualizada.");
      setTimeout(() => setExito(null), 4000);
    } catch (err: any) {
      setErrForm(err.message ?? "Error al subir la foto");
    } finally {
      setSubiendoFoto(false);
      e.target.value = "";
    }
  };

  const handleLogoEmpresaUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !ctx?.esResponsable) return;
    if (file.size > 5 * 1024 * 1024) { setErrForm("La imagen no debe superar 5 MB."); return; }
    setSubiendoLogo(true);
    setErrForm(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const up = await fetch(`${API}/public/imagenes/upload`, { method: "POST", body: fd });
      const upData = await up.json();
      if (!up.ok || !upData.url) throw new Error(upData?.message || "No se pudo subir la imagen");
      const res = await fetch(`${API}/empresa/ficha/logo`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ euId: ctx.empresaUsuarioId, urlFotoPerfil: upData.url }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.message || "No se pudo guardar la imagen de la empresa");
      setCtx((prev: any) => ({ ...prev, empresa: { ...prev.empresa, urlFotoPerfil: upData.url } }));
      setExito("Imagen de la empresa actualizada.");
      setTimeout(() => setExito(null), 4000);
    } catch (err: any) {
      setErrForm(err.message || "Error al cambiar la imagen de la empresa");
    } finally {
      setSubiendoLogo(false);
      e.target.value = "";
    }
  };

  // Participant management state (encargado only)
  const [dataParticipantes, setDataParticipantes] = useState<any>(null);
  const [loadingParticipantes, setLoadingParticipantes] = useState(false);
  const [modalAgregar, setModalAgregar] = useState(false);
  const [modalPago, setModalPago] = useState(false);
  const [desactivando, setDesactivando] = useState<number | null>(null);
  // Guard sincrónico contra doble clic en el "Desactivar" del modal de confirmación.
  const desactivandoRef = useRef(false);
  const [activando, setActivando] = useState<number | null>(null);
  const activandoRef = useRef(false);
  const [reenviando, setReenviando] = useState<number | null>(null);
  const reenviandoRef = useRef(false);
  const [modalDesactivarEu, setModalDesactivarEu] = useState<number | null>(null);
  const [mensajeP, setMensajeP] = useState<string | null>(null);
  const [mensajeErrP, setMensajeErrP] = useState<string | null>(null);

  // Datos generales de la empresa (nombre/sitio web/descripción) — solo
  // encargado edita; rubro y correo corporativo los gestiona el equipo del evento.
  const [editandoEmpresa, setEditandoEmpresa] = useState(false);
  const [formEmpresa, setFormEmpresa] = useState({ nombre: "", sitioWeb: "", descripcion: "" });
  const [guardandoEmpresa, setGuardandoEmpresa] = useState(false);
  const guardandoEmpresaRef = useRef(false);
  const [errEmpresa, setErrEmpresa] = useState<string | null>(null);
  const [exitoEmpresa, setExitoEmpresa] = useState<string | null>(null);

  const handleGuardarEmpresa = async () => {
    if (!ctx || guardandoEmpresaRef.current) return;
    setErrEmpresa(null);
    const errNom = validarNombreEmpresa(formEmpresa.nombre);
    if (errNom) { setErrEmpresa(errNom); return; }
    if (normalizarSitioWeb(formEmpresa.sitioWeb) === false) { setErrEmpresa('El sitio web no es válido (ej: https://miempresa.com).'); return; }
    const errDesc = errorTexto(formEmpresa.descripcion, 'La descripción', { min: 10, max: 1000, minLetras: 5, obligatorio: false });
    if (errDesc) { setErrEmpresa(errDesc); return; }
    guardandoEmpresaRef.current = true;
    setGuardandoEmpresa(true);
    try {
      const res = await fetch(`${API}/empresa/ficha`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ euId: ctx.empresaUsuarioId, ...formEmpresa }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.message || "No se pudo guardar");
      setCtx((c: any) => ({ ...c, empresa: { ...c.empresa, ...d } }));
      setEditandoEmpresa(false);
      setExitoEmpresa("Datos de la empresa actualizados.");
      setTimeout(() => setExitoEmpresa(null), 4000);
    } catch (e: any) {
      setErrEmpresa(e.message);
    } finally {
      guardandoEmpresaRef.current = false;
      setGuardandoEmpresa(false);
    }
  };

  // Ficha comercial (oferta/demanda/intereses) — solo encargado edita
  const [editandoComercial, setEditandoComercial] = useState(false);
  const [formComercial, setFormComercial] = useState({ oferta: "", demanda: "", interesesBusqueda: "" });
  const [guardandoComercial, setGuardandoComercial] = useState(false);
  const guardandoComercialRef = useRef(false);
  const [errComercial, setErrComercial] = useState<string | null>(null);
  const [exitoComercial, setExitoComercial] = useState<string | null>(null);

  const handleGuardarComercial = async () => {
    if (!ctx || guardandoComercialRef.current) return;
    guardandoComercialRef.current = true;
    setErrComercial(null);
    setGuardandoComercial(true);
    try {
      const res = await fetch(`${API}/empresa/perfil-comercial`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ euId: ctx.empresaUsuarioId, ...formComercial }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.message || "No se pudo guardar");
      setCtx((c: any) => ({ ...c, empresa: { ...c.empresa, ...d } }));
      setEditandoComercial(false);
      setExitoComercial("Ficha comercial actualizada.");
      setTimeout(() => setExitoComercial(null), 4000);
    } catch (e: any) {
      setErrComercial(e.message);
    } finally {
      guardandoComercialRef.current = false;
      setGuardandoComercial(false);
    }
  };

  // Password reset via email (code flow)
  const [resetStep,    setResetStep]    = useState<"idle"|"sending"|"code"|"success">("idle");
  const [resetModal,   setResetModal]   = useState(false);
  const [resetCodigo,  setResetCodigo]  = useState("");
  const [resetNueva,   setResetNueva]   = useState("");
  const [mostrarReset, setMostrarReset] = useState(false);
  const [resetConf,    setResetConf]    = useState("");
  const [resetLoading, setResetLoading] = useState(false);
  const [resetErr,     setResetErr]     = useState<string | null>(null);
  const enviandoCodigoRef = useRef(false);
  const resetLoadingRef = useRef(false);

  const handleEnviarCodigo = async () => {
    if (enviandoCodigoRef.current) return;
    const correo = ctx?.usuario?.correo;
    if (!correo) return;
    enviandoCodigoRef.current = true;
    setResetStep("sending");
    try {
      await fetch(`${API}/auth/solicitar-reset`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ correo }),
      });
      setResetCodigo(""); setResetNueva(""); setResetConf(""); setResetErr(null);
      setResetStep("code");
      setResetModal(true);
    } catch {
      setResetStep("idle");
    } finally {
      enviandoCodigoRef.current = false;
    }
  };

  const handleConfirmarReset = async () => {
    if (resetLoadingRef.current) return;
    setResetErr(null);
    if (resetCodigo.length !== 6) { setResetErr("Ingresa el código de 6 dígitos."); return; }
    if (resetNueva.length < 6)    { setResetErr("La contraseña debe tener al menos 6 caracteres."); return; }
    if (resetNueva !== resetConf)  { setResetErr("Las contraseñas no coinciden."); return; }
    resetLoadingRef.current = true;
    setResetLoading(true);
    try {
      const res = await fetch(`${API}/auth/confirmar-reset`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ correo: ctx?.usuario?.correo, codigo: resetCodigo, nuevaContrasenia: resetNueva }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d?.message || "Código incorrecto o expirado.");
      setResetStep("success");
    } catch (e: any) {
      setResetErr(e.message);
    } finally {
      resetLoadingRef.current = false;
      setResetLoading(false);
    }
  };

  const closeResetModal = () => {
    setResetModal(false);
    setResetStep("idle");
    setResetCodigo(""); setResetNueva(""); setResetConf(""); setResetErr(null);
  };

  const cargarParticipantes = useCallback(async (eeId: number) => {
    setLoadingParticipantes(true);
    try {
      const r = await fetch(`${API}/empresa/participantes?eeId=${eeId}`);
      if (r.ok) setDataParticipantes(await r.json());
    } finally {
      setLoadingParticipantes(false);
    }
  }, []);

  useEffect(() => {
    const raw = localStorage.getItem("empresaUser");
    if (!raw) { router.replace("/auth/login"); return; }
    let user: any;
    try { user = JSON.parse(raw); } catch { router.replace("/auth/login"); return; }
    setEsForo(user?.rolEvento === "FORO");

    fetch(`${API}/empresa/perfil?usuarioId=${user.id}`)
      .then((r) => r.json())
      .then((data) => {
        setCtx(data);
        setForm({
          nombres:         data.usuario?.nombres ?? "",
          apellidoPaterno: data.usuario?.apellidoPaterno ?? "",
          apellidoMaterno: data.usuario?.apellidoMaterno ?? "",
          telefono:        data.usuario?.telefono ?? "",
        });
        setFormComercial({
          oferta:            data.empresa?.oferta ?? "",
          demanda:           data.empresa?.demanda ?? "",
          interesesBusqueda: data.empresa?.interesesBusqueda ?? "",
        });
        setFormEmpresa({
          nombre:      data.empresa?.nombre ?? "",
          sitioWeb:    data.empresa?.sitioWeb ?? "",
          descripcion: data.empresa?.descripcion ?? "",
        });
        if (data.esResponsable && data.empresaeventoId) {
          cargarParticipantes(data.empresaeventoId);
        }
      })
      .catch(() => setError("No se pudo cargar el perfil."))
      .finally(() => setLoading(false));
  }, [router, cargarParticipantes]);

  const handleGuardar = async () => {
    if (guardandoRef.current) return;
    setErrForm(null); setExito(null);
    const errNom = validarNombrePersona(form.nombres, "El nombre");
    if (errNom) { setErrForm(errNom); return; }
    const errApe = validarNombrePersona(form.apellidoPaterno, "El apellido paterno");
    if (errApe) { setErrForm(errApe); return; }
    if (form.apellidoMaterno.trim()) {
      const errApeM = validarNombrePersona(form.apellidoMaterno, "El apellido materno");
      if (errApeM) { setErrForm(errApeM); return; }
    }
    const errTel = validarTelefono(form.telefono);
    if (errTel) { setErrForm(errTel); return; }
    guardandoRef.current = true;
    setGuardando(true);
    try {
      const res = await fetch(`${API}/empresa/perfil`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ euId: ctx.empresaUsuarioId, ...form }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message ?? "Error al guardar");
      setCtx((prev: any) => ({ ...prev, usuario: { ...prev.usuario, ...data } }));
      setExito("Perfil actualizado correctamente.");
      setEditando(false);
      const raw = localStorage.getItem("empresaUser");
      if (raw) {
        const u = JSON.parse(raw);
        localStorage.setItem("empresaUser", JSON.stringify({
          ...u, nombres: data.nombres, apellidoPaterno: data.apellidoPaterno,
          apellidoMaterno: data.apellidoMaterno, telefono: data.telefono,
        }));
      }
    } catch (e: any) {
      setErrForm(e.message);
    } finally {
      guardandoRef.current = false;
      setGuardando(false);
    }
  };

  const confirmarDesactivar = async () => {
    if (!ctx || !modalDesactivarEu || desactivandoRef.current) return;
    desactivandoRef.current = true;
    const euId = modalDesactivarEu;
    setModalDesactivarEu(null);
    setDesactivando(euId);
    try {
      const res = await fetch(`${API}/empresa/participantes/${euId}/desactivar`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ eeId: ctx.empresaeventoId, euEncargadoId: ctx.empresaUsuarioId }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.message);
      setMensajeP("Participante desactivado correctamente.");
      setTimeout(() => setMensajeP(null), 4000);
      cargarParticipantes(ctx.empresaeventoId);
    } catch (e: any) {
      setMensajeErrP(e.message);
      setTimeout(() => setMensajeErrP(null), 4000);
    } finally {
      desactivandoRef.current = false;
      setDesactivando(null);
    }
  };

  const handleDesactivar = (euId: number) => {
    if (!ctx) return;
    setModalDesactivarEu(euId);
  };

  const handleActivar = async (euId: number) => {
    if (!ctx || activandoRef.current) return;
    activandoRef.current = true;
    setActivando(euId);
    try {
      const res = await fetch(`${API}/empresa/participantes/${euId}/activar`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ eeId: ctx.empresaeventoId, euEncargadoId: ctx.empresaUsuarioId }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.message);
      setMensajeP("Participante reactivado correctamente.");
      setTimeout(() => setMensajeP(null), 4000);
      cargarParticipantes(ctx.empresaeventoId);
    } catch (e: any) {
      setMensajeErrP(e.message);
      setTimeout(() => setMensajeErrP(null), 4000);
    } finally {
      activandoRef.current = false;
      setActivando(null);
    }
  };

  const handleReenviarCredenciales = async (euId: number) => {
    if (!ctx || reenviandoRef.current) return;
    reenviandoRef.current = true;
    setReenviando(euId);
    try {
      const res = await fetch(`${API}/empresa/participantes/${euId}/reenviar-credenciales`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ eeId: ctx.empresaeventoId, euEncargadoId: ctx.empresaUsuarioId }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.message);
      setMensajeP(`Credenciales reenviadas a ${d.correo}.`);
      setTimeout(() => setMensajeP(null), 5000);
    } catch (e: any) {
      setMensajeErrP(e.message);
      setTimeout(() => setMensajeErrP(null), 5000);
    } finally {
      reenviandoRef.current = false;
      setReenviando(null);
    }
  };

  // ─── Loading / error states ───────────────────────────────────────────────

  if (loading) return (
    <div className="flex items-center justify-center h-64">
      <div className="w-8 h-8 border-4 border-[#449D3A] border-t-transparent rounded-full animate-spin" />
    </div>
  );

  if (error || !ctx) return (
    <div className="p-8 text-center">
      <AlertCircle className="w-10 h-10 text-red-400 mx-auto mb-3" />
      <p className="text-sm text-gray-600">{error ?? "No se encontró el perfil."}</p>
    </div>
  );

  const { usuario, empresa, cargo, esResponsable, evento } = ctx;
  const initials = `${(usuario.nombres ?? "?")[0]}${(usuario.apellidoPaterno ?? "")[0] ?? ""}`.toUpperCase();

  const {
    slotsUsados = 0, slotsPagados = 0, slotsDisponibles = 0,
    maxPermitidos = 5, participantes = [], pagos = [],
  } = dataParticipantes ?? {};

  return (
    <>
      {/* Modals */}
      {modalAgregar && slotsDisponibles > 0 && (
        <AgregarParticipanteModal
          eeId={ctx.empresaeventoId} euEncargadoId={ctx.empresaUsuarioId}
          slotsDisponibles={slotsDisponibles} maxPermitidos={maxPermitidos} slotsUsados={slotsUsados}
          onClose={() => setModalAgregar(false)}
          onOk={(msg: string) => {
            setModalAgregar(false);
            setMensajeP(msg);
            setTimeout(() => setMensajeP(null), 6000);
            cargarParticipantes(ctx.empresaeventoId);
          }}
        />
      )}
      {modalPago && (
        <PagoAdicionalModal
          eeId={ctx.empresaeventoId} euEncargadoId={ctx.empresaUsuarioId}
          maxPermitidos={maxPermitidos} slotsPagados={slotsPagados} slotsUsados={slotsUsados}
          onClose={() => setModalPago(false)}
          onOk={(msg: string) => {
            setModalPago(false);
            setMensajeP(msg);
            setTimeout(() => setMensajeP(null), 6000);
            cargarParticipantes(ctx.empresaeventoId);
          }}
        />
      )}
      {modalDesactivarEu && (
        <div className="fixed inset-0 bg-black/50 z-[70] flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm p-6 space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-full bg-red-100 flex items-center justify-center shrink-0">
                <AlertCircle className="w-5 h-5 text-red-600" />
              </div>
              <div>
                <h3 className="font-extrabold text-gray-900">Desactivar participante</h3>
                <p className="text-sm text-gray-500">Ya no podrá acceder al evento.</p>
              </div>
            </div>
            <div className="flex gap-3">
              <button onClick={() => setModalDesactivarEu(null)}
                className="flex-1 py-2.5 rounded-xl border border-gray-200 text-sm font-bold text-gray-600 hover:bg-gray-50">
                Cancelar
              </button>
              <button onClick={confirmarDesactivar} disabled={desactivando !== null}
                className="flex-1 py-2.5 rounded-xl bg-red-500 hover:bg-red-600 text-white text-sm font-bold disabled:opacity-50">
                {desactivando !== null ? "Desactivando..." : "Desactivar"}
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="p-4 sm:p-6 space-y-6 max-w-5xl w-full mx-auto">
        {/* Page header */}
        <div className="flex items-center justify-between">
          <h1 className="text-2xl font-extrabold text-gray-900">Mi Perfil</h1>
        </div>

        {/* Credencial digital — lo primero que se ve, con el mismo estilo de las credenciales imprimibles (9 × 13 cm) */}
        {ctx.urlCredencialQR && (() => {
          const colorBorde = esForo ? "border-amber-400" : esAuspiciador ? "border-blue-500" : "border-[#449D3A]";
          const colorFranja = esForo ? "from-amber-400 to-amber-300" : esAuspiciador ? "from-blue-500 to-blue-400" : "from-[#449D3A] to-emerald-500";
          const colorTexto = esForo ? "text-amber-600" : esAuspiciador ? "text-blue-600" : "text-[#449D3A]";
          const colorBoton = esForo ? "bg-amber-50 hover:bg-amber-100 text-amber-700" : esAuspiciador ? "bg-blue-50 hover:bg-blue-100 text-blue-700" : "bg-green-50 hover:bg-green-100 text-[#449D3A]";
          const esLogoForo = esForo && !!evento?.urlLogoForo;
          const logo = esLogoForo ? evento.urlLogoForo : evento?.urlLogoEvento;
          return (
            <div className={`relative bg-white border-2 ${colorBorde} rounded-2xl overflow-hidden shadow-sm mx-auto`} style={{ width: "100%", maxWidth: "360px", aspectRatio: "9 / 13" }}>
              <div className={`h-2 bg-gradient-to-r ${colorFranja}`} />
              <div className="h-[calc(100%-8px)] p-6 flex flex-col items-center justify-center text-center gap-1.5">
                {/* El logo del foro suele traer más margen interno en el
                    archivo, así que a la misma altura se ve más chico que
                    el del evento: se le da más alto para emparejar el peso visual. */}
                {logo && (
                  <img src={logo} alt={esForo ? "Logo del foro" : "Logo del evento"} className={`${esLogoForo ? "h-20" : "h-14"} object-contain mb-1`} />
                )}
                <h2 className="text-xl font-extrabold text-gray-900">{usuario.nombres} {usuario.apellidoPaterno}</h2>
                <p className={`text-base font-bold ${colorTexto}`}>{empresa?.nombre}</p>
                {cargo && <p className="text-sm text-gray-500">{cargo}</p>}
                <ImagenLightbox src={ctx.urlCredencialQR} className="w-44 h-44 rounded-xl border border-gray-100 overflow-hidden shrink-0 mt-2" />
                {evento && <p className="text-[11px] text-gray-400 mt-1">{evento.nombre} {evento.edicion}</p>}
                <a
                  href={ctx.urlCredencialQR}
                  download="credencial-rueda-de-negocios.png"
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`inline-flex items-center gap-1.5 mt-2 px-4 py-2 rounded-xl text-xs font-bold ${colorBoton}`}
                >
                  <Download className="w-3.5 h-3.5" />Descargar credencial
                </a>
              </div>
            </div>
          );
        })()}

        {/* Avatar banner */}
        <div className="bg-gradient-to-r from-[#449D3A] to-emerald-500 rounded-2xl p-6 text-white flex items-center gap-5">
          <div className="relative shrink-0">
            <div className="w-20 h-20 bg-white/20 rounded-full flex items-center justify-center text-2xl font-extrabold border-2 border-white/40 overflow-hidden">
              {usuario.urlFotoPerfil
                ? <ImagenLightbox src={usuario.urlFotoPerfil} alt="Tu foto de perfil" className="w-full h-full" />
                : initials}
            </div>
            <label className="absolute -bottom-1 -right-1 w-8 h-8 bg-white rounded-full flex items-center justify-center cursor-pointer shadow-md hover:bg-green-50 transition-colors" title="Cambiar foto de perfil">
              {subiendoFoto
                ? <div className="w-4 h-4 border-2 border-[#449D3A] border-t-transparent rounded-full animate-spin" />
                : <Camera className="w-4 h-4 text-[#449D3A]" />}
              <input type="file" accept="image/*" className="hidden" onChange={handleFotoUpload} disabled={subiendoFoto} />
            </label>
          </div>
          <div className="min-w-0">
            <h2 className="text-xl font-extrabold">{usuario.nombres} {usuario.apellidoPaterno}</h2>
            <p className="text-green-100 text-sm truncate">{usuario.correo}</p>
            <div className="flex flex-wrap gap-2 mt-2">
              {esResponsable && (
                <span className="text-[10px] font-bold bg-white/20 px-2 py-0.5 rounded-full border border-white/30">
                  Encargado principal
                </span>
              )}
              {cargo && (
                <span className="text-[10px] font-bold bg-white/20 px-2 py-0.5 rounded-full border border-white/30">
                  {cargo}
                </span>
              )}
            </div>
          </div>
        </div>

        {exito && (
          <div className="flex items-center gap-2 bg-green-50 text-green-700 rounded-xl p-4 text-sm">
            <CheckCircle2 className="w-4 h-4 shrink-0" />{exito}
          </div>
        )}

        {/* Personal + Company — two column on large screens */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Personal data */}
          <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-6">
            <div className="flex items-center justify-between mb-5">
              <div className="flex items-center gap-2">
                <User className="w-5 h-5 text-[#449D3A]" />
                <h2 className="font-bold text-gray-900">Datos personales</h2>
              </div>
              {!editando && (
                <button
                  onClick={() => { setEditando(true); setExito(null); }}
                  className="flex items-center gap-2 text-xs font-bold text-[#449D3A] hover:bg-green-50 px-3 py-1.5 rounded-lg transition-colors border border-[#449D3A]/30"
                >
                  <Edit3 className="w-3.5 h-3.5" />Editar
                </button>
              )}
            </div>

            {editando ? (
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="text-xs font-bold text-gray-500 uppercase tracking-wider mb-1.5 block">
                      Nombres <span className="text-red-400">*</span>
                    </label>
                    <input type="text" value={form.nombres}
                      onChange={(e) => setForm((f) => ({ ...f, nombres: soloNombre(e.target.value) }))} maxLength={105}
                      className="w-full border border-gray-200 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#449D3A]/30 focus:border-[#449D3A]" />
                  </div>
                  <div>
                    <label className="text-xs font-bold text-gray-500 uppercase tracking-wider mb-1.5 block">
                      Apellido paterno <span className="text-red-400">*</span>
                    </label>
                    <input type="text" value={form.apellidoPaterno}
                      onChange={(e) => setForm((f) => ({ ...f, apellidoPaterno: soloNombre(e.target.value) }))} maxLength={65}
                      className="w-full border border-gray-200 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#449D3A]/30 focus:border-[#449D3A]" />
                  </div>
                  <div>
                    <label className="text-xs font-bold text-gray-500 uppercase tracking-wider mb-1.5 block">
                      Apellido materno
                    </label>
                    <input type="text" value={form.apellidoMaterno}
                      onChange={(e) => setForm((f) => ({ ...f, apellidoMaterno: soloNombre(e.target.value) }))} maxLength={65}
                      className="w-full border border-gray-200 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#449D3A]/30 focus:border-[#449D3A]" />
                  </div>
                  <div>
                    <label className="text-xs font-bold text-gray-500 uppercase tracking-wider mb-1.5 block">
                      Teléfono
                    </label>
                    <TelefonoInput value={form.telefono} onChange={(v) => setForm((f) => ({ ...f, telefono: v }))}
                      className="border border-gray-200 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#449D3A]/30 focus:border-[#449D3A]" />
                  </div>
                </div>
                <div>
                  <label className="text-xs font-bold text-gray-500 uppercase tracking-wider mb-1.5 block">
                    Correo electrónico
                  </label>
                  <input type="email" value={usuario.correo} disabled
                    className="w-full border border-gray-100 rounded-xl px-3 py-2.5 text-sm bg-gray-50 text-gray-400 cursor-not-allowed" />
                  <p className="text-xs text-gray-400 mt-1">El correo no puede modificarse.</p>
                </div>

                {errForm && (
                  <div className="flex items-center gap-2 bg-red-50 text-red-700 rounded-xl p-3 text-sm">
                    <AlertCircle className="w-4 h-4 shrink-0" />{errForm}
                  </div>
                )}

                <div className="flex flex-col sm:flex-row gap-3 pt-2">
                  <button onClick={() => { setEditando(false); setErrForm(null); }}
                    className="flex-1 py-2.5 rounded-xl border border-gray-200 text-sm font-bold text-gray-600 hover:bg-gray-50">
                    Cancelar
                  </button>
                  <button onClick={handleGuardar} disabled={guardando}
                    className="flex-1 py-2.5 rounded-xl bg-[#449D3A] hover:bg-[#3a8531] text-white text-sm font-bold disabled:opacity-50 flex items-center justify-center gap-2">
                    {guardando ? (
                      <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                    ) : <Save className="w-4 h-4" />}
                    Guardar cambios
                  </button>
                </div>
              </div>
            ) : (
              <dl className="space-y-3 text-sm">
                {[
                  { k: "Nombres",          v: usuario.nombres },
                  { k: "Apellido paterno", v: usuario.apellidoPaterno },
                  { k: "Apellido materno", v: usuario.apellidoMaterno || "—" },
                  { k: "Correo",           v: usuario.correo },
                  { k: "Teléfono",         v: usuario.telefono || "—" },
                ].map(({ k, v }) => (
                  <div key={k} className="flex gap-2">
                    <dt className="w-44 shrink-0 text-gray-400 font-medium">{k}</dt>
                    <dd className="font-semibold text-gray-800 break-all">{v}</dd>
                  </div>
                ))}
              </dl>
            )}
          </div>

          {/* Company info */}
          <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-6">
            <div className="flex items-center justify-between mb-5">
              <div className="flex items-center gap-2">
                <Building2 className="w-5 h-5 text-[#449D3A]" />
                <h2 className="font-bold text-gray-900">Mi empresa</h2>
              </div>
              {esResponsable && !editandoEmpresa && (
                <button
                  onClick={() => { setEditandoEmpresa(true); setExitoEmpresa(null); }}
                  className="flex items-center gap-2 text-xs font-bold text-[#449D3A] hover:bg-green-50 px-3 py-1.5 rounded-lg transition-colors border border-[#449D3A]/30"
                >
                  <Edit3 className="w-3.5 h-3.5" />Editar
                </button>
              )}
            </div>
            <div className="flex items-center gap-4 mb-5 rounded-xl bg-gray-50 p-3">
              <div className="h-16 w-16 shrink-0 overflow-hidden rounded-xl border border-gray-200 bg-white flex items-center justify-center">
                {empresa?.urlFotoPerfil
                  ? <ImagenLightbox src={empresa.urlFotoPerfil} alt={`Imagen de ${empresa.nombre || "la empresa"}`} className="h-full w-full" />
                  : <Building2 className="h-7 w-7 text-gray-300" />}
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-bold text-gray-800">Imagen de la empresa</p>
                <p className="text-xs text-gray-500">Se muestra completa en el directorio y el perfil.</p>
                {esResponsable && (
                  <label className="mt-2 inline-flex cursor-pointer items-center gap-2 rounded-lg border border-[#449D3A]/30 bg-white px-3 py-1.5 text-xs font-bold text-[#449D3A] hover:bg-green-50">
                    {subiendoLogo ? "Subiendo..." : "Cambiar imagen"}
                    <input type="file" accept="image/*" className="hidden" onChange={handleLogoEmpresaUpload} disabled={subiendoLogo} />
                  </label>
                )}
              </div>
            </div>

            {exitoEmpresa && (
              <div className="flex items-center gap-2 bg-green-50 text-green-700 rounded-xl p-3 text-sm mb-4">
                <CheckCircle2 className="w-4 h-4 shrink-0" />{exitoEmpresa}
              </div>
            )}

            {editandoEmpresa ? (
              <div className="space-y-4">
                <div>
                  <label className="text-xs font-bold text-gray-500 uppercase tracking-wider mb-1.5 block">
                    Nombre <span className="text-red-400">*</span>
                  </label>
                  <input type="text" value={formEmpresa.nombre} maxLength={LIMITES.nombreEmpresa}
                    onChange={(e) => setFormEmpresa((f) => ({ ...f, nombre: e.target.value }))}
                    className="w-full border border-gray-200 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#449D3A]/30 focus:border-[#449D3A]" />
                </div>
                <div>
                  <label className="text-xs font-bold text-gray-500 uppercase tracking-wider mb-1.5 block">Sitio web</label>
                  <input type="text" value={formEmpresa.sitioWeb} placeholder="https://..."
                    onChange={(e) => setFormEmpresa((f) => ({ ...f, sitioWeb: e.target.value }))}
                    className="w-full border border-gray-200 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#449D3A]/30 focus:border-[#449D3A]" />
                </div>
                <div>
                  <label className="text-xs font-bold text-gray-500 uppercase tracking-wider mb-1.5 block">Descripción</label>
                  <textarea value={formEmpresa.descripcion} maxLength={LIMITES.descripcion} rows={3}
                    onChange={(e) => setFormEmpresa((f) => ({ ...f, descripcion: e.target.value }))}
                    className="w-full border border-gray-200 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#449D3A]/30 focus:border-[#449D3A] resize-none" />
                </div>
                <div className="flex gap-2 text-xs">
                  <dt className="w-36 shrink-0 text-gray-400 font-medium">Rubro</dt>
                  <dd className="font-semibold text-gray-500">{empresa?.rubro} <span className="text-gray-400 font-normal">(lo gestiona el equipo organizador)</span></dd>
                </div>
                {errEmpresa && (
                  <div className="flex items-center gap-2 bg-red-50 text-red-700 rounded-xl p-3 text-sm">
                    <AlertCircle className="w-4 h-4 shrink-0" />{errEmpresa}
                  </div>
                )}
                <div className="flex gap-3">
                  <button onClick={() => { setEditandoEmpresa(false); setErrEmpresa(null); setFormEmpresa({ nombre: empresa?.nombre ?? "", sitioWeb: empresa?.sitioWeb ?? "", descripcion: empresa?.descripcion ?? "" }); }}
                    className="flex-1 py-2.5 rounded-xl border border-gray-200 text-sm font-bold text-gray-600 hover:bg-gray-50">
                    Cancelar
                  </button>
                  <button onClick={handleGuardarEmpresa} disabled={guardandoEmpresa}
                    className="flex-1 py-2.5 rounded-xl bg-[#449D3A] hover:bg-[#3a8531] text-white text-sm font-bold disabled:opacity-50">
                    {guardandoEmpresa ? "Guardando..." : "Guardar"}
                  </button>
                </div>
              </div>
            ) : (
              <dl className="space-y-3 text-sm">
                {[
                  { k: "Nombre",       v: empresa?.nombre },
                  { k: "Rubro",        v: empresa?.rubro },
                  { k: "Correo corp.", v: empresa?.correoCorporativo || "—" },
                  { k: "Sitio web",    v: empresa?.sitioWeb || "—" },
                  { k: "Descripción",  v: empresa?.descripcion || "—" },
                ].map(({ k, v }) => (
                  <div key={k} className="flex gap-2">
                    <dt className="w-36 shrink-0 text-gray-400 font-medium">{k}</dt>
                    <dd className="font-semibold text-gray-800 break-all">{v}</dd>
                  </div>
                ))}
              </dl>
            )}
            <p className="mt-4 text-xs text-gray-400 bg-gray-50 rounded-xl px-3 py-2">
              {esResponsable
                ? "El rubro y el correo corporativo son gestionados por el equipo organizador."
                : "Los datos de la empresa son gestionados por el encargado y el equipo organizador."}
            </p>
          </div>
        </div>

        {/* Ficha comercial (oferta/demanda/intereses): no aplica al rol FORO,
            que asiste al evento sin oferta comercial que publicar. */}
        {!sinPerfilComercial && (
        <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-6">
          <div className="flex items-center justify-between mb-5">
            <div className="flex items-center gap-2">
              <Building2 className="w-5 h-5 text-[#449D3A]" />
              <h2 className="font-bold text-gray-900">Ficha comercial</h2>
            </div>
            {esResponsable && !editandoComercial && (
              <button
                onClick={() => setEditandoComercial(true)}
                className="flex items-center gap-2 text-xs font-bold text-[#449D3A] hover:bg-green-50 px-3 py-1.5 rounded-lg transition-colors border border-[#449D3A]/30"
              >
                <Edit3 className="w-3.5 h-3.5" />Editar
              </button>
            )}
          </div>

          {exitoComercial && (
            <div className="flex items-center gap-2 bg-green-50 text-green-700 rounded-xl p-3 text-sm mb-4">
              <CheckCircle2 className="w-4 h-4 shrink-0" />{exitoComercial}
            </div>
          )}

          {editandoComercial ? (
            <div className="space-y-4">
              <div>
                <label className="text-xs font-bold text-gray-500 uppercase tracking-wider mb-1.5 block">¿Qué ofrece tu empresa?</label>
                <textarea value={formComercial.oferta} maxLength={LIMITES.oferta}
                  onChange={(e) => setFormComercial((f) => ({ ...f, oferta: e.target.value.slice(0, LIMITES.oferta) }))}
                  rows={2} className="w-full border border-gray-200 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#449D3A]/30 focus:border-[#449D3A] resize-none" />
                <p className="text-[11px] text-gray-400 mt-1 text-right">{formComercial.oferta.length}/{LIMITES.oferta}</p>
              </div>
              <div>
                <label className="text-xs font-bold text-gray-500 uppercase tracking-wider mb-1.5 block">¿Qué busca tu empresa?</label>
                <textarea value={formComercial.demanda} maxLength={LIMITES.demanda}
                  onChange={(e) => setFormComercial((f) => ({ ...f, demanda: e.target.value.slice(0, LIMITES.demanda) }))}
                  rows={2} className="w-full border border-gray-200 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#449D3A]/30 focus:border-[#449D3A] resize-none" />
                <p className="text-[11px] text-gray-400 mt-1 text-right">{formComercial.demanda.length}/{LIMITES.demanda}</p>
              </div>
              <div>
                <label className="text-xs font-bold text-gray-500 uppercase tracking-wider mb-1.5 block">¿Con qué sectores te interesa reunirte?</label>
                <div className="flex flex-wrap gap-2">
                  {RUBROS.map((r) => {
                    const lista = formComercial.interesesBusqueda ? formComercial.interesesBusqueda.split(",").map((s) => s.trim()).filter(Boolean) : [];
                    const activo = lista.includes(r);
                    return (
                      <button
                        key={r} type="button"
                        onClick={() => setFormComercial((f) => {
                          const actuales = f.interesesBusqueda ? f.interesesBusqueda.split(",").map((s) => s.trim()).filter(Boolean) : [];
                          const nuevos = actuales.includes(r) ? actuales.filter((x) => x !== r) : [...actuales, r];
                          return { ...f, interesesBusqueda: nuevos.join(", ") };
                        })}
                        className={`text-xs font-semibold px-3 py-1.5 rounded-full border transition-all ${
                          activo ? "bg-[#449D3A] text-white border-[#449D3A]" : "bg-white text-gray-600 border-gray-200 hover:border-[#449D3A]"
                        }`}
                      >
                        {r}
                      </button>
                    );
                  })}
                </div>
              </div>
              {errComercial && (
                <div className="flex items-center gap-2 bg-red-50 text-red-700 rounded-xl p-3 text-sm">
                  <AlertCircle className="w-4 h-4 shrink-0" />{errComercial}
                </div>
              )}
              <div className="flex gap-3">
                <button onClick={() => { setEditandoComercial(false); setErrComercial(null); }}
                  className="flex-1 py-2.5 rounded-xl border border-gray-200 text-sm font-bold text-gray-600 hover:bg-gray-50">
                  Cancelar
                </button>
                <button onClick={handleGuardarComercial} disabled={guardandoComercial}
                  className="flex-1 py-2.5 rounded-xl bg-[#449D3A] hover:bg-[#3a8531] text-white text-sm font-bold disabled:opacity-50">
                  {guardandoComercial ? "Guardando..." : "Guardar"}
                </button>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="bg-green-50 rounded-xl p-3">
                <p className="text-[10px] font-bold text-green-700 uppercase tracking-wide mb-1">Ofrece</p>
                <p className="text-sm text-green-800">{empresa?.oferta || "Sin definir"}</p>
              </div>
              <div className="bg-blue-50 rounded-xl p-3">
                <p className="text-[10px] font-bold text-blue-700 uppercase tracking-wide mb-1">Busca</p>
                <p className="text-sm text-blue-800">{empresa?.demanda || "Sin definir"}</p>
              </div>
              <div className="sm:col-span-2">
                <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wide mb-1">Sectores de interés</p>
                <p className="text-sm text-gray-700">{empresa?.interesesBusqueda || "Sin definir"}</p>
              </div>
            </div>
          )}
          {!esResponsable && (
            <p className="mt-4 text-xs text-gray-400 bg-gray-50 rounded-xl px-3 py-2">
              Solo el encargado de la empresa puede editar la ficha comercial.
            </p>
          )}
        </div>
        )}

        {/* ═══ SECTION: Gestión de Participantes (Encargado only) ═══════════════ */}
        {esResponsable && !sinPerfilComercial && (
          <>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-t border-gray-100 pt-6">
              <div>
                <h2 className="text-xl font-extrabold text-gray-900">Gestión de Participantes</h2>
                <p className="text-sm text-gray-500 mt-0.5">Administra los participantes y cupos de tu empresa en este evento.</p>
              </div>
              {!loadingParticipantes && dataParticipantes && (
                <div className="flex gap-2 flex-wrap shrink-0">
                  {slotsDisponibles > 0 && (
                    <button
                      onClick={() => setModalAgregar(true)}
                      className="flex items-center gap-2 bg-[#449D3A] hover:bg-[#3a8531] text-white text-sm font-bold px-4 py-2.5 rounded-xl"
                    >
                      <UserPlus className="w-4 h-4" />Agregar participante
                    </button>
                  )}
                  {slotsPagados < maxPermitidos && (
                    <button
                      onClick={() => setModalPago(true)}
                      className="flex items-center gap-2 border border-[#449D3A] text-[#449D3A] hover:bg-green-50 text-sm font-bold px-4 py-2.5 rounded-xl"
                    >
                      <CreditCard className="w-4 h-4" />Solicitar más cupos
                    </button>
                  )}
                </div>
              )}
            </div>

            {mensajeP && (
              <div className="flex items-center gap-2 bg-green-50 text-green-700 rounded-xl p-3 text-sm">
                <CheckCircle2 className="w-4 h-4 shrink-0" />{mensajeP}
              </div>
            )}
            {mensajeErrP && (
              <div className="flex items-center gap-2 bg-red-50 text-red-700 rounded-xl p-3 text-sm">
                <AlertCircle className="w-4 h-4 shrink-0" />{mensajeErrP}
              </div>
            )}

            {loadingParticipantes ? (
              <div className="flex items-center justify-center h-32">
                <div className="w-8 h-8 border-4 border-[#449D3A] border-t-transparent rounded-full animate-spin" />
              </div>
            ) : dataParticipantes ? (
              <>
                {/* Slot summary cards */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                  {[
                    { label: "Máx. por compra",  value: Math.max(0, maxPermitidos - slotsPagados), color: "text-gray-700" },
                    { label: "Cupos pagados",     value: slotsPagados,    color: "text-blue-700" },
                    { label: "Cupos usados",      value: slotsUsados,     color: "text-amber-700" },
                    {
                      label: "Cupos disponibles",
                      value: slotsDisponibles,
                      color: slotsDisponibles > 0 ? "text-[#449D3A]" : "text-gray-500",
                    },
                  ].map(({ label, value, color }) => (
                    <div key={label} className="bg-white rounded-2xl border border-gray-100 shadow-sm p-5">
                      <p className={`text-3xl font-extrabold ${color}`}>{value}</p>
                      <p className="text-xs font-bold text-gray-400 uppercase tracking-wider mt-1">{label}</p>
                    </div>
                  ))}
                </div>

                {slotsDisponibles === 0 && slotsPagados < maxPermitidos && (
                  <div className="flex items-start gap-3 bg-amber-50 border border-amber-200 rounded-xl p-4">
                    <AlertTriangle className="w-5 h-5 text-amber-500 shrink-0 mt-0.5" />
                    <div>
                      <p className="text-sm font-bold text-amber-800">Sin cupos disponibles</p>
                      <p className="text-xs text-amber-700 mt-0.5">Solicita cupos adicionales para agregar más participantes.</p>
                    </div>
                  </div>
                )}

                {slotsPagados >= maxPermitidos && (
                  <div className="flex items-start gap-3 bg-blue-50 border border-blue-200 rounded-xl p-4">
                    <AlertCircle className="w-5 h-5 text-blue-500 shrink-0 mt-0.5" />
                    <p className="text-sm text-blue-700">
                      La compra de cupos adicionales no está habilitada por el momento. Consulta con el equipo del evento.
                    </p>
                  </div>
                )}

                {/* Participant list */}
                <div className="bg-white rounded-2xl border border-gray-100 shadow-sm">
                  <div className="flex items-center gap-2 px-6 py-4 border-b border-gray-100">
                    <Users className="w-5 h-5 text-[#449D3A]" />
                    <h3 className="font-bold text-gray-900">Participantes registrados ({slotsUsados})</h3>
                  </div>
                  {participantes.length === 0 ? (
                    <p className="text-sm text-gray-400 text-center py-12">Sin participantes registrados.</p>
                  ) : (
                    <div className="divide-y divide-gray-50">
                      {participantes.map((p: any) => (
                        <div key={p.id} className={`flex flex-wrap items-center justify-between gap-3 px-6 py-4 ${!p.estaActivo ? "opacity-60" : ""}`}>
                          <div className="flex items-center gap-3">
                            <div className="w-9 h-9 rounded-full bg-green-50 flex items-center justify-center text-sm font-extrabold text-[#449D3A] shrink-0">
                              {(p.usuario.nombres?.[0] ?? "?") + (p.usuario.apellidoPaterno?.[0] ?? "")}
                            </div>
                            <div>
                              <p className="font-bold text-gray-900 text-sm">{p.usuario.nombres} {p.usuario.apellidoPaterno}</p>
                              <p className="text-xs text-gray-400">{p.usuario.correo}</p>
                              {p.cargo && <p className="text-xs text-gray-400">{p.cargo}</p>}
                            </div>
                          </div>
                          <div className="flex items-center gap-2 shrink-0 flex-wrap justify-end">
                            {!p.estaActivo ? (
                              <span className="text-xs font-bold bg-gray-100 text-gray-500 px-2.5 py-1 rounded-full">Desactivado</span>
                            ) : p.esResponsable ? (
                              <span className="text-xs font-bold bg-green-100 text-[#449D3A] px-2.5 py-1 rounded-full">Encargado</span>
                            ) : (
                              <span className="text-xs font-bold bg-blue-50 text-blue-600 px-2.5 py-1 rounded-full">Participante</span>
                            )}
                            {p.estaActivo && (
                              <button
                                onClick={() => handleReenviarCredenciales(p.id)}
                                disabled={reenviando === p.id}
                                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-600 text-xs font-bold disabled:opacity-50"
                              >
                                <KeyRound className="w-3.5 h-3.5" />
                                {reenviando === p.id ? "..." : "Reenviar credenciales"}
                              </button>
                            )}
                            {!p.estaActivo ? (
                              <button
                                onClick={() => handleActivar(p.id)}
                                disabled={activando === p.id}
                                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-green-50 hover:bg-green-100 text-[#449D3A] text-xs font-bold disabled:opacity-50"
                              >
                                <UserPlus className="w-3.5 h-3.5" />
                                {activando === p.id ? "..." : "Activar"}
                              </button>
                            ) : !p.esResponsable && (
                              <button
                                onClick={() => handleDesactivar(p.id)}
                                disabled={desactivando === p.id}
                                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-red-50 hover:bg-red-100 text-red-600 text-xs font-bold disabled:opacity-50"
                              >
                                <UserX className="w-3.5 h-3.5" />
                                {desactivando === p.id ? "..." : "Desactivar"}
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Payment history */}
                {pagos.length > 0 && (
                  <div className="bg-white rounded-2xl border border-gray-100 shadow-sm">
                    <div className="flex items-center gap-2 px-6 py-4 border-b border-gray-100">
                      <CreditCard className="w-5 h-5 text-[#449D3A]" />
                      <h3 className="font-bold text-gray-900">Historial de pagos</h3>
                    </div>
                    <div className="divide-y divide-gray-50">
                      {pagos.map((p: any) => (
                        <div key={p.id} className="flex flex-wrap items-center justify-between gap-3 px-6 py-4">
                          <div className="min-w-0">
                            <div className="flex items-center flex-wrap gap-2 mb-1">
                              <span className={`text-xs font-bold px-2 py-0.5 rounded-full ${
                                p.tipoPago === "INICIAL" ? "bg-purple-50 text-purple-600"
                                : p.tipoPago === "MEJORA" ? "bg-emerald-50 text-emerald-600"
                                : "bg-blue-50 text-blue-600"
                              }`}>
                                {p.tipoPago === "INICIAL" ? "Registro inicial"
                                  : p.tipoPago === "MEJORA" ? "Mejora de paquete"
                                  : `+${p.cantidadParticipantes} cupos adicionales`}
                              </span>
                              {estadoPagoBadge(p.estadoPago)}
                            </div>
                            {p.montoPago && (
                              <p className="text-xs text-gray-400">Monto: Bs. {Number(p.montoPago).toFixed(2)}</p>
                            )}
                            {p.observacion && (
                              <p className="text-xs text-amber-600 mt-0.5">Observación: {p.observacion}</p>
                            )}
                            <p className="text-xs text-gray-400">{new Date(p.fechaCreacion).toLocaleDateString("es-BO")}</p>
                          </div>
                          {p.urlComprobante && (
                            p.urlComprobante.toLowerCase().endsWith(".pdf") ? (
                              <a href={p.urlComprobante} target="_blank" rel="noreferrer"
                                className="flex items-center gap-1.5 text-xs text-[#449D3A] font-bold hover:underline shrink-0">
                                <FileText className="w-4 h-4" />Ver PDF
                              </a>
                            ) : (
                              <ImagenLightbox src={p.urlComprobante} alt="Comprobante de pago"
                                className="w-14 h-14 rounded-lg border border-gray-200 bg-gray-50 shrink-0" />
                            )
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </>
            ) : null}
          </>
        )}

        {/* Cambiar contraseña */}
        {ctx && (
          <>
            {/* Modal reset por código */}
            {resetModal && (
              <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
                <div className="bg-white rounded-2xl w-full max-w-md shadow-xl">
                  <div className="flex items-center justify-between p-6 border-b border-gray-100">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-xl bg-green-50 flex items-center justify-center">
                        {resetStep === "success"
                          ? <CheckCircle2 className="w-5 h-5 text-[#449D3A]" />
                          : <KeyRound className="w-5 h-5 text-[#449D3A]" />}
                      </div>
                      <h3 className="font-bold text-gray-900 text-lg">
                        {resetStep === "success" ? "¡Contraseña actualizada!" : "Cambiar contraseña"}
                      </h3>
                    </div>
                    <button onClick={closeResetModal} className="text-gray-400 hover:text-gray-600">
                      <X className="w-5 h-5" />
                    </button>
                  </div>

                  <div className="p-6 space-y-4">
                    {resetStep === "success" ? (
                      <div className="text-center space-y-4 py-4">
                        <CheckCircle2 className="w-12 h-12 text-[#449D3A] mx-auto" />
                        <p className="text-gray-600">Tu contraseña fue actualizada correctamente.</p>
                        <button onClick={closeResetModal}
                          className="px-6 py-2.5 bg-[#449D3A] hover:bg-[#3a8531] text-white font-bold rounded-xl text-sm transition-colors">
                          Cerrar
                        </button>
                      </div>
                    ) : (
                      <>
                        <p className="text-sm text-gray-500">
                          Ingresa el código de 6 dígitos que enviamos a <strong>{ctx.usuario?.correo}</strong>.
                        </p>
                        {resetErr && (
                          <div className="flex items-center gap-2 bg-red-50 text-red-700 rounded-xl p-3 text-sm">
                            <AlertCircle className="w-4 h-4 shrink-0" />{resetErr}
                          </div>
                        )}
                        <div>
                          <label className="text-xs font-bold text-gray-500 uppercase tracking-wider mb-1 block">Código de verificación</label>
                          <input
                            type="text" maxLength={6} value={resetCodigo}
                            onChange={(e) => setResetCodigo(e.target.value.replace(/\D/g, ""))}
                            className="w-full border border-gray-200 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#449D3A]/30 focus:border-[#449D3A] tracking-[0.5em] font-bold text-center"
                            placeholder="000000"
                          />
                        </div>
                        <div>
                          <label className="text-xs font-bold text-gray-500 uppercase tracking-wider mb-1 block">Nueva contraseña</label>
                          <div className="relative">
                            <input type={mostrarReset ? "text" : "password"} value={resetNueva} onChange={(e) => setResetNueva(e.target.value)}
                              className="w-full border border-gray-200 rounded-xl px-3 py-2.5 pr-10 text-sm focus:outline-none focus:ring-2 focus:ring-[#449D3A]/30 focus:border-[#449D3A]"
                              placeholder="••••••••" />
                            <button type="button" onClick={() => setMostrarReset(v => !v)} className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400">
                              {mostrarReset ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                            </button>
                          </div>
                        </div>
                        <div>
                          <label className="text-xs font-bold text-gray-500 uppercase tracking-wider mb-1 block">Confirmar contraseña</label>
                          <div className="relative">
                            <input type={mostrarReset ? "text" : "password"} value={resetConf} onChange={(e) => setResetConf(e.target.value)}
                              className="w-full border border-gray-200 rounded-xl px-3 py-2.5 pr-10 text-sm focus:outline-none focus:ring-2 focus:ring-[#449D3A]/30 focus:border-[#449D3A]"
                              placeholder="••••••••" />
                            <button type="button" onClick={() => setMostrarReset(v => !v)} className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400">
                              {mostrarReset ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                            </button>
                          </div>
                        </div>
                        <button onClick={handleConfirmarReset} disabled={resetLoading}
                          className="w-full py-2.5 bg-[#449D3A] hover:bg-[#3a8531] text-white font-bold rounded-xl text-sm disabled:opacity-50 transition-colors flex items-center justify-center gap-2">
                          {resetLoading && <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />}
                          {resetLoading ? "Verificando..." : "Confirmar cambio"}
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </div>
            )}

            <div className="bg-white rounded-2xl border border-gray-100 shadow-sm">
              <div className="flex items-center gap-2 px-6 py-4 border-b border-gray-100">
                <Shield className="w-5 h-5 text-[#449D3A]" />
                <h3 className="font-bold text-gray-900">Seguridad</h3>
              </div>
              <div className="p-4 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-gray-900">Contraseña</p>
                  <p className="text-xs text-gray-400 mt-0.5">Te enviaremos un código a tu correo para verificar tu identidad.</p>
                </div>
                <button
                  onClick={handleEnviarCodigo}
                  disabled={resetStep === "sending"}
                  className="w-full sm:w-auto flex items-center justify-center gap-2 px-5 py-2.5 bg-[#449D3A] hover:bg-[#3a8531] text-white text-sm font-bold rounded-xl disabled:opacity-50 transition-colors sm:shrink-0"
                >
                  {resetStep === "sending"
                    ? <><div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />Enviando...</>
                    : <><KeyRound className="w-4 h-4" />Cambiar contraseña</>}
                </button>
              </div>
            </div>

            <EliminarCuenta />
          </>
        )}
      </div>
    </>
  );
}
