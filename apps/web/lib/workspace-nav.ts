import type { SessionUser } from "@/lib/domain";
import type { ModuleSwitches } from "@/lib/module-switches";

/**
 * Workspace navigation (docs/55 step 2): Today · Schedule · + · Follow-ups ·
 * Clients on phone and desktop. Everything else the user may open sits in the
 * profile menu (desktop) or the More sheet (phone). Module switches still hide
 * switched-off modules everywhere.
 */
type Role = SessionUser["role"];
type NavUser = Pick<SessionUser, "role" | "effectiveRoles" | "providerId">;

export const followupRoles: Role[] = ["Owner", "Admin", "Manager", "Receptionist", "Scheduler", "Provider"];
export const financeRoles: Role[] = ["Owner", "Admin", "Manager", "Receptionist", "Scheduler", "Finance"];
export const archiveRoles: Role[] = ["Owner", "Admin"];

export type NavAccess = {
  canAccessInventory: boolean;
  canAccessStaff: boolean;
  canAccessSettings: boolean;
};

export type PrimaryNavKey = "today" | "schedule" | "followups" | "clients";

export function sessionRoles(user: NavUser): Role[] {
  return user.effectiveRoles?.length ? user.effectiveRoles : [user.role];
}

function hasRole(user: NavUser, roles: Role[]) {
  return sessionRoles(user).some((role) => roles.includes(role));
}

export function canUseFollowups(user: NavUser) {
  return hasRole(user, followupRoles);
}

/** Providers land on their own column when My schedule is on; everyone else on the clinic schedule. */
export function scheduleRoute(user: NavUser, modules: ModuleSwitches) {
  return user.providerId && modules.my_schedule ? "/my-schedule" : "/reservations";
}

const under = (pathname: string, root: string) => pathname === root || pathname.startsWith(`${root}/`);

export function activePrimaryNav(pathname: string): PrimaryNavKey | null {
  if (under(pathname, "/today")) return "today";
  if (under(pathname, "/reservations") || under(pathname, "/my-schedule")) return "schedule";
  if (under(pathname, "/followups")) return "followups";
  if (under(pathname, "/clients") || under(pathname, "/patients")) return "clients";
  return null;
}

export function primaryNavItems(user: NavUser, modules: ModuleSwitches) {
  const items: Array<{ key: PrimaryNavKey; href: string; label: string }> = [
    { key: "today", href: "/today", label: "Today" },
    { key: "schedule", href: scheduleRoute(user, modules), label: "Schedule" },
  ];
  if (canUseFollowups(user)) items.push({ key: "followups", href: "/followups", label: "Follow-ups" });
  items.push({ key: "clients", href: "/clients", label: "Clients" });
  return items;
}

/** Links for the profile menu / More sheet, in display order. */
export function profileMenuLinks(user: NavUser, access: NavAccess, modules: ModuleSwitches) {
  const links: Array<{ href: string; label: string }> = [];
  // Schedule already opens My schedule for these providers; keep the clinic view one tap away.
  if (scheduleRoute(user, modules) === "/my-schedule") links.push({ href: "/reservations", label: "Clinic schedule" });
  if (modules.finance && hasRole(user, financeRoles)) links.push({ href: "/billing", label: "Finance" });
  if (modules.inventory && access.canAccessInventory) links.push({ href: "/inventory", label: "Inventory" });
  if (access.canAccessStaff) links.push({ href: "/staff", label: "Staff" });
  if (modules.archive && hasRole(user, archiveRoles)) links.push({ href: "/archive", label: "Archive center" });
  if (access.canAccessSettings) links.push({ href: "/settings", label: "Settings" });
  return links;
}

/** Title for the screen reader heading and the page title, from either list. */
export function workspacePageTitle(pathname: string, menuLinks: Array<{ href: string; label: string }>) {
  const primary = activePrimaryNav(pathname);
  if (primary) return { today: "Today", schedule: "Schedule", followups: "Follow-ups", clients: "Clients" }[primary];
  return menuLinks.find((link) => under(pathname, link.href))?.label ?? "Workspace";
}
