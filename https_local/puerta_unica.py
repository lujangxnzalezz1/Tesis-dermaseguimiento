"""Puerta única para publicar la app con un túnel de Cloudflare (la Mac sigue siendo el servidor).

El túnel expone un solo puerto, así que acá se juntan las dos partes:
  /api/...  → API (FastAPI, puerto 8000), sin el prefijo /api
  el resto  → app web (Expo, puerto 8081)
Uso: python puerta_unica.py 8090
"""
import sys

import httpx
import uvicorn
from starlette.applications import Starlette
from starlette.requests import Request
from starlette.responses import Response
from starlette.routing import Route

API, APP = "http://127.0.0.1:8000", "http://127.0.0.1:8081"
cliente = httpx.AsyncClient(timeout=120, follow_redirects=False)
# Cabeceras de un solo tramo: no se reenvían (Safari es estricto con respuestas mal armadas)
SIN_COPIAR = {"host", "content-length", "transfer-encoding", "connection", "keep-alive", "date", "server"}


async def reenviar(request: Request):
    ruta = request.url.path
    if ruta == "/api" or ruta.startswith("/api/"):
        destino = API + (ruta[4:] or "/")
    else:
        destino = APP + ruta
    if request.url.query:
        destino += "?" + request.url.query
    # Sin accept-encoding: se pide el contenido sin comprimir (si no, Safari recibe brotli sin avisarle)
    cabeceras = {k: v for k, v in request.headers.items() if k.lower() not in SIN_COPIAR | {"accept-encoding"}}
    if destino.startswith(API):
        # La API arma los enlaces de los correos con la dirección que usó el celular (no con 127.0.0.1)
        host = request.headers.get("host", "")
        cabeceras.update({"x-forwarded-host": host, "x-forwarded-prefix": "/api",
                          "x-forwarded-proto": "https" if host.endswith(":8443") else request.url.scheme})
    if destino.startswith(APP):
        # Expo rechaza pedidos con un Origin que no sea el suyo («Unauthorized request»)
        cabeceras = {k: v for k, v in cabeceras.items() if k.lower() not in {"origin", "referer"}}
    r = await cliente.request(request.method, destino, headers=cabeceras, content=await request.body())
    print(r.status_code, request.method, ruta[:90], len(r.content), request.headers.get("user-agent", "")[:40], flush=True)
    # Respuesta completa con su tamaño (Content-Length); httpx ya descomprimió el contenido
    salida = {k: v for k, v in r.headers.items() if k.lower() not in SIN_COPIAR | {"content-encoding"}}
    return Response(r.content, status_code=r.status_code, headers=salida)


app = Starlette(routes=[Route("/{ruta:path}", reenviar,
                              methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "HEAD"])])

if __name__ == "__main__":
    uvicorn.run(app, host="127.0.0.1", port=int(sys.argv[1]) if len(sys.argv) > 1 else 8090, log_level="warning")
