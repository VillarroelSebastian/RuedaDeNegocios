import React, { useState, useEffect, useRef } from 'react';
import {
  View, Text, ScrollView, TouchableOpacity, TextInput,
  Image, ActivityIndicator,
} from 'react-native';
import { User, Camera, Save, LogOut, Lock, Eye, EyeOff } from 'lucide-react-native';
import * as ImagePicker from 'expo-image-picker';
import { permisoGaleria } from '../../utils/permisosMedia';
import { API_URL, userStore } from '../../utils/userStore';
import { useModal } from '../../components/AppModal';
import KeyboardSafeView from '../../components/KeyboardSafeView';
import { validarNombrePersona, validarTelefono } from '../../utils/validaciones';
import CuentaLegal from '../../components/CuentaLegal';
import { cerrarSesion } from '../../utils/cerrarSesion';
import { soloNombre } from '../../utils/validaciones';
import TelefonoInput from '../../components/TelefonoInput';

const GREEN = '#449D3A';

export default function ConfiguracionScreen({ navigation }: any) {
  const { show, modal } = useModal();
  const [user, setUser] = useState<any>(null);
  const [form, setForm] = useState({ nombres: '', apellidoPaterno: '', apellidoMaterno: '', correo: '', telefono: '', urlFotoPerfil: '' });
  const [passForm, setPassForm] = useState({ contraseniaActual: '', nuevaContrasenia: '', confirmar: '' });
  const [mostrarPass, setMostrarPass] = useState(false);
  const [tab, setTab] = useState<'perfil' | 'seguridad'>('perfil');
  const [saving, setSaving] = useState(false);
  const guardandoPerfilRef = useRef(false);
  const guardandoPasswordRef = useRef(false);
  const [uploading, setUploading] = useState(false);

  useEffect(() => {
    const u = userStore.get();
    if (u) {
      setUser(u);
      setForm({ nombres: u.nombres || '', apellidoPaterno: u.apellidoPaterno || '', apellidoMaterno: u.apellidoMaterno || '', correo: u.correo || '', telefono: u.telefono || '', urlFotoPerfil: u.urlFotoPerfil || '' });
    }
  }, []);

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

  const handleSavePerfil = async () => {
    if (!user) return;
    const errNom = validarNombrePersona(form.nombres, 'El nombre');
    if (errNom) { show({ type: 'error', title: 'Datos inválidos', message: errNom }); return; }
    const errApe = validarNombrePersona(form.apellidoPaterno, 'El apellido paterno');
    if (errApe) { show({ type: 'error', title: 'Datos inválidos', message: errApe }); return; }
    if (form.apellidoMaterno.trim()) {
      const errApeM = validarNombrePersona(form.apellidoMaterno, 'El apellido materno');
      if (errApeM) { show({ type: 'error', title: 'Datos inválidos', message: errApeM }); return; }
    }
    if (form.telefono.trim()) {
      const errTel = validarTelefono(form.telefono);
      if (errTel) { show({ type: 'error', title: 'Datos inválidos', message: errTel }); return; }
    }
    if (guardandoPerfilRef.current) return;
    guardandoPerfilRef.current = true;
    setSaving(true);
    try {
      const res = await fetch(`${API_URL}/admin/perfil/${user.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      });
      const updated = await res.json();
      if (!res.ok) throw new Error(updated?.message || 'No se pudo actualizar el perfil.');
      const newUser = { ...user, ...updated };
      await userStore.set(newUser);
      setUser(newUser);
      show({ type: 'success', title: '¡Listo!', message: 'Perfil actualizado correctamente.' });
    } catch { show({ type: 'error', title: 'Error', message: 'No se pudo actualizar el perfil.' }); }
    finally { setSaving(false); guardandoPerfilRef.current = false; }
  };

  const handleSavePassword = async () => {
    if (!user) return;
    if (!passForm.contraseniaActual || !passForm.nuevaContrasenia) {
      show({ type: 'warning', title: 'Requerido', message: 'Ingresa la contraseña actual y la nueva.' });
      return;
    }
    if (passForm.nuevaContrasenia !== passForm.confirmar) {
      show({ type: 'error', title: 'Error', message: 'Las contraseñas no coinciden.' });
      return;
    }
    if (passForm.nuevaContrasenia.length < 6) {
      show({ type: 'warning', title: 'Contraseña muy corta', message: 'La nueva contraseña debe tener al menos 6 caracteres.' });
      return;
    }
    if (guardandoPasswordRef.current) return;
    guardandoPasswordRef.current = true;
    setSaving(true);
    try {
      const res = await fetch(`${API_URL}/admin/perfil/${user.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...form, contraseniaActual: passForm.contraseniaActual, nuevaContrasenia: passForm.nuevaContrasenia }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.message || 'Contraseña actual incorrecta.');
      show({ type: 'success', title: '¡Listo!', message: 'Contraseña cambiada correctamente.' });
      setPassForm({ contraseniaActual: '', nuevaContrasenia: '', confirmar: '' });
    } catch (e: any) { show({ type: 'error', title: 'Error', message: e.message || 'No se pudo cambiar la contraseña.' }); }
    finally { setSaving(false); guardandoPasswordRef.current = false; }
  };

  const handleLogout = () => {
    show({
      type: 'confirm',
      title: 'Cerrar sesión',
      message: '¿Estás seguro que quieres cerrar sesión?',
      confirmText: 'Cerrar sesión',
      cancelText: 'Cancelar',
      onConfirm: async () => { try { await cerrarSesion(); } catch { show({ type: 'error', title: 'Cerrar sesi\u00f3n', message: 'No se pudo desactivar este dispositivo. Revisa tu conexi\u00f3n y vuelve a cerrar sesi\u00f3n.' }); } },
    });
  };

  const setF = (k: string, v: string) => setForm((f) => ({ ...f, [k]: v }));
  const setP = (k: string, v: string) => setPassForm((f) => ({ ...f, [k]: v }));

  return (
    <>
    {modal}
    <KeyboardSafeView>
    <ScrollView keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets className="flex-1 bg-[#F9FAFB]">
      <View className="p-4 space-y-4">
        {/* Perfil header */}
        <View className="bg-white rounded-2xl border border-gray-100 shadow-sm p-5 items-center">
          <View className="relative">
            <View className="w-24 h-24 rounded-full bg-gray-100 items-center justify-center overflow-hidden border-4 border-white shadow-md">
              {form.urlFotoPerfil
                ? <Image source={{ uri: form.urlFotoPerfil }} className="w-full h-full" resizeMode="contain" />
                : <User color="#9ca3af" size={36} />
              }
            </View>
            <TouchableOpacity
              onPress={handlePickPhoto}
              style={{ backgroundColor: GREEN }}
              className="absolute bottom-0 right-0 w-8 h-8 rounded-full items-center justify-center shadow-sm"
            >
              <Camera color="white" size={14} />
            </TouchableOpacity>
          </View>
          {uploading && <Text style={{ color: GREEN }} className="text-xs mt-2">Subiendo imagen...</Text>}
          <Text className="font-bold text-gray-900 mt-3 text-lg">{user?.nombres} {user?.apellidoPaterno}</Text>
          <Text className="text-sm text-gray-500">{user?.correo}</Text>
          <View style={{ backgroundColor: '#dcfce7', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, marginTop: 6 }}>
            <Text style={{ color: GREEN, fontSize: 11, fontWeight: '700' }}>{user?.rolEvento?.toUpperCase()}</Text>
          </View>
        </View>

        {/* Tabs */}
        <View className="flex-row gap-2">
          {(['perfil', 'seguridad'] as const).map((t) => (
            <TouchableOpacity key={t} onPress={() => setTab(t)}
              style={{ flex: 1, backgroundColor: tab === t ? GREEN : '#f3f4f6', paddingVertical: 10, borderRadius: 12, alignItems: 'center' }}>
              <Text style={{ color: tab === t ? 'white' : '#6b7280', fontWeight: '600', fontSize: 14 }}>
                {t === 'perfil' ? 'Mi perfil' : 'Seguridad'}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        {tab === 'perfil' && (
          <View className="bg-white rounded-2xl border border-gray-100 shadow-sm p-5 space-y-4">
            {[
              { label: 'Nombres', key: 'nombres' },
              { label: 'Apellido paterno', key: 'apellidoPaterno' },
              { label: 'Apellido materno', key: 'apellidoMaterno' },
              { label: 'Teléfono', key: 'telefono', keyboardType: 'phone-pad' },
            ].map(({ label, key, keyboardType }: any) => (
              <View key={key} className="mb-3">
                <Text className="text-sm font-semibold text-gray-700 mb-1.5">{label}</Text>
                {key === 'telefono' ? (
                  <TelefonoInput value={(form as any)[key]} onChange={(v) => setF(key, v)} />
                ) : (
                  <TextInput
                    value={(form as any)[key]}
                    onChangeText={(v) => setF(key, key.startsWith('nombre') || key.startsWith('apellido') ? soloNombre(v) : v)}
                    maxLength={key.startsWith('nombre') || key.startsWith('apellido') ? 65 : 45}
                    keyboardType={keyboardType || 'default'}
                    placeholderTextColor="#9ca3af"
                    className="border border-gray-200 rounded-xl px-4 py-3 text-sm"
                  />
                )}
              </View>
            ))}
            <View className="mb-3">
              <Text className="text-sm font-semibold text-gray-700 mb-1.5">Correo electrónico</Text>
              <TextInput value={form.correo} maxLength={105} onChangeText={(v) => setF('correo', v.replace(/\s/g, '').toLowerCase())}
                keyboardType="email-address" autoCapitalize="none"
                className="border border-gray-200 rounded-xl px-4 py-3 text-sm" />
            </View>
            <TouchableOpacity onPress={handleSavePerfil} disabled={saving}
              style={{ backgroundColor: saving ? '#9ca3af' : GREEN }}
              className="flex-row items-center justify-center gap-2 py-4 rounded-2xl mt-2">
              <Save color="white" size={18} />
              <Text className="text-white font-bold">{saving ? 'Guardando...' : 'Guardar cambios'}</Text>
            </TouchableOpacity>
          </View>
        )}

        {tab === 'seguridad' && (
          <View className="bg-white rounded-2xl border border-gray-100 shadow-sm p-5">
            <View className="flex-row items-center gap-3 mb-5">
              <View className="w-10 h-10 bg-orange-50 rounded-xl items-center justify-center">
                <Lock color="#ea580c" size={20} />
              </View>
              <View>
                <Text className="font-bold text-gray-900">Cambiar contraseña</Text>
                <Text className="text-xs text-gray-400">Mínimo 6 caracteres</Text>
              </View>
            </View>
            {[
              { label: 'Contraseña actual', key: 'contraseniaActual' },
              { label: 'Nueva contraseña', key: 'nuevaContrasenia' },
              { label: 'Confirmar contraseña', key: 'confirmar' },
            ].map(({ label, key }) => (
              <View key={key} className="mb-3">
                <Text className="text-sm font-semibold text-gray-700 mb-1.5">{label}</Text>
                <View className="flex-row items-center border border-gray-200 rounded-xl">
                  <TextInput
                    value={(passForm as any)[key]}
                    onChangeText={(v) => setP(key, v)}
                    secureTextEntry={!mostrarPass}
                    placeholderTextColor="#9ca3af"
                    className="flex-1 px-4 py-3 text-sm"
                  />
                  <TouchableOpacity onPress={() => setMostrarPass(v => !v)} className="px-3">
                    {mostrarPass ? <EyeOff size={18} color="#9ca3af" /> : <Eye size={18} color="#9ca3af" />}
                  </TouchableOpacity>
                </View>
              </View>
            ))}
            <TouchableOpacity onPress={handleSavePassword} disabled={saving}
              style={{ backgroundColor: saving ? '#9ca3af' : GREEN }}
              className="flex-row items-center justify-center gap-2 py-4 rounded-2xl mt-2">
              <Save color="white" size={18} />
              <Text className="text-white font-bold">{saving ? 'Cambiando...' : 'Cambiar contraseña'}</Text>
            </TouchableOpacity>

            {/* Logout */}
            <View className="mt-6 pt-5 border-t border-gray-100">
              <Text className="font-bold text-red-600 mb-3">Cerrar sesión</Text>
              <TouchableOpacity onPress={handleLogout}
                className="flex-row items-center gap-3 py-4 px-5 border border-red-200 rounded-2xl bg-red-50">
                <LogOut color="#dc2626" size={20} />
                <Text className="text-red-600 font-semibold">Cerrar sesión</Text>
              </TouchableOpacity>
              <CuentaLegal />
            </View>
          </View>
        )}

        <View className="h-8" />
      </View>
    </ScrollView>
    </KeyboardSafeView>
    </>
  );
}
