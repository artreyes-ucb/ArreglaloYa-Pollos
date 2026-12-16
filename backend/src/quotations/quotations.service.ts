
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';

import { TIPO_EVENTO_HISTORIAL } from '../common/constants/historial-eventos';
import { construirEventoHistorial } from '../common/utils/historial-solicitud.util';
import { Cotizacion } from '../entities/cotizacion.entity';
import { IncrementoCotizacion } from '../entities/incremento-cotizacion.entity';
import { SolicitudServicio } from '../entities/solicitud-servicio.entity';
import { PerfilTrabajador } from '../entities/perfil-trabajador.entity';
import { HistorialSolicitud } from '../entities/historial-solicitud.entity';
import { Notificacion } from '../entities/notificacion.entity';
import { RegistroAuditoria } from '../entities/registro-auditoria.entity';
import { ServicioProgramado } from '../entities/servicio-programado.entity';
import { Usuario } from '../entities/usuario.entity';

import { CrearCotizacionDto } from './dto/crear-cotizacion.dto';
import { CrearIncrementoCotizacionDto } from './dto/crear-incremento-cotizacion.dto';
import { ResponderCotizacionDto } from './dto/responder-cotizacion.dto';
import { ResponderIncrementoCotizacionDto } from './dto/responder-incremento-cotizacion.dto';

@Injectable()
export class QuotationsService {
  constructor(
    @InjectRepository(Cotizacion)
    private readonly cotizacionRepository: Repository<Cotizacion>,

    @InjectRepository(SolicitudServicio)
    private readonly solicitudRepository: Repository<SolicitudServicio>,

    @InjectRepository(PerfilTrabajador)
    private readonly perfilRepository: Repository<PerfilTrabajador>,

    @InjectRepository(IncrementoCotizacion)
    private readonly incrementoRepository: Repository<IncrementoCotizacion>,

    private readonly dataSource: DataSource,
  ) {}

