import { ScrollViewStyleReset } from 'expo-router/html';
import type { PropsWithChildren } from 'react';

// Documento HTML de la versión web. El fondo de la página es el mismo crema de la app: así, cuando el
// navegador del celular esconde su barra y la pantalla crece, no aparece una franja blanca debajo.
// Sin desplazamiento horizontal: en el iPhone la página no se corre hacia los costados.
// Se repite el valor de COLOR.fondo: este archivo se genera en el servidor y no importa los componentes de la app.
const FONDO = '#FBF5E6';

export default function Root({ children }: PropsWithChildren) {
  return (
    <html lang="es">
      <head>
        <meta charSet="utf-8" />
        <meta httpEquiv="X-UA-Compatible" content="IE=edge" />
        {/* maximum-scale=1: el iPhone no hace zoom solo al tocar un campo (el zoom con dos dedos sigue disponible) */}
        <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, shrink-to-fit=no" />
        <meta name="theme-color" content={FONDO} />
        <ScrollViewStyleReset />
        <style dangerouslySetInnerHTML={{ __html: `html, body { background-color: ${FONDO}; overflow-x: hidden; overscroll-behavior-x: none; }` }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
