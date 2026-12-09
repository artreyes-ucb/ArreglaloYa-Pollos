/**
 * Prueba de integración contra PostgreSQL real (base aislada).
 *
 * No se ejecuta por defecto: requiere RUN_DB_TESTS=1 y una base de datos con
 * las migraciones 001-008 aplicadas. Objetivo: verificar que, ante un conflicto
 * de agenda al aceptar una reprogramación, la transacción hace rollback y la
 * propuesta permanece en estado PENDIENTE.
 */
jest.mock('@nestjs/typeorm', () => ({
  InjectRepository: () => () => undefined,
  InjectDataSource: () => () => undefined,
}));

import { BadRequestException, ConflictException } from '@nestjs/common';
import { DataSource, Repository } from 'typeorm';import { Rol } from '../common/enums/rol.enum';
import { EstadoUsuario } from '../common/enums/estado-usuario.enum';
import { CategoriaServicio } from '../entities/categoria-servicio.entity';
import { Comision } from '../entities/comision.entity';
import { Cotizacion } from '../entities/cotizacion.entity';
import { DisponibilidadTrabajador } from '../entities/disponibilidad-trabajador.entity';
import { Evaluacion } from '../entities/evaluacion.entity';
import { FotografiaSolicitud } from '../entities/fotografia-solicitud.entity';
import { HistorialSolicitud } from '../entities/historial-solicitud.entity';
import { IncrementoCotizacion } from '../entities/incremento-cotizacion.entity';
import { Notificacion } from '../entities/notificacion.entity';
import { Pago } from '../entities/pago.entity';
import { PerfilTrabajador } from '../entities/perfil-trabajador.entity';
import { Reclamo } from '../entities/reclamo.entity';
import { Reembolso } from '../entities/reembolso.entity';
import { RegistroAuditoria } from '../entities/registro-auditoria.entity';
import { ReprogramacionVisita } from '../entities/reprogramacion-visita.entity';
import { ServicioProgramado } from '../entities/servicio-programado.entity';
import { ServicioTrabajador } from '../entities/servicio-trabajador.entity';
import { SolicitudServicio } from '../entities/solicitud-servicio.entity';
import { Usuario } from '../entities/usuario.entity';
import { VisitaPrevia } from '../entities/visita-previa.entity';
import { Zona } from '../entities/zona.entity';
import { VisitsService } from './visits.service';
import { diaSemanaLaboral } from './visits.utils';

const ejecutar = process.env.RUN_DB_TESTS === '1';
const describeIntegracion = ejecutar ? describe : describe.skip;

const FECHA = '2031-01-06';

