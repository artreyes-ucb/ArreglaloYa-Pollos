import { IsDateString, IsEnum, IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';

export enum TipoSancion {
  AMONESTACION = 'AMONESTACION',
  SUSPENSION_TEMPORAL = 'SUSPENSION_TEMPORAL',
  SUSPENSION_DEFINITIVA = 'SUSPENSION_DEFINITIVA',
}

export class CrearSancionDto {
  @IsUUID()
  idUsuarioAfectado: string;

  @IsEnum(TipoSancion)
  tipo: TipoSancion;

  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  motivo: string;

  @IsOptional()
  @IsDateString()
  fechaFin?: string;
}
