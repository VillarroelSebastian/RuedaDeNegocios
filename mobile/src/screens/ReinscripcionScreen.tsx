// "¿Ya fuiste parte de una edición anterior?" — equivalente móvil de
// web/src/app/reinscripcion. El sistema busca el correo en ediciones
// anteriores, lo verifica con un código y la persona solo elige un paquete de
// esta edición, confirma quién asiste y paga, sin reescribir su empresa.
import React, { useEffect, useRef, useState } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, ScrollView, KeyboardAvoidingView, Platform,
  ActivityIndicator, Image, Modal as RNModal,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import * as DocumentPicker from 'expo-document-picker';
import { ChevronLeft, CheckCircle2, Building2, Crown, Plus, Trash2, FileText, Upload, RefreshCw } from 'lucide-react-native';
import { API_URL } from '../utils/userStore';
import { useModal } from '../components/AppModal';
import TelefonoInput from '../components/TelefonoInput';
import AvisoInscripcionCerrada, { estadoInscripcion } from '../components/AvisoInscripcionCerrada';
import { correoValido, validarNombrePersona, sinEspacios, soloNombre, textoLibre, REGEX_TEXTO_LIBRE, validarCargo } from '../utils/validaciones';
import { validarTelefonoCompleto } from '../utils/telefono';

const GREEN = '#449D3A';
type Paso = 'correo' | 'codigo' | 'paquete' | 'personas' | 'pago' | 'listo';
type Persona = {
  clave: string; incluir: boolean; nueva: boolean; esResponsable: boolean;
  nombres: string; apellidoPaterno: string; apellidoMaterno: string; cargo: string; correo: string; telefono: string;
};
const PASOS: { id: Paso; label: string }[] = [
  { id: 'correo', label: 'Correo' }, { id: 'codigo', label: 'Código' }, { id: 'paquete', label: 'Paquete' },
  { id: 'personas', label: 'Personas' }, { id: 'pago', label: 'Pago' },
];
const personaVacia = (): Persona => ({
  clave: Math.random().toString(36).slice(2), incluir: true, nueva: true, esResponsable: false,
  nombres: '', apellidoPaterno: '', apellidoMaterno: '', cargo: '', correo: '', telefono: '',
});
const inputStyle = { borderWidth: 1, borderColor: '#e5e7eb', backgroundColor: '#fff', borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, fontSize: 14, color: '#111827' } as const;