  async crearCotizacion(
    usuario: Usuario,
    dto: CrearCotizacionDto,
  ): Promise<Cotizacion> {
    const perfil = await this.perfilRepository.findOne({
      where: { usuario: { idUsuario: usuario.idUsuario } },
      relations: { usuario: true },
    });

    if (!perfil || perfil.estadoValidacion !== 'APROBADO') {
      throw new ForbiddenException(
        'Necesitas tener un perfil de trabajador aprobado para cotizar.',
      );
    }

    const solicitud = await this.solicitudRepository.findOne({
      where: { idSolicitud: dto.idSolicitud },
      relations: { cliente: true },
    });

    if (!solicitud) {
      throw new NotFoundException('Solicitud no encontrada.');
    }

    if (
      !['ACTIVA', 'PRIORIDAD_REDUCIDA', 'EN_COTIZACION'].includes(
        solicitud.estado,
      )
    ) {
      throw new BadRequestException(
        'La solicitud ya no admite nuevas cotizaciones.',
      );
    }

    if (
      solicitud.fechaVencimiento &&
      new Date(solicitud.fechaVencimiento).getTime() < Date.now()
    ) {
      throw new BadRequestException(
        'La solicitud ya venció y no admite nuevas cotizaciones.',
      );
    }

    const existente = await this.cotizacionRepository.findOne({
      where: {
        solicitud: { idSolicitud: dto.idSolicitud },
        perfil: { idPerfil: perfil.idPerfil },
        estado: 'ENVIADA',
      },
    });

    if (existente) {
      throw new BadRequestException(
        'Ya tienes una cotización pendiente para esta solicitud.',
      );
    }

    const manoObra = Number(dto.precioManoObra);
    const materiales = Number(dto.precioMateriales);
    const precioBase = manoObra + materiales;

    if (
      !Number.isFinite(manoObra) ||
      !Number.isFinite(materiales) ||
      manoObra < 0 ||
      materiales < 0 ||
      precioBase <= 0
    ) {
      throw new BadRequestException(
        'El precio total de la cotización debe ser mayor a cero.',
      );
    }

    // Recargo automático del 15% por atención urgente.
    const recargoUrgencia = solicitud.esUrgente
      ? Math.round(Math.round(precioBase * 100) * 15 / 100) / 100
      : 0;

    const total = Number(
      (precioBase + recargoUrgencia).toFixed(2),
    );

    if (total > 99999999.99) {
      throw new BadRequestException(
        'El precio total supera el importe máximo permitido.',
      );
    }

    if (!dto.alcance || dto.alcance.trim().length < 5) {
      throw new BadRequestException(
        'El alcance debe contener al menos cinco caracteres.',
      );
    }

    const cotizacion = this.cotizacionRepository.create({
      solicitud,
      perfil,
      precioManoObra: manoObra.toFixed(2),
      precioMateriales: materiales.toFixed(2),
      recargoUrgencia: recargoUrgencia.toFixed(2),
      precioTotal: total.toFixed(2),
      alcance: dto.alcance.trim(),
      condiciones: dto.condiciones?.trim() || null,
      estado: 'ENVIADA',
      fechaRespuesta: null,
      fechaVencimiento: solicitud.fechaVencimiento,
      usuarioDecision: null,
    });

    const guardada = await this.dataSource.transaction(
      async (manager) => {
        const nueva = await manager.save(Cotizacion, cotizacion);

        const historial = manager.create(
          HistorialSolicitud,
          construirEventoHistorial({
            idSolicitud: solicitud.idSolicitud,
            actor: usuario,
            tipoEvento: TIPO_EVENTO_HISTORIAL.COTIZACION_ENVIADA,
            estadoAnterior: solicitud.estado,
            estadoNuevo:
              solicitud.estado === 'ACTIVA'
                ? 'EN_COTIZACION'
                : solicitud.estado,
            detalle: {
            idCotizacion: nueva.idCotizacion,
            esUrgente: solicitud.esUrgente,
            precioBase: precioBase.toFixed(2),
            recargoUrgencia: recargoUrgencia.toFixed(2),
            precioTotal: total.toFixed(2),
          },
          }),
        );

        await manager.save(HistorialSolicitud, historial);

        if (solicitud.estado === 'ACTIVA') {
          solicitud.estado = 'EN_COTIZACION';
          await manager.save(SolicitudServicio, solicitud);
        }

        await manager.getRepository(RegistroAuditoria).save(
          manager.getRepository(RegistroAuditoria).create({
            usuarioActor: { idUsuario: usuario.idUsuario },
            accion: 'COTIZACION_ENVIADA',
            entidadAfectada: 'COTIZACION',
            idEntidadAfectada: nueva.idCotizacion,
            detalle: {
              idSolicitud: solicitud.idSolicitud,
              precioTotal: total,
            },
          }),
        );

        await manager.getRepository(Notificacion).save(
          manager.getRepository(Notificacion).create({
            usuario: { idUsuario: solicitud.cliente.idUsuario },
            tipo: 'COTIZACION',
            titulo: 'Nueva cotización recibida',
            mensaje: `Un trabajador ha enviado una cotización por Bs ${total.toFixed(2)}.`,
            entidadRelacionada: 'COTIZACION',
            idEntidadRelacionada: nueva.idCotizacion,
            leida: false,
            fechaLectura: null,
          }),
        );

        return nueva;
      },
    );

    return guardada;
  }

