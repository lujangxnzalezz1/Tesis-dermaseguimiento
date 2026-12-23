import * as ImagePicker from 'expo-image-picker';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { ComponentProps, ReactNode } from 'react';
import { Image, Platform, Text, View } from 'react-native';
import { avisar, elegirOrigenFoto } from '../lib/dialogo';
import { Aparecer, Aviso, Boton, BotonInforme, ImagenProtegida, Iniciales, Pantalla, Pildora, HojaPlan, SOMBRA, COLOR, FUENTE } from '../components/ui';
import { AnalisisSeguimiento } from '../components/analisis';
import { api, fechaCorta, mensaje } from '../lib/api';
import { tomarFotoPendiente } from '../lib/capturaStore';

const MAX_MB = 10;

/** Paso numerado del proceso (1 referencia, 2 foto de hoy, 3 procesar), con su contenido en una tarjeta. */
function Paso({ numero, titulo, listo, icono, children }: { numero: number; titulo: string; listo?: boolean; icono: ComponentProps<typeof Ionicons>['name']; children: ReactNode }) {
  return (
    <Aparecer estilo={{ backgroundColor: COLOR.tarjeta, borderRadius: 26, padding: 16, marginTop: 14, ...SOMBRA }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 10 }}>
        <View style={{ width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center', backgroundColor: listo ? COLOR.primario : COLOR.suave }}>
          {listo ? <Ionicons name="checkmark" size={18} color={COLOR.tarjeta} />
            : <Text style={{ fontFamily: FUENTE.tituloFuerte, color: COLOR.primario }}>{numero}</Text>}
        </View>
        <Text style={{ flex: 1, fontFamily: FUENTE.titulo, fontSize: 17, color: COLOR.texto }}>{titulo}</Text>
        <Ionicons name={icono} size={20} color={COLOR.textoSuave} />
      </View>
      {children}
    </Aparecer>
  );
}

/** Lugar de la foto: la imagen elegida o un recuadro vacío que invita a tomarla. */
function Hueco({ children }: { children?: ReactNode }) {
  return children ? <>{children}</> : (
    <View style={{ height: 150, borderRadius: 20, borderWidth: 2, borderStyle: 'dashed', borderColor: COLOR.bordeCampo, backgroundColor: COLOR.fondo, alignItems: 'center', justifyContent: 'center', gap: 6 }}>
      <Ionicons name="happy-outline" size={34} color={COLOR.dorado} />
      <Text style={{ fontFamily: FUENTE.textoMedio, fontSize: 13, color: COLOR.textoSuave }}>Todavía sin foto</Text>
    </View>
  );
}
type Imagen = { uri: string; nombre: string; tipo: string } | null;

function extraer(resultado: ImagePicker.ImagePickerResult): { imagen: Imagen; error?: string } {
  if (resultado.canceled || !resultado.assets?.length) return { imagen: null };
  const a = resultado.assets[0];
  const tipo = (a.mimeType || 'image/jpeg').toLowerCase();
  if (!['image/jpeg', 'image/jpg', 'image/png', 'image/webp'].includes(tipo)) {
    return { imagen: null, error: 'Ese formato no está permitido. Usá una foto JPG, PNG o WEBP.' };
  }
  if (a.fileSize && a.fileSize > MAX_MB * 1024 * 1024) {
    return { imagen: null, error: `La foto pesa más de ${MAX_MB} MB. Sacala con menor resolución.` };
  }
  return { imagen: { uri: a.uri, nombre: a.fileName || a.uri.split('/').pop() || 'foto.jpg', tipo } };
}

async function adjuntar(fd: FormData, campo: string, img: NonNullable<Imagen>) {
  if (Platform.OS === 'web') {
    fd.append(campo, await (await fetch(img.uri)).blob(), img.nombre);
  } else {
    fd.append(campo, { uri: img.uri, name: img.nombre, type: img.tipo } as any);
  }
}

async function elegir(origen: 'galeria' | 'camara') {
  const permiso = origen === 'galeria' ? await ImagePicker.requestMediaLibraryPermissionsAsync() : await ImagePicker.requestCameraPermissionsAsync();
  if (!permiso.granted) {
    avisar('Permiso necesario', origen === 'galeria' ? 'Necesitamos acceso a tus fotos para continuar.' : 'Necesitamos acceso a la cámara para continuar.');
    return { imagen: null };
  }
  const opciones: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.8 };
  return extraer(origen === 'galeria' ? await ImagePicker.launchImageLibraryAsync(opciones) : await ImagePicker.launchCameraAsync(opciones));
}

