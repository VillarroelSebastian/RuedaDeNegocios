import React, { useEffect, useRef, useState } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, ScrollView,
  KeyboardAvoidingView, Platform, ActivityIndicator,
  Image, Linking, Modal as RNModal,
} from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import { StatusBar } from 'expo-status-bar';
// SafeAreaView de safe-area-context: el de react-native se ignora en Android
// y el encabezado quedaba bajo la barra de estado.
import { SafeAreaView } from 'react-native-safe-area-context';
import { API_URL } from '../utils/userStore';
import { LIMITES, correoValido, validarNombreEmpresa, limpiarEspacios, validarNombrePersona, sinEspacios, soloNombre, textoLibre, REGEX_TEXTO_LIBRE, validarCargo } from '../utils/validaciones';
import { dialDePais, validarTelefonoCompleto } from '../utils/telefono';
import { SOUTH_AMERICA } from '../constants/paises';
import TelefonoInput from '../components/TelefonoInput';
import AvisoInscripcionCerrada, { estadoInscripcion } from '../components/AvisoInscripcionCerrada';
import { Building2, User, Check, FileText, ChevronLeft, CheckCircle2, XCircle, AlertTriangle, HelpCircle, Map as MapIcon, QrCode, Paperclip } from 'lucide-react-native';

// Filtro al escribir según el campo de un participante: nombres sin dígitos ni
// símbolos, cargo con texto básico y correo sin espacios en minúsculas.
const CAMPOS_PERSONA = ['nombre', 'apellido', 'apellidoMaterno', 'cargo', 'correo', 'telefono'] as const;
const ETIQUETAS_PERSONA: Record<(typeof CAMPOS_PERSONA)[number], string> = {
  nombre: 'Nombres *', apellido: 'Apellido paterno *', apellidoMaterno: 'Apellido materno (opcional)',
  cargo: 'Cargo *', correo: 'Correo *', telefono: 'Teléfono *',
};
function filtrarCampoPersona(campo: string, v: string): string {
  if (campo === 'nombre' || campo === 'apellido' || campo === 'apellidoMaterno') return soloNombre(v);
  if (campo === 'cargo') return textoLibre(v);
  if (campo === 'correo') return sinEspacios(v).toLowerCase();
  return v;
}

// Los rubros viven en ../constants/rubros para no repetirlos entre pantallas.

import { RUBROS, RUBROS_CON_OTRO, OTRO } from '../constants/rubros';
import { abrirEnlace } from '../utils/abrirEnlace';
import { URL_PRIVACIDAD } from '../components/CuentaLegal';


// ─── Types ──────────────────────────────────────────────────────────────────
interface EventoPublico {
  id: number;
  nombre: string;
  edicion: string;
  sobreElEvento: string | null;
  urlImagenMapaRecinto: string | null;
  ciudadEvento: string | null;
  paisEvento: string | null;
  montoBaseIncripcionBolivianos: number | null;
  fechaInicioSolicitudes: string | null;
  fechaFinSolicitudes: string | null;
  eventoreglaqr: ReglaqR[];
}
interface ReglaqR { id: number; rangoDesde: number; rangoHasta: number; monto: number; urlQR: string }
interface PaqueteRegistro {
  id: number; nombre: string; objetivo?: string | null; descripcion?: string | null;
  costo: number; credencialesIncluidas: number; maxParticipantes: number;
  tipoParticipacion: 'PRESENCIAL' | 'VIRTUAL' | 'HIBRIDO'; urlQR?: string | null;
}
interface Participante { nombre: string; apellido: string; apellidoMaterno: string; correo: string; cargo: string; telefono: string }

// ─── AppModal ────────────────────────────────────────────────────────────────
type ModalType = 'success' | 'error' | 'warning' | 'confirm';
function AppModal({ visible, type, title, message, onClose, onConfirm }: {
  visible: boolean; type: ModalType; title: string; message: string;
  onClose: () => void; onConfirm?: () => void;
}) {
  const colors: Record<ModalType, { bg: string; border: string; Icon: any; color: string }> = {
    success: { bg: '#f0fdf4', border: '#86efac', Icon: CheckCircle2, color: '#16a34a' },
    error:   { bg: '#fef2f2', border: '#fca5a5', Icon: XCircle, color: '#dc2626' },
    warning: { bg: '#fffbeb', border: '#fcd34d', Icon: AlertTriangle, color: '#d97706' },
    confirm: { bg: '#f0f9ff', border: '#7dd3fc', Icon: HelpCircle, color: '#0284c7' },
  };
  const c = colors[type];
  return (
    <RNModal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', alignItems: 'center', justifyContent: 'center', padding: 24 }}>
        <View style={{ backgroundColor: c.bg, borderWidth: 1, borderColor: c.border, borderRadius: 20, padding: 24, width: '100%', maxWidth: 360 }}>
          <View style={{ alignItems: 'center', marginBottom: 10 }}><c.Icon size={36} color={c.color} /></View>
          <Text style={{ fontSize: 18, fontWeight: '700', color: '#111827', textAlign: 'center', marginBottom: 8 }}>{title}</Text>
          <Text style={{ fontSize: 14, color: '#4b5563', textAlign: 'center', lineHeight: 20, marginBottom: 20 }}>{message}</Text>
          <View style={{ flexDirection: 'row', gap: 12 }}>
            {onConfirm && (
              <TouchableOpacity style={{ flex: 1, backgroundColor: '#fff', borderWidth: 1, borderColor: '#d1d5db', borderRadius: 12, paddingVertical: 12, alignItems: 'center' }} onPress={onClose}>
                <Text style={{ fontWeight: '600', color: '#374151' }}>Cancelar</Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity style={{ flex: 1, backgroundColor: '#5B9A27', borderRadius: 12, paddingVertical: 12, alignItems: 'center' }} onPress={onConfirm ?? onClose}>
              <Text style={{ fontWeight: '700', color: '#fff' }}>{onConfirm ? 'Confirmar' : 'Entendido'}</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </RNModal>
  );
}

// ─── Lightbox ────────────────────────────────────────────────────────────────
function Lightbox({ url, onClose }: { url: string; onClose: () => void }) {
  return (
    <RNModal visible transparent animationType="fade" onRequestClose={onClose}>
      <TouchableOpacity style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.85)', alignItems: 'center', justifyContent: 'center' }} onPress={onClose} activeOpacity={1}>
        <Image source={{ uri: url }} style={{ width: '95%', height: '70%' }} resizeMode="contain" />
        <TouchableOpacity onPress={onClose} style={{ marginTop: 20, backgroundColor: 'rgba(255,255,255,0.2)', borderRadius: 20, paddingHorizontal: 24, paddingVertical: 10 }}>
          <Text style={{ color: '#fff', fontWeight: '600' }}>Cerrar</Text>
        </TouchableOpacity>
      </TouchableOpacity>
    </RNModal>
  );
}

// ─── Picker Modal ─────────────────────────────────────────────────────────────
function PickerModal({ visible, title, items, selected, onSelect, onClose }: {
  visible: boolean; title: string; items: string[]; selected: string;
  onSelect: (v: string) => void; onClose: () => void;
}) {
  return (
    <RNModal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' }}>
        <View style={{ backgroundColor: '#fff', borderTopLeftRadius: 24, borderTopRightRadius: 24, maxHeight: '70%' }}>
          <View style={{ padding: 16, borderBottomWidth: 1, borderBottomColor: '#e5e7eb', flexDirection: 'row', justifyContent: 'space-between' }}>
            <Text style={{ fontSize: 16, fontWeight: '700' }}>{title}</Text>
            <TouchableOpacity onPress={onClose}><Text style={{ color: '#6b7280', fontSize: 16 }}>✕</Text></TouchableOpacity>
          </View>
          <ScrollView keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
            {items.map(item => (
              <TouchableOpacity
                key={item}
                style={{ padding: 16, borderBottomWidth: 1, borderBottomColor: '#f3f4f6', flexDirection: 'row', justifyContent: 'space-between' }}
                onPress={() => { onSelect(item); onClose(); }}
              >
                <Text style={{ fontSize: 14, color: '#111827' }}>{item}</Text>
                {selected === item && <Check size={16} color='#5B9A27' strokeWidth={3} />}
              </TouchableOpacity>
            ))}
          </ScrollView>
        </View>
      </View>
    </RNModal>
  );
}

// ─── StepBar ─────────────────────────────────────────────────────────────────
const STEP_LABELS = ['Empresa', 'Pago', 'Participantes', 'Confirmación'];
function StepBar({ step }: { step: number }) {
  return (
    <View style={{ paddingHorizontal: 20, paddingVertical: 12, backgroundColor: '#fff', borderBottomWidth: 1, borderBottomColor: '#e5e7eb' }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 8 }}>
        {STEP_LABELS.map((label, i) => (
          <React.Fragment key={label}>
            <View style={{ alignItems: 'center' }}>
              <View style={{ width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: i <= step ? '#5B9A27' : '#e5e7eb' }}>
                {i < step ? <Check size={14} color='#fff' strokeWidth={3} /> : <Text style={{ color: i <= step ? '#fff' : '#9ca3af', fontWeight: '700', fontSize: 12 }}>{String(i + 1)}</Text>}
              </View>
              <Text style={{ fontSize: 9, color: i <= step ? '#5B9A27' : '#9ca3af', marginTop: 3, fontWeight: i === step ? '700' : '400' }}>{label}</Text>
            </View>
            {i < STEP_LABELS.length - 1 && (
              <View style={{ flex: 1, height: 2, backgroundColor: i < step ? '#5B9A27' : '#e5e7eb', marginHorizontal: 2, marginBottom: 16 }} />
            )}
          </React.Fragment>
        ))}
      </View>
    </View>
  );
}

