import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Notificacion } from '../entities/notificacion.entity';

export interface CrearNotificacionParams {
  idUsuario: string;
  tipo: string;
  titulo: string;
  mensaje: string;
  entidadRelacionada?: string | null;
  idEntidadRelacionada?: string | null;
}

export interface NotificacionRespuesta {
  idNotificacion: string;
  tipo: string;
  titulo: string;
  mensaje: string;
  entidadRelacionada: string | null;
  idEntidadRelacionada: string | null;
  leida: boolean;
  fechaEnvio: Date;
  fechaLectura: Date | null;
}

export interface FiltrosNotificaciones {
  soloNoLeidas?: boolean;
  leida?: boolean;
  tipo?: string;
  q?: string;
}

@Injectable()
export class NotificationsService {
  constructor(
    @InjectRepository(Notificacion)
    private readonly notificacionRepository: Repository<Notificacion>,
  ) {}

  async crearNotificacion(
    params: CrearNotificacionParams,
  ): Promise<NotificacionRespuesta> {
    const entidad = this.notificacionRepository.create({
      usuario: { idUsuario: params.idUsuario },
      tipo: params.tipo,
      titulo: params.titulo,
      mensaje: params.mensaje,
      entidadRelacionada: params.entidadRelacionada ?? null,
      idEntidadRelacionada: params.idEntidadRelacionada ?? null,
      leida: false,
      fechaLectura: null,
    });

    const guardada = await this.notificacionRepository.save(entidad);
    return this.serializar(guardada);
  }

  async crearNotificacionesMasivas(
    items: CrearNotificacionParams[],
  ): Promise<void> {
    if (items.length === 0) {
      return;
    }

    const entidades = items.map((params) =>
      this.notificacionRepository.create({
        usuario: { idUsuario: params.idUsuario },
        tipo: params.tipo,
        titulo: params.titulo,
        mensaje: params.mensaje,
        entidadRelacionada: params.entidadRelacionada ?? null,
        idEntidadRelacionada: params.idEntidadRelacionada ?? null,
        leida: false,
        fechaLectura: null,
      }),
    );

    await this.notificacionRepository.save(entidades);
  }

  async listarMisNotificaciones(
    idUsuario: string,
    filtros: boolean | FiltrosNotificaciones = false,
  ): Promise<{
    notificaciones: NotificacionRespuesta[];
    totalNoLeidas: number;
    total: number;
  }> {
    let soloNoLeidas = false;
    let leida: boolean | undefined;
    let tipo: string | undefined;
    let q: string | undefined;

    if (typeof filtros === 'boolean') {
      soloNoLeidas = filtros;
    } else if (filtros) {
      soloNoLeidas = filtros.soloNoLeidas ?? false;
      leida = filtros.leida;
      tipo = filtros.tipo;
      q = filtros.q;
    }

    const qb = this.notificacionRepository
      .createQueryBuilder('n')
      .where('n.id_usuario = :idUsuario', { idUsuario });

    if (leida !== undefined) {
      qb.andWhere('n.leida = :leida', { leida });
    } else if (soloNoLeidas) {
      qb.andWhere('n.leida = false');
    }

    if (tipo && tipo.trim()) {
      const tipos = tipo
        .split(',')
        .map((t) => t.trim())
        .filter((t) => t.length > 0);

      if (tipos.length === 1) {
        qb.andWhere('n.tipo = :tipo', { tipo: tipos[0] });
      } else if (tipos.length > 1) {
        qb.andWhere('n.tipo IN (:...tipos)', { tipos });
      }
    }

    if (q && q.trim()) {
      qb.andWhere(
        '(LOWER(n.titulo) LIKE :termino OR LOWER(n.mensaje) LIKE :termino)',
        { termino: `%${q.trim().toLowerCase()}%` },
      );
    }

    qb.orderBy('n.fecha_envio', 'DESC').take(100);

    const [notificaciones, totalNoLeidas, total] = await Promise.all([
      qb.getMany(),
      this.notificacionRepository.count({
        where: { usuario: { idUsuario }, leida: false },
      }),
      this.notificacionRepository.count({
        where: { usuario: { idUsuario } },
      }),
    ]);

    return {
      notificaciones: notificaciones.map((n) => this.serializar(n)),
      totalNoLeidas,
      total,
    };
  }

  async contarNoLeidas(idUsuario: string): Promise<{ totalNoLeidas: number }> {
    const totalNoLeidas = await this.notificacionRepository.count({
      where: { usuario: { idUsuario }, leida: false },
    });

    return { totalNoLeidas };
  }

  async marcarComoLeida(
    idUsuario: string,
    idNotificacion: string,
  ): Promise<NotificacionRespuesta> {
    const notificacion = await this.notificacionRepository.findOne({
      where: {
        idNotificacion,
        usuario: { idUsuario },
      },
    });

    if (!notificacion) {
      throw new NotFoundException('Notificación no encontrada');
    }

    if (!notificacion.leida) {
      notificacion.leida = true;
      notificacion.fechaLectura = new Date();
      await this.notificacionRepository.save(notificacion);
    }

    return this.serializar(notificacion);
  }

  async marcarComoNoLeida(
    idUsuario: string,
    idNotificacion: string,
  ): Promise<NotificacionRespuesta> {
    const notificacion = await this.notificacionRepository.findOne({
      where: {
        idNotificacion,
        usuario: { idUsuario },
      },
    });

    if (!notificacion) {
      throw new NotFoundException('Notificación no encontrada');
    }

    if (notificacion.leida) {
      notificacion.leida = false;
      notificacion.fechaLectura = null;
      await this.notificacionRepository.save(notificacion);
    }

    return this.serializar(notificacion);
  }

  async marcarTodasComoLeidas(
    idUsuario: string,
  ): Promise<{ actualizadas: number; mensaje: string }> {
    const resultado = await this.notificacionRepository
      .createQueryBuilder()
      .update(Notificacion)
      .set({ leida: true, fechaLectura: () => 'CURRENT_TIMESTAMP' })
      .where('id_usuario = :idUsuario', { idUsuario })
      .andWhere('leida = false')
      .execute();

    const actualizadas = resultado.affected ?? 0;

    return {
      actualizadas,
      mensaje:
        actualizadas > 0
          ? `Se marcaron ${actualizadas} notificación(es) como leídas.`
          : 'No había notificaciones pendientes por leer.',
    };
  }

  private serializar(notificacion: Notificacion): NotificacionRespuesta {
    return {
      idNotificacion: notificacion.idNotificacion,
      tipo: notificacion.tipo,
      titulo: notificacion.titulo,
      mensaje: notificacion.mensaje,
      entidadRelacionada: notificacion.entidadRelacionada,
      idEntidadRelacionada: notificacion.idEntidadRelacionada,
      leida: notificacion.leida,
      fechaEnvio: notificacion.fechaEnvio,
      fechaLectura: notificacion.fechaLectura,
    };
  }
}
