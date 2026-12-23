import * as WebBrowser from 'expo-web-browser';
import { Ionicons } from '@expo/vector-icons';
import { ComponentProps, ReactNode, useCallback, useState } from 'react';
import { ActivityIndicator, Modal, ScrollView, Text, TouchableOpacity, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { Aparecer, Aviso, Boton, Campo, COLOR, Confirmar, Pantalla, Pildora, SOMBRA, Tarjeta, FUENTE, Toast } from '../components/ui';
import { api, fechaCorta, formatoMonto, mensaje } from '../lib/api';
import { descargarComprobante as descargarPdf } from '../lib/comprobantes';
import { olvidarMora } from '../lib/mora';
import { ESTADO_PAGO, EVENTO_HISTORIAL, precioPlan } from '../lib/planes';

const ETIQUETA_ESTADO: Record<string, string> = {
  prueba: 'Período de prueba', activa: 'Activa', vencida: 'Vencida', cancelada: 'Cancelada (activa hasta el vencimiento)', pendiente_pago: 'Pendiente de pago',
};

type IconName = ComponentProps<typeof Ionicons>['name'];
type Pestana = 'plan' | 'pagos' | 'avisos' | 'historial';

// Ícono y colores de cada estado de pago (como los movimientos de una billetera)
const ESTILO_PAGO: Record<string, { icono: IconName; fondo: string; color: string; texto: string }> = {
  aprobado: { icono: 'receipt-outline', fondo: COLOR.suave, color: COLOR.primario, texto: 'Pago aprobado' },
  pendiente: { icono: 'time-outline', fondo: COLOR.amarillo, color: COLOR.aviso, texto: 'Pago pendiente' },
  rechazado: { icono: 'close-outline', fondo: '#FBE9E7', color: COLOR.error, texto: 'Pago rechazado' },
  cancelado: { icono: 'close-outline', fondo: '#FBE9E7', color: COLOR.error, texto: 'Pago cancelado' },
  vencido: { icono: 'hourglass-outline', fondo: COLOR.arena, color: COLOR.textoSuave, texto: 'Pago vencido' },
};
const ICONO_EVENTO: Record<string, IconName> = {
  alta: 'sparkles-outline', renovacion: 'refresh-outline', cambio_plan: 'swap-horizontal-outline', cancelacion: 'close-circle-outline',
  vencimiento: 'hourglass-outline', baja_programada: 'arrow-down-circle-outline',
};

const aFecha = (iso: string) => new Date(iso.endsWith('Z') || iso.includes('+') ? iso : iso + 'Z'); // el servidor guarda UTC
const diaLargo = (iso: string) => aFecha(iso).toLocaleDateString('es-PY', { day: 'numeric', month: 'long' });
const hora = (iso: string) => aFecha(iso).toLocaleTimeString('es-PY', { hour: '2-digit', minute: '2-digit' });

/** Agrupa los elementos por día («22 de diciembre») manteniendo el orden. */
function porDia<T extends { fecha: string }>(items: T[]): [string, T[]][] {
  const grupos: [string, T[]][] = [];
  for (const it of items) {
    const d = diaLargo(it.fecha);
    const ultimo = grupos[grupos.length - 1];
    if (ultimo && ultimo[0] === d) ultimo[1].push(it); else grupos.push([d, [it]]);
  }
  return grupos;
}

/** Lista agrupada por día, en una tarjeta por fecha. */
function ListaPorDia<T extends { fecha: string }>({ items, vacio, fila }: { items: T[]; vacio: string; fila: (x: T, ultima: boolean) => ReactNode }) {
  if (items.length === 0) return <Text style={{ fontFamily: FUENTE.texto, color: COLOR.textoSuave, textAlign: 'center', marginTop: 24 }}>{vacio}</Text>;
  return (
    <>
      {porDia(items).map(([dia, xs]) => (
        <Aparecer key={dia} estilo={{ marginTop: 16 }}>
          <Text style={{ fontFamily: FUENTE.titulo, fontSize: 16, color: COLOR.texto, marginBottom: 8, marginLeft: 4 }}>{dia}</Text>
          <View style={{ backgroundColor: COLOR.tarjeta, borderRadius: 24, paddingHorizontal: 6, ...SOMBRA }}>
            {xs.map((x, i) => <View key={i}>{fila(x, i === xs.length - 1)}</View>)}
          </View>
        </Aparecer>
      ))}
    </>
  );
}

/** Fila de movimiento: ícono redondo, título, detalle y, a la derecha, un valor. */
function Movimiento({ icono, fondo, color, titulo, detalle, derecha, colorDerecha, ultima, onPress }: {
  icono: IconName; fondo: string; color: string; titulo: string; detalle?: string; derecha?: string; colorDerecha?: string; ultima?: boolean; onPress?: () => void;
}) {
  const Contenedor: any = onPress ? TouchableOpacity : View;
  return (
    <Contenedor {...(onPress ? { onPress, accessibilityRole: 'button', accessibilityLabel: `${titulo}${derecha ? `, ${derecha}` : ''}` } : {})}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 14, paddingHorizontal: 10, borderBottomWidth: ultima ? 0 : 1, borderBottomColor: COLOR.borde }}>
      <View style={{ width: 46, height: 46, borderRadius: 23, backgroundColor: fondo, alignItems: 'center', justifyContent: 'center' }}>
        <Ionicons name={icono} size={22} color={color} />
      </View>
      <View style={{ flex: 1 }}>
        <Text numberOfLines={2} style={{ fontFamily: FUENTE.textoFuerte, fontSize: 15, color: COLOR.texto }}>{titulo}</Text>
        {detalle ? <Text numberOfLines={3} style={{ fontFamily: FUENTE.texto, fontSize: 13, color: COLOR.textoSuave, marginTop: 2 }}>{detalle}</Text> : null}
      </View>
      {derecha ? <Text style={{ fontFamily: FUENTE.tituloFuerte, fontSize: 15, color: colorDerecha ?? COLOR.texto }}>{derecha}</Text> : null}
      {onPress && <Ionicons name="chevron-forward" size={18} color={COLOR.textoSuave} />}
    </Contenedor>
  );
}

