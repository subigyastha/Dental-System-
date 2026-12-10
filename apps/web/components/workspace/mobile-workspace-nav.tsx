"use client";

import { CalendarDays, ChevronRight, MoreHorizontal, PhoneCall, Plus, UserSquare2, X } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";
import { InstallAppButton } from "@/components/pwa-provider";
import { useWorkspaceModules } from "@/components/workspace/use-workspace-modules";
import { useWorkspaceApp } from "./app-state";

/** Roles that can open Follow-ups; matches the desktop sidebar entry. */
export const followupRoles = ["Owner", "Admin", "Manager", "Receptionist", "Scheduler", "Provider"];

function useCanFollowup() {
  const { sessionUser } = useWorkspaceApp();
  return (sessionUser?.effectiveRoles?.length ? sessionUser.effectiveRoles : sessionUser ? [sessionUser.role] : []).some(role => followupRoles.includes(role));
}

const gridColumns: Record<number, string> = { 2: "grid-cols-2", 3: "grid-cols-3", 4: "grid-cols-4", 5: "grid-cols-5" };

type MobileWorkspaceBottomNavProps = {
  active: "schedule" | "book" | "more";
  canBook: boolean;
  onBook: () => void;
  onMore: () => void;
  onSchedule: () => void;
};

/** Phone bottom bar: Schedule · Book · Follow-ups · Clients · More (the rest). */
export function MobileWorkspaceBottomNav({
  active,
  canBook,
  onBook,
  onMore,
  onSchedule,
}: MobileWorkspaceBottomNavProps) {
  const pathname = usePathname() ?? "";
  const router = useRouter();
  const canFollowup = useCanFollowup();
  const onFollowups = pathname.startsWith("/followups");
  const onClients = pathname.startsWith("/clients");
  const items: Array<{
    active?: boolean;
    icon: typeof CalendarDays;
    label: string;
    onClick: () => void;
    primary?: boolean;
  }> = [
    {
      active: active === "schedule",
      icon: CalendarDays,
      label: "Schedule",
      onClick: onSchedule,
    },
    ...(canBook
      ? [{ active: active === "book", icon: Plus, label: "Book", onClick: onBook, primary: true }]
      : []),
    ...(canFollowup
      ? [{ active: onFollowups, icon: PhoneCall, label: "Follow-ups", onClick: () => router.push("/followups") }]
      : []),
    { active: onClients, icon: UserSquare2, label: "Clients", onClick: () => router.push("/clients") },
    { active: active === "more" && !onFollowups && !onClients, icon: MoreHorizontal, label: "More", onClick: onMore },
  ];

  return (
    <nav
      aria-label="Mobile workspace navigation"
      className="fixed inset-x-0 bottom-0 z-20 border-t border-[var(--border)] bg-[var(--surface)]/96 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2 backdrop-blur lg:hidden"
    >
      <div className={`grid gap-1 ${gridColumns[items.length] ?? "grid-cols-5"}`}>
        {items.map((item) => {
          const Icon = item.icon;
          return (
            <button
              aria-current={item.active ? "page" : undefined}
              className={`flex min-h-11 min-w-0 flex-col items-center justify-center rounded-md px-1 py-2 text-xs font-medium ${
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
              <span className="mt-1 max-w-full truncate">{item.label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}

export function MobileWorkspaceMoreSheet({
  hasBillingAccess,
  hasInventoryAccess,
  hasMySchedule,
  hasArchiveAccess,
  hasSettingsAccess,
  hasStaffAccess,
  isLogoutBlocked,
  isLoggingOut,
  onClose,
  onLogout,
  onNavigate,
}: {
  hasBillingAccess: boolean;
  hasInventoryAccess: boolean;
  hasMySchedule: boolean;
  hasArchiveAccess: boolean;
  hasSettingsAccess: boolean;
  hasStaffAccess: boolean;
  isLogoutBlocked: boolean;
  isLoggingOut: boolean;
  onClose: () => void;
  onLogout: () => void;
  onNavigate: (href: string) => void;
}) {
  // Switched-off clinic modules are hidden here for every caller.
  const modules = useWorkspaceModules();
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
        aria-label="More workspace options"
        aria-modal="true"
        className="mobile-more-sheet absolute inset-x-0 bottom-0 max-h-[90dvh] overflow-y-auto overscroll-contain rounded-t-lg border-t border-[var(--border)] bg-[var(--surface)] p-4 shadow-[var(--popover-shadow)]"
        role="dialog"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <div className="h-1.5 w-12 rounded-full bg-[var(--border)]" />
          <button
            aria-label="Close more options"
            className="flex size-11 items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-[var(--color-hover)]"
            onClick={onClose}
            type="button"
          >
            <X aria-hidden="true" size={18} />
          </button>
        </div>
        <div className="space-y-2">
          {hasMySchedule && modules.my_schedule ? (
            <MobileMoreSheetAction label="My schedule" onClick={() => onNavigate("/my-schedule")} />
          ) : null}
          {hasBillingAccess && modules.finance ? (
            <MobileMoreSheetAction label="Finance" onClick={() => onNavigate("/billing")} />
          ) : null}
          {hasInventoryAccess && modules.inventory ? (
            <MobileMoreSheetAction label="Inventory" onClick={() => onNavigate("/inventory")} />
          ) : null}
          {hasStaffAccess ? (
            <MobileMoreSheetAction label="Staff" onClick={() => onNavigate("/staff")} />
          ) : null}
          {hasArchiveAccess && modules.archive ? (
            <MobileMoreSheetAction label="Archive center" onClick={() => onNavigate("/archive")} />
          ) : null}
          {hasSettingsAccess ? (
            <MobileMoreSheetAction label="Settings" onClick={() => onNavigate("/settings")} />
          ) : null}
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
