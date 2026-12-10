import {
  applyDecorators,
  CanActivate,
  ExecutionContext,
  Inject,
  Injectable,
  SetMetadata,
  UseGuards,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { UserRole } from "@prisma/client";

import type { AuthSession } from "../auth/auth.service";
import type { ModuleKey } from "./module-keys";
import { ModuleSwitchService, moduleDisabledException } from "./module-switch.service";

export const REQUIRED_MODULE = "clinicflow:required-module";

export type RequiredModule = {
  key: ModuleKey;
  /** Only gate requests whose query parameter has this value. */
  whenQuery?: { name: string; equals: string };
};

type GuardedRequest = {
  authSession?: AuthSession;
  query?: Record<string, unknown>;
};

/**
 * Refuses the route with 403 `MODULE_DISABLED` when the module is switched off
 * for the caller's clinic. Runs after the global session guard, so the clinic
 * comes from the server-validated session, never from the request body.
 */
@Injectable()
export class ModuleSwitchGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(ModuleSwitchService) private readonly switches: ModuleSwitchService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const required = this.reflector.getAllAndOverride<RequiredModule | undefined>(REQUIRED_MODULE, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!required) return true;

    const request = context.switchToHttp().getRequest<GuardedRequest>();
    if (required.whenQuery) {
      const value = request.query?.[required.whenQuery.name];
      if (value !== required.whenQuery.equals) return true;
    }

    const session = request.authSession;
    // No session: the global guard already refused, or the route is public.
    // Platform super-admins are not clinic users and are never gated here.
    if (!session || session.role === UserRole.SuperAdmin || !session.organizationId) return true;

    if (!(await this.switches.isEnabled(session.organizationId, required.key))) {
      throw moduleDisabledException(required.key);
    }
    return true;
  }
}

export function RequireModule(key: ModuleKey, options: Omit<RequiredModule, "key"> = {}) {
  return applyDecorators(
    SetMetadata(REQUIRED_MODULE, { key, ...options } satisfies RequiredModule),
    UseGuards(ModuleSwitchGuard),
  );
}
