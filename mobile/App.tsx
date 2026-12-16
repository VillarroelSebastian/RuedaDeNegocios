import 'react-native-gesture-handler';
import './global.css';
import React, { useState, useEffect, Component } from 'react';
import { View, Text, TouchableOpacity, ActivityIndicator, StyleSheet, AppState } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { NavigationContainer, createNavigationContainerRef } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';

import { FeedbackProvider } from './src/components/FeedbackProvider';
import ArticleDetailScreen from './src/screens/shared/ArticleDetailScreen';
import PushNotifications from './src/components/PushNotifications';
import LoginScreen      from './src/screens/auth/LoginScreen';
import RegistroScreen   from './src/screens/RegistroScreen';
import ReinscripcionScreen from './src/screens/ReinscripcionScreen';
import AdminNavigator   from './src/navigation/AdminNavigator';
import TecnicoNavigator from './src/navigation/TecnicoNavigator';
import EmpresaNavigator from './src/navigation/EmpresaNavigator';
import { userStore, sessionExpiry } from './src/utils/userStore';
import { reportarError, instalarManejadorGlobal } from './src/utils/errorLog';
import { rutaDeNotifMobile } from './src/hooks/useNotificaciones';
import { paramsReuniones } from './src/utils/destinoNotificacion';

const Stack = createNativeStackNavigator();
const VALID_ROLES = ['ADMINISTRADOR', 'TECNICO', 'TECNICO_EVENTOS', 'EMPRESA', 'FORO'];

export function abrirNotificacion(data: any): boolean {
  const user = userStore.get();
  if (!user || !navigationRef.isReady()) return false;
  if (data?.usuarioId && Number(data.usuarioId) !== user.id) return true;
  const tipo = String(data?.tipo || '');
  const role = user.rolEvento;
  if (data?.eventoId && user?.eventoActualId && Number(data.eventoId) !== Number(user.eventoActualId)) return true;
  if ((tipo.startsWith('comunicado') || tipo.startsWith('noticia')) && Number(data.referenciaId)) {
    (navigationRef as any).navigate('NoticiaDetalle', { id: Number(data.referenciaId) });
    return true;
  }
  const root = (role === 'EMPRESA' || role === 'FORO') ? 'EmpresaRoot' : role === 'ADMINISTRADOR' ? 'AdminRoot' : 'TecnicoRoot';
  let params: any;
  if (role === 'ADMINISTRADOR' && /^\/admin\/pagos\/\d+$/.test(data?.url || '')) {
    (navigationRef as any).navigate(root, { screen: 'PagoDetail', params: { id: Number(data.url.split('/').pop()) } });
    return true;
  }
  if (role === 'ADMINISTRADOR' && (data?.url || '').includes('/pagos-adicionales')) {
    (navigationRef as any).navigate(root, { screen: 'AdminTabs', params: { screen: 'Pagos', params: { initialTab: 'adicionales' } } });
    return true;
  }
  if (role === 'FORO') {
    params = {screen:tipo.startsWith('evento')?'Eventos':'Comunicados'};
  } else if (role === 'EMPRESA') {
    const ruta = rutaDeNotifMobile(tipo) || 'Comunicados';
    const esTab = ['Solicitudes', 'Reuniones'].includes(ruta);
    const subParams = ruta === 'Solicitudes'
      // Cada tipo abre su subopción exacta dentro de Reuniones (pendientes, próximas, cambios...).
      ? (paramsReuniones(tipo, Number(data?.referenciaId)) ?? { tab: 'reuniones' })
      : ruta === 'Reuniones' && data?.referenciaId ? { reunionId: Number(data.referenciaId) }
      : undefined;
    params = esTab ? { screen: 'EmpresaTabs', params: { screen: ruta, params: subParams } } : { screen: ruta, params: subParams };
  } else {
    params = {screen:tipo.startsWith('chat-interno')?'ChatInterno':tipo.startsWith('mensaje')?
      (role==='ADMINISTRADOR'?'Mensajes':'TecnicoMensajes'):
      (role==='ADMINISTRADOR'?'Notificaciones':'TecnicoContenido')};
    if (tipo.startsWith('ticket')) params = { screen: role === 'ADMINISTRADOR' ? 'Mensajes' : 'TecnicoMensajes' };
    else if (tipo.startsWith('mesa')) params = role === 'ADMINISTRADOR' ? { screen: 'AdminTabs', params: { screen: 'Mesas' } } : { screen: 'TecnicoTabs', params: { screen: 'TecnicoMesas' } };
    else if (tipo.startsWith('staff:reunion') || tipo.startsWith('reunion')) params = role === 'ADMINISTRADOR' ? { screen: 'Virtuales' } : { screen: 'TecnicoTabs', params: { screen: 'TecnicoVirtuales' } };
    else if(params.screen==='TecnicoContenido' && role !== 'TECNICO_EVENTOS')params={screen:'TecnicoTabs',params:{screen:'TecnicoContenido'}};
  }
  (navigationRef as any).navigate(root, params);
  return true;
}

// Ref global de navegación: permite navegar desde fuera de componentes (p. ej.
// al tocar "Ver" en una notificación push) directo a la sección correspondiente.
export const navigationRef = createNavigationContainerRef();

