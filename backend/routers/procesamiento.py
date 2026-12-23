import json
import logging
import os
import time
from datetime import date, datetime, timedelta
from typing import Optional

import cv2
from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, Response, UploadFile
from fastapi.responses import FileResponse
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from core.config import settings
from core.database import get_db
from core.security import obtener_usuario_actual
from core.tiempo import ahora
from models.paciente import Paciente
from models.seguimiento import Seguimiento
from models.usuario import Usuario
from routers.pacientes import consentimiento_vigente, obtener_paciente_propio
from models.plantilla import PlantillaIndicacion
from schemas.seguimiento import PlantillaNueva, PlantillaRespuesta, Recomendaciones, SeguimientoRespuesta
from services import color_regiones as color_svc
from services import porfirinas as porfirinas_svc
from services.clinico import ValoracionClinica, normalizar as normalizar_valoracion
from services.procesamiento_imagenes import detectar_landmarks
from services import almacenamiento as alm
from services import auditoria_service as audit
from services.analisis_colorimetrico import analizar_color
from services.calidad_captura import evaluar_captura
from services import deteccion_acne
from services.analisis_colorimetrico import _calcular_mascara_rostro
from services.similitud import ssim
from services.periorbital import analizar_periorbital, dibujar_regiones
from services import manchas as manchas_svc
from services import textura as textura_svc
from services.interpretacion import interpretar
from services.informe_pdf import generar_informe
from services.procesamiento_imagenes import procesar_par_de_imagenes
from services.suscripcion_service import exigir_acceso_avanzado

router = APIRouter(tags=["Procesamiento de imágenes"])
log = logging.getLogger("procesamiento")


def _linea_base(db: Session, paciente_id: int) -> Optional[Seguimiento]:
    return db.query(Seguimiento).filter(Seguimiento.paciente_id == paciente_id).order_by(Seguimiento.fecha.asc(), Seguimiento.id.asc()).first()


def _imagen_linea_base(db: Session, paciente_id: int):
    base = _linea_base(db, paciente_id)
    if base is None:
        return None
    ruta = alm.ruta_absoluta(base.ruta_imagen_referencia)
    return cv2.imread(ruta) if os.path.exists(ruta) else None


def _a_respuesta(s: Seguimiento) -> SeguimientoRespuesta:
    return SeguimientoRespuesta(
        id=s.id, paciente_id=s.paciente_id, fecha=s.fecha,
        landmarks_referencia=s.landmarks_referencia, landmarks_nueva=s.landmarks_nueva,
        url_imagen_referencia=f"/archivos/{s.ruta_imagen_referencia}",
        url_imagen_nueva=f"/archivos/{s.ruta_imagen_nueva}",
        url_imagen_alineada=f"/archivos/{s.ruta_imagen_alineada}",
        delta_e_promedio=s.delta_e_promedio,
        l_referencia=s.l_referencia, a_referencia=s.a_referencia, b_referencia=s.b_referencia,
        l_nueva=s.l_nueva, a_nueva=s.a_nueva, b_nueva=s.b_nueva,
        url_mapa_calor=f"/archivos/{s.ruta_mapa_calor}",
        tiempo_procesamiento_ms=s.tiempo_procesamiento_ms,
        ssim_antes=s.ssim_antes, ssim_despues=s.ssim_despues,
        lesiones_referencia=s.lesiones_referencia, lesiones_nueva=s.lesiones_nueva, lesiones_nuevas=s.lesiones_nuevas,
        lesiones_persistentes=s.lesiones_persistentes, lesiones_resueltas=s.lesiones_resueltas,
        url_imagen_lesiones=f"/archivos/{s.ruta_imagen_lesiones}" if s.ruta_imagen_lesiones else None,
        ojeras_contraste_referencia=s.ojeras_contraste_referencia, ojeras_contraste_nueva=s.ojeras_contraste_nueva,
        ojeras_detalle=json.loads(s.ojeras_detalle) if s.ojeras_detalle else None,
        url_imagen_periorbital=f"/archivos/{s.ruta_imagen_periorbital}" if s.ruta_imagen_periorbital else None,
        manchas_pct_referencia=s.manchas_pct_referencia, manchas_pct_nueva=s.manchas_pct_nueva,
        manchas_detalle=json.loads(s.manchas_detalle) if s.manchas_detalle else None,
        url_imagen_manchas=f"/archivos/{s.ruta_imagen_manchas}" if s.ruta_imagen_manchas else None,
        textura_referencia=json.loads(s.textura_referencia) if s.textura_referencia else None,
        textura_nueva=json.loads(s.textura_nueva) if s.textura_nueva else None,
        url_imagen_textura=f"/archivos/{s.ruta_imagen_textura}" if s.ruta_imagen_textura else None,
        recomendaciones=s.recomendaciones,
        valoracion_clinica=json.loads(s.valoracion_clinica) if s.valoracion_clinica else None,
        porfirinas=json.loads(s.porfirinas) if s.porfirinas else None,
        url_imagen_uv=f"/archivos/{s.ruta_imagen_uv}" if s.ruta_imagen_uv else None,
        url_imagen_uv_analisis=f"/archivos/{s.ruta_imagen_uv_analisis}" if s.ruta_imagen_uv_analisis else None,
        color_regiones=json.loads(s.color_regiones) if s.color_regiones else None,
        url_mapa_rojez=f"/archivos/{s.ruta_mapa_rojez}" if s.ruta_mapa_rojez else None,
        url_mapa_luminosidad=f"/archivos/{s.ruta_mapa_luminosidad}" if s.ruta_mapa_luminosidad else None,
        interpretacion=interpretar(s),
    )


