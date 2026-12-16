import React, { useState } from 'react';
import { View, Text, TextInput, TouchableOpacity } from 'react-native';
import { Plus, X } from 'lucide-react-native';
import { LIMITES_EVENTO } from '../utils/validarEvento';

// Ejes del evento como etiquetas. El valor se guarda igual que antes (un eje
// por línea) para no cambiar la base de datos ni la landing.
const L = LIMITES_EVENTO.pilares;
const GREEN = '#449D3A';

export const ejesDesdeTexto = (texto: string) =>
  texto.split(/\r?\n/).map((e) => e.trim()).filter(Boolean);

export default function EjesInput({ value, onChange, conError }: {
  value: string; onChange: (valor: string) => void; conError?: boolean;
}) {
  const ejes = ejesDesdeTexto(value);
  const [nuevo, setNuevo] = useState('');
  const [aviso, setAviso] = useState<string | null>(null);
  const lleno = ejes.length >= L.maxLineas;

  const agregar = () => {
    const eje = nuevo.replace(/\s+/g, ' ').trim();
    if (!eje) return;
    if (eje.length < L.minLinea || eje.length > L.maxLinea) return setAviso(`Cada eje debe tener entre ${L.minLinea} y ${L.maxLinea} caracteres.`);
    if (ejes.some((e) => e.toLowerCase() === eje.toLowerCase())) return setAviso('Ese eje ya está agregado.');
    if (lleno) return setAviso(`Puedes agregar como máximo ${L.maxLineas} ejes.`);
    const resultado = [...ejes, eje].join('\n');
    if (resultado.length > L.maxTotal) return setAviso(`Los ejes no pueden superar ${L.maxTotal} caracteres en total.`);
    onChange(resultado);
    setNuevo('');
    setAviso(null);
  };

  return (
    <View>
      {ejes.length > 0 && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 10 }}>
          {ejes.map((eje, i) => (
            <View key={eje + i} style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: '#f0fdf4', borderWidth: 1, borderColor: '#bbf7d0', borderRadius: 999, paddingLeft: 12, paddingRight: 4, paddingVertical: 4 }}>
              <Text style={{ color: '#166534', fontSize: 12, fontWeight: '600' }}>{eje}</Text>
              <TouchableOpacity onPress={() => { onChange(ejes.filter((_, j) => j !== i).join('\n')); setAviso(null); }}
                hitSlop={8} accessibilityLabel={`Quitar ${eje}`} style={{ marginLeft: 4, padding: 3 }}>
                <X size={13} color="#166534" />
              </TouchableOpacity>
            </View>
          ))}
        </View>
      )}
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <TextInput
          value={nuevo}
          maxLength={L.maxLinea}
          editable={!lleno}
          onChangeText={(t) => { setNuevo(t); setAviso(null); }}
          onSubmitEditing={agregar}
          returnKeyType="done"
          blurOnSubmit={false}
          placeholder={lleno ? 'Llegaste al máximo de ejes' : 'Ej. Internacionalización'}
          style={{ flex: 1, borderWidth: 1, borderColor: conError || aviso ? '#dc2626' : '#e5e7eb', backgroundColor: '#FAFAFA', borderRadius: 8, paddingHorizontal: 14, paddingVertical: 10, fontSize: 14 }}
        />
        <TouchableOpacity onPress={agregar} disabled={!nuevo.trim() || lleno}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: GREEN, borderRadius: 8, paddingHorizontal: 14, opacity: !nuevo.trim() || lleno ? 0.5 : 1 }}>
          <Plus size={15} color="#fff" />
          <Text style={{ color: '#fff', fontWeight: '700', fontSize: 13 }}>Agregar</Text>
        </TouchableOpacity>
      </View>
      <Text style={{ fontSize: 11, color: aviso ? '#dc2626' : '#9ca3af', marginTop: 4, fontWeight: aviso ? '600' : '400' }}>
        {aviso ?? `${ejes.length}/${L.maxLineas} ejes · escribe uno y pulsa «Agregar»`}
      </Text>
    </View>
  );
}
