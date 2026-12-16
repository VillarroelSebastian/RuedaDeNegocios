import React, { useEffect, useState } from 'react';
import {
  View, Text, ScrollView, TouchableOpacity, TextInput, Modal, ActivityIndicator, KeyboardAvoidingView, Platform,
} from 'react-native';
import { X, Plus, Trash2, ChevronDown, Check } from 'lucide-react-native';
import { API_URL } from '../utils/userStore';
import { RUBROS_CON_OTRO, OTRO } from '../constants/rubros';
import { SOUTH_AMERICA } from '../constants/paises';
import { dialDePais } from '../utils/telefono';
import { soloNombre, textoLibre, sinEspacios, limpiarEspacios, LIMITES } from '../utils/validaciones';
import TelefonoInput from './TelefonoInput';
import {
  EmpresaAlta, PersonaAlta, LIMITES_ALTA, empresaAltaVacia, personaAltaVacia,
  paisFinal, ciudadFinal, normalizarSitioWeb, validarAltaEmpresa,
} from '../utils/validarAltaEmpresa';

const GREEN = '#449D3A';
const inputBase = { backgroundColor: '#f9fafb', borderWidth: 1, borderColor: '#e5e7eb', borderRadius: 10, paddingHorizontal: 12, paddingVertical: 9, fontSize: 14, color: '#111827' } as const;
const inp = (err?: string) => (err ? { ...inputBase, borderColor: '#f87171' } : inputBase);
const soloLugar = (v: string) => v.replace(/[^a-zA-ZÀ-ÿñÑ\s.'-]/g, '');

function Campo({ label, error, opcional, contador, children }: { label: string; error?: string; opcional?: boolean; contador?: string; children: React.ReactNode }) {
  return (
    <View style={{ gap: 4 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end' }}>
        <Text style={{ fontSize: 12, fontWeight: '700', color: '#4b5563' }}>
          {label}{opcional ? <Text style={{ fontWeight: '400', color: '#9ca3af' }}> (opcional)</Text> : <Text style={{ color: '#ef4444' }}> *</Text>}
        </Text>
        {!!contador && <Text style={{ fontSize: 10, color: '#9ca3af' }}>{contador}</Text>}
      </View>
      {children}
      {!!error && <Text style={{ fontSize: 12, color: '#dc2626' }}>{error}</Text>}
    </View>
  );
}

function Selector({ valor, placeholder, error, disabled, onPress }: { valor: string; placeholder: string; error?: string; disabled?: boolean; onPress: () => void }) {
  return (
    <TouchableOpacity disabled={disabled} onPress={onPress} style={[inp(error), { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', opacity: disabled ? 0.5 : 1 }]}>
      <Text style={{ fontSize: 14, color: valor ? '#111827' : '#9ca3af', flex: 1 }} numberOfLines={1}>{valor || placeholder}</Text>
      <ChevronDown size={16} color="#9ca3af" />
    </TouchableOpacity>
  );
}

type PickerTipo = 'rubro' | 'pais' | 'ciudad' | null;

// Alta directa: crea la empresa y sus participantes y la deja habilitada sin
// comprobante de pago. Las credenciales se envían por correo.
export default function NuevaEmpresaModal({ visible, onClose, onCreada }: { visible: boolean; onClose: () => void; onCreada: (mensaje: string) => void }) {
  const [paquetes, setPaquetes] = useState<any[]>([]);
  const [paqueteId, setPaqueteId] = useState<number | null>(null);
  const [empresa, setEmpresa] = useState<EmpresaAlta>(empresaAltaVacia());
  const [personas, setPersonas] = useState<PersonaAlta[]>([personaAltaVacia()]);
  // Monto realmente pagado; se precarga con el precio del paquete.
  const [montoPagado, setMontoPagado] = useState('');
  const [errores, setErrores] = useState<Record<string, string>>({});
  const [picker, setPicker] = useState<PickerTipo>(null);
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!visible) return;
    fetch(`${API_URL}/public/paquetes?tipo=EMPRESA`).then((r) => (r.ok ? r.json() : [])).then((d) => setPaquetes(Array.isArray(d) ? d : [])).catch(() => setPaquetes([]));
  }, [visible]);

  const paquete = paquetes.find((p) => p.id === paqueteId);
  const maxPersonas = Math.max(1, paquete?.credencialesIncluidas ?? 1);
  const pais = paisFinal(empresa);
  const dial = dialDePais(pais);
  const paisEsOtro = empresa.pais === OTRO;
  const ciudadEsOtra = paisEsOtro || empresa.ciudad === OTRO;

  const limpiar = (...claves: string[]) => setErrores((prev) => { const n = { ...prev }; claves.forEach((c) => delete n[c]); return n; });
  const setE = (campo: keyof EmpresaAlta, valor: string) => { setEmpresa((prev) => ({ ...prev, [campo]: valor })); limpiar(campo); };
  const setP = (i: number, campo: keyof PersonaAlta, valor: string) => {
    setPersonas((prev) => prev.map((p, j) => (j === i ? { ...p, [campo]: valor } : p)));
    limpiar(`p${i}.${campo}`, 'personas');
  };
  const cerrar = () => { setErrores({}); setError(''); setPicker(null); onClose(); };

  const verificarDuplicados = async (): Promise<Record<string, string>> => {
    const e: Record<string, string> = {};
    const q = async (params: string) => {
      try { const r = await fetch(`${API_URL}/public/verificar-empresa?${params}`); return r.ok ? await r.json() : {}; } catch { return {}; }
    };
    const [porCorreo, porTel, ...porPersona] = await Promise.all([
      q(`correo=${encodeURIComponent(empresa.correoCorporativo.trim())}`),
      q(`telefono=${encodeURIComponent(empresa.telefonoWhatsapp)}&tipo=empresa`),
      ...personas.map((p) => q(`telefono=${encodeURIComponent(p.telefono)}&tipo=participante&correo=${encodeURIComponent(p.correo.trim())}`)),
    ]);
    if (porCorreo?.existe) e.correoCorporativo = `Este correo ya pertenece a "${porCorreo.nombreEmpresa}", inscrita en este evento.`;
    if (porTel?.existe) e.telefonoWhatsapp = `Este teléfono ya lo usa "${porTel.nombreEmpresa}" en este evento.`;
    porPersona.forEach((r: any, i: number) => { if (r?.existe) e[`p${i}.telefono`] = 'Este teléfono ya lo usa otro participante del evento.'; });
    return e;
  };

  const guardar = async () => {
    setError('');
    const e = validarAltaEmpresa({ paqueteId, credenciales: maxPersonas, monto: montoPagado, empresa, personas });
    setErrores(e);
    if (Object.keys(e).length) return setError(`Revisa ${Object.keys(e).length} campo(s) marcados en rojo.`);
    setEnviando(true);
    try {
      const dup = await verificarDuplicados();
      if (Object.keys(dup).length) { setErrores(dup); setError('Hay datos que ya están registrados en este evento.'); return; }
      const res = await fetch(`${API_URL}/admin/empresas`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          empresa: {
            nombre: limpiarEspacios(empresa.nombre),
            rubro: empresa.rubro,
            paisNombre: pais,
            ciudadNombre: ciudadFinal(empresa),
            correoCorporativo: empresa.correoCorporativo.trim().toLowerCase(),
            telefonoWhatsapp: empresa.telefonoWhatsapp,
            sitioWeb: normalizarSitioWeb(empresa.sitioWeb) || null,
            descripcion: empresa.descripcion.trim() || null,
            oferta: empresa.oferta.trim() || null,
            demanda: empresa.demanda.trim() || null,
          },
          participacion: { paquete_id: paqueteId },
          montoRecibido: montoPagado.trim().replace(',', '.'),
          participantes: personas.map((p, i) => ({
            nombres: limpiarEspacios(p.nombres),
            apellidoPaterno: limpiarEspacios(p.apellidoPaterno),
            apellidoMaterno: limpiarEspacios(p.apellidoMaterno),
            cargo: limpiarEspacios(p.cargo),
            correo: p.correo.trim().toLowerCase(),
            telefono: p.telefono,
            esResponsable: i === 0,
          })),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(Array.isArray(data?.message) ? data.message.join(' ') : data?.message || 'No se pudo crear la empresa.');
      const aviso = data.correosFallidos?.length
        ? ` No se pudo enviar el correo a: ${data.correosFallidos.join(', ')}. Usa "Generar" contraseña en sus participantes.`
        : ' Las credenciales se enviaron por correo.';
      setEmpresa(empresaAltaVacia());
      setPersonas([personaAltaVacia()]);
      setPaqueteId(null);
      setMontoPagado('');
      setErrores({});
      onCreada(`Empresa creada y habilitada.${aviso}`);
      onClose();
    } catch (err: any) {
      setError(err.message || 'No se pudo crear la empresa.');
    } finally {
      setEnviando(false);
    }
  };

  const chip = (activo: boolean, err?: boolean) => ({ paddingHorizontal: 11, paddingVertical: 7, borderRadius: 999, borderWidth: 1, borderColor: activo ? GREEN : err ? '#f87171' : '#e5e7eb', backgroundColor: activo ? '#f0fdf4' : '#fff' });

  const itemsPicker = picker === 'rubro' ? RUBROS_CON_OTRO
    : picker === 'pais' ? [...Object.keys(SOUTH_AMERICA), OTRO]
    : picker === 'ciudad' ? [...(SOUTH_AMERICA[empresa.pais] ?? []), OTRO] : [];
  const seleccionado = picker === 'rubro' ? empresa.rubro : picker === 'pais' ? empresa.pais : empresa.ciudad;
  const elegir = (v: string) => {
    if (picker === 'rubro') setE('rubro', v);
    if (picker === 'pais') { setEmpresa((prev) => ({ ...prev, pais: v, paisOtro: '', ciudad: '', ciudadOtro: '' })); limpiar('pais', 'ciudad'); }
    if (picker === 'ciudad') { setEmpresa((prev) => ({ ...prev, ciudad: v, ciudadOtro: '' })); limpiar('ciudad'); }
    setPicker(null);
  };
  const etiquetaOtro = (v: string, fem = false) => (v === OTRO ? (fem ? 'Otra (escribir)' : 'Otro (escribir)') : v);

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={() => (picker ? setPicker(null) : cerrar())}>
      <KeyboardAvoidingView style={{ flex: 1, backgroundColor: '#fff' }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingTop: 48, paddingBottom: 12, borderBottomWidth: 1, borderBottomColor: '#f3f4f6' }}>
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 20, fontWeight: '800', color: '#111827' }}>Nueva empresa</Text>
            <Text style={{ fontSize: 12, color: '#6b7280' }}>Se crea habilitada; no necesita comprobante de pago. <Text style={{ color: '#ef4444' }}>*</Text> obligatorio.</Text>
          </View>
          <TouchableOpacity onPress={cerrar} hitSlop={10}><X size={22} color="#9ca3af" /></TouchableOpacity>
        </View>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 16, gap: 12 }}>
          <Campo label="Paquete" error={errores.paquete}>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {paquetes.map((p) => (
                <TouchableOpacity key={p.id} style={chip(p.id === paqueteId, !!errores.paquete)} onPress={() => {
                  setPaqueteId(p.id);
                  setMontoPagado(String(Number(p.costo)));
                  setPersonas((prev) => prev.slice(0, Math.max(1, p.credencialesIncluidas ?? 1)));
                  limpiar('paquete', 'monto', 'personas');
                }}>
                  <Text style={{ fontSize: 12, fontWeight: '700', color: p.id === paqueteId ? GREEN : '#374151' }}>{p.nombre} · Bs {Number(p.costo).toLocaleString('es-BO')} · {p.credencialesIncluidas} cred.</Text>
                </TouchableOpacity>
              ))}
            </View>
          </Campo>
          <Campo label="Monto pagado (Bs)" error={errores.monto}>
            <TextInput style={inp(errores.monto)} placeholder="Monto real" keyboardType="decimal-pad" maxLength={12} value={montoPagado}
              onChangeText={(v) => { setMontoPagado(v.replace(/[^\d.,]/g, '')); limpiar('monto'); }} />
          </Campo>
          {!!paquete && montoPagado !== '' && !errores.monto && Number(montoPagado.replace(',', '.')) !== Number(paquete.costo) && (
            <Text style={{ fontSize: 12, color: '#b45309' }}>Se registrará Bs {Number(montoPagado.replace(',', '.')).toLocaleString('es-BO')} pagado frente a Bs {Number(paquete.costo).toLocaleString('es-BO')} del paquete.</Text>
          )}

          <Text style={{ fontWeight: '800', color: '#374151', marginTop: 6 }}>Datos de la empresa</Text>
          <Campo label="Nombre de la empresa" error={errores.nombre} contador={`${empresa.nombre.length}/${LIMITES.nombreEmpresa}`}>
            <TextInput style={inp(errores.nombre)} placeholder="Ej: AgroBeni S.R.L." maxLength={LIMITES.nombreEmpresa} value={empresa.nombre} onChangeText={(v) => setE('nombre', textoLibre(v))} />
          </Campo>
          <Campo label="Rubro" error={errores.rubro}>
            <Selector valor={empresa.rubro} placeholder="Selecciona un rubro" error={errores.rubro} onPress={() => setPicker('rubro')} />
          </Campo>
          <Campo label="País" error={errores.pais}>
            <Selector valor={etiquetaOtro(empresa.pais)} placeholder="Selecciona un país" error={errores.pais} onPress={() => setPicker('pais')} />
            {paisEsOtro && <TextInput style={inp(errores.pais)} placeholder="Escribe el país" maxLength={LIMITES_ALTA.lugar} value={empresa.paisOtro} onChangeText={(v) => setE('paisOtro', soloLugar(v))} />}
          </Campo>
          <Campo label="Ciudad" error={errores.ciudad}>
            {!paisEsOtro && <Selector valor={etiquetaOtro(empresa.ciudad, true)} placeholder={empresa.pais ? 'Selecciona una ciudad' : 'Primero elige el país'} disabled={!empresa.pais} error={errores.ciudad} onPress={() => setPicker('ciudad')} />}
            {ciudadEsOtra && <TextInput style={inp(errores.ciudad)} placeholder="Escribe la ciudad" maxLength={LIMITES_ALTA.lugar} value={empresa.ciudadOtro} onChangeText={(v) => setE('ciudadOtro', soloLugar(v))} />}
          </Campo>
          <Campo label="Correo corporativo" error={errores.correoCorporativo}>
            <TextInput style={inp(errores.correoCorporativo)} placeholder="contacto@empresa.com" autoCapitalize="none" keyboardType="email-address" maxLength={LIMITES_ALTA.correo} value={empresa.correoCorporativo} onChangeText={(v) => setE('correoCorporativo', sinEspacios(v))} />
          </Campo>
          <Campo label="Teléfono / WhatsApp" error={errores.telefonoWhatsapp}>
            <TelefonoInput value={empresa.telefonoWhatsapp} onChange={(v) => setE('telefonoWhatsapp', v)} dialDefecto={dial} inputStyle={inp(errores.telefonoWhatsapp)} />
          </Campo>
          <Campo label="Sitio web" opcional error={errores.sitioWeb}>
            <TextInput style={inp(errores.sitioWeb)} placeholder="www.tuempresa.com" autoCapitalize="none" keyboardType="url" maxLength={LIMITES_ALTA.sitioWeb} value={empresa.sitioWeb} onChangeText={(v) => setE('sitioWeb', sinEspacios(v))} />
          </Campo>
          <Campo label="Descripción" opcional error={errores.descripcion} contador={`${empresa.descripcion.length}/${LIMITES_ALTA.descripcion}`}>
            <TextInput style={[inp(errores.descripcion), { minHeight: 70, textAlignVertical: 'top' }]} multiline maxLength={LIMITES_ALTA.descripcion} placeholder="¿A qué se dedica la empresa?" value={empresa.descripcion} onChangeText={(v) => setE('descripcion', v)} />
          </Campo>
          <Campo label="Qué ofrece" opcional error={errores.oferta} contador={`${empresa.oferta.length}/${LIMITES_ALTA.oferta}`}>
            <TextInput style={[inp(errores.oferta), { minHeight: 56, textAlignVertical: 'top' }]} multiline maxLength={LIMITES_ALTA.oferta} value={empresa.oferta} onChangeText={(v) => setE('oferta', v)} />
          </Campo>
          <Campo label="Qué busca" opcional error={errores.demanda} contador={`${empresa.demanda.length}/${LIMITES_ALTA.demanda}`}>
            <TextInput style={[inp(errores.demanda), { minHeight: 56, textAlignVertical: 'top' }]} multiline maxLength={LIMITES_ALTA.demanda} value={empresa.demanda} onChangeText={(v) => setE('demanda', v)} />
          </Campo>

          <Text style={{ fontWeight: '800', color: '#374151', marginTop: 6 }}>
            Participantes <Text style={{ fontWeight: '400', color: '#9ca3af' }}>({personas.length}/{maxPersonas}{paquete ? '' : ' — elige un paquete'}; el primero es el encargado)</Text>
          </Text>
          {!!errores.personas && <Text style={{ fontSize: 12, color: '#dc2626' }}>{errores.personas}</Text>}
          {personas.map((p, i) => {
            const er = (c: string) => errores[`p${i}.${c}`];
            return (
              <View key={i} style={{ borderWidth: 1, borderColor: '#f3f4f6', borderRadius: 14, padding: 10, gap: 8 }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Text style={{ fontSize: 12, fontWeight: '800', color: GREEN }}>{i === 0 ? 'Encargado' : `Participante ${i + 1}`}</Text>
                  {i > 0 && (
                    <TouchableOpacity onPress={() => { setPersonas((prev) => prev.filter((_, j) => j !== i)); setErrores({}); }} hitSlop={8}>
                      <Trash2 size={16} color="#ef4444" />
                    </TouchableOpacity>
                  )}
                </View>
                <Campo label="Nombres" error={er('nombres')}><TextInput style={inp(er('nombres'))} maxLength={65} value={p.nombres} onChangeText={(v) => setP(i, 'nombres', soloNombre(v))} /></Campo>
                <Campo label="Apellido paterno" error={er('apellidoPaterno')}><TextInput style={inp(er('apellidoPaterno'))} maxLength={65} value={p.apellidoPaterno} onChangeText={(v) => setP(i, 'apellidoPaterno', soloNombre(v))} /></Campo>
                <Campo label="Apellido materno" opcional error={er('apellidoMaterno')}><TextInput style={inp(er('apellidoMaterno'))} maxLength={65} value={p.apellidoMaterno} onChangeText={(v) => setP(i, 'apellidoMaterno', soloNombre(v))} /></Campo>
                <Campo label="Cargo" error={er('cargo')}><TextInput style={inp(er('cargo'))} maxLength={LIMITES_ALTA.cargo} placeholder="Ej: Gerente comercial" value={p.cargo} onChangeText={(v) => setP(i, 'cargo', textoLibre(v))} /></Campo>
                <Campo label="Correo" error={er('correo')}><TextInput style={inp(er('correo'))} autoCapitalize="none" keyboardType="email-address" maxLength={LIMITES_ALTA.correo} value={p.correo} onChangeText={(v) => setP(i, 'correo', sinEspacios(v))} /></Campo>
                <Campo label="Teléfono" error={er('telefono')}><TelefonoInput value={p.telefono} onChange={(v) => setP(i, 'telefono', v)} dialDefecto={dial} inputStyle={inp(er('telefono'))} /></Campo>
              </View>
            );
          })}
          {!!paquete && personas.length < maxPersonas && (
            <TouchableOpacity onPress={() => setPersonas((prev) => [...prev, personaAltaVacia()])} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Plus size={16} color={GREEN} /><Text style={{ color: GREEN, fontWeight: '700' }}>Agregar participante</Text>
            </TouchableOpacity>
          )}
          {!!error && <Text style={{ color: '#b91c1c', backgroundColor: '#fef2f2', borderRadius: 10, padding: 10, fontSize: 13 }}>{error}</Text>}
          <TouchableOpacity disabled={enviando} onPress={guardar} style={{ backgroundColor: GREEN, borderRadius: 12, padding: 14, alignItems: 'center', opacity: enviando ? 0.6 : 1, marginBottom: 24 }}>
            {enviando ? <ActivityIndicator color="#fff" /> : <Text style={{ color: '#fff', fontWeight: '800' }}>Crear y habilitar</Text>}
          </TouchableOpacity>
        </ScrollView>

        {/* Lista de opciones dentro del mismo Modal (evita modales anidados). */}
        {picker && (
          <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' }}>
            <View style={{ backgroundColor: '#fff', borderTopLeftRadius: 24, borderTopRightRadius: 24, maxHeight: '70%' }}>
              <View style={{ padding: 16, borderBottomWidth: 1, borderBottomColor: '#e5e7eb', flexDirection: 'row', justifyContent: 'space-between' }}>
                <Text style={{ fontSize: 16, fontWeight: '700' }}>{picker === 'rubro' ? 'Seleccionar rubro' : picker === 'pais' ? 'Seleccionar país' : 'Seleccionar ciudad'}</Text>
                <TouchableOpacity onPress={() => setPicker(null)} hitSlop={10}><X size={20} color="#6b7280" /></TouchableOpacity>
              </View>
              <ScrollView keyboardShouldPersistTaps="handled">
                {itemsPicker.map((item) => (
                  <TouchableOpacity key={item} onPress={() => elegir(item)} style={{ padding: 16, borderBottomWidth: 1, borderBottomColor: '#f3f4f6', flexDirection: 'row', justifyContent: 'space-between' }}>
                    <Text style={{ fontSize: 14, color: '#111827' }}>{picker === 'rubro' ? item : etiquetaOtro(item, picker === 'ciudad')}</Text>
                    {seleccionado === item && <Check size={16} color={GREEN} strokeWidth={3} />}
                  </TouchableOpacity>
                ))}
              </ScrollView>
            </View>
          </View>
        )}
      </KeyboardAvoidingView>
    </Modal>
  );
}
