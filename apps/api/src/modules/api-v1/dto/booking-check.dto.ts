import { Transform } from "class-transformer";
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsISO8601,
  IsOptional,
  IsString,
  Length,
} from "class-validator";

/** Read-only check for a staff booking, edit or past log (doc 64 §6.1). */
export class BookingCheckDto {
  @IsString()
  @Length(1, 200)
  locationId!: string;

  @IsString()
  @Length(1, 200)
  providerId!: string;

  @IsISO8601()
  startsAtIso!: string;

  @IsISO8601()
  endsAtIso!: string;

  @IsOptional()
  @IsString()
  @Length(1, 200)
  clientId?: string;

  @IsOptional()
  @IsString()
  @Length(1, 200)
  serviceId?: string;

  @IsOptional()
  @Transform(({ value }) => (typeof value === "string" ? value.trim() : value))
  @IsString()
  @Length(1, 120)
  customProcedureName?: string;

  /** The visit being edited; it is left out of the check. */
  @IsOptional()
  @IsString()
  @Length(1, 200)
  excludeAppointmentId?: string;

  /** "past" also counts completed visits, as the past-booking log does. */
  @IsOptional()
  @IsIn(["booking", "past"])
  mode?: "booking" | "past";

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(2)
  @IsIn(["dayBlocks", "suggestions"], { each: true })
  include?: Array<"dayBlocks" | "suggestions">;
}