  async listarPorSolicitud(
    usuario: Usuario,
    idSolicitud: string,
  ) {
    const solicitud = await this.solicitudRepository.findOne({
      where: { idSolicitud },
      relations: { cliente: true },
    });

    if (!solicitud) {
      throw new NotFoundException('Solicitud no encontrada.');
    }

    const esCliente =
      solicitud.cliente.idUsuario === usuario.idUsuario;

    const perfil = await this.perfilRepository.findOne({
      where: { usuario: { idUsuario: usuario.idUsuario } },
    });

    if (!esCliente && !perfil) {
      throw new ForbiddenException(
        'No tienes permiso para consultar estas cotizaciones.',
      );
    }

    const cotizaciones = await this.cotizacionRepository.find({
      where: esCliente
        ? { solicitud: { idSolicitud } }
        : {
            solicitud: { idSolicitud },
            perfil: { idPerfil: perfil!.idPerfil },
          },
      relations: { perfil: { usuario: true } },
      order: { fechaEnvio: 'DESC' },
    });

    return cotizaciones.map((cotizacion) => ({
      idCotizacion: cotizacion.idCotizacion,
      idSolicitud,
      precioManoObra: cotizacion.precioManoObra,
      precioMateriales: cotizacion.precioMateriales,
      esUrgente: solicitud.esUrgente,
      recargoUrgencia: cotizacion.recargoUrgencia,
      precioTotal: cotizacion.precioTotal,
      alcance: cotizacion.alcance,
      condiciones: cotizacion.condiciones,
      estado: cotizacion.estado,
      fechaEnvio: cotizacion.fechaEnvio,
      fechaRespuesta: cotizacion.fechaRespuesta,
      fechaVencimiento: cotizacion.fechaVencimiento,
      trabajador: {
        idPerfil: cotizacion.perfil.idPerfil,
        nombres: cotizacion.perfil.usuario.nombres,
        apellidos: cotizacion.perfil.usuario.apellidos,
        descripcion: cotizacion.perfil.descripcion,
        anosExperiencia: cotizacion.perfil.anosExperiencia,
      },
    }));
  }