@router.post("/procesar-seguimiento", response_model=SeguimientoRespuesta, status_code=201)
def procesar_seguimiento(
    request: Request,
    paciente_id: int = Form(...),
    imagen_referencia: Optional[UploadFile] = File(None),
    imagen_nueva: UploadFile = File(...),
    db: Session = Depends(get_db),
    usuario_actual: Usuario = Depends(obtener_usuario_actual),
):
    """RF-09, RF-10, RF-11, RF-12: alinea la nueva captura con la de referencia y analiza el cambio de
    color de piel en CIE L*a*b*. Requiere suscripción con procesamiento, paciente propio y consentimiento."""
    exigir_acceso_avanzado(db, usuario_actual)
    paciente = obtener_paciente_propio(db, usuario_actual, paciente_id)
    if not consentimiento_vigente(db, paciente.id):
        raise HTTPException(
            409,
            "Este paciente no tiene un consentimiento informado vigente. Registralo desde su ficha antes de procesar nuevas fotos.",
        )

    if imagen_referencia is not None:
        ref_bgr, hash_ref = alm.leer_imagen_validada(imagen_referencia, "imagen de referencia")
    else:
        # Sin foto de referencia: se usa la de la primera consulta del paciente (línea de base)
        ref_bgr = _imagen_linea_base(db, paciente.id)
        if ref_bgr is None:
            raise HTTPException(400, "Es la primera consulta de este paciente: elegí también una foto de referencia.")
        hash_ref = None
    nueva_bgr, hash_nueva = alm.leer_imagen_validada(imagen_nueva, "nueva captura")
    if hash_ref == hash_nueva:
        raise HTTPException(400, "Elegiste la misma foto como referencia y como nueva captura. Seleccioná dos fotos distintas.")

    inicio = time.perf_counter()
    try:
        resultado = procesar_par_de_imagenes(ref_bgr, nueva_bgr)
        if not resultado["exito"]:
            audit.registrar_fallo(db, request, usuario_actual, "seguimientos", "procesar", resultado["error"],
                                  entidad="paciente", entidad_id=paciente.id)
            raise HTTPException(422, resultado["error"])
        analisis = analizar_color(ref_bgr, resultado["imagen_alineada"], resultado["puntos_referencia"])
        if not analisis["exito"]:
            audit.registrar_fallo(db, request, usuario_actual, "seguimientos", "procesar", analisis["error"],
                                  entidad="paciente", entidad_id=paciente.id)
            raise HTTPException(422, analisis["error"])
        alto, ancho = ref_bgr.shape[:2]
        mascara = _calcular_mascara_rostro(resultado["puntos_referencia"], alto, ancho) == 255
        # RF-13: SSIM sin alinear (solo redimensionada) vs. alineada, sobre el rostro
        ssim_antes = ssim(ref_bgr, cv2.resize(nueva_bgr, (ancho, alto)), mascara)
        ssim_despues = ssim(ref_bgr, resultado["imagen_alineada"], mascara)
        # Color por zona: qué componente cambió (luz, rojez, tono) y dónde
        color_zonas = color_svc.analizar(ref_bgr, resultado["imagen_alineada"], resultado["puntos_referencia"], mascara)
        # RF-16: ojeras. La imagen alineada tiene la geometría de la referencia, así que se usan sus puntos.
        puntos_ref = resultado["puntos_referencia"]
        ojeras_ref = analizar_periorbital(ref_bgr, puntos_ref)
        ojeras_nueva = analizar_periorbital(resultado["imagen_alineada"], puntos_ref)
        imagen_ojeras = dibujar_regiones(resultado["imagen_alineada"], puntos_ref) if ojeras_nueva else None
        # Manchas: la misma superficie de piel (de la referencia) en ambas fotos
        piel = manchas_svc.mascara_piel(puntos_ref, alto, ancho)
        manchas_ref = manchas_svc.detectar_manchas(ref_bgr, piel)
        manchas_nueva = manchas_svc.detectar_manchas(resultado["imagen_alineada"], piel)
        imagen_manchas = (manchas_svc.dibujar_comparacion(resultado["imagen_alineada"], piel, manchas_ref, manchas_nueva)
                          if manchas_ref and manchas_nueva else None)
        # Textura: líneas, poros y brillo, en las mismas zonas (de la referencia) en ambas fotos
        textura_ref = textura_svc.analizar(ref_bgr, puntos_ref)
        textura_nueva = textura_svc.analizar(resultado["imagen_alineada"], puntos_ref)
        imagen_textura = textura_svc.dibujar(resultado["imagen_alineada"], puntos_ref, textura_nueva) if textura_ref and textura_nueva else None
        # RF-14 / RF-15: detección y comparación de lesiones (si el modelo está instalado)
        lesiones = None
        if deteccion_acne.disponible():
            # Solo sobre piel (sin ojos, cejas, labios ni fosas nasales): ahí el modelo confunde estructuras con lesiones
            zona = piel if piel is not None and piel.any() else mascara
            en_ref = deteccion_acne.detectar_lesiones(ref_bgr, zona)
            en_nueva = deteccion_acne.detectar_lesiones(resultado["imagen_alineada"], zona)
            comp = deteccion_acne.comparar_lesiones(en_ref, en_nueva)
            lesiones = {"referencia": en_ref, "nueva": en_nueva, **comp,
                        "imagen": deteccion_acne.dibujar_comparacion(resultado["imagen_alineada"], comp)}
    except HTTPException:
        raise
    except Exception:
        log.exception("Falló el procesamiento de imágenes")
        raise HTTPException(500, "No pudimos procesar las fotos. Probá con otras imágenes; si sigue fallando, avisá al soporte.")
    tiempo_ms = int((time.perf_counter() - inicio) * 1000)

    claves = {k: alm.nueva_clave() for k in ("ref", "nueva", "alineada", "mapa")}
    if lesiones:
        claves["lesiones"] = alm.nueva_clave()
    if imagen_ojeras is not None:
        claves["ojeras"] = alm.nueva_clave()
    if imagen_manchas is not None:
        claves["manchas"] = alm.nueva_clave()
    if imagen_textura is not None:
        claves["textura"] = alm.nueva_clave()
    claves["rojez"], claves["luz"] = alm.nueva_clave(), alm.nueva_clave()
    try:
        alm.guardar_imagen(ref_bgr, claves["ref"])
        alm.guardar_imagen(nueva_bgr, claves["nueva"])
        alm.guardar_imagen(resultado["imagen_alineada"], claves["alineada"])
        alm.guardar_imagen(analisis["mapa_calor"], claves["mapa"])
        if lesiones:
            alm.guardar_imagen(lesiones["imagen"], claves["lesiones"])
        if imagen_ojeras is not None:
            alm.guardar_imagen(imagen_ojeras, claves["ojeras"])
        if imagen_manchas is not None:
            alm.guardar_imagen(imagen_manchas, claves["manchas"])
        if imagen_textura is not None:
            alm.guardar_imagen(imagen_textura, claves["textura"])
        alm.guardar_imagen(color_zonas["_mapa_rojez"], claves["rojez"])
        alm.guardar_imagen(color_zonas["_mapa_luz"], claves["luz"])
        seg = Seguimiento(
            paciente_id=paciente.id, usuario_id=usuario_actual.id, fecha=ahora(),
            ruta_imagen_referencia=claves["ref"], ruta_imagen_nueva=claves["nueva"],
            ruta_imagen_alineada=claves["alineada"], ruta_mapa_calor=claves["mapa"],
            landmarks_referencia=resultado["cantidad_landmarks_referencia"], landmarks_nueva=resultado["cantidad_landmarks_nueva"],
            delta_e_promedio=analisis["delta_e_promedio"],
            l_referencia=analisis["l_referencia"], a_referencia=analisis["a_referencia"], b_referencia=analisis["b_referencia"],
            l_nueva=analisis["l_nueva"], a_nueva=analisis["a_nueva"], b_nueva=analisis["b_nueva"],
            tiempo_procesamiento_ms=tiempo_ms,
            ssim_antes=round(ssim_antes, 4), ssim_despues=round(ssim_despues, 4),
            color_regiones=json.dumps(color_svc.resumen(color_zonas)),
            ruta_mapa_rojez=claves["rojez"], ruta_mapa_luminosidad=claves["luz"],
        )
        if lesiones:
            seg.lesiones_referencia, seg.lesiones_nueva = len(lesiones["referencia"]), len(lesiones["nueva"])
            seg.lesiones_nuevas, seg.lesiones_persistentes = len(lesiones["nuevas"]), len(lesiones["persistentes"])
            seg.lesiones_resueltas = len(lesiones["resueltas"])
            seg.lesiones_detalle = json.dumps({k: lesiones[k] for k in ("referencia", "nueva", "nuevas", "persistentes", "resueltas")})
            seg.ruta_imagen_lesiones = claves["lesiones"]
        if ojeras_ref and ojeras_nueva:
            seg.ojeras_contraste_referencia = ojeras_ref["contraste_L_promedio"]
            seg.ojeras_contraste_nueva = ojeras_nueva["contraste_L_promedio"]
            seg.ojeras_detalle = json.dumps({"referencia": ojeras_ref, "nueva": ojeras_nueva})
            seg.ruta_imagen_periorbital = claves["ojeras"]
        if imagen_manchas is not None:
            seg.manchas_pct_referencia, seg.manchas_pct_nueva = manchas_ref["area_pct"], manchas_nueva["area_pct"]
            seg.manchas_detalle = json.dumps({"referencia": manchas_svc.resumen(manchas_ref), "nueva": manchas_svc.resumen(manchas_nueva)})
            seg.ruta_imagen_manchas = claves["manchas"]
        if imagen_textura is not None:
            seg.textura_referencia = json.dumps(textura_svc.resumen(textura_ref))
            seg.textura_nueva = json.dumps(textura_svc.resumen(textura_nueva))
            seg.ruta_imagen_textura = claves["textura"]
        db.add(seg)
        db.commit()
        db.refresh(seg)
    except Exception:
        # Nada queda a medias: se deshace la base y se borran las imágenes ya escritas (RNF-16)
        db.rollback()
        alm.borrar_silencioso(list(claves.values()))
        log.exception("No se pudo guardar el seguimiento")
        raise HTTPException(500, "No pudimos guardar el seguimiento y no se realizó ningún cambio. Intentá de nuevo.")

    excedido = tiempo_ms > settings.TIEMPO_MAXIMO_PROCESAMIENTO_SEGUNDOS * 1000
    audit.registrar(db, request, usuario_actual, "seguimientos", "procesar", entidad="seguimiento", entidad_id=seg.id,
                    despues={"paciente_id": paciente.id, "delta_e": round(seg.delta_e_promedio, 3), "tiempo_ms": tiempo_ms},
                    detalle=f"Superó el máximo de {settings.TIEMPO_MAXIMO_PROCESAMIENTO_SEGUNDOS}s (RNF-06)" if excedido else None)
    return _a_respuesta(seg)


