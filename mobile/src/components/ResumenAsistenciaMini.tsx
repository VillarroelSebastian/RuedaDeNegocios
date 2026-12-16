import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, ActivityIndicator } from 'react-native';
import { Building2, Search, RefreshCw, CheckCircle2, Circle, ChevronDown, ChevronUp, UserRound, Mic2 } from 'lucide-react-native';
import { API_URL } from '../utils/userStore';

const GREEN = '#449D3A';
const FILAS_INICIALES = 6;

type Persona = { id: number; nombre: string; cargo: string | null; cantidadAsistencias: number; ultimaAsistencia: string | null; dias: string[] };
type Filtro = 'todas' | 'con' | 'sin';
type Vista = 'empresas' | 'foro';

const fechaCorta = (iso: string) => { const [, m, d] = iso.split('-'); return `${d}/${m}`; };
const textoAsistencias = (n: number) => `${n} ${n === 1 ? 'asistencia' : 'asistencias'}`;

// Una persona con cuántas asistencias registró y en qué días.
function FilaPersona({ p, foro }: { p: Persona; foro?: boolean }) {
  const asistio = p.cantidadAsistencias > 0;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: '#f8fafc' }}>
      {asistio ? <CheckCircle2 size={15} color={GREEN} /> : <Circle size={15} color="#cbd5e1" />}
      {foro ? <Mic2 size={13} color="#cbd5e1" /> : <UserRound size={13} color="#cbd5e1" />}
      <View style={{ flex: 1 }}>
        <Text style={{ fontSize: 13, fontWeight: '600', color: '#1e293b' }} numberOfLines={1}>{p.nombre}</Text>
        {p.cargo ? <Text style={{ fontSize: 11, color: '#94a3b8' }} numberOfLines={1}>{p.cargo}</Text> : null}
      </View>
      <View style={{ alignItems: 'flex-end' }}>
        <Text style={{ fontSize: 12, fontWeight: '700', color: asistio ? GREEN : '#94a3b8' }}>{asistio ? textoAsistencias(p.cantidadAsistencias) : 'Sin asistencia'}</Text>
        {p.dias.length > 0 && <Text style={{ fontSize: 11, color: '#64748b' }}>{p.dias.map(fechaCorta).join(' · ')}</Text>}
      </View>
    </View>
  );
}

