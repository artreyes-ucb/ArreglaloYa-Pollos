import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';
import {
  CreateAdminPayload,
  CrearSancionPayload,
  EstadoAdministrable,
  RegistroAuditoria,
  ReportesAdministrativos,
  SancionUsuario,
  UpdateAdminPayload,
  Usuario,
  PerfilTrabajadorPendiente,
  PerfilTrabajadorRevision,
  ValidarPerfilTrabajadorPayload,
} from '../models/auth.models';

@Injectable({ providedIn: 'root' })
export class SuperadminService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${environment.apiUrl}/superadmin`;

  listarAdmins(): Observable<Usuario[]> {
    return this.http.get<Usuario[]>(`${this.baseUrl}/admins`);
  }

  crearAdmin(payload: CreateAdminPayload): Observable<Usuario> {
    return this.http.post<Usuario>(`${this.baseUrl}/admins`, payload);
  }

  actualizarAdmin(id: string, payload: UpdateAdminPayload): Observable<Usuario> {
    return this.http.patch<Usuario>(`${this.baseUrl}/admins/${id}`, payload);
  }

  cambiarEstado(id: string, estado: EstadoAdministrable): Observable<Usuario> {
    return this.http.patch<Usuario>(`${this.baseUrl}/admins/${id}/estado`, { estado });
  }

  listarAuditoria(): Observable<RegistroAuditoria[]> {
    return this.http.get<RegistroAuditoria[]>(`${this.baseUrl}/audit-logs`);
  }

  listarSanciones(): Observable<SancionUsuario[]> {
    return this.http.get<SancionUsuario[]>(`${this.baseUrl}/sanctions`);
  }

  crearSancion(payload: CrearSancionPayload): Observable<{ message: string }> {
    return this.http.post<{ message: string }>(`${this.baseUrl}/sanctions`, payload);
  }

  obtenerReportes(desde?: string, hasta?: string): Observable<ReportesAdministrativos> {
    const params = new URLSearchParams();
    if (desde) params.set('desde', desde);
    if (hasta) params.set('hasta', hasta);
    return this.http.get<ReportesAdministrativos>(`${this.baseUrl}/reports?${params.toString()}`);
  }
  listarPerfilesPendientes(): Observable<PerfilTrabajadorPendiente[]> {
    return this.http.get<PerfilTrabajadorPendiente[]>(
      `${environment.apiUrl}/workers/admin/pending`,
    );
  }

  obtenerPerfilParaRevision(idPerfil: string): Observable<PerfilTrabajadorRevision> {
    return this.http.get<PerfilTrabajadorRevision>(
      `${environment.apiUrl}/workers/admin/${idPerfil}`,
    );
  }

  validarPerfil(
    idPerfil: string,
    payload: ValidarPerfilTrabajadorPayload,
  ): Observable<unknown> {
    return this.http.patch(
      `${environment.apiUrl}/workers/admin/${idPerfil}/validation`,
      payload,
    );
  }
}
