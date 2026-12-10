"use client";

import { durationLabel } from "@/lib/duration-choices";

/** Duration in 15-minute steps with − / + only (no typing), 15 min to 24 h. Matches the 15-minute schedule grid. */
export function DurationStepper({ value, onChange, disabled, label = "Duration" }: { value?: number; onChange: (minutes: number) => void; disabled?: boolean; label?: string }) {
  const minutes = value ?? 0;
  const step = (delta: number) => onChange(Math.min(1440, Math.max(15, (minutes || 0) + delta)));
  const button = "inline-flex size-11 items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--surface)] text-xl font-semibold text-[var(--foreground)] hover:bg-[var(--color-hover)] disabled:opacity-40";
  return <div className="flex items-center gap-3" role="group" aria-label={label}>
    <button type="button" className={button} aria-label="15 minutes less" disabled={disabled || minutes <= 15} onClick={() => step(-15)}>−</button>
    <output aria-live="polite" className="min-w-24 text-center text-base font-semibold tabular-nums">{minutes ? durationLabel(minutes) : "—"}</output>
    <button type="button" className={button} aria-label="15 minutes more" disabled={disabled || minutes >= 1440} onClick={() => step(15)}>+</button>
  </div>;
}
