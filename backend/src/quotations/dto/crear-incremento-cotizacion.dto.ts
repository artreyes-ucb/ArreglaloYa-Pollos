import {
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { Type } from 'class-transformer';

export class CrearIncrementoCotizacionDto {
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  montoIncremento: number;

  @IsString()
  @MinLength(5)
  @MaxLength(1000)
  motivo: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  detalle?: string;
}
