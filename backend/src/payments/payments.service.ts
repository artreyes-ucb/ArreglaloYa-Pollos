import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import { TIPO_EVENTO_HISTORIAL } from '../common/constants/historial-eventos';
import { Rol } from '../common/enums/rol.enum';
import { construirEventoHistorial } from '../common/utils/historial-solicitud.util';
import { CategoriaServicio } from '../entities/categoria-servicio.entity';
import { Comision } from '../entities/comision.entity';
import { Evaluacion } from '../entities/evaluacion.entity';
import { HistorialSolicitud } from '../entities/historial-solicitud.entity';
import { Pago } from '../entities/pago.entity';
import { Reclamo } from '../entities/reclamo.entity';
import { Reembolso } from '../entities/reembolso.entity';
import { ServicioProgramado } from '../entities/servicio-programado.entity';
import { SolicitudServicio } from '../entities/solicitud-servicio.entity';
import { Usuario } from '../entities/usuario.entity';
import { NotificationsService } from '../notifications/notifications.service';
import {
  ActualizarComisionCategoriaDto,
  CancelarServicioDto,
  ConfirmarPagoBilateralDto,
  CrearEvaluacionDto,
  CrearReclamoDto,
  RegistrarAnticipoDto,
  RegistrarPagoFinalDto,
  ResolverReclamoDto,
  ResolverReembolsoDto,
  SolicitarReembolsoDto,
} from './dto/payments.dto';

const PORCENTAJE_ANTICIPO = 0.25;
const PORCENTAJE_COMISION_DEFECTO = 5.0;
const HORAS_LIMITE_CANCELACION = 3;
const DIAS_LIMITE_RECLAMO = 7;

@Injectable()
export class PaymentsService {
  constructor(
    @InjectRepository(ServicioProgramado)
    private readonly servicioRepo: Repository<ServicioProgramado>,
    @InjectRepository(SolicitudServicio)
    private readonly solicitudRepo: Repository<SolicitudServicio>,
    @InjectRepository(CategoriaServicio)
    private readonly categoriaRepo: Repository<CategoriaServicio>,
    @InjectRepository(Pago)
    private readonly pagoRepo: Repository<Pago>,
    @InjectRepository(Comision)
    private readonly comisionRepo: Repository<Comision>,
    @InjectRepository(Reembolso)
    private readonly reembolsoRepo: Repository<Reembolso>,
    @InjectRepository(Evaluacion)
    private readonly evaluacionRepo: Repository<Evaluacion>,
    @InjectRepository(Reclamo)
    private readonly reclamoRepo: Repository<Reclamo>,
    private readonly dataSource: DataSource,
    private readonly auditService: AuditService,
    private readonly notificationsService: NotificationsService,
  ) {}

  /**
   * Lista todas las categorías con su porcentaje de comisión vigente configurado.
   */
  async listarCategoriasConComision() {
    const categorias = await this.categoriaRepo.find({
      order: { idCategoria: 'ASC' },
    });

    return categorias.map((cat) => ({
      idCategoria: cat.idCategoria,
      nombre: cat.nombre,
      descripcion: cat.descripcion,
      porcentajeComision: Number(cat.porcentajeComision ?? PORCENTAJE_COMISION_DEFECTO),
    }));
  }

  /**
   * Actualiza el porcentaje de comisión vigente de una categoría sin alterar
   * las comisiones históricas ya calculadas en transacciones anteriores.
   */
  async actualizarComisionCategoria(
    admin: Usuario,
    idCategoria: number,
    dto: ActualizarComisionCategoriaDto,
  ) {
    const categoria = await this.categoriaRepo.findOne({
      where: { idCategoria },
    });
    if (!categoria) {
      throw new NotFoundException('Categoría de servicio no encontrada');
    }

    if (
      !Number.isFinite(dto.porcentajeComision) ||
      dto.porcentajeComision < 0 ||
      dto.porcentajeComision > 100
    ) {
      throw new BadRequestException(
        'El porcentaje de comisión debe estar entre 0% y 100%',
      );
    }

    const porcentajeAnterior = Number(
      categoria.porcentajeComision ?? PORCENTAJE_COMISION_DEFECTO,
    );
    const porcentajeNuevo = Number(dto.porcentajeComision.toFixed(2));

    categoria.porcentajeComision = porcentajeNuevo.toFixed(2);
    const guardada = await this.categoriaRepo.save(categoria);

    await this.auditService.registrarEvento(
      admin.idUsuario,
      'ACTUALIZAR_COMISION_CATEGORIA',
      'categorias_servicio',
      String(guardada.idCategoria),
      {
        categoria: guardada.nombre,
        porcentajeAnterior,
        porcentajeNuevo,
      },
    );

    return {
      idCategoria: guardada.idCategoria,
      nombre: guardada.nombre,
      descripcion: guardada.descripcion,
      porcentajeComision: Number(guardada.porcentajeComision),
    };
  }

