import React, { useState, useCallback, useEffect, useRef } from 'react';
import {
  View, Text, ScrollView, TouchableOpacity, TextInput,
  ActivityIndicator, RefreshControl, StyleSheet, Modal, Image, Linking,
} from 'react-native';
import ImagenLightbox from '../../components/ImagenLightbox';
import KeyboardSafeView from '../../components/KeyboardSafeView';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import * as ImagePicker from 'expo-image-picker';
import { permisoGaleria } from '../../utils/permisosMedia';
import {
  User, Building2, LogOut, Edit3, UserPlus, UserX,
  ShieldCheck, Users, CreditCard, AlertCircle, Check, X, Upload,
  Hash, ExternalLink, CheckCircle2, Camera, Eye, EyeOff,
} from 'lucide-react-native';
import { API_URL, userStore } from '../../utils/userStore';
import { LIMITES, validarNombreEmpresa, validarNombrePersona, validarTelefono } from '../../utils/validaciones';
import { RUBROS } from '../../constants/rubros';
import { useModal } from '../../components/AppModal';
import { abrirEnlace } from '../../utils/abrirEnlace';
import CuentaLegal from '../../components/CuentaLegal';
import { cerrarSesion } from '../../utils/cerrarSesion';
import { soloNombre, textoLibre, sinEspacios, validarCargo } from '../../utils/validaciones';
import TelefonoInput from '../../components/TelefonoInput';

import { normalizarSitioWeb } from '../../utils/validarAltaEmpresa';
import { errorTexto } from '../../utils/validarTexto';
const GREEN = '#449D3A';

