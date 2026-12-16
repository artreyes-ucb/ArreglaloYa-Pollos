import { DecimalPipe } from '@angular/common';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { forkJoin } from 'rxjs';
import {
  CategoriaComisionItem,
  PagoItem,
  ReclamoItem,
  ReembolsoItem,
  ReputacionTrabajador,
  ServicioEconomicoItem,
} from '../../core/models/payments.models';
import {
  DecisionIncremento,
  IncrementoCotizacionItem,
} from '../../core/models/quotations.models';
import { AuthService } from '../../core/services/auth.service';
import { NotificationsService } from '../../core/services/notifications.service';
import { PaymentsService } from '../../core/services/payments.service';
import { QuotationsService } from '../../core/services/quotations.service';
import { mensajeDeError } from '../../core/utils/http-error.util';

type FiltroServicio =
  | 'TODOS'
  | 'CON_RECLAMOS_ABIERTOS'
  | 'CON_REEMBOLSOS_PENDIENTES'
  | 'PAGOS_DISCREPANTES'
  | 'PENDIENTES_CIERRE';

type ModalTipo =
  | null
  | 'anticipo'
  | 'pagoFinal'
  | 'confirmarPago'
  | 'resolverDiscrepancia'
  | 'cancelar'
  | 'reembolso'
  | 'evaluar'
  | 'reclamo'
  | 'incremento'
  | 'resolverReclamo'
  | 'resolverReembolso'
  | 'reputacion';

@Component({
  selector: 'app-payments',
  imports: [ReactiveFormsModule, DecimalPipe],
  templateUrl: './payments.component.html',
  styleUrl: './payments.component.css',
})
export class PaymentsComponent implements OnInit {
  private readonly fb = inject(FormBuilder);
  protected readonly auth = inject(AuthService);
  private readonly paymentsService = inject(PaymentsService);
  private readonly quotationsService = inject(QuotationsService);
  private readonly notificationsService = inject(NotificationsService);

  protected readonly categoriasComision = signal<CategoriaComisionItem[]>([]);
  protected readonly borradoresComision = signal<Record<number, number>>({});
  protected readonly guardandoCategoriaId = signal<number | null>(null);

  protected readonly servicios = signal<ServicioEconomicoItem[]>([]);
  protected readonly cargando = signal(false);
  protected readonly procesando = signal(false);
  protected readonly error = signal('');
  protected readonly mensaje = signal('');

  // CU-03: incrementos de precio
  protected readonly incrementos = signal<IncrementoCotizacionItem[]>([]);
  protected readonly cargandoIncrementos = signal(false);
  protected readonly errorIncrementos = signal('');
  protected readonly incrementoRespondiendo = signal<string | null>(null);

  protected readonly modalActivo = signal<ModalTipo>(null);
  protected readonly servicioSeleccionado = signal<ServicioEconomicoItem | null>(null);
  protected readonly pagoSeleccionado = signal<PagoItem | null>(null);
  protected readonly reclamoSeleccionado = signal<ReclamoItem | null>(null);
  protected readonly reembolsoSeleccionado = signal<ReembolsoItem | null>(null);

  protected readonly reputacionSeleccionada = signal<ReputacionTrabajador | null>(null);
  protected readonly reputacionTrabajadorNombre = signal('');
  protected readonly filtroActivo = signal<FiltroServicio>('TODOS');
  protected readonly filtroEstadoReclamoAdmin = signal<string>('TODOS');
  protected readonly filtroEstadoReembolsoAdmin = signal<string>('TODOS');
  protected readonly reclamosAdmin = signal<ReclamoItem[]>([]);
  protected readonly reembolsosAdmin = signal<ReembolsoItem[]>([]);

