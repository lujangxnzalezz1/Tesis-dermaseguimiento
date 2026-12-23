import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { obtenerToken } from '../lib/auth';
import { Ionicons } from '@expo/vector-icons';
import { ActivityIndicator, Platform, ScrollView, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { Aparecer, Aviso, Boton, BotonIcono, BannerMinimizado, Campo, Casilla, COLOR, Confirmar, Iniciales, Pantalla, Pildora, Puntito, SOMBRA, Subtitulo, Tarjeta, Titulo, FUENTE, HojaPlan, Toast } from '../components/ui';
import { api, cerrarSesion, mensaje } from '../lib/api';
import { vincularUsuarioPush } from '../lib/push';
import { useMoraMinimizado } from '../lib/mora';
import { CampoFecha, haceAniosTexto, hoyTexto } from '../components/CampoFecha';

/** Nombre sin el título profesional del principio («Dra. Ana Benítez» → «Ana Benítez»). */
const sinTitulo = (completo?: string) => (completo ?? '').trim().replace(/^((dra?|lic|ing|mg|prof)\.?\s+)+/i, '');

/** Primer apellido a partir del nombre completo («Ana María Pérez Gómez» → «Pérez»), para las iniciales. */
const apellidoDe = (completo?: string) => {
  const p = sinTitulo(completo).split(/\s+/);
  return p.length >= 4 ? p[p.length - 2] : p.length > 1 ? p[p.length - 1] : '';
};

// Días antes del vencimiento en que aparece el banner (igual que el primer aviso del temporizador: 7, 3 y 1 día)
const DIAS_BANNER = 7;
// Sesiones en las que ya se mostró la hoja del plan gratuito (una vez por inicio de sesión)
const hojaPlanVista = new Set<string>();

/** Banner de vencimiento del plan: llamativo, arriba de todo, con acción directa y botón para cerrarlo. */
function BannerVencimiento({ titulo, detalle, alCerrar }: { titulo: string; detalle: string; alCerrar?: () => void }) {
  return (
    <Aparecer estilo={{ backgroundColor: COLOR.primarioOscuro, borderRadius: 26, padding: 18, paddingTop: 16, marginBottom: 12, overflow: 'hidden' }}>
      <View style={{ position: 'absolute', right: -30, top: -30, width: 120, height: 120, borderRadius: 60, backgroundColor: COLOR.primario }} />
      {alCerrar && (
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Minimizar aviso" onPress={alCerrar}
          style={{ position: 'absolute', top: 8, right: 8, width: 40, height: 40, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="close" size={22} color={COLOR.tarjeta} />
        </TouchableOpacity>
      )}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 6, paddingRight: 36 }}>
        <Ionicons name="time-outline" size={18} color={COLOR.dorado} />
        <Text style={{ fontFamily: FUENTE.textoFuerte, fontSize: 12, color: COLOR.dorado, letterSpacing: 0.5 }}>TU PLAN</Text>
      </View>
      <Text style={{ fontFamily: FUENTE.display, fontSize: 24, lineHeight: 27, color: COLOR.tarjeta, paddingRight: 36 }}>{titulo}</Text>
      <Text style={{ fontFamily: FUENTE.texto, fontSize: 13, lineHeight: 18, color: '#D9E8DF', marginTop: 6 }}>{detalle}</Text>
      <TouchableOpacity accessibilityRole="button" onPress={() => router.push('/suscripcion')}
        style={{ alignSelf: 'flex-start', marginTop: 14, backgroundColor: COLOR.fondo, borderRadius: 999, paddingVertical: 10, paddingHorizontal: 22 }}>
        <Text style={{ fontFamily: FUENTE.tituloFuerte, fontSize: 14, color: COLOR.primarioOscuro }}>Renovar ahora</Text>
      </TouchableOpacity>
    </Aparecer>
  );
}

type Paciente = {
  id: number; cedula: string; nombre: string; apellido: string; telefono: string | null; tiene_consentimiento: boolean;
  fecha_nacimiento: string | null; sexo: string | null; antecedentes_medicos: string | null; observaciones: string | null;
  activo: boolean; version: number; fecha_creacion: string | null; eliminado_en: string | null; motivo_eliminacion: string | null;
};
type Estado = 'activos' | 'inactivos' | 'todos';
const ESTADOS: [Estado, string][] = [['activos', 'Activos'], ['inactivos', 'Dados de baja'], ['todos', 'Todos']];
const FORM_VACIO = { cedula: '', nombre: '', apellido: '', fecha_nacimiento: '', sexo: '', telefono: '', antecedentes_medicos: '', observaciones: '' };
const reFecha = /^\d{4}-\d{2}-\d{2}$/;

const TEXTO_CONSENTIMIENTO =
  'El paciente fue informado y autoriza que se registren fotografías clínicas de su rostro y se analice la evolución de su piel ' +
  'únicamente con fines de seguimiento médico. Puede retirar este consentimiento cuando quiera.';

function fechaValida(txt: string): string | null {
  if (!txt) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(txt)) return 'Usá el formato AAAA-MM-DD, por ejemplo 1990-05-24.';
  const d = new Date(txt + 'T00:00:00');
  if (isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== txt) return 'Esa fecha no existe.';
  if (d > new Date()) return 'La fecha de nacimiento no puede ser futura.';
  if (d.getFullYear() < new Date().getFullYear() - 120) return 'La fecha de nacimiento no es válida.';
  return null;
}

