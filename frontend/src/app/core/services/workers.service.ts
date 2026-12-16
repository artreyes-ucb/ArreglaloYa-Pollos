import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';

export interface DisponibilidadTrabajador {
  idDisponibilidad?: string;
  diaSemana: number;
  horaInicio: string;
  horaFin: string;
  disponible: boolean;
}

export interface SolicitudAgenda {
  idSolicitud: string;
  descripcion: string;
  ubicacionGeneral: string;
  estado: string;
  cliente?: { nombres?: string; apellidos?: string; correo?: string };
}

export interface ServicioProgramado {
  idProgramacion: string;
  fechaServicio: string;
  horaInicio: string;
  horaFin: string;
  estado: string;
  solicitud: SolicitudAgenda;
}

export interface ProgramarServicioPayload {
  idSolicitud: string;
  fechaServicio: string;
  horaInicio: string;
  horaFin: string;
}

export interface ServicioTrabajadorPayload {
  idCategoria: number;
  nombreServicio: string;
  descripcion?: string;
  precioEstimado: number;
}

export interface ActualizarPerfilTrabajadorPayload {
  descripcion: string;
  anosExperiencia: number;
  documentoIdentidad: string;
  datosBancarios: string;
  servicios: ServicioTrabajadorPayload[];
  zonasIds: number[];
}

export interface PerfilTrabajador {
  idPerfil: string;
  idUsuario: string;
  descripcion: string | null;
  anosExperiencia: number;
  documentoIdentidad: string | null;
  datosBancarios: string | null;
  estadoValidacion: 'PENDIENTE' | 'APROBADO' | 'RECHAZADO';
  fechaValidacion: string | null;

  servicios: {
    idServicioTrabajador: string;
    idCategoria: number;
    categoria: string;
    nombreServicio: string;
    descripcion: string | null;
    precioEstimado: number;
  }[];

  zonas: {
    idZona: number;
    nombre: string;
  }[];
}

export interface TiempoPromedioRespuesta {
  idPerfil: string;
  totalSolicitudesRespondidas: number;
  totalCotizacionesEnviadas: number;
  tiempoPromedioMinutos: number | null;
  tiempoPromedioSegundos: number | null;
  tiempoMinimoMinutos: number | null;
  tiempoMaximoMinutos: number | null;
  ultimaRespuestaEn: string | null;
  tieneInformacion: boolean;
  mensaje: string;
}

@Injectable({ providedIn: 'root' })
export class WorkersService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${environment.apiUrl}/workers`;

    obtenerMiPerfil(): Observable<PerfilTrabajador> {
    return this.http.get<PerfilTrabajador>(
      `${this.baseUrl}/me`
    );
  }

  actualizarMiPerfil(
    payload: ActualizarPerfilTrabajadorPayload
  ): Observable<PerfilTrabajador> {
    return this.http.patch<PerfilTrabajador>(
      `${this.baseUrl}/me`,
      payload
    );
  }

  obtenerTiempoPromedioRespuesta(): Observable<TiempoPromedioRespuesta> {
    return this.http.get<TiempoPromedioRespuesta>(
      `${this.baseUrl}/me/response-time`
    );
  }

  obtenerDisponibilidad(): Observable<DisponibilidadTrabajador[]> {
    return this.http.get<DisponibilidadTrabajador[]>(`${this.baseUrl}/me/availability`);
  }

  guardarDisponibilidad(payload: DisponibilidadTrabajador): Observable<unknown> {
    return this.http.post(`${this.baseUrl}/me/availability`, payload);
  }

  obtenerAgenda(): Observable<ServicioProgramado[]> {
    return this.http.get<ServicioProgramado[]>(`${this.baseUrl}/me/schedule`);
  }

  programarServicio(payload: ProgramarServicioPayload): Observable<unknown> {
    return this.http.post(`${this.baseUrl}/me/schedule`, payload);
  }

  listarCotizacionesAceptadasPendientes(): Observable<any[]> {
    return this.http.get<any[]>(`${this.baseUrl}/me/accepted-quotations`);
  }
}