  protected readonly contadores = computed(() => {
    const lista = this.servicios();
    return {
      total: lista.length,
      reclamosAbiertos: lista.filter((s) =>
        s.reclamos.some((r) => r.estado === 'ABIERTO' || r.estado === 'EN_REVISION'),
      ).length,
      reembolsosPendientes: lista.filter((s) => s.reembolso?.estado === 'PENDIENTE').length,
      discrepantes: lista.filter((s) => s.pagos.some((p) => p.estado === 'DISCREPANTE')).length,
      pendientesCierre: lista.filter(
        (s) => s.estado === 'PROGRAMADO' || s.estado === 'EN_PROCESO',
      ).length,
    };
  });

  protected readonly serviciosFiltrados = computed(() => {
    const filtro = this.filtroActivo();
    const lista = this.servicios();
    switch (filtro) {
      case 'CON_RECLAMOS_ABIERTOS':
        return lista.filter((s) =>
          s.reclamos.some((r) => r.estado === 'ABIERTO' || r.estado === 'EN_REVISION'),
        );
      case 'CON_REEMBOLSOS_PENDIENTES':
        return lista.filter((s) => s.reembolso?.estado === 'PENDIENTE');
      case 'PAGOS_DISCREPANTES':
        return lista.filter((s) => s.pagos.some((p) => p.estado === 'DISCREPANTE'));
      case 'PENDIENTES_CIERRE':
        return lista.filter((s) => s.estado === 'PROGRAMADO' || s.estado === 'EN_PROCESO');
      default:
        return lista;
    }
  });

  protected readonly reclamosAdminFiltrados = computed(() => {
    const estado = this.filtroEstadoReclamoAdmin();
    const lista = this.reclamosAdmin();
    return estado === 'TODOS' ? lista : lista.filter((r) => r.estado === estado);
  });
  protected readonly miReputacion = signal<ReputacionTrabajador | null>(null);
  protected readonly rolActivo = computed(() => this.auth.usuario()?.rolActivo ?? 'CLIENTE');
  protected readonly esAdmin = computed(
    () => this.rolActivo() === 'ADMIN' || this.rolActivo() === 'SUPERADMIN',
  );

  protected readonly reembolsosAdminFiltrados = computed(() => {
    const estado = this.filtroEstadoReembolsoAdmin();
    const lista = this.reembolsosAdmin();
    return estado === 'TODOS' ? lista : lista.filter((r) => r.estado === estado);
  });

  // Formularios
  protected readonly formAnticipo = this.fb.nonNullable.group({
    precioAcordado: [0, [Validators.required, Validators.min(1)]],
    referencia: [''],
  });

  protected readonly formPagoFinal = this.fb.nonNullable.group({
    monto: [0, [Validators.required, Validators.min(0.01)]],
    referencia: [''],
  });

  protected readonly formConfirmarPago = this.fb.nonNullable.group({
    montoReportado: [0, [Validators.required, Validators.min(0.01)]],
    referencia: [''],
  });

  protected readonly formMotivo = this.fb.nonNullable.group({
    motivo: ['', [Validators.required, Validators.minLength(5), Validators.maxLength(500)]],
  });

  protected readonly formEvaluar = this.fb.nonNullable.group({
    puntuacion: [5, [Validators.required, Validators.min(1), Validators.max(5)]],
    comentario: ['', [Validators.maxLength(1000)]],
  });

  protected readonly formReclamo = this.fb.nonNullable.group({
    descripcion: ['', [Validators.required, Validators.minLength(10), Validators.maxLength(2000)]],
    evidenciaUrl: ['', [Validators.maxLength(500)]],
  });

  protected readonly formResolverReclamo = this.fb.nonNullable.group({
    estado: ['RESUELTO' as 'EN_REVISION' | 'RESUELTO' | 'RECHAZADO' | 'CERRADO', Validators.required],
    resolucion: ['', [Validators.required, Validators.minLength(5)]],
  });

  protected readonly formResolverReembolso = this.fb.nonNullable.group({
    estado: ['APROBADO' as 'APROBADO' | 'RECHAZADO' | 'COMPLETADO', Validators.required],
    observacionAdmin: [''],
  });

  protected readonly formIncremento = this.fb.nonNullable.group({
    montoIncremento: [0, [Validators.required, Validators.min(0.01)]],
    motivo: [
      '',
      [Validators.required, Validators.minLength(5), Validators.maxLength(1000)],
    ],
    detalle: ['', [Validators.maxLength(1000)]],
  });

