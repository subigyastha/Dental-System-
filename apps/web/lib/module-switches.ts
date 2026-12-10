import type { SessionUser } from "@/lib/domain";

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

/** The clinic home screen for this user, given the clinic's switches. */
export function workspaceHomeRoute(
  user: Pick<SessionUser, "role" | "providerId">,
  modules: ModuleSwitches,
) {
  if (user.providerId && ["Provider", "Assistant"].includes(user.role)) {
    return modules.my_schedule ? "/my-schedule" : "/reservations";
  }
  return "/dashboard";
}

/** Where a hidden route should go instead, or null when the route is allowed. */
export function hiddenRouteRedirect(
  pathname: string,
  user: Pick<SessionUser, "role" | "providerId">,
  modules: ModuleSwitches,
) {
  return isPathEnabled(pathname, modules) ? null : workspaceHomeRoute(user, modules);
}
