import React, { useState, useEffect, useRef } from 'react';
import {
  View, Text, ScrollView, TextInput, TouchableOpacity,
  ActivityIndicator, Image, Modal, KeyboardAvoidingView, Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  Info, LayoutGrid, CreditCard, QrCode, Plus, Trash2, Save,
  CalendarCheck, Star, Edit2, Calendar, ChevronLeft, ImageIcon, Camera,
  Search, X,
} from 'lucide-react-native';
import * as ImagePicker from 'expo-image-picker';
import { permisoGaleria } from '../../utils/permisosMedia';
import { API_URL } from '../../utils/userStore';
import { useModal } from '../../components/AppModal';
import FechaHoraInput from '../../components/FechaHoraInput';
import TelefonoInput from '../../components/TelefonoInput';
import { validarEvento, LIMITES_EVENTO as LIM, type ErrorCampo } from '../../utils/validarEvento';

const ROJO = '#dc2626';
const estiloError = { borderColor: ROJO, backgroundColor: '#fef2f2' };

const GREEN = '#449D3A';
type DiaReunion = { fecha: string; rangos: Array<{ desde: string; hasta: string }> };

function fechasEntre(desde: string, hasta: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(desde) || !/^\d{4}-\d{2}-\d{2}$/.test(hasta)) return [];
  const resultado: string[] = [];
  const actual = new Date(`${desde}T12:00:00`);
  const fin = new Date(`${hasta}T12:00:00`);
  while (actual <= fin && resultado.length < 366) {
    resultado.push(actual.toLocaleDateString('en-CA'));
    actual.setDate(actual.getDate() + 1);
  }
  return resultado;
}

const SOUTH_AMERICA: Record<string, string[]> = {
  'Bolivia':   ['Trinidad','Beni','La Paz','Santa Cruz de la Sierra','Cochabamba','Sucre','Oruro','Potosí','Tarija','Cobija','Riberalta','Guayaramerín'],
  'Argentina': ['Buenos Aires','Córdoba','Rosario','Mendoza','Tucumán','La Plata','Mar del Plata','Salta','Santa Fe','San Juan'],
  'Brasil':    ['São Paulo','Río de Janeiro','Brasilia','Salvador','Fortaleza','Manaus','Curitiba','Recife','Porto Alegre','Belo Horizonte'],
  'Chile':     ['Santiago','Valparaíso','Concepción','Antofagasta','Viña del Mar','Temuco','Rancagua','Talca'],
  'Colombia':  ['Bogotá','Medellín','Cali','Barranquilla','Cartagena','Cúcuta','Bucaramanga','Pereira'],
  'Ecuador':   ['Quito','Guayaquil','Cuenca','Manta','Ambato','Portoviejo','Machala'],
  'Paraguay':  ['Asunción','Ciudad del Este','Encarnación','Luque','San Lorenzo'],
  'Perú':      ['Lima','Arequipa','Trujillo','Cusco','Piura','Chiclayo','Iquitos'],
  'Uruguay':   ['Montevideo','Salto','Paysandú','Las Piedras','Rivera'],
  'Venezuela': ['Caracas','Maracaibo','Valencia','Barquisimeto','Maracay'],
};

function fmtDate(iso: string) {
  if (!iso) return '';
  return new Date(iso).toLocaleDateString('es-BO', {
    timeZone: 'America/La_Paz', day: 'numeric', month: 'numeric', year: 'numeric',
  });
}

// ── Componente reutilizable para campos de imagen ──────────────────────────────
function ImageField({
  label, value, fieldKey, uploading, onPick, onPreview, required,
}: {
  label: string; value: string; fieldKey: string;
  uploading: string | null; onPick: (key: string) => void;
  onPreview: (url: string) => void; required?: boolean;
}) {
  const isUploading = uploading === fieldKey;
  return (
    <View className="mb-4">
      <Text className="text-xs font-bold text-gray-700 mb-2">
        {label}{required ? ' *' : ''}
      </Text>
      <TouchableOpacity
        onPress={() => onPick(fieldKey)}
        disabled={isUploading}
        className="flex-row items-center gap-2 border border-gray-200 rounded-xl px-4 py-3 bg-gray-50"
        style={{ borderStyle: 'dashed', borderColor: value ? GREEN : '#e5e7eb' }}
        activeOpacity={0.7}
      >
        {isUploading ? (
          <ActivityIndicator color={GREEN} size="small" />
        ) : (
          <Camera color={value ? GREEN : '#9ca3af'} size={18} />
        )}
        <Text style={{ color: value ? GREEN : '#9ca3af', fontSize: 13, fontWeight: '600' }}>
          {isUploading ? 'Subiendo...' : value ? 'Cambiar imagen' : 'Seleccionar imagen'}
        </Text>
      </TouchableOpacity>
      {value ? (
        <TouchableOpacity onPress={() => onPreview(value)} activeOpacity={0.85}>
          <View className="mt-2 rounded-xl overflow-hidden border border-gray-200" style={{ height: 100 }}>
            <Image source={{ uri: value }} style={{ width: '100%', height: '100%' }} resizeMode="contain" />
          </View>
        </TouchableOpacity>
      ) : null}
    </View>
  );
}

