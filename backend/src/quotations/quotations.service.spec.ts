jest.mock('@nestjs/typeorm', () => ({
  InjectRepository: () => () => undefined,
}));

import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { DataSource } from 'typeorm';
import { Rol } from '../common/enums/rol.enum';
import { Cotizacion } from '../entities/cotizacion.entity';
import { HistorialSolicitud } from '../entities/historial-solicitud.entity';
import { Notificacion } from '../entities/notificacion.entity';
import { RegistroAuditoria } from '../entities/registro-auditoria.entity';
import { SolicitudServicio } from '../entities/solicitud-servicio.entity';
import { Usuario } from '../entities/usuario.entity';
import { QuotationsService } from './quotations.service';

function mockUsuario(parcial: Partial<Usuario>): Usuario {
  return {
    idUsuario: 'user-1',
    nombres: 'Carlos',
    apellidos: 'Rojas',
    correo: 'carlos@ejemplo.com',
    telefono: '71234567',
    contrasenaHash: 'hash',
    roles: [Rol.CLIENTE],
    rolActivo: Rol.CLIENTE,
    estado: 'ACTIVO',
    resetToken: null,
    resetTokenExpira: null,
    fechaRegistro: new Date(),
    ...parcial,
  };
}

describe('QuotationsService (Bloque 3 - Pruebas Unitarias)', () => {
  let service: QuotationsService;
  let cotizacionRepo: Record<string, jest.Mock>;
  let solicitudRepo: Record<string, jest.Mock>;
  let perfilRepo: Record<string, jest.Mock>;
  let dataSource: Partial<DataSource>;

  beforeEach(() => {
    cotizacionRepo = {
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((data: Record<string, unknown>) => ({
        idCotizacion: 'cot-nueva-1',
        ...data,
      })),
    };
    solicitudRepo = {
      findOne: jest.fn(),
    };
    perfilRepo = {
      findOne: jest.fn(),
    };
    dataSource = {
      transaction: jest.fn(),
    };

    service = new QuotationsService(
      cotizacionRepo as never,
      solicitudRepo as never,
      perfilRepo as never,
      dataSource as DataSource,
    );
  });

  describe('crearCotizacion (CU-02)', () => {
    it('impide cotizar con ForbiddenException si el trabajador no tiene perfil APROBADO', async () => {
      const trabajador = mockUsuario({
        idUsuario: 'trab-1',
        rolActivo: Rol.TRABAJADOR,
      });
      perfilRepo.findOne.mockResolvedValue({
        idPerfil: 'perfil-1',
        estadoValidacion: 'PENDIENTE',
      });

      await expect(
        service.crearCotizacion(trabajador, {
          idSolicitud: 'sol-1',
          precioManoObra: 120,
          precioMateriales: 30,
          alcance: 'Reparación completa de cañería',
        }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('rechaza con BadRequestException si ya existe una cotización ENVIADA del mismo trabajador', async () => {
      const trabajador = mockUsuario({
        idUsuario: 'trab-1',
        rolActivo: Rol.TRABAJADOR,
      });
      perfilRepo.findOne.mockResolvedValue({
        idPerfil: 'perfil-1',
        estadoValidacion: 'APROBADO',
      });
      solicitudRepo.findOne.mockResolvedValue({
        idSolicitud: 'sol-1',
        estado: 'EN_COTIZACION',
        fechaVencimiento: new Date(Date.now() + 86400000),
        cliente: mockUsuario({ idUsuario: 'cli-1' }),
      });
      cotizacionRepo.findOne.mockResolvedValue({
        idCotizacion: 'cot-prev',
        estado: 'ENVIADA',
      });

      await expect(
        service.crearCotizacion(trabajador, {
          idSolicitud: 'sol-1',
          precioManoObra: 100,
          precioMateriales: 50,
          alcance: 'Trabajo garantizado con materiales',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('rechaza si el precio total de la cotización es menor o igual a cero', async () => {
      const trabajador = mockUsuario({
        idUsuario: 'trab-1',
        rolActivo: Rol.TRABAJADOR,
      });
      perfilRepo.findOne.mockResolvedValue({
        idPerfil: 'perfil-1',
        estadoValidacion: 'APROBADO',
      });
      solicitudRepo.findOne.mockResolvedValue({
        idSolicitud: 'sol-1',
        estado: 'ACTIVA',
        fechaVencimiento: new Date(Date.now() + 86400000),
        cliente: mockUsuario({ idUsuario: 'cli-1' }),
      });

      await expect(
        service.crearCotizacion(trabajador, {
          idSolicitud: 'sol-1',
          precioManoObra: 0,
          precioMateriales: 0,
          alcance: 'Trabajo sin costo especificado',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('guarda cotización, cambia solicitud ACTIVA a EN_COTIZACION, audita y notifica al cliente', async () => {
      const trabajador = mockUsuario({
        idUsuario: 'trab-1',
        rolActivo: Rol.TRABAJADOR,
      });
      const cliente = mockUsuario({ idUsuario: 'cli-1' });
      const solicitud = {
        idSolicitud: 'sol-1',
        estado: 'ACTIVA',
        fechaVencimiento: new Date(Date.now() + 5 * 86400000),
        cliente,
      };

      perfilRepo.findOne.mockResolvedValue({
        idPerfil: 'perfil-1',
        estadoValidacion: 'APROBADO',
        usuario: trabajador,
      });
      solicitudRepo.findOne.mockResolvedValue(solicitud);

      const auditoriaSave = jest.fn((e: unknown) => Promise.resolve(e));
      const notifSave = jest.fn((e: unknown) => Promise.resolve(e));
      const historialSave = jest.fn((e: unknown) => Promise.resolve(e));
      const genericSave = jest.fn((entity: unknown, obj?: unknown) =>
        Promise.resolve(obj ?? entity),
      );

      const managerMock = {
        create: jest.fn((_cls: unknown, data: unknown) => data),
        save: jest.fn((cls: unknown, obj: unknown) => {
          if (cls === HistorialSolicitud) return historialSave(obj);
          return genericSave(cls, obj);
        }),
        getRepository: jest.fn((cls: unknown) => {
          if (cls === RegistroAuditoria) {
            return {
              create: jest.fn((d: unknown) => d),
              save: auditoriaSave,
            };
          }
          if (cls === Notificacion) {
            return {
              create: jest.fn((d: unknown) => d),
              save: notifSave,
            };
          }
          return { create: jest.fn((d: unknown) => d), save: jest.fn() };
        }),
      };

      (dataSource.transaction as jest.Mock).mockImplementation(
        async (cb: (m: unknown) => Promise<unknown>) => cb(managerMock),
      );

      const guardada = await service.crearCotizacion(trabajador, {
        idSolicitud: 'sol-1',
        precioManoObra: 150,
        precioMateriales: 50,
        alcance: 'Cambio de llave de paso y sellado',
      });

      expect(guardada.precioTotal).toBe('200.00');
      expect(solicitud.estado).toBe('EN_COTIZACION');
      expect(historialSave).toHaveBeenCalled();
      expect(auditoriaSave).toHaveBeenCalled();
      expect(notifSave).toHaveBeenCalledWith(
        expect.objectContaining({
          tipo: 'COTIZACION',
          entidadRelacionada: 'COTIZACION',
          usuario: { idUsuario: 'cli-1' },
        }),
      );
    });
  });

  describe('listarPorSolicitud', () => {
    it('lanza NotFoundException si la solicitud no existe', async () => {
      solicitudRepo.findOne.mockResolvedValue(null);

      await expect(
        service.listarPorSolicitud(mockUsuario({}), 'no-existe'),
      ).rejects.toThrow(NotFoundException);
    });

    it('restringe con ForbiddenException si no es cliente dueño ni trabajador con perfil', async () => {
      solicitudRepo.findOne.mockResolvedValue({
        idSolicitud: 'sol-1',
        cliente: mockUsuario({ idUsuario: 'otro-cliente' }),
      });
      perfilRepo.findOne.mockResolvedValue(null);

      await expect(
        service.listarPorSolicitud(
          mockUsuario({ idUsuario: 'intruso' }),
          'sol-1',
        ),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('responderCotizacion', () => {
    it('impide con ForbiddenException que otro cliente responda la cotización', async () => {
      cotizacionRepo.findOne.mockResolvedValue({
        idCotizacion: 'cot-1',
        estado: 'ENVIADA',
        solicitud: {
          idSolicitud: 'sol-1',
          cliente: mockUsuario({ idUsuario: 'dueno-real' }),
        },
        perfil: { usuario: mockUsuario({ idUsuario: 'trab-1' }) },
      });

      await expect(
        service.responderCotizacion(
          mockUsuario({ idUsuario: 'otro-usuario' }),
          'cot-1',
          { decision: 'ACEPTADA' },
        ),
      ).rejects.toThrow(ForbiddenException);
    });

    it('acepta la cotización, cambia solicitud a CONTRATADA y notifica al trabajador', async () => {
      const cliente = mockUsuario({ idUsuario: 'cli-1' });
      const cotizacion = {
        idCotizacion: 'cot-1',
        estado: 'ENVIADA',
        precioTotal: '320.00',
        solicitud: { idSolicitud: 'sol-1', cliente },
        perfil: { usuario: mockUsuario({ idUsuario: 'trab-1' }) },
      };
      const solicitud = { idSolicitud: 'sol-1', estado: 'EN_COTIZACION' };

      cotizacionRepo.findOne.mockResolvedValue(cotizacion);

      const notifSave = jest.fn((e: unknown) => Promise.resolve(e));
      const cotRepoTx = {
        findOne: jest.fn().mockResolvedValue({ ...cotizacion }),
        createQueryBuilder: jest.fn(() => ({
          where: jest.fn().mockReturnThis(),
          andWhere: jest.fn().mockReturnThis(),
          getOne: jest.fn().mockResolvedValue(null),
        })),
      };
      const solRepoTx = {
        findOne: jest.fn().mockResolvedValue(solicitud),
        save: jest.fn((s: unknown) => Promise.resolve(s)),
      };

      const managerMock = {
        create: jest.fn((_cls: unknown, d: unknown) => d),
        save: jest.fn((_cls: unknown, d: unknown) => Promise.resolve(d)),
        getRepository: jest.fn((cls: unknown) => {
          if (cls === Cotizacion) return cotRepoTx;
          if (cls === SolicitudServicio) return solRepoTx;
          if (cls === Notificacion) {
            return { create: jest.fn((d: unknown) => d), save: notifSave };
          }
          return { create: jest.fn((d: unknown) => d), save: jest.fn() };
        }),
      };

      (dataSource.transaction as jest.Mock).mockImplementation(
        async (cb: (m: unknown) => Promise<unknown>) => cb(managerMock),
      );

      const res = await service.responderCotizacion(cliente, 'cot-1', {
        decision: 'ACEPTADA',
      });

      expect(res.estado).toBe('ACEPTADA');
      expect(solicitud.estado).toBe('CONTRATADA');
      expect(notifSave).toHaveBeenCalledWith(
        expect.objectContaining({
          tipo: 'COTIZACION',
          usuario: { idUsuario: 'trab-1' },
        }),
      );
    });
  });
});
