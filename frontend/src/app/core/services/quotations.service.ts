
import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';

import {
  CotizacionItem,
  CrearCotizacionPayload,
  CrearIncrementoCotizacionPayload,
  IncrementoCotizacionItem,
  ResponderCotizacionPayload,
  ResponderIncrementoCotizacionPayload,
} from '../models/quotations.models';

@Injectable({ providedIn: 'root' })
export class QuotationsService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${environment.apiUrl}/quotations`;

  crearCotizacion(payload: CrearCotizacionPayload): Observable<CotizacionItem> {
    return this.http.post<CotizacionItem>(this.baseUrl, payload);
  }

  listarPorSolicitud(idSolicitud: string): Observable<CotizacionItem[]> {
    return this.http.get<CotizacionItem[]>(
      `${this.baseUrl}/request/${idSolicitud}`,
    );
  }

  responderCotizacion(
    idCotizacion: string,
    payload: ResponderCotizacionPayload,
  ): Observable<CotizacionItem> {
    return this.http.patch<CotizacionItem>(
      `${this.baseUrl}/${idCotizacion}/response`,
      payload,
    );
  }

  crearIncremento(
    idCotizacion: string,
    payload: CrearIncrementoCotizacionPayload,
  ): Observable<IncrementoCotizacionItem> {
    return this.http.post<IncrementoCotizacionItem>(
      `${this.baseUrl}/${idCotizacion}/increments`,
      payload,
    );
  }

  listarIncrementos(idSolicitud: string): Observable<IncrementoCotizacionItem[]> {
    return this.http.get<IncrementoCotizacionItem[]>(
      `${this.baseUrl}/request/${idSolicitud}/increments`,
    );
  }

  responderIncremento(
    idIncremento: string,
    payload: ResponderIncrementoCotizacionPayload,
  ): Observable<IncrementoCotizacionItem> {
    return this.http.patch<IncrementoCotizacionItem>(
      `${this.baseUrl}/increments/${idIncremento}/response`,
      payload,
    );
  }
}
