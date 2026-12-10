import { IsIn } from 'class-validator';

export class ResponderIncrementoCotizacionDto {
  @IsIn(['APROBADO', 'RECHAZADO'])
  decision: 'APROBADO' | 'RECHAZADO';
}
