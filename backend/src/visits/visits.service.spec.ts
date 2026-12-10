jest.mock('@nestjs/typeorm', () => ({
  InjectRepository: () => () => undefined,
  InjectDataSource: () => () => undefined,
}));

import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { Rol } from '../common/enums/rol.enum';
import { Cotizacion } from '../entities/cotizacion.entity';
import { DisponibilidadTrabajador } from '../entities/disponibilidad-trabajador.entity';
import { HistorialSolicitud } from '../entities/historial-solicitud.entity';
import { Notificacion } from '../entities/notificacion.entity';
import { PerfilTrabajador } from '../entities/perfil-trabajador.entity';
import { RegistroAuditoria } from '../entities/registro-auditoria.entity';
import { ReprogramacionVisita } from '../entities/reprogramacion-visita.entity';
import { ServicioProgramado } from '../entities/servicio-programado.entity';
import { VisitaPrevia } from '../entities/visita-previa.entity';
import { Usuario } from '../entities/usuario.entity';
import { VisitsService } from './visits.service';

function crearUsuario(parcial: Partial<Usuario> = {}): Usuario {
  return {
    idUsuario: 'cliente-1',
    nombres: 'Ana',
    apellidos: 'Pérez',
    correo: 'ana@example.com',
    telefono: '71234567',
    contrasenaHash: 'hash',
    roles: [Rol.CLIENTE],
    rolActivo: Rol.CLIENTE,
    estado: 'ACTIVO',
    resetToken: null,
    resetTokenExpira: null,
    fechaRegistro: new Date(),
    ...parcial,
  } as Usuario;
}

function crearPerfil(parcial: Partial<PerfilTrabajador> = {}): PerfilTrabajador {
  return {
    idPerfil: 'perfil-1',
    estadoValidacion: 'APROBADO',
    usuario: { idUsuario: 'worker-1', nombres: 'W', apellidos: 'X' },
    ...parcial,
  } as PerfilTrabajador;
}

function crearQbGetMany(resultado: unknown[]) {
  const qb: Record<string, jest.Mock> = {};
  qb.leftJoin = jest.fn(() => qb);
  qb.innerJoin = jest.fn(() => qb);
  qb.where = jest.fn(() => qb);
  qb.andWhere = jest.fn(() => qb);
  qb.getMany = jest.fn().mockResolvedValue(resultado);
  return qb;
}

function crearQbGetOne(resultado: unknown) {
  const qb: Record<string, jest.Mock> = {};
  qb.innerJoin = jest.fn(() => qb);
  qb.setLock = jest.fn(() => qb);
  qb.where = jest.fn(() => qb);
  qb.andWhere = jest.fn(() => qb);
  qb.getOne = jest.fn().mockResolvedValue(resultado);
  return qb;
}

function crearRepo(overrides: Record<string, jest.Mock> = {}) {
  return {
    findOne: jest.fn(),
    find: jest.fn().mockResolvedValue([]),
    create: jest.fn((e: unknown) => e),
    save: jest.fn((e: unknown) => Promise.resolve(e)),
    createQueryBuilder: jest.fn(),
    ...overrides,
  } as Record<string, jest.Mock>;
}

const solicitud = {
  idSolicitud: 'sol-1',
  estado: 'ACTIVA',
  cliente: { idUsuario: 'cliente-1', nombres: 'C', apellidos: 'D' },
};

function crearVisita(parcial: Record<string, unknown> = {}) {
  return {
    idVisita: 'visita-1',
    estado: 'SOLICITADA',
    solicitud,
    perfil: null,
    usuarioSolicitante: { idUsuario: 'cliente-1' },
    usuarioRespuesta: null,
    fechaPropuesta: '2030-01-07',
    horaPropuesta: '10:00:00',
    horaFinPropuesta: '11:00:00',
    fechaConfirmada: null,
    horaConfirmada: null,
    horaFinConfirmada: null,
    resultado: null,
    ...parcial,
  };
}

