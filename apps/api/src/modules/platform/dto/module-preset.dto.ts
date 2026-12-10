import { IsString } from "class-validator";

export class ModulePresetDto {
  @IsString()
  reason!: string;
}
