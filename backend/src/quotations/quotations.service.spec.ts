import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { Rol } from '../common/enums/rol.enum';
import { Cotizacion } from '../entities/cotizacion.entity';
import { HistorialSolicitud } from '../entities/historial-solicitud.entity';
import { IncrementoCotizacion } from '../entities/incremento-cotizacion.entity';
import { Notificacion } from '../entities/notificacion.entity';
import { PerfilTrabajador } from '../entities/perfil-trabajador.entity';
import { RegistroAuditoria } from '../entities/registro-auditoria.entity';
import { ServicioProgramado } from '../entities/servicio-programado.entity';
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

function crearUsuario(parcial: Partial<Usuario> = {}): Usuario {
  return {
    idUsuario: 'usuario-trabajador',
    nombres: 'Carlos',
    apellidos: 'Quispe',
    correo: 'carlos@example.com',
    telefono: '70000000',
    contrasenaHash: 'hash',
    roles: [Rol.TRABAJADOR],
    rolActivo: Rol.TRABAJADOR,
    estado: 'ACTIVO',
    resetToken: null,
    resetTokenExpira: null,
    fechaRegistro: new Date(),
    ...parcial,
  };
}

function crearRepo() {
  return {
    findOne: jest.fn(),
    find: jest.fn(),
    save: jest.fn(async (entity: unknown) => entity),
    create: jest.fn((entity: unknown) => entity),
    createQueryBuilder: jest.fn(),
  };
}

