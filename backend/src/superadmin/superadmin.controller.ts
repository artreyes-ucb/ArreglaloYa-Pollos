import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { Rol } from '../common/enums/rol.enum';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Usuario } from '../entities/usuario.entity';
import { CrearSancionDto } from './dto/crear-sancion.dto';
import { CreateAdminDto } from './dto/create-admin.dto';
import { UpdateAdminEstadoDto } from './dto/update-admin-estado.dto';
import { UpdateAdminDto } from './dto/update-admin.dto';
import { SuperadminService } from './superadmin.service';

@ApiTags('Superadministración')
@ApiBearerAuth()
@Controller('superadmin')
@UseGuards(JwtAuthGuard, RolesGuard)
export class SuperadminController {
  constructor(private readonly superadminService: SuperadminService) {}

  @Get('sanctions')
  @Roles(Rol.ADMIN, Rol.SUPERADMIN)
  listarSanciones() {
    return this.superadminService.listarSanciones();
  }

  @Post('sanctions')
  @Roles(Rol.ADMIN, Rol.SUPERADMIN)
  sancionarUsuario(@CurrentUser() actor: Usuario, @Body() dto: CrearSancionDto) {
    return this.superadminService.crearSancion(actor, dto);
  }

  @Get('reports')
  @Roles(Rol.ADMIN, Rol.SUPERADMIN)
  obtenerReportes(@Query('desde') desde?: string, @Query('hasta') hasta?: string) {
    return this.superadminService.obtenerReportes(desde, hasta);
  }

  @Get('admins')
  @Roles(Rol.SUPERADMIN)
  @ApiOperation({ summary: 'Listar cuentas administrativas (CU-24)' })
  listarAdmins() {
    return this.superadminService.listarAdmins();
  }

  @Post('admins')
  @Roles(Rol.SUPERADMIN)
  @ApiOperation({ summary: 'Crear nueva cuenta de administrador (CU-24)' })
  crearAdmin(@CurrentUser() actor: Usuario, @Body() dto: CreateAdminDto) {
    return this.superadminService.crearAdmin(actor, dto);
  }

  @Patch('admins/:id/estado')
  @Roles(Rol.SUPERADMIN)
  @ApiOperation({ summary: 'Activar o desactivar cuenta administrativa (CU-24)' })
  cambiarEstadoAdmin(
    @CurrentUser() actor: Usuario,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateAdminEstadoDto,
  ) {
    return this.superadminService.actualizarAdmin(actor, id, {
      estado: dto.estado,
    });
  }

  @Patch('admins/:id')
  @Roles(Rol.SUPERADMIN)
  @ApiOperation({ summary: 'Actualizar datos, roles o estado de administrador (CU-24)' })
  actualizarAdmin(
    @CurrentUser() actor: Usuario,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateAdminDto,
  ) {
    return this.superadminService.actualizarAdmin(actor, id, dto);
  }

  @Get('audit-logs')
  @Roles(Rol.ADMIN, Rol.SUPERADMIN)
  @ApiOperation({ summary: 'Consultar historial inmutable de auditoría (HU-F22)' })
  listarAuditoria() {
    return this.superadminService.listarAuditoria();
  }
}
