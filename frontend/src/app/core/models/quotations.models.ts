
export type EstadoCotizacion = 'ENVIADA' | 'ACEPTADA' | 'RECHAZADA' | 'VENCIDA';

export type DecisionCotizacion = 'ACEPTADA' | 'RECHAZADA';

export interface CrearCotizacionPayload {
  idSolicitud: string;
  precioManoObra: number;
  precioMateriales: number;
  alcance: string;
  condiciones?: string;
}

export interface ResponderCotizacionPayload {
  decision: DecisionCotizacion;
}

export type EstadoIncremento = 'PENDIENTE' | 'APROBADO' | 'RECHAZADO';

export type DecisionIncremento = 'APROBADO' | 'RECHAZADO';

export interface CrearIncrementoCotizacionPayload {
  montoIncremento: number;
  motivo: string;
  detalle?: string;
}

export interface ResponderIncrementoCotizacionPayload {
  decision: DecisionIncremento;
}

export interface IncrementoCotizacionItem {
  idIncremento: string;
  idCotizacion: string | null;
  idSolicitud: string | null;
  motivo: string;
  precioAnterior: number;
  montoIncremento: number;
  precioNuevo: number;
  conceptosAdicionales: { detalle?: string } | null;
  estado: EstadoIncremento;
  fechaSolicitud: string;
  fechaRespuesta: string | null;
  usuarioDecision: {
    idUsuario: string;
    nombres: string;
    apellidos: string;
  } | null;
  trabajador: {
    idPerfil: string;
    nombres: string;
    apellidos: string;
  } | null;
}

export interface TrabajadorCotizacion {
  idPerfil: string;
  nombres: string;
  apellidos: string;
  descripcion: string | null;
  anosExperiencia: number | null;
  fechaRegistro?: string | null;
  esNuevoPrestador?: boolean;
}

export interface CotizacionItem {
  idCotizacion: string;
  idSolicitud: string;
  precioManoObra: number;
  precioMateriales: number;
  precioTotal: number;
  alcance: string;
  condiciones: string | null;
  estado: EstadoCotizacion;
  fechaEnvio: string;
  fechaRespuesta: string | null;
  fechaVencimiento: string | null;
  trabajador?: TrabajadorCotizacion;
}
