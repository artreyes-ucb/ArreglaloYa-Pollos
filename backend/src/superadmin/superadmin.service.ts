import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import * as bcrypt from 'bcrypt';
import { ArrayContains, Repository } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import { EstadoUsuario } from '../common/enums/estado-usuario.enum';
import { Rol } from '../common/enums/rol.enum';
import {
  toUsuarioResponse,
  UsuarioResponse,
} from '../common/utils/usuario-response.util';
import { RegistroAuditoria } from '../entities/registro-auditoria.entity';
import { Reclamo } from '../entities/reclamo.entity';
import { SolicitudServicio } from '../entities/solicitud-servicio.entity';
import { Usuario } from '../entities/usuario.entity';
import { NotificationsService } from '../notifications/notifications.service';
import { CrearSancionDto, TipoSancion } from './dto/crear-sancion.dto';
import { CreateAdminDto } from './dto/create-admin.dto';
import { UpdateAdminDto } from './dto/update-admin.dto';

export interface ActorAuditoriaResponse {
  id: string;
  nombres: string;
  apellidos: string;
  correo: string;
}

export interface AuditoriaResponse {
  idAuditoria: string;
  accion: string;
  entidadAfectada: string;
  idEntidadAfectada: string | null;
  detalle: Record<string, unknown> | null;
  fechaEvento: Date;
  actor: ActorAuditoriaResponse | null;
}

interface CambiosAdmin {
  nombres?: string;
  apellidos?: string;
  correo?: string;
  telefono?: string;
  roles?: Rol[];
  rolActivo?: Rol;
  estado?: EstadoUsuario;
}

@Injectable()
export class SuperadminService {
  constructor(
    @InjectRepository(Usuario)
    private readonly usuarioRepository: Repository<Usuario>,
    @InjectRepository(SolicitudServicio)
    private readonly solicitudRepository: Repository<SolicitudServicio>,
    @InjectRepository(Reclamo)
    private readonly reclamoRepository: Repository<Reclamo>,
    private readonly auditService: AuditService,
    private readonly notificationsService: NotificationsService,
    private readonly configService: ConfigService,
  ) {}

  async listarAdmins(): Promise<UsuarioResponse[]> {
    const administradores = await this.usuarioRepository.find({
      where: [
        { roles: ArrayContains([Rol.ADMIN]) },
        { roles: ArrayContains([Rol.SUPERADMIN]) },
      ],
      order: { fechaRegistro: 'ASC' },
    });

    return administradores.map((usuario) => toUsuarioResponse(usuario));
  }

  async crearAdmin(
    actor: Usuario,
    dto: CreateAdminDto,
  ): Promise<UsuarioResponse> {
    const correo = dto.correo.trim().toLowerCase();

    const existente = await this.usuarioRepository.findOne({
      where: { correo },
    });

    if (existente) {
      throw new ConflictException('El correo ya está registrado');
    }

    const contrasenaHash = await bcrypt.hash(
      dto.contrasena,
      this.obtenerRondasBcrypt(),
    );

    const usuario = this.usuarioRepository.create({
      nombres: dto.nombres,
      apellidos: dto.apellidos,
      correo,
      telefono: dto.telefono,
      contrasenaHash,
      roles: [Rol.ADMIN, Rol.CLIENTE],
      rolActivo: Rol.ADMIN,
      estado: EstadoUsuario.ACTIVO,
    });

    const guardado = await this.usuarioRepository.save(usuario);

    await this.auditService.registrarEvento(
      actor.idUsuario,
      'CREAR_ADMIN',
      'usuarios',
      guardado.idUsuario,
      {
        correo: guardado.correo,
        roles: guardado.roles,
        rolActivo: guardado.rolActivo,
        estado: guardado.estado,
      },
    );

    return toUsuarioResponse(guardado);
  }

