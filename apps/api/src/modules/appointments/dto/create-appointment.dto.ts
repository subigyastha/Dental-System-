import { IsArray, IsDivisibleBy, Length, IsEnum, IsInt, IsOptional, IsString, Max, Min } from "class-validator";
import { Priority } from "@prisma/client";

export class CreateAppointmentDto {
  @IsOptional()
  @IsString()
  id?: string;

  @IsOptional()
  @IsString()
  holdId?: string;

  @IsString()
  organizationId!: string;

  @IsOptional()
  @IsString()
  locationId?: string;

  @IsString()
  customerId!: string;

  @IsString()
  providerId!: string;

  @IsOptional()
  @IsString()
  resourceId?: string;

  @IsArray()
  @IsString({ each: true })
  serviceIds!: string[];

  @IsOptional()
  @IsString()
  @Length(1, 120)
  customProcedureName?: string;

  @IsString()
  startsAtIso!: string;

  /** Preferred: the end time. Length then comes from end − start (doc 64). */
  @IsOptional()
  @IsString()
  endsAtIso?: string;

  /** Older clients send the length instead; it must match the end when both are sent. */
  @IsOptional()
  @IsInt()
  @Min(5)
  @Max(1440)
  @IsDivisibleBy(5)
  durationMinutes?: number;

  @IsInt()
  @Min(0)
  bufferMinutes!: number;

  @IsEnum(Priority)
  priority!: Priority;

  @IsOptional()
  @IsString()
  chair?: string;

  @IsOptional()
  @IsString()
  notes?: string;
}