  async responderCotizacion(
    usuario: Usuario,
    idCotizacion: string,
    dto: ResponderCotizacionDto,
  ): Promise<Cotizacion> {
    const cotizacion = await this.cotizacionRepository.findOne({
      where: { idCotizacion },
      relations: {
        solicitud: { cliente: true },
        perfil: { usuario: true },
      },
    });

    if (!cotizacion) {
      throw new NotFoundException('Cotización no encontrada.');
    }

    if (
      cotizacion.solicitud.cliente.idUsuario !== usuario.idUsuario
    ) {
      throw new ForbiddenException(
        'Solo el cliente propietario puede responder esta cotización.',
      );
    }

    if (cotizacion.estado !== 'ENVIADA') {
      throw new BadRequestException(
        'Esta cotización ya fue respondida.',
      );
    }

    const resultado = await this.dataSource.transaction(
      async (manager) => {
        const cotizacionBloqueada = await manager
          .getRepository(Cotizacion)
          .findOne({
            where: { idCotizacion },
            lock: { mode: 'pessimistic_write' },
          });

        if (!cotizacionBloqueada || cotizacionBloqueada.estado !== 'ENVIADA') {
          throw new BadRequestException(
            'Esta cotización ya fue respondida.',
          );
        }

        if (
  dto.decision === 'ACEPTADA' &&
  cotizacionBloqueada.fechaVencimiento &&
  new Date(cotizacionBloqueada.fechaVencimiento).getTime() <= Date.now()
) {
  throw new BadRequestException(
    'No puedes aceptar una cotización vencida.',
  );
}

        if (dto.decision === 'ACEPTADA') {
          const otraAceptada = await manager
            .getRepository(Cotizacion)
            .createQueryBuilder('cotizacion')
            .where('cotizacion.solicitud.idSolicitud = :idSolicitud', {
              idSolicitud: cotizacion.solicitud.idSolicitud,
            })
            .andWhere('cotizacion.idCotizacion != :idCotizacion', {
              idCotizacion,
            })
            .andWhere("cotizacion.estado = 'ACEPTADA'")
            .getOne();

          if (otraAceptada) {
            throw new BadRequestException(
              'Ya existe una cotización aceptada para esta solicitud.',
            );
          }
        }

        cotizacionBloqueada.estado = dto.decision;
cotizacionBloqueada.fechaRespuesta = new Date();
cotizacionBloqueada.usuarioDecision = usuario;

const actualizada = await manager.save(
  Cotizacion,
  cotizacionBloqueada,
);

        const historial = manager.create(
          HistorialSolicitud,
          construirEventoHistorial({
            idSolicitud: cotizacion.solicitud.idSolicitud,
            actor: usuario,
            tipoEvento:
              dto.decision === 'ACEPTADA'
                ? TIPO_EVENTO_HISTORIAL.COTIZACION_ACEPTADA
                : TIPO_EVENTO_HISTORIAL.COTIZACION_RECHAZADA,
            estadoAnterior: 'ENVIADA',
            estadoNuevo: dto.decision,
            detalle: {
              idCotizacion,
              precioTotal: cotizacion.precioTotal,
            },
          }),
        );

        await manager.save(HistorialSolicitud, historial);

        if (dto.decision === 'ACEPTADA') {
          const solicitudRepository =
            manager.getRepository(SolicitudServicio);

          const solicitud = await solicitudRepository.findOne({
            where: {
              idSolicitud: cotizacion.solicitud.idSolicitud,
            },
            lock: { mode: 'pessimistic_write' },
          });

          if (!solicitud) {
            throw new NotFoundException('Solicitud no encontrada.');
          }

          if (
            !['ACTIVA', 'EN_COTIZACION', 'CONTRATADA'].includes(
              solicitud.estado,
            )
          ) {
            throw new BadRequestException(
              'La solicitud ya no puede ser contratada.',
            );
          }

          if (solicitud.estado !== 'CONTRATADA') {
            const estadoAnterior = solicitud.estado;

            solicitud.estado = 'CONTRATADA';
            await solicitudRepository.save(solicitud);

            const historialContratacion = manager.create(
              HistorialSolicitud,
              construirEventoHistorial({
                idSolicitud: solicitud.idSolicitud,
                actor: usuario,
                tipoEvento: TIPO_EVENTO_HISTORIAL.SOLICITUD_CONTRATADA,
                estadoAnterior,
                estadoNuevo: 'CONTRATADA',
                detalle: {
                  idCotizacion,
                  precioTotal: cotizacion.precioTotal,
                },
              }),
            );

            await manager.save(
              HistorialSolicitud,
              historialContratacion,
            );
          }
        }

        await manager.getRepository(RegistroAuditoria).save(
          manager.getRepository(RegistroAuditoria).create({
            usuarioActor: { idUsuario: usuario.idUsuario },
            accion: `COTIZACION_${dto.decision}`,
            entidadAfectada: 'COTIZACION',
            idEntidadAfectada: idCotizacion,
            detalle: {
              idSolicitud: cotizacion.solicitud.idSolicitud,
            },
          }),
        );

        await manager.getRepository(Notificacion).save(
          manager.getRepository(Notificacion).create({
            usuario: { idUsuario: cotizacion.perfil.usuario.idUsuario },
            tipo: 'COTIZACION',
            titulo: `Cotización ${dto.decision.toLowerCase()}`,
            mensaje: `El cliente ha ${dto.decision.toLowerCase()} tu cotización.`,
            entidadRelacionada: 'COTIZACION',
            idEntidadRelacionada: idCotizacion,
            leida: false,
            fechaLectura: null,
          }),
        );

        return actualizada;
      },
    );

    return resultado;
  }

