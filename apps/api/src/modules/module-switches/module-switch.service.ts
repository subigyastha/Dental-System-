import { ForbiddenException, Inject, Injectable } from "@nestjs/common";

import { PrismaService } from "../prisma/prisma.service";
import {
  MODULE_DISABLED_CODE,
  MODULE_KEYS,
  allModulesOn,
  type ModuleKey,
  type ModuleSwitches,
} from "./module-keys";

type ModuleSwitchReader = {
  platformFeatureFlag: {
    findMany(args: {
      where: { key: { in: string[] } };
      select: { key: true; enabled: true };
    }): Promise<Array<{ key: string; enabled: boolean }>>;
  };
  organizationFeatureOverride: {
    findMany(args: {
      where: { organizationId: string; featureKey: { in: string[] } };
      select: { featureKey: true; enabled: true };
    }): Promise<Array<{ featureKey: string; enabled: boolean }>>;
  };
};

/** Clinic override, else global flag, else ON. */
export async function resolveModuleSwitches(
  prisma: ModuleSwitchReader,
  organizationId: string,
): Promise<ModuleSwitches> {
  const keys = [...MODULE_KEYS] as string[];
  const [flags, overrides] = await Promise.all([
    prisma.platformFeatureFlag.findMany({
      where: { key: { in: keys } },
      select: { key: true, enabled: true },
    }),
    prisma.organizationFeatureOverride.findMany({
      where: { organizationId, featureKey: { in: keys } },
      select: { featureKey: true, enabled: true },
    }),
  ]);
  const switches = allModulesOn();
  for (const flag of flags) switches[flag.key as ModuleKey] = flag.enabled;
  for (const override of overrides) switches[override.featureKey as ModuleKey] = override.enabled;
  return switches;
}

export function moduleDisabledException(key: ModuleKey) {
  return new ForbiddenException({
    statusCode: 403,
    error: "Forbidden",
    code: MODULE_DISABLED_CODE,
    module: key,
    message: `The ${key.replace("_", " ")} module is switched off for this clinic`,
  });
}

@Injectable()
export class ModuleSwitchService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  forOrganization(organizationId: string): Promise<ModuleSwitches> {
    return resolveModuleSwitches(this.prisma as unknown as ModuleSwitchReader, organizationId);
  }

  async isEnabled(organizationId: string, key: ModuleKey): Promise<boolean> {
    return (await this.forOrganization(organizationId))[key];
  }
}
