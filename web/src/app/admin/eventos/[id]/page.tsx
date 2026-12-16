"use client";

import React, { useState, useEffect, useRef } from 'react';
import { Info, LayoutGrid, CreditCard, QrCode, Plus, Trash2, Save, Image as ImageIcon } from 'lucide-react';
import { useRouter, useParams } from 'next/navigation';
import styles from './ConfiguracionEvento.module.css';
import Modal, { useModal } from '@/components/ui/Modal';
import TelefonoInput from "@/components/TelefonoInput";
import { validarEvento, LIMITES_EVENTO as LIM, type ErrorCampo } from "@/lib/validarEvento";
const API = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3334";

type DiaReunion = { fecha: string; habilitado: boolean; rangos: { desde: string; hasta: string }[] };
const HORA_24_VALIDA = /^(?:[01]\d|2[0-3]):[0-5]\d$|^24:00$/;

function normalizarHora24(valor: string) {
  const coincidencia = valor.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!coincidencia) return valor;
  const hora = Number(coincidencia[1]);
  const minuto = Number(coincidencia[2]);
  if (minuto > 59 || hora > 24 || (hora === 24 && minuto !== 0)) return valor;
  return `${String(hora).padStart(2, '0')}:${coincidencia[2]}`;
}

function fechasEntre(inicio: string, fin: string): string[] {
  const desde = inicio.slice(0, 10), hasta = fin.slice(0, 10);
  if (!desde || !hasta || desde > hasta) return [];
  const cursor = new Date(`${desde}T12:00:00Z`);
  const resultado: string[] = [];
  while (cursor.toISOString().slice(0, 10) <= hasta) {
    resultado.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return resultado;
}

function fechaHoraBolivia(iso: string) {
  if (!iso) return '';
  const partes = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/La_Paz', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(iso));
  const valor = (tipo: string) => partes.find((p) => p.type === tipo)?.value || '';
  return `${valor('year')}-${valor('month')}-${valor('day')}T${valor('hour')}:${valor('minute')}`;
}

function fechaHoraInputComoBolivia(valor: string) {
  return valor ? `${valor}:00-04:00` : null;
}

const SOUTH_AMERICA: Record<string, string[]> = {
  "Bolivia":   ["Trinidad","Beni","La Paz","Santa Cruz de la Sierra","Cochabamba","Sucre","Oruro","Potosí","Tarija","Cobija","Riberalta","Guayaramerín"],
  "Argentina": ["Buenos Aires","Córdoba","Rosario","Mendoza","Tucumán","La Plata","Mar del Plata","Salta","Santa Fe","San Juan"],
  "Brasil":    ["São Paulo","Río de Janeiro","Brasilia","Salvador","Fortaleza","Manaus","Curitiba","Recife","Porto Alegre","Belo Horizonte"],
  "Chile":     ["Santiago","Valparaíso","Concepción","Antofagasta","Viña del Mar","Temuco","Rancagua","Talca"],
  "Colombia":  ["Bogotá","Medellín","Cali","Barranquilla","Cartagena","Cúcuta","Bucaramanga","Pereira"],
  "Ecuador":   ["Quito","Guayaquil","Cuenca","Manta","Ambato","Portoviejo","Machala"],
  "Paraguay":  ["Asunción","Ciudad del Este","Encarnación","Luque","San Lorenzo"],
  "Perú":      ["Lima","Arequipa","Trujillo","Cusco","Piura","Chiclayo","Iquitos"],
  "Uruguay":   ["Montevideo","Salto","Paysandú","Las Piedras","Rivera"],
  "Venezuela": ["Caracas","Maracaibo","Valencia","Barquisimeto","Maracay"],
};

export default function ConfiguracionDeEventoPage() {
  const router = useRouter();
  const params = useParams();
  const isNew = params.id === 'nuevo';
  
  const [loading, setLoading] = useState(!isNew);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [formData, setFormData] = useState({
    id: 0,
    nombre: '',
    edicion: '',
    descripcion: '',
    fechaInicioEvento: '',
    fechaFinEvento: '',
    fechaInicioSolicitudes: '',
    fechaFinSolicitudes: '',
    duracionReunion: 20,
    tiempoEntreReuniones: 5,
    cantidadTotalMesasEvento: 50,
    capacidadPersonasPorMesa: 4,
    montoBaseIncripcionBolivianos: 500,
    cantidadParticipantesIncluidos: 2,
    costoParticipanteExtra: 100,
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
    ciudadEvento: '',
    paisEvento: '',
  });

  const [reglasQR, setReglasQR] = useState([
    { rangoDesde: 1, rangoHasta: 2, monto: 500, urlQR: '' }
  ]);
  const [horariosReunion, setHorariosReunion] = useState<DiaReunion[]>([]);

  const [uploadingField, setUploadingField] = useState<string | null>(null);
  const [previewImg, setPreviewImg] = useState<string | null>(null);
  const { modal, generation, showModal, closeModal } = useModal();
  // Errores por campo (mismo validador que el backend). Se muestran en rojo
  // debajo de cada campo y se limpian al corregirlo.
  const [errores, setErrores] = useState<Record<string, string>>({});
  const limpiarError = (campo: string) => setErrores(prev => {
    if (!prev[campo]) return prev;
    const { [campo]: _quitado, ...resto } = prev;
    return resto;
  });
  const errStyle = (campo: string): React.CSSProperties | undefined =>
    errores[campo] ? { borderColor: '#dc2626', background: '#fef2f2' } : undefined;
  const ErrorTexto = ({ campo }: { campo: string }) =>
    errores[campo] ? <p role="alert" style={{ color: '#dc2626', fontSize: 12, marginTop: 4, fontWeight: 600 }}>{errores[campo]}</p> : null;
  const Contador = ({ valor, max }: { valor: string; max: number }) => (
    <p style={{ fontSize: 11, color: valor.length > max ? '#dc2626' : '#9ca3af', marginTop: 2, textAlign: 'right' }}>{valor.length}/{max}</p>
  );
  const mostrarErrores = (lista: ErrorCampo[]) => {
    setErrores(Object.fromEntries(lista.map(e => [e.campo, e.mensaje])));
    showModal('warning', lista.length === 1 ? 'Revisa este campo' : `Revisa ${lista.length} campos`,
      lista.map(e => `• ${e.mensaje}`).join('\n'));
    setTimeout(() => document.querySelector(`[data-campo="${lista[0].campo}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50);
  };

  useEffect(() => {
    if (isNew) return;
    
    fetch(`${API}/admin/eventos/${params.id}`)
      .then(res => res.text())
      .then(text => text ? JSON.parse(text) : {})
      .then(data => {
        if (data && data.id) {
          const ini = new Date(data.fechaInicioEvento);
          const fin = new Date(data.fechaFinEvento);
          const legado = ini.getUTCHours() === 0 && ini.getUTCMinutes() === 0 && fin.getUTCHours() === 0 && fin.getTime() - ini.getTime() === 86400000;
          const fechaLegada = data.fechaInicioEvento?.substring(0, 10);
          setFormData({
            id: data.id,
            nombre: data.nombre || '',
            edicion: data.edicion || '',
            descripcion: data.descripcion || '',
            fechaInicioEvento: legado ? `${fechaLegada}T08:00` : fechaHoraBolivia(data.fechaInicioEvento),
            fechaFinEvento: legado ? `${fechaLegada}T18:00` : fechaHoraBolivia(data.fechaFinEvento),
            fechaInicioSolicitudes: data.fechaInicioSolicitudes ? fechaHoraBolivia(data.fechaInicioSolicitudes) : '',
            fechaFinSolicitudes: data.fechaFinSolicitudes ? fechaHoraBolivia(data.fechaFinSolicitudes) : '',
            duracionReunion: data.duracionReunion || 20,
            tiempoEntreReuniones: data.tiempoEntreReuniones ?? 5,
            cantidadTotalMesasEvento: data.cantidadTotalMesasEvento || 50,
            capacidadPersonasPorMesa: data.capacidadPersonasPorMesa || 4,
            montoBaseIncripcionBolivianos: Number(data.montoBaseIncripcionBolivianos) || 500,
            cantidadParticipantesIncluidos: data.cantidadParticipantesIncluidos || 2,
            costoParticipanteExtra: data.costoParticipanteExtra ?? 100,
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
            ciudadEvento: data.ciudadEvento || '',
            paisEvento: data.paisEvento || '',
          });
          try {
            const guardados = JSON.parse(data.horariosReunionJson || '[]');
            if (Array.isArray(guardados)) setHorariosReunion(guardados);
          } catch { setHorariosReunion([]); }
          if (data.eventoreglaqr && data.eventoreglaqr.length > 0) {
            setReglasQR(data.eventoreglaqr.map((r: any) => ({
              rangoDesde: r.rangoDesde,
              rangoHasta: r.rangoHasta,
              monto: Number(r.monto),
              urlQR: r.urlQR
            })));
          }
        }
        setLoading(false);
      })
      .catch(err => {
        console.error(err);
        setLoading(false);
      });
  }, [params.id, isNew]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
    const { name, value, type } = e.target;
    limpiarError(name);
    setFormData(prev => ({
      ...prev,
      [name]: type === 'number' ? Number(value) : value
    }));
  };

  const handleQRChange = (index: number, field: string, value: any) => {
    const newRules = [...reglasQR];
    (newRules[index] as any)[field] = value;
    setReglasQR(newRules);
    limpiarError('reglasQR');
  };

  const addRule = () => {
    setReglasQR([...reglasQR, { rangoDesde: 1, rangoHasta: 1, monto: 0, urlQR: '' }]);
  };

  const removeRule = (index: number) => {
    if (reglasQR.length <= 1) {
      showModal('warning', 'Regla requerida', 'Debe existir al menos una regla QR de pago. No se puede eliminar la última.');
      return;
    }
    setReglasQR(reglasQR.filter((_, i) => i !== index));
  };

  // Cronograma: se pueden subir varias imágenes a la vez (p. ej. una por día o jornada).
  const handleCronogramaUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const archivos = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (!archivos.length) return;
    setUploadingField('imagenesCronograma');
    const subidas: string[] = [];
    try {
      for (const archivo of archivos) {
        const fd = new FormData();
        fd.append('file', archivo);
        const res = await fetch(`${API}/admin/imagenes/upload`, { method: 'POST', body: fd });
        const data = await res.json();
        if (!data.url) throw new Error('sin url');
        subidas.push(data.url);
      }
    } catch {
      showModal('error', 'Error de Carga', 'No se pudieron subir todas las imágenes. Intenta de nuevo.');
    } finally {
      if (subidas.length) setFormData(prev => ({ ...prev, imagenesCronograma: [...prev.imagenesCronograma, ...subidas].slice(0, 12) }));
      setUploadingField(null);
    }
  };
  const moverCronograma = (i: number, d: number) => setFormData(prev => {
    const l = [...prev.imagenesCronograma]; const j = i + d;
    if (j < 0 || j >= l.length) return prev;
    [l[i], l[j]] = [l[j], l[i]];
    return { ...prev, imagenesCronograma: l };
  });
  const quitarCronograma = (i: number) => setFormData(prev => ({ ...prev, imagenesCronograma: prev.imagenesCronograma.filter((_, j) => j !== i) }));

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>, fieldName: string, index?: number) => {
    if (!e.target.files || e.target.files.length === 0) return;
    const file = e.target.files[0];
    
    setUploadingField(index !== undefined ? `${fieldName}-${index}` : fieldName);
    
    const fd = new FormData();
    fd.append('file', file);

    try {
      const res = await fetch(`${API}/admin/imagenes/upload`, {
        method: 'POST',
        body: fd,
      });
      const data = await res.json();
      
      if (data.url) {
        if (fieldName === 'urlQR' && index !== undefined) {
          const newRules = [...reglasQR];
          (newRules[index] as any).urlQR = data.url;
          setReglasQR(newRules);
          limpiarError('reglasQR');
        } else {
          setFormData(prev => ({ ...prev, [fieldName]: data.url }));
          limpiarError(fieldName);
        }
      } else {
        showModal('error', 'Error de Carga', 'Respuesta inesperada al subir imagen.');
      }
    } catch (error) {
      showModal('error', 'Error de Carga', 'No se pudo subir la imagen. Intenta de nuevo.');
    } finally {
      setUploadingField(null);
    }
  };


  const handleSave = async () => {
    const inicioLogistica = formData.fechaInicioEvento;
    const finLogistica = formData.fechaFinEvento;
    const fechasEvento = fechasEntre(inicioLogistica, finLogistica);
    const desdeDefault = inicioLogistica.slice(11, 16) || '08:00';
    const hastaDefault = finLogistica.slice(11, 16) || '18:00';
    const porFecha = new Map(horariosReunion.map((dia) => [dia.fecha, dia]));
    const horariosNormalizados = fechasEvento.map((fecha) => porFecha.get(fecha) ?? {
      fecha, habilitado: true, rangos: [{ desde: desdeDefault, hasta: hastaDefault }],
    });
    const comoFecha = (v: string) => (v ? new Date(`${v}:00-04:00`) : null);
    const qrActivo = Number(formData.costoParticipanteExtra) > 0;
    const lista = validarEvento({
      ...formData,
      inicioEvento: comoFecha(formData.fechaInicioEvento),
      finEvento: comoFecha(formData.fechaFinEvento),
      inicioInscripciones: comoFecha(formData.fechaInicioSolicitudes),
      finInscripciones: comoFecha(formData.fechaFinSolicitudes),
      horarios: fechasEvento.length ? horariosNormalizados : null,
      reglasQR: qrActivo ? reglasQR.map(r => ({ cupos: r.rangoDesde, urlQR: r.urlQR })) : [],
    }, { esNuevo: isNew });
    if (lista.length) { mostrarErrores(lista); return; }
    setErrores({});
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    
    // Helper: convert empty strings to null for optional fields
    const orNull = (v: string) => (v === '' ? null : v);
    
    const payload: any = {
      nombre: formData.nombre,
      edicion: formData.edicion || '',
      descripcion: orNull(formData.descripcion),
      fechaInicioEvento: fechaHoraInputComoBolivia(formData.fechaInicioEvento) || new Date().toISOString(),
      fechaFinEvento: fechaHoraInputComoBolivia(formData.fechaFinEvento) || new Date().toISOString(),
      fechaInicioSolicitudes: fechaHoraInputComoBolivia(formData.fechaInicioSolicitudes),
      fechaFinSolicitudes: fechaHoraInputComoBolivia(formData.fechaFinSolicitudes),
      duracionReunion: Number(formData.duracionReunion),
      tiempoEntreReuniones: Number(formData.tiempoEntreReuniones),
      horariosReunion: horariosNormalizados,
      cantidadTotalMesasEvento: Number(formData.cantidadTotalMesasEvento),
      capacidadPersonasPorMesa: Number(formData.capacidadPersonasPorMesa),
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
      ciudadEvento: orNull(formData.ciudadEvento),
      paisEvento: orNull(formData.paisEvento),
      // Ya no son "rangos": cada fila es un QR para una cantidad exacta de
      // cupos adicionales (rangoDesde === rangoHasta), con precio calculado
      // solo a partir de costoParticipanteExtra.
      reglasQR: (Number(formData.costoParticipanteExtra) > 0 ? reglasQR : []).map(r => ({
        rangoDesde: Number(r.rangoDesde),
        rangoHasta: Number(r.rangoDesde),
        monto: Number(r.rangoDesde) * Number(formData.costoParticipanteExtra),
        urlQR: r.urlQR || '',
      })),
    };

    try {
      const url = isNew ? `${API}/admin/eventos` : `${API}/admin/eventos/${formData.id}`;
      const method = isNew ? 'POST' : 'PUT';
      
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      
      if (res.ok) {
        const guardado = await res.json();
        const eventoId = Number(guardado?.id || formData.id);
        const paquetesRes = await fetch(`${API}/admin/paquetes?eventoId=${eventoId}`);
        const paquetes = paquetesRes.ok ? await paquetesRes.json().catch(() => null) : null;
        const sinPaquetes = Array.isArray(paquetes) && paquetes.length === 0;
        showModal(
          'success',
          'Evento configurado',
          sinPaquetes
            ? 'La configuración quedó guardada. Ahora agrega al menos un paquete de inscripción para poder activar el evento como principal.'
            : 'La configuración del evento quedó guardada correctamente.',
        );
        if (sinPaquetes) setTimeout(() => router.push(`/admin/paquetes?eventoId=${eventoId}`), 1800);
      } else {
        const errorData = await res.json().catch(() => null);
        if (Array.isArray(errorData?.errores) && errorData.errores.length) {
          mostrarErrores(errorData.errores);
        } else {
          const msg = errorData?.message || 'Error desconocido del servidor.';
          showModal('error', 'Error al Guardar', Array.isArray(msg) ? msg.join('\n') : msg);
        }
      }
    } catch (err) {
      showModal('error', 'Sin Conexión', 'No se pudo conectar con el servidor. Verifica tu conexión.');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const inicioLogistica = formData.fechaInicioEvento;
  const finLogistica = formData.fechaFinEvento;
  const diasReunion: DiaReunion[] = fechasEntre(inicioLogistica, finLogistica).map((fecha) => {
    const existente = horariosReunion.find((dia) => dia.fecha === fecha);
    return existente ?? {
      fecha,
      habilitado: true,
      rangos: [{
        desde: inicioLogistica.slice(11, 16) || '08:00',
        hasta: finLogistica.slice(11, 16) || '18:00',
      }],
    };
  });

  const guardarDiasEnEstado = (dias: DiaReunion[]) => {
    limpiarError('horariosReunion');
    setHorariosReunion(dias.map((dia) => ({
      ...dia, rangos: dia.rangos.map((r) => ({ ...r })),
    })));
  };

  const copiarPrimerDia = () => {
    if (!diasReunion.length) return;
    const rangos = diasReunion[0].rangos.map((r) => ({ ...r }));
    guardarDiasEnEstado(diasReunion.map((dia) => ({ ...dia, habilitado: true, rangos })));
    showModal('success', 'Horarios copiados', 'El horario del primer día se copió a todos los días. Puedes modificar cada fecha por separado.');
  };

  if (loading) {
    return <div className={styles.loader}>Cargando evento...</div>;
  }

  const qrHabilitado = Number(formData.costoParticipanteExtra) > 0;

  return (
    <div className={styles.pageContainer}>
      <div className={styles.headerContainer}>
        <div>
          <h1 className={styles.title}>{isNew ? 'Crear Nuevo Evento' : 'Editar Evento'}</h1>
          <p className={styles.subtitle}>Gestione los detalles y parámetros completos del evento en la base de datos.</p>
        </div>
        <button className={styles.backButton} onClick={() => router.push('/admin/eventos')}>Volver a la lista</button>
      </div>

      <div>
        {/* Información General */}
        <div className={styles.formSection}>
          <div className={styles.sectionHeader}>
            <Info className={styles.icon} />
            <h2 className={styles.sectionTitle}>Información General</h2>
          </div>
          
          <div className={styles.grid + " " + styles.grid3Lg}>
            <div className={styles.colSpan2} data-campo="nombre">
              <label className={styles.label}>Nombre del evento *</label>
              <input required type="text" name="nombre" maxLength={LIM.nombre.max} value={formData.nombre} onChange={handleChange} className={styles.input} style={errStyle('nombre')} placeholder="Rueda de Negocios" />
              <ErrorTexto campo="nombre" />
            </div>
            <div data-campo="edicion">
              <label className={styles.label}>Edición *</label>
              <input required type="text" name="edicion" maxLength={LIM.edicion.max} value={formData.edicion} onChange={handleChange} className={styles.input} style={errStyle('edicion')} placeholder="Ej. 2026 o 1.ª edición" />
              <ErrorTexto campo="edicion" />
            </div>
            <div className={styles.colSpanAll} data-campo="descripcion">
              <label className={styles.label}>Descripción General (opcional, mín. {LIM.descripcion.min} caracteres)</label>
              <textarea name="descripcion" maxLength={LIM.descripcion.max} value={formData.descripcion} onChange={handleChange} className={styles.input + " " + styles.textarea} style={errStyle('descripcion')} placeholder="Añada detalles del evento..." />
              <Contador valor={formData.descripcion} max={LIM.descripcion.max} />
              <ErrorTexto campo="descripcion" />
            </div>

            <div className={styles.colSpanAll + " " + styles.datesGrid}>
              <div data-campo="fechaInicioEvento">
                <label className={styles.label}>Inicio del evento *</label>
                <input required type="datetime-local" lang="es-BO" name="fechaInicioEvento" value={formData.fechaInicioEvento} onChange={handleChange} className={styles.input} style={errStyle('fechaInicioEvento')} />
                <ErrorTexto campo="fechaInicioEvento" />
              </div>
              <div data-campo="fechaFinEvento">
                <label className={styles.label}>Fin del evento *</label>
                <input required type="datetime-local" lang="es-BO" name="fechaFinEvento" value={formData.fechaFinEvento} onChange={handleChange} className={styles.input} style={errStyle('fechaFinEvento')} />
                <ErrorTexto campo="fechaFinEvento" />
              </div>
              <div data-campo="fechaInicioSolicitudes">
                <label className={styles.label}>Inicio de inscripciones *</label>
                <input required type="datetime-local" lang="es-BO" name="fechaInicioSolicitudes" value={formData.fechaInicioSolicitudes} onChange={handleChange} className={styles.input} style={errStyle('fechaInicioSolicitudes')} />
                <ErrorTexto campo="fechaInicioSolicitudes" />
                <p style={{ fontSize: 12, color: '#9ca3af', marginTop: 4 }}>Su fecha define el primer día de la logística; la hora controla la apertura de inscripciones.</p>
              </div>
              <div data-campo="fechaFinSolicitudes">
                <label className={styles.label}>Fin de inscripciones *</label>
                <input required type="datetime-local" lang="es-BO" name="fechaFinSolicitudes" value={formData.fechaFinSolicitudes} onChange={handleChange} className={styles.input} style={errStyle('fechaFinSolicitudes')} />
                <ErrorTexto campo="fechaFinSolicitudes" />
                <p style={{ fontSize: 12, color: '#9ca3af', marginTop: 4 }}>Su fecha define el último día de la logística; la hora controla el cierre de inscripciones.</p>
              </div>
            </div>
            <div data-campo="paisEvento">
              <label className={styles.label}>País del evento</label>
              <select
                name="paisEvento"
                value={formData.paisEvento}
                onChange={(e) => { limpiarError('paisEvento'); limpiarError('ciudadEvento'); setFormData(prev => ({ ...prev, paisEvento: e.target.value, ciudadEvento: '' })); }}
                className={styles.input}
                style={errStyle('paisEvento')}
              >
                <option value="">Selecciona un país</option>
                {Object.keys(SOUTH_AMERICA).map(p => <option key={p} value={p}>{p}</option>)}
              </select>
              <ErrorTexto campo="paisEvento" />
            </div>
            <div data-campo="ciudadEvento">
              <label className={styles.label}>Ciudad del evento{formData.paisEvento ? ' *' : ''}</label>
              <select
                name="ciudadEvento"
                value={formData.ciudadEvento}
                onChange={handleChange}
                className={styles.input}
                style={errStyle('ciudadEvento')}
                disabled={!formData.paisEvento}
              >
                <option value="">{formData.paisEvento ? 'Selecciona una ciudad' : 'Selecciona un país primero'}</option>
                {(SOUTH_AMERICA[formData.paisEvento] ?? []).map(c => <option key={c} value={c}>{c}</option>)}
                {formData.ciudadEvento && !(SOUTH_AMERICA[formData.paisEvento] ?? []).includes(formData.ciudadEvento) && (
                  <option value={formData.ciudadEvento}>{formData.ciudadEvento} (no válida)</option>
                )}
              </select>
              <ErrorTexto campo="ciudadEvento" />
            </div>
          </div>

          <div className={styles.imageRow}>
            <div className={styles.sectionHeader} style={{marginBottom: '0.5rem'}}>
              <ImageIcon className={styles.icon} />
              <h3 className={styles.sectionTitle} style={{fontSize: '1rem'}}>Imágenes y Mapas</h3>
            </div>
            <div className={styles.grid + " " + styles.grid2}>
              <div>
                <label className={styles.label}>Mapa del Recinto</label>
                <input 
                  type="file" 
                  accept="image/*" 
                  onChange={(e) => handleImageUpload(e, 'urlImagenMapaRecinto')}
                  style={{display: 'none'}} 
                  id="upload-mapa"
                />
                <label htmlFor="upload-mapa" className={styles.uploadButton}>
                  <ImageIcon size={14} /> Subir Imagen
                </label>
                {formData.urlImagenMapaRecinto && (
                  <div onClick={() => setPreviewImg(formData.urlImagenMapaRecinto)} style={{marginTop: '0.5rem', width: '100px', height: '60px', borderRadius: '8px', overflow: 'hidden', border: '1px solid #eee', cursor: 'pointer'}}>
                    <img src={formData.urlImagenMapaRecinto} alt="Mapa" style={{width: '100%', height: '100%', objectFit: 'contain'}} />
                  </div>
                )}
                <ErrorTexto campo="urlImagenMapaRecinto" />
              </div>
              
              <div>
                <label className={styles.label}>Cronograma de Charlas (puedes subir varias imágenes)</label>
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  onChange={handleCronogramaUpload}
                  style={{display: 'none'}}
                  id="upload-cronograma"
                />
                <label htmlFor="upload-cronograma" className={styles.uploadButton}>
                  <ImageIcon size={14} /> {uploadingField === 'imagenesCronograma' ? 'Subiendo…' : 'Subir imágenes'}
                </label>
                {formData.imagenesCronograma.length > 0 && (
                  <div style={{marginTop: '0.5rem', display: 'flex', flexWrap: 'wrap', gap: '0.5rem'}}>
                    {formData.imagenesCronograma.map((url, idx) => (
                      <div key={url + idx} style={{width: '96px'}}>
                        <div onClick={() => setPreviewImg(url)} style={{width: '96px', height: '120px', borderRadius: '8px', overflow: 'hidden', border: '1px solid #e5e7eb', cursor: 'pointer', background: '#fff'}}>
                          <img src={url} alt={`Cronograma ${idx + 1}`} style={{width: '100%', height: '100%', objectFit: 'contain'}} />
                        </div>
                        <div style={{display: 'flex', justifyContent: 'space-between', marginTop: '2px', fontSize: '12px'}}>
                          <button type="button" onClick={() => moverCronograma(idx, -1)} disabled={idx === 0} aria-label="Mover antes">◀</button>
                          <button type="button" onClick={() => quitarCronograma(idx)} aria-label="Quitar" style={{color: '#dc2626'}}>✕</button>
                          <button type="button" onClick={() => moverCronograma(idx, 1)} disabled={idx === formData.imagenesCronograma.length - 1} aria-label="Mover después">▶</button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
                <p style={{ fontSize: 11, color: '#9ca3af', marginTop: 4 }}>{formData.imagenesCronograma.length}/{LIM.imagenesCronograma} imágenes</p>
                <ErrorTexto campo="imagenesCronograma" />
              </div>
            </div>
          </div>
        </div>

        {/* Información Pública (Landing Page) */}
        <div className={styles.formSection}>
          <div className={styles.sectionHeader}>
            <Info className={styles.icon} />
            <h2 className={styles.sectionTitle}>Información Pública (Landing Page)</h2>
          </div>
          
          <div className={styles.grid + " " + styles.grid3Lg} style={{marginBottom: '1.5rem'}}>
            <div data-campo="correoContacto">
              <label className={styles.label}>Correo de Contacto</label>
              <input type="email" name="correoContacto" maxLength={LIM.correo} value={formData.correoContacto} onChange={handleChange} className={styles.input} style={errStyle('correoContacto')} placeholder="info@ejemplo.com" />
              <ErrorTexto campo="correoContacto" />
            </div>
            <div data-campo="telefonoContacto">
              <label className={styles.label}>Teléfono/WhatsApp</label>
              <TelefonoInput value={formData.telefonoContacto} onChange={(v) => { limpiarError('telefonoContacto'); setFormData((f: any) => ({ ...f, telefonoContacto: v })); }} className={styles.input} />
              <ErrorTexto campo="telefonoContacto" />
            </div>
            <div>
              <label className={styles.label}>Logo del Evento</label>
              <input 
                type="file" 
                accept="image/*" 
                onChange={(e) => handleImageUpload(e, 'urlLogoEvento')}
                style={{display: 'none'}} 
                id="upload-logo"
              />
              <label htmlFor="upload-logo" className={styles.uploadButton}>
                <ImageIcon size={14} /> Subir Imagen
              </label>
              {formData.urlLogoEvento && (
                <div onClick={() => setPreviewImg(formData.urlLogoEvento)} style={{marginTop: '0.5rem', width: '60px', height: '60px', borderRadius: '8px', overflow: 'hidden', border: '1px solid #eee', cursor: 'pointer'}}>
                  <img src={formData.urlLogoEvento} alt="Logo" style={{width: '100%', height: '100%', objectFit: 'contain'}} />
                </div>
              )}
              <ErrorTexto campo="urlLogoEvento" />
            </div>
            <div>
              <label className={styles.label}>Logo del Foro</label>
              <p style={{fontSize: '0.7rem', color: '#9ca3af', margin: '0 0 0.25rem'}}>Se usa en las credenciales del foro, su interfaz y su mención en la landing.</p>
              <input
                type="file"
                accept="image/*"
                onChange={(e) => handleImageUpload(e, 'urlLogoForo')}
                style={{display: 'none'}}
                id="upload-logo-foro"
              />
              <label htmlFor="upload-logo-foro" className={styles.uploadButton}>
                <ImageIcon size={14} /> Subir Imagen
              </label>
              {formData.urlLogoForo && (
                <div onClick={() => setPreviewImg(formData.urlLogoForo)} style={{marginTop: '0.5rem', width: '60px', height: '60px', borderRadius: '8px', overflow: 'hidden', border: '1px solid #eee', cursor: 'pointer'}}>
                  <img src={formData.urlLogoForo} alt="Logo del foro" style={{width: '100%', height: '100%', objectFit: 'contain'}} />
                </div>
              )}
              <ErrorTexto campo="urlLogoForo" />
            </div>
          </div>

          <div className={styles.grid + " " + styles.grid3Lg}>
            <div data-campo="enlaceFacebook">
              <label className={styles.label}>Enlace Facebook</label>
              <input type="url" name="enlaceFacebook" maxLength={LIM.url} value={formData.enlaceFacebook} onChange={handleChange} className={styles.input} style={errStyle('enlaceFacebook')} placeholder="https://facebook.com/..." />
              <ErrorTexto campo="enlaceFacebook" />
            </div>
            <div data-campo="enlaceInstagram">
              <label className={styles.label}>Enlace Instagram</label>
              <input type="url" name="enlaceInstagram" maxLength={LIM.url} value={formData.enlaceInstagram} onChange={handleChange} className={styles.input} style={errStyle('enlaceInstagram')} placeholder="https://instagram.com/..." />
              <ErrorTexto campo="enlaceInstagram" />
            </div>
            <div data-campo="enlaceLinkedIn">
              <label className={styles.label}>Enlace LinkedIn</label>
              <input type="url" name="enlaceLinkedIn" maxLength={LIM.url} value={formData.enlaceLinkedIn} onChange={handleChange} className={styles.input} style={errStyle('enlaceLinkedIn')} placeholder="https://linkedin.com/company/..." />
              <ErrorTexto campo="enlaceLinkedIn" />
            </div>
          </div>

          <div className={styles.grid + " " + styles.grid3Lg} style={{marginTop: '1rem'}}>
            <div data-campo="enlaceTiktok">
              <label className={styles.label}>Enlace TikTok</label>
              <input type="url" name="enlaceTiktok" maxLength={LIM.url} value={formData.enlaceTiktok} onChange={handleChange} className={styles.input} style={errStyle('enlaceTiktok')} placeholder="https://tiktok.com/@..." />
              <ErrorTexto campo="enlaceTiktok" />
            </div>
            <div data-campo="urlVideoEvento">
              <label className={styles.label}>Video &quot;¿Qué es la rueda?&quot;</label>
              <input type="url" name="urlVideoEvento" maxLength={LIM.url} value={formData.urlVideoEvento} onChange={handleChange} className={styles.input} style={errStyle('urlVideoEvento')} placeholder="https://youtube.com/..." />
              <ErrorTexto campo="urlVideoEvento" />
            </div>
          </div>

          <div style={{marginTop: '1rem'}} data-campo="sobreElEvento">
            <label className={styles.label}>Sobre el Evento (Texto Pestaña, opcional, mín. {LIM.sobreElEvento.min} caracteres)</label>
            <textarea name="sobreElEvento" maxLength={LIM.sobreElEvento.max} value={formData.sobreElEvento} onChange={handleChange} className={styles.input + " " + styles.textarea} placeholder="Historia detallada, visión o texto largo para mostrar públicamente..." style={{height: '100px', ...errStyle('sobreElEvento')}} />
            <Contador valor={formData.sobreElEvento} max={LIM.sobreElEvento.max} />
            <ErrorTexto campo="sobreElEvento" />
          </div>

          <div style={{marginTop: '1rem'}} data-campo="pilaresEvento">
            <label className={styles.label}>Ejes del evento (uno por línea, máx. {LIM.pilares.maxLineas})</label>
            <textarea name="pilaresEvento" maxLength={LIM.pilares.maxTotal} value={formData.pilaresEvento} onChange={handleChange} className={styles.input + " " + styles.textarea} placeholder={"Articulación Estratégica\nInternacionalización\nOportunidades de Negocio"} style={{height: '100px', ...errStyle('pilaresEvento')}} />
            <Contador valor={formData.pilaresEvento} max={LIM.pilares.maxTotal} />
            <ErrorTexto campo="pilaresEvento" />
          </div>
        </div>

        {/* Logística de Mesas */}
        <div className={styles.formSection}>
          <div className={styles.sectionHeader}>
            <LayoutGrid className={styles.icon} />
            <h2 className={styles.sectionTitle}>Logística de Reuniones</h2>
          </div>
          <div data-campo="horariosReunion" style={{ marginBottom: '1.25rem', padding: '1rem', border: `1px solid ${errores.horariosReunion ? '#dc2626' : '#dcfce7'}`, borderRadius: '12px', background: '#f0fdf4' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.75rem', flexWrap: 'wrap', marginBottom: '0.75rem' }}>
              <div>
                <p style={{ fontWeight: 700, color: '#166534', fontSize: '0.875rem' }}>Horarios disponibles para reuniones *</p>
                <p style={{ color: '#4b5563', fontSize: '0.75rem', marginTop: '0.2rem' }}>Los días se toman del inicio y fin del evento; las horas se definen aquí de forma independiente. Usa formato de 24 horas: 13:00 equivale a 1:00 p. m.</p>
              </div>
              <button type="button" onClick={copiarPrimerDia} className={styles.uploadButton} style={{ marginTop: 0 }}>Copiar primer día a todos</button>
            </div>
            <div style={{ display: 'grid', gap: '0.75rem' }}>
              {diasReunion.map((dia, diaIndex) => (
                <div key={dia.fecha} style={{ background: '#fff', border: '1px solid #d1fae5', borderRadius: '10px', padding: '0.75rem' }}>
                  <p style={{ fontSize: '0.75rem', fontWeight: 700, color: '#374151', marginBottom: '0.5rem', textTransform: 'capitalize' }}>
                    {new Date(`${dia.fecha}T12:00:00`).toLocaleDateString('es-BO', { weekday: 'long', day: '2-digit', month: 'long' })}
                  </p>
                  <div style={{ display: 'grid', gap: '0.5rem' }}>
                    {dia.rangos.map((rango, rangoIndex) => (
                      <div key={`${dia.fecha}-${rangoIndex}`} style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                        <input type="text" inputMode="numeric" maxLength={5} pattern="(?:[01]\d|2[0-3]):[0-5]\d|24:00" placeholder="HH:mm" aria-label="Hora de inicio en formato de 24 horas" value={rango.desde} className={styles.input} style={{ flex: '1 1 130px' }}
                          onChange={(e) => guardarDiasEnEstado(diasReunion.map((d, i) => i === diaIndex ? { ...d, rangos: d.rangos.map((r, j) => j === rangoIndex ? { ...r, desde: e.target.value } : r) } : d))}
                          onBlur={(e) => guardarDiasEnEstado(diasReunion.map((d, i) => i === diaIndex ? { ...d, rangos: d.rangos.map((r, j) => j === rangoIndex ? { ...r, desde: normalizarHora24(e.target.value) } : r) } : d))} />
                        <span style={{ fontSize: '0.75rem', color: '#6b7280' }}>hasta</span>
                        <input type="text" inputMode="numeric" maxLength={5} pattern="(?:[01]\d|2[0-3]):[0-5]\d|24:00" placeholder="HH:mm" aria-label="Hora de fin en formato de 24 horas" value={rango.hasta} className={styles.input} style={{ flex: '1 1 130px' }}
                          onChange={(e) => guardarDiasEnEstado(diasReunion.map((d, i) => i === diaIndex ? { ...d, rangos: d.rangos.map((r, j) => j === rangoIndex ? { ...r, hasta: e.target.value } : r) } : d))}
                          onBlur={(e) => guardarDiasEnEstado(diasReunion.map((d, i) => i === diaIndex ? { ...d, rangos: d.rangos.map((r, j) => j === rangoIndex ? { ...r, hasta: normalizarHora24(e.target.value) } : r) } : d))} />
                        {dia.rangos.length > 1 && (
                          <button type="button" onClick={() => guardarDiasEnEstado(diasReunion.map((d, i) => i === diaIndex ? { ...d, rangos: d.rangos.filter((_, j) => j !== rangoIndex) } : d))}
                            style={{ color: '#dc2626', padding: '0.4rem' }} aria-label="Eliminar rango"><Trash2 size={16} /></button>
                        )}
                      </div>
                    ))}
                  </div>
                  <button type="button" onClick={() => guardarDiasEnEstado(diasReunion.map((d, i) => i === diaIndex ? { ...d, rangos: [...d.rangos, { desde: '', hasta: '' }] } : d))}
                    style={{ color: '#449D3A', fontSize: '0.75rem', fontWeight: 700, marginTop: '0.6rem' }}>+ Agregar rango</button>
                </div>
              ))}
              {diasReunion.length === 0 && (
                <p style={{ fontSize: '0.8rem', color: '#6b7280' }}>Define primero el inicio y fin del evento para configurar los horarios.</p>
              )}
            </div>
            <ErrorTexto campo="horariosReunion" />
          </div>
          <div className={styles.grid + " " + styles.grid4Lg}>
            <div data-campo="cantidadTotalMesasEvento">
              <label className={styles.label}>Mesas Totales *</label>
              <input required type="number" step={1} min={LIM.mesas.min} max={LIM.mesas.max} name="cantidadTotalMesasEvento" value={formData.cantidadTotalMesasEvento} onChange={handleChange} className={styles.input} style={errStyle('cantidadTotalMesasEvento')} />
              <p style={{ fontSize: 11, color: '#9ca3af', marginTop: 2 }}>Entre {LIM.mesas.min} y {LIM.mesas.max}</p>
              <ErrorTexto campo="cantidadTotalMesasEvento" />
            </div>
            <div data-campo="capacidadPersonasPorMesa">
              <label className={styles.label}>Capacidad por mesa *</label>
              <input required type="number" step={1} min={LIM.capacidad.min} max={LIM.capacidad.max} name="capacidadPersonasPorMesa" value={formData.capacidadPersonasPorMesa} onChange={handleChange} className={styles.input} style={errStyle('capacidadPersonasPorMesa')} />
              <p style={{ fontSize: 11, color: '#9ca3af', marginTop: 2 }}>Entre {LIM.capacidad.min} y {LIM.capacidad.max}</p>
              <ErrorTexto campo="capacidadPersonasPorMesa" />
            </div>
            <div data-campo="duracionReunion">
              <label className={styles.label}>Duración reunión (min) *</label>
              <input required type="number" step={1} min={LIM.duracion.min} max={LIM.duracion.max} name="duracionReunion" value={formData.duracionReunion} onChange={handleChange} className={styles.input} style={errStyle('duracionReunion')} />
              <p style={{ fontSize: 11, color: '#9ca3af', marginTop: 2 }}>Entre {LIM.duracion.min} y {LIM.duracion.max}</p>
              <ErrorTexto campo="duracionReunion" />
            </div>
            <div data-campo="tiempoEntreReuniones">
              <label className={styles.label}>Pausa entre citas (min) *</label>
              <input required type="number" step={1} min={LIM.pausa.min} max={LIM.pausa.max} name="tiempoEntreReuniones" value={formData.tiempoEntreReuniones} onChange={handleChange} className={styles.input} style={errStyle('tiempoEntreReuniones')} />
              <p style={{ fontSize: 11, color: '#9ca3af', marginTop: 2 }}>Entre {LIM.pausa.min} y {LIM.pausa.max}</p>
              <ErrorTexto campo="tiempoEntreReuniones" />
            </div>
          </div>
        </div>

        {/* Paquetes oficiales y cupos adicionales */}
        <div className={styles.formSection}>
          <div className={styles.sectionHeader}>
            <CreditCard className={styles.icon} />
            <h2 className={styles.sectionTitle}>Inscripción y cupos adicionales</h2>
          </div>
          <div style={{display: 'grid', gap: '1rem'}}>
            <div style={{border: '1px solid #bbf7d0', background: '#f0fdf4', borderRadius: '0.75rem', padding: '1rem'}}>
              <strong style={{display: 'block', color: '#166534'}}>Los paquetes son el sistema oficial de inscripción</strong>
              <span style={{display: 'block', marginTop: '0.25rem', color: '#4b5563', fontSize: '0.875rem'}}>
                El precio inicial, las credenciales incluidas, la modalidad y el QR de inscripción se configuran en Paquetes. Este evento no podrá activarse como principal hasta tener al menos un paquete activo.
              </span>
              {!isNew && (
                <button type="button" onClick={() => router.push(`/admin/paquetes?eventoId=${formData.id}`)} className={styles.uploadButton} style={{marginTop: '0.75rem'}}>
                  Ir a configurar paquetes
                </button>
              )}
            </div>
            <div style={{maxWidth: '22rem'}} data-campo="costoParticipanteExtra">
              <label className={styles.label}>Precio por participante adicional (Bs.) *</label>
              <input required type="number" step={1} min={LIM.costoExtra.min} max={LIM.costoExtra.max} name="costoParticipanteExtra" value={formData.costoParticipanteExtra} onChange={handleChange} className={styles.input} style={errStyle('costoParticipanteExtra')} />
              <ErrorTexto campo="costoParticipanteExtra" />
              <span style={{display: 'block', marginTop: '0.35rem', color: '#6b7280', fontSize: '0.75rem'}}>
                Se aplica cuando una empresa ya inscrita solicita cupos por encima de las credenciales incluidas en su paquete.
              </span>
            </div>
          </div>
        </div>

        {/* Configuración de QR */}
        <div className={styles.formSection} data-campo="reglasQR" style={errores.reglasQR ? { outline: '2px solid #dc2626' } : undefined}>
          <div className={styles.qrContainer}>
            <div className={styles.sectionHeader} style={{marginBottom: 0}}>
              <QrCode className={styles.icon} />
              <h2 className={styles.sectionTitle}>QR de pago adicional</h2>
            </div>
            <button onClick={addRule} disabled={!qrHabilitado} className={styles.uploadButton} style={{marginTop: 0, opacity: qrHabilitado ? 1 : 0.5, cursor: qrHabilitado ? 'pointer' : 'not-allowed'}}>
              <Plus size={14} /> Agregar QR
            </button>
          </div>

          {!qrHabilitado ? (
            <p style={{margin: '0.75rem 0', background: '#fffbeb', border: '1px solid #fde68a', borderRadius: '0.75rem', padding: '0.75rem', color: '#92400e', fontSize: '0.8rem'}}>
              Configura primero el <strong>precio por participante adicional</strong> (arriba) para habilitar los QR de pago adicional.
            </p>
          ) : (
            <p style={{margin: '0.75rem 0', color: '#6b7280', fontSize: '0.8rem'}}>
              Un QR por cantidad de cupos adicionales. Genera el QR bancario por el monto exacto que se indica y súbelo aquí; el precio se calcula solo con el precio por participante adicional de arriba.
            </p>
          )}
          <ErrorTexto campo="reglasQR" />
          <div className={styles.tableContainer}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th className={styles.th} style={{width: '25%'}}>Cupos adicionales</th>
                  <th className={styles.th} style={{width: '20%'}}>Precio del QR</th>
                  <th className={styles.th} style={{width: '40%'}}>Imagen QR</th>
                  <th className={styles.th} style={{textAlign: 'right'}}>Acciones</th>
                </tr>
              </thead>
              <tbody>
                {reglasQR.map((regla, index) => {
                  const cupos = Number(regla.rangoDesde) || 1;
                  const precio = cupos * Number(formData.costoParticipanteExtra || 0);
                  return (
                  <tr key={index} style={{opacity: qrHabilitado ? 1 : 0.5}}>
                    <td className={styles.td}>
                      <input type="number" min={LIM.cuposQR.min} max={LIM.cuposQR.max} step={1} disabled={!qrHabilitado} value={cupos}
                        onChange={(e) => {
                          const v = Number(e.target.value) || 1;
                          handleQRChange(index, 'rangoDesde', v);
                          handleQRChange(index, 'rangoHasta', v);
                        }}
                        className={styles.input} style={{width: '4.5rem', padding: '0.5rem'}} />
                    </td>
                    <td className={styles.td}>
                      <strong style={{fontSize: '0.85rem', color: '#166534'}}>Bs. {precio.toLocaleString('es-BO')}</strong>
                    </td>
                    <td className={styles.td}>
                      <input
                        type="file"
                        accept="image/*"
                        disabled={!qrHabilitado}
                        onChange={(e) => handleImageUpload(e, 'urlQR', index)}
                        style={{display: 'none'}}
                        id={`upload-qr-${index}`}
                      />
                      <label htmlFor={`upload-qr-${index}`} className={styles.uploadButton} style={{marginTop: 0, opacity: qrHabilitado ? 1 : 0.5, cursor: qrHabilitado ? 'pointer' : 'not-allowed'}}>
                        <QrCode size={14} /> Subir QR
                      </label>
                      {regla.urlQR && (
                        <div onClick={() => setPreviewImg(regla.urlQR)} style={{marginTop: '0.25rem', width: '40px', height: '40px', borderRadius: '4px', overflow: 'hidden', border: '1px solid #eee', backgroundColor: 'white', cursor: 'pointer'}}>
                          <img src={regla.urlQR} alt="QR" style={{width: '100%', height: '100%', objectFit: 'contain'}} />
                        </div>
                      )}
                    </td>
                    <td className={styles.td} style={{textAlign: 'right'}}>
                      <button onClick={() => removeRule(index)} disabled={!qrHabilitado} className={styles.deleteButton}>
                        <Trash2 size={16} />
                      </button>
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Action Buttons */}
        <div className={styles.bottomActionArea}>
          <button className={styles.cancelAction} onClick={() => router.push('/admin/eventos')}>Cancelar</button>
          <button 
            onClick={handleSave} 
            disabled={saving}
            className={styles.saveAction}
          >
            <Save size={16} /> {saving ? "Procesando..." : "Guardar Evento"}
          </button>
        </div>

      </div>

      <Modal
        isOpen={modal.isOpen}
        onClose={closeModal}
        type={modal.type}
        title={modal.title}
        message={modal.message}
        onConfirm={modal.onConfirm}
        generation={generation}
      />

      {previewImg && (
        <div
          onClick={() => setPreviewImg(null)}
          style={{
            position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.88)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            zIndex: 9999, cursor: 'zoom-out',
          }}
        >
          <img
            src={previewImg}
            alt="Vista previa"
            onClick={e => e.stopPropagation()}
            style={{ maxWidth: '90vw', maxHeight: '90vh', objectFit: 'contain', borderRadius: '10px', boxShadow: '0 8px 40px rgba(0,0,0,0.5)' }}
          />
        </div>
      )}
    </div>
  );
}