export default function ReinscripcionScreen({ navigation }: any) {
  const { show, modal } = useModal();
  const aviso = (type: 'error' | 'warning', title: string, message: string) => show({ type, title, message });
  const [evento, setEvento] = useState<any>(null);
  const [cargando, setCargando] = useState(true);
  const [paso, setPaso] = useState<Paso>('correo');
  const [cambiandoEncargado, setCambiandoEncargado] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const ocupadoRef = useRef(false);
  const [correo, setCorreo] = useState('');
  const [codigo, setCodigo] = useState('');
  const [espera, setEspera] = useState(0);
  const [datos, setDatos] = useState<any>(null);
  const [paquetes, setPaquetes] = useState<any[]>([]);
  const [paqueteId, setPaqueteId] = useState<number | null>(null);
  const [personas, setPersonas] = useState<Persona[]>([]);
  const [profesion, setProfesion] = useState('');
  const [institucion, setInstitucion] = useState('');
  const [urlComprobante, setUrlComprobante] = useState('');
  const [subiendo, setSubiendo] = useState(false);
  const [verQR, setVerQR] = useState<string | null>(null);

  useEffect(() => {
    fetch(`${API_URL}/public/evento`).then((r) => (r.ok ? r.json() : null)).catch(() => null)
      .then((ev) => { if (ev?.id) setEvento(ev); }).finally(() => setCargando(false));
  }, []);
  useEffect(() => {
    if (espera <= 0) return;
    const t = setTimeout(() => setEspera((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [espera]);

  const paquete = paquetes.find((p) => p.id === paqueteId) ?? null;
  const cupos = Number(paquete?.credencialesIncluidas ?? 1);
  const esForo = datos?.tipo === 'FORO';
  const incluidas = personas.filter((p) => p.incluir);

  const llamar = async (fn: () => Promise<void>) => {
    if (ocupadoRef.current) return;
    ocupadoRef.current = true; setOcupado(true);
    try { await fn(); }
    catch (e: any) { aviso('error', 'No se pudo continuar', e?.message || 'Ocurrió un error. Intenta de nuevo.'); }
    finally { ocupadoRef.current = false; setOcupado(false); }
  };
  const post = async (ruta: string, body: any) => {
    const res = await fetch(`${API_URL}${ruta}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new Error(Array.isArray(data?.message) ? data.message.join('\n') : data?.message || 'Ocurrió un error.');
    return data;
  };

  const pedirCodigo = () => {
    if (!correoValido(correo)) return aviso('warning', 'Correo no válido', 'Escribe el correo corporativo de la empresa.');
    llamar(async () => {
      await post('/public/reinscripcion/codigo', { correo });
      setCodigo(''); setEspera(60); setPaso('codigo');
    });
  };
  const verificar = () => {
    if (!/^\d{6}$/.test(codigo)) return aviso('warning', 'Código incompleto', 'El código tiene 6 números. Revisa tu correo (también spam).');
    llamar(async () => {
      const d = await post('/public/reinscripcion/verificar', { correo, codigo });
      const lista = await fetch(`${API_URL}/public/paquetes?tipo=${d.tipo}`).then((r) => (r.ok ? r.json() : [])).catch(() => []);
      setDatos(d);
      setPaquetes(Array.isArray(lista) ? lista : []);
      setPaqueteId(Array.isArray(lista) && lista.length ? lista[0].id : null);
      const previas: Persona[] = (d.participantes ?? []).map((p: any) => ({ ...p, apellidoMaterno: p.apellidoMaterno || '', clave: Math.random().toString(36).slice(2), incluir: true, nueva: false }));
      setPersonas(previas.length ? previas : [{ ...personaVacia(), esResponsable: true }]);
      if (d.tipo === 'FORO') { setProfesion(previas[0]?.cargo ?? ''); setInstitucion(d.empresa?.nombre ?? ''); }
      setPaso('paquete');
    });
  };
  const confirmarPaquete = () => {
    if (!paquete) return aviso('warning', 'Elige un paquete', 'Selecciona el paquete de esta edición.');
    if (!esForo) {
      setPersonas((prev) => {
        let usados = 0;
        const ordenadas = [...prev].sort((a, b) => Number(b.esResponsable) - Number(a.esResponsable));
        const quedan = new Set(ordenadas.filter((p) => p.incluir && usados++ < cupos).map((p) => p.clave));
        return prev.map((p) => ({ ...p, incluir: quedan.has(p.clave) }));
      });
    }
    setPaso('personas');
  };
  const actualizar = (clave: string, c: Partial<Persona>) => setPersonas((prev) => prev.map((p) => (p.clave === clave ? { ...p, ...c } : p)));
  const marcarEncargado = (clave: string) => setPersonas((prev) => prev.map((p) => ({ ...p, esResponsable: p.clave === clave, incluir: p.clave === clave ? true : p.incluir })));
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
    if (!p.incluir && incluidas.length >= cupos) return aviso('warning', 'Sin cupos libres', `Tu paquete incluye ${cupos} credencial(es). Quita a alguien o elige un paquete mayor.`);
    if (p.incluir && p.esResponsable) return aviso('warning', 'Es el encargado', 'El encargado siempre asiste. Si esta vez será otra persona, usa "Cambiar encargado".');
    actualizar(p.clave, { incluir: !p.incluir });
  };
  const agregarPersona = () => {
    if (incluidas.length >= cupos) return aviso('warning', 'Sin cupos libres', `Tu paquete incluye ${cupos} credencial(es).`);
    setPersonas((prev) => [...prev, personaVacia()]);
  };

  const validarPersonas = (): string | null => {
    if (esForo) {
      const p = personas[0];
      return validarNombrePersona(p.nombres, 'Tus nombres')
        || validarNombrePersona(p.apellidoPaterno, 'Tu apellido paterno')
        || (p.apellidoMaterno.trim() ? validarNombrePersona(p.apellidoMaterno, 'Tu apellido materno') : null)
        || validarTelefonoCompleto(p.telefono, 'Tu teléfono')
        || validarCargo(profesion, 'La profesión u ocupación', false)
        || validarCargo(institucion, 'La institución u organización', true, 55);
    }
    if (!incluidas.length) return 'Selecciona al menos al encargado de la empresa.';
    if (incluidas.length > cupos) return `Tu paquete incluye ${cupos} credencial(es) y seleccionaste ${incluidas.length}.`;
    if (incluidas.filter((p) => p.esResponsable).length !== 1) return 'Marca a una de las personas seleccionadas como encargada.';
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
    if (err) return aviso('warning', 'Revisa los datos', err);
    setPaso('pago');
  };

  const subirComprobante = async () => {
    const r = await DocumentPicker.getDocumentAsync({ type: ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'], copyToCacheDirectory: true, multiple: false });
    if (r.canceled || !r.assets?.length) return;
    const a = r.assets[0];
    if (a.size && a.size > 10 * 1024 * 1024) return aviso('warning', 'Archivo muy grande', 'El archivo no debe superar los 10 MB.');
    setSubiendo(true);
    try {
      const fd = new FormData();
      fd.append('file', { uri: a.uri, type: a.mimeType ?? 'application/octet-stream', name: a.name ?? 'comprobante' } as any);
      const res = await fetch(`${API_URL}/public/imagenes/upload`, { method: 'POST', body: fd });
      const data = await res.json();
      if (!res.ok || !data.url) throw new Error(data?.message ?? 'No se pudo subir.');
      setUrlComprobante(data.url);
    } catch (e: any) {
      aviso('error', 'Error al subir', e?.message ?? 'No se pudo subir el comprobante.');
    } finally { setSubiendo(false); }
  };

  const enviar = () => {
    if (!urlComprobante) return aviso('warning', 'Falta el comprobante', 'Sube el comprobante de pago del paquete.');
    if (!datos || !paquete) return;
    llamar(async () => {
      if (esForo) {
        const p = personas[0];
        await post('/public/registro-foro', {
          nombres: p.nombres.trim(), apellidoPaterno: `${p.apellidoPaterno} ${p.apellidoMaterno}`.replace(/\s+/g, ' ').trim(),
          correo, telefono: p.telefono.trim(), profesion: profesion.trim(), institucion: institucion.trim(),
          paquete_id: paquete.id, comprobante: { urlComprobante },
        });
      } else {
        await post('/public/reinscripcion', {
          token: datos.token, paquete_id: paquete.id, comprobante: { urlComprobante },
          participantes: incluidas.map((p) => ({
            nombres: p.nombres.trim(), apellidoPaterno: p.apellidoPaterno.trim(), apellidoMaterno: p.apellidoMaterno.trim(),
            cargo: p.cargo.trim(), correo: p.correo.trim().toLowerCase(), telefono: p.telefono.trim(), esResponsable: p.esResponsable,
          })),
        });
      }
      setPaso('listo');
    });
  };

  if (cargando) return <SafeAreaView style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}><ActivityIndicator size="large" color={GREEN} /></SafeAreaView>;
  if (!evento) return <SafeAreaView style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 }}><Text style={{ color: '#6b7280' }}>No hay un evento activo en este momento.</Text></SafeAreaView>;
  if (!estadoInscripcion(evento).abierta) return <AvisoInscripcionCerrada evento={evento} onVolver={() => navigation.goBack()} />;

  const indice = PASOS.findIndex((p) => p.id === paso);
  const Boton = ({ texto, onPress, secundario, deshabilitado }: { texto: string; onPress: () => void; secundario?: boolean; deshabilitado?: boolean }) => (
    <TouchableOpacity onPress={onPress} disabled={deshabilitado} activeOpacity={0.85}
      style={{ flex: secundario ? 1 : 2, borderRadius: 12, paddingVertical: 14, alignItems: 'center', backgroundColor: secundario ? '#fff' : GREEN, borderWidth: secundario ? 1 : 0, borderColor: '#e5e7eb', opacity: deshabilitado ? 0.6 : 1 }}>
      <Text style={{ color: secundario ? '#4b5563' : '#fff', fontWeight: '700' }}>{texto}</Text>
    </TouchableOpacity>
  );
  const Etiqueta = ({ t }: { t: string }) => <Text style={{ fontSize: 12, fontWeight: '600', color: '#4b5563', marginBottom: 4, marginTop: 10 }}>{t}</Text>;
  // Se invoca como función (no como <Componente/>): definida dentro del render,
  // como componente se re-montaría en cada tecla y cerraría el teclado.
  const renderCampos = (p: Persona, correoFijo?: string, sinCargo?: boolean) => (
    <View>
      <Etiqueta t="Nombres *" />
      <TextInput value={p.nombres} onChangeText={(t) => actualizar(p.clave, { nombres: soloNombre(t) })} maxLength={105} style={inputStyle} />
      <Etiqueta t="Apellido paterno *" />
      <TextInput value={p.apellidoPaterno} onChangeText={(t) => actualizar(p.clave, { apellidoPaterno: soloNombre(t) })} maxLength={65} style={inputStyle} />
      <Etiqueta t="Apellido materno" />
      <TextInput value={p.apellidoMaterno} onChangeText={(t) => actualizar(p.clave, { apellidoMaterno: soloNombre(t) })} maxLength={65} style={inputStyle} />
      {!sinCargo && (<>
        <Etiqueta t="Cargo *" />
        <TextInput value={p.cargo} onChangeText={(t) => actualizar(p.clave, { cargo: textoLibre(t) })} maxLength={55} style={inputStyle} />
      </>)}
      <Etiqueta t="Correo *" />
      <TextInput value={correoFijo ?? p.correo} editable={!correoFijo && p.nueva} autoCapitalize="none" keyboardType="email-address" maxLength={105}
        onChangeText={(t) => actualizar(p.clave, { correo: sinEspacios(t).toLowerCase() })}
        style={[inputStyle, (correoFijo || !p.nueva) ? { backgroundColor: '#f3f4f6', color: '#6b7280' } : null]} />
      <Etiqueta t="Teléfono *" />
      <TelefonoInput value={p.telefono} onChange={(v) => actualizar(p.clave, { telefono: v })} />
    </View>
  );

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: '#f9fafb' }}>
      <StatusBar style="dark" />
      {modal}
      <RNModal visible={!!verQR} transparent animationType="fade" onRequestClose={() => setVerQR(null)}>
        <TouchableOpacity activeOpacity={1} onPress={() => setVerQR(null)} style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.9)', justifyContent: 'center', padding: 16 }}>
          {verQR && <Image source={{ uri: verQR }} style={{ width: '100%', height: '80%' }} resizeMode="contain" />}
        </TouchableOpacity>
      </RNModal>
      <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 10, backgroundColor: '#fff', borderBottomWidth: 1, borderBottomColor: '#f3f4f6' }}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={{ padding: 6 }}><ChevronLeft size={24} color="#374151" /></TouchableOpacity>
        <Text style={{ fontSize: 16, fontWeight: '800', color: '#111827', marginLeft: 4 }}>Edición anterior</Text>
      </View>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 40 }} keyboardShouldPersistTaps="handled">
          {paso !== 'listo' && (<>
            <Text style={{ fontSize: 20, fontWeight: '800', color: '#111827' }}>¿Ya fuiste parte de una edición anterior?</Text>
            <Text style={{ fontSize: 13, color: '#6b7280', marginTop: 4, marginBottom: 16 }}>Inscríbete en {evento.nombre} sin volver a llenar los datos de tu empresa.</Text>
            <View style={{ flexDirection: 'row', gap: 6, marginBottom: 20 }}>
              {PASOS.map((p, i) => (
                <View key={p.id} style={{ flex: 1 }}>
                  <View style={{ height: 4, borderRadius: 2, backgroundColor: i <= indice ? GREEN : '#e5e7eb' }} />
                  <Text style={{ fontSize: 10, marginTop: 4, textAlign: 'center', color: i === indice ? GREEN : '#9ca3af', fontWeight: i === indice ? '700' : '500' }}>{p.label}</Text>
                </View>
              ))}
            </View>
          </>)}

          {datos && paso !== 'listo' && (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: '#fff', borderWidth: 1, borderColor: '#bbf7d0', borderRadius: 16, padding: 12, marginBottom: 16 }}>
              {datos.empresa?.urlFotoPerfil && !esForo
                ? <Image source={{ uri: datos.empresa.urlFotoPerfil }} style={{ width: 48, height: 48, borderRadius: 10 }} resizeMode="contain" />
                : <View style={{ width: 48, height: 48, borderRadius: 10, backgroundColor: '#f0fdf4', alignItems: 'center', justifyContent: 'center' }}><Building2 size={22} color={GREEN} /></View>}
              <View style={{ flex: 1 }}>
                <Text style={{ fontWeight: '800', color: '#111827' }} numberOfLines={1}>{esForo ? `${personas[0]?.nombres ?? ''} ${personas[0]?.apellidoPaterno ?? ''}`.trim() : datos.empresa?.nombre}</Text>
                <Text style={{ fontSize: 12, color: '#6b7280' }} numberOfLines={1}>{esForo ? 'Foro · Personal' : [datos.empresa?.rubro, datos.empresa?.ciudad].filter(Boolean).join(' · ')}</Text>
                <Text style={{ fontSize: 11, color: '#2f7a27', fontWeight: '600' }} numberOfLines={1}>Participó en {datos.edicionAnterior?.nombre}</Text>
              </View>
            </View>
          )}

          {paso === 'correo' && (<View>
            <Etiqueta t="Correo corporativo de la empresa *" />
            <TextInput value={correo} onChangeText={(t) => setCorreo(sinEspacios(t).toLowerCase())} autoCapitalize="none" keyboardType="email-address" maxLength={105} style={inputStyle} placeholder="contacto@empresa.com" />
            <Text style={{ fontSize: 12, color: '#9ca3af', marginTop: 6 }}>Usa el correo corporativo con el que la empresa se registró antes: ahí llegarán el código y todos los avisos. Si participaste en el Foro, usa tu correo de inscripción.</Text>
            <View style={{ flexDirection: 'row', marginTop: 20 }}><Boton texto={ocupado ? 'Buscando...' : 'Buscar mi participación'} onPress={pedirCodigo} deshabilitado={ocupado} /></View>
            <TouchableOpacity onPress={() => navigation.replace('Registro')} style={{ marginTop: 16, alignSelf: 'center' }}>
              <Text style={{ color: GREEN, fontWeight: '600', fontSize: 13 }}>¿Es tu primera vez? Regístrate al evento</Text>
            </TouchableOpacity>
          </View>)}

          {paso === 'codigo' && (<View>
            <Text style={{ fontSize: 13, color: '#4b5563' }}>Enviamos un código de 6 números a <Text style={{ fontWeight: '700' }}>{correo}</Text>. Vence en 10 minutos.</Text>
            <TextInput value={codigo} onChangeText={(t) => setCodigo(t.replace(/\D/g, '').slice(0, 6))} keyboardType="number-pad" textContentType="oneTimeCode" maxLength={6}
              style={[inputStyle, { marginTop: 14, textAlign: 'center', fontSize: 26, letterSpacing: 10, fontWeight: '700' }]} placeholder="••••••" />
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 10 }}>
              <TouchableOpacity onPress={() => setPaso('correo')}><Text style={{ color: '#6b7280', fontSize: 13 }}>Cambiar correo</Text></TouchableOpacity>
              <TouchableOpacity onPress={pedirCodigo} disabled={espera > 0 || ocupado} style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                <RefreshCw size={13} color={espera > 0 ? '#9ca3af' : GREEN} />
                <Text style={{ color: espera > 0 ? '#9ca3af' : GREEN, fontWeight: '600', fontSize: 13 }}>{espera > 0 ? `Reenviar en ${espera}s` : 'Reenviar código'}</Text>
              </TouchableOpacity>
            </View>
            <View style={{ flexDirection: 'row', marginTop: 20 }}><Boton texto={ocupado ? 'Verificando...' : 'Verificar código'} onPress={verificar} deshabilitado={ocupado} /></View>
          </View>)}

          {paso === 'paquete' && (<View>
            <Text style={{ fontSize: 16, fontWeight: '800', color: '#111827', marginBottom: 10 }}>Elige tu paquete para esta edición</Text>
            {paquetes.length === 0 && <Text style={{ color: '#92400e', backgroundColor: '#fffbeb', borderRadius: 12, padding: 12 }}>Esta edición todavía no tiene paquetes disponibles.</Text>}
            {paquetes.map((p) => {
              const activo = p.id === paqueteId;
              const beneficios = String(p.contenido ?? '').split('\n').filter(Boolean).slice(0, 5);
              return (
                <TouchableOpacity key={p.id} onPress={() => setPaqueteId(p.id)} activeOpacity={0.85}
                  style={{ backgroundColor: '#fff', borderWidth: 2, borderColor: activo ? GREEN : '#f3f4f6', borderRadius: 16, padding: 14, marginBottom: 10 }}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                    <Text style={{ fontWeight: '800', color: '#111827', flex: 1 }}>{p.nombre}</Text>
                    <Text style={{ fontWeight: '800', color: '#2f7a27' }}>Bs. {Number(p.costo).toLocaleString('es-BO')}</Text>
                  </View>
                  <Text style={{ fontSize: 12, color: '#6b7280', marginTop: 2 }}>{p.credencialesIncluidas} credencial(es) · {String(p.tipoParticipacion ?? 'PRESENCIAL').toLowerCase()}</Text>
                  {beneficios.map((b, i) => <Text key={i} style={{ fontSize: 12, color: '#4b5563', marginTop: 3 }}>✓ {b}</Text>)}
                </TouchableOpacity>
              );
            })}
            <View style={{ flexDirection: 'row', gap: 10, marginTop: 14 }}>
              <Boton texto="Atrás" secundario onPress={() => setPaso('codigo')} />
              <Boton texto="Continuar" onPress={confirmarPaquete} deshabilitado={!paquete} />
            </View>
          </View>)}

          {paso === 'personas' && (<View>
            {esForo ? (
              <View style={{ backgroundColor: '#fff', borderRadius: 16, padding: 14, borderWidth: 1, borderColor: '#f3f4f6' }}>
                <Text style={{ fontSize: 16, fontWeight: '800', color: '#111827' }}>Confirma tus datos</Text>
                {personas[0] && renderCampos(personas[0], correo, true)}
                <Etiqueta t="Profesión / ocupación" />
                <TextInput value={profesion} onChangeText={(t) => setProfesion(textoLibre(t))} maxLength={55} style={inputStyle} />
                <Etiqueta t="Institución *" />
                <TextInput value={institucion} onChangeText={(t) => setInstitucion(textoLibre(t))} maxLength={55} style={inputStyle} />
              </View>
            ) : (<>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                <Text style={{ fontSize: 16, fontWeight: '800', color: '#111827', flex: 1 }}>¿Quiénes asistirán?</Text>
                <Text style={{ fontSize: 12, fontWeight: '700', color: incluidas.length > cupos ? '#b91c1c' : '#2f7a27', backgroundColor: incluidas.length > cupos ? '#fee2e2' : '#dcfce7', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 }}>{incluidas.length} de {cupos}</Text>
              </View>
              <Text style={{ fontSize: 12, color: '#6b7280', marginBottom: 12 }}>Marca a quienes vuelven, corrige sus datos o registra a alguien nuevo.</Text>
              {[...personas].sort((a, b) => Number(b.esResponsable) - Number(a.esResponsable)).map((p) => (
                <View key={p.clave} style={{ backgroundColor: '#fff', borderRadius: 16, padding: 14, marginBottom: 10, borderWidth: 1, borderColor: p.incluir ? '#bbf7d0' : '#f3f4f6', opacity: p.incluir ? 1 : 0.7 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <TouchableOpacity onPress={() => alternarIncluir(p)} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
                      <View style={{ width: 22, height: 22, borderRadius: 6, borderWidth: 2, borderColor: GREEN, backgroundColor: p.incluir ? GREEN : '#fff', alignItems: 'center', justifyContent: 'center' }}>
                        {p.incluir && <Text style={{ color: '#fff', fontWeight: '800', fontSize: 13 }}>✓</Text>}
                      </View>
                      <Text style={{ fontWeight: '700', color: '#1f2937', flex: 1 }} numberOfLines={1}>{p.nueva ? 'Persona nueva' : `${p.nombres} ${p.apellidoPaterno}`.trim() || 'Participante'}</Text>
                    </TouchableOpacity>
                    <TouchableOpacity onPress={() => marcarEncargado(p.clave)} style={{ flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: p.esResponsable ? '#fef3c7' : '#f3f4f6', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 }}>
                      <Crown size={13} color={p.esResponsable ? '#92400e' : '#6b7280'} />
                      <Text style={{ fontSize: 11, fontWeight: '700', color: p.esResponsable ? '#92400e' : '#6b7280' }}>{p.esResponsable ? 'Encargado' : 'Hacer encargado'}</Text>
                    </TouchableOpacity>
                    {p.nueva && !p.esResponsable && <TouchableOpacity onPress={() => setPersonas((prev) => prev.filter((x) => x.clave !== p.clave))} hitSlop={8}><Trash2 size={16} color="#dc2626" /></TouchableOpacity>}
                  </View>
                  {p.esResponsable && (
                    <TouchableOpacity onPress={() => setCambiandoEncargado((v) => !v)} style={{ alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 8, borderWidth: 1, borderColor: '#fcd34d', paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999 }}>
                      <RefreshCw size={13} color="#92400e" /><Text style={{ fontSize: 11, fontWeight: '700', color: '#92400e' }}>Cambiar encargado</Text>
                    </TouchableOpacity>
                  )}
                  {p.esResponsable && cambiandoEncargado && (
                    <View style={{ marginTop: 8, backgroundColor: '#fffbeb', borderWidth: 1, borderColor: '#fde68a', borderRadius: 12, padding: 10, gap: 6 }}>
                      <Text style={{ fontSize: 12, fontWeight: '600', color: '#78350f' }}>¿Quién será el encargado esta vez?{!p.nueva && `${p.nombres} ${p.apellidoPaterno}`.trim() ? ` ${p.nombres} ${p.apellidoPaterno} dejará de estar en la lista y su correo no se usará.` : ''}</Text>
                      {personas.filter((x) => !x.esResponsable && !x.nueva).map((x) => (
                        <TouchableOpacity key={x.clave} onPress={() => cambiarEncargado(x.clave)} style={{ backgroundColor: '#fff', borderWidth: 1, borderColor: '#fcd34d', borderRadius: 10, paddingVertical: 8, paddingHorizontal: 10 }}>
                          <Text style={{ fontSize: 12, fontWeight: '700', color: '#1f2937' }}>{`${x.nombres} ${x.apellidoPaterno}`.trim() || 'Participante'}</Text>
                        </TouchableOpacity>
                      ))}
                      <TouchableOpacity onPress={() => cambiarEncargado(null)} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: GREEN, borderRadius: 10, paddingVertical: 9, paddingHorizontal: 10 }}>
                        <Plus size={14} color="#fff" /><Text style={{ fontSize: 12, fontWeight: '700', color: '#fff' }}>Registrar a una persona nueva como encargado</Text>
                      </TouchableOpacity>
                    </View>
                  )}
                  {p.incluir && renderCampos(p)}
                </View>
              ))}
              <TouchableOpacity onPress={agregarPersona} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, borderWidth: 1, borderStyle: 'dashed', borderColor: GREEN, borderRadius: 12, paddingVertical: 12 }}>
                <Plus size={16} color={GREEN} /><Text style={{ color: GREEN, fontWeight: '700' }}>Registrar a otra persona</Text>
              </TouchableOpacity>
              <Text style={{ fontSize: 11, color: '#9ca3af', marginTop: 6 }}>Si necesitas más personas, podrás pedir cupos adicionales cuando tu inscripción esté aprobada.</Text>
            </>)}
            <View style={{ flexDirection: 'row', gap: 10, marginTop: 16 }}>
              <Boton texto="Atrás" secundario onPress={() => setPaso('paquete')} />
              <Boton texto="Continuar" onPress={confirmarPersonas} />
            </View>
          </View>)}

          {paso === 'pago' && paquete && (<View style={{ backgroundColor: '#fff', borderRadius: 16, padding: 14, borderWidth: 1, borderColor: '#f3f4f6' }}>
            <Text style={{ fontSize: 16, fontWeight: '800', color: '#111827' }}>Pago del paquete</Text>
            <Text style={{ fontSize: 13, color: '#6b7280', marginTop: 4, marginBottom: 12 }}>{paquete.nombre}: <Text style={{ fontWeight: '800', color: '#1f2937' }}>Bs. {Number(paquete.costo).toLocaleString('es-BO')}</Text>. Paga con el QR y sube tu comprobante.</Text>
            {paquete.urlQR ? (
              <TouchableOpacity onPress={() => setVerQR(paquete.urlQR)} activeOpacity={0.85}>
                <Image source={{ uri: paquete.urlQR }} style={{ width: '100%', height: 260, borderRadius: 12, backgroundColor: '#fff' }} resizeMode="contain" />
                <Text style={{ fontSize: 11, color: '#9ca3af', textAlign: 'center', marginTop: 4 }}>Tócalo para ampliarlo</Text>
              </TouchableOpacity>
            ) : <Text style={{ color: '#92400e', backgroundColor: '#fffbeb', borderRadius: 12, padding: 12 }}>Este paquete no tiene QR cargado; coordina el pago con el equipo del evento.</Text>}
            <TouchableOpacity onPress={subirComprobante} disabled={subiendo} style={{ marginTop: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderWidth: 2, borderStyle: 'dashed', borderColor: urlComprobante ? GREEN : '#d1d5db', backgroundColor: urlComprobante ? '#f0fdf4' : '#fafafa', borderRadius: 12, paddingVertical: 16 }}>
              {subiendo ? <ActivityIndicator color={GREEN} /> : urlComprobante ? <FileText size={18} color={GREEN} /> : <Upload size={18} color="#9ca3af" />}
              <Text style={{ fontWeight: '700', color: urlComprobante ? GREEN : '#4b5563' }}>{subiendo ? 'Subiendo...' : urlComprobante ? 'Comprobante cargado · cambiar' : 'Subir comprobante *'}</Text>
            </TouchableOpacity>
            {urlComprobante && !urlComprobante.toLowerCase().includes('.pdf') && (
              <TouchableOpacity onPress={() => setVerQR(urlComprobante)}><Image source={{ uri: urlComprobante }} style={{ width: '100%', height: 140, marginTop: 8, borderRadius: 10 }} resizeMode="contain" /></TouchableOpacity>
            )}
            <View style={{ flexDirection: 'row', gap: 10, marginTop: 16 }}>
              <Boton texto="Atrás" secundario onPress={() => setPaso('personas')} />
              <Boton texto={ocupado ? 'Enviando...' : 'Completar inscripción'} onPress={enviar} deshabilitado={ocupado || subiendo} />
            </View>
          </View>)}

          {paso === 'listo' && (<View style={{ alignItems: 'center', paddingVertical: 40 }}>
            <View style={{ width: 72, height: 72, borderRadius: 36, backgroundColor: '#dcfce7', alignItems: 'center', justifyContent: 'center', marginBottom: 16 }}><CheckCircle2 size={38} color={GREEN} /></View>
            <Text style={{ fontSize: 20, fontWeight: '800', color: '#111827' }}>¡Inscripción recibida!</Text>
            <Text style={{ fontSize: 14, color: '#6b7280', textAlign: 'center', marginTop: 8, lineHeight: 20 }}>Verificaremos tu comprobante y avisaremos al correo corporativo y al encargado cuando esté aprobada. Si ya tenías cuenta, seguirás usando tu misma contraseña.</Text>
            <TouchableOpacity onPress={() => navigation.replace('Login')} style={{ marginTop: 24, backgroundColor: GREEN, borderRadius: 12, paddingVertical: 14, paddingHorizontal: 28 }}>
              <Text style={{ color: '#fff', fontWeight: '700' }}>Ir a iniciar sesión</Text>
            </TouchableOpacity>
          </View>)}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