@router.get("/pacientes/{paciente_id}/seguimientos", response_model=list[SeguimientoRespuesta])
def listar_seguimientos(
    paciente_id: int,
    response: Response,
    desde: Optional[date] = None,
    hasta: Optional[date] = None,
    pagina: int = Query(1, ge=1),
    tamano: int = Query(20, ge=1, le=100),
    db: Session = Depends(get_db),
    usuario_actual: Usuario = Depends(obtener_usuario_actual),
):
    """Historial de un paciente PROPIO, del más reciente al más antiguo, con filtro por fechas y paginación."""
    paciente = obtener_paciente_propio(db, usuario_actual, paciente_id, incluir_inactivos=True)
    q = db.query(Seguimiento).filter(Seguimiento.paciente_id == paciente.id)
    if desde:
        q = q.filter(Seguimiento.fecha >= datetime.combine(desde, datetime.min.time()))
    if hasta:
        q = q.filter(Seguimiento.fecha < datetime.combine(hasta, datetime.min.time()) + timedelta(days=1))
    response.headers["X-Total-Count"] = str(q.count())
    filas = q.order_by(Seguimiento.fecha.desc()).offset((pagina - 1) * tamano).limit(tamano).all()
    return [_a_respuesta(s) for s in filas]


def _seguimiento_propio(db: Session, usuario: Usuario, seguimiento_id: int) -> Seguimiento:
    seg = (db.query(Seguimiento).join(Paciente, Paciente.id == Seguimiento.paciente_id)
           .filter(Seguimiento.id == seguimiento_id, Paciente.dermatologo_id == usuario.id).first())
    if not seg:
        raise HTTPException(404, "No encontramos ese seguimiento o no tenés permiso para verlo.")
    return seg


