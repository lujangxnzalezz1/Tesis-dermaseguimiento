import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import { Aparecer, Aviso, Boton, BotonDescarga, BotonInforme, COLOR, FUENTE, GraficoEvolucion, ImagenProtegida, Iniciales, Pantalla, Pildora, SOMBRA, Tarjeta, num } from '../components/ui';
import { AnalisisSeguimiento } from '../components/analisis';
import { api, fechaCorta, mensaje } from '../lib/api';
import { CampoFecha, hoyTexto } from '../components/CampoFecha';

const TAM = 10;

/** Dato breve del resumen de cada consulta (valor grande y nombre chico). */
function Dato({ valor, nombre }: { valor: string; nombre: string }) {
  return (
    <View style={{ flex: 1, backgroundColor: COLOR.fondo, borderRadius: 16, paddingVertical: 10, alignItems: 'center' }}>
      <Text style={{ fontFamily: FUENTE.tituloFuerte, fontSize: 17, color: COLOR.texto }}>{valor}</Text>
      <Text style={{ fontFamily: FUENTE.textoMedio, fontSize: 11, color: COLOR.textoSuave }}>{nombre}</Text>
    </View>
  );
}

export default function HistorialScreen() {
  const { pacienteId, nombre, apellido } = useLocalSearchParams<{ pacienteId: string; nombre: string; apellido: string }>();
  const [items, setItems] = useState<any[]>([]);

  const [pagina, setPagina] = useState(1);
  const [desde, setDesde] = useState('');
  const [hasta, setHasta] = useState('');
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [verFiltros, setVerFiltros] = useState(false);
  // La consulta más reciente se muestra abierta; las demás, como resumen (se abren al tocar «Ver análisis»)
  const [abiertos, setAbiertos] = useState<Set<number>>(new Set());
  const [cerrados, setCerrados] = useState<Set<number>>(new Set());
  const actualizar = (nuevo: any) => setItems((xs) => xs.map((x) => (x.id === nuevo.id ? nuevo : x)));
  const pacienteActual = useRef(pacienteId);
  pacienteActual.current = pacienteId;

  const cargar = useCallback(async (p: number) => {
    const re = /^\d{4}-\d{2}-\d{2}$/;
    if ((desde && !re.test(desde)) || (hasta && !re.test(hasta))) return setError('Las fechas deben tener el formato AAAA-MM-DD.');
    setError(null); setCargando(true);
    const qs = `pagina=${p}&tamano=${TAM}${desde ? `&desde=${desde}` : ''}${hasta ? `&hasta=${hasta}` : ''}`;
    const pedido = pacienteId;
    const r = await api(`/pacientes/${pedido}/seguimientos?${qs}`);
    if (pedido !== pacienteActual.current) return; // respuesta de un paciente anterior: se descarta
    setCargando(false);
    if (!r.ok) return setError(mensaje(r, 'No se pudo cargar el historial.'));
    setItems((prev) => (p === 1 ? r.data : [...prev, ...r.data]));
    setPagina(p);
  }, [pacienteId, desde, hasta]);

  // Al cambiar de paciente se vacía la lista antes de cargar la del nuevo (nunca mostrar datos de otro paciente).
  useEffect(() => {
    setItems([]);
    setDesde('');
    setHasta('');
    cargar(1);
  }, [pacienteId]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <Pantalla>
      <View style={{ backgroundColor: COLOR.primario, borderRadius: 28, padding: 20, overflow: 'hidden' }}>
        <View style={{ position: 'absolute', right: -40, top: -40, width: 150, height: 150, borderRadius: 75, backgroundColor: '#3E7C60' }} />
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
          <Iniciales nombre={nombre ?? ''} apellido={apellido ?? ''} tam={58} claro />
          <View style={{ flex: 1 }}>
            <Text style={{ fontFamily: FUENTE.titulo, fontSize: 22, color: COLOR.tarjeta }}>{nombre} {apellido}</Text>
            <Text style={{ fontFamily: FUENTE.texto, fontSize: 13, color: '#D9E8DF' }}>
              {items.length ? `${items.length}${items.length % TAM === 0 ? '+' : ''} ${items.length === 1 ? 'seguimiento' : 'seguimientos'}` : 'Sin seguimientos todavía'}
            </Text>
          </View>
        </View>
        <Boton texto="Nuevo seguimiento" icono="camera-outline" variante="claro" estilo={{ marginTop: 16 }}
          onPress={() => router.push({ pathname: '/procesamiento', params: { pacienteId, nombre, apellido } })} />
      </View>

      {items.length > 0 && <GraficoEvolucion seguimientos={items} />}

      <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', marginTop: 6 }}>
        <Boton texto={verFiltros ? 'Ocultar filtro de fechas' : 'Filtrar por fechas'} icono="calendar-outline" variante="texto" onPress={() => setVerFiltros(!verFiltros)} />
        {items.length > 0 && (
          <BotonDescarga texto="Exportar CSV" icono="grid-outline" variante="texto" nombre="evolucion.csv"
            ruta={`/pacientes/${pacienteId}/reporte.csv${desde || hasta ? `?${[desde && `desde=${desde}`, hasta && `hasta=${hasta}`].filter(Boolean).join('&')}` : ''}`} />
        )}
      </View>
      {verFiltros && (
        <Tarjeta>
          <CampoFecha etiqueta="Desde (opcional)" valor={desde} onCambio={setDesde} maximo={hasta || hoyTexto()} />
          <CampoFecha etiqueta="Hasta (opcional)" valor={hasta} onCambio={setHasta} minimo={desde || undefined} maximo={hoyTexto()} />
          <Boton texto="Aplicar filtro" icono="filter-outline" variante="secundario" onPress={() => cargar(1)} />
        </Tarjeta>
      )}
      {error && <Aviso tipo="error" texto={error} />}
      {cargando && <ActivityIndicator size="large" color={COLOR.primario} style={{ marginVertical: 16 }} />}
      {!cargando && !error && items.length === 0 && <Text style={{ textAlign: 'center', color: COLOR.textoSuave, marginTop: 24, fontFamily: FUENTE.texto }}>No hay seguimientos para mostrar.</Text>}
      {items.map((s, i) => {
        const abierto = abiertos.has(s.id) || (i === 0 && !cerrados.has(s.id));
        const alternar = () => {
          if (abierto) { setCerrados((c) => new Set(c).add(s.id)); setAbiertos((a) => { const n = new Set(a); n.delete(s.id); return n; }); }
          else { setAbiertos((a) => new Set(a).add(s.id)); setCerrados((c) => { const n = new Set(c); n.delete(s.id); return n; }); }
        };
        return (
          <Aparecer key={s.id} estilo={{ marginTop: 16, backgroundColor: COLOR.tarjeta, borderRadius: 28, padding: 16, ...SOMBRA }}>
            {/* Resumen de la consulta: siempre visible */}
            <View style={{ flexDirection: 'row', gap: 14, alignItems: 'center' }}>
              <View style={{ width: 64, height: 64, borderRadius: 18, overflow: 'hidden', backgroundColor: COLOR.arena }}>
                <ImagenProtegida url={s.url_imagen_alineada} estilo={{ width: 64, height: 64, marginTop: 0, borderRadius: 0 }} />
              </View>
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={{ fontFamily: FUENTE.textoMedio, fontSize: 12, color: COLOR.textoSuave }}>
                  {i === 0 ? 'Última consulta' : `Consulta anterior`}
                </Text>
                <Text style={{ fontFamily: FUENTE.titulo, fontSize: 18, color: COLOR.texto }}>{fechaCorta(s.fecha)}</Text>
                {s.interpretacion?.magnitud_color ? <Pildora texto={`Cambio ${s.interpretacion.magnitud_color}`} icono="color-palette-outline" /> : null}
              </View>
            </View>
            <View style={{ flexDirection: 'row', gap: 8, marginTop: 14 }}>
              <Dato valor={num(s.delta_e_promedio)} nombre="Color (ΔE)" />
              {s.manchas_pct_nueva != null && <Dato valor={`${num(s.manchas_pct_nueva)} %`} nombre="Manchas" />}
              {s.lesiones_nueva != null && <Dato valor={String(s.lesiones_nueva)} nombre="Lesiones" />}
            </View>
            {/* Acciones a la vista: ver el análisis y descargar el informe */}
            <BotonInforme seguimientoId={s.id} texto="Descargar informe PDF" variante="primario" estilo={{ marginTop: 14 }} />
            <Boton texto={abierto ? 'Ocultar análisis' : 'Ver análisis completo'} icono={abierto ? 'chevron-up' : 'eye-outline'} variante="secundario" onPress={alternar} estilo={{ marginTop: 8 }} />

            {abierto && <AnalisisSeguimiento s={s} alActualizar={actualizar} />}
          </Aparecer>
        );
      })}
      {items.length > 0 && items.length % TAM === 0 && !cargando && (
        <Boton texto="Cargar más" icono="chevron-down" variante="secundario" onPress={() => cargar(pagina + 1)} />
      )}
    </Pantalla>
  );
}