export default function EmpresaPerfilScreen({ navigation }: any) {
  const { show, modal } = useModal();
  const [perfil,      setPerfil]      = useState<any>(null);
  const [empresa,     setEmpresa]     = useState<any>(null);
  const [participantes, setParticipantes] = useState<any>(null);
  const [loading,     setLoading]     = useState(true);
  const [refreshing,  setRefreshing]  = useState(false);
  const [error,       setError]       = useState('');

  // Edit perfil modal
  const [editModal,   setEditModal]   = useState(false);
  const [editNombre,  setEditNombre]  = useState('');
  const [editApellidoP, setEditApellidoP] = useState('');
  const [editApellidoM, setEditApellidoM] = useState('');
  const [editTel,     setEditTel]     = useState('');
  const [editCargo,   setEditCargo]   = useState('');
  const [saving,      setSaving]      = useState(false);
  const savingRef = useRef(false);
  const [saveError,   setSaveError]   = useState('');
  const [saveOk,      setSaveOk]      = useState(false);

  // Add participant modal
  const [addModal,    setAddModal]    = useState(false);
  const [addNombre,   setAddNombre]   = useState('');
  const [addApellido, setAddApellido] = useState('');
  const [addCorreo,   setAddCorreo]   = useState('');
  const [addTel,      setAddTel]      = useState('');
  const [addCargo,    setAddCargo]    = useState('');
  const [adding,      setAdding]      = useState(false);
  const addingRef = useRef(false);
  const [addError,    setAddError]    = useState('');
  const [addOk,       setAddOk]       = useState(false);

  // Change password via email code
  const [passModal,   setPassModal]   = useState(false);
  const [passStep,    setPassStep]    = useState<'sending'|'code'|'success'>('code');
  const [resetCodigo, setResetCodigo] = useState('');
  const [passNueva,   setPassNueva]   = useState('');
  const [passConf,    setPassConf]    = useState('');
  const [mostrarPass, setMostrarPass] = useState(false);
  const [passLoading, setPassLoading] = useState(false);
  const passLoadingRef = useRef(false);
  const enviandoCodigoRef = useRef(false);
  const [passError,   setPassError]   = useState('');

  // Additional payment modal
  const [pagoModal,     setPagoModal]     = useState(false);
  const [pagoCant,      setPagoCant]      = useState('1');
  const [pagoUrl,       setPagoUrl]       = useState('');
  const [pagoPreview,   setPagoPreview]   = useState<string | null>(null);
  const [pagoMonto,     setPagoMonto]     = useState('');
  const [pagoQr,        setPagoQr]        = useState<string | null>(null);
  const [pagandoAd,     setPagandoAd]     = useState(false);
  const pagandoAdRef = useRef(false);
  const [pagoUploading, setPagoUploading] = useState(false);
  const pagoUploadingRef = useRef(false);
  const [pagoError,     setPagoError]     = useState('');
  const [pagoOk,        setPagoOk]        = useState(false);

  // Datos generales de la empresa (nombre/sitio web/descripción) — solo
  // encargado edita; rubro y correo corporativo los gestiona el equipo del evento.
  const [empresaModal,  setEmpresaModal]  = useState(false);
  const [empNombre,     setEmpNombre]     = useState('');
  const [empSitioWeb,   setEmpSitioWeb]   = useState('');
  const [empDescripcion, setEmpDescripcion] = useState('');
  const [empSaving,     setEmpSaving]     = useState(false);
  const empSavingRef = useRef(false);
  const [empError,      setEmpError]      = useState('');
  const [empOk,         setEmpOk]         = useState(false);

  // Ficha comercial (oferta / demanda / intereses) — solo encargado edita
  const [comercialModal,  setComercialModal]  = useState(false);
  const [comOferta,       setComOferta]       = useState('');
  const [comDemanda,      setComDemanda]      = useState('');
  const [comIntereses,    setComIntereses]    = useState('');
  const [comercialSaving, setComercialSaving] = useState(false);
  const comercialSavingRef = useRef(false);
  const [comercialError,  setComercialError]  = useState('');
  const [comercialOk,     setComercialOk]     = useState(false);

  const user = userStore.get();
  // El rol FORO asiste al evento sin oferta comercial que publicar.
  const esForo = user?.rolEvento === 'FORO';
  // El auspiciador entra con rol EMPRESA pero su inscripción se crea con
  // rubro 'Auspiciador': como el foro, asiste sin oferta comercial ni paquete.
  const esAuspiciador = empresa?.rubro === 'Auspiciador';
  const sinPerfilComercial = esForo || esAuspiciador;
  const [subiendoFoto, setSubiendoFoto] = useState(false);
  const subiendoFotoRef = useRef(false);
  const [subiendoLogo, setSubiendoLogo] = useState(false);
  const subiendoLogoRef = useRef(false);
  const [activandoId, setActivandoId] = useState<any>(null);
  const activandoRef = useRef<any>(null);

  // Selecciona una foto de la galería, la sube y la guarda como foto de perfil.
  const cambiarFoto = async () => {
    if (subiendoFotoRef.current) return;
    const perm = await permisoGaleria();
    if (!perm.granted) { setError('Se necesita permiso para acceder a la galería.'); return; }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.85,
    });
    if (result.canceled || !result.assets?.length) return;
    const asset = result.assets[0];
    if (asset.fileSize && asset.fileSize > 10 * 1024 * 1024) {
      setError('La imagen no puede superar 10 MB.');
      return;
    }
    subiendoFotoRef.current = true;
    setSubiendoFoto(true);
    setError('');
    try {
      const fd = new FormData();
      fd.append('file', { uri: asset.uri, name: 'perfil.jpg', type: asset.mimeType || 'image/jpeg' } as any);
      const up = await fetch(`${API_URL}/public/imagenes/upload`, { method: 'POST', body: fd });
      const upData = await up.json().catch(() => ({}));
      if (!up.ok || !upData.url) throw new Error(upData?.message || 'No se pudo subir la imagen.');

      const res = await fetch(`${API_URL}/empresa/perfil`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ euId: perfil?.empresaUsuarioId, urlFotoPerfil: upData.url }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.message || 'No se pudo guardar la foto.');
      await userStore.set({ ...userStore.get(), urlFotoPerfil: upData.url });
      fetchAll();
    } catch (e: any) {
      setError(e.message || 'Error al cambiar la foto. Revisa tu conexión e intenta de nuevo.');
    } finally {
      setSubiendoFoto(false);
      subiendoFotoRef.current = false;
    }
  };

  const cambiarFotoEmpresa = async () => {
    if (subiendoLogoRef.current) return;
    if (!perfil?.esResponsable) return;
    const perm = await permisoGaleria();
    if (!perm.granted) { setError('Se necesita permiso para acceder a la galería.'); return; }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.85,
    });
    if (result.canceled || !result.assets?.length) return;
    const asset = result.assets[0];
    if (asset.fileSize && asset.fileSize > 10 * 1024 * 1024) {
      setError('La imagen no puede superar 10 MB.');
      return;
    }
    subiendoLogoRef.current = true;
    setSubiendoLogo(true);
    setError('');
    try {
      const fd = new FormData();
      fd.append('file', { uri: asset.uri, name: 'empresa.jpg', type: asset.mimeType || 'image/jpeg' } as any);
      const up = await fetch(`${API_URL}/public/imagenes/upload`, { method: 'POST', body: fd });
      const upData = await up.json();
      if (!up.ok || !upData.url) throw new Error(upData?.message || 'No se pudo subir la imagen');
      const res = await fetch(`${API_URL}/empresa/ficha/logo`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ euId: perfil.empresaUsuarioId, urlFotoPerfil: upData.url }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.message || 'No se pudo guardar la imagen de la empresa');
      await fetchAll();
      show({ type: 'success', title: 'Imagen actualizada', message: 'La imagen de la empresa se guardó correctamente.' });
    } catch (e: any) {
      setError(e.message || 'Error al cambiar la imagen de la empresa');
    } finally {
      setSubiendoLogo(false);
      subiendoLogoRef.current = false;
    }
  };

  const fetchAll = useCallback(async () => {
    if (!user?.id) { setLoading(false); return; }
    setError('');
    try {
      const [perfRes, ctxRes] = await Promise.all([
        fetch(`${API_URL}/empresa/perfil?usuarioId=${user.id}`),
        fetch(`${API_URL}/empresa/mi-empresa?usuarioId=${user.id}`),
      ]);
      const perfData = perfRes.ok ? await perfRes.json() : null;
      const ctxData  = ctxRes.ok  ? await ctxRes.json()  : null;
      setPerfil(perfData);
      setEmpresa(ctxData);

      if (ctxData?.empresaeventoId) {
        const partRes = await fetch(`${API_URL}/empresa/participantes?eeId=${ctxData.empresaeventoId}`);
        if (partRes.ok) setParticipantes(await partRes.json());
      }
    } catch (e: any) {
      setError(e.message || 'Error cargando perfil');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [user?.id]);

  useFocusEffect(useCallback(() => { fetchAll(); }, [fetchAll]));

  const openEdit = () => {
    setEditNombre(perfil?.usuario?.nombres ?? user?.nombres ?? '');
    setEditApellidoP(perfil?.usuario?.apellidoPaterno ?? user?.apellidoPaterno ?? '');
    setEditApellidoM(perfil?.usuario?.apellidoMaterno ?? user?.apellidoMaterno ?? '');
    setEditTel(perfil?.usuario?.telefono ?? '');
    setEditCargo(perfil?.cargo ?? '');
    setSaveError(''); setSaveOk(false);
    setEditModal(true);
  };

  const handleSavePerfil = async () => {
    if (savingRef.current) return;
    const errNom = validarNombrePersona(editNombre, 'El nombre');
    if (errNom) { setSaveError(errNom); return; }
    const errApeP = validarNombrePersona(editApellidoP, 'El apellido paterno');
    if (errApeP) { setSaveError(errApeP); return; }
    if (editApellidoM.trim()) {
      const errApeM = validarNombrePersona(editApellidoM, 'El apellido materno');
      if (errApeM) { setSaveError(errApeM); return; }
    }
    const errTel = validarTelefono(editTel);
    if (errTel) { setSaveError(errTel); return; }
    if (editCargo.trim()) {
      const errCargo = validarCargo(editCargo);
      if (errCargo) { setSaveError(errCargo); return; }
    }
    savingRef.current = true;
    setSaveError(''); setSaving(true);
    try {
      const res = await fetch(`${API_URL}/empresa/perfil`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          euId:    perfil?.empresaUsuarioId,
          nombres: editNombre.trim(),
          apellidoPaterno: editApellidoP.trim(),
          apellidoMaterno: editApellidoM.trim(),
          telefono: editTel.trim(),
          cargo: editCargo.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.message || 'Error al guardar');
      setSaveOk(true);
      fetchAll();
    } catch (e: any) {
      setSaveError(e.message || 'Error de red');
    } finally {
      setSaving(false);
      savingRef.current = false;
    }
  };

  const openEmpresa = () => {
    setEmpNombre(empresa?.empresa?.nombre ?? '');
    setEmpSitioWeb(empresa?.empresa?.sitioWeb ?? '');
    setEmpDescripcion(empresa?.empresa?.descripcion ?? '');
    setEmpError(''); setEmpOk(false);
    setEmpresaModal(true);
  };

  const handleSaveEmpresa = async () => {
    if (empSavingRef.current) return;
    const errNom = validarNombreEmpresa(empNombre);
    if (errNom) { setEmpError(errNom); return; }
    if (normalizarSitioWeb(empSitioWeb) === false) { setEmpError('El sitio web no es válido (ej: https://miempresa.com).'); return; }
    const errDesc = errorTexto(empDescripcion, 'La descripción', { min: 10, max: 1000, minLetras: 5, obligatorio: false });
    if (errDesc) { setEmpError(errDesc); return; }
    empSavingRef.current = true;
    setEmpError(''); setEmpSaving(true);
    try {
      const res = await fetch(`${API_URL}/empresa/ficha`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          euId: perfil?.empresaUsuarioId,
          nombre: empNombre.trim(),
          sitioWeb: empSitioWeb.trim(),
          descripcion: empDescripcion.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.message || 'Error al guardar');
      setEmpOk(true);
      fetchAll();
    } catch (e: any) {
      setEmpError(e.message || 'Error de red');
    } finally {
      setEmpSaving(false);
      empSavingRef.current = false;
    }
  };

  const openComercial = () => {
    setComOferta(empresa?.empresa?.oferta ?? '');
    setComDemanda(empresa?.empresa?.demanda ?? '');
    setComIntereses(empresa?.empresa?.interesesBusqueda ?? '');
    setComercialError(''); setComercialOk(false);
    setComercialModal(true);
  };

  const handleSaveComercial = async () => {
    if (comercialSavingRef.current) return;
    comercialSavingRef.current = true;
    setComercialError(''); setComercialSaving(true);
    try {
      const res = await fetch(`${API_URL}/empresa/perfil-comercial`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          euId: perfil?.empresaUsuarioId,
          oferta: comOferta.trim(),
          demanda: comDemanda.trim(),
          interesesBusqueda: comIntereses.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.message || 'Error al guardar');
      setComercialOk(true);
      fetchAll();
    } catch (e: any) {
      setComercialError(e.message || 'Error de red');
    } finally {
      setComercialSaving(false);
      comercialSavingRef.current = false;
    }
  };

  const openAddParticipant = () => {
    setAddNombre(''); setAddApellido(''); setAddCorreo('');
    setAddTel(''); setAddCargo(''); setAddError(''); setAddOk(false);
    setAddModal(true);
  };

  const handleAddParticipant = async () => {
    if (addingRef.current) return;
    addingRef.current = true;
    const errNom = validarNombrePersona(addNombre, 'El nombre');
    if (errNom) { setAddError(errNom); addingRef.current = false; return; }
    const errApe = validarNombrePersona(addApellido, 'El apellido paterno');
    if (errApe) { setAddError(errApe); addingRef.current = false; return; }
    if (!addCorreo.trim()) {
      setAddError('El correo es obligatorio.');
      addingRef.current = false;
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(addCorreo.trim())) {
      setAddError('El correo electrónico no es válido.');
      addingRef.current = false;
      return;
    }
    const errTel = validarTelefono(addTel);
    if (errTel) { setAddError(errTel); addingRef.current = false; return; }
    const errCargo = validarCargo(addCargo);
    if (errCargo) { setAddError(errCargo); addingRef.current = false; return; }
    setAddError(''); setAdding(true);
    try {
      const eeId = empresa?.empresaeventoId;
      const res = await fetch(`${API_URL}/empresa/participantes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eeId,
          euEncargadoId: perfil?.empresaUsuarioId,
          nombres:         addNombre.trim(),
          apellidoPaterno: addApellido.trim(),
          correo:          addCorreo.trim(),
          telefono:        addTel.trim(),
          cargo:           addCargo.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.message || 'Error al agregar');
      setAddOk(true);
      fetchAll();
    } catch (e: any) {
      setAddError(e.message || 'Error de red');
    } finally {
      setAdding(false);
      addingRef.current = false;
    }
  };

  const handleDeactivate = (eu: any) => {
    show({ type: 'confirm', title: 'Desactivar participante', message: `¿Deseas desactivar a ${eu.usuario?.nombres ?? 'este participante'}? No podrá iniciar sesión.`, cancelText: 'Cancelar', confirmText: 'Desactivar', onConfirm: async () => {
            try {
              const res = await fetch(`${API_URL}/empresa/participantes/${eu.id ?? eu.euId}/desactivar`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ eeId: empresa?.empresaeventoId, euEncargadoId: perfil?.empresaUsuarioId }),
              });
              if (!res.ok) {
                const d = await res.json();
                show({ type: 'error', title: 'Error', message: d?.message || 'No se pudo desactivar' });
              } else {
                fetchAll();
              }
            } catch {
              show({ type: 'error', title: 'Error', message: 'Error de red' });
            }
          } });
  };

  const handleActivate = async (eu: any) => {
    if (activandoRef.current) return;
    activandoRef.current = eu.id;
    setActivandoId(eu.id);
    try {
      const res = await fetch(`${API_URL}/empresa/participantes/${eu.id}/activar`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ eeId: empresa?.empresaeventoId, euEncargadoId: perfil?.empresaUsuarioId }),
      });
      const d = await res.json();
      if (!res.ok) { show({ type: 'error', title: 'Error', message: d?.message || 'No se pudo reactivar' }); return; }
      show({ type: 'success', title: 'Participante reactivado', message: 'Ya puede volver a iniciar sesión.' });
      fetchAll();
    } catch {
      show({ type: 'error', title: 'Error', message: 'Error de red' });
    } finally {
      activandoRef.current = null;
      setActivandoId(null);
    }
  };

  const handleResendCredentials = (eu: any) => {
    show({ type: 'confirm', title: 'Reenviar credenciales', message: `Se generará una nueva contraseña y se enviará a ${eu.usuario?.correo ?? 'su correo'}.`, cancelText: 'Cancelar', confirmText: 'Reenviar', onConfirm: async () => {
            try {
              const res = await fetch(`${API_URL}/empresa/participantes/${eu.id}/reenviar-credenciales`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ eeId: empresa?.empresaeventoId, euEncargadoId: perfil?.empresaUsuarioId }),
              });
              const d = await res.json();
              if (!res.ok) { show({ type: 'error', title: 'Error', message: d?.message || 'No se pudo reenviar' }); return; }
              show({ type: 'success', title: 'Credenciales reenviadas', message: `Se enviaron a ${d.correo}.` });
            } catch {
              show({ type: 'error', title: 'Error', message: 'Error de red' });
            }
          } });
  };

  const openPagoAdicional = () => {
    setPagoCant('1'); setPagoUrl(''); setPagoPreview(null); setPagoMonto('');
    setPagoError(''); setPagoOk(false); setPagoUploading(false);
    setPagoModal(true);
  };

  useEffect(() => {
    if (!pagoModal || !empresa?.empresaeventoId) return;
    fetch(`${API_URL}/empresa/pagos-adicionales/qr?eeId=${empresa.empresaeventoId}&cantidad=${parseInt(pagoCant,10)||1}`)
      .then((r) => r.json()).then((d) => { setPagoQr(d.urlQR || null); setPagoMonto(String(d.monto || '')); }).catch(() => setPagoQr(null));
  }, [pagoModal, pagoCant, empresa?.empresaeventoId]);

  const pickComprobante = async () => {
    if (pagoUploadingRef.current) return;
    const perm = await permisoGaleria();
    if (!perm.granted) { setPagoError('Se necesita permiso para acceder a la galería.'); return; }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      quality: 0.85,
    });
    if (result.canceled || !result.assets?.length) return;
    const asset = result.assets[0];
    if (asset.fileSize && asset.fileSize > 10 * 1024 * 1024) {
      setPagoError('El archivo no debe superar los 10 MB.');
      return;
    }
    pagoUploadingRef.current = true;
    setPagoUploading(true); setPagoError('');
    try {
      const mimeType = asset.mimeType ?? 'image/jpeg';
      const extension = mimeType.split('/')[1] ?? 'jpg';
      const fd = new FormData();
      fd.append('file', { uri: asset.uri, name: `comprobante.${extension}`, type: mimeType } as any);
      const res = await fetch(`${API_URL}/public/imagenes/upload`, { method: 'POST', body: fd });
      const data = await res.json();
      if (!res.ok || !data.url) throw new Error(data?.message ?? 'No se pudo subir el comprobante.');
      setPagoUrl(data.url);
      setPagoPreview(asset.uri);
    } catch (e: any) {
      setPagoError(e.message || 'Error al subir la imagen');
    } finally {
      setPagoUploading(false);
      pagoUploadingRef.current = false;
    }
  };

  const handlePagoAdicional = async () => {
    if (pagandoAdRef.current) return;
    pagandoAdRef.current = true;
    if (!pagoUrl.trim()) { setPagoError('Debes subir el comprobante de pago.'); pagandoAdRef.current = false; return; }
    setPagoError(''); setPagandoAd(true);
    try {
      const eeId = empresa?.empresaeventoId;
      const res = await fetch(`${API_URL}/empresa/pagos-adicionales`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eeId,
          euEncargadoId: perfil?.empresaUsuarioId,
          cantidadParticipantes: parseInt(pagoCant, 10) || 1,
          urlComprobante: pagoUrl.trim(),
          montoPago: pagoMonto ? parseFloat(pagoMonto) : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.message || 'Error al enviar');
      setPagoOk(true);
      fetchAll();
    } catch (e: any) {
      setPagoError(e.message || 'Error de red');
    } finally {
      setPagandoAd(false);
      pagandoAdRef.current = false;
    }
  };

  const handleEnviarCodigo = async () => {
    if (enviandoCodigoRef.current) return;
    enviandoCodigoRef.current = true;
    const correo = user?.correo;
    if (!correo) { enviandoCodigoRef.current = false; return; }
    setPassStep('sending');
    setPassError('');
    try {
      await fetch(`${API_URL}/auth/solicitar-reset`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ correo }),
      });
      setResetCodigo(''); setPassNueva(''); setPassConf('');
      setPassStep('code');
      setPassModal(true);
    } catch {
      setPassStep('code');
      setPassError('No se pudo enviar el correo. Intenta de nuevo.');
    } finally {
      enviandoCodigoRef.current = false;
    }
  };

  const handleConfirmarReset = async () => {
    if (passLoadingRef.current) return;
    passLoadingRef.current = true;
    setPassError('');
    if (resetCodigo.length !== 6) { setPassError('Ingresa el código de 6 dígitos.'); passLoadingRef.current = false; return; }
    if (passNueva.length < 6)     { setPassError('La contraseña debe tener al menos 6 caracteres.'); passLoadingRef.current = false; return; }
    if (passNueva !== passConf)   { setPassError('Las contraseñas no coinciden.'); passLoadingRef.current = false; return; }
    setPassLoading(true);
    try {
      const res = await fetch(`${API_URL}/auth/confirmar-reset`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ correo: user?.correo, codigo: resetCodigo, nuevaContrasenia: passNueva }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.message || 'Código incorrecto o expirado.');
      setPassStep('success');
    } catch (e: any) {
      setPassError(e.message || 'Error de red');
    } finally {
      setPassLoading(false);
      passLoadingRef.current = false;
    }
  };

  const handleLogout = () => {
    show({ type: 'confirm', title: 'Cerrar sesión', message: '¿Estás seguro?', cancelText: 'Cancelar', confirmText: 'Salir', onConfirm: async () => { try { await cerrarSesion(); } catch { show({ type: 'error', title: 'Cerrar sesi\u00f3n', message: 'No se pudo desactivar este dispositivo. Revisa tu conexi\u00f3n y vuelve a cerrar sesi\u00f3n.' }); } } });
  };

  if (loading) return (
    <View style={s.center}><ActivityIndicator size="large" color={GREEN} /></View>
  );

  const esEncargado = !!empresa?.esResponsable;
  const slots = participantes ?? {};
  const canAdd = esEncargado && (slots.slotsDisponibles ?? 0) > 0;
  // Sin tope de participantes: el límite es cuántos cupos se pueden comprar por
  // tanda (QR de cupos adicionales que configuró el administrador).
  const maxPorCompra = Number(slots.maxPorCompra ?? Math.max(0, (slots.maxPermitidos ?? 0) - (slots.slotsPagados ?? 0)));
  const canRequestMore = esEncargado && maxPorCompra > 0 && !slots.pagoAdicionalPendiente;

  return (
    <SafeAreaView style={s.root} edges={['top']}>
      {modal}
      <ScrollView keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets
        contentContainerStyle={s.scroll}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); fetchAll(); }} tintColor={GREEN} />}
        showsVerticalScrollIndicator={false}
      >
        {/* Header */}
        <View style={s.profileHeader}>
          <View style={{ position: 'relative' }}>
            <View style={s.avatar}>
              {perfil?.usuario?.urlFotoPerfil ? (
                <ImagenLightbox uri={perfil.usuario.urlFotoPerfil} style={{ width: '100%', height: '100%' }} />
              ) : (
                <Text style={s.avatarText}>{(user?.nombres ?? 'U')[0].toUpperCase()}</Text>
              )}
            </View>
            <TouchableOpacity onPress={cambiarFoto} disabled={subiendoFoto} activeOpacity={0.8} style={s.avatarCamBadge}>
              {subiendoFoto
                ? <ActivityIndicator size="small" color="#fff" />
                : <Camera size={12} color="#fff" />}
            </TouchableOpacity>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={s.profileName}>{perfil?.usuario?.nombres ?? user?.nombres ?? '—'}</Text>
            <Text style={s.profileEmail}>{perfil?.usuario?.correo ?? user?.correo}</Text>
            <View style={[s.badge, esEncargado ? s.badgeEnc : s.badgePart]}>
              <Text style={[s.badgeText, esEncargado ? s.badgeTextEnc : s.badgeTextPart]}>
                {esEncargado ? 'Encargado' : 'Participante'}
              </Text>
            </View>
          </View>
          <TouchableOpacity onPress={openEdit} style={s.editBtn} activeOpacity={0.7}>
            <Edit3 size={16} color={GREEN} />
          </TouchableOpacity>
        </View>

        {!!error && (
          <View style={s.errorBox}>
            <AlertCircle size={14} color="#dc2626" style={{ marginRight: 6 }} />
            <Text style={s.errorText}>{error}</Text>
          </View>
        )}

        {/* Credencial digital — lo primero que se ve, con el mismo estilo de las credenciales imprimibles (9 × 13 cm) */}
        {!!perfil?.urlCredencialQR && (() => {
          const colorCred = esForo ? '#f59e0b' : esAuspiciador ? '#2563eb' : GREEN;
          const bgCred = esForo ? '#fffbeb' : esAuspiciador ? '#eff6ff' : '#f0fdf4';
          const esLogoForo = esForo && !!perfil?.evento?.urlLogoForo;
          const logoCred = esLogoForo ? perfil.evento.urlLogoForo : perfil?.evento?.urlLogoEvento;
          return (
            <View style={[s.credCard, { borderColor: colorCred }]}>
              <View style={[s.credAccent, { backgroundColor: colorCred }]} />
              <View style={s.credBody}>
                {/* El logo del foro suele traer mas margen interno en el
                    archivo: a la misma altura se ve mas chico que el del
                    evento, asi que se agranda para emparejar el peso visual. */}
                {!!logoCred && (
                  <Image source={{ uri: logoCred }} style={esLogoForo ? s.credLogoForo : s.credLogo} resizeMode="contain" />
                )}
                <Text style={s.credNombre}>{perfil?.usuario?.nombres} {perfil?.usuario?.apellidoPaterno}</Text>
                <Text style={[s.credEmpresa, { color: colorCred }]}>{empresa?.empresa?.nombre}</Text>
                {!!empresa?.cargo && <Text style={s.credCargo}>{empresa.cargo}</Text>}
                <ImagenLightbox uri={perfil.urlCredencialQR} style={[s.credQr, { marginTop: 16 }]} />
                {!!perfil?.evento && (
                  <Text style={s.credEvento}>{perfil.evento.nombre} {perfil.evento.edicion}</Text>
                )}
                <TouchableOpacity onPress={() => abrirEnlace(perfil.urlCredencialQR)} activeOpacity={0.75} style={[s.credDownloadBtn, { backgroundColor: bgCred }]}>
                  <ExternalLink size={13} color={colorCred} style={{ marginRight: 5 }} />
                  <Text style={[s.credLink, { color: colorCred }]}>Descargar credencial</Text>
                </TouchableOpacity>
              </View>
            </View>
          );
        })()}

        {/* Empresa info */}
        {empresa && (
          <View style={s.section}>
            <View style={[s.sectionHeader, { justifyContent: 'space-between' }]}>
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <Building2 size={16} color={GREEN} style={{ marginRight: 6 }} />
                <Text style={s.sectionTitle}>Empresa</Text>
              </View>
              {esEncargado && (
                <TouchableOpacity onPress={openEmpresa} style={s.editBtnSmall} activeOpacity={0.7}>
                  <Edit3 size={13} color={GREEN} />
                </TouchableOpacity>
              )}
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 14, padding: 10, borderRadius: 12, backgroundColor: '#f9fafb' }}>
              <View style={{ width: 64, height: 64, borderRadius: 12, overflow: 'hidden', backgroundColor: '#fff', borderWidth: 1, borderColor: '#e5e7eb', alignItems: 'center', justifyContent: 'center' }}>
                {empresa?.empresa?.urlFotoPerfil
                  ? <ImagenLightbox uri={empresa.empresa.urlFotoPerfil} style={{ width: '100%', height: '100%' }} imgStyle={{ resizeMode: 'contain' }} />
                  : <Building2 size={28} color="#d1d5db" />}
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 13, fontWeight: '700', color: '#1f2937' }}>Imagen de la empresa</Text>
                <Text style={{ fontSize: 11, color: '#9ca3af', marginTop: 1 }}>Toca la imagen para ampliarla</Text>
                {esEncargado && (
                  <TouchableOpacity onPress={cambiarFotoEmpresa} disabled={subiendoLogo} style={s.changeImgBtn}>
                    {subiendoLogo ? <ActivityIndicator size="small" color={GREEN} /> : <Text style={{ color: GREEN, fontSize: 12, fontWeight: '700' }}>Cambiar imagen</Text>}
                  </TouchableOpacity>
                )}
              </View>
            </View>
            <InfoRow label="Nombre"      value={empresa?.empresa?.nombre ?? '—'} />
            <InfoRow label="Rubro"       value={empresa?.empresa?.rubro ?? '—'} />
            <InfoRow label="Sitio web"   value={empresa?.empresa?.sitioWeb || '—'} />
            <InfoRow label="Descripción" value={empresa?.empresa?.descripcion || '—'} />
            <InfoRow label="Estado"      value={empresa?.estadoAcceso ?? empresa?.estadoPago ?? '—'} />
            {esEncargado && (
              <Text style={s.hintText}>El rubro y el correo corporativo son gestionados por el equipo organizador.</Text>
            )}
          </View>
        )}

        {/* Ficha comercial (oferta/demanda/intereses): no aplica al rol FORO,
            que asiste al evento sin oferta comercial que publicar. */}
        {empresa && !sinPerfilComercial && (
          <View style={s.section}>
            <View style={[s.sectionHeader, { justifyContent: 'space-between' }]}>
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <Hash size={16} color={GREEN} style={{ marginRight: 6 }} />
                <Text style={s.sectionTitle}>Ficha comercial</Text>
              </View>
              {esEncargado && (
                <TouchableOpacity onPress={openComercial} style={s.editBtnSmall} activeOpacity={0.7}>
                  <Edit3 size={13} color={GREEN} />
                </TouchableOpacity>
              )}
            </View>
            <View style={s.comercialBox}>
              <Text style={s.comercialLabel}>Ofrece</Text>
              <Text style={s.comercialValue}>{empresa?.empresa?.oferta || 'Sin definir'}</Text>
            </View>
            <View style={[s.comercialBox, { backgroundColor: '#eff6ff' }]}>
              <Text style={[s.comercialLabel, { color: '#1e40af' }]}>Busca</Text>
              <Text style={[s.comercialValue, { color: '#1e3a8a' }]}>{empresa?.empresa?.demanda || 'Sin definir'}</Text>
            </View>
            <InfoRow label="Sectores de interés" value={empresa?.empresa?.interesesBusqueda || 'Sin definir'} />
            {!esEncargado && (
              <Text style={s.hintText}>Solo el encargado puede editar la ficha comercial.</Text>
            )}
          </View>
        )}


        {/* Datos personales */}
        <View style={s.section}>
          <View style={s.sectionHeader}>
            <User size={16} color={GREEN} style={{ marginRight: 6 }} />
            <Text style={[s.sectionTitle, { flex: 1 }]}>Datos personales</Text>
            <TouchableOpacity onPress={openEdit} activeOpacity={0.7} accessibilityLabel="Editar datos personales"
              style={{ flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, borderColor: GREEN + '55', borderRadius: 10, paddingHorizontal: 10, paddingVertical: 6 }}>
              <Edit3 size={13} color={GREEN} />
              <Text style={{ color: GREEN, fontWeight: '700', fontSize: 12 }}>Editar</Text>
            </TouchableOpacity>
          </View>
          <InfoRow label="Nombres"  value={perfil?.usuario?.nombres ?? user?.nombres ?? '—'} />
          <InfoRow label="Apellido paterno" value={perfil?.usuario?.apellidoPaterno ?? user?.apellidoPaterno ?? '—'} />
          <InfoRow label="Apellido materno" value={perfil?.usuario?.apellidoMaterno || '—'} />
          <InfoRow label="Correo"   value={perfil?.usuario?.correo ?? user?.correo ?? '—'} />
          <InfoRow label="Teléfono" value={perfil?.usuario?.telefono ?? '—'} />
          <InfoRow label="Cargo"    value={perfil?.cargo ?? '—'} />
        </View>

        {/* ENCARGADO: Gestión de participantes */}
        {esEncargado && participantes && (
          <>
            {/* Slot summary */}
            <View style={s.section}>
              <View style={s.sectionHeader}>
                <ShieldCheck size={16} color={GREEN} style={{ marginRight: 6 }} />
                <Text style={s.sectionTitle}>Cupos de participantes</Text>
              </View>
              <View style={s.slotGrid}>
                <SlotCard label="Máx. por compra" value={maxPorCompra} color="#dbeafe" textColor="#1e40af" />
                <SlotCard label="Cupos pagados"   value={slots.slotsPagados  ?? '—'} color="#dcfce7" textColor="#166534" />
                <SlotCard label="Cupos usados"    value={slots.slotsUsados   ?? '—'} color="#fef3c7" textColor="#92400e" />
                <SlotCard label="Disponibles"     value={slots.slotsDisponibles ?? '—'} color="#f3e8ff" textColor="#6b21a8" />
              </View>

              {slots.pagoAdicionalPendiente && (
                <View style={s.infoBanner}>
                  <CreditCard size={14} color="#1e40af" style={{ marginRight: 6 }} />
                  <Text style={s.infoBannerText}>Pago adicional pendiente de aprobación</Text>
                </View>
              )}

              <View style={s.slotActions}>
                {canAdd && (
                  <TouchableOpacity style={s.addBtn} onPress={openAddParticipant} activeOpacity={0.8}>
                    <UserPlus size={15} color="#fff" style={{ marginRight: 6 }} />
                    <Text style={s.addBtnText}>Agregar participante</Text>
                  </TouchableOpacity>
                )}
                {canRequestMore && (
                  <TouchableOpacity style={s.pagoBtn} onPress={openPagoAdicional} activeOpacity={0.8}>
                    <CreditCard size={15} color={GREEN} style={{ marginRight: 6 }} />
                    <Text style={s.pagoBtnText}>Solicitar más cupos</Text>
                  </TouchableOpacity>
                )}
              </View>
            </View>

            {/* Participants list */}
            <View style={s.section}>
              <View style={s.sectionHeader}>
                <Users size={16} color={GREEN} style={{ marginRight: 6 }} />
                <Text style={s.sectionTitle}>Participantes ({(slots.participantes ?? []).length})</Text>
              </View>
              {(slots.participantes ?? []).length === 0 && (
                <Text style={s.emptyText}>No hay participantes registrados</Text>
              )}
              {(slots.participantes ?? []).map((p: any, i: number) => {
                const isMe = p.usuario?.id === user?.id;
                const isEnc = !!p.esResponsable;
                const activo = p.estaActivo !== false;
                return (
                  <View key={p.id ?? i} style={[s.participantRow, !activo && { opacity: 0.55 }]}>
                    <View style={s.participantAvatar}>
                      <Text style={s.participantAvatarText}>
                        {(p.usuario?.nombres ?? 'P')[0].toUpperCase()}
                      </Text>
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={s.participantName}>
                        {p.usuario?.nombres ?? '—'} {p.usuario?.apellidoPaterno ?? ''}
                      </Text>
                      <Text style={s.participantEmail}>{p.usuario?.correo ?? '—'}</Text>
                      {p.cargo && <Text style={s.participantCargo}>{p.cargo}</Text>}
                    </View>
                    <View style={{ alignItems: 'flex-end', gap: 6 }}>
                      {!activo ? (
                        <View style={[s.roleBadge, { backgroundColor: '#f1f5f9' }]}>
                          <Text style={[s.roleText, { color: '#64748b' }]}>Desactivado</Text>
                        </View>
                      ) : (
                        <View style={[s.roleBadge, isEnc ? s.roleBadgeEnc : s.roleBadgePart]}>
                          <Text style={[s.roleText, isEnc ? s.roleTextEnc : s.roleTextPart]}>
                            {isEnc ? 'Encargado' : 'Participante'}
                          </Text>
                        </View>
                      )}
                      {activo && (
                        <TouchableOpacity style={s.resendBtn} onPress={() => handleResendCredentials(p)} activeOpacity={0.8}>
                          <Text style={s.resendBtnText}>Reenviar credenciales</Text>
                        </TouchableOpacity>
                      )}
                      {!activo ? (
                        <TouchableOpacity style={s.activateBtn} onPress={() => handleActivate(p)} disabled={activandoId === p.id} activeOpacity={0.8}>
                          <Text style={s.activateBtnText}>Activar</Text>
                        </TouchableOpacity>
                      ) : !isMe && !isEnc && (
                        <TouchableOpacity style={s.deactivateBtn} onPress={() => handleDeactivate(p)} activeOpacity={0.8}>
                          <Text style={s.deactivateBtnText}>Desactivar</Text>
                        </TouchableOpacity>
                      )}
                    </View>
                  </View>
                );
              })}
            </View>

            {/* Payment history */}
            {(slots.pagos ?? []).length > 0 && (
              <View style={s.section}>
                <View style={s.sectionHeader}>
                  <CreditCard size={16} color={GREEN} style={{ marginRight: 6 }} />
                  <Text style={s.sectionTitle}>Historial de pagos</Text>
                </View>
                {(slots.pagos ?? []).map((p: any) => (
                  <View key={String(p.id ?? p.fechaCreacion ?? Math.random())} style={s.pagoRow}>
                    <View style={{ flex: 1 }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 4 }}>
                        <View style={[s.pagoTipoBadge, p.tipoPago === 'ADICIONAL' ? s.pagoTipoAdd : p.tipoPago === 'MEJORA' ? s.pagoTipoMejora : s.pagoTipoIni]}>
                          <Text style={[s.pagoTipoText, p.tipoPago === 'ADICIONAL' ? s.pagoTipoTextAdd : p.tipoPago === 'MEJORA' ? s.pagoTipoTextMejora : s.pagoTipoTextIni]}>
                            {p.tipoPago === 'ADICIONAL' ? 'Adicional' : p.tipoPago === 'MEJORA' ? 'Mejora de paquete' : 'Inicial'}
                          </Text>
                        </View>
                        <View style={[s.pagoEstado, pagoEstadoStyle(p.estadoPago)]}>
                          <Text style={[s.pagoEstadoText, pagoEstadoTextStyle(p.estadoPago)]}>
                            {p.estadoPago ?? '—'}
                          </Text>
                        </View>
                      </View>
                      {!!p.fechaCreacion && (
                        <Text style={s.pagoFecha}>{new Date(p.fechaCreacion).toLocaleDateString('es-BO', { day: '2-digit', month: 'short', year: 'numeric' })}</Text>
                      )}
                      {!!p.cantidadParticipantes && p.cantidadParticipantes > 0 && (
                        <Text style={s.pagoInfo}>+{p.cantidadParticipantes} cupos adicionales</Text>
                      )}
                      {!!p.montoPago && <Text style={s.pagoMonto}>Monto: Bs. {p.montoPago}</Text>}
                      {!p.urlComprobante && <Text style={s.pagoSinComp}>Sin comprobante</Text>}
                      {!!p.observacion && <Text style={s.pagoObs}>Obs: {p.observacion}</Text>}
                    </View>
                    {!!p.urlComprobante && !String(p.urlComprobante).toLowerCase().endsWith('.pdf') && (
                      <ImagenLightbox uri={p.urlComprobante} style={s.pagoThumb} />
                    )}
                    {!!p.urlComprobante && String(p.urlComprobante).toLowerCase().endsWith('.pdf') && (
                      <TouchableOpacity onPress={() => abrirEnlace(p.urlComprobante)} style={s.pagoVerPdf}>
                        <Text style={s.pagoVerPdfText}>Ver PDF</Text>
                      </TouchableOpacity>
                    )}
                  </View>
                ))}
              </View>
            )}
          </>
        )}

        {/* Cambiar contraseña */}
        <TouchableOpacity
          style={s.changePassBtn}
          onPress={handleEnviarCodigo}
          disabled={passStep === 'sending'}
          activeOpacity={0.8}
        >
          {passStep === 'sending'
            ? <ActivityIndicator size="small" color="#2563eb" style={{ marginRight: 8 }} />
            : <ShieldCheck size={18} color="#2563eb" style={{ marginRight: 8 }} />}
          <Text style={s.changePassText}>
            {passStep === 'sending' ? 'Enviando código...' : 'Cambiar contraseña'}
          </Text>
        </TouchableOpacity>

        {/* Logout */}
        <TouchableOpacity style={s.logoutBtn} onPress={handleLogout} activeOpacity={0.8}>
          <LogOut size={18} color="#dc2626" style={{ marginRight: 8 }} />
          <Text style={s.logoutText}>Cerrar sesión</Text>
        </TouchableOpacity>

        <CuentaLegal />

        <View style={{ height: 32 }} />
      </ScrollView>

      {/* Edit profile modal */}
      <Modal visible={editModal} animationType="slide" transparent statusBarTranslucent>
        <KeyboardSafeView>
        <View style={s.overlay}>
          <View style={s.modalCard}>
            <View style={s.modalHeader}>
              <Text style={s.modalTitle}>Editar perfil</Text>
              <TouchableOpacity onPress={() => setEditModal(false)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                <X size={22} color="#6b7280" />
              </TouchableOpacity>
            </View>
            {saveOk ? (
              <View style={s.successBox}>
                <Check size={40} color={GREEN} />
                <Text style={s.successText}>Perfil actualizado</Text>
                <TouchableOpacity style={s.btnPrimary} onPress={() => setEditModal(false)}>
                  <Text style={s.btnText}>Cerrar</Text>
                </TouchableOpacity>
              </View>
            ) : (
              <ScrollView keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
                {!!saveError && <View style={s.errorBox}><Text style={s.errorText}>{saveError}</Text></View>}
                <Text style={s.label}>Nombres *</Text>
                <TextInput style={s.input} value={editNombre} onChangeText={(v) => setEditNombre(soloNombre(v))} autoCapitalize="words" maxLength={105} placeholder="Primer y segundo nombre" placeholderTextColor="#9ca3af" />
                <Text style={s.label}>Apellido paterno *</Text>
                <TextInput style={s.input} value={editApellidoP} onChangeText={(v) => setEditApellidoP(soloNombre(v))} autoCapitalize="words" maxLength={65} placeholder="Apellido paterno" placeholderTextColor="#9ca3af" />
                <Text style={s.label}>Apellido materno</Text>
                <TextInput style={s.input} value={editApellidoM} onChangeText={(v) => setEditApellidoM(soloNombre(v))} autoCapitalize="words" maxLength={65} placeholder="Apellido materno (opcional)" placeholderTextColor="#9ca3af" />
                <Text style={s.label}>Teléfono</Text>
                <TelefonoInput value={editTel} onChange={setEditTel} />
                <Text style={s.label}>Cargo</Text>
                <TextInput style={s.input} value={editCargo} onChangeText={(v) => setEditCargo(textoLibre(v))} maxLength={55} placeholder="Tu cargo en la empresa" placeholderTextColor="#9ca3af" />
                <TouchableOpacity style={[s.btnPrimary, saving && { opacity: 0.7 }]} onPress={handleSavePerfil} disabled={saving}>
                  {saving ? <ActivityIndicator color="#fff" /> : <Text style={s.btnText}>Guardar</Text>}
                </TouchableOpacity>
              </ScrollView>
            )}
          </View>
        </View>
        </KeyboardSafeView>
      </Modal>

      {/* Empresa (datos generales) modal */}
      <Modal visible={empresaModal} animationType="slide" transparent statusBarTranslucent>
        <KeyboardSafeView>
        <View style={s.overlay}>
          <View style={s.modalCard}>
            <View style={s.modalHeader}>
              <Text style={s.modalTitle}>Editar empresa</Text>
              <TouchableOpacity onPress={() => setEmpresaModal(false)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                <X size={22} color="#6b7280" />
              </TouchableOpacity>
            </View>
            {empOk ? (
              <View style={s.successBox}>
                <Check size={40} color={GREEN} />
                <Text style={s.successText}>Datos de la empresa actualizados</Text>
                <TouchableOpacity style={s.btnPrimary} onPress={() => setEmpresaModal(false)}>
                  <Text style={s.btnText}>Cerrar</Text>
                </TouchableOpacity>
              </View>
            ) : (
              <ScrollView keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
                {!!empError && <View style={s.errorBox}><Text style={s.errorText}>{empError}</Text></View>}
                <Text style={s.label}>Nombre</Text>
                <TextInput style={s.input} value={empNombre} onChangeText={(t) => setEmpNombre(t.slice(0, LIMITES.nombreEmpresa))} placeholder="Nombre de la empresa" placeholderTextColor="#9ca3af" />
                <Text style={s.label}>Sitio web</Text>
                <TextInput style={s.input} value={empSitioWeb} onChangeText={setEmpSitioWeb} placeholder="https://..." placeholderTextColor="#9ca3af" autoCapitalize="none" keyboardType="url" />
                <Text style={s.label}>Descripción</Text>
                <TextInput style={[s.input, s.textArea]} value={empDescripcion} onChangeText={(t) => setEmpDescripcion(t.slice(0, LIMITES.descripcion))} maxLength={LIMITES.descripcion}
                  placeholder="Describe brevemente tu empresa..." placeholderTextColor="#9ca3af" multiline numberOfLines={3} />
                <Text style={{ fontSize: 11, color: '#9ca3af', textAlign: 'right', marginTop: -6, marginBottom: 4 }}>{empDescripcion.length}/{LIMITES.descripcion}</Text>
                <TouchableOpacity style={[s.btnPrimary, empSaving && { opacity: 0.7 }]} onPress={handleSaveEmpresa} disabled={empSaving}>
                  {empSaving ? <ActivityIndicator color="#fff" /> : <Text style={s.btnText}>Guardar</Text>}
                </TouchableOpacity>
                <View style={{ height: 20 }} />
              </ScrollView>
            )}
          </View>
        </View>
        </KeyboardSafeView>
      </Modal>

      {/* Ficha comercial modal */}
      <Modal visible={comercialModal} animationType="slide" transparent statusBarTranslucent>
        <KeyboardSafeView>
        <View style={s.overlay}>
          <View style={s.modalCard}>
            <View style={s.modalHeader}>
              <Text style={s.modalTitle}>Ficha comercial</Text>
              <TouchableOpacity onPress={() => setComercialModal(false)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                <X size={22} color="#6b7280" />
              </TouchableOpacity>
            </View>
            {comercialOk ? (
              <View style={s.successBox}>
                <Check size={40} color={GREEN} />
                <Text style={s.successText}>Ficha comercial actualizada</Text>
                <TouchableOpacity style={s.btnPrimary} onPress={() => setComercialModal(false)}>
                  <Text style={s.btnText}>Cerrar</Text>
                </TouchableOpacity>
              </View>
            ) : (
              <ScrollView keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
                {!!comercialError && <View style={s.errorBox}><Text style={s.errorText}>{comercialError}</Text></View>}
                <Text style={s.label}>¿Qué ofrece tu empresa?</Text>
                <TextInput style={[s.input, s.textArea]} value={comOferta} onChangeText={(t) => setComOferta(t.slice(0, LIMITES.oferta))} maxLength={LIMITES.oferta}
                  placeholder="Ej: exportación de café orgánico..." placeholderTextColor="#9ca3af" multiline numberOfLines={3} />
                <Text style={{ fontSize: 11, color: '#9ca3af', textAlign: 'right', marginTop: -6, marginBottom: 4 }}>{comOferta.length}/{LIMITES.oferta}</Text>
                <Text style={s.label}>¿Qué busca tu empresa?</Text>
                <TextInput style={[s.input, s.textArea]} value={comDemanda} onChangeText={(t) => setComDemanda(t.slice(0, LIMITES.demanda))} maxLength={LIMITES.demanda}
                  placeholder="Ej: proveedores de insumos..." placeholderTextColor="#9ca3af" multiline numberOfLines={3} />
                <Text style={{ fontSize: 11, color: '#9ca3af', textAlign: 'right', marginTop: -6, marginBottom: 4 }}>{comDemanda.length}/{LIMITES.demanda}</Text>
                <Text style={s.label}>¿Con qué sectores te interesa reunirte?</Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
                  {RUBROS.map((r) => {
                    const lista = comIntereses ? comIntereses.split(',').map((x) => x.trim()).filter(Boolean) : [];
                    const activo = lista.includes(r);
                    return (
                      <TouchableOpacity
                        key={r}
                        onPress={() => {
                          const actuales = comIntereses ? comIntereses.split(',').map((x) => x.trim()).filter(Boolean) : [];
                          const nuevos = actuales.includes(r) ? actuales.filter((x) => x !== r) : [...actuales, r];
                          setComIntereses(nuevos.join(', '));
                        }}
                        style={{ paddingHorizontal: 12, paddingVertical: 7, borderRadius: 20, borderWidth: 1, borderColor: activo ? GREEN : '#e5e7eb', backgroundColor: activo ? GREEN : '#fff' }}
                      >
                        <Text style={{ fontSize: 12, fontWeight: '600', color: activo ? '#fff' : '#4b5563' }}>{r}</Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
                <TouchableOpacity style={[s.btnPrimary, comercialSaving && { opacity: 0.7 }]} onPress={handleSaveComercial} disabled={comercialSaving}>
                  {comercialSaving ? <ActivityIndicator color="#fff" /> : <Text style={s.btnText}>Guardar</Text>}
                </TouchableOpacity>
                <View style={{ height: 20 }} />
              </ScrollView>
            )}
          </View>
        </View>
        </KeyboardSafeView>
      </Modal>

      {/* Add participant modal */}
      <Modal visible={addModal} animationType="slide" transparent statusBarTranslucent>
        <KeyboardSafeView>
        <View style={s.overlay}>
          <View style={s.modalCard}>
            <View style={s.modalHeader}>
              <Text style={s.modalTitle}>Agregar participante</Text>
              <TouchableOpacity onPress={() => setAddModal(false)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                <X size={22} color="#6b7280" />
              </TouchableOpacity>
            </View>
            {addOk ? (
              <View style={s.successBox}>
                <Check size={40} color={GREEN} />
                <Text style={s.successText}>Participante creado correctamente</Text>
                <View style={s.infoBox}>
                  <AlertCircle size={14} color="#92400e" style={{ marginRight: 6 }} />
                  <Text style={s.infoText}>Revisa la consola del backend para ver las credenciales generadas.</Text>
                </View>
                <TouchableOpacity style={s.btnPrimary} onPress={() => setAddModal(false)}>
                  <Text style={s.btnText}>Cerrar</Text>
                </TouchableOpacity>
              </View>
            ) : (
              <ScrollView keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
                {!!addError && <View style={s.errorBox}><Text style={s.errorText}>{addError}</Text></View>}
                <Text style={s.label}>Nombre *</Text>
                <TextInput style={s.input} value={addNombre} onChangeText={(v) => setAddNombre(soloNombre(v))} autoCapitalize="words" maxLength={105} placeholder="Nombre" placeholderTextColor="#9ca3af" />
                <Text style={s.label}>Apellido *</Text>
                <TextInput style={s.input} value={addApellido} onChangeText={(v) => setAddApellido(soloNombre(v))} autoCapitalize="words" maxLength={65} placeholder="Apellido" placeholderTextColor="#9ca3af" />
                <Text style={s.label}>Correo electrónico *</Text>
                <TextInput style={s.input} value={addCorreo} onChangeText={(v) => setAddCorreo(sinEspacios(v).toLowerCase())} maxLength={105} placeholder="correo@ejemplo.com" placeholderTextColor="#9ca3af" keyboardType="email-address" autoCapitalize="none" />
                <Text style={s.label}>Teléfono *</Text>
                <TelefonoInput value={addTel} onChange={setAddTel} />
                <Text style={s.label}>Cargo *</Text>
                <TextInput style={s.input} value={addCargo} onChangeText={(v) => setAddCargo(textoLibre(v))} maxLength={55} placeholder="Cargo en la empresa" placeholderTextColor="#9ca3af" />
                <TouchableOpacity style={[s.btnPrimary, adding && { opacity: 0.7 }]} onPress={handleAddParticipant} disabled={adding}>
                  {adding ? <ActivityIndicator color="#fff" /> : <Text style={s.btnText}>Agregar participante</Text>}
                </TouchableOpacity>
                <View style={{ height: 20 }} />
              </ScrollView>
            )}
          </View>
        </View>
        </KeyboardSafeView>
      </Modal>

      {/* Additional payment modal */}
      <Modal visible={pagoModal} animationType="slide" transparent statusBarTranslucent>
        <KeyboardSafeView>
        <View style={s.overlay}>
          <View style={s.modalCard}>
            <View style={s.modalHeader}>
              <Text style={s.modalTitle}>Solicitar cupos adicionales</Text>
              <TouchableOpacity onPress={() => setPagoModal(false)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                <X size={22} color="#6b7280" />
              </TouchableOpacity>
            </View>
            {pagoOk ? (
              <View style={s.successBox}>
                <Check size={40} color={GREEN} />
                <Text style={s.successText}>Solicitud enviada. El administrador revisará tu comprobante.</Text>
                <TouchableOpacity style={s.btnPrimary} onPress={() => setPagoModal(false)}>
                  <Text style={s.btnText}>Cerrar</Text>
                </TouchableOpacity>
              </View>
            ) : (
              <ScrollView keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets showsVerticalScrollIndicator={false}>
                {!!pagoError && <View style={s.errorBox}><Text style={s.errorText}>{pagoError}</Text></View>}
                <Text style={s.label}>Cantidad de cupos a solicitar</Text>
                <Text style={{ fontSize: 11, color: '#94a3b8', marginBottom: 6 }}>
                  Puedes pedir hasta {maxPorCompra} cupo(s) por compra; si necesitas más, haz otra compra cuando se apruebe esta.
                </Text>
                <TextInput style={s.input} value={pagoCant}
                  onChangeText={(v) => {
                    const digitos = v.replace(/\D/g, '');
                    if (!digitos) { setPagoCant(''); return; }
                    setPagoCant(String(Math.min(maxPorCompra || 1, Math.max(1, parseInt(digitos, 10)))));
                  }}
                  keyboardType="number-pad" maxLength={3} placeholder="1" placeholderTextColor="#9ca3af" />
                <Text style={s.label}>Comprobante de pago *</Text>
                {!!pagoQr && <View style={{ backgroundColor:'#f0fdf4', borderRadius:12, padding:10, marginBottom:12 }}><Text style={{ color:'#166534', textAlign:'center', fontSize:12, fontWeight:'700', marginBottom:7 }}>QR para {pagoCant || '1'} participante(s) adicional(es)</Text><ImagenLightbox uri={pagoQr} style={{ width:'100%', height:190 }} imgStyle={{ resizeMode:'contain' }} /><Text style={{ color:'#15803d', textAlign:'center', fontSize:10, marginTop:5 }}>Toca para ampliar</Text></View>}
                {pagoPreview && (
                  <ImagenLightbox uri={pagoPreview} style={s.previewBox} imgStyle={{ borderRadius: 10 }} />
                )}
                <TouchableOpacity
                  style={[s.uploadBtn, pagoUploading && { opacity: 0.7 }]}
                  onPress={pickComprobante}
                  disabled={pagoUploading}
                  activeOpacity={0.75}
                >
                  {pagoUploading
                    ? <ActivityIndicator size="small" color={GREEN} />
                    : <Upload size={18} color={GREEN} />
                  }
                  <Text style={s.uploadBtnText}>
                    {pagoUploading ? 'Subiendo...' : pagoPreview ? 'Cambiar comprobante' : 'Seleccionar imagen'}
                  </Text>
                </TouchableOpacity>
                {pagoUrl && !pagoPreview && (
                  <Text style={s.uploadedOk}>✓ Comprobante cargado</Text>
                )}
                <Text style={s.label}>Monto pagado (opcional)</Text>
                <TextInput style={s.input} value={pagoMonto} onChangeText={setPagoMonto} keyboardType="decimal-pad" placeholder="0.00" placeholderTextColor="#9ca3af" />
                <TouchableOpacity
                  style={[s.btnPrimary, (pagandoAd || pagoUploading || !pagoUrl) && { opacity: 0.5 }]}
                  onPress={handlePagoAdicional}
                  disabled={pagandoAd || pagoUploading || !pagoUrl}
                >
                  {pagandoAd ? <ActivityIndicator color="#fff" /> : <Text style={s.btnText}>Enviar solicitud</Text>}
                </TouchableOpacity>
                <View style={{ height: 20 }} />
              </ScrollView>
            )}
          </View>
        </View>
        </KeyboardSafeView>
      </Modal>

      {/* Cambiar contraseña modal */}
      <Modal visible={passModal} animationType="slide" transparent statusBarTranslucent>
        <KeyboardSafeView>
        <View style={s.overlay}>
          <View style={s.modalCard}>
            <View style={s.modalHeader}>
              <Text style={s.modalTitle}>
                {passStep === 'success' ? '¡Contraseña actualizada!' : 'Cambiar contraseña'}
              </Text>
              <TouchableOpacity onPress={() => { setPassModal(false); setPassStep('code'); setPassError(''); }}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                <X size={22} color="#6b7280" />
              </TouchableOpacity>
            </View>
            {passStep === 'success' ? (
              <View style={s.successBox}>
                <Check size={40} color={GREEN} />
                <Text style={s.successText}>Tu contraseña fue actualizada correctamente.</Text>
                <TouchableOpacity style={s.btnPrimary} onPress={() => { setPassModal(false); setPassStep('code'); }}>
                  <Text style={s.btnText}>Cerrar</Text>
                </TouchableOpacity>
              </View>
            ) : (
              <ScrollView keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets showsVerticalScrollIndicator={false}>
                <Text style={{ fontSize: 13, color: '#6b7280', marginBottom: 12 }}>
                  Ingresa el código de 6 dígitos enviado a <Text style={{ fontWeight: '700' }}>{user?.correo}</Text>.
                </Text>
                {!!passError && <View style={s.errorBox}><Text style={s.errorText}>{passError}</Text></View>}
                <Text style={s.label}>Código de verificación *</Text>
                <TextInput
                  style={[s.input, { letterSpacing: 6, textAlign: 'center', fontWeight: '700' }]}
                  value={resetCodigo} onChangeText={(v) => setResetCodigo(v.replace(/\D/g, ''))}
                  maxLength={6} keyboardType="number-pad" placeholder="000000" placeholderTextColor="#9ca3af"
                />
                <Text style={s.label}>Nueva contraseña *</Text>
                <View style={{ position: 'relative', justifyContent: 'center' }}>
                  <TextInput
                    style={[s.input, { paddingRight: 44 }]} value={passNueva} onChangeText={setPassNueva}
                    secureTextEntry={!mostrarPass} placeholder="••••••••" placeholderTextColor="#9ca3af"
                  />
                  <TouchableOpacity onPress={() => setMostrarPass(v => !v)} style={{ position: 'absolute', right: 12 }} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                    {mostrarPass ? <EyeOff size={18} color="#9ca3af" /> : <Eye size={18} color="#9ca3af" />}
                  </TouchableOpacity>
                </View>
                <Text style={s.label}>Confirmar contraseña *</Text>
                <View style={{ position: 'relative', justifyContent: 'center' }}>
                  <TextInput
                    style={[s.input, { paddingRight: 44 }]} value={passConf} onChangeText={setPassConf}
                    secureTextEntry={!mostrarPass} placeholder="••••••••" placeholderTextColor="#9ca3af"
                  />
                  <TouchableOpacity onPress={() => setMostrarPass(v => !v)} style={{ position: 'absolute', right: 12 }} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                    {mostrarPass ? <EyeOff size={18} color="#9ca3af" /> : <Eye size={18} color="#9ca3af" />}
                  </TouchableOpacity>
                </View>
                <TouchableOpacity
                  style={[s.btnPrimary, passLoading && { opacity: 0.7 }]}
                  onPress={handleConfirmarReset}
                  disabled={passLoading}
                >
                  {passLoading ? <ActivityIndicator color="#fff" /> : <Text style={s.btnText}>Confirmar cambio</Text>}
                </TouchableOpacity>
                <View style={{ height: 20 }} />
              </ScrollView>
            )}
          </View>
        </View>
        </KeyboardSafeView>
      </Modal>
    </SafeAreaView>
  );
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <View style={s.infoRow}>
      <Text style={s.infoLabel}>{label}</Text>
      <Text style={s.infoValue}>{value}</Text>
    </View>
  );
}

function SlotCard({ label, value, color, textColor }: any) {
  return (
    <View style={[s.slotCard, { backgroundColor: color }]}>
      <Text style={[s.slotValue, { color: textColor }]}>{String(value)}</Text>
      <Text style={s.slotLabel}>{label}</Text>
    </View>
  );
}

function pagoEstadoStyle(estado: string) {
  const map: Record<string, any> = {
    PENDIENTE:   { backgroundColor: '#fef3c7' },
    COMPLETADO:  { backgroundColor: '#dcfce7' },
    RECHAZADO:   { backgroundColor: '#fee2e2' },
    OBSERVADO:   { backgroundColor: '#dbeafe' },
  };
  return map[estado] ?? { backgroundColor: '#f1f5f9' };
}
function pagoEstadoTextStyle(estado: string) {
  const map: Record<string, any> = {
    PENDIENTE:  { color: '#92400e' },
    COMPLETADO: { color: '#166534' },
    RECHAZADO:  { color: '#dc2626' },
    OBSERVADO:  { color: '#1e40af' },
  };
  return map[estado] ?? { color: '#475569' };
}

const s = StyleSheet.create({
  root:   { flex: 1, backgroundColor: '#f8fafc' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  scroll: { padding: 16 },

  profileHeader: {
    flexDirection: 'row', alignItems: 'flex-start',
    backgroundColor: '#fff', borderRadius: 20, padding: 16, marginBottom: 16,
    borderWidth: 1, borderColor: '#e2e8f0',
    shadowColor: '#000', shadowOpacity: 0.04, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 2,
  },
  avatar: {
    width: 56, height: 56, borderRadius: 28, overflow: 'hidden',
    backgroundColor: GREEN, alignItems: 'center', justifyContent: 'center', marginRight: 14,
  },
  avatarText:   { color: '#fff', fontSize: 22, fontWeight: '800' },
  avatarCamBadge: {
    position: 'absolute', bottom: 0, right: 10,
    width: 22, height: 22, borderRadius: 11, backgroundColor: GREEN,
    alignItems: 'center', justifyContent: 'center',
    borderWidth: 2, borderColor: '#fff',
  },
  profileName:  { fontSize: 16, fontWeight: '800', color: '#0f172a', marginBottom: 2 },
  profileEmail: { fontSize: 12, color: '#64748b', marginBottom: 6 },
  badge: { borderRadius: 8, paddingHorizontal: 8, paddingVertical: 3, alignSelf: 'flex-start' },
  badgeEnc:  { backgroundColor: '#dcfce7' },
  badgePart: { backgroundColor: '#dbeafe' },
  badgeText: { fontSize: 10, fontWeight: '700' },
  badgeTextEnc:  { color: '#166534' },
  badgeTextPart: { color: '#1e40af' },
  editBtn: {
    width: 36, height: 36, borderRadius: 10,
    backgroundColor: '#f0fdf4', alignItems: 'center', justifyContent: 'center',
    borderWidth: 1, borderColor: '#bbf7d0',
  },
  editBtnSmall: {
    width: 28, height: 28, borderRadius: 8,
    backgroundColor: '#f0fdf4', alignItems: 'center', justifyContent: 'center',
    borderWidth: 1, borderColor: '#bbf7d0',
  },
  changeImgBtn: {
    marginTop: 7, alignSelf: 'flex-start', paddingHorizontal: 12, paddingVertical: 6,
    borderRadius: 8, backgroundColor: '#f0fdf4', borderWidth: 1, borderColor: '#bbf7d0',
  },
  comercialBox: { backgroundColor: '#f0fdf4', borderRadius: 12, padding: 12, marginBottom: 8 },
  comercialLabel: { fontSize: 10, fontWeight: '800', color: '#166534', textTransform: 'uppercase', letterSpacing: 0.4, marginBottom: 3 },
  comercialValue: { fontSize: 13, color: '#166534', lineHeight: 18 },
  hintText: { fontSize: 11, color: '#9ca3af', marginTop: 4, fontStyle: 'italic' },
  credCard: {
    backgroundColor: '#fff', borderRadius: 20, borderWidth: 2, borderColor: GREEN,
    overflow: 'hidden', marginBottom: 14,
  },
  credAccent: { height: 6, backgroundColor: GREEN },
  credBody: { alignItems: 'center', padding: 20 },
  credLogo: { height: 44, width: 140, marginBottom: 10 },
  credLogoForo: { height: 64, width: 160, marginBottom: 10 },
  credNombre: { fontSize: 17, fontWeight: '800', color: '#0f172a', marginTop: 16, textAlign: 'center' },
  credEmpresa: { fontSize: 13, fontWeight: '700', color: GREEN, marginTop: 2, textAlign: 'center' },
  credCargo: { fontSize: 12, color: '#6b7280', marginTop: 2, textAlign: 'center' },
  credEvento: { fontSize: 10, color: '#9ca3af', marginTop: 8, textAlign: 'center' },
  credLink: { fontSize: 12, fontWeight: '700', color: GREEN },
  credDownloadBtn: {
    flexDirection: 'row', alignItems: 'center', marginTop: 14,
    backgroundColor: '#f0fdf4', borderRadius: 12, paddingHorizontal: 16, paddingVertical: 10,
  },
  credQr: { width: 220, height: 220, borderRadius: 16, borderWidth: 1, borderColor: '#e2e8f0' },
  errorBox: {
    padding: 12, borderRadius: 12, marginBottom: 12,
    backgroundColor: '#fef2f2', borderWidth: 1, borderColor: '#fca5a5',
  },
  errorText: { color: '#dc2626', fontSize: 13 },

  section: {
    backgroundColor: '#fff', borderRadius: 20, padding: 16, marginBottom: 14,
    borderWidth: 1, borderColor: '#e2e8f0',
    shadowColor: '#000', shadowOpacity: 0.03, shadowRadius: 4, shadowOffset: { width: 0, height: 1 }, elevation: 1,
  },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', marginBottom: 12 },
  sectionTitle:  { fontSize: 14, fontWeight: '800', color: '#0f172a' },
  infoRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: '#f8fafc' },
  infoLabel: { fontSize: 12, color: '#94a3b8', fontWeight: '600', flex: 1 },
  infoValue: { fontSize: 13, color: '#374151', fontWeight: '600', flex: 2, textAlign: 'right' },
  emptyText: { fontSize: 13, color: '#9ca3af', textAlign: 'center', paddingVertical: 8 },

  slotGrid:    { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 14 },
  slotCard:    { width: '47%', borderRadius: 14, padding: 12 },
  slotValue:   { fontSize: 24, fontWeight: '800', marginBottom: 2 },
  slotLabel:   { fontSize: 10, color: '#64748b', fontWeight: '600' },
  infoBanner: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: '#dbeafe', borderRadius: 10, padding: 10, marginBottom: 12,
    borderWidth: 1, borderColor: '#bfdbfe',
  },
  infoBannerText: { fontSize: 12, color: '#1e40af', fontWeight: '600', flex: 1 },
  slotActions: { gap: 8 },
  addBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    backgroundColor: GREEN, borderRadius: 12, padding: 12,
  },
  addBtnText: { color: '#fff', fontSize: 14, fontWeight: '700' },
  pagoBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    backgroundColor: '#f0fdf4', borderRadius: 12, padding: 12,
    borderWidth: 1, borderColor: '#bbf7d0',
  },
  pagoBtnText: { color: GREEN, fontSize: 14, fontWeight: '700' },

  participantRow: {
    flexDirection: 'row', alignItems: 'center',
    paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#f8fafc',
  },
  participantAvatar: {
    width: 38, height: 38, borderRadius: 19,
    backgroundColor: '#f0fdf4', alignItems: 'center', justifyContent: 'center', marginRight: 10,
  },
  participantAvatarText: { fontSize: 15, fontWeight: '800', color: GREEN },
  participantName:  { fontSize: 13, fontWeight: '700', color: '#0f172a' },
  participantEmail: { fontSize: 11, color: '#94a3b8', marginTop: 1 },
  participantCargo: { fontSize: 11, color: '#64748b', marginTop: 1, fontWeight: '600' },
  roleBadge: { borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2 },
  roleBadgeEnc:  { backgroundColor: '#dcfce7' },
  roleBadgePart: { backgroundColor: '#dbeafe' },
  roleText:       { fontSize: 9, fontWeight: '700' },
  roleTextEnc:    { color: '#166534' },
  roleTextPart:   { color: '#1e40af' },

  deactivateBtn: {
    borderRadius: 8, paddingHorizontal: 10, paddingVertical: 5,
    backgroundColor: '#fef2f2', borderWidth: 1, borderColor: '#fca5a5',
  },
  deactivateBtnText: { fontSize: 12, fontWeight: '700', color: '#dc2626' },
  activateBtn: {
    borderRadius: 8, paddingHorizontal: 10, paddingVertical: 5,
    backgroundColor: '#f0fdf4', borderWidth: 1, borderColor: '#bbf7d0',
  },
  activateBtnText: { fontSize: 12, fontWeight: '700', color: GREEN },
  resendBtn: {
    borderRadius: 8, paddingHorizontal: 10, paddingVertical: 5,
    backgroundColor: '#eff6ff', borderWidth: 1, borderColor: '#bfdbfe',
  },
  resendBtnText: { fontSize: 11, fontWeight: '700', color: '#2563eb' },

  pagoRow: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#f8fafc',
  },
  pagoThumb: { width: 48, height: 48, borderRadius: 10, backgroundColor: '#f8fafc', borderWidth: 1, borderColor: '#e2e8f0' },
  pagoVerPdf: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, backgroundColor: '#f0fdf4' },
  pagoVerPdfText: { fontSize: 11, fontWeight: '700', color: GREEN },
  pagoTipoBadge:      { borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2 },
  pagoTipoIni:        { backgroundColor: '#dbeafe' },
  pagoTipoAdd:        { backgroundColor: '#f3e8ff' },
  pagoTipoMejora:     { backgroundColor: '#d1fae5' },
  pagoTipoText:       { fontSize: 10, fontWeight: '700' },
  pagoTipoTextIni:    { color: '#1e40af' },
  pagoTipoTextAdd:    { color: '#6b21a8' },
  pagoTipoTextMejora: { color: '#047857' },
  pagoFecha:       { fontSize: 11, color: '#94a3b8', marginBottom: 2 },
  pagoInfo:        { fontSize: 12, color: '#374151', fontWeight: '600' },
  pagoMonto:       { fontSize: 11, color: '#64748b', marginTop: 1 },
  pagoSinComp:     { fontSize: 11, color: '#9ca3af', fontStyle: 'italic', marginTop: 1 },
  pagoObs:         { fontSize: 11, color: '#92400e', marginTop: 2 },
  pagoEstado:      { borderRadius: 8, paddingHorizontal: 8, paddingVertical: 3 },
  pagoEstadoText:  { fontSize: 10, fontWeight: '700' },

  changePassBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    backgroundColor: '#eff6ff', borderRadius: 16, padding: 16, marginBottom: 10,
    borderWidth: 1, borderColor: '#bfdbfe',
  },
  changePassText: { color: '#2563eb', fontSize: 15, fontWeight: '700' },
  logoutBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    backgroundColor: '#fef2f2', borderRadius: 16, padding: 16, marginBottom: 8,
    borderWidth: 1, borderColor: '#fca5a5',
  },
  logoutText: { color: '#dc2626', fontSize: 15, fontWeight: '700' },

  overlay:   { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' },
  modalCard: {
    backgroundColor: '#fff', borderTopLeftRadius: 24, borderTopRightRadius: 24,
    padding: 24, maxHeight: '90%', paddingBottom: 36,
  },
  modalHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 },
  modalTitle:  { fontSize: 18, fontWeight: '800', color: '#0f172a' },
  label: { fontSize: 13, fontWeight: '700', color: '#374151', marginBottom: 8, marginTop: 12 },
  input: {
    backgroundColor: '#f8fafc', borderRadius: 12, borderWidth: 1, borderColor: '#e2e8f0',
    padding: 12, fontSize: 14, color: '#0f172a',
  },
  textArea: { minHeight: 80, textAlignVertical: 'top' },
  btnPrimary: {
    backgroundColor: GREEN, borderRadius: 14, height: 52,
    alignItems: 'center', justifyContent: 'center', marginTop: 16,
    paddingHorizontal: 40, minWidth: 160,
  },
  btnText:     { color: '#fff', fontSize: 15, fontWeight: '700' },
  successBox:  { alignItems: 'center', paddingVertical: 24, gap: 14 },
  successText: { fontSize: 15, color: '#374151', fontWeight: '600', textAlign: 'center' },
  infoBox: {
    flexDirection: 'row', alignItems: 'flex-start',
    backgroundColor: '#fffbeb', borderRadius: 10, padding: 10,
    borderWidth: 1, borderColor: '#fde68a', maxWidth: '100%',
  },
  infoText: { fontSize: 12, color: '#92400e', flex: 1, lineHeight: 18 },
  previewBox: {
    width: '100%', height: 160, borderRadius: 12,
    overflow: 'hidden', backgroundColor: '#f1f5f9',
    marginBottom: 10, borderWidth: 1, borderColor: '#e2e8f0',
  },
  previewImg: { width: '100%', height: '100%' },
  uploadBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    gap: 8, borderWidth: 2, borderColor: GREEN, borderStyle: 'dashed',
    borderRadius: 12, paddingVertical: 14, marginBottom: 4,
  },
  uploadBtnText: { fontSize: 14, fontWeight: '700', color: GREEN },
  uploadedOk: { fontSize: 12, color: '#449D3A', fontWeight: '600', textAlign: 'center', marginBottom: 4 },
});