// ─── Field ───────────────────────────────────────────────────────────────────
function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <View style={{ marginBottom: 14 }}>
      <Text style={{ fontSize: 13, fontWeight: '600', color: '#374151', marginBottom: 6 }}>{label}</Text>
      {children}
    </View>
  );
}
const inp = { borderWidth: 1, borderColor: '#e5e7eb', borderRadius: 12, paddingHorizontal: 14, paddingVertical: 11, fontSize: 14, backgroundColor: '#fafafa', color: '#111827' };
const selBtn = (hasVal: boolean) => ({ ...inp, flexDirection: 'row' as const, justifyContent: 'space-between' as const, alignItems: 'center' as const });

// ─── Main ────────────────────────────────────────────────────────────────────
function RegistroEmpresaScreen({ navigation, tipo = 'empresa' }: any) {
  const [step, setStep] = useState(0);
  const [evento, setEvento] = useState<EventoPublico | null>(null);
  const [paquetes, setPaquetes] = useState<PaqueteRegistro[]>([]);
  const [paqueteId, setPaqueteId] = useState<number | null>(null);
  const [loadingInit, setLoadingInit] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const [verificando, setVerificando] = useState(false);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const [showParticipants, setShowParticipants] = useState(false);

  const [modal, setModal] = useState<{ visible: boolean; type: ModalType; title: string; message: string; onConfirm?: () => void }>({
    visible: false, type: 'error', title: '', message: '',
  });
  const showModal = (type: ModalType, title: string, message: string, onConfirm?: () => void) =>
    setModal({ visible: true, type, title, message, onConfirm });
  const closeModal = () => setModal(m => ({ ...m, visible: false }));

  // Picker states
  const [showRubros, setShowRubros] = useState(false);
  const [showPaises, setShowPaises] = useState(false);
  const [showCiudades, setShowCiudades] = useState(false);

  // Step 1
  const [nombre, setNombre] = useState('');
  const [rubro, setRubro] = useState('');
  const [pais, setPais] = useState('');
  const [ciudad, setCiudad] = useState('');
  // Texto libre cuando eligen "Otro": la lista fija no cubre todos los países.
  const [paisOtro, setPaisOtro] = useState('');
  const [ciudadOtro, setCiudadOtro] = useState('');
  const [sitioWeb, setSitioWeb] = useState('');
  const [correoEmpresa, setCorreoEmpresa] = useState('');
  const [telefonoWA, setTelefonoWA] = useState('');
  const [descripcion, setDescripcion] = useState('');
  const [oferta, setOferta] = useState('');
  const [demanda, setDemanda] = useState('');
  const [interesesBusqueda, setInteresesBusqueda] = useState<string[]>([]);
  const toggleInteres = (rubroInteres: string) =>
    setInteresesBusqueda((prev) => prev.includes(rubroInteres) ? prev.filter((r) => r !== rubroInteres) : [...prev, rubroInteres]);
  const [numParticipantes, setNumParticipantes] = useState(1);
  const [tipoParticipacion, setTipoParticipacion] = useState<'PRESENCIAL' | 'VIRTUAL' | 'HIBRIDO'>('PRESENCIAL');

  // Step 2
  const [comprobanteUrl, setComprobanteUrl] = useState('');
  const [comprobanteUri, setComprobanteUri] = useState('');
  const [comprobanteNombre, setComprobanteNombre] = useState('');
  const [comprobanteEsPdf, setComprobanteEsPdf] = useState(false);
  const [uploadingFile, setUploadingFile] = useState(false);
  const [confirmadoPago, setConfirmadoPago] = useState(false);

  // Step 3
  const [responsable, setResponsable] = useState<Participante>({ nombre: '', apellido: '', apellidoMaterno: '', correo: '', cargo: '', telefono: '' });
  const [adicionales, setAdicionales] = useState<Participante[]>([]);

  // Step 4
  const [resultado, setResultado] = useState<any>(null);

  // Init
  useEffect(() => {
    Promise.all([
      fetch(`${API_URL}/public/evento`).then(r => r.json()),
      fetch(`${API_URL}/public/paquetes?tipo=${tipo === 'foro' ? 'FORO' : 'EMPRESA'}`).then(r => r.ok ? r.json() : []),
    ])
      .then(([ev, lista]) => {
        setEvento(ev);
        const disponibles = Array.isArray(lista) ? lista : [];
        setPaquetes(disponibles);
        if (disponibles.length > 0) {
          const primero = disponibles[0] as PaqueteRegistro;
          setPaqueteId(primero.id);
          setNumParticipantes(primero.credencialesIncluidas);
          setTipoParticipacion(primero.tipoParticipacion);
        }
      })
      .catch(() => showModal('error', 'Sin conexión', 'No se pudo cargar la información del evento.'))
      .finally(() => setLoadingInit(false));
  }, [tipo]);

  // QR helpers
  const paquete = paquetes.find((p) => p.id === paqueteId) ?? null;
  const totalPago = Number(paquete?.costo ?? 0);
  const urlQRActual = paquete?.urlQR ?? '';

  // File upload
  const pickAndUpload = async () => {
    const result = await DocumentPicker.getDocumentAsync({
      type: ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'],
      copyToCacheDirectory: true,
      multiple: false,
    });
    if (result.canceled || !result.assets?.length) return;
    const asset = result.assets[0];
    if (asset.size && asset.size > 10 * 1024 * 1024) {
      showModal('warning', 'Archivo muy grande', 'El archivo no debe superar los 10 MB.');
      return;
    }
    setUploadingFile(true);
    try {
      const formData = new FormData();
      formData.append('file', { uri: asset.uri, type: asset.mimeType ?? 'application/octet-stream', name: asset.name ?? 'comprobante' } as any);
      const res = await fetch(`${API_URL}/public/imagenes/upload`, { method: 'POST', body: formData });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.message ?? 'Error al subir');
      setComprobanteUrl(data.url);
      setComprobanteUri(asset.uri);
      setComprobanteNombre(asset.name ?? 'Comprobante');
      setComprobanteEsPdf(asset.mimeType === 'application/pdf' || Boolean(asset.name?.toLowerCase().endsWith('.pdf')));
    } catch (err: any) {
      showModal('error', 'Error al subir', err.message ?? 'No se pudo subir el comprobante.');
    } finally { setUploadingFile(false); }
  };

  // Formato de teléfono: dígitos, espacios, +, - o (). Misma regla que en web.
  const validTel = (v: string) => /^[+]?\d[\d\s\-()]{5,19}$/.test(v.trim());

  // Validations
  const validateStep0 = () => {
    const nombreErr = validarNombreEmpresa(nombre);
    if (nombreErr) return nombreErr;
    if (!rubro) return 'Selecciona un rubro.';
    if (!pais) return 'Selecciona un país.';
    if (pais === OTRO && !paisOtro.trim()) return 'Escribe el nombre del país.';
    if (pais !== OTRO && !ciudad) return 'Selecciona una ciudad.';
    if ((pais === OTRO || ciudad === OTRO) && !ciudadOtro.trim()) return 'Escribe el nombre de la ciudad.';
    if (!correoEmpresa.trim()) return 'El correo corporativo es requerido.';
    if (!correoValido(correoEmpresa)) return 'El correo corporativo no es válido.';
    if (!telefonoWA.trim()) return 'El teléfono/WhatsApp es requerido.';
    if (!validTel(telefonoWA)) return 'El teléfono/WhatsApp no es válido. Usa solo dígitos, espacios, +, - o ().';
    if (!paqueteId) return 'Este evento todavía no tiene paquetes de inscripción disponibles.';
    return null;
  };
  const validateStep1 = () => {
    if (!comprobanteUrl) return 'Sube el comprobante de pago.';
    if (!confirmadoPago) return 'Confirma que el pago fue realizado.';
    return null;
  };
  const validateStep2 = () => {
    const errRespNombre = validarNombrePersona(responsable.nombre, 'El nombre del responsable')
      || validarNombrePersona(responsable.apellido, 'El apellido paterno del responsable')
      || (responsable.apellidoMaterno.trim() ? validarNombrePersona(responsable.apellidoMaterno, 'El apellido materno del responsable') : null);
    if (errRespNombre) return errRespNombre;
    if (!responsable.correo.trim()) return 'El correo del responsable es requerido.';
    if (!correoValido(responsable.correo)) return 'El correo del responsable no es válido.';
    const errCargoR = validarCargo(responsable.cargo, 'El cargo del responsable');
    if (errCargoR) return errCargoR;
    if (!responsable.telefono.trim()) return 'El teléfono del responsable es requerido.';
    if (!validTel(responsable.telefono)) return 'El teléfono del responsable no es válido. Usa solo dígitos, espacios, +, - o ().';
    for (const [i, p] of adicionales.entries()) {
      if (!p.nombre.trim() || !p.apellido.trim() || !p.correo.trim() || !p.cargo.trim() || !p.telefono.trim())
        return `Completa todos los campos del participante adicional ${i + 2}.`;
      if (!correoValido(p.correo)) return `El correo del participante adicional ${i + 2} no es válido.`;
      const errNom = validarNombrePersona(p.nombre, `El nombre del participante ${i + 2}`);
      if (errNom) return errNom;
      const errApe = validarNombrePersona(p.apellido, `El apellido paterno del participante ${i + 2}`)
        || (p.apellidoMaterno.trim() ? validarNombrePersona(p.apellidoMaterno, `El apellido materno del participante ${i + 2}`) : null);
      if (errApe) return errApe;
      const errCargoP = validarCargo(p.cargo, `El cargo del participante ${i + 2}`);
      if (errCargoP) return errCargoP;
      if (!validTel(p.telefono)) return `El teléfono del participante adicional ${i + 2} no es válido.`;
    }
    // Un correo y un teléfono por persona; el corporativo no se repite en nadie.
    const corporativo = correoEmpresa.trim().toLowerCase();
    const vistosCorreo = new Map<string, number>();
    const vistosTel = new Map<string, number>();
    for (const [i, p] of [responsable, ...adicionales].entries()) {
      const quien = i === 0 ? 'del responsable' : `del participante ${i + 1}`;
      const otro = (j: number) => (j === 0 ? 'el responsable' : `el participante ${j + 1}`);
      const c = p.correo.trim().toLowerCase();
      if (c === corporativo) return `El correo ${quien} es el mismo que el correo corporativo. Cada correo solo puede usarse una vez: usa un correo personal.`;
      if (vistosCorreo.has(c)) return `El correo ${quien} ya está usado por ${otro(vistosCorreo.get(c)!)}.`;
      vistosCorreo.set(c, i);
      const t = p.telefono.replace(/\D/g, '');
      if (vistosTel.has(t)) return `El teléfono ${quien} ya está usado por ${otro(vistosTel.get(t)!)}.`;
      vistosTel.set(t, i);
    }
    return null;
  };

  // Verifica contra el backend que el correo/teléfono de la empresa no esté
  // ya usado por otra empresa registrada — igual que en la web, se hace aquí
  // mismo (paso Empresa) en vez de dejar que el error aparezca recién al
  // enviar el registro completo.
  const verificarCorreoEmpresa = async (correo: string): Promise<string | null> => {
    if (!correoValido(correo)) return null;
    try {
      const res = await fetch(`${API_URL}/public/verificar-empresa?correo=${encodeURIComponent(correo)}`);
      const data = await res.json();
      return data.existe ? `La empresa "${data.nombreEmpresa}" ya está registrada con este correo para el evento actual.` : null;
    } catch { return null; }
  };
  const verificarTelefono = async (telefono: string, tipo: 'empresa' | 'participante', etiqueta: string, correo?: string): Promise<string | null> => {
    if (!validTel(telefono)) return null;
    try {
      const params = new URLSearchParams({ telefono, tipo, ...(correo ? { correo } : {}) });
      const res = await fetch(`${API_URL}/public/verificar-empresa?${params}`);
      const data = await res.json();
      if (!data.existe) return null;
      return tipo === 'empresa'
        ? `Este teléfono/WhatsApp ya está registrado por la empresa "${data.nombreEmpresa || 'existente'}".`
        : `El teléfono de ${etiqueta} ya está asociado a una cuenta.`;
    } catch { return null; }
  };

  const goNext = async () => {
    if (step === 0) {
      const e = validateStep0();
      if (e) { showModal('warning', 'Campos incompletos', e); return; }
      setVerificando(true);
      try {
        // Verifican campos distintos (correo vs. teléfono): en paralelo en
        // vez de uno tras otro para no duplicar la espera en conexión lenta.
        const [correoErr, telErr] = await Promise.all([
          verificarCorreoEmpresa(correoEmpresa),
          verificarTelefono(telefonoWA, 'empresa', 'la empresa'),
        ]);
        if (correoErr) { showModal('warning', 'Correo ya registrado', correoErr); return; }
        if (telErr) { showModal('warning', 'Teléfono ya registrado', telErr); return; }
      } finally { setVerificando(false); }
    }
    if (step === 1) { const e = validateStep1(); if (e) { showModal('warning', 'Pago pendiente', e); return; } }
    if (step === 2) {
      const e = validateStep2();
      if (e) { showModal('warning', 'Participantes incompletos', e); return; }
      setVerificando(true);
      try {
        // Cada participante se verifica contra un teléfono distinto: en
        // paralelo en vez de uno por uno, mostrando el primer error en el
        // mismo orden que antes (encargado primero, luego cada adicional).
        const [respErr, ...erroresAdicionales] = await Promise.all([
          verificarTelefono(responsable.telefono, 'participante', 'el encargado', responsable.correo),
          ...adicionales.map((p, i) => verificarTelefono(p.telefono, 'participante', `el participante ${i + 2}`, p.correo)),
        ]);
        if (respErr) { showModal('warning', 'Teléfono ya registrado', respErr); return; }
        const primerErrorAdicional = erroresAdicionales.find(Boolean);
        if (primerErrorAdicional) { showModal('warning', 'Teléfono ya registrado', primerErrorAdicional); return; }
      } finally { setVerificando(false); }
      submitRegistro();
      return;
    }
    setStep(s => s + 1);
  };

  const goPrev = () => step === 0 ? navigation.goBack() : setStep(s => s - 1);

  const submitRegistro = async () => {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    try {
      const payload = {
        empresa: {
          nombre: limpiarEspacios(nombre),
          rubro,
          paisNombre: paisFinal,
          ciudadNombre: ciudadFinal,
          sitioWeb: sitioWeb.trim() || null,
          correoCorporativo: correoEmpresa.trim(),
          telefonoWhatsapp: telefonoWA.trim(),
          descripcion: descripcion.trim() || null,
          oferta: oferta.trim() || null,
          demanda: demanda.trim() || null,
          interesesBusqueda: interesesBusqueda.length ? interesesBusqueda.join(', ') : null,
        },
        participacion: { numeroParticipantes: numParticipantes, tipoParticipacion, paquete_id: paqueteId },
        comprobante: { urlComprobante: comprobanteUrl },
        participantes: [
          { nombres: limpiarEspacios(responsable.nombre), apellidoPaterno: limpiarEspacios(responsable.apellido), apellidoMaterno: limpiarEspacios(responsable.apellidoMaterno), cargo: limpiarEspacios(responsable.cargo), correo: responsable.correo.trim(), telefono: responsable.telefono.trim(), esResponsable: true },
          ...adicionales.map(p => ({ nombres: limpiarEspacios(p.nombre), apellidoPaterno: limpiarEspacios(p.apellido), apellidoMaterno: limpiarEspacios(p.apellidoMaterno), cargo: limpiarEspacios(p.cargo), correo: p.correo.trim(), telefono: p.telefono.trim(), esResponsable: false })),
        ],
      };
      const res = await fetch(`${API_URL}/public/registro`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.message ?? 'Error al registrar');
      setResultado(data);
      setStep(3);
    } catch (err: any) {
      showModal('error', 'Error en el registro', err.message ?? 'No se pudo completar el registro.');
    } finally { submittingRef.current = false; setSubmitting(false); }
  };

  if (loadingInit) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: '#f9fafb', alignItems: 'center', justifyContent: 'center' }}>
        <ActivityIndicator size="large" color="#5B9A27" />
        <Text style={{ color: '#6b7280', marginTop: 12 }}>Cargando…</Text>
      </SafeAreaView>
    );
  }

  if (!estadoInscripcion(evento).abierta) return <AvisoInscripcionCerrada evento={evento} onVolver={() => navigation.goBack()} />;

  const paisList = [...Object.keys(SOUTH_AMERICA), OTRO];
  const paisEsOtro = pais === OTRO;
  const ciudadEsOtra = paisEsOtro || ciudad === OTRO;
  const ciudadList = pais && !paisEsOtro ? [...(SOUTH_AMERICA[pais] ?? []), OTRO] : [];
  // Lo que se guarda: el texto escrito cuando eligieron "Otro".
  const paisFinal = (paisEsOtro ? paisOtro : pais).trim();
  const ciudadFinal = (ciudadEsOtra ? ciudadOtro : ciudad).trim();

  // ── Step 4: Confirmation ─────────────────────────────────────
  if (step === 3 && resultado) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: '#f9fafb' }}>
        <StatusBar style="dark" />
        <StepBar step={3} />
        {lightboxUrl && <Lightbox url={lightboxUrl} onClose={() => setLightboxUrl(null)} />}
        <ScrollView keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets contentContainerStyle={{ padding: 20 }}>
          <View style={{ alignItems: 'center', marginBottom: 24 }}>
            <View style={{ width: 72, height: 72, backgroundColor: '#dcfce7', borderRadius: 36, alignItems: 'center', justifyContent: 'center', marginBottom: 12 }}>
              <CheckCircle2 size={40} color='#16a34a' />
            </View>
            <Text style={{ fontSize: 22, fontWeight: '800', color: '#111827', textAlign: 'center' }}>¡Registro completado!</Text>
            <Text style={{ fontSize: 14, color: '#6b7280', textAlign: 'center', marginTop: 8, lineHeight: 20 }}>
              Tu empresa fue registrada. El equipo verificará tu pago y recibirás acceso al sistema.
            </Text>
          </View>

          {/* Stats */}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginBottom: 20 }}>
            <View style={{ flexGrow: 1, flexBasis: 130, minWidth: 0, backgroundColor: '#fff', borderWidth: 1, borderColor: '#e5e7eb', borderRadius: 16, padding: 16, alignItems: 'center' }}>
              <Text style={{ fontSize: 20, fontWeight: '800', color: '#5B9A27' }}>{resultado.empresaevento?.numeroParticipantes ?? numParticipantes}</Text>
              <Text style={{ fontSize: 11, color: '#6b7280', marginTop: 4, textAlign: 'center' }}>Participantes</Text>
            </View>
            <View style={{ flexGrow: 1, flexBasis: 130, minWidth: 0, backgroundColor: '#fff', borderWidth: 1, borderColor: '#e5e7eb', borderRadius: 16, padding: 16, alignItems: 'center' }}>
              <Text style={{ fontSize: 14, fontWeight: '800', color: '#f59e0b' }}>PENDIENTE</Text>
              <Text style={{ fontSize: 11, color: '#6b7280', marginTop: 4, textAlign: 'center' }}>Estado del pago</Text>
            </View>
          </View>

          {/* Empresa */}
          <View style={{ backgroundColor: '#fff', borderWidth: 1, borderColor: '#e5e7eb', borderRadius: 16, padding: 16, marginBottom: 16 }}>
            <Text style={{ fontSize: 12, fontWeight: '700', color: '#5B9A27', marginBottom: 8, textTransform: 'uppercase', letterSpacing: 1 }}>Empresa registrada</Text>
            <Text style={{ fontSize: 16, fontWeight: '700', color: '#111827' }}>{nombre}</Text>
            <Text style={{ fontSize: 13, color: '#6b7280', marginTop: 2 }}>{rubro} · {ciudadFinal}, {paisFinal}</Text>
          </View>

          {/* Ver participantes */}
          <TouchableOpacity
            onPress={() => setShowParticipants(v => !v)}
            style={{ backgroundColor: '#fff', borderWidth: 1, borderColor: '#e5e7eb', borderRadius: 16, padding: 14, alignItems: 'center', marginBottom: 12 }}
          >
            <Text style={{ fontWeight: '600', color: '#374151' }}>{showParticipants ? 'Ocultar participantes' : 'Ver participantes'}</Text>
          </TouchableOpacity>

          {showParticipants && resultado.participantes?.length > 0 && (
            <View style={{ backgroundColor: '#fff', borderWidth: 1, borderColor: '#e5e7eb', borderRadius: 16, padding: 16, marginBottom: 16 }}>
              {resultado.participantes.map((p: any, i: number) => (
                <View key={i} style={{ backgroundColor: '#f9fafb', borderRadius: 12, padding: 12, marginBottom: 8 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minWidth: 0 }}>
                    <View style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: '#dcfce7', alignItems: 'center', justifyContent: 'center' }}>
                      <Text style={{ fontWeight: '700', color: '#166534' }}>{(p.nombres ?? p.nombreCompleto ?? '?')[0]?.toUpperCase()}</Text>
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text numberOfLines={2} style={{ fontSize: 14, fontWeight: '600', color: '#111827', flexShrink: 1 }}>{p.nombres ?? p.nombreCompleto} {p.apellidoPaterno ?? ''}</Text>
                      <Text numberOfLines={1} style={{ fontSize: 12, color: '#6b7280', flexShrink: 1 }}>{p.cargo}</Text>
                      <Text numberOfLines={2} style={{ fontSize: 12, color: '#6b7280', flexShrink: 1 }}>{p.correo}</Text>
                    </View>
                  </View>
                  {p.esResponsable && (
                    <View style={{ alignSelf: 'flex-start', marginTop: 8, backgroundColor: '#dcfce7', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999 }}>
                      <Text style={{ fontSize: 10, fontWeight: '700', color: '#166534' }}>Resp.</Text>
                    </View>
                  )}
                </View>
              ))}
            </View>
          )}

          {/* Event banner */}
          {evento && (
            <View style={{ backgroundColor: '#111827', borderRadius: 20, overflow: 'hidden', marginBottom: 24 }}>
              {evento.urlImagenMapaRecinto ? (
                <TouchableOpacity onPress={() => setLightboxUrl(evento.urlImagenMapaRecinto!)}>
                  <Image source={{ uri: evento.urlImagenMapaRecinto }} style={{ width: '100%', height: 140 }} resizeMode="contain" />
                </TouchableOpacity>
              ) : (
                <View style={{ height: 80, backgroundColor: '#1f2937', alignItems: 'center', justifyContent: 'center' }}>
                  <MapIcon size={30} color='#9ca3af' />
                </View>
              )}
              <View style={{ padding: 16 }}>
                <Text style={{ fontSize: 16, fontWeight: '800', color: '#fff' }}>{evento.nombre}</Text>
                {evento.sobreElEvento && (
                  <Text style={{ fontSize: 12, color: '#d1d5db', marginTop: 6, lineHeight: 18 }} numberOfLines={3}>{evento.sobreElEvento}</Text>
                )}
              </View>
            </View>
          )}

          <TouchableOpacity style={{ backgroundColor: '#5B9A27', borderRadius: 14, paddingVertical: 16, alignItems: 'center' }} onPress={() => navigation.navigate('Login')}>
            <Text style={{ color: '#fff', fontWeight: '700', fontSize: 16 }}>Ir al Login</Text>
          </TouchableOpacity>
        </ScrollView>
      </SafeAreaView>
    );
  }

  // ── Steps 0-2 ───────────────────────────────────────────────
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: '#f9fafb' }}>
      <StatusBar style="dark" />
      <AppModal visible={modal.visible} type={modal.type} title={modal.title} message={modal.message} onClose={closeModal} onConfirm={modal.onConfirm} />
      {lightboxUrl && <Lightbox url={lightboxUrl} onClose={() => setLightboxUrl(null)} />}

      {/* Pickers */}
      <PickerModal visible={showRubros} title="Seleccionar rubro" items={RUBROS_CON_OTRO} selected={rubro} onSelect={setRubro} onClose={() => setShowRubros(false)} />
      <PickerModal visible={showPaises} title="Seleccionar país" items={paisList} selected={pais} onSelect={(v) => { setPais(v); setCiudad(''); setPaisOtro(''); setCiudadOtro(''); }} onClose={() => setShowPaises(false)} />
      <PickerModal visible={showCiudades} title="Seleccionar ciudad" items={ciudadList} selected={ciudad} onSelect={setCiudad} onClose={() => setShowCiudades(false)} />

      {/* Header */}
      <View style={{ backgroundColor: '#fff', borderBottomWidth: 1, borderBottomColor: '#e5e7eb', paddingHorizontal: 16, paddingVertical: 14 }}>
        <Text style={{ fontSize: 16, fontWeight: '700', color: '#111827' }}>Registro de Empresa</Text>
      </View>

      <StepBar step={step} />

      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={{ flex: 1 }}>
        <ScrollView automaticallyAdjustKeyboardInsets contentContainerStyle={{ padding: 20 }} keyboardShouldPersistTaps="handled">

          {/* ─── STEP 0: Empresa ────────────────────────────────── */}
          {step === 0 && (
            <View>
              <Text style={{ fontSize: 20, fontWeight: '800', color: '#111827', marginBottom: 4 }}>Información de la empresa</Text>
              <Text style={{ fontSize: 13, color: '#6b7280', marginBottom: 20 }}>Datos generales de tu organización.</Text>

              <Field label="Nombre de la empresa *">
                <TextInput style={inp} value={nombre} onChangeText={setNombre} maxLength={LIMITES.nombreEmpresa} placeholder="Empresa S.R.L." placeholderTextColor="#9ca3af" />
              </Field>

              <Field label="Rubro *">
                <TouchableOpacity style={selBtn(!!rubro)} onPress={() => setShowRubros(true)}>
                  <Text style={{ color: rubro ? '#111827' : '#9ca3af', fontSize: 14 }}>{rubro || 'Seleccionar rubro…'}</Text>
                  <Text style={{ color: '#9ca3af' }}>▾</Text>
                </TouchableOpacity>
              </Field>

              <Field label="País *">
                <TouchableOpacity style={selBtn(!!pais)} onPress={() => setShowPaises(true)}>
                  <Text style={{ color: pais ? '#111827' : '#9ca3af', fontSize: 14 }}>{pais || 'Seleccionar país…'}</Text>
                  <Text style={{ color: '#9ca3af' }}>▾</Text>
                </TouchableOpacity>
                {paisEsOtro && (
                  <TextInput style={{ ...inp, marginTop: 8 }} value={paisOtro} onChangeText={setPaisOtro}
                    maxLength={45} placeholder="Escribe el nombre del país" placeholderTextColor="#9ca3af" />
                )}
              </Field>

              <Field label="Ciudad *">
                {paisEsOtro ? (
                  <TextInput style={inp} value={ciudadOtro} onChangeText={setCiudadOtro}
                    maxLength={45} placeholder="Escribe el nombre de la ciudad" placeholderTextColor="#9ca3af" />
                ) : (
                  <>
                    <TouchableOpacity
                      style={{ ...selBtn(!!ciudad), opacity: pais ? 1 : 0.5 }}
                      onPress={() => pais ? setShowCiudades(true) : showModal('warning', 'Selecciona un país', 'Primero selecciona un país para ver las ciudades disponibles.')}
                    >
                      <Text style={{ color: ciudad ? '#111827' : '#9ca3af', fontSize: 14 }}>{ciudad || (pais ? 'Seleccionar ciudad…' : 'Selecciona un país primero')}</Text>
                      <Text style={{ color: '#9ca3af' }}>▾</Text>
                    </TouchableOpacity>
                    {ciudadEsOtra && (
                      <TextInput style={{ ...inp, marginTop: 8 }} value={ciudadOtro} onChangeText={setCiudadOtro}
                        maxLength={45} placeholder="Escribe el nombre de la ciudad" placeholderTextColor="#9ca3af" />
                    )}
                  </>
                )}
              </Field>

              <Field label="Correo corporativo *">
                <TextInput style={inp} value={correoEmpresa} onChangeText={setCorreoEmpresa} placeholder="contacto@empresa.com" placeholderTextColor="#9ca3af" keyboardType="email-address" autoCapitalize="none" />
                <Text style={{ fontSize: 11, color: '#9ca3af', marginTop: 4 }}>Recibirá una copia de todos los avisos de la inscripción y servirá para inscribirse en próximas ediciones.</Text>
              </Field>

              <Field label="Teléfono / WhatsApp *">
                <TelefonoInput value={telefonoWA} onChange={setTelefonoWA} dialDefecto={dialDePais(paisFinal)} />
              </Field>

              <Field label="Sitio web">
                <TextInput style={inp} value={sitioWeb} onChangeText={setSitioWeb} placeholder="https://www.empresa.com" placeholderTextColor="#9ca3af" autoCapitalize="none" />
              </Field>

              <Field label="Descripción">
                <TextInput style={{ ...inp, minHeight: 80, textAlignVertical: 'top' }} value={descripcion} onChangeText={(t) => setDescripcion(t.slice(0, LIMITES.descripcion))} maxLength={LIMITES.descripcion} placeholder="Breve descripción…" placeholderTextColor="#9ca3af" multiline numberOfLines={3} />
                <Text style={{ fontSize: 11, color: '#9ca3af', textAlign: 'right', marginTop: 2 }}>{descripcion.length}/{LIMITES.descripcion}</Text>
              </Field>

              <Field label="¿Qué ofrece tu empresa?">
                <TextInput style={{ ...inp, minHeight: 70, textAlignVertical: 'top' }} value={oferta} onChangeText={(t) => setOferta(t.slice(0, LIMITES.oferta))} maxLength={LIMITES.oferta} placeholder="Ej: exportación de café orgánico, servicios de logística…" placeholderTextColor="#9ca3af" multiline numberOfLines={3} />
                <Text style={{ fontSize: 11, color: '#9ca3af', textAlign: 'right', marginTop: 2 }}>{oferta.length}/{LIMITES.oferta}</Text>
              </Field>

              <Field label="¿Qué busca tu empresa?">
                <TextInput style={{ ...inp, minHeight: 70, textAlignVertical: 'top' }} value={demanda} onChangeText={(t) => setDemanda(t.slice(0, LIMITES.demanda))} maxLength={LIMITES.demanda} placeholder="Ej: proveedores de insumos, socios de distribución…" placeholderTextColor="#9ca3af" multiline numberOfLines={3} />
                <Text style={{ fontSize: 11, color: '#9ca3af', textAlign: 'right', marginTop: 2 }}>{demanda.length}/{LIMITES.demanda}</Text>
              </Field>

              <Field label="¿Con qué sectores te interesa reunirte? (opcional)">
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                  {RUBROS.map((r) => {
                    const activo = interesesBusqueda.includes(r);
                    return (
                      <TouchableOpacity key={r} onPress={() => toggleInteres(r)}
                        style={{ paddingHorizontal: 12, paddingVertical: 7, borderRadius: 20, borderWidth: 1, borderColor: activo ? '#5B9A27' : '#e5e7eb', backgroundColor: activo ? '#5B9A27' : '#fff' }}>
                        <Text style={{ fontSize: 12, fontWeight: '600', color: activo ? '#fff' : '#4b5563' }}>{r}</Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
                <Text style={{ fontSize: 11, color: '#9ca3af', marginTop: 8 }}>Usaremos esto para sugerirte empresas afines en el apartado de Oportunidades.</Text>
              </Field>

              {/* Paquete oficial de inscripción */}
              <View style={{ backgroundColor: '#fff', borderWidth: 1, borderColor: '#e5e7eb', borderRadius: 16, padding: 16, marginBottom: 16 }}>
                <Text style={{ fontSize: 14, fontWeight: '700', color: '#111827', marginBottom: 12 }}>Paquete de inscripción *</Text>
                {paquetes.length === 0 ? (
                  <View style={{ borderRadius: 12, backgroundColor: '#fef2f2', padding: 12 }}>
                    <Text style={{ color: '#b91c1c', fontSize: 13 }}>El administrador aún no configuró paquetes para este evento. El registro permanece cerrado.</Text>
                  </View>
                ) : paquetes.map((p) => {
                  const activo = p.id === paqueteId;
                  return <TouchableOpacity key={p.id} activeOpacity={0.8}
                    onPress={() => { setPaqueteId(p.id); setNumParticipantes(p.credencialesIncluidas); setTipoParticipacion(p.tipoParticipacion); setAdicionales([]); }}
                    style={{ borderWidth: 2, borderColor: activo ? '#5B9A27' : '#e5e7eb', backgroundColor: activo ? '#f0fdf4' : '#fff', borderRadius: 14, padding: 13, marginBottom: 10 }}>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 10 }}>
                      <Text style={{ flex: 1, fontWeight: '800', color: '#111827' }}>{p.nombre}</Text>
                      <Text style={{ fontWeight: '800', color: '#166534' }}>Bs {Number(p.costo).toFixed(2)}</Text>
                    </View>
                    {!!p.objetivo && <Text style={{ marginTop: 4, color: '#4b5563', fontSize: 12 }}>{p.objetivo}</Text>}
                    <Text style={{ marginTop: 7, color: '#166534', fontSize: 11, fontWeight: '700' }}>{p.credencialesIncluidas} credencial(es) · {p.tipoParticipacion}</Text>
                  </TouchableOpacity>;
                })}
              </View>
            </View>
          )}

          {/* ─── STEP 1: Pago ────────────────────────────────────── */}
          {step === 1 && (
            <View>
              <Text style={{ fontSize: 20, fontWeight: '800', color: '#111827', marginBottom: 4 }}>Pago</Text>
              <Text style={{ fontSize: 13, color: '#6b7280', marginBottom: 20 }}>Escanea el QR y sube el comprobante.</Text>

              {/* Resumen */}
              <View style={{ backgroundColor: '#f0fdf4', borderWidth: 1, borderColor: '#86efac', borderRadius: 16, padding: 16, marginBottom: 16 }}>
                <Text style={{ fontSize: 12, fontWeight: '700', color: '#166534', marginBottom: 8, textTransform: 'uppercase', letterSpacing: 1 }}>Resumen</Text>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 4 }}>
                  <Text style={{ fontSize: 13, color: '#374151' }}>Participantes</Text>
                  <Text style={{ fontSize: 13, fontWeight: '600', color: '#111827' }}>{numParticipantes}</Text>
                </View>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                  <Text style={{ fontSize: 15, fontWeight: '800', color: '#111827' }}>Total a pagar</Text>
                  <Text style={{ fontSize: 15, fontWeight: '800', color: '#5B9A27' }}>Bs {totalPago.toFixed(2)}</Text>
                </View>
              </View>

              {/* QR */}
              {urlQRActual ? (
                <View style={{ backgroundColor: '#fff', borderWidth: 1, borderColor: '#e5e7eb', borderRadius: 16, padding: 16, alignItems: 'center', marginBottom: 16 }}>
                  <Text style={{ fontSize: 14, fontWeight: '700', color: '#111827', marginBottom: 4 }}>Pago con QR</Text>
                  <Text style={{ fontSize: 12, color: '#6b7280', marginBottom: 12 }}>Toca el QR para ampliarlo</Text>
                  <TouchableOpacity onPress={() => setLightboxUrl(urlQRActual)}>
                    <Image source={{ uri: urlQRActual }} style={{ width: 200, height: 200 }} resizeMode="contain" />
                  </TouchableOpacity>
                  <Text style={{ fontSize: 11, color: '#9ca3af', marginTop: 8, textAlign: 'center' }}>Escanea con tu app de banco o billetera digital</Text>
                </View>
              ) : (
                <View style={{ backgroundColor: '#f9fafb', borderWidth: 1, borderColor: '#e5e7eb', borderRadius: 16, padding: 24, alignItems: 'center', marginBottom: 16 }}>
                  <View style={{ marginBottom: 8 }}><QrCode size={34} color='#9ca3af' /></View>
                  <Text style={{ color: '#6b7280', textAlign: 'center', fontSize: 13 }}>No hay QR configurado. Contacta al administrador.</Text>
                </View>
              )}

              {/* Comprobante upload */}
              <View style={{ backgroundColor: '#fff', borderWidth: 1, borderColor: '#e5e7eb', borderRadius: 16, padding: 16, marginBottom: 16 }}>
                <Text style={{ fontSize: 13, fontWeight: '700', color: '#111827', marginBottom: 12 }}>Comprobante de pago *</Text>
                {comprobanteUrl ? (
                  <View style={{ alignItems: 'center' }}>
                    {comprobanteEsPdf ? (
                      <TouchableOpacity
                        onPress={() => abrirEnlace(comprobanteUrl)}
                        style={{ width: '100%', minHeight: 150, borderRadius: 12, backgroundColor: '#f8fafc', borderWidth: 1, borderColor: '#e2e8f0', alignItems: 'center', justifyContent: 'center', padding: 20 }}
                      >
                        <View style={{ marginBottom: 8 }}><FileText size={40} color='#64748b' /></View>
                        <Text style={{ fontSize: 13, fontWeight: '700', color: '#334155', textAlign: 'center' }}>{comprobanteNombre || 'Comprobante PDF'}</Text>
                        <Text style={{ fontSize: 11, color: '#64748b', marginTop: 6 }}>Toca para abrir el documento completo</Text>
                      </TouchableOpacity>
                    ) : (
                      <TouchableOpacity onPress={() => setLightboxUrl(comprobanteUri || comprobanteUrl)} style={{ width: '100%' }}>
                        <Image source={{ uri: comprobanteUri || comprobanteUrl }} style={{ width: '100%', height: 200, borderRadius: 12 }} resizeMode="contain" />
                        <Text style={{ fontSize: 11, color: '#9ca3af', textAlign: 'center', marginTop: 6 }}>Toca para ampliar</Text>
                      </TouchableOpacity>
                    )}
                    <TouchableOpacity style={{ marginTop: 10 }} onPress={() => { setComprobanteUrl(''); setComprobanteUri(''); setComprobanteNombre(''); setComprobanteEsPdf(false); }}>
                      <Text style={{ color: '#ef4444', fontSize: 13, fontWeight: '600' }}>Quitar archivo</Text>
                    </TouchableOpacity>
                  </View>
                ) : (
                  <TouchableOpacity
                    onPress={pickAndUpload}
                    disabled={uploadingFile}
                    style={{ borderWidth: 2, borderColor: '#d1d5db', borderStyle: 'dashed', borderRadius: 12, padding: 24, alignItems: 'center' }}
                  >
                    {uploadingFile ? <ActivityIndicator color="#5B9A27" /> : (
                      <>
                        <View style={{ marginBottom: 8 }}><Paperclip size={30} color='#9ca3af' /></View>
                        <Text style={{ fontSize: 13, fontWeight: '600', color: '#374151' }}>Seleccionar comprobante</Text>
                        <Text style={{ fontSize: 11, color: '#9ca3af', marginTop: 4 }}>JPG, PNG, WEBP o PDF · Máximo 10 MB</Text>
                      </>
                    )}
                  </TouchableOpacity>
                )}
              </View>

              {/* Confirmación */}
              <TouchableOpacity style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 8 }} onPress={() => setConfirmadoPago(!confirmadoPago)}>
                <View style={{ width: 22, height: 22, borderRadius: 6, borderWidth: 2, borderColor: confirmadoPago ? '#5B9A27' : '#d1d5db', backgroundColor: confirmadoPago ? '#5B9A27' : '#fff', alignItems: 'center', justifyContent: 'center' }}>
                  {confirmadoPago && <Check size={14} color='#fff' strokeWidth={3} />}
                </View>
                <Text style={{ fontSize: 13, color: '#374151', flex: 1 }}>
                  Confirmo que he realizado el pago y adjunto el comprobante correctamente.
                </Text>
              </TouchableOpacity>
            </View>
          )}

          {/* ─── STEP 2: Participantes ───────────────────────────── */}
          {step === 2 && (
            <View>
              <Text style={{ fontSize: 20, fontWeight: '800', color: '#111827', marginBottom: 4 }}>Participantes</Text>
              <Text style={{ fontSize: 13, color: '#6b7280', marginBottom: 20 }}>
                {numParticipantes} participante{numParticipantes > 1 ? 's' : ''} declarados.
              </Text>

              {/* Responsable */}
              <View style={{ backgroundColor: '#fff', borderWidth: 1, borderColor: '#e5e7eb', borderRadius: 16, padding: 16, marginBottom: 16 }}>
                <Text style={{ fontSize: 14, fontWeight: '700', color: '#111827', marginBottom: 12 }}>Responsable principal *</Text>
                {CAMPOS_PERSONA.map(field => (
                  <Field key={field} label={ETIQUETAS_PERSONA[field]}>
                    {field === 'telefono' ? (
                      <TelefonoInput value={responsable.telefono} dialDefecto={dialDePais(paisFinal)} onChange={v => setResponsable(r => ({ ...r, telefono: v }))} />
                    ) : (
                      <TextInput
                        style={inp}
                        value={responsable[field]}
                        onChangeText={v => setResponsable(r => ({ ...r, [field]: filtrarCampoPersona(field, v) }))}
                        placeholder={field === 'correo' ? 'correo@ejemplo.com' : ETIQUETAS_PERSONA[field].replace(/ \*| \(opcional\)/, '')}
                        placeholderTextColor="#9ca3af"
                        keyboardType={field === 'correo' ? 'email-address' : 'default'}
                        autoCapitalize={field === 'correo' ? 'none' : 'words'}
                        maxLength={field === 'correo' ? 105 : field === 'cargo' ? 55 : 65}
                      />
                    )}
                  </Field>
                ))}
              </View>

              {/* Adicionales */}
              {adicionales.map((p, i) => (
                <View key={i} style={{ backgroundColor: '#fff', borderWidth: 1, borderColor: '#e5e7eb', borderRadius: 16, padding: 16, marginBottom: 16 }}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                    <Text style={{ fontSize: 14, fontWeight: '700', color: '#111827' }}>Participante {i + 2}</Text>
                    <TouchableOpacity onPress={() => setAdicionales(arr => arr.filter((_, j) => j !== i))}>
                      <Text style={{ color: '#ef4444', fontSize: 13, fontWeight: '600' }}>Eliminar</Text>
                    </TouchableOpacity>
                  </View>
                  {CAMPOS_PERSONA.map(field => (
                    <Field key={field} label={ETIQUETAS_PERSONA[field]}>
                      {field === 'telefono' ? (
                        <TelefonoInput value={p.telefono} dialDefecto={dialDePais(paisFinal)} onChange={v => setAdicionales(arr => arr.map((x, j) => j === i ? { ...x, telefono: v } : x))} />
                      ) : (
                        <TextInput
                          style={inp}
                          value={p[field]}
                          onChangeText={v => setAdicionales(arr => arr.map((x, j) => j === i ? { ...x, [field]: filtrarCampoPersona(field, v) } : x))}
                          placeholder={field === 'correo' ? 'correo@ejemplo.com' : ETIQUETAS_PERSONA[field].replace(/ \*| \(opcional\)/, '')}
                          placeholderTextColor="#9ca3af"
                          keyboardType={field === 'correo' ? 'email-address' : 'default'}
                          autoCapitalize={field === 'correo' ? 'none' : 'words'}
                          maxLength={field === 'correo' ? 105 : field === 'cargo' ? 55 : 65}
                        />
                      )}
                    </Field>
                  ))}
                </View>
              ))}

              {adicionales.length + 1 < numParticipantes && (
                <TouchableOpacity
                  style={{ borderWidth: 2, borderColor: '#5B9A27', borderStyle: 'dashed', borderRadius: 14, padding: 14, alignItems: 'center', marginBottom: 16 }}
                  onPress={() => setAdicionales(arr => [...arr, { nombre: '', apellido: '', apellidoMaterno: '', correo: '', cargo: '', telefono: '' }])}
                >
                  <Text style={{ color: '#5B9A27', fontWeight: '700', fontSize: 14 }}>+ Agregar participante adicional</Text>
                  <Text style={{ color: '#9ca3af', fontSize: 11, marginTop: 2 }}>{adicionales.length + 1} / {numParticipantes} registrados</Text>
                </TouchableOpacity>
              )}
            </View>
          )}

          {step === 2 && (
            <Text style={{ fontSize: 12, color: '#64748b', textAlign: 'center', marginTop: 4 }}>
              Al enviar tu registro aceptas el tratamiento de tus datos según la{' '}
              <Text style={{ color: '#449D3A', fontWeight: '700' }} onPress={() => abrirEnlace(URL_PRIVACIDAD)}>política de privacidad</Text>.
            </Text>
          )}

          {/* ─── Navigation ─────────────────────────────────────── */}
          <View style={{ flexDirection: 'row', gap: 10, marginTop: 8, marginBottom: 32 }}>
            <TouchableOpacity
              onPress={goPrev}
              disabled={submitting || verificando}
              style={{ flex: 1, borderWidth: 1.5, borderColor: '#5B9A27', borderRadius: 14, paddingVertical: 16, alignItems: 'center', flexDirection: 'row', justifyContent: 'center', gap: 6 }}
            >
              <Text style={{ fontSize: 16, color: '#5B9A27' }}>←</Text>
              <Text style={{ color: '#5B9A27', fontWeight: '700', fontSize: 15 }}>Volver</Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={goNext}
              disabled={submitting || verificando}
              style={{ flex: 2, backgroundColor: '#5B9A27', borderRadius: 14, paddingVertical: 16, alignItems: 'center' }}
            >
              {submitting || verificando ? <ActivityIndicator color="#fff" /> : (
                <Text style={{ color: '#fff', fontWeight: '700', fontSize: 16 }}>
                  {step === 2 ? 'Enviar registro' : 'Continuar'}
                </Text>
              )}
            </TouchableOpacity>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