@router.put("/seguimientos/{seguimiento_id}/valoracion", response_model=SeguimientoRespuesta)
def guardar_valoracion(seguimiento_id: int, datos: ValoracionClinica, request: Request, db: Session = Depends(get_db),
                       usuario_actual: Usuario = Depends(obtener_usuario_actual)):
    """Escalas clínicas (IGA, mMASI) y mediciones con equipo externo que carga la profesional. Todo vacío = se borra."""
    seg = _seguimiento_propio(db, usuario_actual, seguimiento_id)
    valor = normalizar_valoracion(datos)
    seg.valoracion_clinica = json.dumps(valor) if valor else None
    db.commit()
    audit.registrar(db, request, usuario_actual, "seguimientos", "valoracion_clinica", entidad="seguimiento", entidad_id=seg.id,
                    despues={"campos": sorted(valor) if valor else []})
    return _a_respuesta(seg)


@router.post("/seguimientos/{seguimiento_id}/foto-uv", response_model=SeguimientoRespuesta)
def subir_foto_uv(seguimiento_id: int, request: Request, imagen: UploadFile = File(...), db: Session = Depends(get_db),
                  usuario_actual: Usuario = Depends(obtener_usuario_actual)):
    """Foto con luz UV (lámpara de Wood): cuenta las porfirinas fluorescentes. Reemplaza una foto UV anterior."""
    exigir_acceso_avanzado(db, usuario_actual)
    seg = _seguimiento_propio(db, usuario_actual, seguimiento_id)
    if not consentimiento_vigente(db, seg.paciente_id):
        raise HTTPException(409, "Este paciente no tiene un consentimiento informado vigente.")
    img, _ = alm.leer_imagen_validada(imagen, "foto con luz UV")
    try:
        r = porfirinas_svc.analizar(img, detectar_landmarks(img))
        analisis = porfirinas_svc.dibujar(img, r)
    except Exception:
        log.exception("Falló el análisis de la foto UV")
        raise HTTPException(500, "No pudimos analizar la foto con luz UV. Probá con otra foto.")
    viejas = [c for c in (seg.ruta_imagen_uv, seg.ruta_imagen_uv_analisis) if c]
    k_uv, k_an = alm.nueva_clave(), alm.nueva_clave()
    try:
        alm.guardar_imagen(img, k_uv)
        alm.guardar_imagen(analisis, k_an)
        seg.porfirinas = json.dumps(porfirinas_svc.resumen(r))
        seg.ruta_imagen_uv, seg.ruta_imagen_uv_analisis = k_uv, k_an
        db.commit()
    except Exception:
        db.rollback()
        alm.borrar_silencioso([k_uv, k_an])
        raise HTTPException(500, "No pudimos guardar la foto con luz UV. Intentá de nuevo.")
    alm.borrar_silencioso(viejas)
    audit.registrar(db, request, usuario_actual, "seguimientos", "foto_uv", entidad="seguimiento", entidad_id=seg.id,
                    despues={"porfirinas": r["cantidad"]})
    return _a_respuesta(seg)