  /**
   * CU-21: Listar servicios contratados/programados del usuario (Cliente, Trabajador o Admin)
   * junto con sus pagos, comisión, evaluación y reclamos.
   */
  async listarMisServicios(usuario: Usuario) {
    const qb = this.servicioRepo
      .createQueryBuilder('sp')
      .leftJoinAndSelect('sp.cotizacion', 'cotizacion')
      .leftJoinAndSelect('sp.solicitud', 'solicitud')
      .leftJoinAndSelect('solicitud.cliente', 'cliente')
      .leftJoinAndSelect('solicitud.categoria', 'categoria')
      .leftJoinAndSelect('solicitud.zona', 'zona')
      .leftJoinAndSelect('sp.perfil', 'perfil')
      .leftJoinAndSelect('perfil.usuario', 'trabajador')
      .orderBy('sp.fechaCreacion', 'DESC');

    if (usuario.rolActivo === Rol.CLIENTE) {
      qb.where('cliente.idUsuario = :idUsuario', { idUsuario: usuario.idUsuario });
    } else if (usuario.rolActivo === Rol.TRABAJADOR) {
      qb.where('trabajador.idUsuario = :idUsuario', { idUsuario: usuario.idUsuario });
    }

    const servicios = await qb.getMany();
    const resultados = await Promise.all(
      servicios.map((sp) => this.enriquecerServicio(sp)),
    );
    return resultados;
  }

  /**
   * Tarjeta 1 [CU-04][HU-F08][RN-08]: Calcular y registrar anticipo del 25%.
   */
  async registrarAnticipo(
    usuario: Usuario,
    idProgramacion: string,
    dto: RegistrarAnticipoDto,
  ) {
    const sp = await this.obtenerServicioConRelaciones(idProgramacion);
    this.verificarClienteDelServicio(sp, usuario);

    if (sp.estado === 'CANCELADO') {
      throw new BadRequestException('No se puede registrar anticipo en un servicio cancelado');
    }

    const anticipoExistente = await this.pagoRepo.findOne({
      where: { idProgramacion, tipo: 'ANTICIPO_25' },
    });
    if (anticipoExistente) {
      throw new BadRequestException('El anticipo del 25% ya fue registrado para este servicio');
    }

    const precioBaseCotizacion = sp.cotizacion
      ? Number(sp.cotizacion.precioTotal)
      : Number(sp.precioAcordado);

    let precioFinalAcordado = Number(dto.precioAcordado);
    if (precioBaseCotizacion > 0) {
      if (Math.abs(precioFinalAcordado - precioBaseCotizacion) >= 0.01) {
        throw new BadRequestException(
          `El precio acordado debe coincidir con la cotización aceptada (Bs. ${precioBaseCotizacion.toFixed(2)})`,
        );
      }
      precioFinalAcordado = precioBaseCotizacion;
    }

    const montoAnticipo = Number((precioFinalAcordado * PORCENTAJE_ANTICIPO).toFixed(2));

    sp.precioAcordado = precioFinalAcordado.toFixed(2);
    await this.servicioRepo.save(sp);

    const pago = this.pagoRepo.create({
      cotizacion: sp.cotizacion ?? null,
      solicitud: sp.solicitud,
      idProgramacion: sp.idProgramacion,
      programacion: sp,
      tipo: 'ANTICIPO_25',
      monto: montoAnticipo.toFixed(2),
      comisionPlataforma: '0.00',
      montoReportadoCliente: montoAnticipo.toFixed(2),
      confirmadoCliente: true,
      fechaConfirmacionCliente: new Date(),
      confirmadoTrabajador: false,
      estado: 'PENDIENTE',
      referencia: dto.referencia?.trim() || null,
    });

    const guardado = await this.pagoRepo.save(pago);

    await this.auditService.registrarEvento(
      usuario.idUsuario,
      'REGISTRAR_ANTICIPO_25',
      'pagos',
      guardado.idPago,
      { idProgramacion, precioAcordado: dto.precioAcordado, montoAnticipo },
    );

    await this.notificationsService.crearNotificacion({
      idUsuario: sp.perfil.usuario.idUsuario,
      tipo: 'ANTICIPO_REGISTRADO',
      titulo: 'Anticipo del 25% registrado',
      mensaje: `El cliente registró el anticipo de Bs. ${montoAnticipo.toFixed(2)}. Confirma la recepción para conciliar el pago.`,
      entidadRelacionada: 'servicios_programados',
      idEntidadRelacionada: sp.idProgramacion,
    });

    return guardado;
  }

