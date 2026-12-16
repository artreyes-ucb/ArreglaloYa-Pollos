import { DatePipe, DecimalPipe } from '@angular/common';
import { Component, OnInit, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { finalize, forkJoin, timeout } from 'rxjs';

import {
  WorkersService,
  PerfilTrabajador,
  ServicioTrabajadorPayload,
  TiempoPromedioRespuesta,
} from '../../core/services/workers.service';

import { RequestsService } from '../../core/services/requests.service';

import {
  CategoriaServicioItem,
  ZonaItem,
} from '../../core/models/requests.models';

import { mensajeDeError } from '../../core/utils/http-error.util';

@Component({
  selector: 'app-worker-profile',
  standalone: true,
  imports: [ReactiveFormsModule, DatePipe, DecimalPipe],
  templateUrl: './worker-profile.component.html',
  styleUrl: './worker-profile.component.css',
})
export class WorkerProfileComponent implements OnInit {
  private readonly fb = inject(FormBuilder);
  private readonly workers = inject(WorkersService);
  private readonly requests = inject(RequestsService);

  protected readonly categorias = signal<CategoriaServicioItem[]>([]);
  protected readonly zonas = signal<ZonaItem[]>([]);
  protected readonly zonasSeleccionadas = signal<number[]>([]);

  protected readonly estadoValidacion = signal('');
  protected readonly cargando = signal(true);
  protected readonly guardando = signal(false);
  protected readonly datosCargados = signal(false);
  protected readonly error = signal('');
  protected readonly exito = signal('');

  protected readonly tiempoRespuesta = signal<TiempoPromedioRespuesta | null>(null);
  protected readonly cargandoTiempoRespuesta = signal(true);
  protected readonly errorTiempoRespuesta = signal('');

  private crearServicio(servicio?: ServicioTrabajadorPayload) {
    return this.fb.nonNullable.group({
      idCategoria: [
        servicio?.idCategoria ?? 0,
        [Validators.required, Validators.min(1)],
      ],
      nombreServicio: [
        servicio?.nombreServicio ?? '',
        [
          Validators.required,
          Validators.minLength(2),
          Validators.maxLength(100),
          Validators.pattern(/\S.*\S/),
        ],
      ],
      descripcion: [
        servicio?.descripcion ?? '',
        Validators.maxLength(2000),
      ],
      precioEstimado: [
        servicio?.precioEstimado ?? 0,
        [
          Validators.required,
          Validators.min(0),
          Validators.max(99999999.99),
          Validators.pattern(/^\d+(\.\d{1,2})?$/),
        ],
      ],
    });
  }

  protected readonly formulario = this.fb.nonNullable.group({
    descripcion: ['', Validators.maxLength(5000)],

    anosExperiencia: [
      0,
      [
        Validators.required,
        Validators.min(0),
        Validators.max(80),
        Validators.pattern(/^\d+$/),
      ],
    ],

    documentoIdentidad: ['', Validators.maxLength(100)],
    datosBancarios: ['', Validators.maxLength(200)],

    servicios: this.fb.array<
      ReturnType<WorkerProfileComponent['crearServicio']>
    >([]),
  });

  protected get servicios() {
    return this.formulario.controls.servicios;
  }

  ngOnInit(): void {
    this.cargarDatos();
    this.cargarTiempoRespuesta();
  }

  protected cargarTiempoRespuesta(): void {
    this.cargandoTiempoRespuesta.set(true);
    this.errorTiempoRespuesta.set('');

    this.workers
      .obtenerTiempoPromedioRespuesta()
      .pipe(
        timeout(15000),
        finalize(() => this.cargandoTiempoRespuesta.set(false)),
      )
      .subscribe({
        next: (metrica) => this.tiempoRespuesta.set(metrica),
        error: (error: unknown) => {
          this.tiempoRespuesta.set(null);
          this.errorTiempoRespuesta.set(
            mensajeDeError(
              error,
              'No se pudo calcular el tiempo promedio de respuesta.',
            ),
          );
        },
      });
  }

  protected formatearSegundos(segundos: number | null): string {
    if (segundos === null || !Number.isFinite(segundos) || segundos < 0) {
      return 'Sin información';
    }

    const totalSegundos = Math.round(segundos);
    if (totalSegundos < 60) {
      return `${totalSegundos} s`;
    }

    const totalMinutos = Math.floor(totalSegundos / 60);
    const segundosRestantes = totalSegundos % 60;

    if (totalMinutos < 60) {
      return segundosRestantes > 0
        ? `${totalMinutos} min ${segundosRestantes} s`
        : `${totalMinutos} min`;
    }

    const horas = Math.floor(totalMinutos / 60);
    const minutosRestantes = totalMinutos % 60;
    return minutosRestantes > 0
      ? `${horas} h ${minutosRestantes} min`
      : `${horas} h`;
  }

  protected formatearMinutos(minutos: number | null): string {
    if (minutos === null || !Number.isFinite(minutos) || minutos < 0) {
      return 'Sin información';
    }
    return this.formatearSegundos(minutos * 60);
  }

  protected cargarDatos(): void {
    this.cargando.set(true);
    this.datosCargados.set(false);
    this.error.set('');

    forkJoin({
      perfil: this.workers.obtenerMiPerfil(),
      catalogos: this.requests.obtenerCatalogos(),
    })
      .pipe(
        timeout(15000),
        finalize(() => this.cargando.set(false)),
      )
      .subscribe({
        next: ({ perfil, catalogos }) => {
          this.categorias.set(catalogos.categorias);
          this.zonas.set(catalogos.zonas);

          this.cargarPerfil(perfil);
          this.datosCargados.set(true);
        },
        error: (error: unknown) => {
          this.error.set(
            mensajeDeError(
              error,
              'No se pudo cargar el perfil profesional.',
            ),
          );
        },
      });
  }

  private cargarPerfil(perfil: PerfilTrabajador): void {
    this.estadoValidacion.set(perfil.estadoValidacion);

    this.formulario.patchValue({
      descripcion: perfil.descripcion ?? '',
      anosExperiencia: perfil.anosExperiencia ?? 0,
      documentoIdentidad: perfil.documentoIdentidad ?? '',
      datosBancarios: perfil.datosBancarios ?? '',
    });

    this.zonasSeleccionadas.set(
      perfil.zonas.map((zona) => zona.idZona),
    );

    this.servicios.clear();

    for (const servicio of perfil.servicios) {
      this.servicios.push(
        this.crearServicio({
          idCategoria: servicio.idCategoria,
          nombreServicio: servicio.nombreServicio,
          descripcion: servicio.descripcion ?? '',
          precioEstimado: servicio.precioEstimado,
        }),
      );
    }

    this.formulario.markAsPristine();
  }

  protected agregarServicio(): void {
    this.servicios.push(this.crearServicio());
  }

  protected eliminarServicio(indice: number): void {
    this.servicios.removeAt(indice);
  }

  protected alternarZona(idZona: number): void {
    this.zonasSeleccionadas.update((zonas) =>
      zonas.includes(idZona)
        ? zonas.filter((id) => id !== idZona)
        : [...zonas, idZona],
    );
  }

  protected guardarPerfil(): void {
    if (!this.datosCargados() || this.guardando()) {
      return;
    }

    this.error.set('');
    this.exito.set('');

    if (this.formulario.invalid) {
      this.formulario.markAllAsTouched();
      this.error.set('Revisa los campos del formulario.');
      return;
    }

    const valor = this.formulario.getRawValue();

    if (
      valor.servicios.some(
        (servicio) => servicio.nombreServicio.trim().length < 2,
      )
    ) {
      this.error.set(
        'El nombre de cada servicio debe tener al menos 2 caracteres.',
      );
      return;
    }

    const payload = {
      descripcion: valor.descripcion.trim(),
      anosExperiencia: Number(valor.anosExperiencia),
      documentoIdentidad: valor.documentoIdentidad.trim(),
      datosBancarios: valor.datosBancarios.trim(),

      servicios: valor.servicios.map((servicio) => ({
        idCategoria: Number(servicio.idCategoria),
        nombreServicio: servicio.nombreServicio.trim(),
        descripcion: servicio.descripcion.trim(),
        precioEstimado: Number(servicio.precioEstimado),
      })),

      zonasIds: this.zonasSeleccionadas(),
    };

    this.guardando.set(true);

    this.workers
      .actualizarMiPerfil(payload)
      .pipe(
        timeout(15000),
        finalize(() => this.guardando.set(false)),
      )
      .subscribe({
        next: (perfil) => {
          this.cargarPerfil(perfil);
          this.exito.set(
            'Tu perfil profesional se actualizó correctamente.',
          );
        },
        error: (error: unknown) => {
          this.error.set(
            mensajeDeError(
              error,
              'No se pudo actualizar el perfil profesional.',
            ),
          );
        },
      });
  }
}