/// <reference types="jest" />

import {
  calcularMetricasTiempoRespuesta,
  RespuestaSolicitudTrabajador,
} from './workers-response-time.util';

describe('calcularMetricasTiempoRespuesta', () => {
  it('devuelve un resultado sin información cuando no hay respuestas', () => {
    const resultado = calcularMetricasTiempoRespuesta([]);

    expect(resultado.tieneInformacion).toBe(false);
    expect(resultado.totalSolicitudesRespondidas).toBe(0);
    expect(resultado.tiempoPromedioMinutos).toBeNull();
    expect(resultado.tiempoPromedioSegundos).toBeNull();
    expect(resultado.tiempoMinimoMinutos).toBeNull();
    expect(resultado.tiempoMaximoMinutos).toBeNull();
    expect(resultado.ultimaRespuestaEn).toBeNull();
    expect(resultado.mensaje).toMatch(/Sin información/i);
  });

  it('calcula el promedio usando la primera cotización de cada solicitud', () => {
    const respuestas: RespuestaSolicitudTrabajador[] = [
      {
        idSolicitud: 'sol-a',
        fechaPublicacion: '2026-12-10T10:00:00.000Z',
        fechaEnvio: '2026-12-10T10:05:00.000Z',
      },
      {
        // Segunda cotización de la misma solicitud: no debe promediarse.
        idSolicitud: 'sol-a',
        fechaPublicacion: '2026-12-10T10:00:00.000Z',
        fechaEnvio: '2026-12-10T10:20:00.000Z',
      },
      {
        idSolicitud: 'sol-b',
        fechaPublicacion: '2026-12-11T11:00:00.000Z',
        fechaEnvio: '2026-12-11T11:15:00.000Z',
      },
    ];

    const resultado = calcularMetricasTiempoRespuesta(respuestas);

    expect(resultado.tieneInformacion).toBe(true);
    expect(resultado.totalSolicitudesRespondidas).toBe(2);
    expect(resultado.tiempoPromedioMinutos).toBe(10);
    expect(resultado.tiempoPromedioSegundos).toBe(600);
    expect(resultado.tiempoMinimoMinutos).toBe(5);
    expect(resultado.tiempoMaximoMinutos).toBe(15);
    expect(resultado.ultimaRespuestaEn).toBe('2026-12-11T11:15:00.000Z');
    expect(resultado.mensaje).toContain('2 solicitudes respondidas');
  });

  it('descarta registros inválidos o con respuesta anterior a la publicación', () => {
    const respuestas: RespuestaSolicitudTrabajador[] = [
      {
        idSolicitud: '',
        fechaPublicacion: '2026-12-10T10:00:00.000Z',
        fechaEnvio: '2026-12-10T10:05:00.000Z',
      },
      {
        idSolicitud: 'sol-sin-fecha',
        fechaPublicacion: null,
        fechaEnvio: '2026-12-10T10:05:00.000Z',
      },
      {
        idSolicitud: 'sol-fecha-invalida',
        fechaPublicacion: 'fecha-invalida',
        fechaEnvio: '2026-12-10T10:05:00.000Z',
      },
      {
        idSolicitud: 'sol-inconsistente',
        fechaPublicacion: '2026-12-10T10:10:00.000Z',
        fechaEnvio: '2026-12-10T10:00:00.000Z',
      },
      {
        idSolicitud: 'sol-valida',
        fechaPublicacion: '2026-12-10T10:00:00.000Z',
        fechaEnvio: '2026-12-10T10:00:30.000Z',
      },
    ];

    const resultado = calcularMetricasTiempoRespuesta(respuestas);

    expect(resultado.tieneInformacion).toBe(true);
    expect(resultado.totalSolicitudesRespondidas).toBe(1);
    expect(resultado.tiempoPromedioSegundos).toBe(30);
    expect(resultado.tiempoPromedioMinutos).toBe(0.5);
    expect(resultado.tiempoMinimoMinutos).toBe(0.5);
    expect(resultado.tiempoMaximoMinutos).toBe(0.5);
    expect(resultado.mensaje).toContain('1 solicitud respondida');
  });

  it('considera respuesta inmediata válida y admite fechas como Date', () => {
    const fecha = new Date('2026-12-12T08:00:00.000Z');
    const resultado = calcularMetricasTiempoRespuesta([
      {
        idSolicitud: 'sol-inmediata',
        fechaPublicacion: fecha,
        fechaEnvio: fecha,
      },
    ]);

    expect(resultado.tieneInformacion).toBe(true);
    expect(resultado.tiempoPromedioSegundos).toBe(0);
    expect(resultado.tiempoPromedioMinutos).toBe(0);
    expect(resultado.ultimaRespuestaEn).toBe(fecha.toISOString());
  });

  it('devuelve sin información si todos los registros son inválidos', () => {
    const resultado = calcularMetricasTiempoRespuesta([
      {
        idSolicitud: 'sol-1',
        fechaPublicacion: '2026-12-10T10:00:00.000Z',
        fechaEnvio: '2026-12-10T09:59:59.000Z',
      },
      {
        idSolicitud: 'sol-2',
        fechaPublicacion: undefined,
        fechaEnvio: undefined,
      },
    ]);

    expect(resultado.tieneInformacion).toBe(false);
    expect(resultado.totalSolicitudesRespondidas).toBe(0);
    expect(resultado.tiempoPromedioMinutos).toBeNull();
  });
});