/** Fila del detalle: etiqueta a la izquierda y valor a la derecha. */
function Dato({ etiqueta, valor }: { etiqueta: string; valor: string }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12, paddingVertical: 10 }}>
      <Text style={{ fontFamily: FUENTE.texto, fontSize: 15, color: COLOR.textoSuave }}>{etiqueta}</Text>
      <Text style={{ flex: 1, textAlign: 'right', fontFamily: FUENTE.textoFuerte, fontSize: 15, color: COLOR.texto }}>{valor}</Text>
    </View>
  );
}

/** Detalle de un pago, al estilo del comprobante de una transferencia. */
function DetallePago({ pago, alCerrar, alDescargar }: { pago: any; alCerrar: () => void; alDescargar: () => void }) {
  const e = ESTILO_PAGO[pago.estado] ?? ESTILO_PAGO.pendiente;
  return (
    <Modal visible animationType="slide" onRequestClose={alCerrar}>
      <View style={{ flex: 1, backgroundColor: COLOR.fondo }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingTop: 14, paddingBottom: 6 }}>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Volver" onPress={alCerrar} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name="chevron-back" size={28} color={COLOR.primario} />
          </TouchableOpacity>
          <Text style={{ flex: 1, textAlign: 'center', fontFamily: FUENTE.titulo, fontSize: 18, color: COLOR.texto, marginRight: 44 }}>Detalle</Text>
        </View>
        <ScrollView contentContainerStyle={{ alignItems: 'center', padding: 20, paddingBottom: 40 }}>
          <View style={{ width: '100%', maxWidth: 520, alignItems: 'center' }}>
            <View style={{ width: 96, height: 96, borderRadius: 28, backgroundColor: e.fondo, alignItems: 'center', justifyContent: 'center', ...SOMBRA }}>
              <Ionicons name={e.icono} size={46} color={e.color} />
              {pago.estado === 'aprobado' && (
                <View style={{ position: 'absolute', right: -6, bottom: -6, width: 34, height: 34, borderRadius: 17, backgroundColor: COLOR.ok, borderWidth: 3, borderColor: COLOR.fondo, alignItems: 'center', justifyContent: 'center' }}>
                  <Ionicons name="checkmark" size={18} color={COLOR.tarjeta} />
                </View>
              )}
            </View>
            <Text style={{ fontFamily: FUENTE.display, fontSize: 24, color: COLOR.texto, marginTop: 16 }}>Pago de suscripción</Text>
            <View style={{ width: '100%', backgroundColor: COLOR.tarjeta, borderRadius: 28, padding: 22, marginTop: 20, overflow: 'hidden', ...SOMBRA }}>
              <View style={{ position: 'absolute', right: -50, top: -50, width: 170, height: 170, borderRadius: 85, backgroundColor: COLOR.suave }} />
              <Text style={{ fontFamily: FUENTE.textoMedio, fontSize: 15, color: COLOR.texto }}>{pago.estado === 'aprobado' ? 'Pagaste' : 'Monto'}</Text>
              <Text style={{ fontFamily: FUENTE.display, fontSize: 36, color: COLOR.primario, marginBottom: 14 }}>{formatoMonto(pago.monto, pago.moneda)}</Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, marginBottom: 10 }}>
                <View style={{ width: 54, height: 54, borderRadius: 27, backgroundColor: COLOR.primario, alignItems: 'center', justifyContent: 'center' }}>
                  <Ionicons name="sparkles" size={24} color={COLOR.dorado} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={{ fontFamily: FUENTE.tituloFuerte, fontSize: 17, color: COLOR.texto }}>{pago.plan}</Text>
                  <Text style={{ fontFamily: FUENTE.texto, fontSize: 14, color: COLOR.textoSuave }}>DermaSeguimiento · AdamsPay</Text>
                </View>
              </View>
              <Dato etiqueta="Fecha y hora" valor={`${diaLargo(pago.fecha)} · ${hora(pago.fecha)}`} />
              <Dato etiqueta="Tipo" valor={EVENTO_HISTORIAL[pago.tipo] ?? 'Suscripción'} />
              {pago.referencia && <Dato etiqueta="Referencia" valor={pago.referencia} />}
              <Dato etiqueta="Estado" valor={e.texto} />
              {pago.comprobante_numero && <Dato etiqueta="Comprobante" valor={pago.comprobante_numero} />}
              <View style={{ borderTopWidth: 1, borderStyle: 'dashed', borderColor: COLOR.bordeCampo, marginVertical: 12 }} />
              {pago.comprobante_id ? (
                <Boton texto="Descargar comprobante (PDF)" icono="download-outline" onPress={alDescargar} />
              ) : (
                <Text style={{ fontFamily: FUENTE.texto, fontSize: 14, color: COLOR.aviso, textAlign: 'center' }}>
                  {pago.estado === 'pendiente' ? 'El comprobante se genera cuando la pasarela confirma el pago.' : 'Este pago no generó comprobante: no se realizó ningún cobro.'}
                </Text>
              )}
            </View>
          </View>
        </ScrollView>
      </View>
    </Modal>
  );
}

