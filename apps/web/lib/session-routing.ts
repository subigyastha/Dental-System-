import type { SessionUser } from "@/lib/domain";
import { WORKSPACE_HOME_ROUTE } from "@/lib/module-switches";

export function signedInRoute(user: SessionUser) {
  if (user.role === "SuperAdmin") return "/platform";
  return WORKSPACE_HOME_ROUTE;
}

export function isPlatformOnlyUser(user: Pick<SessionUser, "role">) {
  return user.role === "SuperAdmin";
}
