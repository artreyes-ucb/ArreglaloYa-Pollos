jest.mock('@nestjs/typeorm', () => ({
  InjectRepository: () => () => undefined,
}));

jest.mock('@nestjs/config', () => ({
  ConfigService: class ConfigService {},
}));

jest.mock('@nestjs/jwt', () => ({
  JwtService: class JwtService {},
}));

jest.mock('bcrypt', () => ({
  hash: jest.fn().mockResolvedValue('hashed-secret'),
  compare: jest.fn(),
}));

import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcrypt';
import { AuditService } from '../audit/audit.service';
import { EstadoUsuario } from '../common/enums/estado-usuario.enum';
import { Rol } from '../common/enums/rol.enum';
import { AuthService } from './auth.service';
import { TokenService } from './token.service';

describe('AuthService (Bloque 3 - Pruebas Unitarias)', () => {
  let service: AuthService;
  let usuarioRepo: Record<string, jest.Mock>;
  let perfilTrabajadorRepo: Record<string, jest.Mock>;
  let tokenService: { generarToken: jest.Mock };
  let auditService: { registrarEvento: jest.Mock };
  let configService: { get: jest.Mock };
  let qbMock: Record<string, jest.Mock>;

  beforeEach(() => {
    qbMock = {
      addSelect: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      getOne: jest.fn(),
    };

    usuarioRepo = {
      findOne: jest.fn(),
      create: jest.fn((data: Record<string, unknown>) => ({
        idUsuario: 'user-uuid-1',
        ...data,
      })),
      save: jest.fn((u: Record<string, unknown>) => Promise.resolve(u)),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
      createQueryBuilder: jest.fn(() => qbMock),
    };

    perfilTrabajadorRepo = {
      create: jest.fn((data: Record<string, unknown>) => data),
      save: jest.fn((p: Record<string, unknown>) => Promise.resolve(p)),
    };

    tokenService = {
      generarToken: jest.fn().mockResolvedValue('jwt-token-valido'),
    };
    auditService = {
      registrarEvento: jest.fn().mockResolvedValue(undefined),
    };
    configService = {
      get: jest.fn((_key: string, defVal: unknown) => defVal),
    };

    service = new AuthService(
      usuarioRepo as never,
      perfilTrabajadorRepo as never,
      tokenService as unknown as TokenService,
      auditService as unknown as AuditService,
      configService as unknown as ConfigService,
    );
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('register (CU-01 / Registro)', () => {
    it('registra un cliente estándar sin crear perfil de trabajador y normaliza el correo', async () => {
      usuarioRepo.findOne.mockResolvedValue(null);

      const res = await service.register({
        nombres: 'Lucía',
        apellidos: 'Mendoza',
        correo: '  LUCIA@Ejemplo.COM ',
        telefono: '71234567',
        contrasena: 'Password123!',
        registrarseComoTrabajador: false,
      });

      expect(res.usuario.correo).toBe('lucia@ejemplo.com');
      expect(res.usuario.roles).toEqual([Rol.CLIENTE]);
      expect(res.usuario.rolActivo).toBe(Rol.CLIENTE);
      expect(perfilTrabajadorRepo.save).not.toHaveBeenCalled();
      expect(auditService.registrarEvento).toHaveBeenCalledWith(
        'user-uuid-1',
        'REGISTRO_USUARIO',
        'usuarios',
        'user-uuid-1',
        expect.objectContaining({ perfilTrabajadorCreado: false }),
      );
    });

    it('crea perfil de trabajador en estado PENDIENTE cuando se registra como trabajador', async () => {
      usuarioRepo.findOne.mockResolvedValue(null);

      const res = await service.register({
        nombres: 'Mario',
        apellidos: 'Torrico',
        correo: 'mario@ejemplo.com',
        telefono: '72223344',
        contrasena: 'Password123!',
        registrarseComoTrabajador: true,
      });

      expect(res.usuario.roles).toEqual([Rol.CLIENTE, Rol.TRABAJADOR]);
      expect(perfilTrabajadorRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({ estadoValidacion: 'PENDIENTE' }),
      );
      expect(perfilTrabajadorRepo.save).toHaveBeenCalled();
    });

    it('rechaza con ConflictException cuando el correo ya está registrado', async () => {
      usuarioRepo.findOne.mockResolvedValue({
        idUsuario: 'existente',
        correo: 'repetido@ejemplo.com',
      });

      await expect(
        service.register({
          nombres: 'Ana',
          apellidos: 'Vargas',
          correo: 'repetido@ejemplo.com',
          telefono: '70001111',
          contrasena: 'Password123!',
        }),
      ).rejects.toThrow(ConflictException);
    });
  });

  describe('login (Autenticación)', () => {
    it('devuelve access_token y datos públicos cuando credenciales y estado son válidos', async () => {
      qbMock.getOne.mockResolvedValue({
        idUsuario: 'user-1',
        nombres: 'Ana',
        apellidos: 'Pérez',
        correo: 'ana@ejemplo.com',
        telefono: '71112233',
        contrasenaHash: 'hashed-secret',
        roles: [Rol.CLIENTE],
        rolActivo: Rol.CLIENTE,
        estado: EstadoUsuario.ACTIVO,
      });
      (bcrypt.compare as jest.Mock).mockResolvedValue(true);

      const res = await service.login({
        correo: 'ANA@ejemplo.com',
        contrasena: 'Password123!',
      });

      expect(res.access_token).toBe('jwt-token-valido');
      expect(res.usuario.id).toBe('user-1');
      expect(res.usuario).not.toHaveProperty('contrasenaHash');
    });

    it('rechaza con UnauthorizedException cuando la contraseña no coincide', async () => {
      qbMock.getOne.mockResolvedValue({
        idUsuario: 'user-1',
        contrasenaHash: 'hashed-secret',
        estado: EstadoUsuario.ACTIVO,
      });
      (bcrypt.compare as jest.Mock).mockResolvedValue(false);

      await expect(
        service.login({ correo: 'ana@ejemplo.com', contrasena: 'incorrecta' }),
      ).rejects.toThrow(UnauthorizedException);
    });

    it('rechaza con ForbiddenException si la cuenta está SUSPENDIDA o INACTIVA', async () => {
      qbMock.getOne.mockResolvedValue({
        idUsuario: 'user-1',
        contrasenaHash: 'hashed-secret',
        estado: EstadoUsuario.SUSPENDIDO,
      });
      (bcrypt.compare as jest.Mock).mockResolvedValue(true);

      await expect(
        service.login({
          correo: 'ana@ejemplo.com',
          contrasena: 'Password123!',
        }),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('forgotPassword y resetPassword (CU-12)', () => {
    it('devuelve respuesta neutra en forgotPassword cuando el correo no existe (sin filtrar usuarios)', async () => {
      usuarioRepo.findOne.mockResolvedValue(null);

      const res = await service.forgotPassword({
        correo: 'noexiste@ejemplo.com',
      });

      expect(res.message).toContain('Si el correo está registrado');
      expect(res.codigo).toBeUndefined();
      expect(usuarioRepo.update).not.toHaveBeenCalled();
    });

    it('genera código de 6 dígitos hasheado en forgotPassword y oculta el código en producción', async () => {
      usuarioRepo.findOne.mockResolvedValue({
        idUsuario: 'user-1',
        correo: 'ana@ejemplo.com',
      });

      const resDev = await service.forgotPassword({ correo: 'ana@ejemplo.com' });

      expect(resDev.codigo).toMatch(/^\d{6}$/);
      expect(resDev.expiraEnMinutos).toBe(15);
      expect(usuarioRepo.update).toHaveBeenCalledWith(
        { idUsuario: 'user-1' },
        expect.objectContaining({ resetToken: 'hashed-secret' }),
      );
      expect(auditService.registrarEvento).toHaveBeenCalledWith(
        'user-1',
        'SOLICITUD_RECUPERACION_CONTRASENA',
        'usuarios',
        'user-1',
        expect.objectContaining({ correo: 'ana@ejemplo.com' }),
      );

      configService.get.mockImplementation((key: string, defVal: unknown) =>
        key === 'NODE_ENV' ? 'production' : defVal,
      );
      const resProd = await service.forgotPassword({ correo: 'ana@ejemplo.com' });
      expect(resProd.codigo).toBeUndefined();
    });

    it('rechaza con BadRequestException si el código de recuperación es inválido o expiró', async () => {
      qbMock.getOne.mockResolvedValue({
        idUsuario: 'user-1',
        correo: 'ana@ejemplo.com',
        resetToken: 'hashed-123456',
        resetTokenExpira: new Date(Date.now() - 60_000),
      });
      (bcrypt.compare as jest.Mock).mockResolvedValue(true);

      await expect(
        service.resetPassword({
          correo: 'ana@ejemplo.com',
          codigo: '123456',
          nuevaContrasena: 'NuevaPassword123!',
        }),
      ).rejects.toThrow(BadRequestException);

      qbMock.getOne.mockResolvedValue({
        idUsuario: 'user-1',
        correo: 'ana@ejemplo.com',
        resetToken: 'hashed-123456',
        resetTokenExpira: new Date(Date.now() + 10 * 60_000),
      });
      (bcrypt.compare as jest.Mock).mockResolvedValue(false);

      await expect(
        service.resetPassword({
          correo: 'ana@ejemplo.com',
          codigo: '000000',
          nuevaContrasena: 'NuevaPassword123!',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('restablece la contraseña cuando el código coincide vía bcrypt y está vigente', async () => {
      qbMock.getOne.mockResolvedValue({
        idUsuario: 'user-1',
        correo: 'ana@ejemplo.com',
        resetToken: 'hashed-123456',
        resetTokenExpira: new Date(Date.now() + 10 * 60_000),
      });
      (bcrypt.compare as jest.Mock).mockResolvedValue(true);

      const res = await service.resetPassword({
        correo: 'ana@ejemplo.com',
        codigo: '123456',
        nuevaContrasena: 'NuevaPassword123!',
      });

      expect(bcrypt.compare).toHaveBeenCalledWith('123456', 'hashed-123456');
      expect(res.message).toContain('restablecida correctamente');
      expect(usuarioRepo.update).toHaveBeenCalledWith(
        { idUsuario: 'user-1' },
        {
          contrasenaHash: 'hashed-secret',
          resetToken: null,
          resetTokenExpira: null,
        },
      );
    });
  });
});