describe('QuotationsService (Bloque 3 - Pruebas Unitarias)', () => {
  let service: QuotationsService;
  let cotizacionRepo: Record<string, jest.Mock>;
  let solicitudRepo: Record<string, jest.Mock>;
  let perfilRepo: Record<string, jest.Mock>;
  let incrementoRepo: Record<string, jest.Mock>;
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
    incrementoRepo = {
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((data: Record<string, unknown>) => data),
      save: jest.fn((data: unknown) => Promise.resolve(data)),
      createQueryBuilder: jest.fn(),
    };
    dataSource = {
      transaction: jest.fn(),
    };

    service = new QuotationsService(
      cotizacionRepo as never,
      solicitudRepo as never,
      perfilRepo as never,
      incrementoRepo as never,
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

describe('QuotationsService - Incrementos de precio (CU-03)', () => {
  let service: QuotationsService;

  let cotizacionRepo: ReturnType<typeof crearRepo>;
  let solicitudRepo: ReturnType<typeof crearRepo>;
  let perfilRepo: ReturnType<typeof crearRepo>;
  let incrementoRepo: ReturnType<typeof crearRepo>;

  let cotizacionMgrRepo: ReturnType<typeof crearRepo>;
  let incrementoMgrRepo: ReturnType<typeof crearRepo>;
  let solicitudMgrRepo: ReturnType<typeof crearRepo>;
  let historialMgrRepo: ReturnType<typeof crearRepo>;
  let auditoriaMgrRepo: ReturnType<typeof crearRepo>;
  let notificacionMgrRepo: ReturnType<typeof crearRepo>;
  let servicioMgrRepo: ReturnType<typeof crearRepo>;

  let dataSource: { transaction: jest.Mock };
  let manager: {
    getRepository: jest.Mock;
    save: jest.Mock;
    create: jest.Mock;
  };

  const cotizacionAceptada = {
    idCotizacion: 'cotizacion-1',
    estado: 'ACEPTADA',
    precioTotal: '100.00',
    precioManoObra: '80.00',
    precioMateriales: '20.00',
    solicitud: {
      idSolicitud: 'solicitud-1',
      cliente: { idUsuario: 'cliente-1' },
    },
    perfil: {
      idPerfil: 'perfil-1',
      usuario: { idUsuario: 'usuario-trabajador' },
    },
  };

  const incrementoPendiente = {
    idIncremento: 'incremento-1',
    estado: 'PENDIENTE',
    precioAnterior: '100.00',
    montoIncremento: '50.00',
    precioNuevo: '150.00',
    motivo: 'Materiales adicionales',
    conceptosAdicionales: null,
    fechaSolicitud: new Date(),
    fechaRespuesta: null,
    usuarioDecision: null,
    cotizacion: cotizacionAceptada,
  };

  beforeEach(() => {
    cotizacionRepo = crearRepo();
    solicitudRepo = crearRepo();
    perfilRepo = crearRepo();
    incrementoRepo = crearRepo();

    cotizacionMgrRepo = crearRepo();
    incrementoMgrRepo = crearRepo();
    solicitudMgrRepo = crearRepo();
    historialMgrRepo = crearRepo();
    auditoriaMgrRepo = crearRepo();
    notificacionMgrRepo = crearRepo();
    servicioMgrRepo = crearRepo();

    manager = {
      getRepository: jest.fn((entity: unknown) => {
        if (entity === Cotizacion) return cotizacionMgrRepo;
        if (entity === IncrementoCotizacion) return incrementoMgrRepo;
        if (entity === SolicitudServicio) return solicitudMgrRepo;
        if (entity === HistorialSolicitud) return historialMgrRepo;
        if (entity === RegistroAuditoria) return auditoriaMgrRepo;
        if (entity === Notificacion) return notificacionMgrRepo;
        if (entity === ServicioProgramado) return servicioMgrRepo;
        throw new Error('Repositorio no mockeado');
      }),
      save: jest.fn(async (_entity: unknown, value: unknown) => value),
      create: jest.fn((_entity: unknown, value: unknown) => value),
    };

    dataSource = {
      transaction: jest.fn(async (cb: (m: EntityManager) => unknown) =>
        cb(manager as unknown as EntityManager),
      ),
    };

    service = new QuotationsService(
      cotizacionRepo as never,
      solicitudRepo as never,
      perfilRepo as never,
      incrementoRepo as never,
      dataSource as unknown as DataSource,
    );
  });

  it('rechaza solicitar incremento sobre una cotización inexistente', async () => {
    cotizacionRepo.findOne.mockResolvedValue(null);

    await expect(
      service.crearIncremento(crearUsuario(), 'no-existe', {
        montoIncremento: 10,
        motivo: 'Motivo válido',
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('rechaza solicitar incremento sobre una cotización no aceptada', async () => {
    cotizacionRepo.findOne.mockResolvedValue({
      ...cotizacionAceptada,
      estado: 'ENVIADA',
    });

    await expect(
      service.crearIncremento(crearUsuario(), 'cotizacion-1', {
        montoIncremento: 10,
        motivo: 'Motivo válido',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rechaza un monto de incremento no positivo', async () => {
    cotizacionRepo.findOne.mockResolvedValue(cotizacionAceptada);

    await expect(
      service.crearIncremento(crearUsuario(), 'cotizacion-1', {
        montoIncremento: 0,
        motivo: 'Motivo válido',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rechaza un trabajador que no es dueño de la cotización', async () => {
    cotizacionRepo.findOne.mockResolvedValue(cotizacionAceptada);

    await expect(
      service.crearIncremento(
        crearUsuario({ idUsuario: 'otro-trabajador' }),
        'cotizacion-1',
        { montoIncremento: 10, motivo: 'Motivo válido' },
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('impide un segundo incremento PENDIENTE en la misma cotización', async () => {
    cotizacionRepo.findOne.mockResolvedValue(cotizacionAceptada);
    cotizacionMgrRepo.findOne.mockResolvedValue(cotizacionAceptada);
    incrementoMgrRepo.findOne.mockResolvedValue(incrementoPendiente);

    await expect(
      service.crearIncremento(crearUsuario(), 'cotizacion-1', {
        montoIncremento: 25,
        motivo: 'Otro motivo válido',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('registra el incremento con precio anterior, monto, precio nuevo y auditoría/notificación', async () => {
    cotizacionRepo.findOne.mockResolvedValue(cotizacionAceptada);
    cotizacionMgrRepo.findOne.mockResolvedValue(cotizacionAceptada);
    incrementoMgrRepo.findOne.mockResolvedValue(null);
    incrementoMgrRepo.save.mockImplementation(async (entity: unknown) => ({
      ...(entity as object),
      idIncremento: 'incremento-nuevo',
    }));
    incrementoRepo.findOne.mockResolvedValue({
      ...incrementoPendiente,
      idIncremento: 'incremento-nuevo',
    });

    const resultado = await service.crearIncremento(
      crearUsuario(),
      'cotizacion-1',
      { montoIncremento: 50, motivo: 'Materiales adicionales' },
    );

    expect(incrementoMgrRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        precioAnterior: '100.00',
        montoIncremento: '50.00',
        precioNuevo: '150.00',
        estado: 'PENDIENTE',
        motivo: 'Materiales adicionales',
      }),
    );
    expect(historialMgrRepo.save).toHaveBeenCalled();
    expect(auditoriaMgrRepo.save).toHaveBeenCalled();
    expect(notificacionMgrRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({
        usuario: { idUsuario: 'cliente-1' },
        tipo: 'INCREMENTO_COTIZACION',
        titulo: 'Nuevo incremento de precio solicitado',
        mensaje: expect.stringContaining('Bs 150.00'),
        entidadRelacionada: 'COTIZACION',
        idEntidadRelacionada: 'cotizacion-1',
        leida: false,
      }),
    );
    expect(resultado).toMatchObject({
      idIncremento: 'incremento-nuevo',
      precioNuevo: 150,
      estado: 'PENDIENTE',
    });
  });

  it('impide que un cliente responda un incremento de otro cliente', async () => {
    incrementoRepo.findOne.mockResolvedValue(incrementoPendiente);

    await expect(
      service.responderIncremento(
        crearUsuario({
          idUsuario: 'cliente-intruso',
          rolActivo: Rol.CLIENTE,
        }),
        'incremento-1',
        { decision: 'APROBADO' },
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('al aprobar actualiza precioTotal de la cotización y precioAcordado del servicio', async () => {
    incrementoRepo.findOne
      .mockResolvedValueOnce(incrementoPendiente)
      .mockResolvedValueOnce({
        ...incrementoPendiente,
        estado: 'APROBADO',
      });

    incrementoMgrRepo.findOne.mockResolvedValue({ ...incrementoPendiente });
    incrementoMgrRepo.save.mockImplementation(async (entity: unknown) => entity);
    cotizacionMgrRepo.findOne.mockResolvedValue({ ...cotizacionAceptada });
    const cotizacionesGuardadas: Array<Record<string, unknown>> = [];
    cotizacionMgrRepo.save.mockImplementation(
      async (entity: Record<string, unknown>) => {
        cotizacionesGuardadas.push(entity);
        return entity;
      },
    );
    servicioMgrRepo.findOne.mockResolvedValue({ precioAcordado: '100.00' });
    servicioMgrRepo.save.mockImplementation(async (entity: unknown) => entity);

    await service.responderIncremento(
      crearUsuario({ idUsuario: 'cliente-1', rolActivo: Rol.CLIENTE }),
      'incremento-1',
      { decision: 'APROBADO' },
    );

    expect(cotizacionMgrRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({
        precioTotal: '150.00',
        precioManoObra: '130.00',
      }),
    );

    // Se conserva la invariante del CHECK de la base de datos.
    const cotizacionGuardada = cotizacionesGuardadas[0];
    expect(Number(cotizacionGuardada.precioTotal)).toBeCloseTo(
      Number(cotizacionGuardada.precioManoObra) +
        Number(cotizacionGuardada.precioMateriales),
      2,
    );

    expect(servicioMgrRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({ precioAcordado: '150.00' }),
    );
    expect(historialMgrRepo.save).toHaveBeenCalled();
    expect(auditoriaMgrRepo.save).toHaveBeenCalled();
    expect(notificacionMgrRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({
        usuario: { idUsuario: 'usuario-trabajador' },
        tipo: 'INCREMENTO_COTIZACION',
        titulo: 'Incremento de precio aprobado',
        entidadRelacionada: 'COTIZACION',
        idEntidadRelacionada: 'cotizacion-1',
        leida: false,
      }),
    );
  });

  it('rechaza aprobar si el precio de la cotización cambió desde la solicitud', async () => {
    incrementoRepo.findOne.mockResolvedValue(incrementoPendiente);
    incrementoMgrRepo.findOne.mockResolvedValue({ ...incrementoPendiente });
    incrementoMgrRepo.save.mockImplementation(async (entity: unknown) => entity);
    cotizacionMgrRepo.findOne.mockResolvedValue({
      ...cotizacionAceptada,
      precioTotal: '120.00',
      precioManoObra: '100.00',
    });

    await expect(
      service.responderIncremento(
        crearUsuario({ idUsuario: 'cliente-1', rolActivo: Rol.CLIENTE }),
        'incremento-1',
        { decision: 'APROBADO' },
      ),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(cotizacionMgrRepo.save).not.toHaveBeenCalled();
    expect(servicioMgrRepo.save).not.toHaveBeenCalled();
  });

  it('al rechazar no modifica el precio de la cotización ni del servicio', async () => {
    incrementoRepo.findOne
      .mockResolvedValueOnce(incrementoPendiente)
      .mockResolvedValueOnce({
        ...incrementoPendiente,
        estado: 'RECHAZADO',
      });

    incrementoMgrRepo.findOne.mockResolvedValue({ ...incrementoPendiente });
    incrementoMgrRepo.save.mockImplementation(async (entity: unknown) => entity);

    const resultado = await service.responderIncremento(
      crearUsuario({ idUsuario: 'cliente-1', rolActivo: Rol.CLIENTE }),
      'incremento-1',
      { decision: 'RECHAZADO' },
    );

    expect(cotizacionMgrRepo.save).not.toHaveBeenCalled();
    expect(servicioMgrRepo.save).not.toHaveBeenCalled();
    expect(resultado).toMatchObject({ estado: 'RECHAZADO' });
    expect(notificacionMgrRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({
        tipo: 'INCREMENTO_COTIZACION',
        titulo: 'Incremento de precio rechazado',
        mensaje: expect.stringContaining('no cambia'),
      }),
    );
  });

  it('CU-02: aceptar una cotización la deja ACEPTADA y contrata la solicitud', async () => {
    const cotizacionEnviada = { ...cotizacionAceptada, estado: 'ENVIADA' };

    cotizacionRepo.findOne.mockResolvedValue(cotizacionEnviada);
    cotizacionMgrRepo.findOne.mockResolvedValue({ ...cotizacionEnviada });
    cotizacionMgrRepo.createQueryBuilder.mockReturnValue({
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getOne: jest.fn().mockResolvedValue(null),
    });
    cotizacionMgrRepo.save.mockImplementation(async (entity: unknown) => entity);
    solicitudMgrRepo.findOne.mockResolvedValue({
      idSolicitud: 'solicitud-1',
      estado: 'ACTIVA',
    });
    solicitudMgrRepo.save.mockImplementation(async (entity: unknown) => entity);

    const resultado = await service.responderCotizacion(
      crearUsuario({ idUsuario: 'cliente-1', rolActivo: Rol.CLIENTE }),
      'cotizacion-1',
      { decision: 'ACEPTADA' },
    );

    expect(resultado.estado).toBe('ACEPTADA');
    expect(solicitudMgrRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({ estado: 'CONTRATADA' }),
    );
    expect(manager.save).toHaveBeenCalledWith(
      Cotizacion,
      expect.objectContaining({ estado: 'ACEPTADA' }),
    );
    expect(manager.save).toHaveBeenCalledWith(
      HistorialSolicitud,
      expect.objectContaining({ tipoEvento: 'SOLICITUD_CONTRATADA' }),
    );
    expect(auditoriaMgrRepo.save).toHaveBeenCalled();
    expect(notificacionMgrRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({ tipo: 'COTIZACION' }),
    );
  });

  it('CU-02: solo el cliente dueño puede responder la cotización', async () => {
    cotizacionRepo.findOne.mockResolvedValue({
      ...cotizacionAceptada,
      estado: 'ENVIADA',
    });

    await expect(
      service.responderCotizacion(
        crearUsuario({ idUsuario: 'otro-cliente', rolActivo: Rol.CLIENTE }),
        'cotizacion-1',
        { decision: 'ACEPTADA' },
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('CU-02: impide que el mismo trabajador envíe dos cotizaciones pendientes', async () => {
    perfilRepo.findOne.mockResolvedValue({
      idPerfil: 'perfil-1',
      estadoValidacion: 'APROBADO',
      usuario: { idUsuario: 'usuario-trabajador' },
    });
    solicitudRepo.findOne.mockResolvedValue({
      idSolicitud: 'solicitud-1',
      estado: 'ACTIVA',
      fechaVencimiento: null,
      cliente: { idUsuario: 'cliente-1' },
    });
    cotizacionRepo.findOne.mockResolvedValue({
      idCotizacion: 'cotizacion-1',
      estado: 'ENVIADA',
    });

    await expect(
      service.crearCotizacion(crearUsuario(), {
        idSolicitud: 'solicitud-1',
        precioManoObra: 80,
        precioMateriales: 20,
        alcance: 'Instalación completa del servicio',
      }),
    ).rejects.toThrow(/cotización pendiente/i);

    expect(dataSource.transaction).not.toHaveBeenCalled();
  });

  it('CU-02: rechazar una cotización no contrata la solicitud', async () => {
    const cotizacionEnviada = { ...cotizacionAceptada, estado: 'ENVIADA' };

    cotizacionRepo.findOne.mockResolvedValue(cotizacionEnviada);
    cotizacionMgrRepo.findOne.mockResolvedValue({ ...cotizacionEnviada });
    cotizacionMgrRepo.save.mockImplementation(async (entity: unknown) => entity);

    const resultado = await service.responderCotizacion(
      crearUsuario({ idUsuario: 'cliente-1', rolActivo: Rol.CLIENTE }),
      'cotizacion-1',
      { decision: 'RECHAZADA' },
    );

    expect(resultado.estado).toBe('RECHAZADA');
    expect(solicitudMgrRepo.save).not.toHaveBeenCalled();
    expect(manager.save).toHaveBeenCalledWith(
      HistorialSolicitud,
      expect.objectContaining({ tipoEvento: 'COTIZACION_RECHAZADA' }),
    );
    expect(notificacionMgrRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({ tipo: 'COTIZACION' }),
    );
  });

  it('CU-02: no permite responder dos veces la misma cotización', async () => {
    cotizacionRepo.findOne.mockResolvedValue({
      ...cotizacionAceptada,
      estado: 'RECHAZADA',
    });

    await expect(
      service.responderCotizacion(
        crearUsuario({ idUsuario: 'cliente-1', rolActivo: Rol.CLIENTE }),
        'cotizacion-1',
        { decision: 'ACEPTADA' },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(dataSource.transaction).not.toHaveBeenCalled();
  });

  it('un cliente ajeno no puede listar los incrementos de la solicitud', async () => {
    solicitudRepo.findOne.mockResolvedValue({
      idSolicitud: 'solicitud-1',
      cliente: { idUsuario: 'cliente-1' },
    });
    perfilRepo.findOne.mockResolvedValue(null);

    await expect(
      service.listarIncrementos(
        crearUsuario({ idUsuario: 'otro-cliente', rolActivo: Rol.CLIENTE }),
        'solicitud-1',
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('un trabajador solo lista los incrementos de sus propias cotizaciones', async () => {
    solicitudRepo.findOne.mockResolvedValue({
      idSolicitud: 'solicitud-1',
      cliente: { idUsuario: 'cliente-1' },
    });
    perfilRepo.findOne.mockResolvedValue({ idPerfil: 'perfil-1' });

    const qb = {
      innerJoinAndSelect: jest.fn().mockReturnThis(),
      leftJoinAndSelect: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      getMany: jest.fn().mockResolvedValue([]),
    };
    incrementoRepo.createQueryBuilder.mockReturnValue(qb);

    await service.listarIncrementos(
      crearUsuario({
        idUsuario: 'usuario-trabajador',
        rolActivo: Rol.TRABAJADOR,
      }),
      'solicitud-1',
    );

    expect(qb.andWhere).toHaveBeenCalledWith('perfil.id_perfil = :idPerfil', {
      idPerfil: 'perfil-1',
    });
  });
});