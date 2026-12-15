jest.mock('@nestjs/typeorm', () => ({
  InjectRepository: () => () => undefined,
}));

import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import { Rol } from '../common/enums/rol.enum';
import { Usuario } from '../entities/usuario.entity';
import { NotificationsService } from '../notifications/notifications.service';
import {
  ADVERTENCIA_WHATSAPP,
  ESTADO_SOLICITUD,
} from './requests.constants';
import { RequestsService } from './requests.service';

function crearUsuarioMock(parcial: Partial<Usuario>): Usuario {
  return {
    idUsuario: '11111111-1111-4111-8111-111111111111',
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
  };
}

describe('RequestsService (Bloque 3)', () => {
  let service: RequestsService;
  let solicitudRepo: Record<string, jest.Mock>;
  let categoriaRepo: Record<string, jest.Mock>;
  let zonaRepo: Record<string, jest.Mock>;
  let perfilRepo: Record<string, jest.Mock>;
  let programacionRepo: Record<string, jest.Mock>;
  let historialRepo: Record<string, jest.Mock>;
  let cotizacionRepo: Record<string, jest.Mock>;
  let auditService: { registrarEvento: jest.Mock };
  let notificationsService: {
    crearNotificacion: jest.Mock;
    crearNotificacionesMasivas: jest.Mock;
  };
  let dataSource: Partial<DataSource>;

  beforeEach(() => {
    solicitudRepo = {
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn(),
      count: jest.fn().mockResolvedValue(0),
      save: jest.fn((entity: unknown) => Promise.resolve(entity)),
      createQueryBuilder: jest.fn(),
    };
    categoriaRepo = { find: jest.fn(), findOne: jest.fn() };
    zonaRepo = { find: jest.fn(), findOne: jest.fn() };
    perfilRepo = { findOne: jest.fn(), createQueryBuilder: jest.fn() };
    programacionRepo = { find: jest.fn(), findOne: jest.fn().mockResolvedValue(null) };
    historialRepo = {
      find: jest.fn().mockResolvedValue([]),
      create: jest.fn((entity: unknown) => entity),
      save: jest.fn((entity: unknown) => Promise.resolve(entity)),
    };
    cotizacionRepo = {
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn().mockResolvedValue(null),
    };
    auditService = { registrarEvento: jest.fn().mockResolvedValue(undefined) };
    notificationsService = {
      crearNotificacion: jest.fn().mockResolvedValue({}),
      crearNotificacionesMasivas: jest.fn().mockResolvedValue(undefined),
    };
    dataSource = {
      transaction: jest.fn(),
    };

    service = new RequestsService(
      dataSource as DataSource,
      solicitudRepo as never,
      categoriaRepo as never,
      zonaRepo as never,
      perfilRepo as never,
      programacionRepo as never,
      historialRepo as never,
      cotizacionRepo as never,
      auditService as unknown as AuditService,
      notificationsService as unknown as NotificationsService,
    );
  });

  afterEach(() => {
    service.onModuleDestroy();
  });

  it('aplica RN-05: reduce prioridad tras 3 días sin respuesta y caduca a los 30 días', async () => {
    const ahora = Date.now();
    const hace4Dias = new Date(ahora - 4 * 24 * 60 * 60 * 1000);
    const en26Dias = new Date(ahora + 26 * 24 * 60 * 60 * 1000);
    const hace31Dias = new Date(ahora - 31 * 24 * 60 * 60 * 1000);
    const hace1Dia = new Date(ahora - 1 * 24 * 60 * 60 * 1000);

    const cliente = crearUsuarioMock({});

    const solicitud3Dias = {
      idSolicitud: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      estado: ESTADO_SOLICITUD.ACTIVA,
      fechaPublicacion: hace4Dias,
      fechaVencimiento: en26Dias,
      cliente,
      categoria: { idCategoria: 1, nombre: 'Plomería' },
    };

    const solicitud30Dias = {
      idSolicitud: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      estado: ESTADO_SOLICITUD.PRIORIDAD_REDUCIDA,
      fechaPublicacion: hace31Dias,
      fechaVencimiento: hace1Dia,
      cliente,
      categoria: { idCategoria: 2, nombre: 'Electricidad' },
    };

    solicitudRepo.find.mockResolvedValue([solicitud3Dias, solicitud30Dias]);

    const resultado = await service.evaluarVigenciaSolicitudes(true);

    expect(resultado.evaluadas).toBe(2);
    expect(resultado.pasadasAPrioridadReducida).toBe(1);
    expect(resultado.pasadasAVencida).toBe(1);
    expect(solicitud3Dias.estado).toBe(ESTADO_SOLICITUD.PRIORIDAD_REDUCIDA);
    expect(solicitud30Dias.estado).toBe(ESTADO_SOLICITUD.VENCIDA);
    expect(notificationsService.crearNotificacion).toHaveBeenCalledTimes(2);
    expect(auditService.registrarEvento).toHaveBeenCalledTimes(2);
  });

  it('impide cancelar una solicitud ajena (CU-14) devolviendo 403 Forbidden', async () => {
    solicitudRepo.find.mockResolvedValue([]);
    solicitudRepo.findOne.mockResolvedValue({
      idSolicitud: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      estado: ESTADO_SOLICITUD.ACTIVA,
      cliente: crearUsuarioMock({ idUsuario: 'otro-usuario-id' }),
    });

    const cliente = crearUsuarioMock({ idUsuario: 'mi-usuario-id' });

    await expect(
      service.cancelarSolicitud(
        cliente,
        'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
        {},
      ),
    ).rejects.toThrow(ForbiddenException);
  });

  it('impide cancelar por CU-14 si el servicio ya fue programado y remite a CU-17', async () => {
    const cliente = crearUsuarioMock({ idUsuario: 'mi-usuario-id' });
    solicitudRepo.find.mockResolvedValue([]);
    solicitudRepo.findOne.mockResolvedValue({
      idSolicitud: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
      estado: ESTADO_SOLICITUD.PROGRAMADA,
      cliente,
    });

    await expect(
      service.cancelarSolicitud(
        cliente,
        'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
        { motivo: 'Cambio de planes' },
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('notifica masivamente a trabajadores cotizantes cuando el cliente modifica una solicitud (CU-14 A4)', async () => {
    const cliente = crearUsuarioMock({ idUsuario: 'cliente-1' });
    const idSolicitud = '99999999-9999-4999-8999-999999999999';
    const solicitudActual = {
      idSolicitud,
      estado: ESTADO_SOLICITUD.EN_COTIZACION,
      descripcion: 'Fuga original en cocina',
      ubicacionGeneral: 'Cala Cala',
      fechaPreferida: null,
      fechaPublicacion: new Date(),
      fechaVencimiento: new Date(Date.now() + 20 * 86400000),
      cliente,
      categoria: { idCategoria: 1, nombre: 'Plomería' },
      zona: { idZona: 1, nombre: 'Cercado - Norte' },
      fotografias: [],
    };

    solicitudRepo.findOne.mockResolvedValue(solicitudActual);

    const managerMock = {
      getRepository: jest.fn((entity: { name?: string }) => {
        if (entity?.name === 'SolicitudServicio') {
          return { save: jest.fn((s: unknown) => Promise.resolve(s)) };
        }
        return {
          create: jest.fn((e: unknown) => e),
          save: jest.fn((e: unknown) => Promise.resolve(e)),
          delete: jest.fn().mockResolvedValue(undefined),
        };
      }),
    };
    (dataSource.transaction as jest.Mock).mockImplementation(
      async (cb: (m: unknown) => Promise<unknown>) => cb(managerMock),
    );

    cotizacionRepo.find.mockResolvedValue([
      {
        idCotizacion: 'cot-1',
        estado: 'ENVIADA',
        perfil: { usuario: { idUsuario: 'trabajador-1' } },
      },
      {
        idCotizacion: 'cot-2',
        estado: 'ENVIADA',
        perfil: { usuario: { idUsuario: 'trabajador-2' } },
      },
      {
        idCotizacion: 'cot-dup',
        estado: 'ENVIADA',
        perfil: { usuario: { idUsuario: 'trabajador-1' } },
      },
    ]);

    const detalle = await service.modificarSolicitud(cliente, idSolicitud, {
      descripcion: 'Fuga urgente en tubería principal de cocina y cambio de sifón',
    });

    expect(detalle.descripcion).toContain('cambio de sifón');
    expect(cotizacionRepo.find).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { solicitud: { idSolicitud }, estado: 'ENVIADA' },
      }),
    );
    expect(notificationsService.crearNotificacionesMasivas).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({
          idUsuario: 'trabajador-1',
          tipo: 'SOLICITUD_MODIFICADA',
          entidadRelacionada: 'solicitudes_servicio',
          idEntidadRelacionada: idSolicitud,
        }),
        expect.objectContaining({
          idUsuario: 'trabajador-2',
          tipo: 'SOLICITUD_MODIFICADA',
        }),
      ]),
    );
    expect(
      (notificationsService.crearNotificacionesMasivas.mock.calls[0][0] as unknown[]).length,
    ).toBe(2);
    expect(notificationsService.crearNotificacion).toHaveBeenCalledWith(
      expect.objectContaining({
        idUsuario: 'cliente-1',
        tipo: 'SOLICITUD_MODIFICADA',
      }),
    );
  });

  it('calcula el resumen administrativo de vigencia y próximas solicitudes a vencer (RF-09)', async () => {
    const ahora = Date.now();
    const cliente = crearUsuarioMock({});

    solicitudRepo.find.mockResolvedValue([
      {
        idSolicitud: '11111111-aaaa-4aaa-8aaa-111111111111',
        estado: ESTADO_SOLICITUD.ACTIVA,
        fechaPublicacion: new Date(ahora - 5 * 86400000),
        fechaVencimiento: new Date(ahora + 25 * 86400000),
        cliente,
        categoria: { idCategoria: 1, nombre: 'Plomería' },
        zona: { idZona: 1, nombre: 'Cercado - Norte' },
      },
      {
        idSolicitud: '22222222-aaaa-4aaa-8aaa-222222222222',
        estado: ESTADO_SOLICITUD.PRIORIDAD_REDUCIDA,
        fechaPublicacion: new Date(ahora - 28 * 86400000),
        fechaVencimiento: new Date(ahora + 2 * 86400000),
        cliente,
        categoria: { idCategoria: 2, nombre: 'Electricidad' },
        zona: { idZona: 2, nombre: 'Cercado - Centro' },
      },
      {
        idSolicitud: '33333333-aaaa-4aaa-8aaa-333333333333',
        estado: ESTADO_SOLICITUD.EN_COTIZACION,
        fechaPublicacion: new Date(ahora - 31 * 86400000),
        fechaVencimiento: new Date(ahora - 1 * 86400000),
        cliente,
        categoria: { idCategoria: 3, nombre: 'Albañilería' },
        zona: { idZona: 3, nombre: 'Cercado - Sur' },
      },
    ]);
    solicitudRepo.count.mockResolvedValue(4);

    const resumen = await service.obtenerResumenVigencia();

    expect(resumen.totales).toEqual({
      activas: 1,
      enCotizacion: 1,
      prioridadReducida: 1,
      vencidas: 4,
      pendientesPerdidaPrioridad: 1,
      pendientesCaducidad: 1,
    });
    expect(resumen.reglas.diasPerdidaPrioridad).toBe(3);
    expect(resumen.reglas.diasCaducidadMaxima).toBe(30);
    expect(resumen.proximasAVencer).toHaveLength(3);
    expect(resumen.proximasAVencer[0].listaParaCaducar).toBe(true);
    expect(resumen.proximasAVencer[2].superoLimitePrioridad).toBe(true);
  });

  it('rechaza fechas preferidas anteriores a hoy al crear solicitud (CU-01)', async () => {
    const cliente = crearUsuarioMock({});

    await expect(
      service.crearSolicitud(cliente, {
        idCategoria: 1,
        idZona: 1,
        descripcion: 'Reparar fuga urgente en grifería del baño',
        ubicacionGeneral: 'Barrio Cala Cala',
        fechaPreferida: '2020-01-01',
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('bloquea enlace WhatsApp si el trabajador no está aprobado (CU-25 / RNF-09)', async () => {
    const trabajador = crearUsuarioMock({
      idUsuario: 'trabajador-1',
      rolActivo: Rol.TRABAJADOR,
      roles: [Rol.CLIENTE, Rol.TRABAJADOR],
    });

    solicitudRepo.find.mockResolvedValue([]);
    solicitudRepo.findOne.mockResolvedValue({
      idSolicitud: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
      estado: ESTADO_SOLICITUD.ACTIVA,
      cliente: crearUsuarioMock({ idUsuario: 'cliente-1', telefono: '71234567' }),
      categoria: { idCategoria: 1, nombre: 'Plomería' },
      zona: { idZona: 1, nombre: 'Cercado - Norte' },
    });
    programacionRepo.findOne.mockResolvedValue(null);
    perfilRepo.findOne.mockResolvedValue({
      idPerfil: 'perfil-1',
      estadoValidacion: 'PENDIENTE',
    });

    await expect(
      service.generarEnlaceWhatsapp(
        trabajador,
        'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
      ),
    ).rejects.toThrow(ForbiddenException);
  });

  it('genera enlace dinámico a WhatsApp con prefijo 591 y advertencia de canal externo para trabajador aprobado', async () => {
    const trabajador = crearUsuarioMock({
      idUsuario: 'trabajador-1',
      rolActivo: Rol.TRABAJADOR,
      roles: [Rol.CLIENTE, Rol.TRABAJADOR],
    });

    solicitudRepo.find.mockResolvedValue([]);
    solicitudRepo.findOne.mockResolvedValue({
      idSolicitud: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
      estado: ESTADO_SOLICITUD.ACTIVA,
      cliente: crearUsuarioMock({
        idUsuario: 'cliente-1',
        nombres: 'Carlos',
        apellidos: 'Gómez',
        telefono: '71234567',
      }),
      categoria: { idCategoria: 1, nombre: 'Plomería' },
      zona: { idZona: 1, nombre: 'Cercado - Norte' },
    });
    programacionRepo.findOne.mockResolvedValue(null);
    perfilRepo.findOne.mockResolvedValue({
      idPerfil: 'perfil-1',
      estadoValidacion: 'APROBADO',
    });

    const enlace = await service.generarEnlaceWhatsapp(
      trabajador,
      'ffffffff-ffff-4fff-8fff-ffffffffffff',
    );

    expect(enlace.url).toContain('https://wa.me/59171234567?text=');
    expect(enlace.destinatarioNombre).toBe('Carlos G.');
    expect(enlace.advertencia).toBe(ADVERTENCIA_WHATSAPP);
    expect(enlace.canalExterno).toBe(true);
  });

  it('prioriza solicitudes ACTIVA y coincidencias de especialidad/zona en el buscador del trabajador (CU-13 / HU-F05)', async () => {
    const trabajador = crearUsuarioMock({
      idUsuario: 'trabajador-1',
      rolActivo: Rol.TRABAJADOR,
      roles: [Rol.CLIENTE, Rol.TRABAJADOR],
    });

    solicitudRepo.find.mockResolvedValue([]);
    perfilRepo.findOne.mockResolvedValue({
      idPerfil: 'perfil-1',
      estadoValidacion: 'APROBADO',
      servicios: [{ categoria: { idCategoria: 1, nombre: 'Plomería' } }],
      zonas: [{ idZona: 1, nombre: 'Cercado - Norte' }],
    });

    const ahora = new Date();
    const cliente = crearUsuarioMock({
      idUsuario: 'cliente-2',
      nombres: 'María',
      apellidos: 'López',
      correo: 'privado@correo.bo',
      telefono: '79998888',
    });

    const solPrioridadReducida = {
      idSolicitud: '11111111-aaaa-4aaa-8aaa-111111111111',
      estado: ESTADO_SOLICITUD.PRIORIDAD_REDUCIDA,
      categoria: { idCategoria: 1, nombre: 'Plomería' },
      zona: { idZona: 1, nombre: 'Cercado - Norte' },
      descripcion: 'Fuga antigua',
      ubicacionGeneral: 'Cala Cala',
      fechaPreferida: null,
      fechaPublicacion: ahora,
      fechaVencimiento: new Date(ahora.getTime() + 25 * 86400000),
      cliente,
      fotografias: [],
    };

    const solActivaSinCoincidencia = {
      idSolicitud: '22222222-aaaa-4aaa-8aaa-222222222222',
      estado: ESTADO_SOLICITUD.ACTIVA,
      categoria: { idCategoria: 2, nombre: 'Electricidad' },
      zona: { idZona: 3, nombre: 'Cercado - Sur' },
      descripcion: 'Cambio de foco',
      ubicacionGeneral: 'Zona Sur',
      fechaPreferida: null,
      fechaPublicacion: ahora,
      fechaVencimiento: new Date(ahora.getTime() + 30 * 86400000),
      cliente,
      fotografias: [],
    };

    const solActivaCoincideTodo = {
      idSolicitud: '33333333-aaaa-4aaa-8aaa-333333333333',
      estado: ESTADO_SOLICITUD.ACTIVA,
      categoria: { idCategoria: 1, nombre: 'Plomería' },
      zona: { idZona: 1, nombre: 'Cercado - Norte' },
      descripcion: 'Tubería rota en baño',
      ubicacionGeneral: 'Cala Cala',
      fechaPreferida: null,
      fechaPublicacion: ahora,
      fechaVencimiento: new Date(ahora.getTime() + 30 * 86400000),
      cliente,
      fotografias: [],
    };

    const qb = {
      leftJoinAndSelect: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      addOrderBy: jest.fn().mockReturnThis(),
      getMany: jest
        .fn()
        .mockResolvedValue([
          solPrioridadReducida,
          solActivaSinCoincidencia,
          solActivaCoincideTodo,
        ]),
    };
    solicitudRepo.createQueryBuilder.mockReturnValue(qb);

    const resultado = await service.buscarParaTrabajador(trabajador, {});

    expect(resultado.total).toBe(3);
    expect(resultado.solicitudes[0].idSolicitud).toBe(
      solActivaCoincideTodo.idSolicitud,
    );
    expect(resultado.solicitudes[0].coincideEspecialidad).toBe(true);
    expect(resultado.solicitudes[0].coincideZona).toBe(true);
    expect(resultado.solicitudes[1].idSolicitud).toBe(
      solActivaSinCoincidencia.idSolicitud,
    );
    expect(resultado.solicitudes[2].idSolicitud).toBe(
      solPrioridadReducida.idSolicitud,
    );

    const serializado = JSON.stringify(resultado);
    expect(serializado).not.toContain('privado@correo.bo');
    expect(serializado).not.toContain('79998888');
  });

  it('devuelve hayDatos=false con 24 horas en cero cuando no hay solicitudes', async () => {
    const qb = {
      select: jest.fn().mockReturnThis(),
      addSelect: jest.fn().mockReturnThis(),
      groupBy: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      getRawMany: jest.fn().mockResolvedValue([]),
    };
    solicitudRepo.createQueryBuilder.mockReturnValue(qb);

    const resultado = await service.obtenerHorarioMayorDemanda();

    expect(resultado.hayDatos).toBe(false);
    expect(resultado.horaPico).toBeNull();
    expect(resultado.intervalo).toBeNull();
    expect(resultado.totalSolicitudes).toBe(0);
    expect(resultado.distribucion).toHaveLength(24);
    expect(resultado.distribucion.every((item) => item.cantidad === 0)).toBe(true);
  });

  it('elige la hora más temprana cuando hay empate en el pico', async () => {
    const qb = {
      select: jest.fn().mockReturnThis(),
      addSelect: jest.fn().mockReturnThis(),
      groupBy: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      getRawMany: jest.fn().mockResolvedValue([
        { hora: 20, cantidad: 3 },
        { hora: 14, cantidad: 3 },
        { hora: 9, cantidad: 1 },
      ]),
    };
    solicitudRepo.createQueryBuilder.mockReturnValue(qb);

    const resultado = await service.obtenerHorarioMayorDemanda();

    expect(resultado.hayDatos).toBe(true);
    expect(resultado.horaPico).toBe(14);
    expect(resultado.intervalo).toBe('14:00 - 15:00');
    expect(resultado.totalSolicitudes).toBe(7);
  });

  it('calcula la distribución por hora y formatea la hora 23 hasta medianoche', async () => {
    const qb = {
      select: jest.fn().mockReturnThis(),
      addSelect: jest.fn().mockReturnThis(),
      groupBy: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      getRawMany: jest.fn().mockResolvedValue([
        { hora: 23, cantidad: 2 },
        { hora: 9, cantidad: 1 },
      ]),
    };
    solicitudRepo.createQueryBuilder.mockReturnValue(qb);

    const resultado = await service.obtenerHorarioMayorDemanda();

    expect(resultado.hayDatos).toBe(true);
    expect(resultado.horaPico).toBe(23);
    expect(resultado.intervalo).toBe('23:00 - 00:00');
    expect(resultado.totalSolicitudes).toBe(3);
    expect(resultado.distribucion[23].cantidad).toBe(2);
    expect(resultado.distribucion[9].cantidad).toBe(1);
    expect(resultado.distribucion[0].cantidad).toBe(0);
  });
});