  /**
   * CU-03 [RF-11][RN-07]: El trabajador solicita un incremento sobre una
   * cotización ya aceptada. Solo puede existir un incremento PENDIENTE por
   * cotización (índice único parcial `uq_incremento_pendiente`).
   */
  async crearIncremento(
    usuario: Usuario,
    idCotizacion: string,
    dto: CrearIncrementoCotizacionDto,
  ) {
    const cotizacion = await this.cotizacionRepository.findOne({
      where: { idCotizacion },
      relations: {
        solicitud: { cliente: true },
        perfil: { usuario: true },
      },
    });

    if (!cotizacion) {
      throw new NotFoundException('Cotización no encontrada.');
    }

    if (cotizacion.perfil.usuario.idUsuario !== usuario.idUsuario) {
      throw new ForbiddenException(
        'Solo el trabajador que envió la cotización puede solicitar incrementos.',
      );
    }

    if (cotizacion.estado !== 'ACEPTADA') {
      throw new BadRequestException(
        'Solo se pueden solicitar incrementos sobre una cotización aceptada.',
      );
    }

    const monto = Number(dto.montoIncremento);
    if (!Number.isFinite(monto) || monto <= 0) {
      throw new BadRequestException(
        'El monto del incremento debe ser mayor a cero.',
      );
    }

    const motivo = dto.motivo?.trim();
    if (!motivo || motivo.length < 5) {
      throw new BadRequestException(
        'El motivo del incremento debe contener al menos cinco caracteres.',
      );
    }

    const idSolicitud = cotizacion.solicitud.idSolicitud;
    const idCliente = cotizacion.solicitud.cliente.idUsuario;

    const guardado = await this.dataSource.transaction(async (manager) => {
      const cotizacionRepo = manager.getRepository(Cotizacion);
      const cotizacionBloqueada = await cotizacionRepo.findOne({
        where: { idCotizacion },
        lock: { mode: 'pessimistic_write' },
      });

      if (!cotizacionBloqueada) {
        throw new NotFoundException('Cotización no encontrada.');
      }

      if (cotizacionBloqueada.estado !== 'ACEPTADA') {
        throw new BadRequestException(
          'Solo se pueden solicitar incrementos sobre una cotización aceptada.',
        );
      }

      const incrementoRepo = manager.getRepository(IncrementoCotizacion);
      const pendiente = await incrementoRepo.findOne({
        where: {
          cotizacion: { idCotizacion } as Cotizacion,
          estado: 'PENDIENTE',
        },
      });

      if (pendiente) {
        throw new ConflictException(
          'Ya existe un incremento pendiente para esta cotización.',
        );
      }

      const precioAnterior = Number(cotizacionBloqueada.precioTotal);
      const precioNuevo = Number((precioAnterior + monto).toFixed(2));

      const incremento = incrementoRepo.create({
        cotizacion: cotizacionBloqueada,
        motivo,
        precioAnterior: precioAnterior.toFixed(2),
        montoIncremento: monto.toFixed(2),
        precioNuevo: precioNuevo.toFixed(2),
        conceptosAdicionales: dto.detalle?.trim()
          ? { detalle: dto.detalle.trim() }
          : null,
        estado: 'PENDIENTE',
        fechaRespuesta: null,
        usuarioDecision: null,
      });

      let nuevo: IncrementoCotizacion;
      try {
        nuevo = await incrementoRepo.save(incremento);
      } catch (error) {
        if (this.esIncrementoPendienteDuplicado(error)) {
          throw new ConflictException(
            'Ya existe un incremento pendiente para esta cotización.',
          );
        }
        throw error;
      }

      await manager.getRepository(HistorialSolicitud).save(
        manager.getRepository(HistorialSolicitud).create({
          solicitud: { idSolicitud },
          usuarioActor: { idUsuario: usuario.idUsuario },
          tipoEvento: 'INCREMENTO_COTIZACION_SOLICITADO',
          estadoAnterior: null,
          estadoNuevo: null,
          detalle: {
            idIncremento: nuevo.idIncremento,
            idCotizacion,
            precioAnterior: precioAnterior.toFixed(2),
            montoIncremento: monto.toFixed(2),
            precioNuevo: precioNuevo.toFixed(2),
            motivo,
          },
        }),
      );

      await manager.getRepository(RegistroAuditoria).save(
        manager.getRepository(RegistroAuditoria).create({
          usuarioActor: { idUsuario: usuario.idUsuario },
          accion: 'INCREMENTO_COTIZACION_SOLICITADO',
          entidadAfectada: 'incrementos_cotizacion',
          idEntidadAfectada: nuevo.idIncremento,
          detalle: {
            idSolicitud,
            idCotizacion,
            precioAnterior,
            montoIncremento: monto,
            precioNuevo,
            motivo,
          },
        }),
      );

      await manager.getRepository(Notificacion).save(
        manager.getRepository(Notificacion).create({
          usuario: { idUsuario: idCliente },
          tipo: 'INCREMENTO_COTIZACION',
          titulo: 'Nuevo incremento de precio solicitado',
          mensaje: `El trabajador solicita un incremento de Bs ${monto.toFixed(
            2,
          )} (nuevo total Bs ${precioNuevo.toFixed(2)}).`,
          entidadRelacionada: 'COTIZACION',
          idEntidadRelacionada: idCotizacion,
          leida: false,
          fechaLectura: null,
        }),
      );

      return nuevo;
    });

    return this.obtenerIncrementoSerializado(guardado.idIncremento);
  }