  ngOnInit(): void {
    this.cargarTodo();
  }

  protected cargarTodo(): void {
    this.cargarServicios();
    this.cargarCategoriasComision();
  }

  protected cargarCategoriasComision(): void {
    this.paymentsService.listarCategoriasComision().subscribe({
      next: (lista) => {
        this.categoriasComision.set(lista);
        const mapa: Record<number, number> = {};
        for (const cat of lista) {
          mapa[cat.idCategoria] = cat.porcentajeComision;
        }
        this.borradoresComision.set(mapa);
      },
      error: () => {
        // Si falla la carga secundaria no bloquea la vista principal
      },
    });
  }

  protected actualizarBorradorComision(idCategoria: number, valorRaw: string): void {
    const numero = Number(valorRaw);
    this.borradoresComision.update((actual) => ({
      ...actual,
      [idCategoria]: Number.isFinite(numero) ? numero : 0,
    }));
  }

  protected guardarComisionCategoria(cat: CategoriaComisionItem): void {
    const nuevoPorcentaje = this.borradoresComision()[cat.idCategoria];
    if (
      nuevoPorcentaje === undefined ||
      !Number.isFinite(nuevoPorcentaje) ||
      nuevoPorcentaje < 0 ||
      nuevoPorcentaje > 100
    ) {
      this.error.set('El porcentaje de comisión debe estar entre 0% y 100%.');
      return;
    }

    this.guardandoCategoriaId.set(cat.idCategoria);
    this.error.set('');
    this.mensaje.set('');

    this.paymentsService.actualizarComisionCategoria(cat.idCategoria, nuevoPorcentaje).subscribe({
      next: (actualizada) => {
        this.guardandoCategoriaId.set(null);
        this.mensaje.set(
          `Comisión de "${actualizada.nombre}" actualizada a ${actualizada.porcentajeComision.toFixed(2)}%. Las transacciones anteriores conservan su porcentaje histórico.`,
        );
        this.cargarCategoriasComision();
        this.cargarServicios();
      },
      error: (err: unknown) => {
        this.guardandoCategoriaId.set(null);
        this.error.set(
          mensajeDeError(err, 'No se pudo actualizar el porcentaje de comisión de la categoría.'),
        );
      },
    });
  }

  protected cargarServicios(): void {
    this.cargando.set(true);
    this.error.set('');
    this.paymentsService.listarMisServicios().subscribe({
      next: (lista) => {
        this.servicios.set(lista);
        this.cargando.set(false);
        this.cargarIncrementos(lista);

        const user = this.auth.usuario();
        if (this.esAdmin()) {
          this.paymentsService.listarReclamos().subscribe({
            next: (recs) => this.reclamosAdmin.set(recs),
            error: () => this.reclamosAdmin.set([]),
          });
          this.paymentsService.listarReembolsosAdmin().subscribe({
            next: (reembs) => this.reembolsosAdmin.set(reembs),
            error: () => this.reembolsosAdmin.set([]),
          });
        } else {
          this.reclamosAdmin.set([]);
          this.reembolsosAdmin.set([]);
        }
        if (user && this.rolActivo() === 'TRABAJADOR') {
          this.paymentsService.obtenerReputacionTrabajador(user.id).subscribe({
            next: (rep) => this.miReputacion.set(rep),
            error: () => this.miReputacion.set(null),
          });
        } else {
          this.miReputacion.set(null);
        }
      },
      error: (err: unknown) => {
        this.cargando.set(false);
        this.error.set(mensajeDeError(err, 'No se pudieron cargar los servicios contratados.'));
      },
    });
  }

