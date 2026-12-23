import { Ionicons } from '@expo/vector-icons';
import { ComponentProps, useState } from 'react';
import { Text, TouchableOpacity, View } from 'react-native';
import { Aparecer, COLOR, ComparadorAntesDespues, FUENTE, ImagenProtegida, Indicadores, Interpretacion, ResumenLesiones, ResumenManchas, ResumenOjeras, ResumenTextura, Subtitulo, Tarjeta } from './ui';
import { FotoUV, Recomendaciones, ValoracionClinica } from './clinico';

type Pestana = 'comparar' | 'resultados' | 'clinico' | 'tecnico';
const PESTANAS: { clave: Pestana; texto: string; icono: ComponentProps<typeof Ionicons>['name'] }[] = [
  { clave: 'comparar', texto: 'Comparar', icono: 'git-compare-outline' },
  { clave: 'resultados', texto: 'Resultados', icono: 'stats-chart-outline' },
  { clave: 'clinico', texto: 'Clínico', icono: 'medkit-outline' },
  { clave: 'tecnico', texto: 'Técnico', icono: 'code-slash-outline' },
];

/** Análisis completo de un seguimiento, ordenado en pestañas (en lugar de todo apilado).
 *  Se usa en el resultado del procesamiento y en cada consulta del historial. */
export function AnalisisSeguimiento({ s, alActualizar }: { s: any; alActualizar: (nuevo: any) => void }) {
  const [pestana, setPestana] = useState<Pestana>('comparar');
  return (
    <View style={{ marginTop: 14 }}>
      <View style={{ flexDirection: 'row', backgroundColor: COLOR.fondo, borderRadius: 18, padding: 4, gap: 4 }}>
        {PESTANAS.map((p) => {
          const activa = p.clave === pestana;
          return (
            <TouchableOpacity key={p.clave} accessibilityRole="tab" accessibilityState={{ selected: activa }} accessibilityLabel={p.texto}
              onPress={() => setPestana(p.clave)}
              style={{ flex: 1, alignItems: 'center', paddingVertical: 9, borderRadius: 14, backgroundColor: activa ? COLOR.primario : 'transparent', gap: 2 }}>
              <Ionicons name={p.icono} size={17} color={activa ? COLOR.tarjeta : COLOR.textoSuave} />
              <Text style={{ fontFamily: FUENTE.textoFuerte, fontSize: 11, color: activa ? COLOR.tarjeta : COLOR.textoSuave }}>{p.texto}</Text>
            </TouchableOpacity>
          );
        })}
      </View>
      {pestana === 'comparar' && (
        <Aparecer key="comparar">
          <ComparadorAntesDespues s={s} alto={300} />
          <Interpretacion s={s} />
        </Aparecer>
      )}
      {pestana === 'resultados' && <Aparecer key="resultados"><Indicadores s={s} /></Aparecer>}
      {pestana === 'clinico' && (
        <Aparecer key="clinico">
          <ValoracionClinica alGuardar={alActualizar} seguimientoId={s.id} inicial={s.valoracion_clinica} />
          <FotoUV alGuardar={alActualizar} seguimientoId={s.id} s={s} />
          <Recomendaciones seguimientoId={s.id} inicial={s.recomendaciones} />
        </Aparecer>
      )}
      {pestana === 'tecnico' && (
        <Tarjeta key="tecnico">
          <Text style={{ color: COLOR.textoSuave, fontFamily: FUENTE.texto }}>Puntos faciales: {s.landmarks_referencia} / {s.landmarks_nueva}</Text>
          {s.tiempo_procesamiento_ms != null && (
            <Text style={{ color: COLOR.textoSuave, fontFamily: FUENTE.texto }}>Procesado en {(s.tiempo_procesamiento_ms / 1000).toFixed(1)} s</Text>
          )}
          <Subtitulo>Análisis colorimétrico (CIE L*a*b*)</Subtitulo>
          <Text style={{ fontFamily: FUENTE.texto, color: COLOR.texto }}>Delta E promedio (CIE76): {s.delta_e_promedio.toFixed(2)} — cambio {s.interpretacion?.magnitud_color ?? ''}</Text>
          <ImagenProtegida url={s.url_mapa_calor} />
          <ResumenLesiones s={s} />
          <ResumenOjeras s={s} />
          <ResumenManchas s={s} />
          <ResumenTextura s={s} />
        </Tarjeta>
      )}
    </View>
  );
}
