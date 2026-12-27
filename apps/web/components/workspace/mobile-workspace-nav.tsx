"use client";

import { CalendarDays, ChevronRight, Home, PhoneCall, Plus, UserSquare2, X } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";
import { InstallAppButton } from "@/components/pwa-provider";
import { useWorkspaceModules } from "@/components/workspace/use-workspace-modules";
import { activePrimaryNav, primaryNavItems, profileMenuLinks, type PrimaryNavKey } from "@/lib/workspace-nav";
import { useWorkspaceApp } from "./app-state";

export { followupRoles } from "@/lib/workspace-nav";

const gridColumns: Record<number, string> = { 2: "grid-cols-2", 3: "grid-cols-3", 4: "grid-cols-4", 5: "grid-cols-5" };
const icons: Record<PrimaryNavKey, typeof CalendarDays> = {
  today: Home,
  schedule: CalendarDays,
  followups: PhoneCall,
  clients: UserSquare2,
};

type MobileWorkspaceBottomNavProps = {
  active?: "schedule" | "book" | "more";
  canBook: boolean;
  onBook: () => void;
  /** Kept for older callers: More now opens from the profile button in the top bar. */
  onMore?: () => void;
  onSchedule?: () => void;
};

/** Phone bottom bar: Today · Schedule · + · Follow-ups · Clients. */
export function MobileWorkspaceBottomNav({ active, canBook, onBook, onSchedule }: MobileWorkspaceBottomNavProps) {
  const pathname = usePathname() ?? "";
  const router = useRouter();
  const { sessionUser } = useWorkspaceApp();
  const modules = useWorkspaceModules();
  if (!sessionUser) return null;
  const current = active === "book" ? null : activePrimaryNav(pathname);
  const nav = primaryNavItems(sessionUser, modules).map((item) => ({
    active: current === item.key,
    icon: icons[item.key],
    label: item.label,
    onClick: item.key === "schedule" && onSchedule ? onSchedule : () => router.push(item.href),
    primary: false,
  }));
  const items = canBook
    ? [...nav.slice(0, 2), { active: active === "book", icon: Plus, label: "Book", onClick: onBook, primary: true }, ...nav.slice(2)]
    : nav;

  return (
    <nav
      aria-label="Mobile workspace navigation"
      className="fixed inset-x-0 bottom-0 z-20 border-t border-[var(--border)] bg-[var(--surface)]/96 px-1 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2 backdrop-blur lg:hidden"
    >
      <div className={`grid gap-0.5 ${gridColumns[items.length] ?? "grid-cols-5"}`}>
        {items.map((item) => {
          const Icon = item.icon;
          return (
            <button
              aria-current={item.active ? "page" : undefined}
              aria-label={item.primary ? "Book appointment" : undefined}
              className={`flex min-h-11 min-w-0 flex-col items-center justify-center rounded-md px-0 py-2 font-medium ${
                item.primary
                  ? "bg-[var(--color-primary)] text-white hover:bg-[var(--color-primary-hover)]"
                  : item.active
                    ? "bg-[var(--color-selected)] font-semibold text-[var(--selected-text)]"
                    : "text-[var(--text-muted)] hover:bg-[var(--color-hover)]"
              }`}
              key={item.label}
              onClick={item.onClick}
              type="button"
            >
              <Icon aria-hidden="true" size={18} />
              <span className="mt-1 max-w-full truncate text-[13px] leading-4 tracking-[-0.01em]">{item.label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}

/** Phone profile menu: who is signed in, the other allowed modules, install and sign out. */
export function MobileWorkspaceMoreSheet({
  isLogoutBlocked,
  isLoggingOut,
  onClose,
  onLogout,
  onNavigate,
}: {
  /** Older callers pass access flags; the sheet now works them out itself. */
  hasBillingAccess?: boolean;
  hasInventoryAccess?: boolean;
  hasMySchedule?: boolean;
  hasArchiveAccess?: boolean;
  hasSettingsAccess?: boolean;
  hasStaffAccess?: boolean;
  isLogoutBlocked: boolean;
  isLoggingOut: boolean;
  onClose: () => void;
  onLogout: () => void;
  onNavigate: (href: string) => void;
}) {
  const { sessionUser, workspaceBootstrap } = useWorkspaceApp();
  // Switched-off clinic modules are hidden here for every caller.
  const modules = useWorkspaceModules();
  const links = sessionUser ? profileMenuLinks(sessionUser, workspaceBootstrap.context.capabilities, modules) : [];
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-30 bg-black/30 lg:hidden" onClick={onClose}>
      <div
        aria-label="Profile and more"
        aria-modal="true"
        className="mobile-more-sheet absolute inset-x-0 bottom-0 max-h-[90dvh] overflow-y-auto overscroll-contain rounded-t-lg border-t border-[var(--border)] bg-[var(--surface)] p-4 shadow-[var(--popover-shadow)]"
        role="dialog"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="mb-4 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="truncate font-semibold text-[var(--foreground)]">{sessionUser?.name ?? "Profile"}</div>
            {sessionUser ? <div className="mt-0.5 truncate text-sm text-[var(--text-muted)]">{sessionUser.role} · {sessionUser.email}</div> : null}
          </div>
          <button
            aria-label="Close profile menu"
            className="flex size-11 shrink-0 items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-[var(--color-hover)]"
            onClick={onClose}
            type="button"
          >
            <X aria-hidden="true" size={18} />
          </button>
        </div>
        <div className="space-y-2">
          {links.map((link) => (
            <MobileMoreSheetAction key={link.href} label={link.label} onClick={() => onNavigate(link.href)} />
          ))}
          <InstallAppButton />
          <button
            className="flex min-h-11 w-full items-center justify-between rounded-md border border-[var(--border)] px-4 py-3 text-left text-[var(--danger)] disabled:cursor-wait disabled:opacity-60"
            disabled={isLogoutBlocked || isLoggingOut}
            onClick={onLogout}
            type="button"
          >
            <span className="font-medium">
              {isLoggingOut ? "Signing out…" : isLogoutBlocked ? "Finishing booking…" : "Sign out"}
            </span>
            <ChevronRight size={16} />
          </button>
        </div>
      </div>
    </div>
  );
}

function MobileMoreSheetAction({
  label,
  onClick,
}: {
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      className="flex min-h-11 w-full items-center justify-between rounded-md border border-[var(--border)] px-4 py-3 text-left hover:bg-[var(--color-hover)]"
      onClick={onClick}
      type="button"
    >
      <span className="font-medium text-[var(--foreground)]">{label}</span>
      <ChevronRight size={16} />
    </button>
  );
}