  /**
   * CU-03: Lista los incrementos de todas las cotizaciones de una solicitud.
   * El cliente propietario ve todos; cada trabajador solo los de sus propias
   * cotizaciones.
   */
  async listarIncrementos(usuario: Usuario, idSolicitud: string) {
    const solicitud = await this.solicitudRepository.findOne({
      where: { idSolicitud },
      relations: { cliente: true },
    });

    if (!solicitud) {
      throw new NotFoundException('Solicitud no encontrada.');
    }

    const esCliente = solicitud.cliente.idUsuario === usuario.idUsuario;
    const perfil = await this.perfilRepository.findOne({
      where: { usuario: { idUsuario: usuario.idUsuario } },
    });

    if (!esCliente && !perfil) {
      throw new ForbiddenException(
        'No tienes permiso para consultar estos incrementos.',
      );
    }

    const qb = this.incrementoRepository
      .createQueryBuilder('incremento')
      .innerJoinAndSelect('incremento.cotizacion', 'cotizacion')
      .innerJoinAndSelect('cotizacion.solicitud', 'solicitud')
      .innerJoinAndSelect('cotizacion.perfil', 'perfil')
      .innerJoinAndSelect('perfil.usuario', 'trabajador')
      .leftJoinAndSelect('incremento.usuarioDecision', 'usuarioDecision')
      .where('solicitud.id_solicitud = :idSolicitud', { idSolicitud })
      .orderBy('incremento.fechaSolicitud', 'DESC');

    if (!esCliente) {
      qb.andWhere('perfil.id_perfil = :idPerfil', {
        idPerfil: perfil!.idPerfil,
      });
    }

    const incrementos = await qb.getMany();
    return incrementos.map((incremento) =>
      this.serializarIncremento(incremento),
    );
  }