describe('VisitsService (Fase 2)', () => {
  let service: VisitsService;
  let visitaRepo: Record<string, jest.Mock>;
  let solicitudRepo: Record<string, jest.Mock>;
  let perfilRepo: Record<string, jest.Mock>;
  let dataSource: { transaction: jest.Mock };

  let dispRepo: Record<string, jest.Mock>;
  let visitaMgrRepo: Record<string, jest.Mock>;
  let perfilMgrRepo: Record<string, jest.Mock>;
  let servicioRepo: Record<string, jest.Mock>;
  let reprogramacionMgrRepo: Record<string, jest.Mock>;
  let cotizacionMgrRepo: Record<string, jest.Mock>;
  let genericRepo: Record<string, jest.Mock>;
  let manager: Record<string, jest.Mock>;

  beforeEach(() => {
    visitaRepo = crearRepo();
    solicitudRepo = crearRepo();
    perfilRepo = crearRepo();
    dataSource = { transaction: jest.fn() };

    dispRepo = crearRepo();
    visitaMgrRepo = crearRepo();
    perfilMgrRepo = crearRepo();
    servicioRepo = crearRepo();
    reprogramacionMgrRepo = crearRepo();
    cotizacionMgrRepo = crearRepo();
    // CU-15 A: por defecto el perfil seleccionado ya cotizó en la solicitud.
    cotizacionMgrRepo.findOne.mockResolvedValue({ idCotizacion: 'cot-1', estado: 'ENVIADA' });
    genericRepo = crearRepo();

    manager = {
      getRepository: jest.fn((entity: unknown) => {
        if (entity === PerfilTrabajador) return perfilMgrRepo;
        if (entity === DisponibilidadTrabajador) return dispRepo;
        if (entity === VisitaPrevia) return visitaMgrRepo;
        if (entity === ServicioProgramado) return servicioRepo;
        if (entity === ReprogramacionVisita) return reprogramacionMgrRepo;
        if (entity === Cotizacion) return cotizacionMgrRepo;
        if (
          entity === HistorialSolicitud ||
          entity === RegistroAuditoria ||
          entity === Notificacion
        ) {
          return genericRepo;
        }
        return genericRepo;
      }),
      createQueryBuilder: jest.fn(),
    };
    dataSource.transaction = jest.fn(async (cb: (m: EntityManager) => unknown) =>
      cb(manager as unknown as EntityManager),
    );

    service = new VisitsService(
      visitaRepo as never,
      solicitudRepo as never,
      perfilRepo as never,
      dataSource as unknown as DataSource,
    );
  });

  function configurarDisponibilidadCompleta() {
    dispRepo.find.mockResolvedValue([
      { diaSemana: 1, horaInicio: '00:00:00', horaFin: '23:59:59', disponible: true },
    ]);
    visitaMgrRepo.createQueryBuilder.mockReturnValue(crearQbGetMany([]));
    servicioRepo.createQueryBuilder.mockReturnValue(crearQbGetMany([]));
  }

  describe('crear', () => {
    it('rechaza un perfil de trabajador no aprobado al asignarlo desde el cliente', async () => {
      solicitudRepo.findOne.mockResolvedValue(solicitud);
      perfilRepo.findOne.mockResolvedValue(crearPerfil({ estadoValidacion: 'PENDIENTE' }));

      await expect(
        service.crear(crearUsuario(), {
          idSolicitud: 'sol-1',
          idPerfil: 'perfil-1',
          fechaPropuesta: '2030-01-07',
          horaPropuesta: '10:00',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(dataSource.transaction).not.toHaveBeenCalled();
    });

    it('rechaza con 403 si el trabajador creador no tiene perfil aprobado', async () => {
      solicitudRepo.findOne.mockResolvedValue(solicitud);
      perfilRepo.findOne.mockResolvedValue(crearPerfil({ estadoValidacion: 'PENDIENTE' }));

      await expect(
        service.crear(crearUsuario({ idUsuario: 'worker-1', rolActivo: Rol.TRABAJADOR }), {
          idSolicitud: 'sol-1',
          fechaPropuesta: '2030-01-07',
          horaPropuesta: '10:00',
        }),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('rechaza si el trabajador intenta registrar la visita para otro perfil', async () => {
      solicitudRepo.findOne.mockResolvedValue(solicitud);
      perfilRepo.findOne.mockResolvedValue(crearPerfil());

      await expect(
        service.crear(crearUsuario({ idUsuario: 'worker-1', rolActivo: Rol.TRABAJADOR }), {
          idSolicitud: 'sol-1',
          idPerfil: 'perfil-ajeno',
          fechaPropuesta: '2030-01-07',
          horaPropuesta: '10:00',
        }),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('rechaza si el trabajador no tiene disponibilidad registrada (fail-closed)', async () => {
      solicitudRepo.findOne.mockResolvedValue(solicitud);
      perfilRepo.findOne.mockResolvedValue(crearPerfil());
      perfilMgrRepo.findOne.mockResolvedValue(crearPerfil());
      dispRepo.find.mockResolvedValue([]);

      await expect(
        service.crear(crearUsuario(), {
          idSolicitud: 'sol-1',
          idPerfil: 'perfil-1',
          fechaPropuesta: '2030-01-07',
          horaPropuesta: '10:00',
        }),
      ).rejects.toThrow(/disponibilidad/i);
    });

    it('rechaza un horario fuera de la disponibilidad del día', async () => {
      solicitudRepo.findOne.mockResolvedValue(solicitud);
      perfilRepo.findOne.mockResolvedValue(crearPerfil());
      perfilMgrRepo.findOne.mockResolvedValue(crearPerfil());
      dispRepo.find.mockResolvedValue([
        { diaSemana: 1, horaInicio: '09:00:00', horaFin: '10:00:00', disponible: true },
      ]);

      await expect(
        service.crear(crearUsuario(), {
          idSolicitud: 'sol-1',
          idPerfil: 'perfil-1',
          fechaPropuesta: '2030-01-07',
          horaPropuesta: '11:00',
        }),
      ).rejects.toThrow(/dentro de la disponibilidad/i);
    });

    it('rechaza un horario que se solapa con otra visita', async () => {
      solicitudRepo.findOne.mockResolvedValue(solicitud);
      perfilRepo.findOne.mockResolvedValue(crearPerfil());
      perfilMgrRepo.findOne.mockResolvedValue(crearPerfil());
      dispRepo.find.mockResolvedValue([
        { diaSemana: 1, horaInicio: '00:00:00', horaFin: '23:59:59', disponible: true },
      ]);
      visitaMgrRepo.createQueryBuilder.mockReturnValue(
        crearQbGetMany([
          { horaConfirmada: null, horaPropuesta: '10:30:00', horaFinConfirmada: null, horaFinPropuesta: '11:30:00' },
        ]),
      );

      await expect(
        service.crear(crearUsuario(), {
          idSolicitud: 'sol-1',
          idPerfil: 'perfil-1',
          fechaPropuesta: '2030-01-07',
          horaPropuesta: '10:00',
        }),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('rechaza un solape con un servicio programado EN_PROCESO', async () => {
      solicitudRepo.findOne.mockResolvedValue(solicitud);
      perfilRepo.findOne.mockResolvedValue(crearPerfil());
      perfilMgrRepo.findOne.mockResolvedValue(crearPerfil());
      dispRepo.find.mockResolvedValue([
        { diaSemana: 1, horaInicio: '00:00:00', horaFin: '23:59:59', disponible: true },
      ]);
      visitaMgrRepo.createQueryBuilder.mockReturnValue(crearQbGetMany([]));
      servicioRepo.createQueryBuilder.mockReturnValue(
        crearQbGetMany([{ horaInicio: '10:30:00', horaFin: '11:30:00' }]),
      );

      await expect(
        service.crear(crearUsuario(), {
          idSolicitud: 'sol-1',
          idPerfil: 'perfil-1',
          fechaPropuesta: '2030-01-07',
          horaPropuesta: '10:00',
        }),
      ).rejects.toThrow(/servicio programado/i);
    });

    it('rechaza un horario que cruzaría la medianoche sin abrir transacción', async () => {
      solicitudRepo.findOne.mockResolvedValue(solicitud);
      perfilRepo.findOne.mockResolvedValue(crearPerfil());

      await expect(
        service.crear(crearUsuario(), {
          idSolicitud: 'sol-1',
          idPerfil: 'perfil-1',
          fechaPropuesta: '2030-01-07',
          horaPropuesta: '23:30',
        }),
      ).rejects.toThrow(/medianoche/i);
      expect(dataSource.transaction).not.toHaveBeenCalled();
    });

    it('crea la visita en estado SOLICITADA cuando todo es válido', async () => {
      solicitudRepo.findOne.mockResolvedValue(solicitud);
      perfilRepo.findOne.mockResolvedValue(crearPerfil());
      perfilMgrRepo.findOne.mockResolvedValue(crearPerfil());
      configurarDisponibilidadCompleta();

      const resultado = await service.crear(crearUsuario(), {
        idSolicitud: 'sol-1',
        idPerfil: 'perfil-1',
        fechaPropuesta: '2030-01-07',
        horaPropuesta: '10:00',
      });

      expect(resultado).toMatchObject({ estado: 'SOLICITADA', fechaPropuesta: '2030-01-07' });
      expect(visitaMgrRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ estado: 'SOLICITADA', horaPropuesta: '10:00:00' }),
      );
    });

    it('CU-15 A: rechaza un trabajador seleccionado que no cotizó para la solicitud', async () => {
      solicitudRepo.findOne.mockResolvedValue(solicitud);
      perfilRepo.findOne.mockResolvedValue(crearPerfil());
      perfilMgrRepo.findOne.mockResolvedValue(crearPerfil());
      cotizacionMgrRepo.findOne.mockResolvedValue(null);

      await expect(
        service.crear(crearUsuario(), {
          idSolicitud: 'sol-1',
          idPerfil: 'perfil-1',
          fechaPropuesta: '2030-01-07',
          horaPropuesta: '10:00',
        }),
      ).rejects.toThrow(/cotización vigente/i);

      expect(cotizacionMgrRepo.findOne).toHaveBeenCalledWith({
        where: expect.objectContaining({
          solicitud: { idSolicitud: 'sol-1' },
          perfil: { idPerfil: 'perfil-1' },
        }),
      });
      expect(visitaMgrRepo.save).not.toHaveBeenCalled();
    });

    it('CU-15 A: acepta al trabajador seleccionado que sí cotizó para la solicitud', async () => {
      solicitudRepo.findOne.mockResolvedValue(solicitud);
      perfilRepo.findOne.mockResolvedValue(crearPerfil());
      perfilMgrRepo.findOne.mockResolvedValue(crearPerfil());
      configurarDisponibilidadCompleta();
      cotizacionMgrRepo.findOne.mockResolvedValue({ idCotizacion: 'cot-1', estado: 'ACEPTADA' });

      const resultado = await service.crear(crearUsuario(), {
        idSolicitud: 'sol-1',
        idPerfil: 'perfil-1',
        fechaPropuesta: '2030-01-07',
        horaPropuesta: '10:00',
      });

      expect(resultado).toMatchObject({ estado: 'SOLICITADA' });
      expect(visitaMgrRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ perfil: expect.objectContaining({ idPerfil: 'perfil-1' }) }),
      );
    });
  });

  describe('responder', () => {
    function configurarVisitaBloqueada(
      visita: Record<string, unknown>,
      perfilActor: PerfilTrabajador | null,
    ) {
      manager.createQueryBuilder.mockImplementation((entity: unknown) => {
        if (entity === VisitaPrevia) return crearQbGetOne({ idVisita: visita.idVisita });
        return crearQbGetOne(null);
      });
      visitaMgrRepo.findOne.mockResolvedValue(visita);
      perfilMgrRepo.findOne.mockResolvedValue(perfilActor);
    }

    it('impide que el creador acepte su propia visita', async () => {
      configurarVisitaBloqueada(crearVisita(), null);

      await expect(
        service.responder(crearUsuario(), 'visita-1', { estado: 'ACEPTADA' }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(visitaMgrRepo.save).not.toHaveBeenCalled();
    });

    it('permite que el creador cancele su propia visita', async () => {
      configurarVisitaBloqueada(
        crearVisita({ estado: 'ACEPTADA', perfil: crearPerfil() }),
        crearPerfil(),
      );

      await expect(
        service.responder(crearUsuario(), 'visita-1', { estado: 'CANCELADA' }),
      ).resolves.toBeTruthy();
      expect(visitaMgrRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ estado: 'CANCELADA' }),
      );
    });

    it('valida la agenda al aceptar aunque la asignación ya existiera (D3)', async () => {
      const visita = crearVisita({ estado: 'SOLICITADA', perfil: crearPerfil() });
      configurarVisitaBloqueada(visita, crearPerfil());
      configurarDisponibilidadCompleta();
      reprogramacionMgrRepo.find.mockResolvedValue([]);

      await service.responder(crearUsuario({ idUsuario: 'worker-1', rolActivo: Rol.TRABAJADOR }), 'visita-1', {
        estado: 'ACEPTADA',
        fechaConfirmada: '2030-01-07',
        horaConfirmada: '10:00',
      });

      expect(dispRepo.find).toHaveBeenCalled();
      expect(visitaMgrRepo.createQueryBuilder).toHaveBeenCalled();
      expect(visitaMgrRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ estado: 'ACEPTADA', horaConfirmada: '10:00:00' }),
      );
    });

    it('no asigna perfil al rechazar una visita sin trabajador (D5)', async () => {
      const visita = crearVisita({ estado: 'SOLICITADA', perfil: null });
      configurarVisitaBloqueada(visita, crearPerfil());
      cotizacionMgrRepo.findOne.mockResolvedValue({ idCotizacion: 'cot-1', estado: 'ACEPTADA' });

      await service.responder(
        crearUsuario({ idUsuario: 'worker-1', rolActivo: Rol.TRABAJADOR }),
        'visita-1',
        { estado: 'RECHAZADA' },
      );

      expect(visitaMgrRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ estado: 'RECHAZADA', perfil: null }),
      );
    });

    it('asigna el perfil del trabajador al aceptar una visita con cotización aceptada (D5)', async () => {
      const visita = crearVisita({ estado: 'SOLICITADA', perfil: null });
      configurarVisitaBloqueada(visita, crearPerfil());
      configurarDisponibilidadCompleta();
      cotizacionMgrRepo.findOne.mockResolvedValue({
        idCotizacion: 'cot-1',
        estado: 'ACEPTADA',
      });

      await service.responder(
        crearUsuario({ idUsuario: 'worker-1', rolActivo: Rol.TRABAJADOR }),
        'visita-1',
        {
          estado: 'ACEPTADA',
          fechaConfirmada: '2030-01-07',
          horaConfirmada: '10:00',
        },
      );

      expect(cotizacionMgrRepo.findOne).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ estado: 'ACEPTADA' }),
        }),
      );
      expect(visitaMgrRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({
          estado: 'ACEPTADA',
          perfil: expect.objectContaining({ idPerfil: 'perfil-1' }),
        }),
      );
    });

    it('bloquea la visita con pessimistic_write antes de decidir', async () => {
      const visita = crearVisita({ estado: 'SOLICITADA', perfil: crearPerfil() });
      configurarVisitaBloqueada(visita, crearPerfil());
      configurarDisponibilidadCompleta();
      const qbVisita = crearQbGetOne({ idVisita: 'visita-1' });
      manager.createQueryBuilder.mockImplementation((entity: unknown) => {
        if (entity === VisitaPrevia) return qbVisita;
        return crearQbGetOne(null);
      });

      await service.responder(crearUsuario({ idUsuario: 'worker-1', rolActivo: Rol.TRABAJADOR }), 'visita-1', { estado: 'ACEPTADA' });

      expect(qbVisita.setLock).toHaveBeenCalledWith('pessimistic_write');
    });

    it('CU-15 B: el trabajador asignado marca la visita como REALIZADA', async () => {
      configurarVisitaBloqueada(crearVisita({ estado: 'ACEPTADA', perfil: crearPerfil() }), crearPerfil());

      await service.responder(
        crearUsuario({ idUsuario: 'worker-1', rolActivo: Rol.TRABAJADOR }),
        'visita-1',
        { estado: 'REALIZADA' },
      );

      expect(visitaMgrRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ estado: 'REALIZADA' }),
      );
      expect(genericRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ tipoEvento: 'VISITA_PREVIA_REALIZADA' }),
      );
    });

    it('CU-15 B: el trabajador asignado marca la visita como NO_REALIZADA', async () => {
      configurarVisitaBloqueada(crearVisita({ estado: 'ACEPTADA', perfil: crearPerfil() }), crearPerfil());

      await service.responder(
        crearUsuario({ idUsuario: 'worker-1', rolActivo: Rol.TRABAJADOR }),
        'visita-1',
        { estado: 'NO_REALIZADA' },
      );

      expect(visitaMgrRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ estado: 'NO_REALIZADA' }),
      );
    });

    it('CU-15 B: un cliente no puede marcar la visita como realizada', async () => {
      configurarVisitaBloqueada(crearVisita({ estado: 'ACEPTADA', perfil: crearPerfil() }), null);

      await expect(
        service.responder(crearUsuario({ idUsuario: 'cliente-1' }), 'visita-1', {
          estado: 'REALIZADA',
        }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(visitaMgrRepo.save).not.toHaveBeenCalled();
    });

    it('CU-15 B: un trabajador distinto al asignado no puede marcar la visita como realizada', async () => {
      const otroPerfil = crearPerfil({
        idPerfil: 'perfil-2',
        usuario: { idUsuario: 'worker-2', nombres: 'Otro', apellidos: 'Trabajador' },
      });
      configurarVisitaBloqueada(crearVisita({ estado: 'ACEPTADA', perfil: crearPerfil() }), otroPerfil);

      await expect(
        service.responder(
          crearUsuario({ idUsuario: 'worker-2', rolActivo: Rol.TRABAJADOR }),
          'visita-1',
          { estado: 'REALIZADA' },
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(visitaMgrRepo.save).not.toHaveBeenCalled();
    });

    it('CU-15 B: no permite finalizar una visita que aún está SOLICITADA', async () => {
      configurarVisitaBloqueada(crearVisita({ estado: 'SOLICITADA', perfil: crearPerfil() }), crearPerfil());

      await expect(
        service.responder(
          crearUsuario({ idUsuario: 'worker-1', rolActivo: Rol.TRABAJADOR }),
          'visita-1',
          { estado: 'REALIZADA' },
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(visitaMgrRepo.save).not.toHaveBeenCalled();
    });
  });

  describe('solicitarReprogramacion', () => {
    function configurarReprogramacion(
      visita: Record<string, unknown>,
      pendiente: unknown = null,
    ) {
      manager.createQueryBuilder.mockImplementation((entity: unknown) => {
        if (entity === VisitaPrevia) return crearQbGetOne({ idVisita: visita.idVisita });
        return crearQbGetOne(null);
      });
      visitaMgrRepo.findOne.mockResolvedValue(visita);
      reprogramacionMgrRepo.findOne.mockResolvedValue(pendiente);
      perfilMgrRepo.findOne.mockResolvedValue(crearPerfil());
      dispRepo.find.mockResolvedValue([
        { diaSemana: 1, horaInicio: '00:00:00', horaFin: '23:59:59', disponible: true },
      ]);
      visitaMgrRepo.createQueryBuilder.mockReturnValue(crearQbGetMany([]));
      servicioRepo.createQueryBuilder.mockReturnValue(crearQbGetMany([]));
    }

    it('rechaza un rango que cruzaría la medianoche sin abrir transacción', async () => {
      await expect(
        service.solicitarReprogramacion(crearUsuario(), 'visita-1', {
          fechaPropuesta: '2030-01-07',
          horaInicioPropuesta: '23:30',
          horaFinPropuesta: '00:30',
          motivo: 'Motivo válido',
        }),
      ).rejects.toThrow(/medianoche/i);
      expect(dataSource.transaction).not.toHaveBeenCalled();
    });

    it('no usa el perfil del cliente como trabajador asignado', async () => {
      configurarReprogramacion(crearVisita({ estado: 'ACEPTADA', perfil: null }));
      cotizacionMgrRepo.findOne.mockResolvedValue(null);

      await expect(
        service.solicitarReprogramacion(crearUsuario(), 'visita-1', {
          fechaPropuesta: '2030-01-07',
          horaInicioPropuesta: '10:00',
          horaFinPropuesta: '11:00',
          motivo: 'Motivo válido',
        }),
      ).rejects.toThrow(/trabajador asignado/i);
    });

    it('impide que un trabajador reprograme una visita sin trabajador asignado (D4)', async () => {
      configurarReprogramacion(crearVisita({ estado: 'ACEPTADA', perfil: null }));

      await expect(
        service.solicitarReprogramacion(
          crearUsuario({ idUsuario: 'worker-1', rolActivo: Rol.TRABAJADOR }),
          'visita-1',
          {
            fechaPropuesta: '2030-01-07',
            horaInicioPropuesta: '10:00',
            horaFinPropuesta: '11:00',
            motivo: 'Motivo válido',
          },
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(reprogramacionMgrRepo.save).not.toHaveBeenCalled();
    });

    it('rechaza la reprogramación de un trabajador distinto al asignado (D4)', async () => {
      configurarReprogramacion(
        crearVisita({
          estado: 'ACEPTADA',
          perfil: crearPerfil({
            idPerfil: 'perfil-2',
            usuario: { idUsuario: 'worker-2', nombres: 'W2', apellidos: 'X' },
          }),
        }),
      );

      await expect(
        service.solicitarReprogramacion(
          crearUsuario({ idUsuario: 'worker-1', rolActivo: Rol.TRABAJADOR }),
          'visita-1',
          {
            fechaPropuesta: '2030-01-07',
            horaInicioPropuesta: '10:00',
            horaFinPropuesta: '11:00',
            motivo: 'Motivo válido',
          },
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(reprogramacionMgrRepo.save).not.toHaveBeenCalled();
    });

    it('rechaza con 409 si ya existe una propuesta pendiente', async () => {
      configurarReprogramacion(
        crearVisita({ estado: 'ACEPTADA', perfil: crearPerfil() }),
        { idReprogramacion: 'rep-existente', estado: 'PENDIENTE' },
      );

      await expect(
        service.solicitarReprogramacion(crearUsuario(), 'visita-1', {
          fechaPropuesta: '2030-01-07',
          horaInicioPropuesta: '10:00',
          horaFinPropuesta: '11:00',
          motivo: 'Motivo válido',
        }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(reprogramacionMgrRepo.save).not.toHaveBeenCalled();
    });

    it('convierte en 409 la violación del índice único ante una carrera de propuestas', async () => {
      configurarReprogramacion(
        crearVisita({ estado: 'ACEPTADA', perfil: crearPerfil() }),
      );
      reprogramacionMgrRepo.save.mockRejectedValue({
        driverError: {
          code: '23505',
          constraint: 'uq_reprogramacion_pendiente_visita',
        },
      });

      await expect(
        service.solicitarReprogramacion(crearUsuario(), 'visita-1', {
          fechaPropuesta: '2030-01-07',
          horaInicioPropuesta: '10:00',
          horaFinPropuesta: '11:00',
          motivo: 'Motivo válido',
        }),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('no oculta otros errores de base de datos distintos al índice único', async () => {
      configurarReprogramacion(
        crearVisita({ estado: 'ACEPTADA', perfil: crearPerfil() }),
      );
      const errorBd = {
        driverError: { code: '23503', constraint: 'otra_restriccion' },
      };
      reprogramacionMgrRepo.save.mockRejectedValue(errorBd);

      await expect(
        service.solicitarReprogramacion(crearUsuario(), 'visita-1', {
          fechaPropuesta: '2030-01-07',
          horaInicioPropuesta: '10:00',
          horaFinPropuesta: '11:00',
          motivo: 'Motivo válido',
        }),
      ).rejects.toBe(errorBd);
    });

    it('guarda la propuesta y no inventa un fin anterior inexistente', async () => {
      configurarReprogramacion(
        crearVisita({
          estado: 'ACEPTADA',
          perfil: crearPerfil(),
          horaFinConfirmada: null,
          horaFinPropuesta: null,
        }),
      );

      await service.solicitarReprogramacion(crearUsuario(), 'visita-1', {
        fechaPropuesta: '2030-01-07',
        horaInicioPropuesta: '10:00',
        horaFinPropuesta: '11:00',
        motivo: 'Motivo válido',
      });

      expect(reprogramacionMgrRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({
          estado: 'PENDIENTE',
          horaFinAnterior: null,
          horaFinPropuesta: '11:00:00',
        }),
      );
    });
  });

  describe('responderReprogramacion', () => {
    function configurarPropuesta(propuesta: Record<string, unknown>) {
      const propuestaCompleta = {
        idReprogramacion: 'rep-1',
        estado: 'PENDIENTE',
        rolSolicitante: 'CLIENTE',
        fechaPropuesta: '2030-01-07',
        horaInicioPropuesta: '10:00:00',
        horaFinPropuesta: '11:00:00',
        motivo: 'Motivo',
        usuarioSolicitante: { idUsuario: 'cliente-1' },
        usuarioRespuesta: null,
        visita: { idVisita: 'visita-1' },
        ...propuesta,
      };
      const visitaCompleta = crearVisita({ estado: 'ACEPTADA', perfil: crearPerfil() });
      manager.createQueryBuilder.mockImplementation((entity: unknown) => {
        if (entity === ReprogramacionVisita) return crearQbGetOne({ idReprogramacion: 'rep-1' });
        if (entity === VisitaPrevia) return crearQbGetOne({ idVisita: 'visita-1' });
        return crearQbGetOne(null);
      });
      reprogramacionMgrRepo.findOne.mockResolvedValue(propuestaCompleta);
      visitaMgrRepo.findOne.mockResolvedValue(visitaCompleta);
      perfilMgrRepo.findOne.mockResolvedValue(crearPerfil());
      dispRepo.find.mockResolvedValue([
        { diaSemana: 1, horaInicio: '00:00:00', horaFin: '23:59:59', disponible: true },
      ]);
      visitaMgrRepo.createQueryBuilder.mockReturnValue(crearQbGetMany([]));
      servicioRepo.createQueryBuilder.mockReturnValue(crearQbGetMany([]));
      return { propuestaCompleta, visitaCompleta };
    }

    it('propaga el conflicto 409 y deja la propuesta en PENDIENTE', async () => {
      const { propuestaCompleta } = configurarPropuesta({});
      visitaMgrRepo.createQueryBuilder.mockReturnValue(
        crearQbGetMany([
          { horaConfirmada: null, horaPropuesta: '10:30:00', horaFinConfirmada: null, horaFinPropuesta: '11:30:00' },
        ]),
      );

      await expect(
        service.responderReprogramacion(
          crearUsuario({ idUsuario: 'worker-1', rolActivo: Rol.TRABAJADOR }),
          'visita-1',
          'rep-1',
          { decision: 'ACEPTADA' },
        ),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(propuestaCompleta.estado).toBe('PENDIENTE');
      expect(reprogramacionMgrRepo.save).not.toHaveBeenCalled();
    });

    it('rechaza aceptar una propuesta que cruzaría la medianoche', async () => {
      configurarPropuesta({
        horaInicioPropuesta: '23:30:00',
        horaFinPropuesta: '00:30:00',
      });

      await expect(
        service.responderReprogramacion(
          crearUsuario({ idUsuario: 'worker-1', rolActivo: Rol.TRABAJADOR }),
          'visita-1',
          'rep-1',
          { decision: 'ACEPTADA' },
        ),
      ).rejects.toThrow(/medianoche/i);
      expect(reprogramacionMgrRepo.save).not.toHaveBeenCalled();
    });

    it('impide que el solicitante acepte su propia propuesta', async () => {
      configurarPropuesta({ usuarioSolicitante: { idUsuario: 'cliente-1' } });

      await expect(
        service.responderReprogramacion(crearUsuario(), 'visita-1', 'rep-1', {
          decision: 'ACEPTADA',
        }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(reprogramacionMgrRepo.save).not.toHaveBeenCalled();
    });

    it('acepta la propuesta y actualiza la visita en el happy path', async () => {
      const { propuestaCompleta, visitaCompleta } = configurarPropuesta({});

      await service.responderReprogramacion(
        crearUsuario({ idUsuario: 'worker-1', rolActivo: Rol.TRABAJADOR }),
        'visita-1',
        'rep-1',
        { decision: 'ACEPTADA' },
      );

      expect(propuestaCompleta.estado).toBe('ACEPTADA');
      expect(reprogramacionMgrRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ estado: 'ACEPTADA' }),
      );
      expect(visitaCompleta.fechaConfirmada).toBe('2030-01-07');
      expect(visitaCompleta.horaConfirmada).toBe('10:00:00');
      expect(visitaCompleta.estado).toBe('ACEPTADA');
      expect(visitaMgrRepo.save).toHaveBeenCalled();
    });

    it('rechaza una propuesta de trabajador si la visita no tiene trabajador asignado (D4)', async () => {
      const propuestaCompleta = {
        idReprogramacion: 'rep-1',
        estado: 'PENDIENTE',
        rolSolicitante: 'TRABAJADOR',
        fechaPropuesta: '2030-01-07',
        horaInicioPropuesta: '10:00:00',
        horaFinPropuesta: '11:00:00',
        motivo: 'Motivo',
        usuarioSolicitante: { idUsuario: 'worker-1' },
        usuarioRespuesta: null,
        visita: { idVisita: 'visita-1' },
      };
      const visitaCompleta = crearVisita({ estado: 'SOLICITADA', perfil: null });
      manager.createQueryBuilder.mockImplementation((entity: unknown) => {
        if (entity === ReprogramacionVisita) return crearQbGetOne({ idReprogramacion: 'rep-1' });
        if (entity === VisitaPrevia) return crearQbGetOne({ idVisita: 'visita-1' });
        return crearQbGetOne(null);
      });
      reprogramacionMgrRepo.findOne.mockResolvedValue(propuestaCompleta);
      visitaMgrRepo.findOne.mockResolvedValue(visitaCompleta);

      await expect(
        service.responderReprogramacion(crearUsuario(), 'visita-1', 'rep-1', {
          decision: 'ACEPTADA',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);

      expect(propuestaCompleta.estado).toBe('PENDIENTE');
      expect(reprogramacionMgrRepo.save).not.toHaveBeenCalled();
      expect(visitaMgrRepo.save).not.toHaveBeenCalled();
      expect(visitaCompleta.perfil).toBeNull();
    });

    it('rechaza una propuesta de un trabajador distinto al asignado (D4)', async () => {
      const perfilAsignado = crearPerfil({
        idPerfil: 'perfil-2',
        usuario: { idUsuario: 'worker-2', nombres: 'W2', apellidos: 'X' },
      });
      const propuestaCompleta = {
        idReprogramacion: 'rep-1',
        estado: 'PENDIENTE',
        rolSolicitante: 'TRABAJADOR',
        fechaPropuesta: '2030-01-07',
        horaInicioPropuesta: '10:00:00',
        horaFinPropuesta: '11:00:00',
        motivo: 'Motivo',
        usuarioSolicitante: { idUsuario: 'worker-1' },
        usuarioRespuesta: null,
        visita: { idVisita: 'visita-1' },
      };
      const visitaCompleta = crearVisita({
        estado: 'SOLICITADA',
        perfil: perfilAsignado,
      });
      manager.createQueryBuilder.mockImplementation((entity: unknown) => {
        if (entity === ReprogramacionVisita) return crearQbGetOne({ idReprogramacion: 'rep-1' });
        if (entity === VisitaPrevia) return crearQbGetOne({ idVisita: 'visita-1' });
        return crearQbGetOne(null);
      });
      reprogramacionMgrRepo.findOne.mockResolvedValue(propuestaCompleta);
      visitaMgrRepo.findOne.mockResolvedValue(visitaCompleta);

      await expect(
        service.responderReprogramacion(crearUsuario(), 'visita-1', 'rep-1', {
          decision: 'ACEPTADA',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);

      expect(propuestaCompleta.estado).toBe('PENDIENTE');
      expect(reprogramacionMgrRepo.save).not.toHaveBeenCalled();
      expect(visitaCompleta.perfil).toBe(perfilAsignado);
    });

    it('acepta una propuesta del trabajador ya asignado sin reasignar (D4)', async () => {
      const { propuestaCompleta, visitaCompleta } = configurarPropuesta({
        rolSolicitante: 'TRABAJADOR',
        usuarioSolicitante: { idUsuario: 'worker-1' },
      });
      const perfilAntes = visitaCompleta.perfil;

      await service.responderReprogramacion(crearUsuario(), 'visita-1', 'rep-1', {
        decision: 'ACEPTADA',
      });

      expect(propuestaCompleta.estado).toBe('ACEPTADA');
      expect(visitaCompleta.perfil).toBe(perfilAntes);
      expect(visitaCompleta.fechaConfirmada).toBe('2030-01-07');
      expect(visitaMgrRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({
          perfil: expect.objectContaining({ idPerfil: 'perfil-1' }),
        }),
      );
    });

    it('bloquea visita y propuesta antes de aceptar', async () => {
      configurarPropuesta({});
      const qbVisita = crearQbGetOne({ idVisita: 'visita-1' });
      const qbPropuesta = crearQbGetOne({ idReprogramacion: 'rep-1' });
      manager.createQueryBuilder.mockImplementation((entity: unknown) => {
        if (entity === ReprogramacionVisita) return qbPropuesta;
        if (entity === VisitaPrevia) return qbVisita;
        return crearQbGetOne(null);
      });

      await service.responderReprogramacion(
        crearUsuario({ idUsuario: 'worker-1', rolActivo: Rol.TRABAJADOR }),
        'visita-1',
        'rep-1',
        { decision: 'ACEPTADA' },
      );

      expect(qbVisita.setLock).toHaveBeenCalledWith('pessimistic_write');
      expect(qbPropuesta.setLock).toHaveBeenCalledWith('pessimistic_write');
    });
  });
});