  async actualizarAdmin(
    actor: Usuario,
    idAdmin: string,
    dto: UpdateAdminDto,
  ): Promise<UsuarioResponse> {
    const objetivo = await this.obtenerAdministrador(idAdmin);
    const esPropioUsuario = actor.idUsuario === objetivo.idUsuario;
    const cambios: CambiosAdmin = {};

    if (dto.nombres !== undefined) {
      cambios.nombres = dto.nombres;
    }
    if (dto.apellidos !== undefined) {
      cambios.apellidos = dto.apellidos;
    }
    if (dto.telefono !== undefined) {
      cambios.telefono = dto.telefono;
    }

    if (dto.correo !== undefined) {
      const correo = dto.correo.trim().toLowerCase();

      if (correo !== objetivo.correo) {
        const existente = await this.usuarioRepository.findOne({
          where: { correo },
        });

        if (existente && existente.idUsuario !== objetivo.idUsuario) {
          throw new ConflictException('El correo ya está registrado');
        }

        cambios.correo = correo;
      }
    }

    if (dto.roles !== undefined) {
      const roles = dto.roles;

      if (roles.length === 0) {
        throw new BadRequestException('Debe asignar al menos un rol');
      }

      if (esPropioUsuario && !roles.includes(Rol.SUPERADMIN)) {
        throw new BadRequestException(
          'No puede degradar su propio rol de SUPERADMIN',
        );
      }

      cambios.roles = roles;

      if (!roles.includes(objetivo.rolActivo)) {
        cambios.rolActivo = roles.includes(Rol.ADMIN) ? Rol.ADMIN : roles[0];
      }
    }

    if (dto.estado !== undefined) {
      if (esPropioUsuario && dto.estado === EstadoUsuario.INACTIVO) {
        throw new BadRequestException(
          'No puede desactivar su propia cuenta de SUPERADMIN',
        );
      }

      cambios.estado = dto.estado;
    }

    if (Object.keys(cambios).length === 0) {
      throw new BadRequestException(
        'Debe enviar al menos un campo para actualizar',
      );
    }

    await this.usuarioRepository.update(
      { idUsuario: objetivo.idUsuario },
      cambios,
    );

    await this.auditService.registrarEvento(
      actor.idUsuario,
      'ACTUALIZAR_ADMIN',
      'usuarios',
      objetivo.idUsuario,
      {
        correoAnterior: objetivo.correo,
        cambios,
      },
    );

    return toUsuarioResponse({ ...objetivo, ...cambios });
  }

  async listarSanciones() {
    return this.usuarioRepository.manager.query(
      `SELECT s.id_sancion AS "idSancion", s.id_usuario_afectado AS "idUsuarioAfectado",
        u.nombres, u.apellidos, u.correo, s.tipo, s.motivo,
        s.fecha_inicio AS "fechaInicio", s.fecha_fin AS "fechaFin", s.estado,
        a.nombres AS "adminNombres", a.apellidos AS "adminApellidos"
       FROM sanciones_usuarios s
       JOIN usuarios u ON u.id_usuario = s.id_usuario_afectado
       JOIN usuarios a ON a.id_usuario = s.id_admin_responsable
       ORDER BY s.fecha_inicio DESC`,
    );
  }

  async crearSancion(actor: Usuario, dto: CrearSancionDto) {
    const afectado = await this.usuarioRepository.findOne({
      where: { correo: dto.correo.toLowerCase().trim() },
    });
    if (!afectado) throw new NotFoundException('Usuario no encontrado con ese correo');
    if (afectado.roles.includes(Rol.SUPERADMIN)) {
      throw new BadRequestException('No se puede sancionar a un SUPERADMIN');
    }
    if (dto.tipo === TipoSancion.SUSPENSION_TEMPORAL && !dto.fechaFin) {
      throw new BadRequestException('La suspensión temporal requiere fechaFin');
    }

    const fechaFin = dto.tipo === TipoSancion.SUSPENSION_TEMPORAL ? new Date(dto.fechaFin!) : null;
    if (fechaFin && fechaFin <= new Date()) {
      throw new BadRequestException('fechaFin debe ser futura');
    }

    await this.usuarioRepository.manager.transaction(async (manager) => {
      await manager.query(
        `INSERT INTO sanciones_usuarios
          (id_usuario_afectado, id_admin_responsable, tipo, motivo, fecha_fin)
         VALUES ($1, $2, $3, $4, $5)`,
        [afectado.idUsuario, actor.idUsuario, dto.tipo, dto.motivo.trim(), fechaFin],
      );
      if (dto.tipo !== TipoSancion.AMONESTACION) {
        await manager.update(Usuario, { idUsuario: afectado.idUsuario }, {
          estado: EstadoUsuario.SUSPENDIDO,
          rolActivo: afectado.roles.includes(Rol.CLIENTE) ? Rol.CLIENTE : afectado.roles[0],
        });
      }
    });

    await this.auditService.registrarEvento(actor.idUsuario, 'CREAR_SANCION', 'sanciones_usuarios', afectado.idUsuario, {
      tipo: dto.tipo,
      motivo: dto.motivo.trim(),
      fechaFin: fechaFin?.toISOString() ?? null,
    });
    if (dto.tipo === TipoSancion.AMONESTACION) {
      await this.notificationsService.crearNotificacion({
        idUsuario: afectado.idUsuario,
        tipo: 'AMONESTACION',
        titulo: 'Has recibido una amonestación',
        mensaje: dto.motivo.trim(),
        entidadRelacionada: 'sanciones_usuarios',
        idEntidadRelacionada: afectado.idUsuario,
      });
    }
    return { message: 'Sanción registrada correctamente' };
  }

