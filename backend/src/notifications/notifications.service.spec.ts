jest.mock('@nestjs/typeorm', () => ({
  InjectRepository: () => () => undefined,
}));

import { NotFoundException } from '@nestjs/common';
import { NotificationsService } from './notifications.service';

describe('NotificationsService (Bloque 3 y Preferencias)', () => {
  let service: NotificationsService;
  let notificacionRepo: Record<string, jest.Mock>;
  let preferenciaRepo: Record<string, jest.Mock>;
  let qbMock: Record<string, jest.Mock>;

  const mockUsuarioId = '11111111-1111-4111-8111-111111111111';

  beforeEach(() => {
    qbMock = {
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      getMany: jest.fn().mockResolvedValue([]),
      update: jest.fn().mockReturnThis(),
      set: jest.fn().mockReturnThis(),
      execute: jest.fn().mockResolvedValue({ affected: 3 }),
    };

    notificacionRepo = {
      create: jest.fn((dto: Record<string, unknown>) => ({ ...dto })),
      save: jest.fn((entity: unknown) =>
        Array.isArray(entity)
          ? Promise.resolve(entity)
          : Promise.resolve({
              idNotificacion: 'notif-1',
              fechaEnvio: new Date(),
              ...(entity as Record<string, unknown>),
            }),
      ),
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn(),
      count: jest.fn().mockResolvedValue(0),
      createQueryBuilder: jest.fn(() => qbMock),
    };

    preferenciaRepo = {
      create: jest.fn((dto: Record<string, unknown>) => ({ ...dto })),
      save: jest.fn((entity: Record<string, unknown>) =>
        Promise.resolve({ idPreferencia: 'pref-1', ...entity }),
      ),
      findOne: jest.fn().mockResolvedValue(null),
      find: jest.fn().mockResolvedValue([]),
    };

    service = new NotificationsService(
      notificacionRepo as never,
      preferenciaRepo as never,
    );
  });

  it('debe estar definido', () => {
    expect(service).toBeDefined();
  });

  describe('obtenerPreferencias', () => {
    it('debe crear preferencias por defecto si el usuario aún no tiene un registro', async () => {
      preferenciaRepo.findOne.mockResolvedValue(null);

      const res = await service.obtenerPreferencias(mockUsuarioId);

      expect(preferenciaRepo.findOne).toHaveBeenCalled();
      expect(preferenciaRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          notifSolicitudes: true,
          notifCotizaciones: true,
          notifServicios: true,
        }),
      );
      expect(res.notifSolicitudes).toBe(true);
    });

    it('debe retornar preferencias existentes si ya existen en base de datos', async () => {
      preferenciaRepo.findOne.mockResolvedValue({
        idPreferencia: 'pref-existente',
        notifSolicitudes: false,
        notifCotizaciones: true,
        notifServicios: false,
        notifPagos: true,
        notifReclamos: true,
        notifSistema: false,
        fechaActualizacion: new Date(),
      });

      const res = await service.obtenerPreferencias(mockUsuarioId);
      expect(res.notifSolicitudes).toBe(false);
      expect(res.notifCotizaciones).toBe(true);
    });
  });

  describe('actualizarPreferencias', () => {
    it('debe actualizar los campos recibidos en el DTO', async () => {
      preferenciaRepo.findOne.mockResolvedValue({
        idPreferencia: 'pref-1',
        notifSolicitudes: true,
        notifCotizaciones: true,
        notifServicios: true,
        notifPagos: true,
        notifReclamos: true,
        notifSistema: true,
      });

      const res = await service.actualizarPreferencias(mockUsuarioId, {
        notifCotizaciones: false,
        notifPagos: false,
      });

      expect(preferenciaRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({
          notifCotizaciones: false,
          notifPagos: false,
          notifSolicitudes: true,
        }),
      );
      expect(res.notifCotizaciones).toBe(false);
    });
  });

  describe('crearNotificacion y preferencias', () => {
    it('no debe guardar la notificación si el usuario desactivó esa categoría', async () => {
      preferenciaRepo.findOne.mockResolvedValue({
        notifSolicitudes: false,
        notifCotizaciones: true,
        notifServicios: true,
        notifPagos: true,
        notifReclamos: true,
        notifSistema: true,
      });

      const res = await service.crearNotificacion({
        idUsuario: mockUsuarioId,
        tipo: 'SOLICITUD_PUBLICADA',
        titulo: 'Nueva solicitud',
        mensaje: 'Se ha publicado una solicitud',
      });

      expect(res).toBeNull();
      expect(notificacionRepo.save).not.toHaveBeenCalled();
    });

    it('debe guardar la notificación si la categoría está habilitada', async () => {
      preferenciaRepo.findOne.mockResolvedValue({
        notifSolicitudes: true,
        notifCotizaciones: true,
        notifServicios: true,
        notifPagos: true,
        notifReclamos: true,
        notifSistema: true,
      });

      const res = await service.crearNotificacion({
        idUsuario: mockUsuarioId,
        tipo: 'SOLICITUD_PUBLICADA',
        titulo: 'Nueva solicitud',
        mensaje: 'Se ha publicado una solicitud',
      });

      expect(res).not.toBeNull();
      expect(notificacionRepo.save).toHaveBeenCalled();
    });

    it('crea y serializa una notificación interna con estado no leído inicial', async () => {
      const res = await service.crearNotificacion({
        idUsuario: mockUsuarioId,
        tipo: 'SOLICITUD_PUBLICADA',
        titulo: 'Solicitud publicada',
        mensaje: 'Tu solicitud fue publicada correctamente.',
        entidadRelacionada: 'solicitudes_servicio',
        idEntidadRelacionada: 'sol-1',
      });

      expect(notificacionRepo.save).toHaveBeenCalled();
      expect(res).not.toBeNull();
      expect(res!.idNotificacion).toBe('notif-1');
      expect(res!.leida).toBe(false);
      expect(res!.fechaLectura).toBeNull();
    });

    it('omite guardar cuando crearNotificacionesMasivas recibe un arreglo vacío', async () => {
      await service.crearNotificacionesMasivas([]);
      expect(notificacionRepo.save).not.toHaveBeenCalled();
    });
  });

  describe('listarMisNotificaciones', () => {
    it('lista notificaciones aplicando filtros por estado de lectura, tipo y texto libre', async () => {
      qbMock.getMany.mockResolvedValue([
        {
          idNotificacion: 'notif-2',
          tipo: 'COTIZACION',
          titulo: 'Nueva cotización',
          mensaje: 'Presupuesto para reparación de fuga',
          entidadRelacionada: 'COTIZACION',
          idEntidadRelacionada: 'cot-1',
          leida: false,
          fechaEnvio: new Date(),
          fechaLectura: null,
        },
      ]);
      notificacionRepo.count
        .mockResolvedValueOnce(1)
        .mockResolvedValueOnce(5);

      const resultado = await service.listarMisNotificaciones(mockUsuarioId, {
        leida: false,
        tipo: 'COTIZACION',
        q: 'fuga',
      });

      expect(qbMock.andWhere).toHaveBeenCalledWith('n.leida = :leida', {
        leida: false,
      });
      expect(qbMock.andWhere).toHaveBeenCalledWith('n.tipo = :tipo', {
        tipo: 'COTIZACION',
      });
      expect(qbMock.andWhere).toHaveBeenCalledWith(
        '(LOWER(n.titulo) LIKE :termino OR LOWER(n.mensaje) LIKE :termino)',
        { termino: '%fuga%' },
      );
      expect(resultado.notificaciones).toHaveLength(1);
      expect(resultado.totalNoLeidas).toBe(1);
      expect(resultado.total).toBe(5);
    });

    it('soporta múltiples tipos separados por coma en el filtro de notificaciones', async () => {
      notificacionRepo.count.mockResolvedValue(0);

      await service.listarMisNotificaciones(mockUsuarioId, {
        tipo: 'COTIZACION, VISITA_PREVIA',
      });

      expect(qbMock.andWhere).toHaveBeenCalledWith('n.tipo IN (:...tipos)', {
        tipos: ['COTIZACION', 'VISITA_PREVIA'],
      });
    });
  });

  describe('control de lectura', () => {
    it('marca una notificación como leída y registra fechaLectura', async () => {
      const entidad = {
        idNotificacion: 'notif-1',
        tipo: 'VISITA_PREVIA',
        titulo: 'Visita aceptada',
        mensaje: 'El cliente aceptó tu visita',
        entidadRelacionada: 'VISITA_PREVIA',
        idEntidadRelacionada: 'vis-1',
        leida: false,
        fechaEnvio: new Date(),
        fechaLectura: null,
      };
      notificacionRepo.findOne.mockResolvedValue(entidad);

      const res = await service.marcarComoLeida(mockUsuarioId, 'notif-1');

      expect(res.leida).toBe(true);
      expect(res.fechaLectura).toBeInstanceOf(Date);
      expect(notificacionRepo.save).toHaveBeenCalled();
    });

    it('marca una notificación como no leída y limpia fechaLectura', async () => {
      const entidad = {
        idNotificacion: 'notif-1',
        tipo: 'PROGRAMACION',
        titulo: 'Servicio programado',
        mensaje: 'Tu servicio quedó agendado',
        entidadRelacionada: 'SERVICIO_PROGRAMADO',
        idEntidadRelacionada: 'sp-1',
        leida: true,
        fechaEnvio: new Date(),
        fechaLectura: new Date(),
      };
      notificacionRepo.findOne.mockResolvedValue(entidad);

      const res = await service.marcarComoNoLeida(mockUsuarioId, 'notif-1');

      expect(res.leida).toBe(false);
      expect(res.fechaLectura).toBeNull();
      expect(notificacionRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({
          leida: false,
          fechaLectura: null,
        }),
      );
    });

    it('lanza NotFoundException al intentar marcar una notificación inexistente o ajena', async () => {
      notificacionRepo.findOne.mockResolvedValue(null);

      await expect(
        service.marcarComoNoLeida(mockUsuarioId, 'inexistente'),
      ).rejects.toThrow(NotFoundException);
    });

    it('marca todas las notificaciones pendientes como leídas en bloque', async () => {
      const res = await service.marcarTodasComoLeidas(mockUsuarioId);

      expect(res.actualizadas).toBe(3);
      expect(res.mensaje).toContain('3 notificación(es)');
    });
  });
});