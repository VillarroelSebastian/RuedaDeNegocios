import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  View, Text, ScrollView, TouchableOpacity, TextInput,
  ActivityIndicator, RefreshControl, Modal, Image, KeyboardAvoidingView, Platform, Switch,
} from 'react-native';
import { Plus, X, Newspaper, Clock } from 'lucide-react-native';
import * as ImagePicker from 'expo-image-picker';
import { permisoGaleria } from '../../utils/permisosMedia';
import { API_URL, userStore } from '../../utils/userStore';
import { useModal } from '../../components/AppModal';
import { validarNoticia } from '../../utils/validarContenido';
import ImagenLightbox from '../../components/ImagenLightbox';
import FechaHoraInput from '../../components/FechaHoraInput';

const GREEN = '#449D3A';

const TIPOS = ['COMUNICADO', 'NOTICIA', 'ANUNCIO', 'ALERTA'];

const defaultForm = {
  tituloNoticia: '',
  contenidoNoticia: '',
  tipoNoticia: 'COMUNICADO',
  urlImagenNoticia: '',
  programada: false,
  fechaProgramada: '',
  horaProgramada: '',
};

// Bolivia es UTC-4 todo el año (sin horario de verano).
function fechaHoraBoliviaAISO(fecha: string, hora: string) {
  return `${fecha}T${hora}:00-04:00`;
}
function isoAFechaBolivia(iso: string) {
  const d = new Date(new Date(iso).getTime() - 4 * 3600_000);
  return {
    fecha: `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`,
    hora: `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`,
  };
}