  /**
   * Registrar pago final del servicio (saldo restante).
   */
  async registrarPagoFinal(
    usuario: Usuario,
    idProgramacion: string,
    dto: RegistrarPagoFinalDto,
  ) {
    const sp = await this.obtenerServicioConRelaciones(idProgramacion);
    this.verificarClienteDelServicio(sp, usuario);

    if (sp.estado === 'CANCELADO' || sp.estado === 'COMPLETADO') {
      throw new BadRequestException(
        `No se puede registrar pago final en un servicio en estado ${sp.estado}`,
      );
    }

    const anticipo = await this.pagoRepo.findOne({
      where: { idProgramacion, tipo: 'ANTICIPO_25' },
    });
    if (!anticipo) {
      throw new BadRequestException(
        'Debes registrar y conciliar el anticipo del 25% antes de registrar el pago final',
      );
    }
    if (anticipo.estado !== 'CONCILIADO') {
      throw new BadRequestException(
        `El anticipo del 25% debe estar CONCILIADO por ambas partes antes de registrar el pago final (estado actual: ${anticipo.estado})`,
      );
    }

    const pagoFinalExistente = await this.pagoRepo.findOne({
      where: { idProgramacion, tipo: 'PAGO_FINAL' },
    });
    if (pagoFinalExistente) {
      throw new BadRequestException('El pago final ya fue registrado para este servicio');
    }

    const precioAcordado = sp.cotizacion
      ? Number(sp.cotizacion.precioTotal)
      : Number(sp.precioAcordado);

    if (precioAcordado > 0) {
      const saldoEsperado = Number((precioAcordado - Number(anticipo.monto)).toFixed(2));
      const montoIngresado = Number(dto.monto);
      if (Math.abs(montoIngresado - saldoEsperado) >= 0.01) {
        throw new BadRequestException(
          `El monto del pago final debe cubrir exactamente el saldo pendiente (Bs. ${saldoEsperado.toFixed(2)})`,
        );
      }
    }

    const pago = this.pagoRepo.create({
      cotizacion: sp.cotizacion ?? null,
      solicitud: sp.solicitud,
      idProgramacion: sp.idProgramacion,
      programacion: sp,
      tipo: 'PAGO_FINAL',
      monto: dto.monto.toFixed(2),
      comisionPlataforma: '0.00',
      montoReportadoCliente: dto.monto.toFixed(2),
      confirmadoCliente: true,
      fechaConfirmacionCliente: new Date(),
      confirmadoTrabajador: false,
      estado: 'PENDIENTE',
      referencia: dto.referencia?.trim() || null,
    });

    const guardado = await this.pagoRepo.save(pago);

    await this.auditService.registrarEvento(
      usuario.idUsuario,
      'REGISTRAR_PAGO_FINAL',
      'pagos',
      guardado.idPago,
      { idProgramacion, monto: dto.monto },
    );

    await this.notificationsService.crearNotificacion({
      idUsuario: sp.perfil.usuario.idUsuario,
      tipo: 'PAGO_FINAL_REGISTRADO',
      titulo: 'Pago final registrado',
      mensaje: `El cliente registró el pago final de Bs. ${dto.monto.toFixed(2)}. Confirma el monto recibido.`,
      entidadRelacionada: 'servicios_programados',
      idEntidadRelacionada: sp.idProgramacion,
    });

    return guardado;
  }