export default function PacientesScreen() {
  const [perfil, setPerfil] = useState<any>(null);
  const [susc, setSusc] = useState<any>(null);
  const [noLeidas, setNoLeidas] = useState(0);
  const [avisos, setAvisos] = useState<string[]>([]);

  const [q, setQ] = useState('');
  const [items, setItems] = useState<Paciente[]>([]);
  const [total, setTotal] = useState(0);
  const [pagina, setPagina] = useState(1);
  const [cargando, setCargando] = useState(false);
  // Lista por partes: al acercarse al final se pide la página siguiente (sin botón «Cargar más»)
  const cargandoRef = useRef(false);
  // Encabezado compacto: cuando el título «Pacientes» sale de la vista, queda fijo arriba, centrado, con la búsqueda
  const [compacto, setCompacto] = useState(false);
  const compactoRef = useRef(false);
  // Mientras se escribe en la búsqueda de la barra fija, la barra no se va (si no, el campo desaparece y se cierra el teclado)
  const focoFijo = useRef(false);
  const ultimoY = useRef(0);
  const tituloY = useRef(9999);
  const scrollRef = useRef<ScrollView | null>(null);
  const [errorLista, setErrorLista] = useState<string | null>(null);
  const [estado, setEstado] = useState<Estado>('activos');
  const [creadoDesde, setCreadoDesde] = useState('');
  const [creadoHasta, setCreadoHasta] = useState('');
  const [verFiltros, setVerFiltros] = useState(false);

  const [modo, setModo] = useState<'lista' | 'nuevo' | 'editar'>('lista');
  const [f, setF] = useState(FORM_VACIO);
  const [editando, setEditando] = useState<Paciente | null>(null);
  const [conflicto, setConflicto] = useState(false);
  const [consiente, setConsiente] = useState(false);
  const [errores, setErrores] = useState<Record<string, string>>({});
  const [errorForm, setErrorForm] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  const [bajaDe, setBajaDe] = useState<Paciente | null>(null);
  const [consentDe, setConsentDe] = useState<Paciente | null>(null);
  const [revocarDe, setRevocarDe] = useState<Paciente | null>(null);
  const [reactivarDe, setReactivarDe] = useState<Paciente | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  // La ✕ del banner lo minimiza (nunca lo oculta). En mora, el estado se comparte con el banner de las demás pantallas.
  const [vencMinimizado, setVencMinimizado] = useState(false);
  const [moraMinimizado, setMoraMinimizado] = useMoraMinimizado();

  const cargarLista = useCallback(async (p = 1, texto = q, est: Estado = estado) => {
    if ((creadoDesde && !reFecha.test(creadoDesde)) || (creadoHasta && !reFecha.test(creadoHasta))) return setErrorLista('Las fechas deben tener el formato AAAA-MM-DD.');
    if (creadoDesde && creadoHasta && creadoDesde > creadoHasta) return setErrorLista('La fecha «desde» no puede ser posterior a «hasta».');
    setCargando(true);
    cargandoRef.current = true;
    setErrorLista(null);
    const qs = `pagina=${p}&tamano=10&estado=${est}${texto.trim() ? `&q=${encodeURIComponent(texto.trim())}` : ''}`
      + `${creadoDesde ? `&creado_desde=${creadoDesde}` : ''}${creadoHasta ? `&creado_hasta=${creadoHasta}` : ''}`;
    const r = await api(`/pacientes?${qs}`);
    setCargando(false);
    cargandoRef.current = false;
    if (!r.ok) return setErrorLista(mensaje(r));
    setItems((prev) => (p === 1 ? r.data.items : [...prev, ...r.data.items]));
    setTotal(r.data.total);
    setPagina(p);
  }, [q, estado, creadoDesde, creadoHasta]);

  // Al volver a la pantalla se recarga con los filtros elegidos (no con los del primer render)
  const cargarRef = useRef(cargarLista);
  cargarRef.current = cargarLista;

  const cambiarEstado = (e: Estado) => { setEstado(e); cargarLista(1, q, e); };
  const limpiarFiltros = () => { setCreadoDesde(''); setCreadoHasta(''); setVerFiltros(false); };

  useFocusEffect(
    useCallback(() => {
      (async () => {
        const [pf, sc, nt] = await Promise.all([api('/perfil'), api('/suscripcion'), api('/notificaciones')]);
        if (pf.ok) {
          setPerfil(pf.data);
          vincularUsuarioPush(pf.data.id);
        }
        if (sc.ok) setSusc(sc.data);
        if (nt.ok) {
          setNoLeidas(nt.data.no_leidas);
          setAvisos(nt.data.items.filter((n: any) => !n.leida && (n.tipo === 'vencimiento' || n.tipo === 'vencida')).map((n: any) => n.mensaje).slice(0, 1));
        }
      })();
      cargarRef.current(1);
    }, [])
  );

  const abrirNuevo = () => {
    setF({ ...FORM_VACIO, cedula: /^\d+$/.test(q.trim()) ? q.trim() : '' });
    setErrores({}); setErrorForm(null); setConsiente(false); setEditando(null); setModo('nuevo');
  };

  /** Abre la ficha con los datos y la versión ACTUALES del servidor (la versión es la que detecta ediciones simultáneas). */
  const abrirEdicion = async (p: Paciente) => {
    setInfo(null); setErrorLista(null);
    const r = await api<Paciente>(`/pacientes/${p.id}`);
    if (!r.ok) return setErrorLista(mensaje(r));
    const d = r.data;
    setEditando(d);
    setF({ cedula: d.cedula, nombre: d.nombre, apellido: d.apellido, fecha_nacimiento: d.fecha_nacimiento ?? '', sexo: d.sexo ?? '',
      telefono: d.telefono ?? '', antecedentes_medicos: d.antecedentes_medicos ?? '', observaciones: d.observaciones ?? '' });
    setErrores({}); setErrorForm(null); setConflicto(false); setModo('editar');
  };

  const validar = () => {
    const e: Record<string, string> = {};
    const ced = f.cedula.replace(/[.\s]/g, '');
    if (modo === 'nuevo' && !/^\d{4,10}$/.test(ced)) e.cedula = 'La cédula debe tener solo números (entre 4 y 10 dígitos).';
    if (!f.nombre.trim()) e.nombre = 'El nombre es obligatorio.';
    if (!f.apellido.trim()) e.apellido = 'El apellido es obligatorio.';
    if (/[<>]/.test(f.nombre + f.apellido + f.antecedentes_medicos + f.observaciones)) e.nombre = 'No se pueden usar los caracteres < o >.';
    if (f.telefono && !/^\+?[0-9][0-9 \-]{5,18}$/.test(f.telefono.trim())) e.telefono = 'Usá solo números, espacios o guiones (ej.: 0981 123456).';
    const fe = fechaValida(f.fecha_nacimiento.trim());
    if (fe) e.fecha_nacimiento = fe;
    if (f.antecedentes_medicos.length > 2000 || f.observaciones.length > 2000) e.observaciones = 'El texto es demasiado largo (máximo 2000 caracteres).';
    return e;
  };

  const registrar = async () => {
    setErrorForm(null);
    const e = validar();
    setErrores(e);
    if (Object.keys(e).length) return setErrorForm('Revisá los campos marcados en rojo.');
    if (!consiente) return setErrorForm('Necesitás el consentimiento informado del paciente: leelo con él y marcá la casilla.');
    setGuardando(true);
    const r = await api('/pacientes', {
      method: 'POST',
      json: {
        cedula: f.cedula, nombre: f.nombre, apellido: f.apellido, fecha_nacimiento: f.fecha_nacimiento.trim() || null,
        sexo: f.sexo || null, telefono: f.telefono.trim() || null, antecedentes_medicos: f.antecedentes_medicos || null,
        observaciones: f.observaciones || null, consentimiento: { acepta: true },
      },
    });
    setGuardando(false);
    if (!r.ok) return setErrorForm(mensaje(r));
    setInfo('Paciente registrado correctamente.');
    setF(FORM_VACIO);
    setModo('lista');
    setQ(r.data.cedula);
    setEstado('activos');
    cargarLista(1, r.data.cedula, 'activos');
  };

  const guardarEdicion = async () => {
    setErrorForm(null);
    const e = validar();
    setErrores(e);
    if (Object.keys(e).length) return setErrorForm('Revisá los campos marcados en rojo.');
    setGuardando(true);
    const r = await api<Paciente>(`/pacientes/${editando!.id}`, {
      method: 'PATCH',
      json: {
        version: editando!.version, nombre: f.nombre, apellido: f.apellido, fecha_nacimiento: f.fecha_nacimiento.trim() || null,
        sexo: f.sexo || null, telefono: f.telefono.trim() || null, antecedentes_medicos: f.antecedentes_medicos || null,
        observaciones: f.observaciones || null,
      },
    });
    setGuardando(false);
    if (r.status === 409) {
      // Otra persona (u otro dispositivo) guardó la ficha mientras la editabas: no se sobrescribe nada.
      setConflicto(true);
      return setErrorForm(`${mensaje(r)} Tus cambios no se guardaron: anotá lo que necesites y tocá «Recargar ficha».`);
    }
    if (!r.ok) return setErrorForm(mensaje(r));
    setInfo('Los datos del paciente se guardaron.');
    setEditando(null); setModo('lista');
    cargarLista(1);
  };

  /** Refresca los datos de la ficha que se está editando (por ejemplo, tras revocar el consentimiento). */
  const refrescarEdicion = async () => {
    if (!editando) return;
    const r = await api<Paciente>(`/pacientes/${editando.id}`);
    if (r.ok) setEditando(r.data);
  };

  const darDeBaja = async (motivo: string) => {
    const p = bajaDe!; setBajaDe(null);
    const r = await api(`/pacientes/${p.id}`, { method: 'DELETE', json: { motivo, confirmar: true } });
    setInfo(r.ok ? r.data.mensaje : null);
    if (!r.ok) setErrorLista(mensaje(r)); else cargarLista(1);
  };

  const darConsentimiento = async () => {
    const p = consentDe!; setConsentDe(null);
    const r = await api(`/pacientes/${p.id}/consentimiento`, { method: 'POST' });
    if (!r.ok) { setErrorLista(mensaje(r)); setErrorForm(mensaje(r)); return; }
    setInfo('Consentimiento registrado.'); cargarLista(1); refrescarEdicion();
  };

  const revocarConsentimiento = async (motivo: string) => {
    const p = revocarDe!; setRevocarDe(null);
    const r = await api(`/pacientes/${p.id}/consentimiento/revocar`, { method: 'POST', json: { motivo } });
    if (!r.ok) return setErrorForm(mensaje(r));
    setInfo(r.data.mensaje); cargarLista(1); refrescarEdicion();
  };

  const reactivarPaciente = async (motivo: string) => {
    const p = reactivarDe!; setReactivarDe(null);
    const r = await api(`/pacientes/${p.id}/reactivar`, { method: 'POST', json: { confirmar: true, motivo: motivo || null } });
    if (!r.ok) return setErrorLista(mensaje(r));
    setInfo(`${p.nombre} ${p.apellido} volvió a tu lista de pacientes activos.`); cargarLista(1);
  };

  const set = (k: keyof typeof f) => (v: string) => setF((x) => ({ ...x, [k]: v }));
  const vencida = susc && !susc.funciones_avanzadas;
  // Con el plan gratuito, la hoja con los planes se muestra una sola vez por sesión al entrar
  const [hojaPlan, setHojaPlan] = useState(false);
  useEffect(() => {
    if (vencida && susc?.plan.periodicidad === 'gratuito' && !hojaPlanVista.has(obtenerToken() ?? '')) setHojaPlan(true);
  }, [vencida, susc?.plan.periodicidad]);

  // Búsqueda mientras se escribe: espera a que la persona deje de tipear un momento y, si borra el texto, vuelve a la lista completa
  const primeraBusqueda = useRef(true);
  useEffect(() => {
    if (primeraBusqueda.current) { primeraBusqueda.current = false; return; }
    const t = setTimeout(() => cargarRef.current(1, q), q.trim() ? 400 : 0);
    return () => clearTimeout(t);
  }, [q]);

  // El banner desplegado ocupa el lugar de la tarjeta del perfil; al minimizarlo, la tarjeta vuelve a aparecer
  const hayBanner = !!susc && susc.plan.periodicidad !== 'gratuito'
    && (!!vencida || avisos.length > 0 || (susc.dias_restantes != null && susc.dias_restantes <= DIAS_BANNER));
  const bannerEnMora = !!susc && (susc.estado === 'vencida' || !!vencida);
  const bannerDesplegado = hayBanner && !(bannerEnMora ? moraMinimizado : vencMinimizado);

  const alDesplazar = (y: number, alto: number, vista: number) => {
    ultimoY.current = y;
    const c = modo === 'lista' && (y > tituloY.current || focoFijo.current);
    if (c !== compactoRef.current) { compactoRef.current = c; setCompacto(c); }
    if (modo === 'lista' && alto - (y + vista) < 350 && items.length < total && !cargandoRef.current) cargarLista(pagina + 1);
  };

  const buscador = (chico: boolean) => (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: COLOR.tarjeta, borderRadius: 18, borderWidth: 1, borderColor: COLOR.bordeCampo, paddingLeft: 16, paddingRight: 6, marginBottom: chico ? 0 : 8 }}>
      <Ionicons name="search" size={chico ? 18 : 20} color={COLOR.textoSuave} />
      <TextInput value={q} onChangeText={setQ} onSubmitEditing={() => cargarLista(1)} returnKeyType="search" maxLength={80}
        onFocus={chico ? () => { focoFijo.current = true; } : undefined}
        onBlur={chico ? () => {
          focoFijo.current = false;
          const c = ultimoY.current > tituloY.current;
          if (c !== compactoRef.current) { compactoRef.current = c; setCompacto(c); }
        } : undefined}
        autoFocus={false}
        placeholder="Buscar por nombre, apellido o cédula" placeholderTextColor="#8A968F" accessibilityLabel="Buscar por cédula, nombre o apellido"
        style={{ flex: 1, paddingVertical: chico ? 10 : 15, fontSize: 15, fontFamily: FUENTE.texto, color: COLOR.texto }} />
      {q.length > 0 && (
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Borrar la búsqueda" onPress={() => setQ('')}
          style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: COLOR.suave, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="close" size={16} color={COLOR.primario} />
        </TouchableOpacity>
      )}
      <Boton texto="Buscar" variante="texto" onPress={() => cargarLista(1)} cargando={cargando && pagina === 1} />
    </View>
  );

  const fijo = Platform.OS === 'web' ? ('fixed' as any) : 'absolute';
  const encabezadoCompacto = modo === 'lista' && compacto ? (
    <>
      <Aparecer estilo={{ position: fijo, top: 0, left: 0, right: 0, zIndex: 50, alignItems: 'center', backgroundColor: COLOR.fondo,
        paddingTop: 10, paddingBottom: 10, paddingHorizontal: 16, borderBottomWidth: 1, borderBottomColor: COLOR.borde, ...SOMBRA }}>
        <View style={{ width: '100%', maxWidth: 600, gap: 8 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <View style={{ width: 40 }} />
            <Text style={{ flex: 1, textAlign: 'center', fontFamily: FUENTE.titulo, fontSize: 18, color: COLOR.texto }}>Pacientes</Text>
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="Nuevo paciente" onPress={abrirNuevo}
              style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: COLOR.primario, alignItems: 'center', justifyContent: 'center' }}>
              <Ionicons name="person-add-outline" size={19} color={COLOR.tarjeta} />
            </TouchableOpacity>
          </View>
          {buscador(true)}
        </View>
      </Aparecer>
      <TouchableOpacity accessibilityRole="button" accessibilityLabel="Volver arriba" onPress={() => scrollRef.current?.scrollTo({ y: 0, animated: true })}
        style={{ position: fijo, right: 20, bottom: 24, zIndex: 50, width: 48, height: 48, borderRadius: 24, backgroundColor: COLOR.primario, alignItems: 'center', justifyContent: 'center', ...SOMBRA, shadowOpacity: 0.25 }}>
        <Ionicons name="arrow-up" size={22} color={COLOR.tarjeta} />
      </TouchableOpacity>
    </>
  ) : null;

  return (
    <Pantalla decorada sinBannerMora alDesplazar={alDesplazar} superpuesto={encabezadoCompacto} refScroll={scrollRef}>
      {/* Banner de vencimiento: plan vencido, aviso sin leer del temporizador o pocos días restantes */}
      {susc && susc.plan.periodicidad !== 'gratuito' && (vencida || avisos.length > 0 || (susc.dias_restantes != null && susc.dias_restantes <= DIAS_BANNER)) && (() => {
        const enMora = susc.estado === 'vencida' || !!vencida;
        const minimizado = enMora ? moraMinimizado : vencMinimizado;
        const titulo = enMora ? 'Tu plan venció' : susc.dias_restantes === 0 ? 'Tu plan vence hoy'
          : `${susc.es_prueba ? 'Tu prueba' : 'Tu plan'} vence en ${susc.dias_restantes} ${susc.dias_restantes === 1 ? 'día' : 'días'}`;
        if (minimizado) {
          return <BannerMinimizado texto={titulo} fondo={enMora ? '#7A2E1F' : COLOR.primarioOscuro} color={COLOR.tarjeta}
            alExpandir={() => (enMora ? setMoraMinimizado(false) : setVencMinimizado(false))} accion="Renovar" alAccion={() => router.push('/suscripcion')} />;
        }
        return (
          <BannerVencimiento
            alCerrar={() => (enMora ? setMoraMinimizado(true) : setVencMinimizado(true))}
            titulo={titulo}
            detalle={enMora ? 'Tus pacientes y su historial siguen guardados. Para volver a analizar fotos, renová tu plan.'
              : `Vence el ${new Date(susc.fecha_vencimiento + 'Z').toLocaleDateString('es-PY')}. Renová para seguir comparando fotos sin interrupciones.`}
          />
        );
      })()}
      {/* Encabezado: saludo con acceso al perfil (plan, cuenta, privacidad y cierre de sesión).
          Mientras el banner está desplegado, lo tapa; al minimizarlo, vuelve. */}
      {!bannerDesplegado && (
      <Aparecer key="perfil">
      <TouchableOpacity accessibilityRole="button" accessibilityLabel={noLeidas ? `Perfil, ${noLeidas} avisos` : 'Perfil'} onPress={() => router.push('/perfil')}
        style={{ backgroundColor: COLOR.tarjeta, borderRadius: 26, padding: 16, marginBottom: 14, flexDirection: 'row', alignItems: 'center', gap: 14, ...SOMBRA }}>
        <View style={{ padding: 3, borderRadius: 999, borderWidth: 2, borderColor: COLOR.puntito }}>
          <Iniciales nombre={sinTitulo(perfil?.nombre).split(' ')[0]} apellido={apellidoDe(perfil?.nombre)} tam={54} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={{ fontFamily: FUENTE.display, fontSize: 22, color: COLOR.texto }}>Hola, {sinTitulo(perfil?.nombre).split(' ')[0]}</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 2 }}>
            <Text style={{ fontFamily: FUENTE.textoFuerte, fontSize: 15, color: COLOR.primario }}>Perfil</Text>
            <Ionicons name="chevron-forward" size={15} color={COLOR.primario} />
            {noLeidas > 0 && <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: COLOR.aviso, marginLeft: 4 }} />}
          </View>
          {susc?.dias_restantes != null && susc.estado !== 'vencida' && susc.plan.periodicidad !== 'gratuito' && (
            <Text style={{ fontFamily: FUENTE.texto, fontSize: 12, color: COLOR.textoSuave, marginTop: 4 }}>
              {susc.es_prueba ? 'Prueba' : `Plan ${susc.plan.nombre}`} · {susc.dias_restantes} días
            </Text>
          )}
        </View>
        <Puntito tam={52} />
      </TouchableOpacity>
      </Aparecer>
      )}
      <HojaPlan visible={hojaPlan} titulo="Tu plan gratuito no incluye el análisis de fotos"
        mensaje="Podés registrar pacientes y consultar su historial. Para analizar y comparar fotos, elegí un plan Premium."
        onCerrar={() => { hojaPlanVista.add(obtenerToken() ?? ''); setHojaPlan(false); }} />
      {info && <Toast key={info} texto={info} />}

      {modo === 'lista' ? (
        <>
          <View onLayout={(e) => { tituloY.current = e.nativeEvent.layout.y + e.nativeEvent.layout.height; }}
            style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 4 }}>
            <Titulo>Pacientes</Titulo>
            <Boton texto="Nuevo" icono="person-add-outline" onPress={abrirNuevo} estilo={{ minHeight: 44, paddingVertical: 10, marginBottom: 8 }} />
          </View>
          {buscador(false)}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 4 }}>
            {ESTADOS.map(([id, t]) => (
              <TouchableOpacity key={id} onPress={() => cambiarEstado(id)} accessibilityRole="button" accessibilityLabel={`Ver pacientes: ${t}`}
                accessibilityState={{ selected: estado === id }}
                style={{ paddingVertical: 8, paddingHorizontal: 14, borderRadius: 16, borderWidth: 1, borderColor: COLOR.primario, backgroundColor: estado === id ? COLOR.primario : '#fff' }}>
                <Text style={{ color: estado === id ? '#fff' : COLOR.primario, fontFamily: FUENTE.textoFuerte }}>{t}</Text>
              </TouchableOpacity>
            ))}
          </View>
          <Boton texto={verFiltros ? 'Ocultar filtro por fecha de alta' : 'Filtrar por fecha de alta'} icono="calendar-outline" variante="texto"
            onPress={() => setVerFiltros(!verFiltros)} estilo={{ alignSelf: 'flex-start' }} />
          {verFiltros && (
            <Tarjeta>
              <CampoFecha etiqueta="Registrados desde (opcional)" valor={creadoDesde} onCambio={setCreadoDesde} maximo={creadoHasta || hoyTexto()} />
              <CampoFecha etiqueta="Registrados hasta (opcional)" valor={creadoHasta} onCambio={setCreadoHasta} minimo={creadoDesde || undefined} maximo={hoyTexto()} />
              <Boton texto="Aplicar filtro" icono="filter-outline" variante="secundario" onPress={() => cargarLista(1)} />
              {(creadoDesde || creadoHasta) ? <Boton texto="Quitar fechas" icono="close" variante="texto" onPress={limpiarFiltros} /> : null}
            </Tarjeta>
          )}
          {errorLista && <Aviso tipo="error" texto={errorLista} />}
          {!cargando && !errorLista && items.length === 0 && (
            <Tarjeta><Text>{estado === 'inactivos' ? 'No hay pacientes dados de baja con esos datos.' : 'No encontramos pacientes con esos datos. Podés registrarlo con «Paciente nuevo».'}</Text></Tarjeta>
          )}
          {items.map((p) => (
            <Tarjeta key={p.id} estilo={{ padding: 14 }}>
              <TouchableOpacity accessibilityRole="button" accessibilityLabel={`Ver historial de ${p.nombre} ${p.apellido}`}
                onPress={() => router.push({ pathname: '/historial', params: { pacienteId: String(p.id), nombre: p.nombre, apellido: p.apellido } })}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
                <Iniciales nombre={p.nombre} apellido={p.apellido} />
                <View style={{ flex: 1, gap: 4, minWidth: 0 }}>
                  <Text style={{ fontSize: 16, fontFamily: FUENTE.textoFuerte, color: COLOR.texto }}>{p.nombre} {p.apellido}</Text>
                  <Text style={{ fontSize: 13, fontFamily: FUENTE.texto, color: COLOR.textoSuave }}>CI {p.cedula}{p.telefono ? ` · ${p.telefono}` : ''}</Text>
                  {!p.activo
                    ? <Pildora texto="Dado de baja" icono="archive-outline" fondo="#FDECEA" color={COLOR.error} />
                    : p.tiene_consentimiento
                      ? <Pildora texto="Consentimiento vigente" icono="checkmark" fondo={COLOR.lima} color={COLOR.primarioOscuro} />
                      : <Pildora texto="Sin consentimiento" icono="alert" fondo="#F8EBDD" color={COLOR.aviso} />}
                  {!p.activo && p.motivo_eliminacion ? (
                    <Text style={{ fontSize: 13, fontFamily: FUENTE.texto, color: COLOR.textoSuave }}>Baja: {p.motivo_eliminacion}</Text>
                  ) : null}
                </View>
              </TouchableOpacity>
              {!p.activo ? (
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 }}>
                  <Boton texto="Reactivar" icono="refresh-outline" estilo={{ flexGrow: 1, minHeight: 46, paddingVertical: 10 }} onPress={() => setReactivarDe(p)} />
                  <Boton texto="Historial" icono="time-outline" variante="secundario" estilo={{ flexGrow: 1, minHeight: 46, paddingVertical: 10 }}
                    onPress={() => router.push({ pathname: '/historial', params: { pacienteId: String(p.id), nombre: p.nombre, apellido: p.apellido } })} />
                </View>
              ) : (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 }}>
                {p.tiene_consentimiento ? (
                  <Boton texto="Nuevo seguimiento" icono="camera-outline" estilo={{ flexGrow: 1, minHeight: 46, paddingVertical: 10 }}
                    onPress={() => router.push({ pathname: '/procesamiento', params: { pacienteId: String(p.id), nombre: p.nombre, apellido: p.apellido } })} />
                ) : (
                  <Boton texto="Registrar consentimiento" icono="document-text-outline" estilo={{ flexGrow: 1, minHeight: 46, paddingVertical: 10 }} onPress={() => setConsentDe(p)} />
                )}
                <Boton texto="Historial" icono="time-outline" variante="secundario" estilo={{ flexGrow: 1, minHeight: 46, paddingVertical: 10 }}
                  onPress={() => router.push({ pathname: '/historial', params: { pacienteId: String(p.id), nombre: p.nombre, apellido: p.apellido } })} />
                <BotonIcono icono="create-outline" etiqueta={`Editar los datos de ${p.nombre} ${p.apellido}`} onPress={() => abrirEdicion(p)} />
                <BotonIcono icono="trash-outline" etiqueta={`Dar de baja a ${p.nombre} ${p.apellido}`} onPress={() => setBajaDe(p)} />
              </View>
              )}
            </Tarjeta>
          ))}
          {/* Carga por partes: ruedita chica mientras llega la página siguiente */}
          {cargando && pagina >= 1 && items.length > 0 && <ActivityIndicator size="small" color={COLOR.primario} style={{ marginVertical: 18 }} />}
          {!cargando && items.length > 0 && items.length >= total && total > 10 && (
            <Text style={{ textAlign: 'center', fontFamily: FUENTE.texto, fontSize: 13, color: COLOR.textoSuave, marginVertical: 14 }}>Estos son tus {total} pacientes</Text>
          )}
        </>
      ) : (
        <>
          <Titulo>{modo === 'editar' ? 'Datos del paciente' : 'Paciente nuevo'}</Titulo>
          {errorForm && <Aviso tipo="error" texto={errorForm} />}
          {modo === 'editar' && conflicto && (
            <Boton texto="Recargar ficha" icono="refresh-outline" variante="secundario" estilo={{ marginBottom: 12 }} onPress={() => abrirEdicion(editando!)} />
          )}
          {modo === 'editar'
            ? <Text style={{ fontFamily: FUENTE.texto, color: COLOR.textoSuave, marginBottom: 12 }}>CI {f.cedula} (la cédula no se modifica)</Text>
            : <Campo etiqueta="Cédula" value={f.cedula} onChangeText={set('cedula')} keyboardType="numeric" error={errores.cedula} maxLength={12} />}
          <Campo etiqueta="Nombre" value={f.nombre} onChangeText={set('nombre')} error={errores.nombre} maxLength={80} />
          <Campo etiqueta="Apellido" value={f.apellido} onChangeText={set('apellido')} error={errores.apellido} maxLength={80} />
          <CampoFecha etiqueta="Fecha de nacimiento (opcional)" valor={f.fecha_nacimiento} onCambio={set('fecha_nacimiento')}
            error={errores.fecha_nacimiento} minimo={haceAniosTexto(120)} maximo={hoyTexto()} />
          <Text style={{ fontSize: 14, color: COLOR.textoSuave, marginBottom: 6 }}>Sexo (opcional)</Text>
          <View style={{ flexDirection: 'row', gap: 8, marginBottom: 12 }}>
            {[['F', 'Femenino'], ['M', 'Masculino'], ['O', 'Otro']].map(([v, t]) => (
              <TouchableOpacity key={v} onPress={() => set('sexo')(f.sexo === v ? '' : v)} accessibilityRole="button" accessibilityLabel={t}
                style={{ flex: 1, padding: 10, borderRadius: 8, borderWidth: 1, borderColor: COLOR.primario, alignItems: 'center', backgroundColor: f.sexo === v ? COLOR.primario : '#fff' }}>
                <Text style={{ color: f.sexo === v ? '#fff' : COLOR.primario }}>{t}</Text>
              </TouchableOpacity>
            ))}
          </View>
          <Campo etiqueta="Teléfono (opcional)" value={f.telefono} onChangeText={set('telefono')} keyboardType="phone-pad" error={errores.telefono} maxLength={20} />
          <Campo etiqueta="Antecedentes médicos (opcional)" value={f.antecedentes_medicos} onChangeText={set('antecedentes_medicos')} multiline maxLength={2000} />
          <Campo etiqueta="Observaciones (opcional)" value={f.observaciones} onChangeText={set('observaciones')} multiline maxLength={2000} error={errores.observaciones} />
          {modo === 'editar' && editando ? (
            <>
              <Boton texto="Guardar cambios" icono="save-outline" onPress={guardarEdicion} cargando={guardando} deshabilitado={conflicto} />
              <Boton texto="Cancelar" icono="close" variante="secundario" estilo={{ marginTop: 8 }} onPress={() => { setEditando(null); setModo('lista'); }} />
              <Subtitulo>Consentimiento informado</Subtitulo>
              {editando.tiene_consentimiento ? (
                <>
                  <Pildora texto="Consentimiento vigente" icono="checkmark" />
                  <Text style={{ fontFamily: FUENTE.texto, color: COLOR.textoSuave, marginVertical: 8 }}>
                    Si el paciente retira su consentimiento, se conserva su historial pero no se podrán procesar nuevas fotos.
                  </Text>
                  <Boton texto="Revocar consentimiento" icono="close-circle-outline" variante="peligro" onPress={() => setRevocarDe(editando)} />
                </>
              ) : (
                <>
                  <Pildora texto="Sin consentimiento" icono="alert" fondo="#F8EBDD" color={COLOR.aviso} />
                  <Boton texto="Registrar consentimiento" icono="document-text-outline" variante="secundario" estilo={{ marginTop: 8 }} onPress={() => setConsentDe(editando)} />
                </>
              )}
            </>
          ) : (
            <>
              <Subtitulo>Consentimiento informado</Subtitulo>
              <Casilla marcada={consiente} onCambio={setConsiente}><Text>{TEXTO_CONSENTIMIENTO}</Text></Casilla>
              <Text style={{ color: COLOR.primario, textDecorationLine: 'underline', marginBottom: 12 }} onPress={() => router.push('/privacidad')}>Ver la Política de Privacidad</Text>
              <Boton texto="Registrar paciente" icono="save-outline" onPress={registrar} cargando={guardando} />
              <Boton texto="Cancelar" icono="close" variante="secundario" estilo={{ marginTop: 8 }} onPress={() => setModo('lista')} />
            </>
          )}
        </>
      )}

      <Confirmar visible={!!bajaDe} peligro pedirMotivo motivoObligatorio titulo="¿Dar de baja al paciente?"
        mensaje={`${bajaDe?.nombre ?? ''} ${bajaDe?.apellido ?? ''} dejará de aparecer en tus listas. Su historial se conserva y no se borra.`}
        textoConfirmar="Sí, dar de baja" onConfirmar={darDeBaja} onCancelar={() => setBajaDe(null)} />
      <Confirmar visible={!!consentDe} titulo="Registrar consentimiento" mensaje={TEXTO_CONSENTIMIENTO + ' ¿El paciente lo aceptó?'}
        textoConfirmar="Sí, lo aceptó" onConfirmar={darConsentimiento} onCancelar={() => setConsentDe(null)} />
      <Confirmar visible={!!revocarDe} peligro pedirMotivo motivoObligatorio titulo="¿Revocar el consentimiento?"
        mensaje={`${revocarDe?.nombre ?? ''} ${revocarDe?.apellido ?? ''} retira su autorización. Su historial se conserva, pero no se podrán procesar nuevas fotos hasta que vuelva a dar su consentimiento.`}
        textoConfirmar="Sí, revocar" onConfirmar={revocarConsentimiento} onCancelar={() => setRevocarDe(null)} />
      <Confirmar visible={!!reactivarDe} pedirMotivo titulo="¿Reactivar al paciente?"
        mensaje={`${reactivarDe?.nombre ?? ''} ${reactivarDe?.apellido ?? ''} vuelve a tu lista de pacientes activos con todo su historial.`}
        textoConfirmar="Sí, reactivar" onConfirmar={reactivarPaciente} onCancelar={() => setReactivarDe(null)} />
    </Pantalla>
  );
}
