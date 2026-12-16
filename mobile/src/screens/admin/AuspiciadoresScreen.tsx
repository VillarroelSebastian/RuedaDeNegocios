import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Modal, Platform, RefreshControl, ScrollView, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { Handshake, Plus, X } from 'lucide-react-native';
import { useModal } from '../../components/AppModal';
import { validarAuspiciador } from '../../utils/validarAuspiciador';
import { API_URL } from '../../utils/userStore';
import { soloNombre, textoLibre, sinEspacios } from '../../utils/validaciones';
import TelefonoInput from '../../components/TelefonoInput';

const GREEN = '#449D3A';
type Persona = { nombreCompleto: string; cargo: string; correo: string; telefono: string; nombres: string; apellidoPaterno: string; apellidoMaterno: string };
const personaVacia = (): Persona => ({ nombreCompleto: '', cargo: '', correo: '', telefono: '', nombres: '', apellidoPaterno: '', apellidoMaterno: '' });
const formVacio = { nombreEmpresa: '', correoCorporativo: '', descripcion: '', tipoAporte: 'DINERO', montoAporte: '', detalleAporte: '', cantidadIngresos: 1 };

export default function AuspiciadoresScreen() {
  const { show, modal } = useModal();
  const [lista, setLista] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [visible, setVisible] = useState(false);
  const [editId, setEditId] = useState<number | null>(null);
  const [reenviando, setReenviando] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const guardandoRef = useRef(false);
  const [form, setForm] = useState({ ...formVacio });
  const [personas, setPersonas] = useState<Persona[]>([personaVacia()]);

  const cargar = useCallback(async () => {
    try {
      const res = await fetch(`${API_URL}/admin/auspiciadores`);
      const data = await res.json();
      if (!res.ok) throw new Error(data?.message || 'No se pudo cargar');
      setLista(data);
    } catch (e: any) {
      show({ type: 'error', title: 'Sin conexión', message: e.message });
    } finally { setLoading(false); setRefreshing(false); }
  }, []);

  useEffect(() => { cargar(); }, [cargar]);

  const nuevo = () => {
    setEditId(null); setForm({ ...formVacio }); setPersonas([personaVacia()]); setVisible(true);
  };
  const editar = (a: any) => {
    setEditId(a.id);
    setForm({
      nombreEmpresa: a.nombreEmpresa, correoCorporativo: a.correoCorporativo || '', descripcion: a.descripcion || '', tipoAporte: a.tipoAporte,
      montoAporte: a.montoAporte == null ? '' : String(a.montoAporte), detalleAporte: a.detalleAporte || '',
      cantidadIngresos: a.cantidadIngresos,
    });
    setPersonas(a.personas.map((p: any) => {
      const [nombres = '', apellidoPaterno = '', ...resto] = String(p.nombreCompleto || '').trim().split(/\s+/);
      return { nombreCompleto: p.nombreCompleto, cargo: p.cargo || '', correo: p.correo || '', telefono: p.telefono || '', nombres, apellidoPaterno, apellidoMaterno: resto.join(' ') };
    }));
    setVisible(true);
  };
  const cambiarCantidad = (cantidad: number) => {
    const n = Math.max(1, Math.min(50, cantidad));
    setForm((f) => ({ ...f, cantidadIngresos: n }));
    setPersonas((actuales) => {
      const copia = [...actuales];
      while (copia.length < n) copia.push(personaVacia());
      return copia.slice(0, n);
    });
  };
  const setPersona = (i: number, campo: keyof Persona, valor: string) =>
    setPersonas((actuales) => actuales.map((p, j) => j === i ? { ...p, [campo]: valor } : p));

  const guardar = async () => {
    if (guardandoRef.current) return;
    const error = validarAuspiciador(form, personas);
    if (error) return show({ type: 'warning', title: 'Revisa los campos', message: error });
    guardandoRef.current = true;
    setSaving(true);
    try {
      const personasEnvio = personas.map((p) => ({
        nombreCompleto: [p.nombres, p.apellidoPaterno, p.apellidoMaterno].map((s) => s.trim()).filter(Boolean).join(' '),
        cargo: p.cargo.trim(), correo: p.correo.trim(), telefono: p.telefono.trim(),
      }));
      const res = await fetch(editId ? `${API_URL}/admin/auspiciadores/${editId}` : `${API_URL}/admin/auspiciadores`, {
        method: editId ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...form, nombreEmpresa: form.nombreEmpresa.replace(/\s+/g, ' ').trim(), correoCorporativo: form.correoCorporativo.trim().toLowerCase(), montoAporte: form.montoAporte ? Number(form.montoAporte.replace(',', '.')) : null, personas: personasEnvio }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.message || 'No se pudo guardar');
      setVisible(false); await cargar();
      const pendientes = [...(data.correosFallidos ?? []), ...(data.accesoPlataforma?.creado === false && data.accesoPlataforma?.motivo ? [data.accesoPlataforma.motivo] : [])];
      if (pendientes.length) {
        show({ type: 'warning', title: 'Registrado con envíos pendientes', message: pendientes.join(' · ') });
        return;
      }
      show({ type: 'success', title: editId ? 'Auspiciador actualizado' : 'Auspiciador registrado', message: editId ? 'Los cambios fueron guardados.' : 'El servidor de correo acepto las credenciales. Revisa tambien Spam o Correo no deseado.' });
    } catch (e: any) { show({ type: 'error', title: 'No se pudo guardar', message: e.message }); }
    finally { setSaving(false); guardandoRef.current = false; }
  };

  const reenviar = (a: any) => show({
    type: 'confirm', title: 'Reenviar credenciales',
    message: 'Se reenviaran los QR y una nueva contrasena al responsable. Si el envio del acceso falla, conservara su contrasena anterior.',
    confirmText: 'Reenviar', onConfirm: async () => {
      if (reenviando !== null) return;
      setReenviando(a.id);
      try {
        const res = await fetch(`${API_URL}/admin/auspiciadores/${a.id}/reenviar-credenciales`, { method: 'POST' });
        const data = await res.json();
        if (!res.ok) throw new Error(data.message || 'No se pudo reenviar.');
        const pendientes = [...(data.correosFallidos || []), ...(data.accesoPlataforma?.motivo ? [data.accesoPlataforma.motivo] : [])];
        show({ type: data.ok ? 'success' : 'warning', title: data.ok ? 'Correos enviados' : 'Envios pendientes', message: data.ok ? 'El servidor de correo acepto los QR y el acceso. Revisa tambien Spam o Correo no deseado.' : pendientes.join(' ? ') });
      } catch (e: any) { show({ type: 'error', title: 'No se pudo reenviar', message: e.message }); }
      finally { setReenviando(null); }
    },
  });

  const eliminar = (a: any) => show({
    type: 'confirm', title: 'Eliminar auspiciador',
    message: `¿Eliminar a “${a.nombreEmpresa}”? Sus credenciales dejarán de ser válidas.`,
    confirmText: 'Eliminar', cancelText: 'Cancelar', onConfirm: async () => {
      try {
        const res = await fetch(`${API_URL}/admin/auspiciadores/${a.id}`, { method: 'DELETE' });
        const data = await res.json(); if (!res.ok) throw new Error(data?.message || 'No se pudo eliminar');
        await cargar(); show({ type: 'success', title: 'Auspiciador eliminado', message: 'La eliminación lógica fue aplicada.' });
      } catch (e: any) { show({ type: 'error', title: 'No se pudo eliminar', message: e.message }); }
    },
  });

  return <>
    {!visible && modal}
    <View className="flex-1 bg-[#F9FAFB]">
      <View className="bg-white px-4 py-4 border-b border-gray-100 flex-row justify-between items-center">
        <View><Text className="text-lg font-extrabold text-gray-900">Auspiciadores</Text><Text className="text-xs text-gray-500">Acceso y credenciales del evento</Text></View>
        <TouchableOpacity onPress={nuevo} style={{ backgroundColor: GREEN }} className="flex-row items-center gap-1 px-4 py-2.5 rounded-xl"><Plus color="white" size={16}/><Text className="text-white font-bold">Nuevo</Text></TouchableOpacity>
      </View>
      {loading ? <View className="flex-1 items-center justify-center"><ActivityIndicator color={GREEN} size="large"/></View> :
        <ScrollView keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); cargar(); }} tintColor={GREEN}/>}>
          {lista.length === 0 ? <View className="items-center py-20"><Handshake color="#9ca3af" size={36}/><Text className="text-gray-400 mt-3">No hay auspiciadores registrados</Text></View> : lista.map((a) =>
            <View key={a.id} className="m-4 mb-0 bg-white border border-gray-100 rounded-2xl p-4">
              <Text className="font-extrabold text-gray-900">{a.nombreEmpresa}</Text>
              <Text className="text-xs text-gray-500 mt-1">{a.tipoAporte} · {a.cantidadIngresos} credencial(es)</Text>
              <Text className="text-sm text-gray-600 mt-2" numberOfLines={2}>{a.descripcion}</Text>
              <TouchableOpacity onPress={() => reenviar(a)} disabled={reenviando !== null} className="bg-blue-50 py-2.5 rounded-xl items-center mt-3"><Text className="text-blue-700 font-bold">{reenviando === a.id ? 'Enviando...' : 'Reenviar credenciales'}</Text></TouchableOpacity>
              <View className="flex-row gap-2 mt-4"><TouchableOpacity onPress={() => editar(a)} className="flex-1 bg-green-50 py-2.5 rounded-xl items-center"><Text style={{ color: GREEN }} className="font-bold">Editar</Text></TouchableOpacity><TouchableOpacity onPress={() => eliminar(a)} className="flex-1 bg-red-50 py-2.5 rounded-xl items-center"><Text className="text-red-600 font-bold">Eliminar</Text></TouchableOpacity></View>
            </View>)}<View className="h-8"/>
        </ScrollView>}
    </View>
    <Modal visible={visible} transparent animationType="fade" onRequestClose={() => { if (!saving) setVisible(false); }}><KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={{ flex: 1 }}><View style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.4)", justifyContent: "center", alignItems: "center", padding: 16 }}><View style={{ width: "100%", maxWidth: 640, maxHeight: "90%", backgroundColor: "white", borderRadius: 20, padding: 16 }}>
      <View className="flex-row justify-between items-center mb-4"><Text className="text-lg font-extrabold">{editId ? 'Editar' : 'Nuevo'} auspiciador</Text><TouchableOpacity disabled={saving} onPress={() => setVisible(false)}><X color="#6b7280" size={22}/></TouchableOpacity></View>
      <ScrollView keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
        <View className="mb-3"><Text className="text-xs font-bold text-gray-700 mb-1">Empresa * <Text className="font-normal text-gray-400">({form.nombreEmpresa.length}/55)</Text></Text><TextInput maxLength={55} value={form.nombreEmpresa} onChangeText={(v) => setForm((f) => ({ ...f, nombreEmpresa: textoLibre(v) }))} className="border border-gray-200 rounded-xl px-3 py-2.5"/></View>
        <View className="mb-3"><Text className="text-xs font-bold text-gray-700 mb-1">Correo corporativo *</Text><TextInput maxLength={105} value={form.correoCorporativo} onChangeText={(v) => setForm((f) => ({ ...f, correoCorporativo: sinEspacios(v).toLowerCase() }))} placeholder="contacto@empresa.com" keyboardType="email-address" autoCapitalize="none" className="border border-gray-200 rounded-xl px-3 py-2.5"/><Text className="text-[11px] text-gray-400 mt-1">Debe ser distinto del correo de cada persona.</Text></View>
        <View className="mb-3"><Text className="text-xs font-bold text-gray-700 mb-1">Descripción * <Text className="font-normal text-gray-400">({form.descripcion.length}/1000)</Text></Text><TextInput maxLength={1000} value={form.descripcion} onChangeText={(v) => setForm((f) => ({ ...f, descripcion: v }))} multiline className="border border-gray-200 rounded-xl px-3 py-2.5"/></View>
        <Text className="text-xs font-bold text-gray-700 mb-2">Tipo de aporte *</Text><View className="flex-row gap-2 mb-3">{['DINERO','INSUMOS','AMBOS'].map((tipo) => <TouchableOpacity key={tipo} onPress={() => setForm((f) => ({ ...f, tipoAporte: tipo }))} style={{ backgroundColor: form.tipoAporte === tipo ? GREEN : '#f3f4f6' }} className="flex-1 py-2.5 rounded-xl items-center"><Text style={{ color: form.tipoAporte === tipo ? 'white' : '#6b7280', fontSize: 11, fontWeight: '700' }}>{tipo}</Text></TouchableOpacity>)}</View>
        {form.tipoAporte !== 'INSUMOS' && <View className="mb-3"><Text className="text-xs font-bold mb-1">Monto (Bs.) *</Text><TextInput maxLength={11} value={form.montoAporte} onChangeText={(v) => setForm((f) => ({ ...f, montoAporte: v.replace(/[^\d.,]/g, '') }))} keyboardType="decimal-pad" className="border border-gray-200 rounded-xl px-3 py-2.5"/></View>}
        {form.tipoAporte !== 'DINERO' && <View className="mb-3"><Text className="text-xs font-bold mb-1">Detalle de insumos *</Text><TextInput maxLength={505} value={form.detalleAporte} onChangeText={(v) => setForm((f) => ({ ...f, detalleAporte: v }))} className="border border-gray-200 rounded-xl px-3 py-2.5"/></View>}
        <View className="flex-row items-center justify-between my-3"><Text className="text-xs font-bold">Cantidad de credenciales *</Text><View className="flex-row items-center gap-4"><TouchableOpacity onPress={() => cambiarCantidad(form.cantidadIngresos - 1)}><Text className="text-2xl">−</Text></TouchableOpacity><Text className="text-lg font-extrabold">{form.cantidadIngresos}</Text><TouchableOpacity onPress={() => cambiarCantidad(form.cantidadIngresos + 1)}><Text className="text-2xl">+</Text></TouchableOpacity></View></View>
        {personas.map((p,i) => <View key={i} className="bg-gray-50 rounded-xl p-3 mb-2">
          <Text className="font-bold text-xs mb-2">Persona {i+1}</Text>
          <TextInput maxLength={65} value={p.nombres} onChangeText={(v) => setPersona(i,'nombres',soloNombre(v))} placeholder="Nombres *" className="bg-white border border-gray-200 rounded-lg px-3 py-2 mb-2"/>
          <TextInput maxLength={65} value={p.apellidoPaterno} onChangeText={(v) => setPersona(i,'apellidoPaterno',soloNombre(v))} placeholder="Apellido paterno *" className="bg-white border border-gray-200 rounded-lg px-3 py-2 mb-2"/>
          <TextInput maxLength={65} value={p.apellidoMaterno} onChangeText={(v) => setPersona(i,'apellidoMaterno',soloNombre(v))} placeholder="Apellido materno" className="bg-white border border-gray-200 rounded-lg px-3 py-2 mb-2"/>
          <TextInput maxLength={105} value={p.cargo} onChangeText={(v) => setPersona(i,'cargo',textoLibre(v))} placeholder="Cargo *" className="bg-white border border-gray-200 rounded-lg px-3 py-2 mb-2"/>
          <TextInput maxLength={105} value={p.correo} onChangeText={(v) => setPersona(i,'correo',sinEspacios(v).toLowerCase())} placeholder="Correo para enviar credencial *" keyboardType="email-address" autoCapitalize="none" className="bg-white border border-gray-200 rounded-lg px-3 py-2 mb-2"/>
          <TelefonoInput value={p.telefono} onChange={(v) => setPersona(i,'telefono',v)} />
        </View>)}
      </ScrollView>
      <TouchableOpacity onPress={guardar} disabled={saving} style={{ backgroundColor: GREEN, opacity: saving ? .6 : 1 }} className="py-3.5 rounded-2xl items-center mt-4"><Text className="text-white font-extrabold">{saving ? 'Guardando…' : 'Guardar'}</Text></TouchableOpacity>
    </View>{modal}</View></KeyboardAvoidingView></Modal>
  </>;
}