  /**
   * Tarjeta 2 [CU-18][HU-F14][RNF-06]: Confirmación manual bilateral de pagos
   * con detección automática de PENDIENTE, CONCILIADO o DISCREPANTE.
   */
  async confirmarPagoBilateral(
    usuario: Usuario,
    idPago: string,
    dto: ConfirmarPagoBilateralDto,
  ) {
    const pago = await this.pagoRepo.findOne({
      where: { idPago },
      relations: {
        programacion: {
          solicitud: { cliente: true, categoria: true },
          perfil: { usuario: true },
        },
      },
    });

    if (!pago || !pago.programacion) {
      throw new NotFoundException('Pago no encontrado');
    }

    const sp = pago.programacion;
    const esCliente = sp.solicitud.cliente.idUsuario === usuario.idUsuario;
    const esTrabajador = sp.perfil.usuario.idUsuario === usuario.idUsuario;

    if (!esCliente && !esTrabajador) {
      throw new ForbiddenException('No participas en este servicio para confirmar el pago');
    }

    if (pago.estado === 'CONCILIADO') {
      throw new BadRequestException('Este pago ya se encuentra CONCILIADO y no admite modificaciones');
    }

    const ahora = new Date();
    if (esCliente && usuario.rolActivo === Rol.CLIENTE) {
      pago.montoReportadoCliente = dto.montoReportado.toFixed(2);
      pago.confirmadoCliente = true;
      pago.fechaConfirmacionCliente = ahora;
    } else if (esTrabajador && usuario.rolActivo === Rol.TRABAJADOR) {
      pago.montoReportadoTrabajador = dto.montoReportado.toFixed(2);
      pago.confirmadoTrabajador = true;
      pago.fechaConfirmacionTrabajador = ahora;
    } else {
      throw new ForbiddenException('Cambia a tu rol correspondiente (Cliente o Trabajador) para confirmar');
    }

    if (dto.referencia?.trim()) {
      pago.referencia = dto.referencia.trim();
    }

    // Regla RNF-06: Solo se marca CONCILIADO si ambas partes confirmaron el mismo monto.
    if (pago.confirmadoCliente && pago.confirmadoTrabajador) {
      const mCliente = Number(pago.montoReportadoCliente);
      const mTrabajador = Number(pago.montoReportadoTrabajador);
      if (Math.abs(mCliente - mTrabajador) < 0.01) {
        pago.estado = 'CONCILIADO';
      } else {
        pago.estado = 'DISCREPANTE';
      }
    } else {
      pago.estado = 'PENDIENTE';
    }

    const guardado = await this.pagoRepo.save(pago);

    await this.auditService.registrarEvento(
      usuario.idUsuario,
      'CONFIRMAR_PAGO_BILATERAL',
      'pagos',
      guardado.idPago,
      {
        rol: usuario.rolActivo,
        montoReportado: dto.montoReportado,
        estadoResultante: guardado.estado,
      },
    );

    // Si el servicio ya está completado y el pago final se concilió, calcular comisión dinámica
    if (guardado.tipo === 'PAGO_FINAL' && guardado.estado === 'CONCILIADO' && sp.estado === 'COMPLETADO') {
      await this.calcularComisionInterna(sp, usuario.idUsuario);
    }

    return guardado;
  }