// ─── Registro Foro (individual, sin pago) ─────────────────────────────────────
function RegistroForoScreen({ navigation }: any) {
  const [nombres, setNombres] = useState('');
  const [apellidos, setApellidos] = useState('');
  const [correo, setCorreo] = useState('');
  const [telefono, setTelefono] = useState('');
  const [profesion, setProfesion] = useState('');
  const [institucion, setInstitucion] = useState('');
  const [paquete, setPaquete] = useState<any>(null);
  const [comprobanteUrl, setComprobanteUrl] = useState('');
  const [uploadingFile, setUploadingFile] = useState(false);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const [enviado, setEnviado] = useState(false);
  const [evento, setEvento] = useState<any>(null);
  const [cargando, setCargando] = useState(true);
  const [modal, setModal] = useState<{ visible: boolean; type: ModalType; title: string; message: string }>({
    visible: false, type: 'error', title: '', message: '',
  });
  const showModal = (type: ModalType, title: string, message: string) => setModal({ visible: true, type, title, message });
  const closeModal = () => setModal((m) => ({ ...m, visible: false }));

  useEffect(() => {
    // También se carga el evento: si la inscripción está cerrada se avisa de
    // entrada, igual que en el registro de empresa.
    Promise.all([
      fetch(`${API_URL}/public/evento`).then((r) => (r.ok ? r.json() : null)).catch(() => null),
      fetch(`${API_URL}/public/paquetes?tipo=FORO`).then((r) => (r.ok ? r.json() : [])).catch(() => []),
    ]).then(([ev, lista]) => {
      if (ev?.id) setEvento(ev);
      if (Array.isArray(lista) && lista.length) setPaquete(lista[0]);
    }).finally(() => setCargando(false));
  }, []);

  const pickComprobante = async () => {
    const result = await DocumentPicker.getDocumentAsync({
      type: ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'],
      copyToCacheDirectory: true,
      multiple: false,
    });
    if (result.canceled || !result.assets?.length) return;
    const asset = result.assets[0];
    if (asset.size && asset.size > 10 * 1024 * 1024) {
      showModal('warning', 'Archivo muy grande', 'El archivo no debe superar los 10 MB.');
      return;
    }
    setUploadingFile(true);
    try {
      const formData = new FormData();
      formData.append('file', { uri: asset.uri, type: asset.mimeType ?? 'application/octet-stream', name: asset.name ?? 'comprobante' } as any);
      const res = await fetch(`${API_URL}/public/imagenes/upload`, { method: 'POST', body: formData });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.message ?? 'Error al subir');
      setComprobanteUrl(data.url);
    } catch (err: any) {
      showModal('error', 'Error al subir', err.message ?? 'No se pudo subir el comprobante.');
    } finally {
      setUploadingFile(false);
    }
  };

  const enviar = async () => {
    const errNombres = validarNombrePersona(nombres, 'Tus nombres');
    if (errNombres) return showModal('warning', 'Revisa tus datos', errNombres);
    const errApellidos = validarNombrePersona(apellidos, 'Tus apellidos');
    if (errApellidos) return showModal('warning', 'Revisa tus datos', errApellidos);
    if (!correoValido(correo)) return showModal('warning', 'Falta un dato', 'Escribe un correo válido.');
    const errTel = validarTelefonoCompleto(telefono, 'Tu teléfono');
    if (errTel) return showModal('warning', 'Falta un dato', errTel);
    const errProf = validarCargo(profesion, 'La profesión u ocupación', false);
    if (errProf) return showModal('warning', 'Revisa tus datos', errProf);
    const errInst = validarCargo(institucion, 'La institución u organización', true, 55);
    if (errInst) return showModal('warning', 'Revisa tus datos', errInst);
    if (!comprobanteUrl) return showModal('warning', 'Falta el comprobante', 'Sube tu comprobante de pago para completar el registro.');
    if (submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    try {
      const res = await fetch(`${API_URL}/public/registro-foro`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nombres: nombres.trim(), apellidoPaterno: apellidos.trim(), correo: correo.trim(), telefono: telefono.trim(),
          profesion: profesion.trim(), institucion: institucion.trim(),
          paquete_id: paquete?.id ?? null, comprobante: { urlComprobante: comprobanteUrl },
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.message || 'No se pudo completar el registro.');
      setEnviado(true);
    } catch (e: any) {
      showModal('error', 'No se pudo registrar', e.message ?? 'Error de red');
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  if (cargando) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: '#f9fafb', alignItems: 'center', justifyContent: 'center' }}>
        <ActivityIndicator size="large" color="#449D3A" />
      </SafeAreaView>
    );
  }
  if (!estadoInscripcion(evento).abierta) return <AvisoInscripcionCerrada evento={evento} quien="al foro" onVolver={() => navigation.goBack()} />;

  if (enviado) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: '#fff' }}>
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32 }}>
          <View style={{ width: 72, height: 72, borderRadius: 36, backgroundColor: '#f0fdf4', alignItems: 'center', justifyContent: 'center', marginBottom: 20 }}>
            <Check size={36} color="#449D3A" strokeWidth={3} />
          </View>
          <Text style={{ fontSize: 20, fontWeight: '800', color: '#111827', marginBottom: 8, textAlign: 'center' }}>¡Registro recibido!</Text>
          <Text style={{ fontSize: 14, color: '#6b7280', textAlign: 'center', marginBottom: 24, lineHeight: 20 }}>
            Revisamos tu comprobante y te avisaremos por correo a <Text style={{ fontWeight: '700', color: '#374151' }}>{correo}</Text> apenas tu cuenta quede habilitada.
          </Text>
          <TouchableOpacity onPress={() => navigation.replace('Login')}
            style={{ backgroundColor: '#449D3A', borderRadius: 12, paddingVertical: 14, paddingHorizontal: 28 }}>
            <Text style={{ color: '#fff', fontWeight: '700', fontSize: 15 }}>Ir a iniciar sesión</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: '#fff' }}>
      <StatusBar style="dark" />
      <AppModal {...modal} onClose={closeModal} />
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={{ padding: 20 }} keyboardShouldPersistTaps="handled">
          <Text style={{ fontSize: 22, fontWeight: '800', color: '#111827', marginBottom: 4 }}>Registro · Foro Personal</Text>
          <Text style={{ fontSize: 13, color: '#6b7280', marginBottom: 24 }}>
            Inscripción individual: comunicados, cronograma en vivo, galería y tu credencial de acceso.
          </Text>

          <Field label="Nombres *">
            <TextInput style={inp} value={nombres} onChangeText={(v) => setNombres(soloNombre(v))} autoCapitalize="words" maxLength={105} placeholder="Tus nombres" placeholderTextColor="#9ca3af" />
          </Field>
          <Field label="Apellidos *">
            <TextInput style={inp} value={apellidos} onChangeText={(v) => setApellidos(soloNombre(v))} autoCapitalize="words" maxLength={65} placeholder="Tus apellidos" placeholderTextColor="#9ca3af" />
          </Field>
          <Field label="Correo electrónico *">
            <TextInput style={inp} value={correo} onChangeText={(v) => setCorreo(sinEspacios(v).toLowerCase())} maxLength={105} keyboardType="email-address" autoCapitalize="none" placeholder="correo@ejemplo.com" placeholderTextColor="#9ca3af" />
          </Field>
          <Field label="Teléfono *">
            <TelefonoInput value={telefono} onChange={setTelefono} />
          </Field>
          <Field label="Profesión / Ocupación">
            <TextInput style={inp} value={profesion} onChangeText={(v) => setProfesion(textoLibre(v))} maxLength={55} placeholder="Ej: Ingeniero comercial" placeholderTextColor="#9ca3af" />
          </Field>
          <Field label="Institución *">
            <TextInput style={inp} value={institucion} onChangeText={(v) => setInstitucion(textoLibre(v))} maxLength={55} placeholder="Empresa, universidad u organización" placeholderTextColor="#9ca3af" />
          </Field>

          <View style={{ marginTop: 10, paddingTop: 18, borderTopWidth: 1, borderTopColor: '#f3f4f6' }}>
            <Text style={{ fontSize: 15, fontWeight: '800', color: '#111827', marginBottom: 4 }}>Pago de inscripción</Text>
            <Text style={{ fontSize: 13, color: '#6b7280', marginBottom: 12 }}>
              {paquete ? `Costo: Bs. ${Number(paquete.costo)}. Realiza el pago y sube tu comprobante.` : 'Realiza el pago de tu inscripción y sube tu comprobante para que lo verifiquemos.'}
            </Text>
            {!!paquete?.urlQR && (
              <TouchableOpacity onPress={() => setLightboxUrl(paquete.urlQR)} style={{ alignSelf: 'center', marginBottom: 12, width: '100%', alignItems: 'center' }}>
                <Image source={{ uri: paquete.urlQR }} style={{ width: 300, maxWidth: '100%', aspectRatio: 0.75, borderRadius: 12, borderWidth: 1, borderColor: '#e5e7eb', backgroundColor: '#fff' }} resizeMode="contain" />
              </TouchableOpacity>
            )}
            {comprobanteUrl ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: '#f0fdf4', borderWidth: 1, borderColor: '#bbf7d0', borderRadius: 12, padding: 12 }}>
                {comprobanteUrl.toLowerCase().includes('.pdf') ? (
                  <View style={{ width: 40, height: 40, borderRadius: 8, backgroundColor: '#fff', borderWidth: 1, borderColor: '#bbf7d0', alignItems: 'center', justifyContent: 'center' }}>
                    <FileText size={20} color="#449D3A" />
                  </View>
                ) : (
                  <TouchableOpacity onPress={() => setLightboxUrl(comprobanteUrl)}>
                    <Image source={{ uri: comprobanteUrl }} style={{ width: 40, height: 40, borderRadius: 8, borderWidth: 1, borderColor: '#bbf7d0' }} resizeMode="contain" />
                  </TouchableOpacity>
                )}
                <Text style={{ flex: 1, fontSize: 13, color: '#374151' }}>Comprobante cargado correctamente.</Text>
                <TouchableOpacity onPress={pickComprobante}>
                  <Text style={{ fontSize: 12, fontWeight: '700', color: '#449D3A' }}>Cambiar</Text>
                </TouchableOpacity>
              </View>
            ) : (
              <TouchableOpacity onPress={pickComprobante} disabled={uploadingFile}
                style={{ borderWidth: 2, borderStyle: 'dashed', borderColor: uploadingFile ? '#449D3A' : '#e5e7eb', borderRadius: 12, padding: 20, alignItems: 'center', backgroundColor: uploadingFile ? '#f0fdf4' : '#fafafa' }}>
                {uploadingFile ? <ActivityIndicator color="#449D3A" /> : (
                  <Text style={{ fontSize: 13, fontWeight: '700', color: '#374151' }}>Toca para subir tu comprobante *</Text>
                )}
              </TouchableOpacity>
            )}
          </View>

          <View style={{ flexDirection: 'row', gap: 10, marginTop: 20 }}>
            <TouchableOpacity onPress={() => navigation.goBack()} disabled={submitting}
              style={{ flex: 1, borderWidth: 1.5, borderColor: '#5B9A27', borderRadius: 12, paddingVertical: 15, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 4, opacity: submitting ? 0.5 : 1 }}>
              <ChevronLeft size={16} color="#5B9A27" />
              <Text style={{ color: '#5B9A27', fontWeight: '700', fontSize: 15 }}>Volver</Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={enviar}
              disabled={submitting}
              style={{ flex: 2, backgroundColor: '#449D3A', borderRadius: 12, paddingVertical: 15, alignItems: 'center', justifyContent: 'center', opacity: submitting ? 0.7 : 1 }}
            >
              {submitting ? <ActivityIndicator color="#fff" /> : <Text style={{ color: '#fff', fontWeight: '700', fontSize: 15 }}>Completar registro</Text>}
            </TouchableOpacity>
          </View>
          <Text style={{ fontSize: 11, color: '#9ca3af', textAlign: 'center', marginTop: 14 }}>
            Tu registro quedará pendiente de verificación de pago; te avisaremos por correo cuando esté habilitado.
          </Text>
        </ScrollView>
      </KeyboardAvoidingView>
      {lightboxUrl && <Lightbox url={lightboxUrl} onClose={() => setLightboxUrl(null)} />}
    </SafeAreaView>
  );
}

