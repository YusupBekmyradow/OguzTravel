import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import {
  IsString,
  IsNotEmpty,
  IsBoolean,
  IsOptional,
  IsArray,
  IsUUID,
  ValidateIf,
  MinLength,
  MaxLength,
  IsEnum
} from "class-validator";
import { Transform } from "class-transformer";
import { UserType } from "../../../enums/enums";

export class CreateUserDto {

  @ApiPropertyOptional({ description: 'Required if isExternalUser is false' })
  // The form sends '' for an external user, which Postgres rejects as a uuid.
  @Transform(({ value, obj }) => (value === '' && obj.isExternalUser === true ? null : value))
  @ValidateIf(o => o.isExternalUser === false)
  @IsNotEmpty()
  @IsUUID()
  declare employee_guid?: string | null;

  @ApiPropertyOptional({ default: true })
  @IsBoolean()
  @IsOptional()
  declare isActive?: boolean;

  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  declare isExternalUser?: boolean;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  declare password: string;

  @ApiPropertyOptional({ type: [String], default: [] })
  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  declare permissions?: string[];

  @ApiPropertyOptional({ enum: UserType, default: UserType.OPERATOR })
  @IsEnum(UserType)
  @IsOptional()
  declare role?: UserType;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  @MinLength(12)
  @MaxLength(12)
  declare phone_number?: string;
}