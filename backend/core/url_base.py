"""Dirección pública del servidor para armar enlaces (correo de confirmación, página de pago).

Se toma de la solicitud en curso, así funciona en cualquier red (localhost en la Mac, IP de la red
desde el celular). Solo se confía en hosts locales o de red privada: con cualquier otro valor del
encabezado Host se usa BASE_URL, para que nadie pueda desviar un enlace a un sitio ajeno.
"""
import re
from contextvars import ContextVar

from core.config import settings

_actual: ContextVar[str | None] = ContextVar("url_base", default=None)
_HOST_CONFIABLE = re.compile(
    r"^(localhost|127\.0\.0\.1|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}"
    r"|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}"
    # La misma IP privada escrita con guiones en un nombre sslip.io (el certificado de la demo en el celular)
    r"|(10(-\d{1,3}){3}|192-168(-\d{1,3}){2}|172-(1[6-9]|2\d|3[01])(-\d{1,3}){2})\.sslip\.io)(:\d{1,5})?$"
)
_PREFIJOS = ("", "/api")  # la puerta única de la demo sirve la API bajo /api


def fijar_desde_solicitud(esquema: str, host: str | None, prefijo: str = "") -> None:
    if host and _HOST_CONFIABLE.match(host) and esquema in ("http", "https") and prefijo in _PREFIJOS:
        _actual.set(f"{esquema}://{host}{prefijo}")
    else:
        _actual.set(None)


def origen_app(origin: str | None) -> str | None:
    """Origen de la app web que hizo el pedido (encabezado Origin), si es local o de red privada.
    Sirve para que el enlace del correo abra la misma app desde la que se pidió."""
    m = re.match(r"^(https?)://([^/]+)$", origin or "")
    return origin if m and _HOST_CONFIABLE.match(m.group(2)) else None


def url_base() -> str:
    return (_actual.get() or settings.BASE_URL).rstrip("/")