  protected abrirModal(tipo: ModalTipo, sp: ServicioEconomicoItem, pago?: PagoItem): void {
    this.error.set('');
    this.mensaje.set('');
    this.servicioSeleccionado.set(sp);
    this.pagoSeleccionado.set(pago ?? null);
    this.modalActivo.set(tipo);

    if (tipo === 'anticipo') {
      this.formAnticipo.reset({ precioAcordado: sp.precioAcordado || 100, referencia: '' });
      if (sp.precioBloqueadoPorCotizacion) {
        this.formAnticipo.controls.precioAcordado.disable();
      } else {
        this.formAnticipo.controls.precioAcordado.enable();
      }
    } else if (tipo === 'pagoFinal') {
      const saldo = Number((sp.precioAcordado * 0.75).toFixed(2));
      this.formPagoFinal.reset({ monto: saldo > 0 ? saldo : sp.precioAcordado, referencia: '' });
    } else if ((tipo === 'confirmarPago' || tipo === 'resolverDiscrepancia') && pago) {
      this.formConfirmarPago.reset({ montoReportado: Number(pago.monto), referencia: pago.referencia ?? '' });
    } else if (tipo === 'cancelar' || tipo === 'reembolso') {
      this.formMotivo.reset({ motivo: '' });
    } else if (tipo === 'evaluar') {
      this.formEvaluar.reset({ puntuacion: 5, comentario: '' });
    } else if (tipo === 'reclamo') {
      this.formReclamo.reset({ descripcion: '', evidenciaUrl: '' });
    } else if (tipo === 'incremento') {
      this.formIncremento.reset({ montoIncremento: 0, motivo: '', detalle: '' });
    }
  }

