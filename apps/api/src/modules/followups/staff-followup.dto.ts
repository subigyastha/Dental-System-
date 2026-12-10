import { IsBoolean, IsIn, IsInt, IsISO8601, IsOptional, IsString, Max, Min, MaxLength, MinLength } from "class-validator";
import { Type } from "class-transformer";

/** Fixed, non-clinical reasons a WhatsApp message may be sent for. */
export const WHATSAPP_PURPOSES = ["appointment_reminder", "appointment_confirmation", "after_treatment_check", "recall"] as const;
export type WhatsappPurpose = typeof WHATSAPP_PURPOSES[number];

export class FollowupClientsDto {
  @IsOptional() @IsIn(["recent", "all", "not_contacted"]) view?: "recent" | "all" | "not_contacted";
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(3650) uncontactedDays?: number;
  @IsOptional() @IsString() @MaxLength(100) query?: string;
  @IsOptional() @IsString() @MaxLength(100) customerId?: string;
  @IsOptional() @IsString() @MaxLength(100) appointmentId?: string;
  @IsOptional() @IsString() @MaxLength(100) cursor?: string;
}

export class StaffFollowupDto {
  @IsIn(["log", "schedule", "whatsapp_sent"]) action!: "log" | "schedule" | "whatsapp_sent";
  @IsString() @MinLength(1) @MaxLength(100) requestId!: string;
  @IsOptional() @IsString() @MaxLength(100) appointmentId?: string;
  @IsOptional() @IsString() @MaxLength(100) taskId?: string;
  @IsOptional() @IsISO8601({ strict: true }) expectedUpdatedAtIso?: string;
  @IsOptional() @IsIn(["reached", "no_answer"]) result?: "reached" | "no_answer";
  @IsOptional() @IsIn(["call", "whatsapp", "sms", "email", "in_person", "other", "unknown"]) channel?: string;
  @IsOptional() @IsIn(["inbound", "outbound"]) direction?: "inbound" | "outbound";
  @IsOptional() @IsString() @MaxLength(2000) responseText?: string;
  @IsOptional() @IsISO8601({ strict: true }) occurredAtIso?: string;
  @IsOptional() @IsISO8601({ strict: true }) dueAtIso?: string;
  @IsOptional() @IsBoolean() dateOnly?: boolean;
  @IsOptional() @IsString() @MaxLength(500) reason?: string;
  @IsOptional() @IsIn(WHATSAPP_PURPOSES) purpose?: WhatsappPurpose;
}
