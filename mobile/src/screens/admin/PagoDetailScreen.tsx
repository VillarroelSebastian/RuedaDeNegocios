import React, { useState, useEffect, useRef } from 'react';
import {
  View, Text, ScrollView, TouchableOpacity,
  TextInput, ActivityIndicator, Linking, KeyboardAvoidingView, Platform,
} from 'react-native';
import { CheckCircle, AlertCircle, FileText, Download, Eye, Info, XCircle } from 'lucide-react-native';
import { API_URL } from '../../utils/userStore';
import { useModal } from '../../components/AppModal';
import FichaEmpresaModal from '../../components/FichaEmpresaModal';
import ImagenLightbox from '../../components/ImagenLightbox';
import { abrirEnlace } from '../../utils/abrirEnlace';

import { validarMotivo } from '../../utils/validarContenido';
const GREEN = '#449D3A';

export default function PagoDetailScreen({ route, navigation }: any) {
  const { show, modal } = useModal();
  const { id } = route.params;
  const [pago, setPago] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [observacion, setObservacion] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const [verFicha, setVerFicha] = useState(false);
  // Monto realmente recibido; se precarga con el esperado y se edita si difiere.
  const [montoRecibido, setMontoRecibido] = useState('');

  const fetchPago = async () => {
    try {
      const res = await fetch(`${API_URL}/admin/pagos/${id}`);
      const datos = await res.json();
      setPago(datos);
      setMontoRecibido(datos?.montoPagado != null ? String(Number(datos.montoPagado)) : '');
    } catch {}
    finally { setLoading(false); }
  };

  useEffect(() => { fetchPago(); }, [id]);

  const handleAprobar = () => {
    show({
      type: 'confirm',
      title: 'Aprobar pago',
      message: 'Esto habilitará a la empresa y sus participantes en el sistema del evento.',
      confirmText: 'Aprobar',
      confirmColor: '#449D3A',
      cancelText: 'Cancelar',
      waitForConfirm: true,
      onConfirm: async () => {
        setSubmitting(true);
        try {
          const res = await fetch(`${API_URL}/admin/pagos/${id}/aprobar`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ montoRecibido: montoRecibido.trim() === '' ? undefined : montoRecibido }) });
          const data = await res.json();
          if (!res.ok) throw new Error(data?.message || 'No se pudo aprobar el pago.');
          if (data.correosFallidos?.length) {
            show({ type: 'warning', title: 'Pago aprobado con envios pendientes', message: `No se pudieron enviar credenciales a: ${data.correosFallidos.join(', ')}. Vuelve a aprobar para reintentar.` });
          } else {
            show({ type: 'success', title: '¡Aprobado!', message: 'El pago fue aprobado y las credenciales fueron enviadas.' });
          }
          fetchPago();
        } catch (e: any) { show({ type: 'error', title: 'Error', message: e?.message || 'No se pudo aprobar el pago.' }); }
        finally { setSubmitting(false); }
      },
    });
  };

  const handleRechazar = () => {
    { const errM = validarMotivo(observacion, 'La observación'); if (errM && observacion.trim()) { show({ type: 'warning', title: 'Revisa el texto', message: errM }); return; } }
    if (!observacion.trim()) {
      show({ type: 'warning', title: 'Motivo requerido', message: 'Escribe el motivo del rechazo en el campo de observación.' });
      return;
    }
    show({
      type: 'confirm',
      title: 'Rechazar pago',
      message: 'El pago será marcado como rechazado con el motivo indicado.',
      confirmText: 'Rechazar',
      cancelText: 'Cancelar',
      onConfirm: async () => {
        setSubmitting(true);
        try {
          const res = await fetch(`${API_URL}/admin/pagos/${id}/rechazar`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ motivo: observacion.trim() }),
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) throw new Error(data?.message || 'No se pudo rechazar el pago.');
          show({ type: 'success', title: 'Rechazado', message: 'El pago fue rechazado y se avisó a la persona. Sus correos quedan libres para volver a registrarse.' });
          setObservacion('');
          fetchPago();
        } catch (e: any) { show({ type: 'error', title: 'Error', message: e?.message || 'No se pudo rechazar el pago.' }); }
        finally { setSubmitting(false); }
      },
    });
  };

  const handleObservar = async () => {
    { const errM = validarMotivo(observacion, 'La observación'); if (errM && observacion.trim()) { show({ type: 'warning', title: 'Revisa el texto', message: errM }); return; } }
    if (!observacion.trim()) {
      show({ type: 'warning', title: 'Requerido', message: 'Escribe una observación antes de continuar.' });
      return;
    }
    if (submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    try {
      await fetch(`${API_URL}/admin/pagos/${id}/observar`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ observacion }),
      });
      show({ type: 'success', title: '¡Enviado!', message: 'Se solicitó nueva evidencia a la empresa.' });
      setObservacion('');
      fetchPago();
    } catch { show({ type: 'error', title: 'Error', message: 'No se pudo enviar la observación.' }); }
    finally { setSubmitting(false); submittingRef.current = false; }
  };

  if (loading) {
    return <><>{modal}</><View className="flex-1 justify-center items-center bg-[#F9FAFB]"><ActivityIndicator color={GREEN} size="large" /></View></>;
  }

  if (!pago) {
    return <><>{modal}</><View className="flex-1 justify-center items-center"><Text className="text-gray-400">Pago no encontrado</Text></View></>;
  }

  const comprobante = pago.empresaeventocomprobantes?.[0];
  // Solo se puede gestionar un pago que aún está en revisión: ya aprobado o
  // rechazado no admite más acciones (igual que en la web).
  const estadoPago = pago.estadoVerificacionPago;
  const puedeGestionar = estadoPago !== 'COMPLETADO' && estadoPago !== 'RECHAZADO';
  const esForo = pago.empresa?.rubro === 'Foro';
  const persona = pago.empresa_usuario?.[0]?.usuario;
  const estadoColors: Record<string, string> = {
    COMPLETADO: '#dcfce7', PENDIENTE: '#ffedd5', OBSERVADO: '#fef9c3', RECHAZADO: '#fee2e2'
  };
  const estadoTextColors: Record<string, string> = {
    COMPLETADO: '#166534', PENDIENTE: '#9a3412', OBSERVADO: '#854d0e', RECHAZADO: '#991b1b'
  };

  return (
    <>
    {modal}
    {verFicha && pago.empresa?.id && <FichaEmpresaModal empresaId={pago.empresa.id} onClose={() => setVerFicha(false)} />}
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={{ flex: 1 }}>
    <ScrollView keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets className="flex-1 bg-[#F9FAFB]">
      <View className="p-4 space-y-4">
        {/* Resumen */}
        <View className="bg-white rounded-2xl border border-gray-100 shadow-sm p-5">
          <View className="flex-row items-center gap-2 mb-4">
            <Info color={GREEN} size={18} />
            <Text className="font-bold text-gray-900">Resumen del Registro</Text>
          </View>
          {[
            ...(esForo
              ? [
                  { label: 'Tipo', value: 'Foro · Personal' },
                  { label: 'Persona', value: persona ? `${persona.nombres} ${persona.apellidoPaterno}`.trim() : '—' },
                  { label: 'Institución', value: pago.empresa?.nombre },
                ]
              : [
                  { label: 'Empresa', value: pago.empresa?.nombre },
                  { label: 'Ciudad', value: pago.empresa?.ciudad?.nombre },
                ]),
            { label: 'Participantes', value: String(pago.numeroParticipantes) },
            { label: 'Monto pagado', value: pago.montoPagado ? `${Number(pago.montoPagado).toLocaleString()} BOB${pago.montoEsperado != null && Number(pago.montoEsperado) !== Number(pago.montoPagado) ? ` (esperado ${Number(pago.montoEsperado).toLocaleString()})` : ''}` : 'No especificado' },
            { label: 'Fecha de envío', value: pago.fechaHoraEnvioComprobante ? new Date(pago.fechaHoraEnvioComprobante).toLocaleDateString('es-BO') : '—' },
          ].map((item) => (
            <View key={item.label} className="flex-row justify-between items-center py-2.5 border-b border-gray-50">
              <Text className="text-sm text-gray-500">{item.label}</Text>
              <Text className="text-sm font-semibold text-gray-900">{item.value}</Text>
            </View>
          ))}
          <View className="flex-row justify-between items-center pt-2.5">
            <Text className="text-sm text-gray-500">Estado actual</Text>
            <View style={{ backgroundColor: estadoColors[pago.estadoVerificacionPago] || '#f3f4f6', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 }}>
              <Text style={{ color: estadoTextColors[pago.estadoVerificacionPago] || '#6b7280', fontSize: 11, fontWeight: '700' }}>
                {pago.estadoVerificacionPago}
              </Text>
            </View>
          </View>
          {!!pago.empresa?.id && (
            <TouchableOpacity
              onPress={() => setVerFicha(true)}
              style={{ marginTop: 14, borderWidth: 1.5, borderColor: GREEN, borderRadius: 12, paddingVertical: 11, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7 }}
            >
              <Eye color={GREEN} size={16} />
              <Text style={{ color: GREEN, fontSize: 13, fontWeight: '800' }}>Ver ficha completa de la empresa</Text>
            </TouchableOpacity>
          )}
        </View>

        {/* Comprobante */}
        <View className="bg-white rounded-2xl border border-gray-100 shadow-sm p-5">
          <View className="flex-row items-center gap-2 mb-4">
            <FileText color={GREEN} size={18} />
            <Text className="font-bold text-gray-900">Comprobante de pago</Text>
          </View>
          {comprobante ? (
            <>
              {comprobante.urlComprobantePagoInscripcion.match(/\.(jpg|jpeg|png|gif|webp)$/i) ? (
                <ImagenLightbox
                  uri={comprobante.urlComprobantePagoInscripcion}
                  style={{ width: '100%', height: 192, borderRadius: 12, marginBottom: 12, overflow: 'hidden', backgroundColor: '#f8fafc' }}
                />
              ) : (
                <TouchableOpacity
                  onPress={() => abrirEnlace(comprobante.urlComprobantePagoInscripcion)}
                  className="flex-row items-center justify-center gap-2 py-2.5 border border-gray-200 rounded-xl"
                >
                  <Download color={GREEN} size={16} />
                  <Text className="text-sm font-semibold" style={{ color: GREEN }}>Ver comprobante completo</Text>
                </TouchableOpacity>
              )}
            </>
          ) : (
            <View className="items-center py-8 border-2 border-dashed border-gray-200 rounded-xl">
              <FileText color="#d1d5db" size={32} />
              <Text className="text-sm text-gray-400 mt-2">Sin comprobante adjunto</Text>
            </View>
          )}
        </View>

        {estadoPago === 'RECHAZADO' && (
          <View style={{ backgroundColor: '#fef2f2', borderColor: '#fecaca', borderWidth: 1, borderRadius: 16, padding: 16 }}>
            <Text style={{ fontSize: 11, fontWeight: '800', color: '#b91c1c', textTransform: 'uppercase', marginBottom: 4 }}>Motivo de rechazo</Text>
            <Text style={{ fontSize: 14, color: '#7f1d1d' }}>{pago.motivoRechazoAcceso || pago.observacionSobreComprobante || 'Sin motivo registrado.'}</Text>
            <Text style={{ fontSize: 12, color: '#991b1b', marginTop: 8 }}>Este pago ya no admite acciones. Quien se registró puede volver a inscribirse con los mismos datos.</Text>
          </View>
        )}

        {/* Observación */}
        {puedeGestionar && (
        <View className="bg-white rounded-2xl border border-gray-100 shadow-sm p-5">
          <Text className="font-bold text-gray-900 mb-1">Solicitar nueva evidencia</Text>
          <Text className="text-sm text-gray-500 mb-3">Escribe por qué necesitas que la empresa reenvíe su comprobante.</Text>
          <TextInput maxLength={500}
            value={observacion}
            onChangeText={setObservacion}
            placeholder="Ej: El archivo es ilegible, por favor suba una imagen más clara..."
            multiline
            numberOfLines={4}
            textAlignVertical="top"
            className="border border-gray-200 rounded-xl px-4 py-3 text-sm text-gray-900 bg-gray-50"
            placeholderTextColor="#9ca3af"
          />
        </View>
        )}

        {puedeGestionar && (
          <View className="bg-white rounded-2xl border border-gray-100 p-4 mb-4">
            <Text className="text-sm font-bold text-gray-900 mb-1">Monto recibido (Bs)</Text>
            <TextInput maxLength={500}
              value={montoRecibido}
              onChangeText={setMontoRecibido}
              keyboardType="decimal-pad"
              placeholder="Monto real del comprobante"
              placeholderTextColor="#9ca3af"
              className="border border-gray-200 rounded-xl px-4 py-3 text-sm text-gray-900 bg-gray-50"
            />
            <Text className="text-xs text-gray-500 mt-1">
              {pago?.montoPagado != null ? `Esperado según el paquete: ${Number(pago.montoPagado).toLocaleString()} Bs. ` : ''}
              Cámbialo si lo que se pagó realmente es distinto; el total recaudado usará este monto.
            </Text>
          </View>
        )}

        {/* Botones */}
        {puedeGestionar && (
          <View className="space-y-3">
            <TouchableOpacity
              onPress={handleAprobar}
              disabled={submitting}
              style={{ backgroundColor: submitting ? '#9ca3af' : GREEN }}
              className="flex-row items-center justify-center gap-2 py-4 rounded-2xl shadow-sm"
            >
              <CheckCircle color="white" size={20} />
              <Text className="text-white font-bold text-base">Aprobar pago</Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={handleObservar}
              disabled={submitting || !observacion.trim()}
              className="flex-row items-center justify-center gap-2 py-4 rounded-2xl border border-gray-300 bg-white"
            >
              <AlertCircle color="#6b7280" size={20} />
              <Text className="text-gray-700 font-semibold text-base">Solicitar nueva evidencia</Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={handleRechazar}
              disabled={submitting}
              className="flex-row items-center justify-center gap-2 py-4 rounded-2xl border border-red-200 bg-red-50"
            >
              <XCircle color="#dc2626" size={20} />
              <Text className="font-semibold text-base" style={{ color: '#dc2626' }}>Rechazar pago</Text>
            </TouchableOpacity>
          </View>
        )}

        {pago.estadoVerificacionPago === 'COMPLETADO' && (
          <View className="flex-row items-center gap-3 bg-green-50 border border-green-100 rounded-2xl p-4">
            <CheckCircle color={GREEN} size={22} />
            <Text className="text-sm text-green-800 font-semibold flex-1">Este pago ya fue aprobado. La empresa tiene acceso habilitado.</Text>
          </View>
        )}

        <View className="h-8" />
      </View>
    </ScrollView>
    </KeyboardAvoidingView>
    </>
  );
}
