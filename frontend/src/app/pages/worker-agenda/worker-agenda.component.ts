import { Component, OnInit, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { finalize, forkJoin, timeout } from 'rxjs';
import { mensajeDeError } from '../../core/utils/http-error.util';
import {
  DisponibilidadTrabajador,
  ServicioProgramado,
  WorkersService,
} from '../../core/services/workers.service';

export interface CotizacionPendienteAgenda {
  idCotizacion: string;
  idSolicitud: string;
  referencia: string;
  descripcion: string;
  categoria: string;
  zona: string;
  fechaPreferida: string | null;
  precioTotal: number;
  clienteNombre: string;
}

interface DiaEditable extends DisponibilidadTrabajador {
  nombre: string;
}

@Component({
  selector: 'app-worker-agenda',
  imports: [ReactiveFormsModule, DatePipe],
  templateUrl: './worker-agenda.component.html',
  styleUrl: './worker-agenda.component.css',
})
export class WorkerAgendaComponent implements OnInit {
  private readonly fb = inject(FormBuilder);
  private readonly workers = inject(WorkersService);

  protected readonly dias = signal<DiaEditable[]>([
    { diaSemana: 1, nombre: 'Lunes', horaInicio: '09:00', horaFin: '17:00', disponible: false },
    { diaSemana: 2, nombre: 'Martes', horaInicio: '09:00', horaFin: '17:00', disponible: false },
    { diaSemana: 3, nombre: 'Miércoles', horaInicio: '09:00', horaFin: '17:00', disponible: false },
    { diaSemana: 4, nombre: 'Jueves', horaInicio: '09:00', horaFin: '17:00', disponible: false },
    { diaSemana: 5, nombre: 'Viernes', horaInicio: '09:00', horaFin: '17:00', disponible: false },
    { diaSemana: 6, nombre: 'Sábado', horaInicio: '09:00', horaFin: '17:00', disponible: false },
    { diaSemana: 7, nombre: 'Domingo', horaInicio: '09:00', horaFin: '17:00', disponible: false },
  ]);
  protected readonly agenda = signal<ServicioProgramado[]>([]);
  protected readonly pendientesProgramar = signal<CotizacionPendienteAgenda[]>([]);
  protected readonly cargando = signal(true);
  protected readonly guardando = signal(false);
  protected readonly programando = signal(false);

  protected readonly errorDisponibilidad = signal('');
  protected readonly exitoDisponibilidad = signal('');
  protected readonly errorProgramacion = signal('');
  protected readonly exitoProgramacion = signal('');

  protected readonly hoy = new Date().toLocaleDateString('en-CA');

  protected readonly formulario = this.fb.nonNullable.group({
    idSolicitud: ['', [Validators.required, Validators.pattern(/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i)]],
    fechaServicio: [this.hoy, Validators.required],
    horaInicio: ['09:00', Validators.required],
    horaFin: ['10:00', Validators.required],
  });

  ngOnInit(): void {
    this.cargarDatos();
  }

  protected actualizarDia(diaSemana: number, cambios: Partial<DiaEditable>): void {
    this.dias.update((dias) => dias.map((dia) => dia.diaSemana === diaSemana ? { ...dia, ...cambios } : dia));
  }

  protected guardarDisponibilidad(): void {
    const dias = this.dias();
    if (dias.some((dia) => dia.disponible && dia.horaInicio >= dia.horaFin)) {
      this.errorDisponibilidad.set('En cada día disponible, la hora de fin debe ser posterior a la hora de inicio.');
      this.exitoDisponibilidad.set('');
      return;
    }
    this.guardando.set(true);
    this.errorDisponibilidad.set('');
    this.exitoDisponibilidad.set('');
    forkJoin(dias.map(({ diaSemana, horaInicio, horaFin, disponible }) =>
      this.workers.guardarDisponibilidad({ diaSemana, horaInicio, horaFin, disponible }).pipe(timeout(15000)),
    ))
      .pipe(finalize(() => this.guardando.set(false)))
      .subscribe({
        next: () => {
          this.exitoDisponibilidad.set('Tu disponibilidad semanal se guardó correctamente.');
        },
        error: (error: unknown) => {
          this.errorDisponibilidad.set(mensajeDeError(error, 'No se pudo guardar toda la disponibilidad. Intenta nuevamente.'));
        },
      });
  }

  protected programar(): void {
    this.errorProgramacion.set('');
    this.exitoProgramacion.set('');

    if (this.formulario.invalid) {
      this.formulario.markAllAsTouched();
      this.errorProgramacion.set('Debes seleccionar una cotización aceptada, una fecha válida y un horario.');
      return;
    }

    const valor = this.formulario.getRawValue();
    if (valor.fechaServicio < this.hoy) {
      this.errorProgramacion.set('No se pueden programar servicios en fechas pasadas.');
      return;
    }
    if (valor.horaInicio >= valor.horaFin) {
      this.errorProgramacion.set('La hora de fin debe ser posterior a la hora de inicio.');
      return;
    }

    this.programando.set(true);
    this.workers.programarServicio(valor)
      .pipe(
        timeout(15000),
        finalize(() => this.programando.set(false)),
      )
      .subscribe({
        next: () => {
          this.exitoProgramacion.set('Servicio programado correctamente. Ya aparece en tu agenda y en Servicios y Pagos.');
          this.formulario.controls.idSolicitud.reset('');
          this.cargarDatos();
        },
        error: (err: unknown) => {
          const name = (err as { name?: string })?.name;
          if (name === 'TimeoutError') {
            this.errorProgramacion.set('El servidor no respondió a tiempo al programar. Verifica el backend e intenta de nuevo.');
            return;
          }
          this.errorProgramacion.set(mensajeDeError(err, 'No se pudo programar el servicio.'));
        },
      });
  }

  private cargarDatos(): void {
    this.cargando.set(true);
    this.errorDisponibilidad.set('');
    this.workers.obtenerDisponibilidad()
      .pipe(timeout(15000))
      .subscribe({
        next: (registros) => {
          this.dias.update((dias) => dias.map((dia) => {
            const guardado = registros.find((item) => item.diaSemana === dia.diaSemana);
            return guardado ? { ...dia, horaInicio: guardado.horaInicio.slice(0, 5), horaFin: guardado.horaFin.slice(0, 5), disponible: guardado.disponible } : dia;
          }));
          this.cargarAgenda();
        },
        error: (error: unknown) => {
          this.cargando.set(false);
          if ((error as { name?: string })?.name === 'TimeoutError') {
            this.errorDisponibilidad.set('El servidor no respondió a tiempo al cargar tu disponibilidad. Intenta nuevamente.');
            return;
          }
          this.errorDisponibilidad.set(mensajeDeError(error, 'No se pudo cargar tu disponibilidad.'));
        },
      });
  }

  private cargarAgenda(): void {
    forkJoin({
      agenda: this.workers.obtenerAgenda().pipe(timeout(15000)),
      pendientes: this.workers.listarCotizacionesAceptadasPendientes().pipe(timeout(15000)),
    }).subscribe({
      next: ({ agenda, pendientes }) => {
        this.agenda.set(agenda);
        this.pendientesProgramar.set(pendientes);
        if (pendientes.length > 0 && !this.formulario.controls.idSolicitud.value) {
          this.formulario.patchValue({ idSolicitud: pendientes[0].idSolicitud });
        }
        this.cargando.set(false);
      },
      error: (error: unknown) => {
        this.cargando.set(false);
        if ((error as { name?: string })?.name === 'TimeoutError') {
          this.errorProgramacion.set('El servidor no respondió a tiempo al cargar tu agenda. Intenta nuevamente.');
          return;
        }
        this.errorProgramacion.set(mensajeDeError(error, 'No se pudo cargar tu agenda.'));
      },
    });
  }
}