  /**
   * [CU-18][Sección 11.5.1]: Administrador concilia manualmente un pago DISCREPANTE.
   */
  async resolverDiscrepanciaPagoAdmin(
    admin: Usuario,
    idPago: string,
    dto: ConfirmarPagoBilateralDto,
  ) {
    const pago = await this.pagoRepo.findOne({
      where: { idPago },
      relations: {
        programacion: {
          solicitud: { cliente: true, categoria: true },
          perfil: { usuario: true },
        },
      },
    });

    if (!pago || !pago.programacion) {
      throw new NotFoundException('Pago no encontrado');
    }

    if (pago.estado !== 'DISCREPANTE') {
      throw new BadRequestException('Solo se pueden conciliar administrativamente pagos en estado DISCREPANTE');
    }

    const sp = pago.programacion;
    const montoVerificado = Number(dto.montoReportado).toFixed(2);
    const ahora = new Date();

    pago.monto = montoVerificado;
    pago.montoReportadoCliente = montoVerificado;
    pago.montoReportadoTrabajador = montoVerificado;
    pago.confirmadoCliente = true;
    pago.confirmadoTrabajador = true;
    pago.fechaConfirmacionCliente = pago.fechaConfirmacionCliente ?? ahora;
    pago.fechaConfirmacionTrabajador = pago.fechaConfirmacionTrabajador ?? ahora;
    pago.estado = 'CONCILIADO';
    if (dto.referencia?.trim()) {
      pago.referencia = dto.referencia.trim();
    }

    const guardado = await this.pagoRepo.save(pago);

    await this.auditService.registrarEvento(
      admin.idUsuario,
      'RESOLVER_DISCREPANCIA_PAGO',
      'pagos',
      guardado.idPago,
      {
        idProgramacion: sp.idProgramacion,
        montoConciliado: montoVerificado,
        referencia: guardado.referencia,
      },
    );

    await this.notificationsService.crearNotificacionesMasivas([
      {
        idUsuario: sp.solicitud.cliente.idUsuario,
        tipo: 'PAGO_CONCILIADO_ADMIN',
        titulo: 'Discrepancia de pago resuelta',
        mensaje: `Administración concilió el pago (${pago.tipo}) por Bs. ${montoVerificado}.`,
        entidadRelacionada: 'servicios_programados',
        idEntidadRelacionada: sp.idProgramacion,
      },
      {
        idUsuario: sp.perfil.usuario.idUsuario,
        tipo: 'PAGO_CONCILIADO_ADMIN',
        titulo: 'Discrepancia de pago resuelta',
        mensaje: `Administración concilió el pago (${pago.tipo}) por Bs. ${montoVerificado}.`,
        entidadRelacionada: 'servicios_programados',
        idEntidadRelacionada: sp.idProgramacion,
      },
    ]);

    if (guardado.tipo === 'PAGO_FINAL' && sp.estado === 'COMPLETADO') {
      await this.calcularComisionInterna(sp, admin.idUsuario);
    }

    return guardado;
  }

  /**
   * Tarjeta 3 [CU-20][RN-09]: Calcular y registrar comisión dinámica según la categoría
   * del servicio, congelando el porcentaje histórico aplicado en la transacción.
   */
  async calcularComision(usuario: Usuario, idProgramacion: string) {
    const sp = await this.obtenerServicioConRelaciones(idProgramacion);
    if (sp.estado !== 'COMPLETADO') {
      throw new BadRequestException(
        'La comisión solo se calcula sobre servicios completados',
      );
    }
    await this.verificarConciliacionEconomicaCompleta(sp);
    return this.calcularComisionInterna(sp, usuario.idUsuario);
  }