  /**
   * CU-03: El cliente aprueba o rechaza un incremento. Al aprobar se
   * actualizan de forma transaccional `cotizaciones.precio_total` y
   * `servicios_programados.precio_acordado`. Al rechazar el precio no cambia.
   */
  async responderIncremento(
    usuario: Usuario,
    idIncremento: string,
    dto: ResponderIncrementoCotizacionDto,
  ) {
    const incremento = await this.incrementoRepository.findOne({
      where: { idIncremento },
      relations: {
        cotizacion: {
          solicitud: { cliente: true },
          perfil: { usuario: true },
        },
        usuarioDecision: true,
      },
    });

    if (!incremento) {
      throw new NotFoundException('Incremento no encontrado.');
    }

    const idSolicitud = incremento.cotizacion.solicitud.idSolicitud;
    const idCotizacion = incremento.cotizacion.idCotizacion;
    const idTrabajador = incremento.cotizacion.perfil.usuario.idUsuario;

    if (incremento.cotizacion.solicitud.cliente.idUsuario !== usuario.idUsuario) {
      throw new ForbiddenException(
        'Solo el cliente propietario puede responder este incremento.',
      );
    }

    if (incremento.estado !== 'PENDIENTE') {
      throw new BadRequestException(
        'Este incremento ya fue respondido o no está pendiente.',
      );
    }

    const resultado = await this.dataSource.transaction(async (manager) => {
      const incrementoRepo = manager.getRepository(IncrementoCotizacion);
      const bloqueado = await incrementoRepo.findOne({
        where: { idIncremento },
        lock: { mode: 'pessimistic_write' },
      });

      if (!bloqueado) {
        throw new NotFoundException('Incremento no encontrado.');
      }

      if (bloqueado.estado !== 'PENDIENTE') {
        throw new BadRequestException(
          'Este incremento ya fue respondido o no está pendiente.',
        );
      }

      const precioAnterior = Number(bloqueado.precioAnterior);
      const montoIncremento = Number(bloqueado.montoIncremento);
      const precioNuevo = Number(
        (precioAnterior + montoIncremento).toFixed(2),
      );

      bloqueado.estado = dto.decision;
      bloqueado.fechaRespuesta = new Date();
      bloqueado.usuarioDecision = { idUsuario: usuario.idUsuario } as Usuario;
      const actualizado = await incrementoRepo.save(bloqueado);

      if (dto.decision === 'APROBADO') {
        const cotizacionRepo = manager.getRepository(Cotizacion);
        const cotizacion = await cotizacionRepo.findOne({
          where: { idCotizacion },
          lock: { mode: 'pessimistic_write' },
        });

        if (!cotizacion) {
          throw new NotFoundException('Cotización no encontrada.');
        }

        if (cotizacion.estado !== 'ACEPTADA') {
          throw new BadRequestException(
            'La cotización ya no se encuentra aceptada; no se puede aplicar el incremento.',
          );
        }

          // Salvaguarda: el precio anterior del incremento debe coincidir
          // con el precio actual de la cotización para preservar
          // la integridad del precio total.
        const precioActualCotizacion = Number(cotizacion.precioTotal);
        if (
          Math.round(precioActualCotizacion * 100) !==
          Math.round(precioAnterior * 100)
        ) {
          throw new ConflictException(
            'El precio de la cotización cambió desde que se solicitó el incremento; no se puede aplicar.',
          );
        }

        // La restricción chk_cotizacion_precios exige que:
        // precio_total = precio_mano_obra + precio_materiales
        // + recargo_urgencia.
        // El incremento se incorpora a la mano de obra,
        // conservando el recargo por urgencia original.
        cotizacion.precioManoObra = (
          Number(cotizacion.precioManoObra) + montoIncremento
        ).toFixed(2);
        cotizacion.precioTotal = precioNuevo.toFixed(2);
        await cotizacionRepo.save(cotizacion);

        const servicioRepo = manager.getRepository(ServicioProgramado);
        const servicio = await servicioRepo.findOne({
          where: { cotizacion: { idCotizacion } as Cotizacion },
          lock: { mode: 'pessimistic_write' },
        });

        if (servicio) {
          servicio.precioAcordado = precioNuevo.toFixed(2);
          await servicioRepo.save(servicio);
        }
      }

      await manager.getRepository(HistorialSolicitud).save(
        manager.getRepository(HistorialSolicitud).create({
          solicitud: { idSolicitud },
          usuarioActor: { idUsuario: usuario.idUsuario },
          tipoEvento: `INCREMENTO_COTIZACION_${dto.decision}`,
          estadoAnterior: 'PENDIENTE',
          estadoNuevo: dto.decision,
          detalle: {
            idIncremento,
            idCotizacion,
            precioAnterior: precioAnterior.toFixed(2),
            montoIncremento: montoIncremento.toFixed(2),
            precioNuevo: precioNuevo.toFixed(2),
            precioAplicado: dto.decision === 'APROBADO',
          },
        }),
      );

      await manager.getRepository(RegistroAuditoria).save(
        manager.getRepository(RegistroAuditoria).create({
          usuarioActor: { idUsuario: usuario.idUsuario },
          accion: `INCREMENTO_COTIZACION_${dto.decision}`,
          entidadAfectada: 'incrementos_cotizacion',
          idEntidadAfectada: idIncremento,
          detalle: {
            idSolicitud,
            idCotizacion,
            precioAnterior,
            montoIncremento,
            precioNuevo,
            precioAplicado: dto.decision === 'APROBADO',
          },
        }),
      );

      await manager.getRepository(Notificacion).save(
        manager.getRepository(Notificacion).create({
          usuario: { idUsuario: idTrabajador },
          tipo: 'INCREMENTO_COTIZACION',
          titulo:
            dto.decision === 'APROBADO'
              ? 'Incremento de precio aprobado'
              : 'Incremento de precio rechazado',
          mensaje:
            dto.decision === 'APROBADO'
              ? `El cliente aprobó el incremento de Bs ${montoIncremento.toFixed(
                  2,
                )}. Nuevo precio total: Bs ${precioNuevo.toFixed(2)}.`
              : `El cliente rechazó el incremento de Bs ${montoIncremento.toFixed(
                  2,
                )}. El precio de la cotización no cambia.`,
          entidadRelacionada: 'COTIZACION',
          idEntidadRelacionada: idCotizacion,
          leida: false,
          fechaLectura: null,
        }),
      );

      return actualizado;
    });

    return this.obtenerIncrementoSerializado(resultado.idIncremento);
  }

