import { IsDivisibleBy, IsInt, IsISO8601, IsOptional, IsString, Max, Min } from "class-validator";

/** In-place time fix for a booked or confirmed visit (doc 64 §6.3). */
export class AdjustAppointmentTimeDto {
  @IsISO8601()
  startsAtIso!: string;

  @IsOptional()
  @IsISO8601()
  endsAtIso?: string;

  @IsOptional()
  @IsInt()
  @Min(5)
  @Max(1440)
  @IsDivisibleBy(5)
  durationMinutes?: number;

  /** Move to another doctor at the same time. */
  @IsOptional()
  @IsString()
  providerId?: string;

  /** The appointment's updatedAt the person saw; a later change gives 409. */
  @IsOptional()
  @IsISO8601()
  expectedUpdatedAtIso?: string;
}
