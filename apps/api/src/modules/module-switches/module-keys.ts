/**
 * Per-clinic module switches (docs/55-core-workflow-study.md, "How hiding
 * works"). Each key is stored in the existing `PlatformFeatureFlag` table, with
 * per-clinic values in `OrganizationFeatureOverride`.
 *
 * Resolution for one clinic: clinic override, else the global flag value,
 * else ON. A missing row therefore never hides a screen, so clinics that
 * existed before the switches keep every module until someone turns it off.
 */
export const MODULE_KEYS = [
  "finance",
  "inventory",
  "archive",
  "my_schedule",
  "access_matrix",
  "booking_requests",
  "automation",
] as const;

export type ModuleKey = (typeof MODULE_KEYS)[number];

export type ModuleSwitches = Record<ModuleKey, boolean>;

export const MODULE_DESCRIPTIONS: Record<ModuleKey, string> = {
  finance: "Clinic module: invoices, payments, reconciliation and corrections.",
  inventory: "Clinic module: stock items, movements and suppliers.",
  archive: "Clinic module: archive center (list, restore and purge archived clients).",
  my_schedule: "Clinic module: the provider-only My schedule screen.",
  access_matrix: "Clinic module: the access-roles matrix on the Staff screen.",
  booking_requests: "Clinic module: the Requests inbox for incoming booking requests.",
  automation: "Clinic module: automated reminders and messaging.",
};

/**
 * Production clinics start with only the core switches on. Core = the
 * booking → client → visit → follow-up flow plus Requests, so the preset
 * turns everything else off.
 */
export const CORE_ONLY_DISABLED_MODULES: readonly ModuleKey[] = [
  "finance",
  "inventory",
  "archive",
  "my_schedule",
  "access_matrix",
  "automation",
];

export const MODULE_DISABLED_CODE = "MODULE_DISABLED";

export function isModuleKey(value: string): value is ModuleKey {
  return (MODULE_KEYS as readonly string[]).includes(value);
}

export function allModulesOn(): ModuleSwitches {
  return Object.fromEntries(MODULE_KEYS.map((key) => [key, true])) as ModuleSwitches;
}
