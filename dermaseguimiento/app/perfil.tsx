import { Ionicons } from '@expo/vector-icons';
import { router, useFocusEffect } from 'expo-router';
import { ComponentProps, ReactNode, useCallback, useState } from 'react';
import { Text, TouchableOpacity, View } from 'react-native';
import { Aparecer, COLOR, FUENTE, Iniciales, Pantalla, Pildora, Puntito, SOMBRA } from '../components/ui';
import { api, cerrarSesion } from '../lib/api';
import { version } from '../package.json';

type IconName = ComponentProps<typeof Ionicons>['name'];

/** Título de cada grupo del menú. */
function Seccion({ titulo, children }: { titulo: string; children: ReactNode }) {
  return (
    <View style={{ marginTop: 22 }}>
      <Text style={{ fontFamily: FUENTE.textoMedio, fontSize: 15, color: COLOR.textoSuave, marginBottom: 8, marginLeft: 4 }}>{titulo}</Text>
      <Aparecer estilo={{ backgroundColor: COLOR.tarjeta, borderRadius: 24, paddingHorizontal: 6, ...SOMBRA }}>{children}</Aparecer>
    </View>
  );
}

/** Fila del menú: ícono, texto, aviso opcional y flecha. */
function Fila({ icono, texto, onPress, aviso, ultima }: { icono: IconName; texto: string; onPress: () => void; aviso?: number; ultima?: boolean }) {
  return (
    <TouchableOpacity accessibilityRole="button" accessibilityLabel={aviso ? `${texto}, ${aviso} avisos` : texto} onPress={onPress}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 16, paddingHorizontal: 12,
        borderBottomWidth: ultima ? 0 : 1, borderBottomColor: COLOR.borde }}>
      <View style={{ width: 38, height: 38, borderRadius: 12, backgroundColor: COLOR.suave, alignItems: 'center', justifyContent: 'center' }}>
        <Ionicons name={icono} size={20} color={COLOR.primario} />
      </View>
      <Text style={{ flex: 1, fontFamily: FUENTE.textoFuerte, fontSize: 16, color: COLOR.texto }}>{texto}</Text>
      {aviso ? (
        <View style={{ minWidth: 22, height: 22, borderRadius: 11, backgroundColor: COLOR.aviso, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 }}>
          <Text style={{ fontFamily: FUENTE.tituloFuerte, fontSize: 12, color: COLOR.tarjeta }}>{aviso}</Text>
        </View>
      ) : null}
      <Ionicons name="chevron-forward" size={20} color={COLOR.primario} />
    </TouchableOpacity>
  );
}

/** Perfil: datos del profesional y accesos a plan, cuenta, privacidad, encuesta y cierre de sesión. */
export default function PerfilScreen() {
  const [perfil, setPerfil] = useState<any>(null);
  const [noLeidas, setNoLeidas] = useState(0);

  useFocusEffect(
    useCallback(() => {
      (async () => {
        const [pf, nt] = await Promise.all([api('/perfil'), api('/notificaciones')]);
        if (pf.ok) setPerfil(pf.data);
        if (nt.ok) setNoLeidas(nt.data.no_leidas);
      })();
    }, [])
  );

  const partes = (perfil?.nombre ?? '').trim().replace(/^((dra?|lic|ing|mg|prof)\.?\s+)+/i, '').split(/\s+/);
  const nombre = partes[0] ?? '';
  const apellido = partes.length >= 4 ? partes[partes.length - 2] : partes.length > 1 ? partes[partes.length - 1] : '';
  return (
    <Pantalla decorada>
      <Aparecer estilo={{ alignItems: 'center', gap: 8, marginTop: 4 }}>
        <View style={{ padding: 4, borderRadius: 999, borderWidth: 2, borderColor: COLOR.puntito }}>
          <Iniciales nombre={nombre} apellido={apellido} tam={84} />
        </View>
        <Text style={{ fontFamily: FUENTE.display, fontSize: 24, color: COLOR.texto, textAlign: 'center' }}>{perfil?.nombre ?? ' '}</Text>
        <Text style={{ fontFamily: FUENTE.texto, fontSize: 14, color: COLOR.textoSuave }}>{perfil?.email ?? ''}</Text>
        {perfil && <View style={{ alignSelf: 'center' }}><Pildora texto={perfil.rol === 'admin' ? 'Administrador/a' : 'Dermatólogo/a'} icono="medkit-outline" /></View>}
      </Aparecer>

      <Seccion titulo="Mi plan">
        <Fila icono="card-outline" texto="Suscripción y pagos" aviso={noLeidas} onPress={() => router.push('/suscripcion')} />
        <Fila icono="pricetags-outline" texto="Ver planes y precios" onPress={() => router.push('/planes')} ultima />
      </Seccion>

      <Seccion titulo="Seguridad y privacidad">
        <Fila icono="key-outline" texto="Mi cuenta y contraseña" onPress={() => router.push('/cuenta')} />
        <Fila icono="shield-checkmark-outline" texto="Política de privacidad" onPress={() => router.push('/privacidad')} ultima />
      </Seccion>

      <Seccion titulo="Investigación">
        <Fila icono="clipboard-outline" texto="Encuesta de usabilidad (SUS)" onPress={() => router.push('/sus')} ultima />
      </Seccion>

      {perfil?.rol === 'admin' && (
        <Seccion titulo="Administración">
          <Fila icono="settings-outline" texto="Usuarios, auditoría y planes" onPress={() => router.push('/admin')} ultima />
        </Seccion>
      )}

      <TouchableOpacity accessibilityRole="button" onPress={cerrarSesion} style={{ alignSelf: 'center', marginTop: 30, padding: 10 }}>
        <Text style={{ fontFamily: FUENTE.tituloFuerte, fontSize: 18, color: COLOR.error }}>Cerrar sesión</Text>
      </TouchableOpacity>
      <View style={{ alignItems: 'center', gap: 4, marginTop: 8, marginBottom: 12 }}>
        <Puntito tam={40} />
        <Text style={{ fontFamily: FUENTE.titulo, fontSize: 15, color: COLOR.primario }}>DermaSeguimiento</Text>
        <Text style={{ fontFamily: FUENTE.texto, fontSize: 13, color: COLOR.textoSuave }}>Versión {version}</Text>
      </View>
    </Pantalla>
  );
}
