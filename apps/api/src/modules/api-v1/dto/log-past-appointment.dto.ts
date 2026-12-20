import { Transform } from "class-transformer";
import {
  IsIn,
  IsISO8601,
  IsOptional,
  IsString,
  Length,
} from "class-validator";

import { BookingProcedureDto } from "./booking-procedure.dto";

export const pastAppointmentOutcomes = [
  "Completed",
  "Cancelled",
  "NoShow",
] as const;
export type PastAppointmentOutcome = (typeof pastAppointmentOutcomes)[number];

const trim = ({ value }: { value: unknown }) =>
  typeof value === "string" ? value.trim() : value;

/** Records an appointment whose time already passed, with what happened. */
export class LogPastAppointmentDto extends BookingProcedureDto {
  @IsString()
  @Length(1, 200)
  clientId!: string;

  @IsString()
  locationId!: string;

  @IsString()
  providerId!: string;

  @IsISO8601()
  startsAtIso!: string;

  /** The end time; or send durationMinutes (inherited, 5-1440 in 5-min steps). */
  @IsOptional()
  @IsISO8601()
  endsAtIso?: string;

  @IsIn(pastAppointmentOutcomes)
  outcome!: PastAppointmentOutcome;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(0, 500)
  reason?: string;

  @IsOptional()
  @IsString()
  @Length(0, 2000)
  notes?: string;
}