def _plantillas_vigentes(db: Session, usuario: Usuario):
    return db.query(PlantillaIndicacion).filter(PlantillaIndicacion.usuario_id == usuario.id, PlantillaIndicacion.eliminada_en.is_(None))


@router.get("/plantillas-indicaciones", response_model=list[PlantillaRespuesta])
def listar_plantillas(db: Session = Depends(get_db), usuario_actual: Usuario = Depends(obtener_usuario_actual)):
    return _plantillas_vigentes(db, usuario_actual).order_by(PlantillaIndicacion.titulo).all()


@router.post("/plantillas-indicaciones", response_model=PlantillaRespuesta, status_code=201)
def crear_plantilla(datos: PlantillaNueva, request: Request, db: Session = Depends(get_db),
                    usuario_actual: Usuario = Depends(obtener_usuario_actual)):
    maximo = getattr(settings, "MAX_PLANTILLAS", 50)
    if _plantillas_vigentes(db, usuario_actual).count() >= maximo:
        raise HTTPException(400, f"Llegaste al máximo de {maximo} plantillas. Borrá alguna para crear otra.")
    titulo = datos.titulo.strip()
    if _plantillas_vigentes(db, usuario_actual).filter(func.lower(PlantillaIndicacion.titulo) == titulo.lower()).first():
        # La base también lo impide (índice único parcial); esto da un mensaje claro antes de llegar ahí.
        raise HTTPException(409, f"Ya tenés una plantilla llamada «{titulo}». Elegí otro título o borrá la anterior.")
    p = PlantillaIndicacion(usuario_id=usuario_actual.id, titulo=titulo, texto=datos.texto.strip())
    db.add(p)
    db.commit()
    db.refresh(p)
    audit.registrar(db, request, usuario_actual, "seguimientos", "plantilla_crear", entidad="plantilla", entidad_id=p.id)
    return p


