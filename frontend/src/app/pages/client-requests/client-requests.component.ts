
import { DatePipe } from '@angular/common';
import { Component, OnInit, OnDestroy, computed, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { PrestadorRecienteItem, WorkersService } from '../../core/services/workers.service';

import {
  CategoriaServicioItem,
  FotografiaSolicitudPayload,
  HistoryPaginatedResponse,
  HistoryQueryParams,
  SolicitudServicioDetalle,
  SolicitudServicioItem,
  WhatsappLinkResponse,
  ZonaItem,
} from '../../core/models/requests.models';

import {
  CotizacionItem,
  DecisionCotizacion,
  DecisionIncremento,
  IncrementoCotizacionItem,
} from '../../core/models/quotations.models';
import { ReprogramacionVisitaItem, VisitaPreviaItem } from '../../core/models/visits.models';

import { AuthService } from '../../core/services/auth.service';
import { NotificationsService } from '../../core/services/notifications.service';
import { QuotationsService } from '../../core/services/quotations.service';
import { RequestsService } from '../../core/services/requests.service';
import { VisitsService } from '../../core/services/visits.service';
import { mensajeDeError } from '../../core/utils/http-error.util';

@Component({
  selector: 'app-client-requests',
  imports: [ReactiveFormsModule, DatePipe],
  templateUrl: './client-requests.component.html',
  styleUrl: './client-requests.component.css',
})
export class ClientRequestsComponent implements OnInit, OnDestroy {
  private readonly fb = inject(FormBuilder);

  protected readonly ahora = signal(Date.now());
  private reloj: ReturnType<typeof setInterval> | undefined;
  protected readonly requestsService = inject(RequestsService);
  private readonly notificationsService = inject(NotificationsService);
  private readonly quotationsService = inject(QuotationsService);
  private readonly visitsService = inject(VisitsService);
  private readonly authService = inject(AuthService);

  protected readonly usuarioId = computed(() => this.authService.usuario()?.id ?? null);

  protected readonly categorias = signal<CategoriaServicioItem[]>([]);
  protected readonly zonas = signal<ZonaItem[]>([]);
  protected readonly solicitudes = signal<SolicitudServicioItem[]>([]);
  protected readonly filtroEstado = signal<string>('');
  protected readonly cargando = signal(false);
  protected readonly errorCarga = signal('');
  protected readonly mensajeExito = signal('');

  // Modal crear / editar
  protected readonly modalFormAbierto = signal(false);
  protected readonly editandoId = signal<string | null>(null);
  protected readonly guardandoForm = signal(false);
  protected readonly errorForm = signal('');
  protected readonly fotosAdjuntas = signal<FotografiaSolicitudPayload[]>([]);
  protected readonly subiendoFoto = signal(false);

  // Modal detalle e historial
  protected readonly detalleAbierto = signal<SolicitudServicioDetalle | null>(null);
  protected readonly cargandoDetalle = signal(false);

  // Historial avanzado
  protected readonly historial = signal<HistoryPaginatedResponse>({
    data: [],
    meta: {
      total: 0,
      page: 1,
      limit: 10,
      totalPages: 0,
      order: 'DESC',
      filtrosDisponibles: { tiposEvento: [], actores: [] },
    },
  });
  protected readonly cargandoHistorial = signal(false);
  protected readonly filtros = signal<HistoryQueryParams>({});

  // Cotizaciones recibidas
  protected readonly cotizaciones = signal<CotizacionItem[]>([]);
  protected readonly cargandoCotizaciones = signal(false);
  protected readonly errorCotizaciones = signal('');
  protected readonly cotizacionRespondiendo = signal<string | null>(null);

  // Incrementos de precio (CU-03)
  protected readonly incrementos = signal<IncrementoCotizacionItem[]>([]);
  protected readonly cargandoIncrementos = signal(false);
  protected readonly errorIncrementos = signal('');
  protected readonly incrementoRespondiendo = signal<string | null>(null);

  // Visitas previas
  protected readonly visitas = signal<VisitaPreviaItem[]>([]);
  protected readonly cargandoVisitas = signal(false);
  protected readonly errorVisitas = signal('');
  protected readonly guardandoVisita = signal(false);
  protected readonly guardandoReprogramacion = signal(false);
  protected readonly reprogramandoVisitaId = signal<string | null>(null);
  protected readonly respuestaReprogramacionId = signal<string | null>(null);
  // CU-15 A: trabajadores que ya cotizaron para la solicitud, para que el
  // cliente solo pueda asignar la visita a uno de ellos.
  protected readonly trabajadoresCotizacion = computed(() => {
    const mapa = new Map<string, { idPerfil: string; nombre: string }>();
    for (const cotizacion of this.cotizaciones()) {
      const trabajador = cotizacion.trabajador;
      if (!trabajador?.idPerfil) continue;
      if (!['ENVIADA', 'ACEPTADA'].includes(cotizacion.estado)) continue;
      if (!mapa.has(trabajador.idPerfil)) {
        mapa.set(trabajador.idPerfil, {
          idPerfil: trabajador.idPerfil,
          nombre: `${trabajador.nombres} ${trabajador.apellidos}`.trim(),
        });
      }
    }
    return [...mapa.values()];
  });
  protected readonly visitaForm = this.fb.nonNullable.group({
    idPerfil: [''],
    fechaPropuesta: ['', [Validators.required]],
    horaPropuesta: ['', [Validators.required]],
    resultado: [''],
  });
  protected readonly reprogramForm = this.fb.nonNullable.group({
    fechaPropuesta: ['', [Validators.required]],
    horaInicioPropuesta: ['', [Validators.required]],
    horaFinPropuesta: ['', [Validators.required]],
    motivo: ['', [Validators.required, Validators.minLength(5), Validators.maxLength(500)]],
  });

  // Modal cancelar
  protected readonly solicitudACancelar = signal<SolicitudServicioItem | null>(null);
  protected readonly cancelando = signal(false);
  protected readonly errorCancelar = signal('');

  // Modal WhatsApp (CU-25 / HU-F20)
  protected readonly whatsappModal = signal<WhatsappLinkResponse | null>(null);
  protected readonly cargandoWhatsapp = signal(false);
  protected readonly errorWhatsapp = signal('');

  protected readonly hoyIso = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/La_Paz',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());

  protected readonly formulario = this.fb.nonNullable.group({
    idCategoria: [0, [Validators.required, Validators.min(1)]],
    idZona: [0, [Validators.required, Validators.min(1)]],
    ubicacionGeneral: [
      '',
      [
        Validators.required,
        Validators.minLength(3),
        Validators.maxLength(200),
      ],
    ],
    fechaPreferida: [''],
    descripcion: [
      '',
      [
        Validators.required,
        Validators.minLength(10),
        Validators.maxLength(2000),
      ],
    ],
  });

  protected readonly formCancelar = this.fb.nonNullable.group({
    motivo: ['', [Validators.maxLength(300)]],
  });

  protected readonly resumenEstados = computed(() => {
    const lista = this.solicitudes();

    return {
      total: lista.length,
      activas: lista.filter(
        (s) => s.estado === 'ACTIVA' || s.estado === 'EN_COTIZACION',
      ).length,
      prioridadReducida: lista.filter(
        (s) => s.estado === 'PRIORIDAD_REDUCIDA',
      ).length,
      programadas: lista.filter(
        (s) => s.estado === 'PROGRAMADA' || s.estado === 'CONTRATADA',
      ).length,
      cerradas: lista.filter(
        (s) =>
          s.estado === 'CANCELADA' ||
          s.estado === 'VENCIDA' ||
          s.estado === 'COMPLETADA',
      ).length,
    };
  });

  protected readonly solicitudesFiltradas = computed(() => {
    const filtro = this.filtroEstado();

    if (!filtro) {
      return this.solicitudes();
    }

    if (filtro === 'PROGRAMADA') {
      return this.solicitudes().filter(
        (s) => s.estado === 'PROGRAMADA' || s.estado === 'CONTRATADA',
      );
    }

    return this.solicitudes().filter((s) => s.estado === filtro);
  });

  private readonly workersService = inject(WorkersService);

  protected readonly prestadoresRecientes = signal<PrestadorRecienteItem[]>([]);
  protected readonly cargandoPrestadores = signal(false);
  protected readonly errorPrestadores = signal('');
  protected readonly soloNuevos7Dias = signal(false);

  protected readonly prestadoresVisibles = computed(() => {
    const lista = this.prestadoresRecientes();
    return this.soloNuevos7Dias() ? lista.filter((p) => p.esNuevoPrestador) : lista;
  });

ngOnInit(): void {
  this.cargarCatalogos();
  this.cargarSolicitudes();

  this.reloj = setInterval(() => {
    this.ahora.set(Date.now());
  }, 1000);

  this.cargarPrestadoresRecientes();
}

ngOnDestroy(): void {
  if (this.reloj) {
    clearInterval(this.reloj);
  }
}

protected cargarPrestadoresRecientes(): void {
    this.cargandoPrestadores.set(true);
    this.errorPrestadores.set('');
    this.workersService.listarPrestadoresRecientes(6).subscribe({
      next: (lista) => {
        this.prestadoresRecientes.set(lista ?? []);
        this.cargandoPrestadores.set(false);
      },
      error: (err: unknown) => {
        this.errorPrestadores.set(
          mensajeDeError(err, 'No se pudo cargar la lista de prestadores recientes.'),
        );
        this.cargandoPrestadores.set(false);
      },
    });
  }
  
protected cotizacionVencida(cotizacion: CotizacionItem): boolean {
  if (!cotizacion.fechaVencimiento) {
    return false;
  }

  return new Date(cotizacion.fechaVencimiento).getTime() <= this.ahora();
}

protected tiempoRestante(cotizacion: CotizacionItem): string {
  if (!cotizacion.fechaVencimiento) {
    return 'Sin fecha de vencimiento';
  }

  const diferencia =
    new Date(cotizacion.fechaVencimiento).getTime() - this.ahora();

  if (diferencia <= 0) {
    return 'Cotización vencida';
  }

  const segundos = Math.floor(diferencia / 1000);
  const dias = Math.floor(segundos / 86400);
  const horas = Math.floor((segundos % 86400) / 3600);
  const minutos = Math.floor((segundos % 3600) / 60);
  const restantes = segundos % 60;

  return `${dias}d ${horas}h ${minutos}m ${restantes}s`;
}

  protected cargarCatalogos(): void {
    this.requestsService.obtenerCatalogos().subscribe({
      next: (res) => {
        this.categorias.set(res.categorias);
        this.zonas.set(res.zonas);
      },
      error: () => {
        // El error principal se mostrará al intentar publicar si falló el catálogo.
      },
    });
  }

  protected cargarSolicitudes(): void {
    this.cargando.set(true);
    this.errorCarga.set('');

    this.requestsService.listarMisSolicitudes().subscribe({
      next: (lista) => {
        this.solicitudes.set(lista);
        this.cargando.set(false);
      },
      error: (err: unknown) => {
        this.cargando.set(false);
        this.errorCarga.set(
          mensajeDeError(err, 'No se pudieron cargar tus solicitudes.'),
        );
      },
    });
  }

  protected seleccionarFiltro(estado: string): void {
    this.filtroEstado.set(estado);
  }

  protected abrirNuevaSolicitud(): void {
    this.editandoId.set(null);
    this.errorForm.set('');
    this.fotosAdjuntas.set([]);

    this.formulario.reset({
      idCategoria: this.categorias()[0]?.idCategoria ?? 0,
      idZona: this.zonas()[0]?.idZona ?? 0,
      ubicacionGeneral: '',
      fechaPreferida: '',
      descripcion: '',
    });

    this.modalFormAbierto.set(true);
  }

  protected abrirEditarSolicitud(solicitud: SolicitudServicioItem): void {
    if (!solicitud.puedeModificar) {
      return;
    }

    this.editandoId.set(solicitud.idSolicitud);
    this.errorForm.set('');

    this.fotosAdjuntas.set(
      solicitud.fotografias.map((f) => ({
        rutaImagen: f.rutaImagen,
        descripcion: f.descripcion ?? undefined,
      })),
    );

    this.formulario.reset({
      idCategoria: solicitud.categoria?.idCategoria ?? 0,
      idZona: solicitud.zona?.idZona ?? 0,
      ubicacionGeneral: solicitud.ubicacionGeneral,
      fechaPreferida: solicitud.fechaPreferida ?? '',
      descripcion: solicitud.descripcion,
    });

    this.modalFormAbierto.set(true);
  }

  protected cerrarModalForm(): void {
    if (this.guardandoForm()) {
      return;
    }

    this.modalFormAbierto.set(false);
  }

  protected alSeleccionarArchivo(event: Event): void {
    const input = event.target as HTMLInputElement;
    const archivo = input.files?.[0];

    input.value = '';

    if (!archivo) {
      return;
    }

    if (this.fotosAdjuntas().length >= 5) {
      this.errorForm.set(
        'Puedes adjuntar como máximo 5 fotografías por solicitud.',
      );
      return;
    }

    this.subiendoFoto.set(true);
    this.errorForm.set('');

    this.requestsService.subirFotografia(archivo).subscribe({
      next: (res) => {
        this.fotosAdjuntas.update((actuales) => [
          ...actuales,
          {
            rutaImagen: res.rutaImagen,
            descripcion: res.nombreOriginal,
          },
        ]);

        this.subiendoFoto.set(false);
      },
      error: (err: unknown) => {
        this.subiendoFoto.set(false);
        this.errorForm.set(
          mensajeDeError(err, 'No se pudo subir la fotografía.'),
        );
      },
    });
  }

  protected eliminarFoto(indice: number): void {
    this.fotosAdjuntas.update((actuales) =>
      actuales.filter((_, i) => i !== indice),
    );
  }

  protected actualizarDescripcionFoto(indice: number, valor: string): void {
    this.fotosAdjuntas.update((actuales) =>
      actuales.map((foto, i) =>
        i === indice ? { ...foto, descripcion: valor } : foto,
      ),
    );
  }

  protected guardarSolicitud(): void {
    if (this.formulario.invalid || this.guardandoForm()) {
      this.formulario.markAllAsTouched();
      return;
    }

    const raw = this.formulario.getRawValue();

    this.guardandoForm.set(true);
    this.errorForm.set('');
    this.mensajeExito.set('');

    const editId = this.editandoId();

    const fotos = this.fotosAdjuntas().map((f) => ({
      rutaImagen: f.rutaImagen,
      ...(f.descripcion?.trim()
        ? { descripcion: f.descripcion.trim() }
        : {}),
    }));

    if (!editId) {
      this.requestsService
        .crearSolicitud({
          idCategoria: Number(raw.idCategoria),
          idZona: Number(raw.idZona),
          ubicacionGeneral: raw.ubicacionGeneral.trim(),
          descripcion: raw.descripcion.trim(),
          ...(raw.fechaPreferida
            ? { fechaPreferida: raw.fechaPreferida }
            : {}),
          ...(fotos.length > 0 ? { fotografias: fotos } : {}),
        })
        .subscribe({
          next: (creada) => {
            this.guardandoForm.set(false);
            this.modalFormAbierto.set(false);

            this.mensajeExito.set(
              `Solicitud #${creada.referencia} publicada correctamente. Vigente por 30 días.`,
            );

            this.cargarSolicitudes();
            this.notificationsService.refrescarContador();
          },
          error: (err: unknown) => {
            this.guardandoForm.set(false);
            this.errorForm.set(
              mensajeDeError(err, 'No se pudo publicar la solicitud.'),
            );
          },
        });

      return;
    }

    this.requestsService
      .modificarSolicitud(editId, {
        idCategoria: Number(raw.idCategoria),
        idZona: Number(raw.idZona),
        ubicacionGeneral: raw.ubicacionGeneral.trim(),
        descripcion: raw.descripcion.trim(),
        fechaPreferida: raw.fechaPreferida
          ? raw.fechaPreferida
          : null,
        fotografias: fotos,
      })
      .subscribe({
        next: (actualizada) => {
          this.guardandoForm.set(false);
          this.modalFormAbierto.set(false);

          this.mensajeExito.set(
            `Solicitud #${actualizada.referencia} actualizada correctamente.`,
          );

          this.cargarSolicitudes();
          this.notificationsService.refrescarContador();
        },
        error: (err: unknown) => {
          this.guardandoForm.set(false);
          this.errorForm.set(
            mensajeDeError(err, 'No se pudo actualizar la solicitud.'),
          );
        },
      });
  }

  // Detalle de solicitud e historial
  protected abrirDetalle(solicitud: SolicitudServicioItem): void {
    this.cargandoDetalle.set(true);
    this.cotizaciones.set([]);
    this.errorCotizaciones.set('');
    this.incrementos.set([]);
    this.errorIncrementos.set('');
    this.visitas.set([]);
    this.errorVisitas.set('');
    this.historial.set({
      data: [],
      meta: {
        total: 0,
        page: 1,
        limit: 10,
        totalPages: 0,
        order: 'DESC',
        filtrosDisponibles: { tiposEvento: [], actores: [] },
      },
    });
    this.filtros.set({});
    this.visitaForm.reset({ idPerfil: '', fechaPropuesta: '', horaPropuesta: '', resultado: '' });

    this.requestsService.obtenerDetalle(solicitud.idSolicitud).subscribe({
      next: (detalle) => {
        this.detalleAbierto.set(detalle);
        this.cargandoDetalle.set(false);
        this.cargarCotizaciones(detalle.idSolicitud);
        this.cargarVisitas(detalle.idSolicitud);
        this.cargarHistorial(detalle.idSolicitud);
      },
      error: (err: unknown) => {
        this.cargandoDetalle.set(false);
        this.errorCarga.set(
          mensajeDeError(
            err,
            'No se pudo cargar el detalle de la solicitud.',
          ),
        );
      },
    });
  }

  protected cerrarDetalle(): void {
    this.detalleAbierto.set(null);
    this.cotizaciones.set([]);
    this.errorCotizaciones.set('');
    this.incrementos.set([]);
    this.errorIncrementos.set('');
    this.visitas.set([]);
    this.errorVisitas.set('');
    this.historial.set({
      data: [],
      meta: {
        total: 0,
        page: 1,
        limit: 10,
        totalPages: 0,
        order: 'DESC',
        filtrosDisponibles: { tiposEvento: [], actores: [] },
      },
    });
    this.filtros.set({});
  }

  // Consultar cotizaciones recibidas
  protected cargarCotizaciones(idSolicitud: string): void {
    this.cargandoCotizaciones.set(true);
    this.errorCotizaciones.set('');

    this.quotationsService.listarPorSolicitud(idSolicitud).subscribe({
      next: (lista) => {
        this.cotizaciones.set(lista);
        const trabajadores = this.trabajadoresCotizacion();
        const seleccionado = this.visitaForm.controls.idPerfil.value;
        const sigueDisponible = trabajadores.some((t) => t.idPerfil === seleccionado);
        if (!sigueDisponible) {
          this.visitaForm.controls.idPerfil.setValue(trabajadores[0]?.idPerfil ?? '');
        }
        this.cargandoCotizaciones.set(false);
        this.cargarIncrementos(idSolicitud);
      },
      error: (err: unknown) => {
        this.cargandoCotizaciones.set(false);
        this.errorCotizaciones.set(
          mensajeDeError(
            err,
            'No se pudieron cargar las cotizaciones.',
          ),
        );
      },
    });
  }

  // Incrementos de precio (CU-03)
  protected cargarIncrementos(idSolicitud: string): void {
    this.cargandoIncrementos.set(true);
    this.errorIncrementos.set('');

    this.quotationsService.listarIncrementos(idSolicitud).subscribe({
      next: (lista) => {
        this.incrementos.set(lista);
        this.cargandoIncrementos.set(false);
      },
      error: (err: unknown) => {
        this.cargandoIncrementos.set(false);
        this.errorIncrementos.set(
          mensajeDeError(err, 'No se pudieron cargar los incrementos de precio.'),
        );
      },
    });
  }

  protected incrementosDe(idCotizacion: string): IncrementoCotizacionItem[] {
    return this.incrementos().filter(
      (incremento) => incremento.idCotizacion === idCotizacion,
    );
  }

  protected responderIncremento(
    incremento: IncrementoCotizacionItem,
    decision: DecisionIncremento,
  ): void {
    if (this.incrementoRespondiendo()) {
      return;
    }

    this.incrementoRespondiendo.set(incremento.idIncremento);
    this.errorIncrementos.set('');

    this.quotationsService
      .responderIncremento(incremento.idIncremento, { decision })
      .subscribe({
        next: () => {
          this.incrementoRespondiendo.set(null);
          this.mensajeExito.set(
            decision === 'APROBADO'
              ? 'Incremento aprobado. El precio de la cotización y del servicio fue actualizado.'
              : 'Incremento rechazado. El precio no se modificó.',
          );
          const idSolicitud = this.detalleAbierto()?.idSolicitud;
          if (idSolicitud) {
            this.cargarCotizaciones(idSolicitud);
          }
          this.cargarSolicitudes();
          this.notificationsService.refrescarContador();
        },
        error: (err: unknown) => {
          this.incrementoRespondiendo.set(null);
          this.errorIncrementos.set(
            mensajeDeError(err, 'No se pudo responder el incremento de precio.'),
          );
        },
      });
  }

  // Aceptar o rechazar cotización
  protected cargarVisitas(idSolicitud: string): void {
    this.cargandoVisitas.set(true);
    this.errorVisitas.set('');
    this.visitsService.listarPorSolicitud(idSolicitud).subscribe({
      next: (lista) => { this.visitas.set(lista); this.cargandoVisitas.set(false); },
      error: (err: unknown) => { this.cargandoVisitas.set(false); this.errorVisitas.set(mensajeDeError(err, 'No se pudieron cargar las visitas previas.')); },
    });
  }

  protected solicitarVisita(): void {
    const detalle = this.detalleAbierto();
    if (!detalle || this.visitaForm.invalid || this.guardandoVisita()) { this.visitaForm.markAllAsTouched(); return; }
    const raw = this.visitaForm.getRawValue();
    const trabajadores = this.trabajadoresCotizacion();
    if (trabajadores.length > 0 && !raw.idPerfil) {
      this.errorVisitas.set('Selecciona un trabajador de las cotizaciones recibidas para solicitar la visita.');
      return;
    }
    this.guardandoVisita.set(true);
    this.errorVisitas.set('');
    this.visitsService.crear({ idSolicitud: detalle.idSolicitud, idPerfil: raw.idPerfil || undefined, fechaPropuesta: raw.fechaPropuesta, horaPropuesta: raw.horaPropuesta, resultado: raw.resultado.trim() || undefined }).subscribe({
      next: () => {
        this.guardandoVisita.set(false);
        this.visitaForm.reset({ idPerfil: trabajadores[0]?.idPerfil ?? '', fechaPropuesta: '', horaPropuesta: '', resultado: '' });
        this.mensajeExito.set('Visita previa solicitada correctamente.');
        this.cargarVisitas(detalle.idSolicitud);
        this.notificationsService.refrescarContador();
      },
      error: (err: unknown) => { this.guardandoVisita.set(false); this.errorVisitas.set(mensajeDeError(err, 'No se pudo registrar la visita previa.')); },
    });
  }

  protected responderVisita(visita: VisitaPreviaItem, estado: 'ACEPTADA' | 'RECHAZADA' | 'CANCELADA' | 'REALIZADA' | 'NO_REALIZADA'): void {
    if (this.guardandoVisita()) return;
    this.guardandoVisita.set(true);
    this.errorVisitas.set('');
    this.visitsService.responder(visita.idVisita, { estado }).subscribe({
      next: () => {
        this.guardandoVisita.set(false);
        const idSolicitud = this.detalleAbierto()?.idSolicitud;
        if (idSolicitud) this.cargarVisitas(idSolicitud);
        this.notificationsService.refrescarContador();
      },
      error: (err: unknown) => { this.guardandoVisita.set(false); this.errorVisitas.set(mensajeDeError(err, 'No se pudo actualizar la visita previa.')); },
    });
  }

  protected iniciarReprogramacion(visita: VisitaPreviaItem): void {
    if (this.guardandoReprogramacion()) return;
    this.errorVisitas.set('');
    this.reprogramandoVisitaId.set(visita.idVisita);
    const fecha = visita.fechaConfirmada ?? visita.fechaPropuesta;
    const inicio = (visita.horaConfirmada ?? visita.horaPropuesta).slice(0, 5);
    const fin = (visita.horaFinConfirmada ?? visita.horaFinPropuesta ?? '').slice(0, 5);
    this.reprogramForm.reset({ fechaPropuesta: fecha, horaInicioPropuesta: inicio, horaFinPropuesta: fin, motivo: '' });
  }

  protected cancelarReprogramacionForm(): void {
    if (this.guardandoReprogramacion()) return;
    this.reprogramandoVisitaId.set(null);
    this.reprogramForm.reset({ fechaPropuesta: '', horaInicioPropuesta: '', horaFinPropuesta: '', motivo: '' });
  }

  protected enviarReprogramacion(visita: VisitaPreviaItem): void {
    if (this.reprogramForm.invalid || this.guardandoReprogramacion()) { this.reprogramForm.markAllAsTouched(); return; }
    const raw = this.reprogramForm.getRawValue();
    this.guardandoReprogramacion.set(true);
    this.errorVisitas.set('');
    this.visitsService.solicitarReprogramacion(visita.idVisita, {
      fechaPropuesta: raw.fechaPropuesta,
      horaInicioPropuesta: raw.horaInicioPropuesta,
      horaFinPropuesta: raw.horaFinPropuesta,
      motivo: raw.motivo.trim(),
    }).subscribe({
      next: () => {
        this.guardandoReprogramacion.set(false);
        this.reprogramandoVisitaId.set(null);
        this.reprogramForm.reset({ fechaPropuesta: '', horaInicioPropuesta: '', horaFinPropuesta: '', motivo: '' });
        this.mensajeExito.set('Solicitud de reprogramación enviada. La contraparte debe aceptarla.');
        const idSolicitud = this.detalleAbierto()?.idSolicitud;
        if (idSolicitud) this.cargarVisitas(idSolicitud);
        this.notificationsService.refrescarContador();
      },
      error: (err: unknown) => { this.guardandoReprogramacion.set(false); this.errorVisitas.set(mensajeDeError(err, 'No se pudo solicitar la reprogramación.')); },
    });
  }

  protected responderReprogramacion(visita: VisitaPreviaItem, rep: ReprogramacionVisitaItem, decision: 'ACEPTADA' | 'RECHAZADA'): void {
    if (this.respuestaReprogramacionId()) return;
    this.respuestaReprogramacionId.set(rep.idReprogramacion);
    this.errorVisitas.set('');
    this.visitsService.responderReprogramacion(visita.idVisita, rep.idReprogramacion, { decision }).subscribe({
      next: (res) => {
        this.respuestaReprogramacionId.set(null);
        this.mensajeExito.set(res.estado === 'ACEPTADA' ? 'Reprogramación aceptada. La visita fue actualizada.' : 'La propuesta de reprogramación fue rechazada.');
        const idSolicitud = this.detalleAbierto()?.idSolicitud;
        if (idSolicitud) this.cargarVisitas(idSolicitud);
        this.notificationsService.refrescarContador();
      },
      error: (err: unknown) => { this.respuestaReprogramacionId.set(null); this.errorVisitas.set(mensajeDeError(err, 'No se pudo responder la reprogramación.')); },
    });
  }

  protected cancelarReprogramacion(visita: VisitaPreviaItem, rep: ReprogramacionVisitaItem): void {
    if (this.respuestaReprogramacionId()) return;
    this.respuestaReprogramacionId.set(rep.idReprogramacion);
    this.errorVisitas.set('');
    this.visitsService.cancelarReprogramacion(visita.idVisita, rep.idReprogramacion).subscribe({
      next: () => {
        this.respuestaReprogramacionId.set(null);
        this.mensajeExito.set('Propuesta de reprogramación cancelada.');
        const idSolicitud = this.detalleAbierto()?.idSolicitud;
        if (idSolicitud) this.cargarVisitas(idSolicitud);
        this.notificationsService.refrescarContador();
      },
      error: (err: unknown) => { this.respuestaReprogramacionId.set(null); this.errorVisitas.set(mensajeDeError(err, 'No se pudo cancelar la reprogramación.')); },
    });
  }

  protected reprogramacionPendiente(visita: VisitaPreviaItem): ReprogramacionVisitaItem | null {
    return (visita.reprogramaciones ?? []).find((r) => r.estado === 'PENDIENTE') ?? null;
  }

  protected esSolicitanteVisita(visita: VisitaPreviaItem): boolean {
    const usuarioId = this.usuarioId();
    return !!usuarioId && visita.solicitante?.idUsuario === usuarioId;
  }

  protected esSolicitanteReprogramacion(reprogramacion: ReprogramacionVisitaItem): boolean {
    const usuarioId = this.usuarioId();
    return !!usuarioId && reprogramacion.solicitante?.idUsuario === usuarioId;
  }

  protected responderCotizacion(
    cotizacion: CotizacionItem,
    decision: DecisionCotizacion,
  ): void {
    if (
      this.cotizacionRespondiendo() ||
      cotizacion.estado !== 'ENVIADA'
    ) {
      return;
    }

    this.cotizacionRespondiendo.set(cotizacion.idCotizacion);
    this.errorCotizaciones.set('');

    this.quotationsService
      .responderCotizacion(cotizacion.idCotizacion, { decision })
      .subscribe({
        next: () => {
          this.cotizacionRespondiendo.set(null);

          const idSolicitud = this.detalleAbierto()?.idSolicitud;

          if (idSolicitud) {
            this.cargarCotizaciones(idSolicitud);
          }

          this.mensajeExito.set(
            decision === 'ACEPTADA'
              ? 'Cotización aceptada correctamente.'
              : 'Cotización rechazada correctamente.',
          );

          this.cargarSolicitudes();
          this.notificationsService.refrescarContador();
        },
        error: (err: unknown) => {
          this.cotizacionRespondiendo.set(null);
          this.errorCotizaciones.set(
            mensajeDeError(
              err,
              'No se pudo registrar tu decisión.',
            ),
          );
        },
      });
  }

  // Cancelar solicitud
  protected abrirCancelar(solicitud: SolicitudServicioItem): void {
    this.solicitudACancelar.set(solicitud);
    this.errorCancelar.set('');
    this.formCancelar.reset({ motivo: '' });
  }

  protected cerrarCancelar(): void {
    if (this.cancelando()) {
      return;
    }

    this.solicitudACancelar.set(null);
  }

  // Historial avanzado
  protected cargarHistorial(idSolicitud: string): void {
    this.cargandoHistorial.set(true);
    const params = this.filtros();

    this.requestsService.obtenerHistorial(idSolicitud, params).subscribe({
      next: (res) => {
        this.historial.set(res);
        this.cargandoHistorial.set(false);
      },
      error: (err: unknown) => {
        this.cargandoHistorial.set(false);
        console.error('Error cargando historial:', err);
        this.historial.set({
          data: [],
          meta: {
            total: 0,
            page: params.page ?? 1,
            limit: params.limit ?? 10,
            totalPages: 0,
            order: (params.order ?? 'DESC') as 'ASC' | 'DESC',
            filtrosDisponibles: { tiposEvento: [], actores: [] },
          },
        });
      },
    });
  }

  protected onFilterChange(
    clave: keyof HistoryQueryParams,
    evento: Event | string,
  ): void {
    let valor: unknown;

    if (typeof evento === 'string') {
      valor = evento;
    } else {
      const target = evento.target as HTMLSelectElement | HTMLInputElement;
      valor = target.value;
    }

    this.filtros.update((actuales) => {
      const nuevas: HistoryQueryParams = { ...actuales };

      switch (clave) {
        case 'tipoEvento':
        case 'estado':
        case 'actor':
        case 'fechaDesde':
        case 'fechaHasta':
          if (valor === '') {
            delete nuevas[clave];
          } else {
            nuevas[clave] = valor as string;
          }
          break;
        case 'order':
          nuevas.order = (valor as 'ASC' | 'DESC') ?? 'DESC';
          break;
        case 'page':
        case 'limit':
          nuevas[clave] = valor ? Number(valor) : undefined;
          break;
      }

      return nuevas;
    });

    const detalle = this.detalleAbierto();
    if (detalle) {
      this.cargarHistorial(detalle.idSolicitud);
    }
  }

  protected limpiarFiltros(): void {
    this.filtros.set({});
    const detalle = this.detalleAbierto();
    if (detalle) {
      this.cargarHistorial(detalle.idSolicitud);
    }
  }

  protected esFiltrosPorDefecto(): boolean {
    const f = this.filtros();
    return (
      !f.tipoEvento &&
      !f.estado &&
      !f.actor &&
      !f.fechaDesde &&
      !f.fechaHasta &&
      f.order === 'DESC' &&
      (f.page ?? 1) === 1 &&
      (f.limit ?? 10) === 10
    );
  }

  protected cambiarPagina(nuevaPage: number): void {
    if (nuevaPage <= 0) return;
    this.filtros.update((actuales) => ({
      ...actuales,
      page: nuevaPage,
    }));
    const detalle = this.detalleAbierto();
    if (detalle) {
      this.cargarHistorial(detalle.idSolicitud);
    }
  }

  protected confirmarCancelacion(): void {
    const objetivo = this.solicitudACancelar();

    if (!objetivo || this.cancelando()) {
      return;
    }

    this.cancelando.set(true);
    this.errorCancelar.set('');

    const motivo = this.formCancelar.getRawValue().motivo.trim();

    this.requestsService
      .cancelarSolicitud(objetivo.idSolicitud, motivo || undefined)
      .subscribe({
        next: (res) => {
          this.cancelando.set(false);
          this.solicitudACancelar.set(null);

          this.mensajeExito.set(
            `${res.mensaje} (#${res.solicitud.referencia}). Se registró en el historial.`,
          );

          this.cargarSolicitudes();
          this.notificationsService.refrescarContador();
        },
        error: (err: unknown) => {
          this.cancelando.set(false);
          this.errorCancelar.set(
            mensajeDeError(err, 'No se pudo cancelar la solicitud.'),
          );
        },
      });
  }

  // WhatsApp
  protected abrirWhatsapp(solicitud: SolicitudServicioItem): void {
    this.cargandoWhatsapp.set(true);
    this.errorWhatsapp.set('');

    this.requestsService
      .generarEnlaceWhatsapp(
        solicitud.idSolicitud,
        solicitud.programacion?.idPerfilTrabajador,
      )
      .subscribe({
        next: (res) => {
          this.cargandoWhatsapp.set(false);
          this.whatsappModal.set(res);
        },
        error: (err: unknown) => {
          this.cargandoWhatsapp.set(false);
          this.errorCarga.set(
            mensajeDeError(
              err,
              'No se pudo generar el enlace de contacto por WhatsApp.',
            ),
          );
        },
      });
  }

  protected cerrarWhatsapp(): void {
    this.whatsappModal.set(null);
  }

  // Etiquetas y estados
  protected etiquetaEstado(estado: string): string {
    const mapa: Record<string, string> = {
      ACTIVA: 'Activa',
      PRIORIDAD_REDUCIDA: 'Prioridad reducida (3+ días)',
      EN_COTIZACION: 'En cotización',
      PROGRAMADA: 'Programada',
      CONTRATADA: 'Contratada',
      COMPLETADA: 'Completada',
      CANCELADA: 'Cancelada',
      VENCIDA: 'Vencida (30 días)',
    };

    return mapa[estado] ?? estado;
  }

  protected claseEstado(estado: string): string {
    switch (estado) {
      case 'ACTIVA':
      case 'EN_COTIZACION':
        return 'badge badge--activo';

      case 'PRIORIDAD_REDUCIDA':
        return 'badge badge--suspendido';

      case 'PROGRAMADA':
      case 'CONTRATADA':
      case 'COMPLETADA':
        return 'badge badge--cliente';

      case 'CANCELADA':
      case 'VENCIDA':
        return 'badge badge--inactivo';

      default:
        return 'badge badge--neutral';
    }
  }

  protected etiquetaEvento(tipo: string): string {
    const mapa: Record<string, string> = {
      SOLICITUD_PUBLICADA: 'Solicitud publicada',
      SOLICITUD_MODIFICADA: 'Solicitud modificada',
      SOLICITUD_CANCELADA: 'Solicitud cancelada',
      PRIORIDAD_REDUCIDA_3_DIAS:
        'Prioridad reducida (3 días sin respuesta)',
      SOLICITUD_VENCIDA: 'Solicitud vencida (30 días)',
      COTIZACION_ENVIADA: 'Cotización recibida',
      COTIZACION_ACEPTADA: 'Cotización aceptada',
      COTIZACION_RECHAZADA: 'Cotización rechazada',
      SOLICITUD_CONTRATADA: 'Solicitud contratada',
      SOLICITUD_PROGRAMADA: 'Servicio programado en agenda',
      VISITA_PREVIA_SOLICITADA: 'Visita previa solicitada',
      VISITA_PREVIA_ACEPTADA: 'Visita previa aceptada',
      VISITA_PREVIA_RECHAZADA: 'Visita previa rechazada',
      VISITA_PREVIA_CANCELADA: 'Visita previa cancelada',
      VISITA_PREVIA_REALIZADA: 'Visita previa realizada',
      VISITA_PREVIA_NO_REALIZADA: 'Visita previa no realizada',
      INCREMENTO_COTIZACION_SOLICITADO: 'Incremento de precio solicitado',
      INCREMENTO_COTIZACION_APROBADO: 'Incremento de precio aprobado',
      INCREMENTO_COTIZACION_RECHAZADO: 'Incremento de precio rechazado',
    };

    return mapa[tipo] ?? tipo;
  }
}