export default function SuscripcionScreen() {
  const [susc, setSusc] = useState<any>(null);
  const [planes, setPlanes] = useState<any[]>([]);
  const [pagos, setPagos] = useState<any[]>([]);
  const [notifs, setNotifs] = useState<any[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [elegido, setElegido] = useState<any>(null);
  const [cotizacion, setCotizacion] = useState<any>(null);
  const [cancelando, setCancelando] = useState(false);
  const [historial, setHistorial] = useState<any[]>([]);
  const [documento, setDocumento] = useState('');
  const [telefono, setTelefono] = useState('');
  const [pestana, setPestana] = useState<Pestana>('plan');
  const [detalle, setDetalle] = useState<any>(null);
  const [sinLeer, setSinLeer] = useState(0);

  const cargar = useCallback(async () => {
    const [s, p, pg, n, h] = await Promise.all([
      api('/suscripcion'), api('/planes', { auth: false }), api('/pagos?tamano=10'), api('/notificaciones'), api('/suscripcion/historial'),
    ]);
    olvidarMora();
    if (s.ok) setSusc(s.data); else setError(mensaje(s));
    if (p.ok) setPlanes(p.data.planes);
    if (pg.ok) setPagos(pg.data.items);
    if (h.ok) setHistorial(h.data.slice(0, 10));
    if (n.ok) {
      setNotifs(n.data.items.slice(0, 20));
      setSinLeer(n.data.no_leidas);
      n.data.items.filter((x: any) => !x.leida).forEach((x: any) => api(`/notificaciones/${x.id}/leida`, { method: 'POST' }));
    }
  }, []);

  useFocusEffect(useCallback(() => { cargar(); }, [cargar]));

  const esperarResultado = async (pagoId: number) => {
    for (let i = 0; i < 90; i++) { // hasta 3 minutos para completar el pago
      const r = await api(`/pagos/${pagoId}`);
      if (r.ok && r.data.estado !== 'pendiente') return r.data.estado as string;
      await new Promise((res) => setTimeout(res, 2000));
    }
    return 'pendiente';
  };

  /** Antes de ir a la pasarela se muestra el importe exacto y el crédito por el tiempo no usado. */
  const elegir = async (plan: any) => {
    setError(null); setInfo(null); setOcupado(plan.codigo);
    const r = await api(`/suscripcion/cotizacion?plan_codigo=${encodeURIComponent(plan.codigo)}`);
    setOcupado(null);
    if (!r.ok) return setError(mensaje(r));
    if (r.data.accion === 'ninguna') return setInfo('Ya estás en ese plan. No hace falta ningún cambio.');
    setCotizacion(r.data); setElegido(plan);
  };

  const textoConfirmacion = (): string => {
    if (!elegido || !cotizacion) return '';
    if (cotizacion.accion === 'programar') {
      return `Vas a pasar al plan «${elegido.nombre}» cuando termine tu período actual. Hasta entonces conservás tus funciones. No se cobra nada ahora y no se hacen reembolsos por bajas de plan.`;
    }
    const m = cotizacion.moneda;
    const lineas = [`Plan: ${elegido.nombre}`, `Precio: ${formatoMonto(cotizacion.precio, m)}`];
    if (Number(cotizacion.credito) > 0) lineas.push(`Crédito por el tiempo no usado de tu plan actual: − ${formatoMonto(cotizacion.credito, m)}`);
    lineas.push(`Total a pagar: ${formatoMonto(cotizacion.monto, m)} (incluye IVA 10 %: ${formatoMonto(cotizacion.iva_incluido, m)})`);
    lineas.push(Number(cotizacion.monto) > 0 ? 'Al continuar te llevamos a la pasarela de pago.' : 'El crédito cubre todo el importe: el cambio se aplica sin pagar.');
    return lineas.join('\n');
  };

  const contratar = async () => {
    const plan = elegido; setElegido(null); setCotizacion(null); setError(null); setInfo(null);
    setOcupado(plan.codigo);
    const datos: Record<string, string> = { plan_codigo: plan.codigo };
    if (documento.trim()) datos.documento = documento.trim();
    if (telefono.trim()) datos.telefono = telefono.trim();
    const r = await api('/suscripcion/checkout', { method: 'POST', json: datos });
    if (!r.ok) { setOcupado(null); return setError(mensaje(r)); }
    if (r.data.accion !== 'pago') { setOcupado(null); setInfo(r.data.mensaje); return cargar(); }
    await WebBrowser.openBrowserAsync(r.data.url_pago); // pasarela de pago
    const estado = await esperarResultado(r.data.pago_id);
    setOcupado(null);
    if (estado === 'aprobado') setInfo('¡Pago aprobado! Tu suscripción ya está activa y el comprobante quedó registrado.');
    else if (estado === 'rechazado') setError('El pago fue rechazado. No se te cobró nada; podés intentar con otro medio de pago.');
    else if (estado === 'cancelado') setError('Cancelaste el pago. No se realizó ningún cobro.');
    else if (estado === 'vencido') setError('El plazo para pagar venció. No se realizó ningún cobro; podés iniciar el pago de nuevo.');
    else setInfo('Tu pago sigue pendiente. Cuando la pasarela lo confirme se actualizará esta pantalla.');
    cargar();
  };

  const cancelar = async (motivo: string) => {
    setCancelando(false); setError(null); setInfo(null);
    const r = await api('/suscripcion/cancelar', { method: 'POST', json: { motivo, confirmar: true } });
    if (!r.ok) return setError(mensaje(r));
    setInfo(r.data.mensaje); cargar();
  };

  const descargarComprobante = async (id: number, numero: string) => {
    setError(null);
    const problema = await descargarPdf(id, numero);
    if (problema) setError(problema);
  };

  if (!susc && !error) return <Pantalla><ActivityIndicator size="large" color={COLOR.primario} /></Pantalla>;

  const actual = susc?.plan?.codigo;
  const puedeCancelar = susc && susc.plan.periodicidad !== 'gratuito' && ['prueba', 'activa'].includes(susc.estado) && !susc.es_prueba;

  const dias = susc?.dias_restantes;
  // Duración de referencia para la barra (si se acumularon renovaciones, la barra usa los días que quedan)
  const periodo = Math.max(susc?.plan?.periodicidad === 'anual' ? 365 : 30, dias ?? 0);
  const PESTANAS: { clave: Pestana; texto: string; icono: IconName; marca?: number }[] = [
    { clave: 'plan', texto: 'Mi plan', icono: 'sparkles-outline' },
    { clave: 'pagos', texto: 'Pagos', icono: 'receipt-outline' },
    { clave: 'avisos', texto: 'Avisos', icono: 'notifications-outline', marca: sinLeer },
    { clave: 'historial', texto: 'Historial', icono: 'time-outline' },
  ];

  return (
    <Pantalla decorada>
      {error && <Aviso tipo="error" texto={error} />}
      {info && <Toast key={info} texto={info} />}
      {susc && (
        <Aparecer estilo={{ backgroundColor: COLOR.primario, borderRadius: 28, padding: 20, overflow: 'hidden' }}>
          <View style={{ position: 'absolute', right: -40, top: -40, width: 150, height: 150, borderRadius: 75, backgroundColor: '#3E7C60' }} />
          <Text style={{ fontFamily: FUENTE.textoFuerte, fontSize: 12, color: COLOR.dorado, letterSpacing: 0.5 }}>TU PLAN</Text>
          <Text style={{ fontFamily: FUENTE.display, fontSize: 26, color: COLOR.tarjeta, marginTop: 2 }}>{susc.plan.nombre}</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
            <Pildora texto={ETIQUETA_ESTADO[susc.estado] ?? susc.estado} icono="ellipse" fondo={COLOR.fondo} />
            <Pildora texto={susc.funciones_avanzadas ? 'Análisis de fotos incluido' : 'Sin análisis de fotos'} icono={susc.funciones_avanzadas ? 'checkmark' : 'lock-closed-outline'}
              fondo={susc.funciones_avanzadas ? COLOR.lima : COLOR.durazno} color={COLOR.primarioOscuro} />
          </View>
          {susc.fecha_vencimiento && dias != null && (
            <View style={{ marginTop: 16 }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                <Text style={{ fontFamily: FUENTE.texto, fontSize: 13, color: '#D9E8DF' }}>{susc.estado === 'vencida' ? 'Venció' : 'Vence'} el {fechaCorta(susc.fecha_vencimiento).split(',')[0]}</Text>
                {susc.estado !== 'vencida' && <Text style={{ fontFamily: FUENTE.tituloFuerte, fontSize: 13, color: COLOR.tarjeta }}>{dias} {dias === 1 ? 'día' : 'días'}</Text>}
              </View>
              <View style={{ height: 8, borderRadius: 4, backgroundColor: 'rgba(255,255,255,0.18)', marginTop: 6, overflow: 'hidden' }}>
                <View style={{ width: `${Math.max(4, Math.min(100, (dias / periodo) * 100))}%`, height: 8, borderRadius: 4, backgroundColor: dias <= 7 ? COLOR.durazno : COLOR.lima }} />
              </View>
            </View>
          )}
          {susc.plan_siguiente && <Text style={{ fontFamily: FUENTE.texto, fontSize: 13, color: '#D9E8DF', marginTop: 10 }}>Próximo plan: {susc.plan_siguiente.nombre}, al terminar el período pagado.</Text>}
          {susc.pago_pendiente && <Aviso tipo="aviso" texto="Tenés un pago pendiente de confirmación." />}
          {susc.estado === 'vencida' && <Aviso tipo="aviso" texto="Tu suscripción venció: el análisis de fotos está bloqueado. Renovala en «Mi plan»." />}
        </Aparecer>
      )}

      {/* Pestañas, como en una billetera: el plan, los pagos, los avisos y el historial por separado */}
      <View style={{ flexDirection: 'row', backgroundColor: COLOR.tarjeta, borderRadius: 22, padding: 5, gap: 4, marginTop: 14, ...SOMBRA }}>
        {PESTANAS.map((p) => {
          const activa = p.clave === pestana;
          return (
            <TouchableOpacity key={p.clave} accessibilityRole="tab" accessibilityState={{ selected: activa }} accessibilityLabel={p.marca ? `${p.texto}, ${p.marca} sin leer` : p.texto}
              onPress={() => setPestana(p.clave)}
              style={{ flex: 1, alignItems: 'center', paddingVertical: 9, borderRadius: 17, backgroundColor: activa ? COLOR.primario : 'transparent', gap: 3 }}>
              <View>
                <Ionicons name={p.icono} size={20} color={activa ? COLOR.tarjeta : COLOR.primario} />
                {p.marca ? (
                  <View style={{ position: 'absolute', top: -6, right: -10, minWidth: 18, height: 18, borderRadius: 9, backgroundColor: COLOR.aviso, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 }}>
                    <Text style={{ fontFamily: FUENTE.tituloFuerte, fontSize: 10, color: COLOR.tarjeta }}>{p.marca}</Text>
                  </View>
                ) : null}
              </View>
              <Text style={{ fontFamily: FUENTE.textoFuerte, fontSize: 11, color: activa ? COLOR.tarjeta : COLOR.textoSuave }}>{p.texto}</Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {pestana === 'plan' && (
        <Aparecer key="plan">
          <Boton texto="Comparar planes" icono="git-compare-outline" variante="texto" onPress={() => router.push('/planes')} estilo={{ alignSelf: 'flex-start', paddingHorizontal: 0, marginTop: 6 }} />
          {planes.map((p) => {
            const esActual = p.codigo === actual;
            return (
              <Tarjeta key={p.codigo} color={esActual ? COLOR.tarjeta : COLOR.suave} estilo={esActual ? { borderWidth: 2, borderColor: COLOR.primario } : undefined}>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                  <Text style={{ flex: 1, fontSize: 18, fontFamily: FUENTE.titulo, color: COLOR.primario }}>{p.nombre}</Text>
                  {esActual && <Pildora texto="Tu plan" icono="checkmark" />}
                </View>
                <Text style={{ fontSize: 20, fontFamily: FUENTE.tituloFuerte, color: COLOR.texto, marginTop: 2 }}>{precioPlan(p)}</Text>
                <View style={{ marginTop: 8, gap: 4 }}>
                  {p.funcionalidades.map((f: string) => (
                    <View key={f} style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-start' }}>
                      <Ionicons name="checkmark-circle" size={17} color={COLOR.ok} style={{ marginTop: 1 }} />
                      <Text style={{ flex: 1, fontFamily: FUENTE.texto, fontSize: 14, color: COLOR.texto }}>{f}</Text>
                    </View>
                  ))}
                  {p.limites.map((f: string) => (
                    <View key={f} style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-start' }}>
                      <Ionicons name="remove-circle-outline" size={17} color={COLOR.textoSuave} style={{ marginTop: 1 }} />
                      <Text style={{ flex: 1, fontFamily: FUENTE.texto, fontSize: 14, color: COLOR.textoSuave }}>{f}</Text>
                    </View>
                  ))}
                </View>
                <Text style={{ color: COLOR.textoSuave, marginTop: 8, fontSize: 12, fontFamily: FUENTE.texto }}>{p.condiciones}</Text>
                <Boton texto={esActual ? (p.periodicidad === 'gratuito' ? 'Plan actual' : 'Renovar este plan') : 'Elegir este plan'}
                  icono={esActual ? 'refresh' : 'checkmark-circle-outline'} estilo={{ marginTop: 10 }}
                  deshabilitado={esActual && p.periodicidad === 'gratuito'} cargando={ocupado === p.codigo} onPress={() => elegir(p)} />
              </Tarjeta>
            );
          })}
          <Tarjeta>
            <Text style={{ fontFamily: FUENTE.textoFuerte, color: COLOR.texto, marginBottom: 8 }}>Datos para el recibo (opcional)</Text>
            <Campo etiqueta="RUC o CI" value={documento} onChangeText={setDocumento} maxLength={20} keyboardType="numbers-and-punctuation" placeholder="Ej.: 1234567-8" />
            <Campo etiqueta="Teléfono" value={telefono} onChangeText={setTelefono} maxLength={25} keyboardType="phone-pad" placeholder="Ej.: 0981 123456" />
          </Tarjeta>
          {puedeCancelar && (
            <TouchableOpacity accessibilityRole="button" onPress={() => setCancelando(true)} style={{ alignSelf: 'center', marginTop: 18, padding: 10 }}>
              <Text style={{ fontFamily: FUENTE.tituloFuerte, fontSize: 16, color: COLOR.error }}>Cancelar mi suscripción</Text>
            </TouchableOpacity>
          )}
        </Aparecer>
      )}

      {pestana === 'pagos' && (
        <ListaPorDia items={pagos} vacio="Todavía no tenés pagos." fila={(p: any, ultima) => {
          const e = ESTILO_PAGO[p.estado] ?? ESTILO_PAGO.pendiente;
          return (
            <Movimiento icono={e.icono} fondo={e.fondo} color={e.color} ultima={ultima} onPress={() => setDetalle(p)}
              titulo={p.plan} detalle={`${hora(p.fecha)} · ${p.comprobante_numero ?? e.texto.replace('Pago ', '')}`}
              derecha={formatoMonto(p.monto, p.moneda)} colorDerecha={p.estado === 'aprobado' ? COLOR.primario : COLOR.textoSuave} />
          );
        }} />
      )}

      {pestana === 'avisos' && (
        <ListaPorDia items={notifs} vacio="No tenés avisos." fila={(n: any, ultima) => (
          <Movimiento ultima={ultima} icono={n.tipo === 'vencida' ? 'alert-circle-outline' : n.tipo === 'vencimiento' ? 'time-outline' : 'notifications-outline'}
            fondo={n.tipo === 'vencida' ? '#FBE9E7' : n.tipo === 'vencimiento' ? COLOR.amarillo : COLOR.suave}
            color={n.tipo === 'vencida' ? COLOR.error : n.tipo === 'vencimiento' ? COLOR.aviso : COLOR.primario}
            titulo={n.tipo === 'vencida' ? 'Tu plan venció' : n.tipo === 'vencimiento' ? 'Tu plan está por vencer' : 'Aviso'} detalle={`${hora(n.fecha)} · ${n.mensaje}`} />
        )} />
      )}

      {pestana === 'historial' && (
        <ListaPorDia items={historial} vacio="Todavía no hay movimientos." fila={(h: any, ultima) => (
          <Movimiento ultima={ultima} icono={ICONO_EVENTO[h.evento] ?? 'ellipse-outline'} fondo={COLOR.suave} color={COLOR.primario}
            titulo={EVENTO_HISTORIAL[h.evento] ?? h.evento}
            detalle={[hora(h.fecha), h.plan_anterior && h.plan_nuevo && h.plan_anterior !== h.plan_nuevo ? `${h.plan_anterior} → ${h.plan_nuevo}` : (h.plan_nuevo ?? h.plan_anterior), h.detalle].filter(Boolean).join(' · ')} />
        )} />
      )}

      {detalle && <DetallePago pago={detalle} alCerrar={() => setDetalle(null)} alDescargar={() => descargarComprobante(detalle.comprobante_id, detalle.comprobante_numero)} />}
      <Confirmar visible={!!elegido && !!cotizacion} titulo={cotizacion?.accion === 'programar' ? 'Confirmar cambio de plan' : 'Confirmar el pago'}
        mensaje={textoConfirmacion()}
        textoConfirmar={cotizacion?.accion === 'programar' ? 'Programar el cambio' : Number(cotizacion?.monto) > 0 ? 'Ir a pagar' : 'Aplicar el cambio'}
        onConfirmar={contratar} onCancelar={() => { setElegido(null); setCotizacion(null); }} />
      <Confirmar visible={cancelando} peligro pedirMotivo motivoObligatorio titulo="¿Cancelar la suscripción?"
        mensaje="Vas a conservar las funciones Premium hasta la fecha de vencimiento. No se hacen reembolsos proporcionales."
        textoConfirmar="Sí, cancelar" onConfirmar={cancelar} onCancelar={() => setCancelando(false)} />
    </Pantalla>
  );
}
