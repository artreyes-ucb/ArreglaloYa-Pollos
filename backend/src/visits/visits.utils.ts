import { BadRequestException } from '@nestjs/common';

const MINUTOS_POR_DIA = 24 * 60;
export const DURACION_VISITA_DEFECTO_MIN = 60;

/**
 * Convierte una hora HH:mm o HH:mm:ss en minutos desde la medianoche.
 * Lanza BadRequestException si el formato no es válido.
 */
export function horaAMinutos(hora: string): number {
  const match = /^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/.exec(hora);
  if (!match) throw new BadRequestException('Hora inválida.');
  return Number(match[1]) * 60 + Number(match[2]);
}

/**
 * Formatea minutos desde la medianoche como HH:mm:ss.
 */
export function minutosAHora(total: number): string {
  const normalizado = ((total % MINUTOS_POR_DIA) + MINUTOS_POR_DIA) % MINUTOS_POR_DIA;
  const hh = Math.floor(normalizado / 60).toString().padStart(2, '0');
  const mm = (normalizado % 60).toString().padStart(2, '0');
  return `${hh}:${mm}:00`;
}

/**
 * Calcula la hora de fin de una visita dentro del mismo día.
 * Rechaza duraciones no positivas o rangos que crucen la medianoche.
 */
export function calcularHoraFin(horaInicio: string, duracionMinutos: number): string {
  const total = horaAMinutos(horaInicio) + duracionMinutos;
  if (duracionMinutos <= 0 || total >= MINUTOS_POR_DIA) {
    throw new BadRequestException(
      'El horario no puede cruzar la medianoche; elige una hora de inicio que permita finalizar el mismo día.',
    );
  }
  return minutosAHora(total);
}

/**
 * Valida que el rango esté dentro del mismo día y que el fin sea posterior al inicio.
 */
export function validarRangoHorario(horaInicio: string, horaFin: string): void {
  if (horaAMinutos(horaFin) <= horaAMinutos(horaInicio)) {
    throw new BadRequestException(
      'El horario no puede cruzar la medianoche; la hora de fin debe ser posterior a la hora de inicio dentro del mismo día.',
    );
  }
}

/**
 * Día de la semana con la convención del esquema: 1 = lunes ... 7 = domingo.
 */
export function diaSemanaLaboral(fecha: string): number {
  const dia = new Date(`${fecha}T12:00:00Z`).getUTCDay();
  return dia === 0 ? 7 : dia;
}

/**
 * Estados que ocupan agenda. Se comparten entre la validación de visitas y la
 * programación de servicios para que ambas validaciones usen el mismo criterio.
 */
export const ESTADOS_VISITA_EN_AGENDA = ['SOLICITADA', 'ACEPTADA'] as const;
export const ESTADOS_SERVICIO_EN_AGENDA = ['PROGRAMADO', 'EN_PROCESO'] as const;

export interface FinEfectivo {
  fin: string;
  exacto: boolean;
}

/**
 * Fin que se usa SOLO para comparar solapes. Si la fila no tiene hora de fin
 * registrada, se infiere una cota conservadora que nunca se persiste.
 * `exacto` indica si el fin proviene realmente de la base de datos.
 */
export function finEfectivoParaSolape(
  horaInicio: string,
  horaFin?: string | null,
  duracionMinutos = DURACION_VISITA_DEFECTO_MIN,
): FinEfectivo {
  if (horaFin) return { fin: horaFin, exacto: true };
  const total = horaAMinutos(horaInicio) + duracionMinutos;
  if (total >= MINUTOS_POR_DIA) {
    return { fin: '23:59:59', exacto: false };
  }
  return { fin: minutosAHora(total), exacto: false };
}

/**
 * Dos intervalos del mismo día se solapan si cada uno empieza antes de que termine el otro.
 */
export function intervalosSolapan(
  aInicio: string,
  aFin: string,
  bInicio: string,
  bFin: string,
): boolean {
  return horaAMinutos(aInicio) < horaAMinutos(bFin) && horaAMinutos(bInicio) < horaAMinutos(aFin);
}
