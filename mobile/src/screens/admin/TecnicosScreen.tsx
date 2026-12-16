import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  View, Text, ScrollView, TouchableOpacity, TextInput,
  ActivityIndicator, RefreshControl, Modal, Image, KeyboardAvoidingView, Platform,
} from 'react-native';
import { Mail, Plus, Pencil, Trash2, X, User } from 'lucide-react-native';
import * as ImagePicker from 'expo-image-picker';
import { permisoGaleria } from '../../utils/permisosMedia';
import { API_URL } from '../../utils/userStore';
import { useModal } from '../../components/AppModal';
import { correoValido, validarNombrePersona, validarTelefono } from '../../utils/validaciones';
import { sinEspacios, soloNombre } from '../../utils/validaciones';
import TelefonoInput from '../../components/TelefonoInput';

const GREEN = '#449D3A';

const defaultForm = {
  nombres: '',
  apellidoPaterno: '',
  apellidoMaterno: '',
  correo: '',
  telefono: '',
  urlFotoPerfil: '',
  rolEvento: 'TECNICO',
};

export default function TecnicosScreen() {
  const { show, modal } = useModal();
  const [tecnicos, setTecnicos] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [editId, setEditId] = useState<number | null>(null);
  const [form, setForm] = useState({ ...defaultForm });
  const [saving, setSaving] = useState(false);
  const guardandoRef = useRef(false);
  const [uploading, setUploading] = useState(false);
  const [resendingId, setResendingId] = useState<number | null>(null);

  const fetchTecnicos = useCallback(async () => {
    try {
      const res = await fetch(`${API_URL}/admin/tecnicos`);
      setTecnicos(await res.json());
    } catch {}
    finally { setLoading(false); setRefreshing(false); }
  }, []);

  useEffect(() => { fetchTecnicos(); }, []);

  const handlePickPhoto = async () => {
    const perm = await permisoGaleria();
    if (!perm.granted) { show({ type: 'warning', title: 'Permiso requerido', message: 'Necesitamos acceso a tus fotos.' }); return; }
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: 'images', allowsEditing: true, aspect: [1, 1], quality: 0.8 });
    if (!result.canceled && result.assets[0]) {
      const asset = result.assets[0];
      if (asset.fileSize && asset.fileSize > 10 * 1024 * 1024) {
        show({ type: 'error', title: 'Imagen muy grande', message: 'La imagen no puede superar 10 MB.' });
        return;
      }
      setUploading(true);
      try {
        const fd = new FormData();
        fd.append('file', { uri: asset.uri, name: 'photo.jpg', type: asset.mimeType || 'image/jpeg' } as any);
        const res = await fetch(`${API_URL}/admin/imagenes/upload`, { method: 'POST', body: fd });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.url) throw new Error(data?.message || 'No se pudo subir la foto.');
        setForm((f) => ({ ...f, urlFotoPerfil: data.url }));
      } catch (e: any) { show({ type: 'error', title: 'Error', message: e.message || 'No se pudo subir la foto. Revisa tu conexión e intenta de nuevo.' }); }
      finally { setUploading(false); }
    }
  };

  const handleSave = async () => {
    if (!form.nombres || !form.apellidoPaterno || !form.correo || !form.telefono) {
      show({ type: 'warning', title: 'Requerido', message: 'Completa nombre, apellido, correo y teléfono.' });
      return;
    }
    const errNom = validarNombrePersona(form.nombres, 'El nombre');
    if (errNom) { show({ type: 'error', title: 'Datos inválidos', message: errNom }); return; }
    const errApe = validarNombrePersona(form.apellidoPaterno, 'El apellido paterno');
    if (errApe) { show({ type: 'error', title: 'Datos inválidos', message: errApe }); return; }
    if (form.apellidoMaterno?.trim()) {
      const errApeM = validarNombrePersona(form.apellidoMaterno, 'El apellido materno');
      if (errApeM) { show({ type: 'error', title: 'Datos inválidos', message: errApeM }); return; }
    }
    if (!correoValido(form.correo)) { show({ type: 'error', title: 'Datos inválidos', message: 'El correo electrónico no es válido.' }); return; }
    const errTel = validarTelefono(form.telefono);
    if (errTel) { show({ type: 'error', title: 'Datos inválidos', message: errTel }); return; }
    if (guardandoRef.current) return;
    guardandoRef.current = true;
    setSaving(true);
    try {
      const url = editId ? `${API_URL}/admin/tecnicos/${editId}` : `${API_URL}/admin/tecnicos`;
      const res = await fetch(url, { method: editId ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(form) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || 'Error al guardar');
      show(data.correoEnviado === false && !editId
        ? { type: 'warning', title: 'Técnico creado', message: 'La cuenta se creó, pero no se pudieron enviar las credenciales. Revisa la configuración de correo.' }
        : { type: 'success', title: '¡Listo!', message: editId ? 'Técnico actualizado.' : data.reactivado ? 'Técnico reactivado y credenciales enviadas por correo.' : 'Técnico creado y credenciales enviadas por correo.' });
      setShowForm(false);
      fetchTecnicos();
    } catch (e: any) { show({ type: 'error', title: 'Error', message: e.message || 'No se pudo guardar.' }); }
    finally { setSaving(false); guardandoRef.current = false; }
  };

  const handleDelete = (id: number, nombre: string) => {
    show({
      type: 'confirm',
      title: 'Eliminar técnico',
      message: `¿Deseas eliminar a "${nombre}"? Esta acción no se puede deshacer.`,
      confirmText: 'Eliminar',
      cancelText: 'Cancelar',
      onConfirm: async () => { await fetch(`${API_URL}/admin/tecnicos/${id}`, { method: 'DELETE' }); fetchTecnicos(); },
    });
  };

  const handleResend = (id: number, nombre: string) => {
    show({
      type: 'confirm',
      title: 'Reenviar credenciales',
      message: `Se generará una contraseña temporal nueva para ${nombre}. La anterior solo se reemplazará si el correo se envía correctamente.`,
      confirmText: 'Reenviar',
      cancelText: 'Cancelar',
      onConfirm: async () => {
        setResendingId(id);
        try {
          const res = await fetch(`${API_URL}/admin/tecnicos/${id}/reenviar-credenciales`, { method: 'POST' });
          const data = await res.json();
          if (!res.ok) throw new Error(data?.message || 'No se pudieron reenviar las credenciales.');
          show({ type: 'success', title: 'Credenciales reenviadas', message: 'La nueva contraseña temporal fue enviada al correo del técnico.' });
          fetchTecnicos();
        } catch (error: any) {
          show({ type: 'error', title: 'No se pudo reenviar', message: error.message || 'Intenta nuevamente.' });
        } finally {
          setResendingId(null);
        }
      },
    });
  };

  const set = (k: string, v: string) => setForm((f) => ({ ...f, [k]: v }));

  return (
    <>
    {modal}
    <View className="flex-1 bg-[#F9FAFB]">
      <View className="bg-white px-4 pt-4 pb-4 border-b border-gray-100 flex-row items-center justify-between">
        <Text className="text-lg font-bold text-gray-900">Técnicos ({tecnicos.length})</Text>
        <TouchableOpacity
          onPress={() => { setForm({ ...defaultForm }); setEditId(null); setShowForm(true); }}
          style={{ backgroundColor: GREEN }}
          className="flex-row items-center gap-1.5 px-4 py-2.5 rounded-xl"
        >
          <Plus color="white" size={16} />
          <Text className="text-white font-semibold text-sm">Agregar</Text>
        </TouchableOpacity>
      </View>

      {loading ? (
        <View className="flex-1 justify-center items-center"><ActivityIndicator color={GREEN} size="large" /></View>
      ) : (
        <ScrollView keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets className="flex-1" refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); fetchTecnicos(); }} tintColor={GREEN} />}>
          {tecnicos.length === 0 ? (
            <View className="items-center py-16">
              <User color="#d1d5db" size={40} />
              <Text className="text-gray-400 text-sm mt-3">No hay técnicos registrados</Text>
            </View>
          ) : (
            tecnicos.map((t) => (
              <View key={t.id} className="mx-4 mt-3 bg-white rounded-2xl border border-gray-100 shadow-sm p-4 flex-row items-center gap-4">
                <View className="w-14 h-14 rounded-full bg-gray-100 items-center justify-center overflow-hidden shrink-0">
                  {t.urlFotoPerfil
                    ? <Image source={{ uri: t.urlFotoPerfil }} className="w-full h-full" resizeMode="contain" />
                    : <User color="#9ca3af" size={24} />
                  }
                </View>
                <View className="flex-1">
                  <Text className="font-bold text-gray-900 text-sm">{t.nombres} {t.apellidoPaterno}</Text>
                  <Text className="text-xs text-gray-500">{t.correo}</Text>
                  <Text className="text-xs text-gray-400">{t.telefono}</Text>
                  <View className="flex-row flex-wrap gap-1 mt-1">
                    <View style={{ backgroundColor: '#dcfce7', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 999 }}>
                      <Text style={{ color: GREEN, fontSize: 9, fontWeight: '700' }}>{t.rolEvento === 'TECNICO_EVENTOS' ? 'EVENTOS EN VIVO' : 'TÉCNICO'}</Text>
                    </View>
                    {t.evento && (
                      <View style={{ backgroundColor: '#eff6ff', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 999 }}>
                        <Text style={{ color: '#2563eb', fontSize: 9, fontWeight: '600' }} numberOfLines={1}>
                          {t.evento.nombre} {t.evento.edicion}
                        </Text>
                      </View>
                    )}
                    {t.estadoUltimoEnvioCredenciales && (
                      <View style={{ backgroundColor: t.estadoUltimoEnvioCredenciales === 'ENVIADO' ? '#f0fdf4' : t.estadoUltimoEnvioCredenciales === 'FALLIDO' ? '#fef2f2' : '#fffbeb', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 999 }}>
                        <Text style={{ color: t.estadoUltimoEnvioCredenciales === 'ENVIADO' ? '#166534' : t.estadoUltimoEnvioCredenciales === 'FALLIDO' ? '#b91c1c' : '#92400e', fontSize: 9, fontWeight: '600' }}>
                          Correo {t.estadoUltimoEnvioCredenciales === 'ENVIADO' ? 'enviado' : t.estadoUltimoEnvioCredenciales === 'FALLIDO' ? 'fallido' : 'pendiente'}
                        </Text>
                      </View>
                    )}
                  </View>
                </View>
                <View className="gap-2">
                  <TouchableOpacity
                    onPress={() => handleResend(t.id, `${t.nombres} ${t.apellidoPaterno}`)}
                    disabled={resendingId === t.id}
                    className="p-2 bg-blue-50 rounded-xl"
                  >
                    <Mail color="#2563eb" size={16} />
                  </TouchableOpacity>
                  <TouchableOpacity onPress={() => {
                    setForm({ nombres: t.nombres, apellidoPaterno: t.apellidoPaterno, apellidoMaterno: t.apellidoMaterno || '', correo: t.correo, telefono: t.telefono, urlFotoPerfil: t.urlFotoPerfil || '', rolEvento: t.rolEvento || 'TECNICO' });
                    setEditId(t.id); setShowForm(true);
                  }} className="p-2 bg-green-50 rounded-xl">
                    <Pencil color={GREEN} size={16} />
                  </TouchableOpacity>
                  <TouchableOpacity onPress={() => handleDelete(t.id, `${t.nombres} ${t.apellidoPaterno}`)}
                    className="p-2 bg-red-50 rounded-xl">
                    <Trash2 color="#ef4444" size={16} />
                  </TouchableOpacity>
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
              <Text className="text-lg font-bold text-gray-900">{editId ? 'Editar' : 'Nuevo'} técnico</Text>
              <TouchableOpacity onPress={() => setShowForm(false)}><X color="#9ca3af" size={22} /></TouchableOpacity>
            </View>
            <ScrollView keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets showsVerticalScrollIndicator={false}>
              <Text className="text-sm font-semibold text-gray-700 mb-2">Tipo de técnico *</Text>
              <View className="flex-row gap-2 mb-4">
                {[['TECNICO','General'],['TECNICO_EVENTOS','Eventos en vivo']].map(([value,label]) => <TouchableOpacity key={value} onPress={() => set('rolEvento', value)} style={{ backgroundColor: form.rolEvento === value ? GREEN : '#f1f5f9' }} className="flex-1 rounded-xl py-3 items-center"><Text style={{ color: form.rolEvento === value ? '#fff' : '#475569', fontSize: 12, fontWeight: '700' }}>{label}</Text></TouchableOpacity>)}
              </View>
              {/* Foto */}
              <View className="items-center mb-4">
                <TouchableOpacity onPress={handlePickPhoto}>
                  <View className="w-20 h-20 rounded-full bg-gray-100 items-center justify-center overflow-hidden">
                    {form.urlFotoPerfil
                      ? <Image source={{ uri: form.urlFotoPerfil }} className="w-full h-full" resizeMode="contain" />
                      : <User color="#9ca3af" size={32} />
                    }
                  </View>
                  <Text style={{ color: GREEN }} className="text-xs font-semibold text-center mt-2">{uploading ? 'Subiendo...' : 'Cambiar foto'}</Text>
                </TouchableOpacity>
              </View>
              {[
                { label: 'Nombres *', key: 'nombres' },
                { label: 'Apellido paterno *', key: 'apellidoPaterno' },
                { label: 'Apellido materno', key: 'apellidoMaterno' },
                { label: 'Teléfono *', key: 'telefono', keyboardType: 'phone-pad' },
                { label: 'Correo electrónico *', key: 'correo', keyboardType: 'email-address' },
              ].map(({ label, key, keyboardType }: any) => (
                <View key={key} className="mb-3">
                  <Text className="text-sm font-semibold text-gray-700 mb-1">{label}</Text>
                  {key === 'telefono' ? (
                    <TelefonoInput value={(form as any)[key]} onChange={(v) => set(key, v)} />
                  ) : (
                    <TextInput
                      value={(form as any)[key]}
                      onChangeText={(v) => set(key, key === 'correo' ? sinEspacios(v).toLowerCase() : key.startsWith('nombre') || key.startsWith('apellido') ? soloNombre(v) : v)}
                      keyboardType={keyboardType || 'default'}
                      maxLength={key === 'correo' ? 105 : key.startsWith('nombre') || key.startsWith('apellido') ? 65 : 45}
                      editable={key !== 'correo' || !editId}
                      placeholderTextColor="#9ca3af"
                      autoCapitalize={key === 'correo' ? 'none' : 'words'}
                      className={`border border-gray-200 rounded-xl px-3 py-2.5 text-sm ${key === 'correo' && editId ? 'bg-gray-50 text-gray-400' : ''}`}
                    />
                  )}
                </View>
              ))}
              {!editId && (
                <View className="mb-3 rounded-xl border border-green-100 bg-green-50 p-3">
                  <Text className="text-sm text-green-700">La contraseña temporal se generará automáticamente y llegará al correo del técnico.</Text>
                </View>
              )}
            </ScrollView>
            <View className="flex-row gap-3 mt-4">
              <TouchableOpacity onPress={() => setShowForm(false)}
                className="flex-1 py-3.5 border border-gray-200 rounded-2xl items-center">
                <Text className="font-semibold text-gray-600">Cancelar</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={handleSave} disabled={saving}
                style={{ backgroundColor: saving ? '#9ca3af' : GREEN }}
                className="flex-1 py-3.5 rounded-2xl items-center">
                <Text className="text-white font-semibold">{saving ? 'Guardando...' : 'Guardar'}</Text>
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
