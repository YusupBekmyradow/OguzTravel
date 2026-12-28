import { Min, IsString, IsEmail, IsNotEmpty, IsArray, ArrayNotEmpty, IsObject, IsUUID, IsOptional, MinLength, MaxLength, IsBoolean, IsNumber } from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateEmployeeDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  declare fullName: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MinLength(12)
  @MaxLength(12)
  declare phone_number: string;

  @ApiPropertyOptional()
  // Sent empty, the e-mail is cleared; left out, it stays as it is.
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() || null : value))
  @IsEmail()
  @IsOptional()
  declare gmail?: string | null;

  @ApiPropertyOptional()
  @IsString()
  @MaxLength(255)
  @IsOptional()
  declare address?: string | null;

  @ApiPropertyOptional()
  @IsUUID()
  @IsOptional()
  declare department_guid?: string | null;

  @ApiPropertyOptional({ description: 'KARZ' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  declare empl_loan?: number;

  @ApiPropertyOptional({ type: [String], example: ['ed18f34d-beb2-404e-ab9b-8464a9b4fa3a'] })
  @Transform(({ value }) => {
    if (!value) return [];
    if (typeof value === 'string') {
      return value.split(',').map((item) => item.trim()).filter(Boolean);
    }
    if (Array.isArray(value)) {
      return value
        .flatMap((item) => (typeof item === 'string' ? item.split(',') : item))
        .map((item) => (typeof item === 'string' ? item.trim() : item))
        .filter(Boolean);
    }
    return value;
  })
  @IsArray()
  @IsUUID('4', { each: true })
  @IsOptional()
  declare position_guids?: string[];

  @ApiProperty()
  @IsUUID()
  @IsNotEmpty()
  declare office_guid: string;

  @ApiPropertyOptional({ default: true })
  @Transform(({ value }) => (value === 'true' ? true : value === 'false' ? false : value))
  @IsBoolean()
  @IsOptional()
  declare is_active?: boolean;
}