  async obtenerReportes(desde?: string, hasta?: string) {
    const fechaDesde = desde ? new Date(`${desde}T00:00:00.000Z`) : null;
    const fechaHasta = hasta ? new Date(`${hasta}T23:59:59.999Z`) : null;
    if (
      (desde && Number.isNaN(fechaDesde!.getTime())) ||
      (hasta && Number.isNaN(fechaHasta!.getTime())) ||
      (fechaDesde && fechaHasta && fechaDesde > fechaHasta)
    ) {
      throw new BadRequestException('Rango de fechas inválido');
    }

    const desdeSql = fechaDesde;
    const hastaSql = fechaHasta;
    const [solicitudes, servicios, trabajadores, reclamos, ingresos] = await Promise.all([
      this.usuarioRepository.manager.query(
        `SELECT estado, COUNT(*) AS cantidad FROM solicitudes_servicio
         WHERE ($1::timestamp IS NULL OR fecha_publicacion >= $1)
           AND ($2::timestamp IS NULL OR fecha_publicacion <= $2)
         GROUP BY estado`, [desdeSql, hastaSql]),
      this.usuarioRepository.manager.query(
        `SELECT COUNT(*) FILTER (WHERE estado = $3) AS completados,
                COUNT(*) FILTER (WHERE estado = $4) AS cancelados
         FROM servicios_programados WHERE ($1::timestamp IS NULL OR fecha_creacion >= $1)
           AND ($2::timestamp IS NULL OR fecha_creacion <= $2)`, [desdeSql, hastaSql, 'COMPLETADO', 'CANCELADO']),
      this.usuarioRepository.manager.query(
        `SELECT CASE WHEN u.estado = $3 THEN $4 ELSE p.estado_validacion END AS estado,
                COUNT(*) AS cantidad
         FROM perfiles_trabajador p JOIN usuarios u ON u.id_usuario = p.id_usuario
         WHERE ($1::timestamp IS NULL OR COALESCE(p.fecha_validacion, u.fecha_registro) >= $1)
           AND ($2::timestamp IS NULL OR COALESCE(p.fecha_validacion, u.fecha_registro) <= $2)
         GROUP BY CASE WHEN u.estado = $3 THEN $4 ELSE p.estado_validacion END`, [desdeSql, hastaSql, EstadoUsuario.SUSPENDIDO, EstadoUsuario.SUSPENDIDO]),
      this.usuarioRepository.manager.query(
        `SELECT estado, COUNT(*) AS cantidad FROM reclamos
         WHERE ($1::timestamp IS NULL OR fecha_reclamo >= $1)
           AND ($2::timestamp IS NULL OR fecha_reclamo <= $2)
         GROUP BY estado`, [desdeSql, hastaSql]),
      this.usuarioRepository.manager.query(
        `SELECT COALESCE(SUM(monto_comision), 0) AS ingresos
         FROM comisiones WHERE ($1::timestamp IS NULL OR fecha_registro >= $1)
           AND ($2::timestamp IS NULL OR fecha_registro <= $2)`, [desdeSql, hastaSql]),
    ]);
    return { solicitudes, servicios: servicios[0], trabajadores, reclamos, ingresos: ingresos[0]?.ingresos ?? 0 };
  }

  async listarAuditoria(): Promise<AuditoriaResponse[]> {
    const registros = await this.auditService.listarEventos();

    return registros.map((registro) => this.toAuditoriaResponse(registro));
  }

  private toAuditoriaResponse(registro: RegistroAuditoria): AuditoriaResponse {
    const actor = registro.usuarioActor;

    return {
      idAuditoria: registro.idAuditoria,
      accion: registro.accion,
      entidadAfectada: registro.entidadAfectada,
      idEntidadAfectada: registro.idEntidadAfectada,
      detalle: registro.detalle,
      fechaEvento: registro.fechaEvento,
      actor: actor
        ? {
            id: actor.idUsuario,
            nombres: actor.nombres,
            apellidos: actor.apellidos,
            correo: actor.correo,
          }
        : null,
    };
  }

  private async obtenerAdministrador(idUsuario: string): Promise<Usuario> {
    const usuario = await this.usuarioRepository.findOne({
      where: { idUsuario },
    });

    const esAdministrador =
      usuario !== null &&
      (usuario.roles.includes(Rol.ADMIN) ||
        usuario.roles.includes(Rol.SUPERADMIN));

    if (!usuario || !esAdministrador) {
      throw new NotFoundException('Administrador no encontrado');
    }

    return usuario;
  }

  private obtenerRondasBcrypt(): number {
    const rondas = Number(this.configService.get('BCRYPT_ROUNDS', 12));
    return Number.isFinite(rondas) && rondas >= 10 ? rondas : 12;
  }
}