export default function ProcesamientoScreen() {
  const { pacienteId, nombre, apellido } = useLocalSearchParams<{ pacienteId: string; nombre: string; apellido: string }>();
  const [ref, setRef] = useState<Imagen>(null);
  const [nueva, setNueva] = useState<Imagen>(null);
  const [procesando, setProcesando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sinPlan, setSinPlan] = useState(false);
  const [hojaPlan, setHojaPlan] = useState(false);
  const [res, setRes] = useState<any>(null);
  const [base, setBase] = useState<{ url: string; fecha: string } | null>(null);

  // Si el paciente ya tiene consultas, la referencia es la foto de la primera (línea de base).
  // Al cambiar de paciente se descarta todo lo del anterior (referencia, fotos, resultado).
  useEffect(() => {
    setBase(null); setRef(null); setNueva(null); setRes(null); setError(null); setSinPlan(false);
    let vigente = true;
    api(`/pacientes/${pacienteId}/referencia`).then((r) => {
      if (vigente && r.ok && r.data.existe) setBase({ url: r.data.url, fecha: r.data.fecha });
    });
    return () => { vigente = false; };
  }, [pacienteId]);

  // Recoge la foto tomada con la cámara guiada al volver de esa pantalla.
  useFocusEffect(useCallback(() => {
    const p = tomarFotoPendiente(String(pacienteId));
    if (!p) return;
    setError(null);
    (p.destino === 'referencia' ? setRef : setNueva)(p.foto);
  }, [pacienteId]));

  const conGuia = (destino: 'referencia' | 'nueva') =>
    router.push({ pathname: '/captura', params: { pacienteId, destino } });

  const pedir = (poner: (i: Imagen) => void) =>
    elegirOrigenFoto(async (origen) => {
      const r = await elegir(origen);
      if (r.error) setError(r.error);
      else if (r.imagen) { setError(null); poner(r.imagen); }
    });

  const procesar = async () => {
    setError(null); setSinPlan(false);
    if (!nueva) return setError('Tomá o elegí la nueva captura antes de procesar.');
    if (!ref && !base) return setError('Es la primera consulta: también necesitás una foto de referencia.');
    setProcesando(true); setRes(null);
    const fd = new FormData();
    fd.append('paciente_id', pacienteId);
    if (ref) await adjuntar(fd, 'imagen_referencia', ref);
    await adjuntar(fd, 'imagen_nueva', nueva);
    const r = await api('/procesar-seguimiento', { method: 'POST', multipart: fd });
    setProcesando(false);
    if (!r.ok) {
      // Plan sin análisis de fotos: hoja desde abajo (donde está el botón que tocó) y queda el acceso a los planes arriba
      if (r.status === 402) { setSinPlan(true); return setHojaPlan(true); }
      return setError(mensaje(r, 'No se pudo procesar. Intentá de nuevo.'));
    }
    setRes(r.data);
  };

  return (
    <Pantalla>
      {/* Encabezado con el paciente, igual que en el historial */}
      <View style={{ backgroundColor: COLOR.primario, borderRadius: 28, padding: 20, overflow: 'hidden' }}>
        <View style={{ position: 'absolute', right: -40, top: -40, width: 150, height: 150, borderRadius: 75, backgroundColor: '#3E7C60' }} />
        <Text style={{ fontFamily: FUENTE.textoMedio, fontSize: 13, color: '#D9E8DF', marginBottom: 8 }}>Nuevo seguimiento</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
          <Iniciales nombre={nombre ?? ''} apellido={apellido ?? ''} tam={52} claro />
          <Text style={{ flex: 1, fontFamily: FUENTE.titulo, fontSize: 21, color: COLOR.tarjeta }}>{nombre} {apellido}</Text>
        </View>
      </View>
      {error && <Aviso tipo="error" texto={error} />}
      <HojaPlan visible={hojaPlan} titulo="Tu plan no incluye el análisis de fotos"
        mensaje="Tus pacientes y fotos siguen guardados. Para analizar y comparar, renová o elegí un plan Premium." onCerrar={() => setHojaPlan(false)} />
      {sinPlan && <Boton texto="Ver planes y suscripción" icono="card-outline" onPress={() => router.push('/suscripcion')} />}

      <Paso numero={1} titulo="Foto de referencia" icono="images-outline" listo={!!(ref || base)}>
        {base && !ref ? (
          <>
            <Pildora texto={`Primera consulta · ${fechaCorta(base.fecha)}`} icono="time-outline" />
            <ImagenProtegida url={base.url} />
            <Boton texto="Usar otra foto" icono="swap-horizontal" variante="texto" onPress={() => pedir(setRef)} />
          </>
        ) : (
          <>
            <Hueco>{ref && <Image source={{ uri: ref.uri }} style={{ width: '100%', height: 240, borderRadius: 20, backgroundColor: COLOR.arena }} resizeMode="contain" />}</Hueco>
            <Boton texto={ref ? 'Cambiar con la cámara guiada' : 'Tomar con la cámara guiada'} icono="scan-outline" estilo={{ marginTop: 10 }} onPress={() => conGuia('referencia')} />
            <Boton texto="Elegir de la galería" icono="image-outline" variante="texto" onPress={() => pedir(setRef)} />
          </>
        )}
      </Paso>

      <Paso numero={2} titulo="Foto de hoy" icono="camera-outline" listo={!!nueva}>
        <Hueco>{nueva && <Image source={{ uri: nueva.uri }} style={{ width: '100%', height: 240, borderRadius: 20, backgroundColor: COLOR.arena }} resizeMode="contain" />}</Hueco>
        <Boton texto={nueva ? 'Repetir con la cámara guiada' : 'Tomar con la cámara guiada'} icono="scan-outline" estilo={{ marginTop: 10 }} onPress={() => conGuia('nueva')} />
        <Boton texto="Elegir de la galería" icono="image-outline" variante="texto" onPress={() => pedir(setNueva)} />
      </Paso>

      <Boton texto={procesando ? 'Alineando y analizando…' : 'Analizar las fotos'} icono="sparkles-outline" estilo={{ marginTop: 18 }} onPress={procesar} cargando={procesando} />
      <Text style={{ fontFamily: FUENTE.texto, fontSize: 12, color: COLOR.textoSuave, textAlign: 'center', marginTop: 8 }}>
        Resultados de apoyo: la interpretación clínica es del profesional.
      </Text>

      {res && (
        <Aparecer estilo={{ marginTop: 18, backgroundColor: COLOR.tarjeta, borderRadius: 28, padding: 16, ...SOMBRA }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: COLOR.suave, alignItems: 'center', justifyContent: 'center' }}>
              <Ionicons name="checkmark-done" size={22} color={COLOR.primario} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={{ fontFamily: FUENTE.titulo, fontSize: 18, color: COLOR.texto }}>Análisis listo</Text>
              {res.tiempo_procesamiento_ms != null && (
                <Text style={{ fontFamily: FUENTE.texto, fontSize: 13, color: COLOR.textoSuave }}>Fotos alineadas y comparadas en {(res.tiempo_procesamiento_ms / 1000).toFixed(1)} s</Text>
              )}
            </View>
          </View>
          <BotonInforme seguimientoId={res.id} texto="Descargar informe PDF" variante="primario" estilo={{ marginTop: 14 }} />
          <AnalisisSeguimiento s={res} alActualizar={setRes} />
        </Aparecer>
      )}
    </Pantalla>
  );
}