@router.delete("/plantillas-indicaciones/{plantilla_id}", status_code=204)
def borrar_plantilla(plantilla_id: int, request: Request, db: Session = Depends(get_db),
                     usuario_actual: Usuario = Depends(obtener_usuario_actual)):
    """Borrado lógico: deja de listarse, pero el registro se conserva."""
    p = _plantillas_vigentes(db, usuario_actual).filter(PlantillaIndicacion.id == plantilla_id).first()
    if not p:
        raise HTTPException(404, "No encontramos esa plantilla.")
    p.eliminada_en = ahora()
    db.commit()
    audit.registrar(db, request, usuario_actual, "seguimientos", "plantilla_borrar", entidad="plantilla", entidad_id=p.id,
                    antes={"titulo": p.titulo})
    return Response(status_code=204)


@router.put("/seguimientos/{seguimiento_id}/recomendaciones", response_model=SeguimientoRespuesta)
def guardar_recomendaciones(seguimiento_id: int, datos: Recomendaciones, request: Request, db: Session = Depends(get_db),
                            usuario_actual: Usuario = Depends(obtener_usuario_actual)):
    """Indicaciones del profesional para el paciente; salen en el informe PDF. Texto vacío = se borran."""
    seg = (db.query(Seguimiento).join(Paciente, Paciente.id == Seguimiento.paciente_id)
           .filter(Seguimiento.id == seguimiento_id, Paciente.dermatologo_id == usuario_actual.id).first())
    if not seg:
        raise HTTPException(404, "No encontramos ese seguimiento o no tenés permiso para verlo.")
    antes = seg.recomendaciones
    seg.recomendaciones = datos.texto.strip() or None
    db.commit()
    audit.registrar(db, request, usuario_actual, "seguimientos", "recomendaciones", entidad="seguimiento", entidad_id=seg.id,
                    antes={"largo": len(antes or "")}, despues={"largo": len(seg.recomendaciones or "")})
    return _a_respuesta(seg)