export default function NoticiasScreen() {
  const { show, modal } = useModal();
  const [noticias, setNoticias] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [editId, setEditId] = useState<number | null>(null);
  const [form, setForm] = useState({ ...defaultForm });
  const [saving, setSaving] = useState(false);
  const guardandoRef = useRef(false);
  const [uploading, setUploading] = useState(false);

  const fetchNoticias = useCallback(async () => {
    try {
      const res = await fetch(`${API_URL}/admin/noticias`);
      setNoticias(await res.json());
    } catch {}
    finally { setLoading(false); setRefreshing(false); }
  }, []);

  useEffect(() => { fetchNoticias(); }, []);

  const handlePickImage = async () => {
    const perm = await permisoGaleria();
    if (!perm.granted) { show({ type: 'warning', title: 'Permiso requerido', message: 'Necesitamos acceso a tus fotos.' }); return; }
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: 'images', quality: 0.8 });
    if (!result.canceled && result.assets[0]) {
      const uri = result.assets[0].uri;
      setUploading(true);
      try {
        const fd = new FormData();
        fd.append('file', { uri, name: 'image.jpg', type: 'image/jpeg' } as any);
        const res = await fetch(`${API_URL}/admin/imagenes/upload`, { method: 'POST', body: fd });
        const data = await res.json();
        setForm((f) => ({ ...f, urlImagenNoticia: data.url }));
      } catch { show({ type: 'error', title: 'Error', message: 'No se pudo subir la imagen.' }); }
      finally { setUploading(false); }
    }
  };

  const handleSave = async (estadoDeseado: 'BORRADOR' | 'PUBLICAR') => {
    if (guardandoRef.current) return;
    if (!form.tituloNoticia || !form.contenidoNoticia) {
      show({ type: 'warning', title: 'Requerido', message: 'Ingresa título y contenido.' });
      return;
    }
    const errNot = validarNoticia(form);
    if (errNot) { show({ type: 'warning', title: 'Revisa los datos', message: errNot }); return; }
    let estadoPublicacion: 'BORRADOR' | 'PROGRAMADA' | 'PUBLICADO';
    let fechaHoraPublicacion: string | undefined;
    if (estadoDeseado === 'BORRADOR') {
      estadoPublicacion = 'BORRADOR';
    } else if (form.programada) {
      if (!form.fechaProgramada || !form.horaProgramada) {
        show({ type: 'warning', title: 'Falta la fecha', message: 'Indica la fecha y hora de publicación programada.' });
        return;
      }
      fechaHoraPublicacion = fechaHoraBoliviaAISO(form.fechaProgramada, form.horaProgramada);
      if (new Date(fechaHoraPublicacion).getTime() <= Date.now()) {
        show({ type: 'warning', title: 'Fecha inválida', message: 'La fecha y hora programada debe ser futura.' });
        return;
      }
      estadoPublicacion = 'PROGRAMADA';
    } else {
      estadoPublicacion = 'PUBLICADO';
    }
    guardandoRef.current = true;
    setSaving(true);
    try {
      const user = userStore.get();
      const payload = {
        tituloNoticia: form.tituloNoticia,
        contenidoNoticia: form.contenidoNoticia,
        tipoNoticia: form.tipoNoticia,
        urlImagenNoticia: form.urlImagenNoticia,
        estadoPublicacion,
        ...(fechaHoraPublicacion ? { fechaHoraPublicacion } : {}),
        usuario_id: user?.id || 1,
      };
      const url = editId ? `${API_URL}/admin/noticias/${editId}` : `${API_URL}/admin/noticias`;
      const res = await fetch(url, { method: editId ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.message || 'No se pudo guardar.');
      show({
        type: 'success', title: '¡Listo!',
        message: estadoPublicacion === 'BORRADOR' ? 'Se guardó como borrador.' : estadoPublicacion === 'PROGRAMADA' ? 'Se publicará automáticamente en la fecha y hora indicadas.' : 'El comunicado ya está publicado.',
      });
      setShowForm(false);
      fetchNoticias();
    } catch (e: any) { show({ type: 'error', title: 'Error', message: e.message || 'No se pudo guardar.' }); }
    finally { setSaving(false); guardandoRef.current = false; }
  };

  const handleDelete = (id: number, titulo: string) => {
    show({
      type: 'confirm',
      title: 'Eliminar comunicado',
      message: `¿Deseas eliminar "${titulo}"? Esta acción no se puede deshacer.`,
      confirmText: 'Eliminar',
      cancelText: 'Cancelar',
      onConfirm: async () => { await fetch(`${API_URL}/admin/noticias/${id}`, { method: 'DELETE' }); fetchNoticias(); },
    });
  };

  const set = (k: string, v: string) => setForm((f) => ({ ...f, [k]: v }));

  return (
    <>
    {modal}
    <View className="flex-1 bg-[#F9FAFB]">
      <View className="bg-white px-4 pt-4 pb-4 border-b border-gray-100 flex-row items-center justify-between">
        <Text className="text-lg font-bold text-gray-900">Noticias ({noticias.length})</Text>
        <TouchableOpacity
          onPress={() => { setForm({ ...defaultForm }); setEditId(null); setShowForm(true); }}
          style={{ backgroundColor: GREEN }}
          className="flex-row items-center gap-1.5 px-4 py-2.5 rounded-xl"
        >
          <Plus color="white" size={16} />
          <Text className="text-white font-semibold text-sm">Nueva</Text>
        </TouchableOpacity>
      </View>

      {loading ? (
        <View className="flex-1 justify-center items-center"><ActivityIndicator color={GREEN} size="large" /></View>
      ) : (
        <ScrollView keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets className="flex-1" refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); fetchNoticias(); }} tintColor={GREEN} />}>
          {noticias.length === 0 ? (
            <View className="items-center py-16">
              <Newspaper color="#d1d5db" size={40} />
              <Text className="text-gray-400 text-sm mt-3">No hay comunicados publicados</Text>
            </View>
          ) : (
            noticias.map((n) => (
              <View key={n.id} className="mx-4 mt-3 bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
                {n.urlImagenNoticia && (
                  <ImagenLightbox uri={n.urlImagenNoticia} style={{ width: '100%', height: 128 }} />
                )}
                <View className="p-4">
                  <View className="flex-row items-center justify-between mb-2">
                    <View style={{ backgroundColor: '#dbeafe', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999 }}>
                      <Text style={{ color: '#1e40af', fontSize: 10, fontWeight: '700' }}>{n.tipoNoticia}</Text>
                    </View>
                    <View style={{ backgroundColor: n.estadoPublicacion === 'PUBLICADO' ? '#dcfce7' : n.estadoPublicacion === 'PROGRAMADA' ? '#fef3c7' : '#f3f4f6', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, flexDirection: 'row', alignItems: 'center', gap: 3 }}>
                      {n.estadoPublicacion === 'PROGRAMADA' && <Clock color="#92400e" size={10} />}
                      <Text style={{ color: n.estadoPublicacion === 'PUBLICADO' ? '#166534' : n.estadoPublicacion === 'PROGRAMADA' ? '#92400e' : '#9ca3af', fontSize: 10, fontWeight: '700' }}>
                        {n.estadoPublicacion === 'PUBLICADO' ? 'Publicado' : n.estadoPublicacion === 'PROGRAMADA' ? 'Programada' : 'Borrador'}
                      </Text>
                    </View>
                  </View>
                  <Text className="font-bold text-gray-900 text-sm mb-1" numberOfLines={2}>{n.tituloNoticia}</Text>
                  <Text className="text-xs text-gray-500" numberOfLines={2}>{n.contenidoNoticia}</Text>
                  {n.estadoPublicacion === 'PROGRAMADA' && (
                    <Text style={{ fontSize: 10, color: '#b45309', fontWeight: '600', marginTop: 4 }}>
                      Se publica el {new Date(n.fechaHoraPublicacion).toLocaleString('es-BO', { timeZone: 'America/La_Paz', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}
                    </Text>
                  )}
                  <Text className="text-[10px] text-gray-400 mt-2">{new Date(n.fechaCreacion).toLocaleDateString('es-BO', { day: '2-digit', month: 'short', year: 'numeric' })}</Text>
                  <View className="flex-row gap-2 mt-3 pt-3 border-t border-gray-50">
                    <TouchableOpacity onPress={() => {
                      const programada = n.estadoPublicacion === 'PROGRAMADA';
                      const { fecha, hora } = programada ? isoAFechaBolivia(n.fechaHoraPublicacion) : { fecha: '', hora: '' };
                      setForm({ tituloNoticia: n.tituloNoticia, contenidoNoticia: n.contenidoNoticia, tipoNoticia: n.tipoNoticia, urlImagenNoticia: n.urlImagenNoticia || '', programada, fechaProgramada: fecha, horaProgramada: hora });
                      setEditId(n.id); setShowForm(true);
                    }}
                      className="flex-1 py-2 bg-green-50 rounded-xl items-center">
                      <Text style={{ color: GREEN }} className="text-xs font-semibold">Editar</Text>
                    </TouchableOpacity>
                    <TouchableOpacity onPress={() => handleDelete(n.id, n.tituloNoticia)}
                      className="flex-1 py-2 bg-red-50 rounded-xl items-center">
                      <Text className="text-xs font-semibold text-red-600">Eliminar</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              </View>
            ))
          )}
          <View className="h-8" />
        </ScrollView>
      )}

      {/* Modal Form */}
      <Modal visible={showForm} transparent animationType="slide">
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={{ flex: 1 }}>
        <View className="flex-1 bg-black/40 justify-end">
          <View className="bg-white rounded-t-3xl p-6 max-h-[90%]">
            <View className="flex-row items-center justify-between mb-4">
              <Text className="text-lg font-bold text-gray-900">{editId ? 'Editar' : 'Nuevo'} comunicado</Text>
              <TouchableOpacity onPress={() => setShowForm(false)}><X color="#9ca3af" size={22} /></TouchableOpacity>
            </View>
            <ScrollView keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets showsVerticalScrollIndicator={false}>
              <View className="mb-3">
                <Text className="text-sm font-semibold text-gray-700 mb-1">Título *</Text>
                <TextInput maxLength={105} value={form.tituloNoticia} onChangeText={(v) => set('tituloNoticia', v)}
                  placeholder="Bienvenidos a la Rueda de Negocios 2024"
                  placeholderTextColor="#9ca3af"
                  className="border border-gray-200 rounded-xl px-3 py-2.5 text-sm" />
              </View>
              <View className="mb-3">
                <Text className="text-sm font-semibold text-gray-700 mb-1">Contenido *</Text>
                <TextInput maxLength={500} value={form.contenidoNoticia} onChangeText={(v) => set('contenidoNoticia', v)}
                  multiline numberOfLines={4} textAlignVertical="top"
                  placeholder="Escribe el mensaje aquí..."
                  placeholderTextColor="#9ca3af"
                  className="border border-gray-200 rounded-xl px-3 py-2.5 text-sm" />
              </View>
              {/* Imagen */}
              <View className="mb-3">
                <Text className="text-sm font-semibold text-gray-700 mb-1">Imagen (opcional)</Text>
                {form.urlImagenNoticia ? (
                  <View>
                    <Image source={{ uri: form.urlImagenNoticia }} className="w-full h-24 rounded-xl" resizeMode="contain" />
                    <TouchableOpacity onPress={() => set('urlImagenNoticia', '')} className="mt-1">
                      <Text className="text-xs text-red-500">Eliminar imagen</Text>
                    </TouchableOpacity>
                  </View>
                ) : (
                  <TouchableOpacity onPress={handlePickImage}
                    className="border-2 border-dashed border-gray-200 rounded-xl py-6 items-center">
                    <Text style={{ color: GREEN }} className="text-sm font-semibold">{uploading ? 'Subiendo...' : 'Seleccionar imagen'}</Text>
                  </TouchableOpacity>
                )}
              </View>

              {/* Programación */}
              <View style={{ borderWidth: 1, borderColor: '#e5e7eb', borderRadius: 12, padding: 12, marginBottom: 12 }}>
                <View className="flex-row items-center justify-between">
                  <Text className="text-sm font-semibold text-gray-700">Noticia programada</Text>
                  <Switch value={form.programada} onValueChange={(v) => setForm((f) => ({ ...f, programada: v }))} trackColor={{ true: GREEN }} />
                </View>
                {form.programada && (
                  <View style={{ flexDirection: 'row', gap: 10, marginTop: 12 }}>
                    <View style={{ flex: 1 }}>
                      <Text className="text-xs font-semibold text-gray-600 mb-1">Fecha (Bolivia)</Text>
                      <FechaHoraInput modo="date" valor={form.fechaProgramada} onCambiar={(v) => set('fechaProgramada', v)} placeholder="Fecha" />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text className="text-xs font-semibold text-gray-600 mb-1">Hora (Bolivia)</Text>
                      <FechaHoraInput modo="time" valor={form.horaProgramada} onCambiar={(v) => set('horaProgramada', v)} placeholder="Hora" />
                    </View>
                  </View>
                )}
                {form.programada && (
                  <Text style={{ fontSize: 11, color: '#9ca3af', marginTop: 8 }}>Se publicará sola en esa fecha y hora; hasta entonces queda como "Programada".</Text>
                )}
              </View>
            </ScrollView>
            <View className="flex-row gap-2 mt-4">
              <TouchableOpacity onPress={() => setShowForm(false)}
                className="flex-1 py-3.5 border border-gray-200 rounded-2xl items-center">
                <Text className="font-semibold text-gray-600">Cancelar</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={() => handleSave('BORRADOR')} disabled={saving}
                className="flex-1 py-3.5 border border-gray-300 rounded-2xl items-center">
                <Text className="font-semibold text-gray-700" style={{ fontSize: 12 }}>Guardar borrador</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={() => handleSave('PUBLICAR')} disabled={saving}
                style={{ backgroundColor: saving ? '#9ca3af' : GREEN }}
                className="flex-1 py-3.5 rounded-2xl items-center">
                <Text className="text-white font-semibold" style={{ fontSize: 12 }}>{saving ? 'Guardando...' : form.programada ? 'Programar' : 'Publicar'}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
    </>
  );
}