  private async obtenerIncrementoSerializado(idIncremento: string) {
    const incremento = await this.incrementoRepository.findOne({
      where: { idIncremento },
      relations: {
        cotizacion: {
          solicitud: true,
          perfil: { usuario: true },
        },
        usuarioDecision: true,
      },
    });

    if (!incremento) {
      throw new NotFoundException('Incremento no encontrado.');
    }

    return this.serializarIncremento(incremento);
  }

  private serializarIncremento(incremento: IncrementoCotizacion) {
    return {
      idIncremento: incremento.idIncremento,
      idCotizacion: incremento.cotizacion?.idCotizacion ?? null,
      idSolicitud: incremento.cotizacion?.solicitud?.idSolicitud ?? null,
      motivo: incremento.motivo,
      precioAnterior: Number(incremento.precioAnterior),
      montoIncremento: Number(incremento.montoIncremento),
      precioNuevo: Number(incremento.precioNuevo),
      conceptosAdicionales: incremento.conceptosAdicionales,
      estado: incremento.estado,
      fechaSolicitud: incremento.fechaSolicitud,
      fechaRespuesta: incremento.fechaRespuesta,
      usuarioDecision: incremento.usuarioDecision
        ? {
            idUsuario: incremento.usuarioDecision.idUsuario,
            nombres: incremento.usuarioDecision.nombres,
            apellidos: incremento.usuarioDecision.apellidos,
          }
        : null,
      trabajador: incremento.cotizacion?.perfil?.usuario
        ? {
            idPerfil: incremento.cotizacion.perfil.idPerfil,
            nombres: incremento.cotizacion.perfil.usuario.nombres,
            apellidos: incremento.cotizacion.perfil.usuario.apellidos,
          }
        : null,
    };
  }

  private esIncrementoPendienteDuplicado(error: unknown): boolean {
    const candidato = error as
      | {
          driverError?: { code?: string; constraint?: string };
          code?: string;
          constraint?: string;
        }
      | null
      | undefined;
    const codigo = candidato?.driverError?.code ?? candidato?.code;
    const restriccion =
      candidato?.driverError?.constraint ?? candidato?.constraint;
    return codigo === '23505' && restriccion === 'uq_incremento_pendiente';
  }
}
