import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsOptional, IsString, MaxLength } from 'class-validator';

export class ListNotificacionesDto {
  @ApiPropertyOptional({
    description: 'Si es true, devuelve únicamente las notificaciones no leídas',
    example: false,
  })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean({ message: 'soloNoLeidas debe ser un valor booleano' })
  soloNoLeidas?: boolean;

  @ApiPropertyOptional({
    description:
      'Filtro explícito por estado de lectura: true (leídas) o false (no leídas)',
    example: false,
  })
  @IsOptional()
  @Transform(({ value }) =>
    value === 'true' || value === true
      ? true
      : value === 'false' || value === false
        ? false
        : undefined,
  )
  @IsBoolean({ message: 'leida debe ser un valor booleano' })
  leida?: boolean;

  @ApiPropertyOptional({
    description:
      'Filtrar por tipo(s) de notificación (uno solo o separados por coma, ej. COTIZACION)',
    example: 'COTIZACION',
  })
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString({ message: 'tipo debe ser una cadena de texto' })
  @MaxLength(250, { message: 'tipo no puede superar los 250 caracteres' })
  tipo?: string;

  @ApiPropertyOptional({
    description: 'Texto de búsqueda para filtrar en título o mensaje',
    example: 'fuga',
  })
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString({ message: 'q debe ser una cadena de texto' })
  @MaxLength(120, { message: 'q no puede superar los 120 caracteres' })
  q?: string;
}
