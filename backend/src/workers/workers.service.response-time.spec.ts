/// <reference types="jest" />
jest.mock('@nestjs/typeorm', () => ({
  InjectRepository: () => () => undefined,
  InjectDataSource: () => () => undefined,
}));

import { NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import { Cotizacion } from '../entities/cotizacion.entity';
import { PerfilTrabajador } from '../entities/perfil-trabajador.entity';
import { NotificationsService } from '../notifications/notifications.service';
import { WorkersService } from './workers.service';

describe('WorkersService - tiempo promedio de respuesta', () => {
  let perfilRepo: { findOne: jest.Mock };
  let cotizacionRepo: { find: jest.Mock };
  let service: WorkersService;

  beforeEach(() => {
    perfilRepo = { findOne: jest.fn() };
    cotizacionRepo = { find: jest.fn() };

    const dataSource = {
      getRepository: jest.fn((entidad: unknown) => {
        if (entidad === PerfilTrabajador) return perfilRepo;
        if (entidad === Cotizacion) return cotizacionRepo;
        return {};
      }),
    };

    service = new WorkersService(
      dataSource as unknown as DataSource,
      { registrarEvento: jest.fn() } as unknown as AuditService,
      { crearNotificacion: jest.fn() } as unknown as NotificationsService,
    );
  });

  it('lanza NotFoundException si el usuario no tiene perfil de trabajador', async () => {
    perfilRepo.findOne.mockResolvedValue(null);

    await expect(
      service.obtenerTiempoPromedioRespuesta('usuario-sin-perfil'),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(cotizacionRepo.find).not.toHaveBeenCalled();
  });

  it('retorna sin información cuando el trabajador aún no envió cotizaciones', async () => {
    perfilRepo.findOne.mockResolvedValue({ idPerfil: 'perfil-1' });
    cotizacionRepo.find.mockResolvedValue([]);

    const resultado = await service.obtenerTiempoPromedioRespuesta('usuario-1');

    expect(perfilRepo.findOne).toHaveBeenCalledWith({
      where: { usuario: { idUsuario: 'usuario-1' } },
    });
    expect(cotizacionRepo.find).toHaveBeenCalledWith({
      where: { perfil: { idPerfil: 'perfil-1' } },
      relations: { solicitud: true },
      order: { fechaEnvio: 'ASC' },
    });
    expect(resultado).toMatchObject({
      idPerfil: 'perfil-1',
      tieneInformacion: false,
      totalSolicitudesRespondidas: 0,
      totalCotizacionesEnviadas: 0,
      tiempoPromedioMinutos: null,
      tiempoPromedioSegundos: null,
    });
  });

  it('calcula el promedio con las cotizaciones enviadas por el perfil', async () => {
    perfilRepo.findOne.mockResolvedValue({ idPerfil: 'perfil-1' });
    cotizacionRepo.find.mockResolvedValue([
      {
        fechaEnvio: new Date('2026-12-10T10:02:00.000Z'),
        solicitud: {
          idSolicitud: 'sol-1',
          fechaPublicacion: new Date('2026-12-10T10:00:00.000Z'),
        },
      },
      {
        fechaEnvio: new Date('2026-12-11T12:06:00.000Z'),
        solicitud: {
          idSolicitud: 'sol-2',
          fechaPublicacion: new Date('2026-12-11T12:00:00.000Z'),
        },
      },
    ]);

    const resultado = await service.obtenerTiempoPromedioRespuesta('usuario-1');

    expect(resultado).toMatchObject({
      idPerfil: 'perfil-1',
      tieneInformacion: true,
      totalSolicitudesRespondidas: 2,
      totalCotizacionesEnviadas: 2,
      tiempoPromedioMinutos: 4,
      tiempoPromedioSegundos: 240,
      tiempoMinimoMinutos: 2,
      tiempoMaximoMinutos: 6,
      ultimaRespuestaEn: '2026-12-11T12:06:00.000Z',
    });
  });
});
