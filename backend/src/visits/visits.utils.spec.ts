import { BadRequestException } from '@nestjs/common';
import {
  calcularHoraFin,
  diaSemanaLaboral,
  ESTADOS_SERVICIO_EN_AGENDA,
  ESTADOS_VISITA_EN_AGENDA,
  finEfectivoParaSolape,
  horaAMinutos,
  intervalosSolapan,
  minutosAHora,
  validarRangoHorario,
} from './visits.utils';

describe('visits.utils', () => {
  describe('horaAMinutos / minutosAHora', () => {
    it('convierte horas válidas a minutos y de vuelta', () => {
      expect(horaAMinutos('00:00')).toBe(0);
      expect(horaAMinutos('09:30:15')).toBe(570);
      expect(minutosAHora(570)).toBe('09:30:00');
    });

    it('rechaza formatos inválidos', () => {
      expect(() => horaAMinutos('25:00')).toThrow(BadRequestException);
      expect(() => horaAMinutos('abc')).toThrow(BadRequestException);
    });

    it('rechaza horas con sufijos o caracteres extra', () => {
      expect(() => horaAMinutos('09:30abc')).toThrow(BadRequestException);
      expect(() => horaAMinutos('09:30:15x')).toThrow(BadRequestException);
      expect(() => horaAMinutos('09:30:15 ')).toThrow(BadRequestException);
    });
  });

  describe('calcularHoraFin', () => {
    it('calcula el fin dentro del mismo día', () => {
      expect(calcularHoraFin('10:00:00', 60)).toBe('11:00:00');
      expect(calcularHoraFin('22:00:00', 60)).toBe('23:00:00');
    });

    it('rechaza horarios que cruzarían la medianoche', () => {
      expect(() => calcularHoraFin('23:30:00', 60)).toThrow(
        /medianoche/i,
      );
    });

    it('rechaza duraciones no positivas', () => {
      expect(() => calcularHoraFin('10:00:00', 0)).toThrow(
        BadRequestException,
      );
    });
  });

  describe('validarRangoHorario', () => {
    it('acepta un rango del mismo día con fin posterior', () => {
      expect(() => validarRangoHorario('10:00:00', '11:00:00')).not.toThrow();
    });

    it('rechaza un fin anterior o igual al inicio', () => {
      expect(() => validarRangoHorario('22:00:00', '01:00:00')).toThrow(
        /medianoche/i,
      );
      expect(() => validarRangoHorario('10:00:00', '10:00:00')).toThrow(
        BadRequestException,
      );
    });
  });

  describe('diaSemanaLaboral', () => {
    it('usa la convención 1=lunes ... 7=domingo', () => {
      expect(diaSemanaLaboral('2030-01-07')).toBe(1); // lunes
      expect(diaSemanaLaboral('2030-01-13')).toBe(7); // domingo
      expect(diaSemanaLaboral('2030-01-09')).toBe(3); // miércoles
    });
  });

  describe('finEfectivoParaSolape', () => {
    it('marca el fin como exacto cuando existe en la base de datos', () => {
      expect(finEfectivoParaSolape('10:00:00', '11:30:00')).toEqual({
        fin: '11:30:00',
        exacto: true,
      });
    });

    it('infiere una cota conservadora sin persistir cuando no hay fin', () => {
      expect(finEfectivoParaSolape('10:00:00', null)).toEqual({
        fin: '11:00:00',
        exacto: false,
      });
      expect(finEfectivoParaSolape('23:30:00', null)).toEqual({
        fin: '23:59:59',
        exacto: false,
      });
    });
  });

  describe('constantes de agenda', () => {
    it('usa solo estados que existen en el esquema', () => {
      expect([...ESTADOS_VISITA_EN_AGENDA]).toEqual(['SOLICITADA', 'ACEPTADA']);
      expect([...ESTADOS_SERVICIO_EN_AGENDA]).toEqual([
        'PROGRAMADO',
        'EN_PROCESO',
      ]);
    });
  });

  describe('intervalosSolapan', () => {
    it('detecta solapes y respeta extremos contiguos', () => {
      expect(intervalosSolapan('10:00', '11:00', '10:30', '11:30')).toBe(true);
      expect(intervalosSolapan('10:00', '11:00', '09:00', '10:00')).toBe(false);
      expect(intervalosSolapan('10:00', '11:00', '11:00', '12:00')).toBe(false);
    });
  });
});