// Versión compacta de la vista de asistencia del admin: el técnico ve, sin
// salir del escaneo QR, qué empresas y qué usuarios del foro ya asistieron,
// quiénes fueron y cuántas veces registraron asistencia.
export default function ResumenAsistenciaMini({ refreshKey = 0 }: { refreshKey?: number }) {
  const [data, setData] = useState<any>(null);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState(false);
  const [vista, setVista] = useState<Vista>('empresas');
  const [busqueda, setBusqueda] = useState('');
  const [filtro, setFiltro] = useState<Filtro>('todas');
  const [verTodas, setVerTodas] = useState(false);
  const [abiertas, setAbiertas] = useState<Set<number>>(new Set());

  const cargar = useCallback(async () => {
    try {
      const res = await fetch(`${API_URL}/tecnico/asistencia/resumen`);
      if (!res.ok) throw new Error();
      setData(await res.json());
      setError(false);
    } catch { setError(true); }
    finally { setCargando(false); }
  }, []);

  useEffect(() => {
    cargar();
    const iv = setInterval(cargar, 30000);
    return () => clearInterval(iv);
  }, [cargar, refreshKey]);

  const empresas: any[] = data?.empresas ?? [];
  const foros: Persona[] = data?.foros ?? [];
  const q = busqueda.trim().toLowerCase();

  const empresasFiltradas = useMemo(() => empresas.filter((e) => {
    if (filtro === 'con' && e.asistentes === 0) return false;
    if (filtro === 'sin' && e.asistentes > 0) return false;
    return !q || String(e.nombre).toLowerCase().includes(q) || (e.personas ?? []).some((p: Persona) => p.nombre.toLowerCase().includes(q));
  }), [empresas, q, filtro]);

  const forosFiltrados = useMemo(() => foros.filter((p) => {
    if (filtro === 'con' && p.cantidadAsistencias === 0) return false;
    if (filtro === 'sin' && p.cantidadAsistencias > 0) return false;
    return !q || p.nombre.toLowerCase().includes(q);
  }), [foros, q, filtro]);

  const cambiarVista = (v: Vista) => { setVista(v); setBusqueda(''); setFiltro('todas'); setVerTodas(false); };
  const alternar = (id: number) => setAbiertas((prev) => { const s = new Set(prev); if (s.has(id)) s.delete(id); else s.add(id); return s; });

  const resumen = data?.empresa;
  const resumenForo = data?.foro;
  const esForo = vista === 'foro';
  const total = esForo ? resumenForo?.registrados ?? 0 : resumen?.empresasRegistradas ?? 0;
  const con = esForo ? resumenForo?.asistentes ?? 0 : resumen?.empresasAsistentes ?? 0;
  const sin = esForo ? resumenForo?.sinAsistencia ?? 0 : resumen?.empresasSinAsistencia ?? 0;
  const pct = total ? Math.round((con / total) * 100) : 0;
  const cantidadFiltrada = esForo ? forosFiltrados.length : empresasFiltradas.length;

  return (
    <View style={{ backgroundColor: '#fff', borderRadius: 16, borderWidth: 1, borderColor: '#e2e8f0', padding: 14 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 10 }}>
        <View style={{ flex: 1 }}>
          <Text style={{ fontSize: 15, fontWeight: '800', color: '#0f172a' }}>Asistencia del evento</Text>
          <Text style={{ fontSize: 11, color: '#64748b' }}>Quién asistió y cuántas veces, por empresa y en el foro.</Text>
        </View>
        <TouchableOpacity onPress={cargar} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }} style={{ padding: 8, borderRadius: 10, borderWidth: 1, borderColor: '#e2e8f0' }}>
          <RefreshCw size={15} color="#64748b" />
        </TouchableOpacity>
      </View>

      {cargando ? (
        <ActivityIndicator color={GREEN} style={{ marginVertical: 16 }} />
      ) : error || !resumen ? (
        <Text style={{ color: '#dc2626', fontSize: 13, textAlign: 'center', paddingVertical: 10 }}>No se pudo cargar el resumen de asistencia.</Text>
      ) : (
        <>
          <View style={{ flexDirection: 'row', backgroundColor: '#f1f5f9', borderRadius: 12, padding: 3, marginBottom: 10 }}>
            {([['empresas', `Empresas (${resumen.empresasRegistradas})`], ['foro', `Foro (${resumenForo?.registrados ?? 0})`]] as const).map(([k, l]) => (
              <TouchableOpacity key={k} onPress={() => cambiarVista(k)}
                style={{ flex: 1, paddingVertical: 8, borderRadius: 9, alignItems: 'center', backgroundColor: vista === k ? '#fff' : 'transparent' }}>
                <Text style={{ fontSize: 13, fontWeight: '700', color: vista === k ? '#0f172a' : '#64748b' }}>{l}</Text>
              </TouchableOpacity>
            ))}
          </View>

          <View style={{ flexDirection: 'row', gap: 8 }}>
            {[
              { v: total, l: esForo ? 'Inscritos' : 'Empresas', bg: '#f8fafc', c: '#0f172a' },
              { v: con, l: 'Con asistencia', bg: '#f0fdf4', c: GREEN },
              { v: sin, l: 'Sin asistencia', bg: '#fffbeb', c: '#d97706' },
            ].map((k) => (
              <View key={k.l} style={{ flex: 1, backgroundColor: k.bg, borderRadius: 12, paddingVertical: 10, alignItems: 'center' }}>
                <Text style={{ fontSize: 20, fontWeight: '800', color: k.c }}>{k.v}</Text>
                <Text style={{ fontSize: 9, fontWeight: '700', color: '#64748b', textTransform: 'uppercase', textAlign: 'center' }}>{k.l}</Text>
              </View>
            ))}
          </View>
          <View style={{ height: 8, borderRadius: 4, backgroundColor: '#f1f5f9', marginTop: 10, overflow: 'hidden' }}>
            <View style={{ width: `${pct}%`, height: '100%', backgroundColor: GREEN }} />
          </View>
          <Text style={{ fontSize: 11, color: '#64748b', marginTop: 4 }}>
            {esForo
              ? `${pct}% de los inscritos al foro registraron asistencia`
              : `${pct}% de las empresas con al menos un asistente · ${resumen.asistentes} de ${resumen.registrados} personas`}
          </Text>

          <View style={{ flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: '#e2e8f0', borderRadius: 12, backgroundColor: '#f8fafc', paddingHorizontal: 10, marginTop: 12 }}>
            <Search size={14} color="#94a3b8" />
            <TextInput value={busqueda} onChangeText={(t) => { setBusqueda(t); setVerTodas(false); }} placeholder={esForo ? 'Buscar persona…' : 'Buscar empresa o persona…'} placeholderTextColor="#94a3b8"
              style={{ flex: 1, paddingVertical: 9, paddingHorizontal: 8, fontSize: 13, color: '#0f172a' }} />
          </View>
          <View style={{ flexDirection: 'row', backgroundColor: '#f1f5f9', borderRadius: 12, padding: 3, marginTop: 8 }}>
            {([['todas', 'Todas'], ['con', 'Con asistencia'], ['sin', 'Sin asistencia']] as const).map(([k, l]) => (
              <TouchableOpacity key={k} onPress={() => { setFiltro(k); setVerTodas(false); }}
                style={{ flex: 1, paddingVertical: 7, borderRadius: 9, alignItems: 'center', backgroundColor: filtro === k ? '#fff' : 'transparent' }}>
                <Text style={{ fontSize: 11, fontWeight: '700', color: filtro === k ? '#0f172a' : '#64748b' }}>{l}</Text>
              </TouchableOpacity>
            ))}
          </View>

          <View style={{ marginTop: 6 }}>
            {esForo ? (
              <>
                {forosFiltrados.length === 0 && <Text style={{ textAlign: 'center', color: '#94a3b8', fontSize: 13, paddingVertical: 14 }}>{foros.length === 0 ? 'No hay inscritos al foro.' : 'Sin personas con ese filtro.'}</Text>}
                {(verTodas ? forosFiltrados : forosFiltrados.slice(0, FILAS_INICIALES)).map((p) => <FilaPersona key={p.id} p={p} foro />)}
              </>
            ) : (
              <>
                {empresasFiltradas.length === 0 && <Text style={{ textAlign: 'center', color: '#94a3b8', fontSize: 13, paddingVertical: 14 }}>Sin empresas con ese filtro.</Text>}
                {(verTodas ? empresasFiltradas : empresasFiltradas.slice(0, FILAS_INICIALES)).map((e) => {
                  const abierta = abiertas.has(e.empresaEventoId);
                  return (
                    <View key={e.empresaEventoId} style={{ borderBottomWidth: 1, borderBottomColor: '#f8fafc' }}>
                      <TouchableOpacity onPress={() => alternar(e.empresaEventoId)} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 9 }}>
                        {e.asistentes > 0 ? <CheckCircle2 size={16} color={GREEN} /> : <Circle size={16} color="#cbd5e1" />}
                        <Building2 size={13} color="#cbd5e1" />
                        <Text style={{ flex: 1, fontSize: 13, fontWeight: '600', color: '#1e293b' }} numberOfLines={1}>{e.nombre}</Text>
                        <View style={{ alignItems: 'flex-end' }}>
                          <Text style={{ fontSize: 12, fontWeight: '700', color: e.asistentes > 0 ? GREEN : '#94a3b8' }}>{e.asistentes}/{e.registrados} personas</Text>
                          <Text style={{ fontSize: 11, color: '#64748b' }}>{textoAsistencias(e.totalAsistencias ?? 0)}</Text>
                        </View>
                        {abierta ? <ChevronUp size={16} color="#94a3b8" /> : <ChevronDown size={16} color="#94a3b8" />}
                      </TouchableOpacity>
                      {abierta && (
                        <View style={{ marginLeft: 22, paddingLeft: 10, borderLeftWidth: 2, borderLeftColor: '#f1f5f9', marginBottom: 6 }}>
                          {(e.personas ?? []).map((p: Persona) => <FilaPersona key={p.id} p={p} />)}
                        </View>
                      )}
                    </View>
                  );
                })}
              </>
            )}
          </View>
          {cantidadFiltrada > FILAS_INICIALES && (
            <TouchableOpacity onPress={() => setVerTodas((v) => !v)} style={{ paddingVertical: 10, alignItems: 'center' }}>
              <Text style={{ fontSize: 12, fontWeight: '700', color: GREEN }}>{verTodas ? 'Ver menos' : esForo ? `Ver las ${cantidadFiltrada} personas` : `Ver las ${cantidadFiltrada} empresas`}</Text>
            </TouchableOpacity>
          )}
        </>
      )}
    </View>
  );
}
