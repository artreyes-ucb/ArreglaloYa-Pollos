import { Component, OnDestroy, OnInit, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { RolAlternable } from '../../core/models/auth.models';
import {
  FiltrosNotificacionesQuery,
  NotificacionItem,
  PreferenciasNotificacion,
} from '../../core/models/requests.models';
import { AuthService } from '../../core/services/auth.service';
import { NotificationsService } from '../../core/services/notifications.service';
import { mensajeDeError } from '../../core/utils/http-error.util';

interface DestinoNotificacion {
  ruta: string;
  rolRequerido: RolAlternable | null;
  etiquetaBoton: string;
}

@Component({
  selector: 'app-notifications',
  imports: [],
  templateUrl: './notifications.component.html',
  styleUrl: './notifications.component.css',
})
export class NotificationsComponent implements OnInit, OnDestroy {
  protected readonly notificationsService = inject(NotificationsService);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  // Lista y estado general
  protected readonly notificaciones = signal<NotificacionItem[]>([]);
  protected readonly totalGeneral = signal(0);
  protected readonly filtroLectura = signal<'todas' | 'no_leidas' | 'leidas'>('todas');
  protected readonly filtroCategoria = signal<string>('');
  protected readonly busquedaTexto = signal<string>('');
  protected readonly cargando = signal(false);
  protected readonly procesando = signal(false);
  protected readonly navegandoId = signal<string | null>(null);
  protected readonly error = signal('');
  protected readonly mensaje = signal('');
  private readonly formateadorFecha = new Intl.DateTimeFormat('es-BO', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'America/La_Paz',
  });

  private debounceTimer: ReturnType<typeof setTimeout> | null = null;

  // Preferencias de notificaciones
  protected readonly modalPreferenciasAbierto = signal(false);
  protected readonly cargandoPreferencias = signal(false);
  protected readonly guardandoPreferencias = signal(false);
  protected readonly errorPreferencias = signal('');
  protected readonly exitoPreferencias = signal('');

  protected readonly prefSolicitudes = signal(true);
  protected readonly prefCotizaciones = signal(true);
  protected readonly prefServicios = signal(true);
  protected readonly prefPagos = signal(true);
  protected readonly prefReclamos = signal(true);
  protected readonly prefSistema = signal(true);

  ngOnInit(): void {
    this.cargar();
  }

  ngOnDestroy(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
  }

  protected cargar(): void {
    this.cargando.set(true);
    this.error.set('');

    const filtros: FiltrosNotificacionesQuery = {};
    if (this.filtroLectura() === 'no_leidas') {
      filtros.leida = false;
    } else if (this.filtroLectura() === 'leidas') {
      filtros.leida = true;
    }

    if (this.filtroCategoria()) {
      filtros.tipo = this.filtroCategoria();
    }

    if (this.busquedaTexto().trim()) {
      filtros.q = this.busquedaTexto().trim();
    }

    this.notificationsService.listar(filtros).subscribe({
      next: (res) => {
        this.notificaciones.set(res.notificaciones);
        this.totalGeneral.set(res.total ?? res.notificaciones.length);
        this.cargando.set(false);
      },
      error: (err: unknown) => {
        this.cargando.set(false);
        this.error.set(
          mensajeDeError(err, 'No se pudieron cargar tus notificaciones.'),
        );
      },
    });
  }

  protected cambiarFiltroLectura(opcion: 'todas' | 'no_leidas' | 'leidas'): void {
    this.filtroLectura.set(opcion);
    this.cargar();
  }

  protected cambiarCategoria(event: Event): void {
    const valor = (event.target as HTMLSelectElement).value;
    this.filtroCategoria.set(valor);
    this.cargar();
  }

  protected alBuscarTexto(event: Event): void {
    const valor = (event.target as HTMLInputElement).value;
    this.busquedaTexto.set(valor);

    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
    }
    this.debounceTimer = setTimeout(() => {
      this.cargar();
    }, 260);
  }

  protected limpiarFiltros(): void {
    this.filtroLectura.set('todas');
    this.filtroCategoria.set('');
    this.busquedaTexto.set('');
    this.cargar();
  }

  protected hayFiltrosActivos(): boolean {
    return (
      this.filtroLectura() !== 'todas' ||
      this.filtroCategoria() !== '' ||
      this.busquedaTexto().trim() !== ''
    );
  }

  protected marcarLeida(item: NotificacionItem): void {
    if (item.leida) {
      return;
    }

    this.notificationsService.marcarComoLeida(item.idNotificacion).subscribe({
      next: (actualizada) => {
        this.notificaciones.update((lista) =>
          this.filtroLectura() === 'no_leidas'
            ? lista.filter((n) => n.idNotificacion !== item.idNotificacion)
            : lista.map((n) =>
                n.idNotificacion === item.idNotificacion ? actualizada : n,
              ),
        );
      },
      error: (err: unknown) => {
        this.error.set(
          mensajeDeError(err, 'No se pudo actualizar la notificación.'),
        );
      },
    });
  }

  protected marcarNoLeida(item: NotificacionItem): void {
    if (!item.leida) {
      return;
    }

    this.notificationsService.marcarComoNoLeida(item.idNotificacion).subscribe({
      next: (actualizada) => {
        this.notificaciones.update((lista) =>
          this.filtroLectura() === 'leidas'
            ? lista.filter((n) => n.idNotificacion !== item.idNotificacion)
            : lista.map((n) =>
                n.idNotificacion === item.idNotificacion ? actualizada : n,
              ),
        );
      },
      error: (err: unknown) => {
        this.error.set(
          mensajeDeError(err, 'No se pudo actualizar la notificación.'),
        );
      },
    });
  }

  protected marcarTodasLeidas(): void {
    if (this.procesando()) {
      return;
    }

    this.procesando.set(true);
    this.error.set('');
    this.mensaje.set('');

    this.notificationsService.marcarTodasComoLeidas().subscribe({
      next: (res) => {
        this.procesando.set(false);
        this.mensaje.set(res.mensaje);
        this.cargar();
      },
      error: (err: unknown) => {
        this.procesando.set(false);
        this.error.set(
          mensajeDeError(err, 'No se pudieron marcar las notificaciones.'),
        );
      },
    });
  }

  // Modal de preferencias
  protected abrirModalPreferencias(): void {
    this.modalPreferenciasAbierto.set(true);
    this.cargandoPreferencias.set(true);
    this.errorPreferencias.set('');
    this.exitoPreferencias.set('');

    this.notificationsService.obtenerPreferencias().subscribe({
      next: (pref: PreferenciasNotificacion) => {
        this.prefSolicitudes.set(pref.notifSolicitudes);
        this.prefCotizaciones.set(pref.notifCotizaciones);
        this.prefServicios.set(pref.notifServicios);
        this.prefPagos.set(pref.notifPagos);
        this.prefReclamos.set(pref.notifReclamos);
        this.prefSistema.set(pref.notifSistema);
        this.cargandoPreferencias.set(false);
      },
      error: (err: unknown) => {
        this.cargandoPreferencias.set(false);
        this.errorPreferencias.set(
          mensajeDeError(
            err,
            'No se pudieron cargar tus preferencias de notificación.',
          ),
        );
      },
    });
  }

  protected cerrarModalPreferencias(): void {
    this.modalPreferenciasAbierto.set(false);
    this.errorPreferencias.set('');
    this.exitoPreferencias.set('');
  }

  protected guardarPreferencias(): void {
    this.guardandoPreferencias.set(true);
    this.errorPreferencias.set('');
    this.exitoPreferencias.set('');

    this.notificationsService
      .actualizarPreferencias({
        notifSolicitudes: this.prefSolicitudes(),
        notifCotizaciones: this.prefCotizaciones(),
        notifServicios: this.prefServicios(),
        notifPagos: this.prefPagos(),
        notifReclamos: this.prefReclamos(),
        notifSistema: this.prefSistema(),
      })
      .subscribe({
        next: () => {
          this.guardandoPreferencias.set(false);
          this.exitoPreferencias.set('Preferencias guardadas exitosamente.');
          setTimeout(() => {
            if (this.modalPreferenciasAbierto()) {
              this.cerrarModalPreferencias();
            }
          }, 1200);
        },
        error: (err: unknown) => {
          this.guardandoPreferencias.set(false);
          this.errorPreferencias.set(
            mensajeDeError(err, 'No se pudieron guardar tus preferencias.'),
          );
        },
      });
  }

  protected togglePref(
    categoria:
      | 'solicitudes'
      | 'cotizaciones'
      | 'servicios'
      | 'pagos'
      | 'reclamos'
      | 'sistema',
  ): void {
    switch (categoria) {
      case 'solicitudes':
        this.prefSolicitudes.update((v) => !v);
        break;
      case 'cotizaciones':
        this.prefCotizaciones.update((v) => !v);
        break;
      case 'servicios':
        this.prefServicios.update((v) => !v);
        break;
      case 'pagos':
        this.prefPagos.update((v) => !v);
        break;
      case 'reclamos':
        this.prefReclamos.update((v) => !v);
        break;
      case 'sistema':
        this.prefSistema.update((v) => !v);
        break;
    }
  }

  protected puedeNavegar(item: NotificacionItem): boolean {
    return this.destinoParaNotificacion(item) !== null;
  }

  protected etiquetaDestino(item: NotificacionItem): string {
    return this.destinoParaNotificacion(item)?.etiquetaBoton ?? 'Ver detalle';
  }

  protected abrirReferencia(item: NotificacionItem): void {
    const destino = this.destinoParaNotificacion(item);
    if (!destino) {
      return;
    }

    if (!item.leida) {
      this.marcarLeida(item);
    }

    const rolActivo = this.auth.usuario()?.rolActivo;

    if (destino.rolRequerido && rolActivo !== destino.rolRequerido) {
      if (this.auth.puedeAlternarRol()) {
        this.navegandoId.set(item.idNotificacion);
        this.error.set('');
        this.auth.switchRole(destino.rolRequerido).subscribe({
          next: () => {
            this.navegandoId.set(null);
            this.notificationsService.refrescarContador();
            void this.router.navigate([destino.ruta]);
          },
          error: (err: unknown) => {
            this.navegandoId.set(null);
            this.error.set(
              mensajeDeError(
                err,
                `No se pudo cambiar al rol ${destino.rolRequerido} para abrir el módulo.`,
              ),
            );
          },
        });
        return;
      }

      if (rolActivo === 'ADMIN' || rolActivo === 'SUPERADMIN') {
        if (destino.ruta === '/payments') {
          void this.router.navigate(['/payments']);
          return;
        }
        void this.router.navigate(['/superadmin']);
        return;
      }

      this.error.set(
        `Esta notificación corresponde al rol ${destino.rolRequerido}.`,
      );
      return;
    }

    void this.router.navigate([destino.ruta]);
  }

  protected etiquetaTipo(tipo: string): string {
    const mapa: Record<string, string> = {
      SOLICITUD_PUBLICADA: 'Publicación',
      SOLICITUD_MODIFICADA: 'Actualización',
      SOLICITUD_CANCELADA: 'Cancelación',
      SOLICITUD_PRIORIDAD_REDUCIDA: 'Vigencia (3 días)',
      SOLICITUD_VENCIDA: 'Caducidad (30 días)',
      NUEVA_SOLICITUD_COMPATIBLE: 'Nueva oportunidad',
      COTIZACION: 'Cotización',
      INCREMENTO_COTIZACION: 'Incremento de precio',
      INCREMENTO_PRECIO: 'Incremento de precio',
      VISITA_PREVIA: 'Visita previa',
      REPROGRAMACION_VISITA: 'Reprogramación de visita',
      PROGRAMACION: 'Servicio programado',
      ANTICIPO_25: 'Anticipo (25%)',
      ANTICIPO_REGISTRADO: 'Anticipo (25%)',
      PAGO_FINAL: 'Pago final',
      PAGO_FINAL_REGISTRADO: 'Pago final',
      SERVICIO_TERMINADO_TRABAJADOR: 'Trabajo finalizado',
      SERVICIO_COMPLETADO: 'Servicio completado',
      SERVICIO_CANCELADO: 'Servicio cancelado',
      REEMBOLSO_RESUELTO: 'Reembolso',
      NUEVA_EVALUACION: 'Nueva calificación',
      RECLAMO_RECIBIDO: 'Reclamo recibido',
      RECLAMO_RESUELTO: 'Reclamo resuelto',
      VALIDACION_PERFIL: 'Validación de perfil',
      PERFIL_TRABAJADOR_APROBADO: 'Perfil aprobado',
      PERFIL_TRABAJADOR_RECHAZADO: 'Perfil rechazado',
      AMONESTACION: 'Amonestación',
    };
    return mapa[tipo] ?? tipo;
  }

  protected formatearFecha(fecha: string): string {
    const valor = new Date(fecha);
    return Number.isNaN(valor.getTime()) ? '—' : this.formateadorFecha.format(valor);
  }

  protected claseTipo(tipo: string): string {
    switch (tipo) {
      case 'SOLICITUD_PUBLICADA':
      case 'NUEVA_SOLICITUD_COMPATIBLE':
      case 'PROGRAMACION':
      case 'SERVICIO_COMPLETADO':
      case 'NUEVA_EVALUACION':
      case 'PERFIL_TRABAJADOR_APROBADO':
        return 'chip chip--trabajador';
      case 'ANTICIPO_25':
      case 'ANTICIPO_REGISTRADO':
      case 'PAGO_FINAL':
      case 'PAGO_FINAL_REGISTRADO':
      case 'REEMBOLSO_RESUELTO':
        return 'chip chip--pagos';
      case 'SOLICITUD_PRIORIDAD_REDUCIDA':
      case 'SERVICIO_TERMINADO_TRABAJADOR':
      case 'INCREMENTO_COTIZACION':
      case 'INCREMENTO_PRECIO':
      case 'AMONESTACION':
        return 'chip chip--superadmin';
      case 'VISITA_PREVIA':
      case 'REPROGRAMACION_VISITA':
      case 'RECLAMO_RESUELTO':
      case 'VALIDACION_PERFIL':
        return 'chip chip--admin';
      case 'SOLICITUD_CANCELADA':
      case 'SOLICITUD_VENCIDA':
      case 'SERVICIO_CANCELADO':
      case 'RECLAMO_RECIBIDO':
      case 'PERFIL_TRABAJADOR_RECHAZADO':
        return 'badge badge--inactivo';
      default:
        return 'chip chip--cliente';
    }
  }

  private destinoParaNotificacion(
    item: NotificacionItem,
  ): DestinoNotificacion | null {
    const entidad = (item.entidadRelacionada ?? '').trim().toLowerCase();
    const rolActivo = this.auth.usuario()?.rolActivo;
    const tituloLower = item.titulo.toLowerCase();
    const mensajeLower = item.mensaje.toLowerCase();

    if (
      entidad === 'solicitudes_servicio' ||
      item.tipo.startsWith('SOLICITUD_') ||
      item.tipo === 'NUEVA_SOLICITUD_COMPATIBLE'
    ) {
      if (item.tipo === 'NUEVA_SOLICITUD_COMPATIBLE') {
        return {
          ruta: '/worker-requests',
          rolRequerido: 'TRABAJADOR',
          etiquetaBoton: 'Ir al buscador',
        };
      }

      if (
        item.tipo === 'SOLICITUD_MODIFICADA' &&
        (tituloLower.includes('por el cliente') ||
          mensajeLower.includes('cotización'))
      ) {
        return {
          ruta: '/worker-requests',
          rolRequerido: 'TRABAJADOR',
          etiquetaBoton: 'Ir a solicitudes',
        };
      }

      if (
        item.tipo === 'SOLICITUD_CANCELADA' &&
        mensajeLower.includes('el cliente canceló')
      ) {
        return {
          ruta: '/worker-requests',
          rolRequerido: 'TRABAJADOR',
          etiquetaBoton: 'Ir al buscador',
        };
      }

      return rolActivo === 'TRABAJADOR'
        ? {
            ruta: '/worker-requests',
            rolRequerido: 'TRABAJADOR',
            etiquetaBoton: 'Ir al buscador',
          }
        : {
            ruta: '/requests',
            rolRequerido: 'CLIENTE',
            etiquetaBoton: 'Ir a mis solicitudes',
          };
    }

    if (
      entidad === 'cotizacion' ||
      entidad === 'cotizaciones' ||
      entidad === 'incrementos_cotizacion' ||
      item.tipo === 'COTIZACION' ||
      item.tipo.includes('INCREMENTO')
    ) {
      if (
        item.tipo.includes('INCREMENTO') ||
        entidad === 'incrementos_cotizacion'
      ) {
        return {
          ruta: '/payments',
          rolRequerido: null,
          etiquetaBoton: 'Ir a Servicios y Pagos',
        };
      }

      if (
        tituloLower.includes('aceptada') ||
        mensajeLower.includes('aceptada')
      ) {
        return {
          ruta: '/worker-agenda',
          rolRequerido: 'TRABAJADOR',
          etiquetaBoton: 'Ir a mi agenda',
        };
      }

      if (
        tituloLower.includes('rechazada') ||
        mensajeLower.includes('tu cotización')
      ) {
        return {
          ruta: '/worker-requests',
          rolRequerido: 'TRABAJADOR',
          etiquetaBoton: 'Ir al buscador',
        };
      }

      return {
        ruta: '/requests',
        rolRequerido: 'CLIENTE',
        etiquetaBoton: 'Ver cotizaciones',
      };
    }

    if (
      entidad === 'visita_previa' ||
      entidad === 'visitas_previas' ||
      entidad === 'reprogramacion_visita' ||
      item.tipo === 'VISITA_PREVIA' ||
      item.tipo === 'REPROGRAMACION_VISITA'
    ) {
      const esReprogramacion =
        entidad === 'reprogramacion_visita' ||
        item.tipo === 'REPROGRAMACION_VISITA';
      const etiquetaBoton = esReprogramacion
        ? 'Ir a reprogramaciones'
        : 'Ver visitas previas';

      return rolActivo === 'TRABAJADOR'
        ? {
            ruta: '/worker-requests',
            rolRequerido: 'TRABAJADOR',
            etiquetaBoton,
          }
        : {
            ruta: '/requests',
            rolRequerido: 'CLIENTE',
            etiquetaBoton,
          };
    }

    if (entidad === 'servicio_programado' || item.tipo === 'PROGRAMACION') {
      return rolActivo === 'TRABAJADOR'
        ? {
            ruta: '/worker-agenda',
            rolRequerido: 'TRABAJADOR',
            etiquetaBoton: 'Ir a mi agenda',
          }
        : {
            ruta: '/payments',
            rolRequerido: 'CLIENTE',
            etiquetaBoton: 'Ver servicio y pagos',
          };
    }

    if (
      entidad === 'servicios_programados' ||
      entidad === 'pagos' ||
      entidad === 'reembolsos' ||
      entidad === 'evaluaciones' ||
      entidad === 'reclamos' ||
      item.tipo === 'ANTICIPO_25' ||
      item.tipo === 'ANTICIPO_REGISTRADO' ||
      item.tipo === 'PAGO_FINAL' ||
      item.tipo === 'PAGO_FINAL_REGISTRADO' ||
      item.tipo === 'SERVICIO_TERMINADO_TRABAJADOR' ||
      item.tipo === 'SERVICIO_COMPLETADO' ||
      item.tipo === 'SERVICIO_CANCELADO' ||
      item.tipo === 'REEMBOLSO_RESUELTO' ||
      item.tipo === 'NUEVA_EVALUACION' ||
      item.tipo === 'RECLAMO_RECIBIDO' ||
      item.tipo === 'RECLAMO_RESUELTO'
    ) {
      let rolRequerido: RolAlternable | null = null;
      if (
        [
          'ANTICIPO_25',
          'ANTICIPO_REGISTRADO',
          'PAGO_FINAL',
          'PAGO_FINAL_REGISTRADO',
          'SERVICIO_COMPLETADO',
          'NUEVA_EVALUACION',
          'RECLAMO_RECIBIDO',
        ].includes(item.tipo)
      ) {
        rolRequerido = 'TRABAJADOR';
      } else if (
        ['SERVICIO_TERMINADO_TRABAJADOR', 'REEMBOLSO_RESUELTO'].includes(
          item.tipo,
        )
      ) {
        rolRequerido = 'CLIENTE';
      }

      const etiquetaPorTipo: Record<string, string> = {
        REEMBOLSO_RESUELTO: 'Ver reembolsos',
        NUEVA_EVALUACION: 'Ver calificación',
        RECLAMO_RECIBIDO: 'Ver reclamo',
        RECLAMO_RESUELTO: 'Ver reclamo',
      };

      return {
        ruta: '/payments',
        rolRequerido,
        etiquetaBoton:
          etiquetaPorTipo[item.tipo] ?? 'Ir a Servicios y Pagos',
      };
    }

    if (
      entidad === 'perfiles_trabajador' ||
      entidad === 'perfil_trabajador' ||
      item.tipo === 'VALIDACION_PERFIL' ||
      item.tipo.startsWith('PERFIL_TRABAJADOR_')
    ) {
      return {
        ruta: '/profile',
        rolRequerido: null,
        etiquetaBoton: 'Ir a mi perfil',
      };
    }

    return null;
  }
}