  private async calcularComisionInterna(sp: ServicioProgramado, idActor: string) {
    // Si la comisión ya existe, se devuelve intacta conservando su porcentaje histórico
    const existente = await this.comisionRepo.findOne({
      where: { idProgramacion: sp.idProgramacion },
    });
    if (existente) {
      return existente;
    }

    const precioFinal = Number(sp.precioAcordado);
    if (precioFinal <= 0) {
      throw new BadRequestException('El servicio no tiene un precio acordado válido para calcular comisión');
    }

    // Obtener porcentaje dinámico vigente de la categoría del servicio
    let porcentajeAplicado = PORCENTAJE_COMISION_DEFECTO;
    const idCategoria = sp.solicitud?.categoria?.idCategoria;

    if (idCategoria) {
      const categoriaActual = await this.categoriaRepo.findOne({
        where: { idCategoria },
      });
      if (categoriaActual && categoriaActual.porcentajeComision !== undefined) {
        porcentajeAplicado = Number(categoriaActual.porcentajeComision);
      }
    } else if (sp.solicitud?.categoria?.porcentajeComision !== undefined) {
      porcentajeAplicado = Number(sp.solicitud.categoria.porcentajeComision);
    }

    const montoComision = Number(((precioFinal * porcentajeAplicado) / 100).toFixed(2));
    const montoNetoTrabajador = Number((precioFinal - montoComision).toFixed(2));

    const comision = this.comisionRepo.create({
      idProgramacion: sp.idProgramacion,
      programacion: sp,
      precioFinal: precioFinal.toFixed(2),
      porcentaje: porcentajeAplicado.toFixed(2),
      montoComision: montoComision.toFixed(2),
      montoNetoTrabajador: montoNetoTrabajador.toFixed(2),
      estado: 'REGISTRADA',
    });

    const guardada = await this.comisionRepo.save(comision);

    await this.auditService.registrarEvento(
      idActor,
      'CALCULAR_COMISION_DINAMICA',
      'comisiones',
      guardada.idComision,
      {
        idProgramacion: sp.idProgramacion,
        categoria: sp.solicitud?.categoria?.nombre ?? 'Sin categoría',
        porcentajeAplicado,
        precioFinal,
        montoComision,
        montoNetoTrabajador,
      },
    );

    return guardada;
  }

  /**
   * Tarjeta 5 [CU-06][HU-F12]: Trabajador declara servicio terminado.
   */
  async marcarTerminadoPorTrabajador(usuario: Usuario, idProgramacion: string) {
    const sp = await this.obtenerServicioConRelaciones(idProgramacion);
    if (sp.perfil.usuario.idUsuario !== usuario.idUsuario) {
      throw new ForbiddenException('Solo el trabajador asignado puede marcar el servicio como terminado');
    }
    if (sp.estado === 'CANCELADO' || sp.estado === 'COMPLETADO') {
      throw new BadRequestException(`El servicio ya está en estado ${sp.estado}`);
    }

    const estadoAnteriorServicio = sp.estado;
    sp.marcadoTerminadoPorTrabajador = true;
    sp.fechaDeclaracionTrabajador = new Date();
    sp.estado = 'EN_PROCESO';

    await this.dataSource.transaction(async (manager) => {
      await manager.getRepository(ServicioProgramado).save(sp);
      await manager.getRepository(HistorialSolicitud).save(
        manager.getRepository(HistorialSolicitud).create(
          construirEventoHistorial({
            idSolicitud: sp.solicitud.idSolicitud,
            actor: usuario,
            tipoEvento: TIPO_EVENTO_HISTORIAL.SERVICIO_EN_PROCESO,
            estadoAnterior: sp.solicitud.estado,
            estadoNuevo: sp.solicitud.estado,
            detalle: {
              idProgramacion: sp.idProgramacion,
              estadoServicioAnterior: estadoAnteriorServicio,
              estadoServicioNuevo: sp.estado,
            },
          }),
        ),
      );
    });

    await this.auditService.registrarEvento(
      usuario.idUsuario,
      'TRABAJADOR_MARCA_TERMINADO',
      'servicios_programados',
      sp.idProgramacion,
      { fechaDeclaracion: sp.fechaDeclaracionTrabajador },
    );

    await this.notificationsService.crearNotificacion({
      idUsuario: sp.solicitud.cliente.idUsuario,
      tipo: 'SERVICIO_TERMINADO_TRABAJADOR',
      titulo: 'El trabajador marcó el servicio como terminado',
      mensaje: 'Revisa el trabajo realizado y confirma su conclusión para cerrar el servicio o evaluar.',
      entidadRelacionada: 'servicios_programados',
      idEntidadRelacionada: sp.idProgramacion,
    });

    return this.enriquecerServicio(sp);
  }