// ─── Selector inicial ──────────────────────────────────────────────────────────
function SelectorTipoRegistro({ onElegir, onLogin, onReinscripcion }: { onElegir: (tipo: 'empresa' | 'foro') => void; onLogin: () => void; onReinscripcion: () => void }) {
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: '#fff' }}>
      <StatusBar style="dark" />
      <View style={{ flex: 1, padding: 20, justifyContent: 'center' }}>
        <Text style={{ fontSize: 22, fontWeight: '800', color: '#111827', textAlign: 'center', marginBottom: 6 }}>
          ¿Cómo quieres registrarte?
        </Text>
        <Text style={{ fontSize: 13, color: '#6b7280', textAlign: 'center', marginBottom: 28 }}>
          Elige la opción que corresponde a tu inscripción en el evento.
        </Text>
        <TouchableOpacity onPress={() => onElegir('empresa')}
          style={{ backgroundColor: '#fff', borderWidth: 2, borderColor: '#f3f4f6', borderRadius: 18, padding: 20, marginBottom: 14 }}>
          <View style={{ width: 48, height: 48, borderRadius: 14, backgroundColor: '#f0fdf4', alignItems: 'center', justifyContent: 'center', marginBottom: 12 }}>
            <Building2 size={24} color="#449D3A" />
          </View>
          <Text style={{ fontSize: 16, fontWeight: '800', color: '#111827', marginBottom: 4 }}>Empresa</Text>
          <Text style={{ fontSize: 13, color: '#6b7280', lineHeight: 18 }}>
            Reuniones de negocios, mesas, mensajería con otras empresas y todo el paquete de inscripción empresarial.
          </Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={() => onElegir('foro')}
          style={{ backgroundColor: '#fff', borderWidth: 2, borderColor: '#f3f4f6', borderRadius: 18, padding: 20 }}>
          <View style={{ width: 48, height: 48, borderRadius: 14, backgroundColor: '#f0fdf4', alignItems: 'center', justifyContent: 'center', marginBottom: 12 }}>
            <User size={24} color="#449D3A" />
          </View>
          <Text style={{ fontSize: 16, fontWeight: '800', color: '#111827', marginBottom: 4 }}>Foro · Personal</Text>
          <Text style={{ fontSize: 13, color: '#6b7280', lineHeight: 18 }}>
            Inscripción individual: comunicados, cronograma en vivo, galería del evento y tu credencial de acceso.
          </Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={onReinscripcion} activeOpacity={0.85}
          style={{ marginTop: 14, borderWidth: 1, borderColor: '#cfe7c9', backgroundColor: '#f3faf1', borderRadius: 16, padding: 14, alignItems: 'center' }}>
          <Text style={{ fontSize: 14, fontWeight: '800', color: '#2f7a27' }}>¿Ya fuiste parte de una edición anterior?</Text>
          <Text style={{ fontSize: 12, color: '#4b7f44', marginTop: 2 }}>Usa el correo corporativo y no vuelvas a llenar los datos →</Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={onLogin} style={{ marginTop: 26, alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 8, paddingHorizontal: 12 }}>
          <ChevronLeft size={16} color="#6b7280" />
          <Text style={{ fontSize: 14, fontWeight: '700', color: '#6b7280' }}>Volver a iniciar sesión</Text>
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

export default function RegistroScreen({ navigation }: any) {
  const [tipo, setTipo] = useState<'empresa' | 'foro' | null>(null);
  if (tipo === 'empresa') return <RegistroEmpresaScreen navigation={{ ...navigation, goBack: () => setTipo(null) }} />;
  if (tipo === 'foro') return <RegistroForoScreen navigation={{ ...navigation, goBack: () => setTipo(null) }} />;
  return <SelectorTipoRegistro onElegir={setTipo} onLogin={() => navigation.replace('Login')} onReinscripcion={() => navigation.replace('Reinscripcion')} />;
}