// ── Error Boundary ────────────────────────────────────────────────────────────
interface EBState { hasError: boolean; errorMsg: string }
class AppErrorBoundary extends Component<{ children: React.ReactNode }, EBState> {
  constructor(props: any) {
    super(props);
    this.state = { hasError: false, errorMsg: '' };
  }
  static getDerivedStateFromError(error: any): EBState {
    return { hasError: true, errorMsg: error?.message ?? String(error) };
  }
  componentDidCatch(error: any, info: any) {
    reportarError(error, 'ErrorBoundary', String(info?.componentStack ?? ''));
  }
  render() {
    if (this.state.hasError) {
      return (
        <View style={eb.root}>
          <Text style={eb.title}>Error al iniciar la app móvil</Text>
          <Text style={eb.msg}>{this.state.errorMsg || 'Error desconocido'}</Text>
          <TouchableOpacity
            style={eb.btn}
            onPress={() => {
              userStore.clear();
              this.setState({ hasError: false, errorMsg: '' });
            }}
          >
            <Text style={eb.btnText}>Cerrar sesión y reintentar</Text>
          </TouchableOpacity>
        </View>
      );
    }
    return this.props.children as React.ReactElement;
  }
}
const eb = StyleSheet.create({
  root:    { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: '#f8fafc', padding: 32 },
  title:   { fontSize: 18, fontWeight: '800', color: '#dc2626', textAlign: 'center', marginBottom: 12 },
  msg:     { fontSize: 13, color: '#64748b', textAlign: 'center', marginBottom: 24, lineHeight: 20 },
  btn:     { backgroundColor: '#449D3A', borderRadius: 12, paddingHorizontal: 24, paddingVertical: 14 },
  btnText: { color: '#fff', fontWeight: '700', fontSize: 15 },
});

// ── Main App ──────────────────────────────────────────────────────────────────
export default function App() {
  const [isLoading,    setIsLoading]    = useState(true);
  const [initialRoute, setInitialRoute] = useState<string>('Login');

  useEffect(() => {
    instalarManejadorGlobal();

    let didFinish = false;
    const finish = (route: string) => {
      if (didFinish) return;
      didFinish = true;
      setInitialRoute(route);
      setIsLoading(false);
    };

    // Safety timeout: si AsyncStorage no responde en 6s mostramos Login
    const timer = setTimeout(() => {
      if (__DEV__) console.warn('[App] Session restore timed out (6s) — showing Login');
      userStore.clear();
      finish('Login');
    }, 6000);

    userStore.load()
      .then((user) => {
        clearTimeout(timer);
        const role: string | undefined = user?.rolEvento;
        if (user?.id && role && VALID_ROLES.includes(role)) {
          if (role === 'ADMINISTRADOR')  finish('AdminRoot');
          else if (role === 'TECNICO' || role === 'TECNICO_EVENTOS') finish('TecnicoRoot');
          else finish('EmpresaRoot');
        } else {
          if (user) {
            if (__DEV__) console.warn('[App] Stored session invalid (role:', role, ') — clearing');
            userStore.clear();
          }
          finish('Login');
        }
      })
      .catch((err) => {
        clearTimeout(timer);
        reportarError(err, 'restaurar-sesion');
        userStore.clear();
        finish('Login');
      });

    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    const check = () => {
      const user = userStore.get();
      if (user && sessionExpiry(user) <= Date.now()) {
        void userStore.clear().finally(() => {
          if (navigationRef.isReady()) navigationRef.reset({index:0,routes:[{name:'Login' as never}]});
        });
      }
    };
    const timer = setInterval(check, 30000);
    const listener = AppState.addEventListener('change', s => { if (s === 'active') check(); });
    return () => { clearInterval(timer); listener.remove(); };
  }, []);

  if (isLoading) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: '#f8fafc' }}>
        <ActivityIndicator size="large" color="#449D3A" />
        <Text style={{ marginTop: 16, color: '#94a3b8', fontSize: 13 }}>Iniciando...</Text>
      </View>
    );
  }

  return (
    <AppErrorBoundary>
      <SafeAreaProvider>
      <FeedbackProvider>
      <NavigationContainer ref={navigationRef}>
        <Stack.Navigator screenOptions={{ headerShown: false }} initialRouteName={initialRoute}>
          <Stack.Screen name="NoticiaDetalle" component={ArticleDetailScreen} options={{ headerShown: true, title: 'Publicaci\u00f3n' }} />
          <Stack.Screen name="Login"       component={LoginScreen}      />
          <Stack.Screen name="Registro"    component={RegistroScreen}   />
          <Stack.Screen name="Reinscripcion" component={ReinscripcionScreen} />
          <Stack.Screen name="AdminRoot"   component={AdminNavigator}   />
          <Stack.Screen name="TecnicoRoot" component={TecnicoNavigator} />
          <Stack.Screen name="EmpresaRoot" component={EmpresaNavigator} />
        </Stack.Navigator>
        <PushNotifications onOpen={abrirNotificacion} />
        <StatusBar style="dark" />
      </NavigationContainer>
      </FeedbackProvider>
      </SafeAreaProvider>
    </AppErrorBoundary>
  );
}