describeIntegracion('VisitsService integración (PostgreSQL)', () => {
  jest.setTimeout(30000);

  let dataSource: DataSource;
  let service: VisitsService;
  let usuarioRepo: Repository<Usuario>;
  let perfilRepo: Repository<PerfilTrabajador>;
  let solicitudRepo: Repository<SolicitudServicio>;
  let visitaRepo: Repository<VisitaPrevia>;
  let reprogramacionRepo: Repository<ReprogramacionVisita>;
  let disponibilidadRepo: Repository<DisponibilidadTrabajador>;

  beforeAll(async () => {
    dataSource = new DataSource({
      type: 'postgres',
      host: process.env.TEST_DB_HOST ?? '127.0.0.1',
      port: Number(process.env.TEST_DB_PORT ?? '55432'),
      username: process.env.TEST_DB_USER ?? 'postgres',
      password: process.env.TEST_DB_PASSWORD ?? 'postgres',
      database: process.env.TEST_DB_NAME ?? 'arreglalo_ya_block4_it',
      entities: [
        Usuario,
        RegistroAuditoria,
        CategoriaServicio,
        Zona,
        PerfilTrabajador,
        ServicioTrabajador,
        DisponibilidadTrabajador,
        ServicioProgramado,
        SolicitudServicio,
        FotografiaSolicitud,
        HistorialSolicitud,
        Notificacion,
        Pago,
        Cotizacion,
        IncrementoCotizacion,
        VisitaPrevia,
        ReprogramacionVisita,
        Comision,
        Reembolso,
        Evaluacion,
        Reclamo,
      ],
      synchronize: false,
    });
    await dataSource.initialize();

    usuarioRepo = dataSource.getRepository(Usuario);
    perfilRepo = dataSource.getRepository(PerfilTrabajador);
    solicitudRepo = dataSource.getRepository(SolicitudServicio);
    visitaRepo = dataSource.getRepository(VisitaPrevia);
    reprogramacionRepo = dataSource.getRepository(ReprogramacionVisita);
    disponibilidadRepo = dataSource.getRepository(DisponibilidadTrabajador);

    service = new VisitsService(
      dataSource.getRepository(VisitaPrevia),
      dataSource.getRepository(SolicitudServicio),
      dataSource.getRepository(PerfilTrabajador),
      dataSource,
      dataSource.getRepository(Cotizacion),
    );
  });

  afterAll(async () => {
    if (dataSource?.isInitialized) await dataSource.destroy();
  });

  beforeEach(async () => {
    await dataSource.query(
      `TRUNCATE TABLE
         reprogramaciones_visita,
         visitas_previas,
         disponibilidad_trabajador,
         servicios_programados,
         historial_solicitud,
         registros_auditoria,
         notificaciones,
         cotizaciones,
         solicitudes_servicio,
         perfiles_trabajador,
         usuarios
       RESTART IDENTITY CASCADE`,
    );
  });

  async function sembrarEscenario() {
    const cliente = await usuarioRepo.save(
      usuarioRepo.create({
        nombres: 'Cliente',
        apellidos: 'Prueba',
        correo: `cliente-${Date.now()}@example.com`,
        telefono: '70000001',
        contrasenaHash: 'hash',
        roles: [Rol.CLIENTE],
        rolActivo: Rol.CLIENTE,
        estado: EstadoUsuario.ACTIVO,
      }),
    );

    const trabajador = await usuarioRepo.save(
      usuarioRepo.create({
        nombres: 'Trabajador',
        apellidos: 'Prueba',
        correo: `worker-${Date.now()}@example.com`,
        telefono: '70000002',
        contrasenaHash: 'hash',
        roles: [Rol.TRABAJADOR],
        rolActivo: Rol.TRABAJADOR,
        estado: EstadoUsuario.ACTIVO,
      }),
    );

    const perfil = await perfilRepo.save(
      perfilRepo.create({
        usuario: trabajador,
        estadoValidacion: 'APROBADO',
      }),
    );

    const solicitud = await solicitudRepo.save(
      solicitudRepo.create({
        cliente,
        descripcion: 'Solicitud de prueba',
        ubicacionGeneral: 'Ubicación de prueba',
        estado: 'ACTIVA',
      }),
    );

    await disponibilidadRepo.save(
      disponibilidadRepo.create({
        perfil,
        diaSemana: diaSemanaLaboral(FECHA),
        horaInicio: '00:00:00',
        horaFin: '23:59:59',
        disponible: true,
      }),
    );

    const visitaObjetivo = await visitaRepo.save(
      visitaRepo.create({
        solicitud,
        perfil,
        usuarioSolicitante: cliente,
        fechaPropuesta: FECHA,
        horaPropuesta: '10:00:00',
        horaFinPropuesta: '11:00:00',
        fechaConfirmada: FECHA,
        horaConfirmada: '10:00:00',
        horaFinConfirmada: '11:00:00',
        estado: 'ACEPTADA',
      }),
    );

    // Otra visita vigente del mismo trabajador que provocará el solape.
    await visitaRepo.save(
      visitaRepo.create({
        solicitud,
        perfil,
        usuarioSolicitante: cliente,
        fechaPropuesta: FECHA,
        horaPropuesta: '14:00:00',
        horaFinPropuesta: '15:00:00',
        fechaConfirmada: FECHA,
        horaConfirmada: '14:00:00',
        horaFinConfirmada: '15:00:00',
        estado: 'ACEPTADA',
      }),
    );

    const propuesta = await reprogramacionRepo.save(
      reprogramacionRepo.create({
        visita: visitaObjetivo,
        usuarioSolicitante: cliente,
        rolSolicitante: 'CLIENTE',
        fechaAnterior: FECHA,
        horaInicioAnterior: '10:00:00',
        horaFinAnterior: '11:00:00',
        fechaPropuesta: FECHA,
        horaInicioPropuesta: '14:30:00',
        horaFinPropuesta: '15:30:00',
        motivo: 'Cambio de horario',
        estado: 'PENDIENTE',
        usuarioRespuesta: null,
        fechaRespuesta: null,
        motivoRespuesta: null,
      }),
    );

    return { cliente, trabajador, perfil, solicitud, visitaObjetivo, propuesta };
  }

  it('deja la propuesta en PENDIENTE cuando el solape produce 409 (rollback real)', async () => {
    const { trabajador, visitaObjetivo, propuesta } = await sembrarEscenario();

    await expect(
      service.responderReprogramacion(
        trabajador,
        visitaObjetivo.idVisita,
        propuesta.idReprogramacion,
        { decision: 'ACEPTADA' },
      ),
    ).rejects.toBeInstanceOf(ConflictException);

    const propuestaDb = await reprogramacionRepo.findOne({
      where: { idReprogramacion: propuesta.idReprogramacion },
      relations: { usuarioRespuesta: true },
    });
    expect(propuestaDb?.estado).toBe('PENDIENTE');
    expect(propuestaDb?.usuarioRespuesta).toBeNull();
    expect(propuestaDb?.fechaRespuesta).toBeNull();

    const visitaDb = await visitaRepo.findOne({
      where: { idVisita: visitaObjetivo.idVisita },
    });
    expect(visitaDb?.estado).toBe('ACEPTADA');
    expect(visitaDb?.horaConfirmada).toBe('10:00:00');
  });

  it('no asigna trabajador al aceptar una propuesta si la visita no tiene perfil (D4)', async () => {
    const { cliente, trabajador, visitaObjetivo, propuesta } =
      await sembrarEscenario();

    // La visita queda sin trabajador asignado y la propuesta la hace el
    // trabajador, como podría ocurrir con datos legados o inconsistentes.
    await dataSource.query(
      'UPDATE visitas_previas SET id_perfil = NULL WHERE id_visita = $1',
      [visitaObjetivo.idVisita],
    );
    await dataSource.query(
      `UPDATE reprogramaciones_visita
          SET rol_solicitante = 'TRABAJADOR', id_usuario_solicitante = $2
        WHERE id_reprogramacion = $1`,
      [propuesta.idReprogramacion, trabajador.idUsuario],
    );

    await expect(
      service.responderReprogramacion(
        cliente,
        visitaObjetivo.idVisita,
        propuesta.idReprogramacion,
        { decision: 'ACEPTADA' },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    const propuestaDb = await reprogramacionRepo.findOne({
      where: { idReprogramacion: propuesta.idReprogramacion },
      relations: { usuarioRespuesta: true },
    });
    expect(propuestaDb?.estado).toBe('PENDIENTE');
    expect(propuestaDb?.usuarioRespuesta).toBeNull();

    const visitaDb = await visitaRepo.findOne({
      where: { idVisita: visitaObjetivo.idVisita },
      relations: { perfil: true },
    });
    expect(visitaDb?.perfil).toBeNull();
    expect(visitaDb?.horaConfirmada).toBe('10:00:00');
  });
});
