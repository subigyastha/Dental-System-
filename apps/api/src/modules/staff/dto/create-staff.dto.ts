import { IsOptional, MinLength } from "class-validator";

import { PasswordDto, StaffBaseDto } from "./staff-base.dto";

export class CreateStaffDto extends StaffBaseDto {
  /** Optional: without one the account exists for scheduling but can't sign in until a password is set. */
  @IsOptional()
  @MinLength(15)
  password?: PasswordDto["password"];
}