@router.get("/seguimientos/{seguimiento_id}/informe.pdf")
def informe_pdf(seguimiento_id: int, request: Request, db: Session = Depends(get_db),
                usuario_actual: Usuario = Depends(obtener_usuario_actual)):
    """Informe para entregar al paciente: fotos comparadas, resumen en palabras e índices (solo del dermatólogo dueño)."""
    exigir_acceso_avanzado(db, usuario_actual)
    seg = (db.query(Seguimiento).join(Paciente, Paciente.id == Seguimiento.paciente_id)
           .filter(Seguimiento.id == seguimiento_id, Paciente.dermatologo_id == usuario_actual.id).first())
    if not seg:
        raise HTTPException(404, "No encontramos ese seguimiento o no tenés permiso para verlo.")
    pdf = generar_informe(seg, seg.paciente, usuario_actual)
    audit.registrar(db, request, usuario_actual, "reportes", "informe_pdf", entidad="seguimiento", entidad_id=seg.id)
    nombre = f"informe_ci{seg.paciente.cedula}_{seg.fecha:%Y%m%d}.pdf"
    return Response(content=pdf, media_type="application/pdf",
                    headers={"Content-Disposition": f'attachment; filename="{nombre}"', "Cache-Control": "no-store"})


COLUMNAS_RUTA = (
    "ruta_imagen_referencia", "ruta_imagen_nueva", "ruta_imagen_alineada", "ruta_mapa_calor",
    "ruta_imagen_lesiones", "ruta_imagen_periorbital", "ruta_imagen_manchas", "ruta_imagen_textura",
    "ruta_imagen_uv", "ruta_imagen_uv_analisis", "ruta_mapa_rojez", "ruta_mapa_luminosidad",
)


@router.get("/archivos/{clave:path}")
def descargar_archivo(clave: str, db: Session = Depends(get_db), usuario_actual: Usuario = Depends(obtener_usuario_actual)):
    """Las imágenes clínicas ya no son públicas: solo las ve el dermatólogo dueño del paciente."""
    seg = (
        db.query(Seguimiento)
        .join(Paciente, Paciente.id == Seguimiento.paciente_id)
        .filter(
            Paciente.dermatologo_id == usuario_actual.id,
            # Cada columna ruta_* tiene su índice: PostgreSQL combina los 12 (BitmapOr) sin recorrer la tabla.
            or_(*(getattr(Seguimiento, c) == clave for c in COLUMNAS_RUTA)),
        )
        .first()
    )
    if not seg:
        raise HTTPException(404, "No encontramos esa imagen o no tenés permiso para verla.")
    destino = alm.ruta_absoluta(clave)
    return FileResponse(destino, media_type="image/jpeg", headers={"Cache-Control": "private, max-age=300"})


@router.get("/pacientes/{paciente_id}/referencia")
def referencia_del_paciente(paciente_id: int, db: Session = Depends(get_db), usuario_actual: Usuario = Depends(obtener_usuario_actual)):
    """Foto de la primera consulta: la app la muestra semitransparente sobre la cámara (guía de captura, RF-03)."""
    paciente = obtener_paciente_propio(db, usuario_actual, paciente_id, incluir_inactivos=True)
    base = _linea_base(db, paciente.id)
    if base is None:
        return {"existe": False, "url": None, "fecha": None}
    return {"existe": True, "url": f"/archivos/{base.ruta_imagen_referencia}", "fecha": base.fecha}


@router.post("/verificar-captura")
def verificar_captura(
    imagen: UploadFile = File(...),
    paciente_id: Optional[int] = Form(None),
    db: Session = Depends(get_db),
    usuario_actual: Usuario = Depends(obtener_usuario_actual),
):
    """RF-03: revisa la foto recién tomada (rostro, distancia, centrado, inclinación, giro, luz, nitidez) y,
    si el paciente ya tiene consultas, la compara con su foto de referencia. No guarda nada."""
    img, _ = alm.leer_imagen_validada(imagen, "foto")
    referencia = None
    if paciente_id is not None:
        paciente = obtener_paciente_propio(db, usuario_actual, paciente_id)
        referencia = _imagen_linea_base(db, paciente.id)
    resultado = evaluar_captura(img, referencia)
    log.info("verificar-captura usuario=%s tamaño=%sx%s apta=%s problemas=%s", usuario_actual.id, img.shape[1], img.shape[0],
             resultado["apta"], [f"{c['codigo']}:{c['nivel']}" for c in resultado["controles"] if c["nivel"] != "ok"])
    return resultado
