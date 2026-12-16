/// <reference types="jest" />
jest.mock('@nestjs/typeorm', () => ({
  InjectRepository: () => () => undefined,
}));

import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import { EstadoUsuario } from '../common/enums/estado-usuario.enum';
import { Rol } from '../common/enums/rol.enum';
import { HistorialSolicitud } from '../entities/historial-solicitud.entity';
import { ServicioProgramado } from '../entities/servicio-programado.entity';
import { SolicitudServicio } from '../entities/solicitud-servicio.entity';
import { Usuario } from '../entities/usuario.entity';
import { NotificationsService } from '../notifications/notifications.service';
import { PaymentsService } from './payments.service';

function crearUsuario(parcial: Partial<Usuario>): Usuario {
  return {
    idUsuario: 'user-default',
    nombres: 'Laura',
    apellidos: 'Suárez',
    correo: 'laura@ejemplo.com',
    telefono: '71234567',
    contrasenaHash: 'hash',
    roles: [Rol.CLIENTE],
    rolActivo: Rol.CLIENTE,
    estado: EstadoUsuario.ACTIVO,
    resetToken: null,
    resetTokenExpira: null,
    fechaRegistro: new Date(),
    ...parcial,
  };
}

function formatearFechaLocalOffset(horasOffset: number): {
  fecha: string;
  hora: string;
} {
  const d = new Date(Date.now() + horasOffset * 60 * 60 * 1000);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return { fecha: `${yyyy}-${mm}-${dd}`, hora: `${hh}:${mi}:00` };
}