// ── Pantalla principal ─────────────────────────────────────────────────────────
export default function EventConfigScreen({ navigation }: any) {
  const { show, modal } = useModal();
  const [viewState, setViewState] = useState<'lista' | 'formulario'>('lista');
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [pickerField, setPickerField] = useState<'pais' | 'ciudad' | null>(null);

  const [eventos, setEventos] = useState<any[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [busqueda, setBusqueda] = useState('');
  const [filtroEstado, setFiltroEstado] = useState<'TODOS' | 'PRINCIPAL' | 'NO_PRINCIPAL'>('TODOS');
  const [loadingForm, setLoadingForm] = useState(false);
  const [saving, setSaving] = useState(false);
  const guardandoRef = useRef(false);
  const [editingId, setEditingId] = useState<number | 'nuevo'>('nuevo');
  const [uploadingField, setUploadingField] = useState<string | null>(null);

  const [formData, setFormData] = useState({
    id: 0,
    nombre: '',
    edicion: '',
    descripcion: '',
    fechaInicioEvento: '',
    fechaFinEvento: '',
    horaInicioEvento: '08:00',
    horaFinEvento: '18:00',
    fechaInicioInscripciones: '',
    fechaFinInscripciones: '',
    horaInicioInscripciones: '08:00',
    horaFinInscripciones: '18:00',
    duracionReunion: '20',
    tiempoEntreReuniones: '5',
    cantidadTotalMesasEvento: '50',
    capacidadPersonasPorMesa: '4',
    maxParticipantesPorEmpresa: '5',
    montoBaseIncripcionBolivianos: '500',
    cantidadParticipantesIncluidos: '2',
    costoParticipanteExtra: '100',
    urlImagenMapaRecinto: '',
    urlImagenCronogramaCharlas: '',
    imagenesCronograma: [] as string[],
    urlLogoEvento: '',
    urlLogoForo: '',
    sobreElEvento: '',
    urlVideoEvento: '',
    pilaresEvento: '',
    correoContacto: '',
    telefonoContacto: '',
    enlaceFacebook: '',
    enlaceInstagram: '',
    enlaceLinkedIn: '',
    enlaceTiktok: '',
    paisEvento: '',
    ciudadEvento: '',
  });

  const [reglasQR, setReglasQR] = useState([
    { rangoDesde: '1', rangoHasta: '2', monto: '500', urlQR: '' },
  ]);
  const [horariosReunion, setHorariosReunion] = useState<DiaReunion[]>([]);
  // Errores por campo (mismo validador que el backend y la web).
  const [errores, setErrores] = useState<Record<string, string>>({});
  const limpiarError = (...campos: string[]) => setErrores((prev) => {
    if (!campos.some((c) => prev[c])) return prev;
    const copia = { ...prev };
    campos.forEach((c) => delete copia[c]);
    return copia;
  });
  const errStyle = (campo: string) => (errores[campo] ? estiloError : undefined);
  // `pegado`: el campo anterior tiene mb-4, así el mensaje queda justo debajo.
  const Err = ({ campo, pegado }: { campo: string; pegado?: boolean }) => errores[campo]
    ? <Text style={{ color: ROJO, fontSize: 11, fontWeight: '600', marginTop: pegado ? -12 : 4, marginBottom: pegado ? 12 : 0 }}>{errores[campo]}</Text>
    : null;
  const mostrarErrores = (lista: ErrorCampo[]) => {
    setErrores(Object.fromEntries(lista.map((e) => [e.campo, e.mensaje])));
    show({
      type: 'warning',
      title: lista.length === 1 ? 'Revisa este campo' : `Revisa ${lista.length} campos`,
      message: lista.map((e) => `• ${e.mensaje}`).join('\n'),
    });
  };
  // Campo del formulario móvil → campo que valida/reporta el backend.
  const CAMPO_VALIDADO: Record<string, string> = {
    horaInicioEvento: 'fechaInicioEvento', horaFinEvento: 'fechaFinEvento',
    fechaInicioInscripciones: 'fechaInicioSolicitudes', horaInicioInscripciones: 'fechaInicioSolicitudes',
    fechaFinInscripciones: 'fechaFinSolicitudes', horaFinInscripciones: 'fechaFinSolicitudes',
  };

  // ── Fetch lista ──────────────────────────────────────────────────────────────
  const fetchEventos = async () => {
    setLoadingList(true);
    try {
      const res = await fetch(`${API_URL}/admin/eventos`);
      const data = await res.json();
      setEventos(Array.isArray(data) ? data : []);
    } catch {}
    finally { setLoadingList(false); }
  };

  useEffect(() => { fetchEventos(); }, [viewState]);

  // ── Subir imagen al servidor ─────────────────────────────────────────────────
  // Cronograma: se eligen varias imágenes de la galería a la vez (p. ej. una por día o jornada).
  const handlePickCronograma = async () => {
    const perm = await permisoGaleria();
    if (!perm.granted) {
      show({ type: 'warning', title: 'Permiso requerido', message: 'Necesitamos acceso a tus fotos.' });
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: 'images', quality: 0.85, allowsMultipleSelection: true, selectionLimit: 12 });
    if (result.canceled || !result.assets.length) return;
    setUploadingField('imagenesCronograma');
    const subidas: string[] = [];
    try {
      for (const asset of result.assets) {
        const fd = new FormData();
        fd.append('file', { uri: asset.uri, name: 'image.jpg', type: 'image/jpeg' } as any);
        const res = await fetch(`${API_URL}/admin/imagenes/upload`, { method: 'POST', body: fd });
        const data = await res.json();
        if (!data.url) throw new Error('Sin URL');
        subidas.push(data.url);
      }
    } catch {
      show({ type: 'error', title: 'Error', message: 'No se pudieron subir todas las imágenes.' });
    } finally {
      if (subidas.length) setFormData((prev) => ({ ...prev, imagenesCronograma: [...prev.imagenesCronograma, ...subidas].slice(0, 12) }));
      setUploadingField(null);
    }
  };
  const moverCronograma = (i: number, d: number) => setFormData((prev) => {
    const l = [...prev.imagenesCronograma]; const j = i + d;
    if (j < 0 || j >= l.length) return prev;
    [l[i], l[j]] = [l[j], l[i]];
    return { ...prev, imagenesCronograma: l };
  });
  const quitarCronograma = (i: number) => setFormData((prev) => ({ ...prev, imagenesCronograma: prev.imagenesCronograma.filter((_, j) => j !== i) }));

  const handlePickImage = async (fieldKey: string, qrIndex?: number) => {
    const perm = await permisoGaleria();
    if (!perm.granted) {
      show({ type: 'warning', title: 'Permiso requerido', message: 'Necesitamos acceso a tus fotos.' });
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: 'images', quality: 0.85 });
    if (result.canceled || !result.assets[0]) return;

    const uri = result.assets[0].uri;
    const uploadKey = qrIndex !== undefined ? `${fieldKey}-${qrIndex}` : fieldKey;
    setUploadingField(uploadKey);
    try {
      const fd = new FormData();
      fd.append('file', { uri, name: 'image.jpg', type: 'image/jpeg' } as any);
      const res = await fetch(`${API_URL}/admin/imagenes/upload`, { method: 'POST', body: fd });
      const data = await res.json();
      if (!data.url) throw new Error('Sin URL');

      if (fieldKey === 'urlQR' && qrIndex !== undefined) {
        setReglasQR((prev) => prev.map((r, i) => i === qrIndex ? { ...r, urlQR: data.url } : r));
        limpiarError('reglasQR');
      } else {
        setFormData((prev) => ({ ...prev, [fieldKey]: data.url }));
        limpiarError(fieldKey);
      }
    } catch {
      show({ type: 'error', title: 'Error', message: 'No se pudo subir la imagen.' });
    } finally {
      setUploadingField(null);
    }
  };

  // ── Acciones lista ───────────────────────────────────────────────────────────
  const handleSetPrincipal = (id: number, nombre: string) => {
    show({
      type: 'confirm',
      title: 'Cambiar evento principal',
      message: `¿Deseas establecer "${nombre}" como el evento principal? Esto cambiará el evento activo de todo el sistema.`,
      confirmText: 'Sí, cambiar',
      cancelText: 'Cancelar',
      onConfirm: async () => {
        try {
          const res = await fetch(`${API_URL}/admin/eventos/${id}/set-principal`, { method: 'PUT' });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) throw new Error(data?.message || 'No se pudo cambiar a principal.');
          fetchEventos();
          show({ type: 'success', title: '¡Listo!', message: `"${nombre}" es ahora el evento principal.` });
        } catch (error: any) {
          show({ type: 'error', title: 'No se puede activar', message: error.message || 'No se pudo cambiar a principal.' });
        }
      },
    });
  };

  const handleDelete = (id: number, esPrincipal: number) => {
    if (esPrincipal === 1) {
      show({ type: 'warning', title: 'Acción no permitida', message: 'No puedes eliminar el evento principal. Nombra a otro como principal primero.' });
      return;
    }
    show({
      type: 'confirm',
      title: 'Eliminar evento',
      message: '¿Seguro que deseas eliminar este evento? Esta acción no se puede deshacer.',
      confirmText: 'Eliminar',
      cancelText: 'Cancelar',
      onConfirm: async () => {
        try {
          await fetch(`${API_URL}/admin/eventos/${id}`, { method: 'DELETE' });
          fetchEventos();
        } catch {
          show({ type: 'error', title: 'Error', message: 'No se pudo eliminar el evento.' });
        }
      },
    });
  };

  // ── Abrir formulario ─────────────────────────────────────────────────────────
  const openForm = async (id: number | 'nuevo') => {
    setEditingId(id);
    setViewState('formulario');
    if (id === 'nuevo') {
      setFormData({
        id: 0, nombre: '', edicion: '', descripcion: '', fechaInicioEvento: '', fechaFinEvento: '', horaInicioEvento: '08:00', horaFinEvento: '18:00',
        fechaInicioInscripciones: '', fechaFinInscripciones: '', horaInicioInscripciones: '08:00', horaFinInscripciones: '18:00',
        duracionReunion: '20', tiempoEntreReuniones: '5', cantidadTotalMesasEvento: '50',
        capacidadPersonasPorMesa: '4', maxParticipantesPorEmpresa: '5',
        montoBaseIncripcionBolivianos: '500',
        cantidadParticipantesIncluidos: '2', costoParticipanteExtra: '100',
        urlImagenMapaRecinto: '', urlImagenCronogramaCharlas: '', imagenesCronograma: [], urlLogoEvento: '', urlLogoForo: '',
        sobreElEvento: '', urlVideoEvento: '', pilaresEvento: '',
        correoContacto: '', telefonoContacto: '',
        enlaceFacebook: '', enlaceInstagram: '', enlaceLinkedIn: '', enlaceTiktok: '',
        paisEvento: '', ciudadEvento: '',
      });
      setReglasQR([{ rangoDesde: '1', rangoHasta: '2', monto: '500', urlQR: '' }]);
      setHorariosReunion([]);
      setErrores({});
      return;
    }
    setLoadingForm(true);
    setErrores({});
    try {
      const res = await fetch(`${API_URL}/admin/eventos/${id}`);
      const data = await res.json();
      if (data?.id) {
        const inicioEvento = new Date(data.fechaInicioEvento);
        const finEvento = new Date(data.fechaFinEvento);
        const legado = inicioEvento.getUTCHours() === 0 && inicioEvento.getUTCMinutes() === 0 && finEvento.getUTCHours() === 0 && finEvento.getTime() - inicioEvento.getTime() === 86400000;
        const fechaLocal = (valor: string) => new Date(valor).toLocaleDateString('en-CA', { timeZone: 'America/La_Paz' });
        const horaLocal = (valor: string) => new Date(valor).toLocaleTimeString('en-GB', { timeZone: 'America/La_Paz', hour: '2-digit', minute: '2-digit' });
        const inicioInscripciones = data.fechaInicioSolicitudes || data.fechaInicioEvento;
        const finInscripciones = data.fechaFinSolicitudes || data.fechaFinEvento;
        setFormData({
          id: data.id,
          nombre: data.nombre || '', edicion: data.edicion || '', descripcion: data.descripcion || '',
          fechaInicioEvento: legado ? data.fechaInicioEvento.substring(0, 10) : fechaLocal(data.fechaInicioEvento),
          fechaFinEvento: legado ? data.fechaInicioEvento.substring(0, 10) : fechaLocal(data.fechaFinEvento),
          horaInicioEvento: legado ? '08:00' : inicioEvento.toLocaleTimeString('en-GB', { timeZone: 'America/La_Paz', hour: '2-digit', minute: '2-digit' }),
          horaFinEvento: legado ? '18:00' : finEvento.toLocaleTimeString('en-GB', { timeZone: 'America/La_Paz', hour: '2-digit', minute: '2-digit' }),
          fechaInicioInscripciones: fechaLocal(inicioInscripciones),
          fechaFinInscripciones: fechaLocal(finInscripciones),
          horaInicioInscripciones: horaLocal(inicioInscripciones),
          horaFinInscripciones: horaLocal(finInscripciones),
          duracionReunion: String(data.duracionReunion || 20),
          tiempoEntreReuniones: String(data.tiempoEntreReuniones ?? 5),
          cantidadTotalMesasEvento: String(data.cantidadTotalMesasEvento || 50),
          capacidadPersonasPorMesa: String(data.capacidadPersonasPorMesa || 4),
          maxParticipantesPorEmpresa: String(data.maxParticipantesPorEmpresa || 5),
          montoBaseIncripcionBolivianos: String(data.montoBaseIncripcionBolivianos || 500),
          cantidadParticipantesIncluidos: String(data.cantidadParticipantesIncluidos || 2),
          costoParticipanteExtra: String(data.costoParticipanteExtra ?? 100),
          urlImagenMapaRecinto: data.urlImagenMapaRecinto || '',
          urlImagenCronogramaCharlas: data.urlImagenCronogramaCharlas || '',
          imagenesCronograma: Array.isArray(data.imagenesCronograma) ? data.imagenesCronograma : [],
          urlLogoEvento: data.urlLogoEvento || '',
          urlLogoForo: data.urlLogoForo || '',
          sobreElEvento: data.sobreElEvento || '',
          urlVideoEvento: data.urlVideoEvento || '',
          pilaresEvento: data.pilaresEvento || '',
          correoContacto: data.correoContacto || '',
          telefonoContacto: data.telefonoContacto || '',
          enlaceFacebook: data.enlaceFacebook || '',
          enlaceInstagram: data.enlaceInstagram || '',
          enlaceLinkedIn: data.enlaceLinkedIn || '',
          enlaceTiktok: data.enlaceTiktok || '',
          paisEvento: data.paisEvento || '',
          ciudadEvento: data.ciudadEvento || '',
        });
        if (data.eventoreglaqr?.length > 0) {
          setReglasQR(data.eventoreglaqr.map((r: any) => ({
            rangoDesde: String(r.rangoDesde), rangoHasta: String(r.rangoHasta),
            monto: String(r.monto), urlQR: r.urlQR || '',
          })));
        }
        try {
          const guardados = JSON.parse(data.horariosReunionJson || '[]');
          setHorariosReunion(Array.isArray(guardados) ? guardados : []);
        } catch { setHorariosReunion([]); }
      }
    } catch {}
    finally { setLoadingForm(false); }
  };

  const handleChange = (name: string, value: string) => {
    limpiarError(name, CAMPO_VALIDADO[name] ?? name);
    setFormData((prev) => ({ ...prev, [name]: value }));
  };

  const handleQRChange = (index: number, field: string, value: string) => {
    limpiarError('reglasQR');
    setReglasQR((prev) => prev.map((r, i) => i === index ? { ...r, [field]: value } : r));
  };

  const addRule = () => {
    if (!(Number(formData.costoParticipanteExtra) > 0)) {
      show({ type: 'warning', title: 'Falta el precio', message: 'Configura primero el precio por participante adicional para habilitar los QR de pago adicional.' });
      return;
    }
    setReglasQR((prev) => [...prev, { rangoDesde: '1', rangoHasta: '1', monto: '0', urlQR: '' }]);
  };

  const removeRule = (index: number) => {
    if (reglasQR.length <= 1) {
      show({ type: 'warning', title: 'Regla requerida', message: 'Debe existir al menos una regla QR de pago.' });
      return;
    }
    setReglasQR((prev) => prev.filter((_, i) => i !== index));
  };

  const rangosDia = (fecha: string) => horariosReunion.find((d) => d.fecha === fecha)?.rangos || [{ desde: formData.horaInicioEvento, hasta: formData.horaFinEvento }];
  const actualizarRangosDia = (fecha: string, rangos: Array<{ desde: string; hasta: string }>) =>
    (limpiarError('horariosReunion'), setHorariosReunion((actuales) => {
      const existe = actuales.some((d) => d.fecha === fecha);
      return existe ? actuales.map((d) => d.fecha === fecha ? { ...d, rangos } : d) : [...actuales, { fecha, rangos }];
    }));
  const copiarPrimerHorario = () => {
    const fechas = fechasEntre(formData.fechaInicioEvento, formData.fechaFinEvento);
    if (!fechas.length) return;
    const primero = rangosDia(fechas[0]).map((r) => ({ ...r }));
    setHorariosReunion(fechas.map((fecha) => ({ fecha, rangos: primero.map((r) => ({ ...r })) })));
    show({ type: 'success', title: 'Horario copiado', message: 'Puedes ajustar cada día por separado.' });
  };

  // ── Guardar ──────────────────────────────────────────────────────────────────
  const handleSave = async () => {
    if (guardandoRef.current) return;
    const fechaHora = (fecha: string, hora: string) =>
      /^\d{4}-\d{2}-\d{2}$/.test(fecha) && /^\d{2}:\d{2}$/.test(hora) ? new Date(`${fecha}T${hora}:00-04:00`) : null;
    const fechas = fechasEntre(formData.fechaInicioEvento, formData.fechaFinEvento);
    const horariosNormalizados = fechas.map((fecha) => horariosReunion.find((d) => d.fecha === fecha) || {
      fecha, rangos: [{ desde: formData.horaInicioEvento, hasta: formData.horaFinEvento }],
    });
    const qrActivo = Number(formData.costoParticipanteExtra) > 0;
    const lista = validarEvento({
      ...formData,
      inicioEvento: fechaHora(formData.fechaInicioEvento, formData.horaInicioEvento),
      finEvento: fechaHora(formData.fechaFinEvento, formData.horaFinEvento),
      inicioInscripciones: fechaHora(formData.fechaInicioInscripciones, formData.horaInicioInscripciones),
      finInscripciones: fechaHora(formData.fechaFinInscripciones, formData.horaFinInscripciones),
      horarios: fechas.length ? horariosNormalizados : null,
      reglasQR: qrActivo ? reglasQR.map((r) => ({ cupos: r.rangoDesde, urlQR: r.urlQR })) : [],
    }, { esNuevo: editingId === 'nuevo' });
    if (lista.length) { mostrarErrores(lista); return; }
    setErrores({});
    guardandoRef.current = true;
    setSaving(true);
    const orNull = (v: string) => (v === '' ? null : v);
    const payload: any = {
      nombre: formData.nombre, edicion: formData.edicion || '',
      descripcion: orNull(formData.descripcion),
      fechaInicioEvento: `${formData.fechaInicioEvento}T${formData.horaInicioEvento}:00-04:00`,
      fechaFinEvento: `${formData.fechaFinEvento}T${formData.horaFinEvento}:00-04:00`,
      fechaInicioSolicitudes: `${formData.fechaInicioInscripciones}T${formData.horaInicioInscripciones}:00-04:00`,
      fechaFinSolicitudes: `${formData.fechaFinInscripciones}T${formData.horaFinInscripciones}:00-04:00`,
      duracionReunion: Number(formData.duracionReunion),
      tiempoEntreReuniones: Number(formData.tiempoEntreReuniones),
      horariosReunion: horariosNormalizados,
      cantidadTotalMesasEvento: Number(formData.cantidadTotalMesasEvento),
      capacidadPersonasPorMesa: Number(formData.capacidadPersonasPorMesa),
      maxParticipantesPorEmpresa: Number(formData.maxParticipantesPorEmpresa),
      montoBaseIncripcionBolivianos: Number(formData.montoBaseIncripcionBolivianos),
      cantidadParticipantesIncluidos: Number(formData.cantidadParticipantesIncluidos),
      costoParticipanteExtra: Number(formData.costoParticipanteExtra),
      urlImagenMapaRecinto: orNull(formData.urlImagenMapaRecinto),
      urlImagenCronogramaCharlas: orNull(formData.urlImagenCronogramaCharlas),
      imagenesCronograma: formData.imagenesCronograma,
      urlLogoEvento: orNull(formData.urlLogoEvento),
      urlLogoForo: orNull(formData.urlLogoForo),
      sobreElEvento: orNull(formData.sobreElEvento),
      urlVideoEvento: orNull(formData.urlVideoEvento),
      pilaresEvento: orNull(formData.pilaresEvento),
      correoContacto: orNull(formData.correoContacto),
      telefonoContacto: orNull(formData.telefonoContacto),
      enlaceFacebook: orNull(formData.enlaceFacebook),
      enlaceInstagram: orNull(formData.enlaceInstagram),
      enlaceLinkedIn: orNull(formData.enlaceLinkedIn),
      enlaceTiktok: orNull(formData.enlaceTiktok),
      paisEvento: orNull(formData.paisEvento),
      ciudadEvento: orNull(formData.ciudadEvento),
      // Ya no son "rangos": cada fila es un QR para una cantidad exacta de
      // cupos adicionales (rangoDesde === rangoHasta), precio calculado solo
      // a partir de costoParticipanteExtra.
      reglasQR: (Number(formData.costoParticipanteExtra) > 0 ? reglasQR : []).map((r) => ({
        rangoDesde: Number(r.rangoDesde), rangoHasta: Number(r.rangoDesde),
        monto: Number(r.rangoDesde) * Number(formData.costoParticipanteExtra || 0), urlQR: r.urlQR || '',
      })),
    };
    try {
      const url = editingId === 'nuevo' ? `${API_URL}/admin/eventos` : `${API_URL}/admin/eventos/${formData.id}`;
      const method = editingId === 'nuevo' ? 'POST' : 'PUT';
      const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      if (res.ok) {
        const guardado = await res.json().catch(() => ({ id: formData.id }));
        const eventoGuardadoId = Number(guardado?.id || formData.id);
        const paquetesRes = eventoGuardadoId ? await fetch(`${API_URL}/admin/paquetes?eventoId=${eventoGuardadoId}`) : null;
        const paquetes = paquetesRes?.ok ? await paquetesRes.json() : [];
        if (!Array.isArray(paquetes) || paquetes.length === 0) {
          show({ type: 'success', title: 'Evento configurado', message: 'El evento se guardó, pero necesita al menos un paquete antes de activarse como principal.', onConfirm: () => navigation.navigate('Paquetes', { eventoId: eventoGuardadoId }) });
        } else {
          show({ type: 'success', title: 'Evento actualizado', message: 'Los cambios se guardaron correctamente.', onConfirm: () => setViewState('lista') });
        }
      } else {
        const errorData = await res.json().catch(() => null);
        if (Array.isArray(errorData?.errores) && errorData.errores.length) mostrarErrores(errorData.errores);
        else show({ type: 'error', title: 'Error al guardar', message: errorData?.message || 'Error desconocido.' });
      }
    } catch {
      show({ type: 'error', title: 'Sin conexión', message: 'No se pudo conectar con el servidor.' });
    } finally {
      setSaving(false); guardandoRef.current = false; }
  };

  const paisList = Object.keys(SOUTH_AMERICA);
  const ciudadList = formData.paisEvento ? (SOUTH_AMERICA[formData.paisEvento] ?? []) : [];

  const pickerItems = pickerField === 'pais' ? paisList : ciudadList;
  const pickerSelected = pickerField === 'pais' ? formData.paisEvento : formData.ciudadEvento;

  const pickerModal = (
    <Modal visible={!!pickerField} transparent animationType="slide" onRequestClose={() => setPickerField(null)}>
      <TouchableOpacity
        style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', justifyContent: 'flex-end' }}
        activeOpacity={1}
        onPress={() => setPickerField(null)}
      >
        <View style={{ backgroundColor: '#fff', borderTopLeftRadius: 20, borderTopRightRadius: 20, maxHeight: '70%' }}>
          <View style={{ padding: 16, borderBottomWidth: 1, borderColor: '#f1f5f9', flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <Text style={{ fontSize: 16, fontWeight: '700', color: '#0f172a' }}>
              {pickerField === 'pais' ? 'Seleccionar país' : 'Seleccionar ciudad'}
            </Text>
            <TouchableOpacity onPress={() => setPickerField(null)}>
              <Text style={{ fontSize: 13, color: GREEN, fontWeight: '700' }}>Cerrar</Text>
            </TouchableOpacity>
          </View>
          <ScrollView automaticallyAdjustKeyboardInsets keyboardShouldPersistTaps="handled">
            {pickerItems.map(item => (
              <TouchableOpacity
                key={item}
                onPress={() => {
                  if (pickerField === 'pais') {
                    setFormData(prev => ({ ...prev, paisEvento: item, ciudadEvento: '' }));
                  } else {
                    setFormData(prev => ({ ...prev, ciudadEvento: item }));
                  }
                  setPickerField(null);
                }}
                style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 20, paddingVertical: 14, borderBottomWidth: 1, borderColor: '#f8fafc' }}
              >
                <Text style={{ fontSize: 14, color: '#111827' }}>{item}</Text>
                {pickerSelected === item && <Text style={{ color: GREEN, fontWeight: '700' }}>✓</Text>}
              </TouchableOpacity>
            ))}
          </ScrollView>
        </View>
      </TouchableOpacity>
    </Modal>
  );

  const imagePreviewModal = (
    <Modal visible={!!previewUrl} transparent animationType="fade" onRequestClose={() => setPreviewUrl(null)}>
      <TouchableOpacity
        style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.88)', alignItems: 'center', justifyContent: 'center' }}
        activeOpacity={1}
        onPress={() => setPreviewUrl(null)}
      >
        {previewUrl && (
          <Image
            source={{ uri: previewUrl }}
            style={{ width: '92%', height: '70%' }}
            resizeMode="contain"
          />
        )}
      </TouchableOpacity>
    </Modal>
  );

  // ── VISTA LISTA ──────────────────────────────────────────────────────────────
  if (viewState === 'lista') {
    const eventosFiltrados = eventos.filter((evento) => {
      if (filtroEstado === 'PRINCIPAL' && evento.esPrincipal !== 1) return false;
      if (filtroEstado === 'NO_PRINCIPAL' && evento.esPrincipal === 1) return false;
      if (!busqueda.trim()) return true;
      const q = busqueda.trim().toLowerCase();
      return evento.nombre?.toLowerCase().includes(q) || evento.edicion?.toLowerCase().includes(q);
    });
    return (
      <>
      {modal}
      {pickerModal}
      {imagePreviewModal}
      <SafeAreaView className="flex-1 bg-[#F9FAFB]" edges={['top']}>
        <ScrollView keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets className="flex-1 p-4" showsVerticalScrollIndicator={false}>
          <View className="mb-6 mt-2 flex-row justify-between items-center">
            <View>
              <Text className="text-2xl font-bold text-gray-900">Eventos</Text>
              <Text className="text-sm text-gray-500 mt-1">Define la Rueda principal</Text>
            </View>
            <TouchableOpacity onPress={() => openForm('nuevo')} className="px-4 py-2.5 rounded-lg flex-row items-center" style={{ backgroundColor: GREEN }}>
              <Plus color="#fff" size={16} />
              <Text className="text-white font-bold ml-2">Crear</Text>
            </TouchableOpacity>
          </View>

          {!loadingList && eventos.length > 0 && (
            <View className="mb-4">
              <View className="flex-row items-center bg-white border border-gray-200 rounded-lg px-3 mb-2">
                <Search color="#9ca3af" size={16} />
                <TextInput
                  value={busqueda} onChangeText={setBusqueda}
                  placeholder="Buscar evento por nombre o edición..."
                  className="flex-1 py-2.5 px-2 text-sm text-gray-900"
                  placeholderTextColor="#9ca3af"
                />
                {!!busqueda && (
                  <TouchableOpacity onPress={() => setBusqueda('')}>
                    <X color="#9ca3af" size={16} />
                  </TouchableOpacity>
                )}
              </View>
              <View className="flex-row gap-2">
                {([['TODOS', 'Todos'], ['PRINCIPAL', 'Principal'], ['NO_PRINCIPAL', 'No principal']] as const).map(([value, label]) => (
                  <TouchableOpacity
                    key={value} onPress={() => setFiltroEstado(value)}
                    className="px-3 py-2 rounded-lg border"
                    style={{ backgroundColor: filtroEstado === value ? GREEN : '#fff', borderColor: filtroEstado === value ? GREEN : '#e5e7eb' }}
                  >
                    <Text style={{ fontSize: 11, fontWeight: '700', color: filtroEstado === value ? '#fff' : '#4b5563' }}>{label}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>
          )}

          {loadingList ? (
            <ActivityIndicator size="large" color={GREEN} className="mt-10" />
          ) : eventos.length === 0 ? (
            <View className="items-center py-10">
              <CalendarCheck color="#d1d5db" size={48} />
              <Text className="text-lg font-medium text-gray-900 mt-4">Vacío</Text>
              <Text className="text-sm text-gray-500 text-center mt-1">Presiona "Crear" para añadir tu primer evento</Text>
            </View>
          ) : eventosFiltrados.length === 0 ? (
            <View className="items-center py-10">
              <CalendarCheck color="#d1d5db" size={48} />
              <Text className="text-lg font-medium text-gray-900 mt-4">Sin resultados</Text>
              <Text className="text-sm text-gray-500 text-center mt-1">Prueba con otro nombre o cambia el filtro de estado.</Text>
            </View>
          ) : (
            eventosFiltrados.map((evento) => (
              <View key={evento.id} className={`bg-white rounded-xl shadow-sm border p-5 mb-4 ${evento.esPrincipal === 1 ? 'border-[#449D3A]' : 'border-gray-100'}`}>
                {evento.esPrincipal === 1 && (
                  <View className="absolute top-0 right-0 px-2 py-1 rounded-bl-lg rounded-tr-xl flex-row items-center" style={{ backgroundColor: GREEN }}>
                    <Star color="#fff" size={10} fill="#fff" />
                    <Text className="text-white text-[9px] font-bold ml-1">PRINCIPAL</Text>
                  </View>
                )}
                <View className="flex-row items-start gap-3 mb-3">
                  {evento.urlLogoEvento ? (
                    <TouchableOpacity onPress={() => setPreviewUrl(evento.urlLogoEvento)} activeOpacity={0.85}>
                      <View className="w-14 h-14 rounded-xl overflow-hidden border border-gray-200 shrink-0">
                        <Image source={{ uri: evento.urlLogoEvento }} style={{ width: '100%', height: '100%' }} resizeMode="contain" />
                      </View>
                    </TouchableOpacity>
                  ) : (
                    <View className={`p-3 rounded-lg shrink-0 ${evento.esPrincipal === 1 ? 'bg-[#f4f7ee]' : 'bg-gray-50'}`}>
                      <CalendarCheck color={evento.esPrincipal === 1 ? GREEN : '#9ca3af'} size={24} />
                    </View>
                  )}
                  <View className="flex-1 pr-6">
                    <Text className="text-lg font-bold text-gray-900">{evento.nombre}</Text>
                    <Text className="text-xs text-gray-500 mt-0.5">{evento.edicion ? `Edición: ${evento.edicion}` : 'Sin edición'}</Text>
                  </View>
                </View>
                <View className="flex-row items-center bg-gray-50 p-2.5 rounded-lg mb-4">
                  <Calendar color="#9ca3af" size={14} />
                  <Text className="text-xs text-gray-600 font-medium ml-2">
                    {fmtDate(evento.fechaInicioEvento)} - {fmtDate(evento.fechaFinEvento)}
                  </Text>
                </View>
                <View className="flex-row flex-wrap justify-between gap-y-2 gap-x-2">
                  {evento.esPrincipal === 0 && (
                    <TouchableOpacity onPress={() => handleSetPrincipal(evento.id, evento.nombre)}
                      className="flex-1 bg-white border border-[#d3e5b5] py-2.5 rounded-lg flex-row items-center justify-center min-w-[45%]">
                      <Star color={GREEN} size={14} />
                      <Text className="font-bold text-xs ml-1.5" style={{ color: GREEN }}>+ Principal</Text>
                    </TouchableOpacity>
                  )}
                  <TouchableOpacity onPress={() => openForm(evento.id)}
                    className={`bg-gray-50 py-2.5 rounded-lg flex-row items-center justify-center ${evento.esPrincipal === 1 ? 'flex-1' : 'flex-1 min-w-[45%]'}`}>
                    <Edit2 color="#374151" size={14} />
                    <Text className="text-gray-700 font-bold text-xs ml-1.5">Editar</Text>
                  </TouchableOpacity>
                  {evento.esPrincipal === 0 && (
                    <TouchableOpacity onPress={() => handleDelete(evento.id, evento.esPrincipal)}
                      className="bg-red-50 py-2.5 px-3 rounded-lg flex-row items-center justify-center">
                      <Trash2 color="#ef4444" size={14} />
                    </TouchableOpacity>
                  )}
                </View>
              </View>
            ))
          )}
        </ScrollView>
      </SafeAreaView>
      </>
    );
  }

  // ── CARGANDO FORMULARIO ──────────────────────────────────────────────────────
  if (loadingForm) {
    return (
      <>{modal}<View className="flex-1 justify-center items-center bg-[#F9FAFB]"><ActivityIndicator size="large" color={GREEN} /></View></>
    );
  }

  // ── VISTA FORMULARIO ─────────────────────────────────────────────────────────
  const qrHabilitado = Number(formData.costoParticipanteExtra) > 0;

  return (
    <>
    {modal}
    {pickerModal}
    {imagePreviewModal}
    <SafeAreaView className="flex-1 bg-[#F9FAFB]" edges={['top']}>
      <View className="px-4 py-3 border-b border-gray-100 flex-row items-center bg-white shadow-sm z-10">
        <TouchableOpacity onPress={() => setViewState('lista')} className="p-2 -ml-2">
          <ChevronLeft color="#374151" size={24} />
        </TouchableOpacity>
        <Text className="font-bold text-lg text-gray-900 ml-2">
          {editingId === 'nuevo' ? 'Nuevo Evento' : 'Editar Evento'}
        </Text>
      </View>

      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={{ flex: 1 }}>
      <ScrollView keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets className="flex-1 p-4" showsVerticalScrollIndicator={false}>

        {/* ── Información General ── */}
        <View className="bg-white rounded-xl shadow-sm border border-gray-100 p-5 mb-5 mt-2">
          <View className="flex-row items-center gap-2 mb-4 border-b border-gray-100 pb-3">
            <Info color={GREEN} size={20} />
            <Text className="text-base font-bold text-gray-900 ml-1">Información General</Text>
          </View>

          <Text className="text-xs font-bold text-gray-700 mb-2">Nombre del evento *</Text>
          <TextInput value={formData.nombre} onChangeText={(t) => handleChange('nombre', t)} maxLength={LIM.nombre.max}
            className="bg-[#FAFAFA] border border-gray-200 rounded-lg px-4 py-3 text-sm mb-4" style={errStyle('nombre')} placeholder="Requerido" />
          <Err campo="nombre" pegado />

          <Text className="text-xs font-bold text-gray-700 mb-2">Edición *</Text>
          <TextInput value={formData.edicion} onChangeText={(t) => handleChange('edicion', t)} maxLength={LIM.edicion.max}
            className="bg-[#FAFAFA] border border-gray-200 rounded-lg px-4 py-3 text-sm mb-4" style={errStyle('edicion')} placeholder="Ej. 2026 o 1.ª edición" />
          <Err campo="edicion" pegado />

          <Text className="text-xs font-bold text-gray-700 mb-2">Descripción (opcional, mín. {LIM.descripcion.min})  {formData.descripcion.length}/{LIM.descripcion.max}</Text>
          <TextInput value={formData.descripcion} onChangeText={(t) => handleChange('descripcion', t)} maxLength={LIM.descripcion.max}
            multiline textAlignVertical="top"
            className="bg-[#FAFAFA] border border-gray-200 rounded-lg px-4 py-3 text-sm mb-4 h-24" style={errStyle('descripcion')} placeholder="Historia o detalles" />
          <Err campo="descripcion" pegado />

          <View className="flex-row gap-3 mb-4">
            <View className="flex-1">
              <Text className="text-xs font-bold text-gray-700 mb-2">Fecha inicio *</Text>
              <FechaHoraInput modo="date" valor={formData.fechaInicioEvento} onCambiar={(v) => handleChange('fechaInicioEvento', v)} placeholder="Seleccionar fecha" />
            </View>
            <View className="flex-1">
              <Text className="text-xs font-bold text-gray-700 mb-2">Fecha fin *</Text>
              <FechaHoraInput modo="date" valor={formData.fechaFinEvento} onCambiar={(v) => handleChange('fechaFinEvento', v)} placeholder="Seleccionar fecha" />
            </View>
          </View>

          <View className="flex-row gap-3 mb-4">
            <View className="flex-1">
              <Text className="text-xs font-bold text-gray-700 mb-2">Hora inicio *</Text>
              <FechaHoraInput modo="time" valor={formData.horaInicioEvento} onCambiar={(v) => handleChange('horaInicioEvento', v)} placeholder="Seleccionar hora" />
            </View>
            <View className="flex-1">
              <Text className="text-xs font-bold text-gray-700 mb-2">Hora fin *</Text>
              <FechaHoraInput modo="time" valor={formData.horaFinEvento} onCambiar={(v) => handleChange('horaFinEvento', v)} placeholder="Seleccionar hora" />
            </View>
          </View>
          <Err campo="fechaInicioEvento" pegado />
          <Err campo="fechaFinEvento" pegado />

          <View className="bg-green-50 border border-green-200 rounded-xl p-3 mb-4">
            <Text className="text-xs font-bold text-green-800">Período de inscripciones y reuniones</Text>
            <Text className="text-[11px] text-green-700 mt-1">Controla el registro de empresas y los días disponibles en la logística de reuniones.</Text>
          </View>
          <View className="flex-row gap-3 mb-3">
            <View className="flex-1">
              <Text className="text-[11px] font-bold text-gray-700 mb-2">Inicio inscripciones *</Text>
              <FechaHoraInput modo="date" valor={formData.fechaInicioInscripciones} onCambiar={(v) => handleChange('fechaInicioInscripciones', v)} placeholder="Seleccionar fecha" />
            </View>
            <View className="w-24">
              <Text className="text-[11px] font-bold text-gray-700 mb-2">Hora (24 h)</Text>
              <FechaHoraInput modo="time" valor={formData.horaInicioInscripciones} onCambiar={(v) => handleChange('horaInicioInscripciones', v)} placeholder="Hora" />
            </View>
          </View>
          {errores.fechaInicioSolicitudes ? <View style={{ marginTop: -4, marginBottom: 8 }}><Err campo="fechaInicioSolicitudes" /></View> : null}
          <View className="flex-row gap-3 mb-4">
            <View className="flex-1">
              <Text className="text-[11px] font-bold text-gray-700 mb-2">Límite para inscribirse *</Text>
              <FechaHoraInput modo="date" valor={formData.fechaFinInscripciones} onCambiar={(v) => handleChange('fechaFinInscripciones', v)} placeholder="Seleccionar fecha" />
            </View>
            <View className="w-24">
              <Text className="text-[11px] font-bold text-gray-700 mb-2">Hora (24 h)</Text>
              <FechaHoraInput modo="time" valor={formData.horaFinInscripciones} onCambiar={(v) => handleChange('horaFinInscripciones', v)} placeholder="Hora" />
            </View>
          </View>
          <Err campo="fechaFinSolicitudes" pegado />

          {/* País y Ciudad */}
          <View className="flex-row gap-3 mb-4">
            <View className="flex-1">
              <Text className="text-xs font-bold text-gray-700 mb-2">País</Text>
              <TouchableOpacity
                onPress={() => setPickerField('pais')}
                className="bg-[#FAFAFA] border border-gray-200 rounded-lg px-4 py-3 flex-row justify-between items-center"
                style={errStyle('paisEvento')}
              >
                <Text style={{ fontSize: 14, color: formData.paisEvento ? '#0f172a' : '#9ca3af' }}>
                  {formData.paisEvento || 'Seleccionar'}
                </Text>
                <Text style={{ color: '#9ca3af', fontSize: 12 }}>▼</Text>
              </TouchableOpacity>
              <Err campo="paisEvento" />
            </View>
            <View className="flex-1">
              <Text className="text-xs font-bold text-gray-700 mb-2">Ciudad{formData.paisEvento ? ' *' : ''}</Text>
              <TouchableOpacity
                onPress={() => formData.paisEvento ? setPickerField('ciudad') : null}
                className="bg-[#FAFAFA] border border-gray-200 rounded-lg px-4 py-3 flex-row justify-between items-center"
                style={{ opacity: formData.paisEvento ? 1 : 0.5, ...(errStyle('ciudadEvento') ?? {}) }}
              >
                <Text style={{ fontSize: 14, color: formData.ciudadEvento ? '#0f172a' : '#9ca3af' }}>
                  {formData.ciudadEvento || (formData.paisEvento ? 'Seleccionar' : 'País primero')}
                </Text>
                <Text style={{ color: '#9ca3af', fontSize: 12 }}>▼</Text>
              </TouchableOpacity>
              <Err campo="ciudadEvento" />
            </View>
          </View>

          {/* Imágenes */}
          <View className="border-t border-gray-100 pt-4">
            <View className="flex-row items-center gap-2 mb-3">
              <ImageIcon color={GREEN} size={16} />
              <Text className="text-sm font-bold text-gray-800">Imágenes del Evento</Text>
            </View>
            <ImageField label="Mapa del Recinto" value={formData.urlImagenMapaRecinto}
              fieldKey="urlImagenMapaRecinto" uploading={uploadingField} onPick={handlePickImage} onPreview={setPreviewUrl} />
            <Err campo="urlImagenMapaRecinto" pegado />
            <View style={{ marginTop: 4 }}>
              <Text className="text-sm font-semibold text-gray-700 mb-2">Cronograma de Charlas ({formData.imagenesCronograma.length}/{LIM.imagenesCronograma} imágenes)</Text>
              <TouchableOpacity onPress={handlePickCronograma} disabled={uploadingField === 'imagenesCronograma'} activeOpacity={0.8}
                style={{ borderWidth: 1, borderColor: GREEN, borderRadius: 10, paddingVertical: 10, alignItems: 'center', opacity: uploadingField === 'imagenesCronograma' ? 0.5 : 1 }}>
                <Text style={{ color: GREEN, fontWeight: '700' }}>{uploadingField === 'imagenesCronograma' ? 'Subiendo…' : 'Subir imágenes'}</Text>
              </TouchableOpacity>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
                {formData.imagenesCronograma.map((url, idx) => (
                  <View key={url + idx} style={{ width: 92 }}>
                    <TouchableOpacity onPress={() => setPreviewUrl(url)} activeOpacity={0.8}>
                      <Image source={{ uri: url }} style={{ width: 92, height: 118, borderRadius: 8, borderWidth: 1, borderColor: '#e5e7eb', backgroundColor: '#fff' }} resizeMode="contain" />
                    </TouchableOpacity>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 4 }}>
                      <TouchableOpacity onPress={() => moverCronograma(idx, -1)} disabled={idx === 0} hitSlop={6}><Text style={{ opacity: idx === 0 ? 0.3 : 1 }}>◀</Text></TouchableOpacity>
                      <TouchableOpacity onPress={() => quitarCronograma(idx)} hitSlop={6}><Text style={{ color: '#dc2626' }}>✕</Text></TouchableOpacity>
                      <TouchableOpacity onPress={() => moverCronograma(idx, 1)} disabled={idx === formData.imagenesCronograma.length - 1} hitSlop={6}><Text style={{ opacity: idx === formData.imagenesCronograma.length - 1 ? 0.3 : 1 }}>▶</Text></TouchableOpacity>
                    </View>
                  </View>
                ))}
              </View>
              <Err campo="imagenesCronograma" />
            </View>
          </View>
        </View>

        {/* ── Información Pública ── */}
        <View className="bg-white rounded-xl shadow-sm border border-gray-100 p-5 mb-5">
          <View className="flex-row items-center gap-2 mb-4 border-b border-gray-100 pb-3">
            <Info color={GREEN} size={20} />
            <Text className="text-base font-bold text-gray-900 ml-1">Información Pública</Text>
          </View>

          {/* Logo */}
          <ImageField label="Logo del Evento" value={formData.urlLogoEvento}
            fieldKey="urlLogoEvento" uploading={uploadingField} onPick={handlePickImage} onPreview={setPreviewUrl} />
          <Err campo="urlLogoEvento" pegado />

          {/* Logo del foro: credenciales del foro, su interfaz y su mención en la landing */}
          <ImageField label="Logo del Foro" value={formData.urlLogoForo}
            fieldKey="urlLogoForo" uploading={uploadingField} onPick={handlePickImage} onPreview={setPreviewUrl} />
          <Err campo="urlLogoForo" pegado />

          <Text className="text-xs font-bold text-gray-700 mb-2">Correo de Contacto</Text>
          <TextInput value={formData.correoContacto} onChangeText={(t) => handleChange('correoContacto', t.replace(/\s/g, '').toLowerCase())} autoCapitalize="none"
            keyboardType="email-address" maxLength={LIM.correo}
            className="bg-[#FAFAFA] border border-gray-200 rounded-lg px-4 py-3 text-sm mb-4" style={errStyle('correoContacto')} placeholder="info@ejemplo.com" />
          <Err campo="correoContacto" pegado />

          <Text className="text-xs font-bold text-gray-700 mb-2">Teléfono / WhatsApp</Text>
          <View className="mb-4"><TelefonoInput value={formData.telefonoContacto} onChange={(t) => handleChange('telefonoContacto', t)} /></View>
          <Err campo="telefonoContacto" pegado />

          <Text className="text-xs font-bold text-gray-700 mb-2">Facebook</Text>
          <TextInput value={formData.enlaceFacebook} onChangeText={(t) => handleChange('enlaceFacebook', t.trim())}
            autoCapitalize="none" autoCorrect={false} keyboardType="url" maxLength={LIM.url}
            className="bg-[#FAFAFA] border border-gray-200 rounded-lg px-4 py-3 text-sm mb-4" style={errStyle('enlaceFacebook')} placeholder="https://facebook.com/..." />
          <Err campo="enlaceFacebook" pegado />

          <Text className="text-xs font-bold text-gray-700 mb-2">Instagram</Text>
          <TextInput value={formData.enlaceInstagram} onChangeText={(t) => handleChange('enlaceInstagram', t.trim())}
            autoCapitalize="none" autoCorrect={false} keyboardType="url" maxLength={LIM.url}
            className="bg-[#FAFAFA] border border-gray-200 rounded-lg px-4 py-3 text-sm mb-4" style={errStyle('enlaceInstagram')} placeholder="https://instagram.com/..." />
          <Err campo="enlaceInstagram" pegado />

          <Text className="text-xs font-bold text-gray-700 mb-2">LinkedIn</Text>
          <TextInput value={formData.enlaceLinkedIn} onChangeText={(t) => handleChange('enlaceLinkedIn', t.trim())}
            autoCapitalize="none" autoCorrect={false} keyboardType="url" maxLength={LIM.url}
            className="bg-[#FAFAFA] border border-gray-200 rounded-lg px-4 py-3 text-sm mb-4" style={errStyle('enlaceLinkedIn')} placeholder="https://linkedin.com/company/..." />
          <Err campo="enlaceLinkedIn" pegado />

          <Text className="text-xs font-bold text-gray-700 mb-2">TikTok</Text>
          <TextInput value={formData.enlaceTiktok} onChangeText={(t) => handleChange('enlaceTiktok', t.trim())}
            autoCapitalize="none" autoCorrect={false} keyboardType="url" maxLength={LIM.url}
            className="bg-[#FAFAFA] border border-gray-200 rounded-lg px-4 py-3 text-sm mb-4" style={errStyle('enlaceTiktok')} placeholder="https://tiktok.com/@..." />
          <Err campo="enlaceTiktok" pegado />

          <Text className="text-xs font-bold text-gray-700 mb-2">Video &quot;¿Qué es la rueda?&quot;</Text>
          <TextInput value={formData.urlVideoEvento} onChangeText={(t) => handleChange('urlVideoEvento', t.trim())}
            autoCapitalize="none" autoCorrect={false} keyboardType="url" maxLength={LIM.url}
            className="bg-[#FAFAFA] border border-gray-200 rounded-lg px-4 py-3 text-sm mb-4" style={errStyle('urlVideoEvento')} placeholder="https://youtube.com/..." />
          <Err campo="urlVideoEvento" pegado />

          <Text className="text-xs font-bold text-gray-700 mb-2">Sobre el Evento (opcional, mín. {LIM.sobreElEvento.min})  {formData.sobreElEvento.length}/{LIM.sobreElEvento.max}</Text>
          <TextInput value={formData.sobreElEvento} onChangeText={(t) => handleChange('sobreElEvento', t)} maxLength={LIM.sobreElEvento.max}
            multiline textAlignVertical="top"
            className="bg-[#FAFAFA] border border-gray-200 rounded-lg px-4 py-3 text-sm h-24 mb-4" style={errStyle('sobreElEvento')} placeholder="Historia detallada..." />
          <Err campo="sobreElEvento" pegado />

          <Text className="text-xs font-bold text-gray-700 mb-2">Ejes del evento (uno por línea, máx. {LIM.pilares.maxLineas})</Text>
          <TextInput value={formData.pilaresEvento} onChangeText={(t) => handleChange('pilaresEvento', t)} maxLength={LIM.pilares.maxTotal}
            multiline textAlignVertical="top"
            className="bg-[#FAFAFA] border border-gray-200 rounded-lg px-4 py-3 text-sm h-24" style={errStyle('pilaresEvento')} placeholder={'Articulación Estratégica\nInternacionalización'} />
          <Err campo="pilaresEvento" />
        </View>

        {/* ── Logística ── */}
        <View className="bg-white rounded-xl shadow-sm border border-gray-100 p-5 mb-5">
          <View className="flex-row items-center gap-2 mb-4 border-b border-gray-100 pb-3">
            <LayoutGrid color={GREEN} size={20} />
            <Text className="text-base font-bold text-gray-900 ml-1">Logística de Reuniones</Text>
          </View>
          <View className="bg-blue-50 border border-blue-100 rounded-xl p-3 mb-4">
            <Text className="text-xs text-blue-800">Los días se toman del inicio y fin del evento. Escribe los rangos en formato de 24 horas, por ejemplo 13:00 a 20:00.</Text>
          </View>
          <TouchableOpacity onPress={copiarPrimerHorario} className="self-end border border-green-200 rounded-lg px-3 py-2 mb-3 flex-row items-center">
            <Text style={{ color: GREEN, fontSize: 12, fontWeight: '700' }}>Copiar primer día a todos</Text>
          </TouchableOpacity>
          {fechasEntre(formData.fechaInicioEvento, formData.fechaFinEvento).map((fecha) => {
            const rangos = rangosDia(fecha);
            return <View key={fecha} className="border border-gray-100 rounded-xl p-3 mb-3">
              <Text className="text-sm font-bold text-gray-800 mb-2">{new Date(`${fecha}T12:00:00`).toLocaleDateString('es-BO', { weekday: 'long', day: '2-digit', month: 'long' })}</Text>
              {rangos.map((rango, ri) => <View key={ri} className="flex-row items-center gap-2 mb-2">
                <View className="flex-1"><FechaHoraInput modo="time" valor={rango.desde} onCambiar={(v) => actualizarRangosDia(fecha, rangos.map((r, i) => i === ri ? { ...r, desde: v } : r))} placeholder="Desde" /></View>
                <Text className="text-xs text-gray-500">hasta</Text>
                <View className="flex-1"><FechaHoraInput modo="time" valor={rango.hasta} onCambiar={(v) => actualizarRangosDia(fecha, rangos.map((r, i) => i === ri ? { ...r, hasta: v } : r))} placeholder="Hasta" /></View>
                {rangos.length > 1 && <TouchableOpacity onPress={() => actualizarRangosDia(fecha, rangos.filter((_, i) => i !== ri))}><Trash2 size={16} color="#dc2626" /></TouchableOpacity>}
              </View>)}
              <TouchableOpacity onPress={() => actualizarRangosDia(fecha, [...rangos, { desde: '', hasta: '' }])} className="flex-row items-center gap-1 mt-1"><Plus size={14} color={GREEN} /><Text style={{ color: GREEN, fontSize: 11, fontWeight: '700' }}>Agregar rango</Text></TouchableOpacity>
            </View>;
          })}
          {errores.horariosReunion ? <View style={{ marginBottom: 12, marginTop: -4 }}><Err campo="horariosReunion" /></View> : null}
          <View className="flex-row gap-3 mb-3">
            <View className="flex-1">
              <Text className="text-xs font-bold text-gray-700 mb-2">Total de mesas *</Text>
              <TextInput value={formData.cantidadTotalMesasEvento} onChangeText={(t) => handleChange('cantidadTotalMesasEvento', t.replace(/[^0-9]/g, ''))} maxLength={String(LIM.mesas.max).length}
                keyboardType="number-pad" className="bg-[#FAFAFA] border border-gray-200 rounded-lg px-4 py-3 text-sm" style={errStyle('cantidadTotalMesasEvento')} placeholder={`${LIM.mesas.min}–${LIM.mesas.max}`} />
              <Err campo="cantidadTotalMesasEvento" />
            </View>
            <View className="flex-1">
              <Text className="text-xs font-bold text-gray-700 mb-2">Cap. p/mesa *</Text>
              <TextInput value={formData.capacidadPersonasPorMesa} onChangeText={(t) => handleChange('capacidadPersonasPorMesa', t.replace(/[^0-9]/g, ''))} maxLength={String(LIM.capacidad.max).length}
                keyboardType="number-pad" className="bg-[#FAFAFA] border border-gray-200 rounded-lg px-4 py-3 text-sm" style={errStyle('capacidadPersonasPorMesa')} placeholder={`${LIM.capacidad.min}–${LIM.capacidad.max}`} />
              <Err campo="capacidadPersonasPorMesa" />
            </View>
          </View>
          <View className="flex-row gap-3">
            <View className="flex-1">
              <Text className="text-[11px] font-bold text-gray-700 mb-2">Duración reunión (min) *</Text>
              <TextInput value={formData.duracionReunion} onChangeText={(t) => handleChange('duracionReunion', t.replace(/[^0-9]/g, ''))} maxLength={String(LIM.duracion.max).length}
                keyboardType="number-pad" className="bg-[#FAFAFA] border border-gray-200 rounded-lg px-4 py-3 text-sm" style={errStyle('duracionReunion')} placeholder={`${LIM.duracion.min}–${LIM.duracion.max}`} />
              <Err campo="duracionReunion" />
            </View>
            <View className="flex-1">
              <Text className="text-[11px] font-bold text-gray-700 mb-2">Pausa entre citas (min) *</Text>
              <TextInput value={formData.tiempoEntreReuniones} onChangeText={(t) => handleChange('tiempoEntreReuniones', t.replace(/[^0-9]/g, ''))} maxLength={String(LIM.pausa.max).length}
                keyboardType="number-pad" className="bg-[#FAFAFA] border border-gray-200 rounded-lg px-4 py-3 text-sm" style={errStyle('tiempoEntreReuniones')} placeholder={`${LIM.pausa.min}–${LIM.pausa.max}`} />
              <Err campo="tiempoEntreReuniones" />
            </View>
          </View>
        </View>

        {/* ── Paquetes y cupos adicionales ── */}
        <View className="bg-white rounded-xl shadow-sm border border-gray-100 p-5 mb-5">
          <View className="flex-row items-center gap-2 mb-4 border-b border-gray-100 pb-3">
            <CreditCard color={GREEN} size={20} />
            <Text className="text-base font-bold text-gray-900 ml-1">Inscripción y cupos adicionales</Text>
          </View>
          <View className="bg-green-50 border border-green-200 rounded-xl p-3 mb-4">
            <Text className="text-xs font-bold text-green-800">Los paquetes son el sistema oficial de inscripción.</Text>
            <Text className="text-[11px] text-gray-600 mt-1">Configura precio, credenciales, modalidad y QR desde la sección Paquetes.</Text>
          </View>
          <Text className="text-xs font-bold text-gray-700 mb-2">Precio por participante adicional (Bs.) *</Text>
          <TextInput value={formData.costoParticipanteExtra} onChangeText={(t) => handleChange('costoParticipanteExtra', t.replace(/[^0-9]/g, ''))} maxLength={String(LIM.costoExtra.max).length}
            keyboardType="number-pad" className="bg-[#FAFAFA] border border-gray-200 rounded-lg px-4 py-3 text-sm" style={errStyle('costoParticipanteExtra')} />
          <Err campo="costoParticipanteExtra" />
          <Text className="text-[11px] text-gray-500 mt-2">Se usa únicamente cuando una empresa ya inscrita solicita cupos adicionales.</Text>
        </View>

        {/* ── QR de pago adicional ── */}
        <View className="bg-white rounded-xl shadow-sm border border-gray-100 p-5 mb-5">
          <View className="flex-row justify-between items-center mb-4 border-b border-gray-100 pb-3">
            <View className="flex-row items-center gap-2">
              <QrCode color={GREEN} size={20} />
              <Text className="text-base font-bold text-gray-900 ml-1">QR de pago adicional</Text>
            </View>
            <TouchableOpacity onPress={addRule} className="bg-[#f4f7ee] p-2 rounded-lg border border-[#d3e5b5]" style={{ opacity: qrHabilitado ? 1 : 0.5 }}>
              <Plus color="#4d8321" size={16} />
            </TouchableOpacity>
          </View>

          {errores.reglasQR ? <View style={{ marginBottom: 10 }}><Err campo="reglasQR" /></View> : null}
          {!qrHabilitado && (
            <View className="bg-amber-50 border border-amber-200 rounded-xl p-3 mb-3">
              <Text className="text-xs font-bold text-amber-800">Configura primero el precio por participante adicional (arriba) para habilitar los QR de pago adicional.</Text>
            </View>
          )}

          {reglasQR.map((regla, index) => {
            const cupos = Number(regla.rangoDesde) || 1;
            const precio = cupos * Number(formData.costoParticipanteExtra || 0);
            return (
            <View key={index} className="bg-gray-50 border border-gray-200 rounded-xl p-4 mb-3" style={{ opacity: qrHabilitado ? 1 : 0.5 }}>
              <View className="flex-row justify-between items-center mb-3">
                <Text className="text-xs font-bold text-gray-700">QR #{index + 1}</Text>
                <TouchableOpacity onPress={() => removeRule(index)} disabled={!qrHabilitado} className="bg-red-50 p-1.5 rounded-full">
                  <Trash2 color="#ef4444" size={14} />
                </TouchableOpacity>
              </View>

              <Text className="text-xs font-semibold text-gray-600 mb-1.5">Cupos adicionales *</Text>
              <TextInput value={regla.rangoDesde} editable={qrHabilitado}
                onChangeText={(t) => { const v = t.replace(/[^0-9]/g, ''); handleQRChange(index, 'rangoDesde', v); handleQRChange(index, 'rangoHasta', v); }}
                maxLength={2} keyboardType="number-pad" className="bg-white border border-gray-200 rounded-lg px-3 py-2.5 text-sm mb-2" placeholder="Cantidad" />
              <Text className="text-xs font-semibold text-gray-600 mb-3">Precio del QR: <Text style={{ color: '#166534', fontWeight: '800' }}>Bs. {precio.toLocaleString('es-BO')}</Text></Text>

              <Text className="text-xs font-semibold text-gray-600 mb-1.5">Imagen QR de pago</Text>
              <TouchableOpacity
                onPress={() => handlePickImage('urlQR', index)}
                disabled={!qrHabilitado || uploadingField === `urlQR-${index}`}
                className="flex-row items-center justify-center gap-2 py-2.5 rounded-xl border"
                style={{
                  borderColor: regla.urlQR ? GREEN : '#e5e7eb',
                  borderStyle: 'dashed',
                  backgroundColor: regla.urlQR ? '#f0fdf4' : '#fafafa',
                }}
                activeOpacity={0.7}
              >
                {uploadingField === `urlQR-${index}` ? (
                  <ActivityIndicator color={GREEN} size="small" />
                ) : (
                  <QrCode color={regla.urlQR ? GREEN : '#9ca3af'} size={16} />
                )}
                <Text style={{ color: regla.urlQR ? GREEN : '#9ca3af', fontSize: 13, fontWeight: '600' }}>
                  {uploadingField === `urlQR-${index}` ? 'Subiendo...' : regla.urlQR ? 'Cambiar QR' : 'Subir imagen QR'}
                </Text>
              </TouchableOpacity>

              {regla.urlQR ? (
                <TouchableOpacity onPress={() => setPreviewUrl(regla.urlQR)} activeOpacity={0.85}>
                  <View className="mt-2 rounded-xl overflow-hidden border border-gray-200 items-center bg-white" style={{ height: 80 }}>
                    <Image source={{ uri: regla.urlQR }} style={{ width: '100%', height: '100%' }} resizeMode="contain" />
                  </View>
                </TouchableOpacity>
              ) : null}
            </View>
            );
          })}
        </View>

        {/* ── Guardar ── */}
        <TouchableOpacity
          disabled={saving}
          onPress={handleSave}
          className={`py-4 rounded-xl items-center justify-center flex-row mb-12 shadow-sm ${saving ? 'opacity-70' : ''}`}
          style={{ backgroundColor: GREEN }}
        >
          <Save color="#fff" size={20} />
          <Text className="text-white font-bold text-base ml-2">
            {saving ? 'Guardando...' : 'Guardar Evento'}
          </Text>
        </TouchableOpacity>

      </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
    </>
  );
}