  protected cargarIncrementos(lista: ServicioEconomicoItem[] = this.servicios()): void {
    const rol = this.rolActivo();
    if (rol !== 'CLIENTE' && rol !== 'TRABAJADOR') {
      this.incrementos.set([]);
      this.errorIncrementos.set('');
      return;
    }

    const idsSolicitud = [
      ...new Set(lista.map((sp) => sp.solicitud.idSolicitud)),
    ];

    if (idsSolicitud.length === 0) {
      this.incrementos.set([]);
      return;
    }

    this.cargandoIncrementos.set(true);
    this.errorIncrementos.set('');

    forkJoin(
      idsSolicitud.map((idSolicitud) =>
        this.quotationsService.listarIncrementos(idSolicitud),
      ),
    ).subscribe({
      next: (resultados) => {
        this.incrementos.set(resultados.flat());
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

  protected precioActualServicio(sp: ServicioEconomicoItem | null): number {
    if (!sp) {
      return 0;
    }
    return sp.precioCotizacion ?? sp.precioAcordado ?? 0;
  }

  protected incrementosDe(sp: ServicioEconomicoItem): IncrementoCotizacionItem[] {
    if (!sp.idCotizacion) {
      return [];
    }
    return this.incrementos().filter(
      (incremento) => incremento.idCotizacion === sp.idCotizacion,
    );
  }

  protected incrementoPendiente(
    sp: ServicioEconomicoItem,
  ): IncrementoCotizacionItem | null {
    return (
      this.incrementosDe(sp).find(
        (incremento) => incremento.estado === 'PENDIENTE',
      ) ?? null
    );
  }

  protected enviarIncremento(): void {
    const sp = this.servicioSeleccionado();
    if (!sp || !sp.idCotizacion || this.formIncremento.invalid) {
      this.formIncremento.markAllAsTouched();
      return;
    }

    const raw = this.formIncremento.getRawValue();

    this.procesando.set(true);
    this.error.set('');
    this.quotationsService
      .crearIncremento(sp.idCotizacion, {
        montoIncremento: Number(raw.montoIncremento),
        motivo: raw.motivo.trim(),
        detalle: raw.detalle.trim() || undefined,
      })
      .subscribe({
        next: () => {
          this.procesando.set(false);
          this.modalActivo.set(null);
          this.mensaje.set(
            'Incremento de precio solicitado. El cliente debe aprobarlo o rechazarlo.',
          );
          this.cargarIncrementos();
          this.notificationsService.refrescarContador();
        },
        error: (err: unknown) => {
          this.procesando.set(false);
          this.error.set(
            mensajeDeError(err, 'No se pudo solicitar el incremento de precio.'),
          );
        },
      });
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
          this.mensaje.set(
            decision === 'APROBADO'
              ? 'Incremento aprobado. El precio de la cotización y del servicio fue actualizado.'
              : 'Incremento rechazado. El precio no se modificó.',
          );
          this.cargarServicios();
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

  protected abrirResolverReclamo(reclamo: ReclamoItem): void {
    this.reclamoSeleccionado.set(reclamo);
    this.formResolverReclamo.reset({ estado: 'RESUELTO', resolucion: reclamo.resolucion ?? '' });
    this.modalActivo.set('resolverReclamo');
  }

  protected abrirResolverReembolso(reembolso: ReembolsoItem): void {
    this.reembolsoSeleccionado.set(reembolso);
    this.formResolverReembolso.reset({ estado: 'APROBADO', observacionAdmin: '' });
    this.modalActivo.set('resolverReembolso');
  }

  protected verReputacionTrabajador(idTrabajador: string, nombreTrabajador: string): void {
    this.error.set('');
    this.reputacionTrabajadorNombre.set(nombreTrabajador);
    this.reputacionSeleccionada.set(null);
    this.modalActivo.set('reputacion');
    this.paymentsService.obtenerReputacionTrabajador(idTrabajador).subscribe({
      next: (rep) => this.reputacionSeleccionada.set(rep),
      error: (err: unknown) => {
        this.modalActivo.set(null);
        this.error.set(mensajeDeError(err, 'No se pudo cargar la reputación del trabajador.'));
      },
    });
  }

  protected cerrarModal(): void {
    if (this.procesando()) return;
    this.formAnticipo.controls.precioAcordado.enable();
    this.modalActivo.set(null);
  }

  protected enviarAnticipo(): void {
    const sp = this.servicioSeleccionado();
    if (!sp || this.formAnticipo.invalid) return;
    this.ejecutarAccion(
      this.paymentsService.registrarAnticipo(sp.idProgramacion, this.formAnticipo.getRawValue()),
      'Anticipo del 25% registrado. Queda pendiente la confirmación del trabajador.',
    );
  }

  protected enviarPagoFinal(): void {
    const sp = this.servicioSeleccionado();
    if (!sp || this.formPagoFinal.invalid) return;
    this.ejecutarAccion(
      this.paymentsService.registrarPagoFinal(sp.idProgramacion, this.formPagoFinal.getRawValue()),
      'Pago final registrado. Queda pendiente la confirmación bilateral.',
    );
  }

  protected enviarConfirmacionPago(): void {
    const pago = this.pagoSeleccionado();
    if (!pago) return;
    if (this.formConfirmarPago.invalid) {
      this.formConfirmarPago.markAllAsTouched();
      this.error.set('Ingresa un monto válido mayor a 0.');
      return;
    }
    const esAdminResolving = this.modalActivo() === 'resolverDiscrepancia';
    const obs$ = esAdminResolving
      ? this.paymentsService.resolverDiscrepanciaPago(pago.idPago, this.formConfirmarPago.getRawValue())
      : this.paymentsService.confirmarPagoBilateral(pago.idPago, this.formConfirmarPago.getRawValue());

    this.ejecutarAccion(
      obs$,
      esAdminResolving
        ? 'Discrepancia conciliada administrativamente.'
        : 'Confirmación de pago registrada correctamente.',
    );
  }

  protected marcarTerminado(sp: ServicioEconomicoItem): void {
    this.ejecutarAccion(
      this.paymentsService.marcarTerminadoTrabajador(sp.idProgramacion),
      'Servicio marcado como terminado. Se notificó al cliente para su confirmación.',
    );
  }

  protected confirmarConclusion(sp: ServicioEconomicoItem): void {
    this.ejecutarAccion(
      this.paymentsService.confirmarConclusionCliente(sp.idProgramacion),
      `Conclusión confirmada. El servicio pasó a COMPLETADO y se aplicó la comisión dinámica de ${sp.porcentajeComisionVigente.toFixed(2)}% para ${sp.solicitud.categoria}.`,
    );
  }

  protected enviarCancelacion(): void {
    const sp = this.servicioSeleccionado();
    if (!sp) return;
    if (this.formMotivo.invalid) {
      this.formMotivo.markAllAsTouched();
      this.error.set('El motivo de cancelación es obligatorio y debe tener al menos 5 caracteres.');
      return;
    }
    this.ejecutarAccion(
      this.paymentsService.cancelarServicio(sp.idProgramacion, this.formMotivo.getRawValue().motivo),
      'Servicio contratado cancelado correctamente.',
    );
  }

  protected enviarReembolso(): void {
    const sp = this.servicioSeleccionado();
    if (!sp) return;
    if (this.formMotivo.invalid) {
      this.formMotivo.markAllAsTouched();
      this.error.set('El motivo de reembolso es obligatorio y debe tener al menos 5 caracteres.');
      return;
    }
    this.ejecutarAccion(
      this.paymentsService.solicitarReembolso(sp.idProgramacion, this.formMotivo.getRawValue().motivo),
      'Solicitud de reembolso enviada para revisión administrativa.',
    );
  }

  protected enviarEvaluacion(): void {
    const sp = this.servicioSeleccionado();
    if (!sp || this.formEvaluar.invalid) return;
    this.ejecutarAccion(
      this.paymentsService.crearEvaluacion(sp.idProgramacion, this.formEvaluar.getRawValue()),
      '¡Gracias! Tu calificación fue registrada.',
    );
  }

  protected enviarReclamo(): void {
    const sp = this.servicioSeleccionado();
    if (!sp) return;
    if (this.formReclamo.invalid) {
      this.formReclamo.markAllAsTouched();
      this.error.set('La descripción del reclamo es obligatoria y debe tener al menos 10 caracteres.');
      return;
    }
    this.ejecutarAccion(
      this.paymentsService.crearReclamo(sp.idProgramacion, this.formReclamo.getRawValue()),
      'Reclamo registrado dentro del plazo de 7 días para revisión administrativa.',
    );
  }

  protected enviarResolucionReclamo(): void {
    const rec = this.reclamoSeleccionado();
    if (!rec) return;
    if (this.formResolverReclamo.invalid) {
      this.formResolverReclamo.markAllAsTouched();
      this.error.set('La resolución administrativa es obligatoria y debe tener al menos 5 caracteres.');
      return;
    }
    this.ejecutarAccion(
      this.paymentsService.resolverReclamo(rec.idReclamo, this.formResolverReclamo.getRawValue()),
      'Resolución del reclamo guardada en auditoría.',
    );
  }

  protected enviarResolucionReembolso(): void {
    const reemb = this.reembolsoSeleccionado();
    if (!reemb || this.formResolverReembolso.invalid) return;
    this.ejecutarAccion(
      this.paymentsService.resolverReembolso(
        reemb.idReembolso,
        this.formResolverReembolso.getRawValue(),
      ),
      'Resolución del reembolso registrada correctamente.',
    );
  }

  protected tieneTipoPago(sp: ServicioEconomicoItem, tipo: string): boolean {
    return sp.pagos.some((p) => p.tipo === tipo);
  }

  protected porcentajeNetoTrabajador(porcentajeComision: string | number): number {
    return Number((100 - Number(porcentajeComision)).toFixed(2));
  }

  private ejecutarAccion(obs$: { subscribe: Function }, exitoMsg: string): void {
    this.procesando.set(true);
    this.error.set('');
    obs$.subscribe({
      next: () => {
        this.procesando.set(false);
        this.formAnticipo.controls.precioAcordado.enable();
        this.modalActivo.set(null);
        this.mensaje.set(exitoMsg);
        this.cargarServicios();
        this.notificationsService.refrescarContador();
      },
      error: (err: unknown) => {
        this.procesando.set(false);
        this.error.set(mensajeDeError(err, 'No se pudo completar la operación.'));
      },
    });
  }
}