  /**
   * Tarjeta 5 [CU-06][HU-F13]: Cliente confirma conclusión del servicio (Cierre dual).
   */
  async confirmarConclusionPorCliente(usuario: Usuario, idProgramacion: string) {
    const sp = await this.obtenerServicioConRelaciones(idProgramacion);
    this.verificarClienteDelServicio(sp, usuario);

    if (!sp.marcadoTerminadoPorTrabajador) {
      throw new BadRequestException(
        'El trabajador debe marcar primero el servicio como terminado antes de confirmar la conclusión',
      );
    }
    if (sp.estado === 'CANCELADO' || sp.estado === 'COMPLETADO') {
      throw new BadRequestException(`El servicio ya está en estado ${sp.estado}`);
    }

    // Regla CU-06 / RNF-06: No permitir cierre dual sin anticipo y pago final conciliados bilateralmente
    await this.verificarConciliacionEconomicaCompleta(sp);

    const estadoAnteriorSolicitud = sp.solicitud.estado;
    sp.confirmadoPorCliente = true;
    sp.fechaConfirmacionCliente = new Date();
    sp.estado = 'COMPLETADO';
    sp.solicitud.estado = 'COMPLETADA';

    await this.dataSource.transaction(async (manager) => {
      await manager.getRepository(ServicioProgramado).save(sp);
      await manager.getRepository(SolicitudServicio).save(sp.solicitud);
      await manager.getRepository(HistorialSolicitud).save(
        manager.getRepository(HistorialSolicitud).create(
          construirEventoHistorial({
            idSolicitud: sp.solicitud.idSolicitud,
            actor: usuario,
            tipoEvento: TIPO_EVENTO_HISTORIAL.SERVICIO_COMPLETADO,
            estadoAnterior: estadoAnteriorSolicitud,
            estadoNuevo: 'COMPLETADA',
            detalle: { idProgramacion: sp.idProgramacion },
          }),
        ),
      );
    });

    let comisionCalculada: Comision | null = null;
    if (Number(sp.precioAcordado) > 0) {
      comisionCalculada = await this.calcularComisionInterna(sp, usuario.idUsuario);
    }

    await this.auditService.registrarEvento(
      usuario.idUsuario,
      'CLIENTE_CONFIRMA_CONCLUSION',
      'servicios_programados',
      sp.idProgramacion,
      { fechaConfirmacion: sp.fechaConfirmacionCliente },
    );

    const porcentajeMsg = comisionCalculada
      ? `${Number(comisionCalculada.porcentaje).toFixed(2)}%`
      : 'la tarifa de la categoría';

    await this.notificationsService.crearNotificacion({
      idUsuario: sp.perfil.usuario.idUsuario,
      tipo: 'SERVICIO_COMPLETADO',
      titulo: 'Servicio confirmado y completado',
      mensaje: `El cliente confirmó la conclusión del servicio. Se registró la comisión dinámica del ${porcentajeMsg}.`,
      entidadRelacionada: 'servicios_programados',
      idEntidadRelacionada: sp.idProgramacion,
    });

    return this.enriquecerServicio(sp);
  }

