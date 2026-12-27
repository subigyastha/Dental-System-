/**
 * Per-clinic module switches, read from the workspace bootstrap. The API is
 * the authority (it refuses calls to a switched-off module); the web hides
 * the navigation and redirects hidden routes home.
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

/** Missing keys count as ON, matching the API's default for existing clinics. */
export function resolveModuleSwitches(
  modules?: Partial<Record<string, boolean>> | null,
): ModuleSwitches {
  return Object.fromEntries(
    MODULE_KEYS.map((key) => [key, modules?.[key] !== false]),
  ) as ModuleSwitches;
}

const routeModules: Array<{ root: string; module: ModuleKey }> = [
  { root: "/billing", module: "finance" },
  { root: "/inventory", module: "inventory" },
  { root: "/archive", module: "archive" },
  { root: "/my-schedule", module: "my_schedule" },
];

export function moduleForPath(pathname: string): ModuleKey | null {
  const match = routeModules.find(
    ({ root }) => pathname === root || pathname.startsWith(`${root}/`),
  );
  return match?.module ?? null;
}

export function isPathEnabled(pathname: string, modules: ModuleSwitches) {
  const key = moduleForPath(pathname);
  return key ? modules[key] : true;
}

/** Today is the home screen for every clinic user (docs/55 step 2). */
export const WORKSPACE_HOME_ROUTE = "/today";

/** Where a hidden route should go instead, or null when the route is allowed. */
export function hiddenRouteRedirect(pathname: string, modules: ModuleSwitches) {
  return isPathEnabled(pathname, modules) ? null : WORKSPACE_HOME_ROUTE;
}
