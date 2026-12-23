import { useEffect, useState } from 'react';
import { api } from './api';
import { obtenerToken } from './auth';

// Estado de mora compartido por todas las pantallas: se consulta una vez y se reutiliza unos segundos,
// así cada pantalla puede mostrar el banner sin repetir la consulta en cada navegación.
const VIGENCIA_MS = 15000;
let cache: { token: string; vencida: boolean; cuando: number } | null = null;

// Banner de mora minimizado o desplegado: se comparte entre pantallas para que, al navegar, quede como el usuario lo dejó.
let minimizado = false;
const oyentes = new Set<(v: boolean) => void>();

/** true si la suscripción del profesional está vencida (mora): el banner no se puede cerrar. */
export function useMora(): boolean {
  const token = obtenerToken();
  const [vencida, setVencida] = useState(cache?.token === token ? cache.vencida : false);
  useEffect(() => {
    if (!token) return;
    if (cache && cache.token === token && Date.now() - cache.cuando < VIGENCIA_MS) {
      setVencida(cache.vencida);
      return;
    }
    let vigente = true;
    api('/suscripcion').then((r) => {
      if (!r.ok) return;
      const v = r.data.estado === 'vencida';
      cache = { token, vencida: v, cuando: Date.now() };
      // Al pagar, la mora termina: el banner se va y, si algún día vuelve a haber deuda, aparece desplegado otra vez
      if (!v && minimizado) {
        minimizado = false;
        oyentes.forEach((f) => f(false));
      }
      if (vigente) setVencida(v);
    });
    return () => { vigente = false; };
  }, [token]);
  return vencida;
}

/** Olvida el estado guardado (por ejemplo, después de pagar), para que la próxima pantalla lo consulte de nuevo. */
export function olvidarMora() {
  cache = null;
}

/** Estado compartido del banner de mora: la ✕ lo minimiza (nunca lo oculta) y se puede volver a desplegar. */
export function useMoraMinimizado(): [boolean, (v: boolean) => void] {
  const [valor, setValor] = useState(minimizado);
  useEffect(() => {
    oyentes.add(setValor);
    return () => { oyentes.delete(setValor); };
  }, []);
  const cambiar = (v: boolean) => {
    minimizado = v;
    oyentes.forEach((f) => f(v));
  };
  return [valor, cambiar];
}