  /**
   * Tarjeta 4 [CU-17][RN-13]: Cancelar servicio contratado validando límite de 3 horas antes de la cita.
   */
  async cancelarServicioContratado(
    usuario: Usuario,
    idProgramacion: string,
    dto: CancelarServicioDto,
  ) {
    const sp = await this.obtenerServicioConRelaciones(idProgramacion);
    const esCliente = sp.solicitud.cliente.idUsuario === usuario.idUsuario;
    const esTrabajador = sp.perfil.usuario.idUsuario === usuario.idUsuario;

    if (!esCliente && !esTrabajador) {
      throw new ForbiddenException('No tienes permiso para cancelar este servicio');
    }
    if (sp.estado === 'COMPLETADO' || sp.estado === 'CANCELADO') {
      throw new BadRequestException(`No se puede cancelar un servicio en estado ${sp.estado}`);
    }

    const fechaHoraCita = new Date(`${sp.fechaServicio}T${sp.horaInicio}`);
    const horasRestantes = (fechaHoraCita.getTime() - Date.now()) / (1000 * 60 * 60);

    if (esCliente && horasRestantes < HORAS_LIMITE_CANCELACION) {
      throw new BadRequestException(
        `Solo se permite cancelar hasta ${HORAS_LIMITE_CANCELACION} horas antes de la cita programada.`,
      );
    }

    const estadoAnteriorSolicitud = sp.solicitud.estado;
    sp.estado = 'CANCELADO';
    sp.motivoCancelacion = dto.motivo.trim();
    sp.canceladoPorUsuarioId = usuario.idUsuario;
    sp.fechaCancelacion = new Date();
    sp.solicitud.estado = 'CANCELADA';

    await this.dataSource.transaction(async (manager) => {
      await manager.getRepository(ServicioProgramado).save(sp);
      await manager.getRepository(SolicitudServicio).save(sp.solicitud);
      await manager.getRepository(HistorialSolicitud).save(
        manager.getRepository(HistorialSolicitud).create(
          construirEventoHistorial({
            idSolicitud: sp.solicitud.idSolicitud,
            actor: usuario,
            tipoEvento: TIPO_EVENTO_HISTORIAL.SERVICIO_CANCELADO,
            estadoAnterior: estadoAnteriorSolicitud,
            estadoNuevo: 'CANCELADA',
            detalle: {
              idProgramacion: sp.idProgramacion,
              motivo: sp.motivoCancelacion,
            },
          }),
        ),
      );
    });

    await this.auditService.registrarEvento(
      usuario.idUsuario,
      'CANCELAR_SERVICIO_CONTRATADO',
      'servicios_programados',
      sp.idProgramacion,
      { motivo: sp.motivoCancelacion, horasRestantes: Number(horasRestantes.toFixed(2)) },
    );

    const idContraparte = esCliente
      ? sp.perfil.usuario.idUsuario
      : sp.solicitud.cliente.idUsuario;

    await this.notificationsService.crearNotificacion({
      idUsuario: idContraparte,
      tipo: 'SERVICIO_CANCELADO',
      titulo: 'Servicio contratado cancelado',
      mensaje: `El servicio del ${sp.fechaServicio} fue cancelado. Motivo: ${sp.motivoCancelacion}`,
      entidadRelacionada: 'servicios_programados',
      idEntidadRelacionada: sp.idProgramacion,
    });

    return this.enriquecerServicio(sp);
  }

  /**
   * Tarjeta 4 [CU-19]: Solicitar reembolso de anticipo tras cancelación válida.
   */
  async solicitarReembolso(
    usuario: Usuario,
    idProgramacion: string,
    dto: SolicitarReembolsoDto,
  ) {
    const sp = await this.obtenerServicioConRelaciones(idProgramacion);
    this.verificarClienteDelServicio(sp, usuario);

    if (sp.estado !== 'CANCELADO') {
      throw new BadRequestException('Solo se puede solicitar reembolso de un servicio cancelado');
    }

    const anticipo = await this.pagoRepo.findOne({
      where: { idProgramacion, tipo: 'ANTICIPO_25' },
    });
    if (!anticipo) {
      throw new BadRequestException('No existe un anticipo registrado para este servicio');
    }

    const yaExiste = await this.reembolsoRepo.findOne({
      where: { idProgramacion },
    });
    if (yaExiste) {
      throw new BadRequestException('Ya existe una solicitud de reembolso para este servicio');
    }

    const reembolso = this.reembolsoRepo.create({
      idProgramacion: sp.idProgramacion,
      programacion: sp,
      idPago: anticipo.idPago,
      pago: anticipo,
      idCliente: usuario.idUsuario,
      cliente: usuario,
      montoSolicitado: anticipo.monto,
      motivo: dto.motivo.trim(),
      estado: 'PENDIENTE',
    });

    const guardado = await this.reembolsoRepo.save(reembolso);

    await this.auditService.registrarEvento(
      usuario.idUsuario,
      'SOLICITAR_REEMBOLSO',
      'reembolsos',
      guardado.idReembolso,
      { idProgramacion, montoSolicitado: anticipo.monto },
    );

    return guardado;
  }

  /**
   * Tarjeta 4 [CU-19]: Administrador resuelve solicitud de reembolso.
   */
  async resolverReembolso(
    admin: Usuario,
    idReembolso: string,
    dto: ResolverReembolsoDto,