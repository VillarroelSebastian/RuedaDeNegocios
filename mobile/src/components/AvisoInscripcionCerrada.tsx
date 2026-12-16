import React from 'react';
import { View, Text, TouchableOpacity } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

// Período de inscripción del evento principal (fechaInicio/FinSolicitudes).
// El backend aplica la misma regla; aquí se avisa ANTES de llenar el formulario.
export function estadoInscripcion(evento: any): { abierta: boolean; aunNoAbre: boolean; limite: string | null } {
  const ahora = new Date();
  const aunNoAbre = Boolean(evento?.fechaInicioSolicitudes && ahora < new Date(evento.fechaInicioSolicitudes));
  const cerrada = Boolean(evento?.fechaFinSolicitudes && ahora > new Date(evento.fechaFinSolicitudes));
  if (!aunNoAbre && !cerrada) return { abierta: true, aunNoAbre: false, limite: null };
  const limite = new Date(aunNoAbre ? evento.fechaInicioSolicitudes : evento.fechaFinSolicitudes)
    .toLocaleString('es-BO', { timeZone: 'America/La_Paz' });
  return { abierta: false, aunNoAbre, limite };
}

export default function AvisoInscripcionCerrada({ evento, quien, onVolver }: { evento: any; quien?: string; onVolver?: () => void }) {
  const { abierta, aunNoAbre, limite } = estadoInscripcion(evento);
  if (abierta) return null;
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: '#f9fafb', alignItems: 'center', justifyContent: 'center', padding: 24 }}>
      <View style={{ width: '100%', maxWidth: 480, backgroundColor: '#fff', borderWidth: 1, borderColor: '#f59e0b', borderRadius: 18, padding: 24 }}>
        <Text style={{ fontSize: 22, fontWeight: '800', color: '#92400e', textAlign: 'center' }}>
          {aunNoAbre ? 'Las inscripciones aún no están abiertas' : 'El período de inscripción terminó'}
        </Text>
        <Text style={{ marginTop: 12, fontSize: 15, color: '#78350f', textAlign: 'center', lineHeight: 22 }}>
          {aunNoAbre ? `Podrás registrarte${quien ? ` ${quien}` : ''} a partir del ${limite}.` : `El plazo para registrarse${quien ? ` ${quien}` : ''} finalizó el ${limite}.`}
        </Text>
        {onVolver && (
          <TouchableOpacity onPress={onVolver} style={{ marginTop: 20, backgroundColor: '#449D3A', borderRadius: 12, paddingVertical: 12, alignItems: 'center' }}>
            <Text style={{ color: '#fff', fontWeight: '700' }}>Volver</Text>
          </TouchableOpacity>
        )}
      </View>
    </SafeAreaView>
  );
}