describe('PaymentsService (Bloque 5 - Pruebas Unitarias)', () => {
  let service: PaymentsService;
  let servicioRepo: Record<string, jest.Mock>;
  let solicitudRepo: Record<string, jest.Mock>;
  let categoriaRepo: Record<string, jest.Mock>;
  let pagoRepo: Record<string, jest.Mock>;
  let comisionRepo: Record<string, jest.Mock>;
  let reembolsoRepo: Record<string, jest.Mock>;
  let evaluacionRepo: Record<string, jest.Mock>;
  let reclamoRepo: Record<string, jest.Mock>;
  let auditService: { registrarEvento: jest.Mock };
  let dataSource: { transaction: jest.Mock };
  let notificationsService: {
    crearNotificacion: jest.Mock;
    crearNotificacionesMasivas: jest.Mock;
  };

  beforeEach(() => {
    servicioRepo = {
      findOne: jest.fn(),
      save: jest.fn((s: unknown) => Promise.resolve(s)),
      createQueryBuilder: jest.fn(),
    };
    solicitudRepo = {
      save: jest.fn((s: unknown) => Promise.resolve(s)),
    };
    categoriaRepo = {
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn().mockResolvedValue({
        idCategoria: 1,
        nombre: 'Electricidad',
        porcentajeComision: '5.00',
      }),
      save: jest.fn((c: unknown) => Promise.resolve(c)),
    };
    pagoRepo = {
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((p: Record<string, unknown>) => ({ idPago: 'pago-1', ...p })),
      save: jest.fn((p: unknown) => Promise.resolve(p)),
    };
    comisionRepo = {
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((c: Record<string, unknown>) => ({
        idComision: 'com-1',
        ...c,
      })),
      save: jest.fn((c: unknown) => Promise.resolve(c)),
    };
    reembolsoRepo = {
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((r: Record<string, unknown>) => ({
        idReembolso: 'reemb-1',
        ...r,
      })),
      save: jest.fn((r: unknown) => Promise.resolve(r)),
    };
    evaluacionRepo = {
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((e: Record<string, unknown>) => ({
        idEvaluacion: 'eval-1',
        ...e,
      })),
      save: jest.fn((e: unknown) => Promise.resolve(e)),
    };
    reclamoRepo = {
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn(),
      create: jest.fn((r: Record<string, unknown>) => ({
        idReclamo: 'rec-1',
        ...r,
      })),
      save: jest.fn((r: unknown) => Promise.resolve(r)),
    };
    auditService = { registrarEvento: jest.fn().mockResolvedValue(undefined) };
    const historialRepo = {
      create: jest.fn((h: Record<string, unknown>) => h),
      save: jest.fn((h: unknown) => Promise.resolve(h)),
    };
    dataSource = {
      transaction: jest.fn(
        async (
          cb: (manager: {
            getRepository: (entidad: unknown) => unknown;
          }) => Promise<unknown>,
        ) =>
          cb({
            getRepository: (entidad: unknown) => {
              if (entidad === ServicioProgramado) return servicioRepo;
              if (entidad === SolicitudServicio) return solicitudRepo;
              if (entidad === HistorialSolicitud) return historialRepo;
              return { save: jest.fn(), create: jest.fn() };
            },
          }),
      ),
    };
    notificationsService = {
      crearNotificacion: jest.fn().mockResolvedValue({}),
      crearNotificacionesMasivas: jest.fn().mockResolvedValue(undefined),
    };

    service = new PaymentsService(
      servicioRepo as never,
      solicitudRepo as never,
      categoriaRepo as never,
      pagoRepo as never,
      comisionRepo as never,
      reembolsoRepo as never,
      evaluacionRepo as never,
      reclamoRepo as never,
      dataSource as unknown as DataSource,
      auditService as unknown as AuditService,
      notificationsService as unknown as NotificationsService,
    );
  });

  function mockServicioProgramado(overrides: Record<string, unknown> = {}) {
    return {
      idProgramacion: 'sp-1',
      estado: 'PROGRAMADO',
      precioAcordado: '400.00',
      fechaServicio: '2026-12-20',
      horaInicio: '10:00:00',
      horaFin: '12:00:00',
      marcadoTerminadoPorTrabajador: false,
      confirmadoPorCliente: false,
      solicitud: {
        idSolicitud: 'sol-1',
        estado: 'PROGRAMADA',
        descripcion: 'Arreglo eléctrico',
        ubicacionGeneral: 'Centro',
        cliente: crearUsuario({ idUsuario: 'cli-1' }),
        categoria: { idCategoria: 1, nombre: 'Electricidad', porcentajeComision: '5.00' },
        zona: { nombre: 'Cercado - Centro' },
      },
      perfil: {
        idPerfil: 'perf-1',
        usuario: crearUsuario({
          idUsuario: 'trab-1',
          rolActivo: Rol.TRABAJADOR,
        }),
      },
      ...overrides,
    };
  }

  describe('registrarAnticipo (CU-04 / RN-08)', () => {
    it('calcula exactamente el 25% de anticipo y notifica al trabajador', async () => {
      const cliente = crearUsuario({ idUsuario: 'cli-1' });
      const sp = mockServicioProgramado();
      servicioRepo.findOne.mockResolvedValue(sp);

      const pago = await service.registrarAnticipo(cliente, 'sp-1', {
        precioAcordado: 400,
        referencia: 'QR-100',
      });

      expect(pago.tipo).toBe('ANTICIPO_25');
      expect(pago.monto).toBe('100.00');
      expect(pago.estado).toBe('PENDIENTE');
      expect(sp.precioAcordado).toBe('400.00');
      expect(notificationsService.crearNotificacion).toHaveBeenCalledWith(
        expect.objectContaining({
          idUsuario: 'trab-1',
          tipo: 'ANTICIPO_REGISTRADO',
        }),
      );
    });

    it('impide registrar anticipo por un usuario que no es el cliente titular', async () => {
      servicioRepo.findOne.mockResolvedValue(mockServicioProgramado());

      await expect(
        service.registrarAnticipo(
          crearUsuario({ idUsuario: 'otro-usuario' }),
          'sp-1',
          { precioAcordado: 400 },
        ),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('confirmarPagoBilateral (CU-18 / RNF-06)', () => {
    it('marca el pago como CONCILIADO cuando cliente y trabajador reportan montos iguales', async () => {
      const trabajador = crearUsuario({
        idUsuario: 'trab-1',
        rolActivo: Rol.TRABAJADOR,
      });
      const sp = mockServicioProgramado();
      pagoRepo.findOne.mockResolvedValue({
        idPago: 'pago-1',
        tipo: 'ANTICIPO_25',
        monto: '100.00',
        montoReportadoCliente: '100.00',
        confirmadoCliente: true,
        confirmadoTrabajador: false,
        estado: 'PENDIENTE',
        programacion: sp,
      });

      const res = await service.confirmarPagoBilateral(trabajador, 'pago-1', {
        montoReportado: 100,
      });

      expect(res.estado).toBe('CONCILIADO');
      expect(res.confirmadoTrabajador).toBe(true);
    });

    it('marca el pago como DISCREPANTE cuando el monto reportado difiere del cliente', async () => {
      const trabajador = crearUsuario({
        idUsuario: 'trab-1',
        rolActivo: Rol.TRABAJADOR,
      });
      const sp = mockServicioProgramado();
      pagoRepo.findOne.mockResolvedValue({
        idPago: 'pago-1',
        tipo: 'ANTICIPO_25',
        monto: '100.00',
        montoReportadoCliente: '100.00',
        confirmadoCliente: true,
        confirmadoTrabajador: false,
        estado: 'PENDIENTE',
        programacion: sp,
      });

      const res = await service.confirmarPagoBilateral(trabajador, 'pago-1', {
        montoReportado: 80,
      });

      expect(res.estado).toBe('DISCREPANTE');
    });
  });

  describe('Cierre dual y comisión del 5% (CU-06 / CU-20 / RN-09)', () => {
    it('impide confirmar conclusión si el trabajador no marcó el trabajo como terminado', async () => {
      const cliente = crearUsuario({ idUsuario: 'cli-1' });
      servicioRepo.findOne.mockResolvedValue(
        mockServicioProgramado({ marcadoTerminadoPorTrabajador: false }),
      );

      await expect(
        service.confirmarConclusionPorCliente(cliente, 'sp-1'),
      ).rejects.toThrow(BadRequestException);
    });

    it('cierra el servicio y calcula comisión del 5% / 95% neto al confirmar conclusión con pagos conciliados', async () => {
      const cliente = crearUsuario({ idUsuario: 'cli-1' });
      const sp = mockServicioProgramado({
        estado: 'EN_PROCESO',
        precioAcordado: '500.00',
        marcadoTerminadoPorTrabajador: true,
      });
      servicioRepo.findOne.mockResolvedValue(sp);
      pagoRepo.find.mockResolvedValue([
        { tipo: 'ANTICIPO_25', monto: '125.00', estado: 'CONCILIADO' },
        { tipo: 'PAGO_FINAL', monto: '375.00', estado: 'CONCILIADO' },
      ]);

      const res = await service.confirmarConclusionPorCliente(cliente, 'sp-1');

      expect(res.estado).toBe('COMPLETADO');
      expect(sp.solicitud.estado).toBe('COMPLETADA');
      expect(comisionRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          precioFinal: '500.00',
          porcentaje: '5.00',
          montoComision: '25.00',
          montoNetoTrabajador: '475.00',
        }),
      );
      expect(notificationsService.crearNotificacion).toHaveBeenCalledWith(
        expect.objectContaining({
          idUsuario: 'trab-1',
          tipo: 'SERVICIO_COMPLETADO',
        }),
      );
    });
  });

  describe('Cancelación contratada (CU-17 / RN-13) y Reembolsos (CU-19)', () => {
    it('impide al cliente cancelar un servicio con menos de 3 horas de anticipación', async () => {
      const cliente = crearUsuario({ idUsuario: 'cli-1' });
      const proximaCita = formatearFechaLocalOffset(1);
      servicioRepo.findOne.mockResolvedValue(
        mockServicioProgramado({
          fechaServicio: proximaCita.fecha,
          horaInicio: proximaCita.hora,
        }),
      );

      await expect(
        service.cancelarServicioContratado(cliente, 'sp-1', {
          motivo: 'Emergencia familiar',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('permite cancelar cuando faltan más de 3 horas y notifica a la contraparte', async () => {
      const cliente = crearUsuario({ idUsuario: 'cli-1' });
      const citaLejana = formatearFechaLocalOffset(24);
      const sp = mockServicioProgramado({
        fechaServicio: citaLejana.fecha,
        horaInicio: citaLejana.hora,
      });
      servicioRepo.findOne.mockResolvedValue(sp);

      const res = await service.cancelarServicioContratado(cliente, 'sp-1', {
        motivo: 'Reprogramación de viaje',
      });

      expect(res.estado).toBe('CANCELADO');
      expect(sp.solicitud.estado).toBe('CANCELADA');
      expect(notificationsService.crearNotificacion).toHaveBeenCalledWith(
        expect.objectContaining({
          idUsuario: 'trab-1',
          tipo: 'SERVICIO_CANCELADO',
        }),
      );
    });

    it('admin resuelve reembolso y notifica al cliente', async () => {
      const admin = crearUsuario({ idUsuario: 'admin-1', rolActivo: Rol.ADMIN });
      reembolsoRepo.findOne.mockResolvedValue({
        idReembolso: 'reemb-1',
        idCliente: 'cli-1',
        montoSolicitado: '100.00',
        estado: 'PENDIENTE',
      });

      const res = await service.resolverReembolso(admin, 'reemb-1', {
        estado: 'APROBADO',
        observacionAdmin: 'Cancelación dentro de plazo',
      });

      expect(res.estado).toBe('APROBADO');
      expect(notificationsService.crearNotificacion).toHaveBeenCalledWith(
        expect.objectContaining({
          idUsuario: 'cli-1',
          tipo: 'REEMBOLSO_RESUELTO',
        }),
      );
    });
  });

  describe('Evaluaciones (CU-08) y Reclamos (CU-07)', () => {
    it('impide calificar dos veces el mismo servicio', async () => {
      const cliente = crearUsuario({ idUsuario: 'cli-1' });
      servicioRepo.findOne.mockResolvedValue(
        mockServicioProgramado({ estado: 'COMPLETADO' }),
      );
      evaluacionRepo.findOne.mockResolvedValue({ idEvaluacion: 'ya-existe' });

      await expect(
        service.crearEvaluacion(cliente, 'sp-1', { puntuacion: 5 }),
      ).rejects.toThrow(BadRequestException);
    });

    it('rechaza reclamo formal si pasaron más de 7 días desde el cierre del servicio', async () => {
      const cliente = crearUsuario({ idUsuario: 'cli-1' });
      servicioRepo.findOne.mockResolvedValue(
        mockServicioProgramado({
          estado: 'COMPLETADO',
          fechaConfirmacionCliente: new Date(
            Date.now() - 8 * 24 * 60 * 60 * 1000,
          ),
        }),
      );

      await expect(
        service.crearReclamo(cliente, 'sp-1', {
          descripcion: 'Fuga volvió a aparecer',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('resuelve un reclamo y envía notificación masiva a cliente y trabajador', async () => {
      const admin = crearUsuario({ idUsuario: 'admin-1', rolActivo: Rol.ADMIN });
      reclamoRepo.findOne.mockResolvedValue({
        idReclamo: 'rec-1',
        idCliente: 'cli-1',
        idTrabajador: 'trab-1',
        estado: 'ABIERTO',
      });

      const res = await service.resolverReclamo(admin, 'rec-1', {
        estado: 'RESUELTO',
        resolucion: 'Garantía aplicada sin costo adicional',
      });

      expect(res.estado).toBe('RESUELTO');
      expect(notificationsService.crearNotificacionesMasivas).toHaveBeenCalledWith(
        expect.arrayContaining([
          expect.objectContaining({ idUsuario: 'cli-1', tipo: 'RECLAMO_RESUELTO' }),
          expect.objectContaining({ idUsuario: 'trab-1', tipo: 'RECLAMO_RESUELTO' }),
        ]),
      );
    });
  });
});