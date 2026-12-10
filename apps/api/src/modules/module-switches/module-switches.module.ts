import { Global, Module } from "@nestjs/common";
import { Reflector } from "@nestjs/core";

import { ModuleSwitchService } from "./module-switch.service";
import { ModuleSwitchGuard } from "./require-module";

@Global()
@Module({
  providers: [Reflector, ModuleSwitchService, ModuleSwitchGuard],
  exports: [Reflector, ModuleSwitchService, ModuleSwitchGuard],
})
export class ModuleSwitchesModule {}
