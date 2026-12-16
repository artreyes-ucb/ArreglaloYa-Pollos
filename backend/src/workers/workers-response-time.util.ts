export interface RespuestaSolicitudTrabajador {
  idSolicitud: string;
  fechaPublicacion: Date | string | null | undefined;
  fechaEnvio: Date | string | null | undefined;
}

export interface MetricasTiempoRespuesta {
  totalSolicitudesRespondidas: number;
  tiempoPromedioMinutos: number | null;
  tiempoPromedioSegundos: number | null;
  tiempoMinimoMinutos: number | null;
  tiempoMaximoMinutos: number | null;
  ultimaRespuestaEn: string | null;
  tieneInformacion: boolean;
  mensaje: string;
}

function convertirFecha(valor: Date | string | null | undefined): Date | null {
  if (valor === null || valor === undefined) {
    return null;
  }

  const fecha = valor instanceof Date ? valor : new Date(valor);
  return Number.isNaN(fecha.getTime()) ? null : fecha;
}

function redondear(valor: number, decimales = 2): number {
  const factor = 10 ** decimales;
  return Math.round((valor + Number.EPSILON) * factor) / factor;
}

/**
 * Calcula el tiempo promedio que tarda un trabajador en responder una
 * solicitud. La respuesta se mide como el envío de una cotización y se toma
 * únicamente la primera cotización enviada por solicitud para no duplicar el
 * cálculo cuando el trabajador vuelve a cotizar sobre la misma solicitud.
 *
 * Se descartan registros con fechas inválidas o inconsistentes (respuesta
 * anterior a la publicación) para no distorsionar el promedio.
 */
export function calcularMetricasTiempoRespuesta(
  respuestas: RespuestaSolicitudTrabajador[],
): MetricasTiempoRespuesta {
  const primeraRespuestaPorSolicitud = new Map<
    string,
    { fechaPublicacion: Date; fechaEnvio: Date }
  >();

  for (const respuesta of respuestas) {
    const idSolicitud = respuesta.idSolicitud?.trim();
    const fechaPublicacion = convertirFecha(respuesta.fechaPublicacion);
    const fechaEnvio = convertirFecha(respuesta.fechaEnvio);

    if (!idSolicitud || !fechaPublicacion || !fechaEnvio) {
      continue;
    }

    const diferenciaMs = fechaEnvio.getTime() - fechaPublicacion.getTime();
    if (diferenciaMs < 0) {
      continue;
    }

    const existente = primeraRespuestaPorSolicitud.get(idSolicitud);
    if (!existente || fechaEnvio < existente.fechaEnvio) {
      primeraRespuestaPorSolicitud.set(idSolicitud, {
        fechaPublicacion,
        fechaEnvio,
      });
    }
  }

  const totalSolicitudesRespondidas = primeraRespuestaPorSolicitud.size;

  if (totalSolicitudesRespondidas === 0) {
    return {
      totalSolicitudesRespondidas: 0,
      tiempoPromedioMinutos: null,
      tiempoPromedioSegundos: null,
      tiempoMinimoMinutos: null,
      tiempoMaximoMinutos: null,
      ultimaRespuestaEn: null,
      tieneInformacion: false,
      mensaje:
        'Sin información disponible: aún no hay solicitudes respondidas con tiempos válidos.',
    };
  }

  let sumaSegundos = 0;
  let minimoSegundos = Number.POSITIVE_INFINITY;
  let maximoSegundos = 0;
  let ultimaRespuesta: Date | null = null;

  for (const { fechaPublicacion, fechaEnvio } of primeraRespuestaPorSolicitud.values()) {
    const segundos =
      (fechaEnvio.getTime() - fechaPublicacion.getTime()) / 1000;

    sumaSegundos += segundos;
    minimoSegundos = Math.min(minimoSegundos, segundos);
    maximoSegundos = Math.max(maximoSegundos, segundos);

    if (!ultimaRespuesta || fechaEnvio > ultimaRespuesta) {
      ultimaRespuesta = fechaEnvio;
    }
  }

  const promedioSegundos = redondear(
    sumaSegundos / totalSolicitudesRespondidas,
  );
  const etiquetaSolicitudes =
    totalSolicitudesRespondidas === 1
      ? '1 solicitud respondida'
      : `${totalSolicitudesRespondidas} solicitudes respondidas`;

  return {
    totalSolicitudesRespondidas,
    tiempoPromedioMinutos: redondear(promedioSegundos / 60),
    tiempoPromedioSegundos: promedioSegundos,
    tiempoMinimoMinutos: redondear(minimoSegundos / 60),
    tiempoMaximoMinutos: redondear(maximoSegundos / 60),
    ultimaRespuestaEn: ultimaRespuesta ? ultimaRespuesta.toISOString() : null,
    tieneInformacion: true,
    mensaje: `Tiempo promedio calculado sobre ${etiquetaSolicitudes}.`,
  };
}
