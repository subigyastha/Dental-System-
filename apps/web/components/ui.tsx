import { clsx } from "clsx";
import type { ReactNode } from "react";

import type { AppointmentStatus, Priority } from "@/lib/domain";
import { appointmentStatusLabel, displayAppointmentStatus } from "@/lib/appointment-workflow";
import { KoiButtonLoader } from "@/components/koi-loader";

export function Button({
  children,
  variant = "primary",
  className,
  disabled,
  loading,
  loadingLabel,
  onClick,
  type = "button",
}: {
  children: ReactNode;
  variant?: "primary" | "secondary" | "ghost" | "danger";
  className?: string;
  disabled?: boolean;
  loading?: boolean;
  loadingLabel?: string;
  onClick?: () => void;
  type?: "button" | "submit";
}) {
  return (
    <button
      className={clsx(
        "app-button inline-flex h-10 items-center justify-center gap-2 rounded-md px-3 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-60",
        variant === "primary" &&
          "bg-[var(--accent)] text-white hover:bg-[var(--accent-strong)]",
        variant === "secondary" &&
          "border border-[var(--border)] bg-[var(--surface)] text-[var(--foreground)] hover:bg-[var(--surface-muted)]",
        variant === "ghost" &&
          "text-[var(--text-muted)] hover:bg-[var(--surface-muted)] hover:text-[var(--ink)]",
        variant === "danger" &&
          "bg-[var(--danger)] text-white hover:opacity-90",
        className,
      )}
      disabled={disabled || loading}
      onClick={onClick}
      type={type}
    >
      {loading ? (
        <>
          <KoiButtonLoader />
          <span>{loadingLabel ?? "Loading..."}</span>
        </>
      ) : (
        children
      )}
    </button>
  );
}

export function Panel({
  children,
  className,
  title,
  action,
}: {
  children: ReactNode;
  className?: string;
  title?: string;
  action?: ReactNode;
}) {
  return (
    <section
      className={clsx(
        "overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)] shadow-[var(--card-shadow)]",
        className,
      )}
    >
      {(title || action) && (
        <div className="flex min-h-14 items-center justify-between gap-3 border-b border-[var(--border)] bg-[var(--surface-muted)] px-4">
          {title ? (
            <h2 className="text-[17px] font-semibold text-[var(--ink)]">
              {title}
            </h2>
          ) : (
            <span />
          )}
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

export function StatusPill({ status }: { status: AppointmentStatus }) {
  const tone = {
    Scheduled: "bg-[#fdf3d7] text-[#7a5200]",
    Confirmed: "bg-[#dceef9] text-[#085a7d]",
    CheckedIn: "bg-[#e3f4e8] text-[#12672f]",
    InProgress: "bg-[#e3f4e8] text-[#12672f]",
    Completed: "bg-[var(--surface-strong)] text-[#3d4a55]",
    Cancelled: "bg-[var(--danger-soft)] text-[var(--danger)]",
    NoShow: "bg-[var(--danger-soft)] text-[var(--danger)]",
    Rescheduled: "bg-[var(--secondary-surface)] text-[var(--secondary-text)]",
    FollowUpRequired: "bg-[var(--danger-soft)] text-[var(--danger)]",
  }[displayAppointmentStatus(status)];

  return (
    <span className={clsx("inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold", tone)}>
      <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
      {appointmentStatusLabel(status)}
    </span>
  );
}

export function PriorityTag({ priority }: { priority: Priority }) {
  // Low and Normal are the default, so they are not shown (docs/58-design-system.md: colour only when it means something).
  if (priority === "Low" || priority === "Normal") return null;
  const tone = {
    High: "border-[#ecd28a] bg-[#fff7e0] text-[#7a5200]",
    Urgent: "border-[var(--danger)] bg-[var(--danger-soft)] text-[var(--danger)]",
  }[priority];

  return (
    <span
      className={clsx(
        "rounded-full border bg-white px-2.5 py-1 text-xs font-semibold",
        tone,
      )}
    >
      {priority}
    </span>
  );
}

export function ProgressBar({
  value,
  color = "var(--accent)",
}: {
  value: number;
  color?: string;
}) {
  return (
    <div className="h-2 overflow-hidden rounded-full bg-[var(--surface-subtle)]">
      <div
        className="h-full rounded-full"
        style={{ width: `${Math.min(value, 100)}%`, background: color }}
      />
    </div>
  );
}
