import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsOptional, IsString, MaxLength } from 'class-validator';

export class CancelSolicitudDto {
  @ApiPropertyOptional({
    description: 'Motivo opcional de la cancelación de la solicitud',
    example: 'Ya resolví el inconveniente por cuenta propia.',
    maxLength: 300,
  })
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString({ message: 'El motivo debe ser texto' })
  @MaxLength(300, {
    message: 'El motivo de cancelación no puede superar los 300 caracteres',
  })
  motivo?: string;
}
