"use client";

import { useEffect, useRef, useState } from "react";

import {
  checkBooking,
  checkStatusLine,
  clinicMinutes,
  clinicTime,
  hhmm,
  lengthLabel,
  moveEnd,
  moveStart,
  parseClockInput,
  STEP_MINUTES,
  type BookingCheck,
  type BookingCheckRequest,
  type BookingCheckSuggestion,
} from "@/lib/booking-check";

/** Live, debounced POST /v1/booking/check (doc 62 §3). `request` null pauses it. */
export function useBookingCheck(request: BookingCheckRequest | null, delayMs = 300) {
  const [state, setState] = useState<{ key: string; check: BookingCheck | null; loading: boolean; error: string | null }>({ key: "", check: null, loading: false, error: null });
  const [revision, setRevision] = useState(0);
  const key = request ? JSON.stringify(request) : "";
  const requestRef = useRef(request);
  requestRef.current = request;

  useEffect(() => {
    if (!key) {
      setState({ key: "", check: null, loading: false, error: null });
      return;
    }
    const controller = new AbortController();
    setState((current) => ({ ...current, key, loading: true, error: null }));
    const timer = window.setTimeout(() => {
      void checkBooking(requestRef.current!, controller.signal)
        .then((check) => { if (!controller.signal.aborted) setState({ key, check, loading: false, error: null }); })
        .catch((error) => {
          if (controller.signal.aborted || (error instanceof DOMException && error.name === "AbortError")) return;
          setState((current) => ({ ...current, key, loading: false, error: "Couldn't check this time. You can still book." }));
        });
    }, delayMs);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [key, delayMs, revision]);

  // A result for an older request still shows (no flicker), marked as loading until the new one lands.
  return { check: state.check, loading: state.loading || state.key !== key, error: state.error, current: state.key === key && !state.loading, refresh: () => setRevision((value) => value + 1) };
}

const stepButton = "inline-flex size-11 shrink-0 items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--surface)] text-xl font-semibold text-[var(--foreground)] hover:bg-[var(--color-hover)] disabled:opacity-40";

function ClockField({ label, value, onCommit, disabled, min, max }: { label: string; value: number; onCommit: (minutes: number) => void; disabled?: boolean; min: number; max: number }) {
  const [text, setText] = useState(hhmm(value));
  const [invalid, setInvalid] = useState(false);
  const [focused, setFocused] = useState(false);
  useEffect(() => { if (!focused) { setText(hhmm(value)); setInvalid(false); } }, [value, focused]);
  const commit = () => {
    const parsed = parseClockInput(text);
    if (parsed === null) { setInvalid(true); return; }
    setInvalid(false);
    onCommit(Math.round(parsed / STEP_MINUTES) * STEP_MINUTES);
  };
  const id = `time-${label.toLowerCase()}`;
  return (
    <div className="min-w-0">
      <label className="mb-1 block text-sm font-medium text-[var(--foreground)]" htmlFor={id}>{label}</label>
      <div className="flex items-center gap-1.5" role="group" aria-label={label}>
        <button type="button" className={stepButton} aria-label={`${label} 5 minutes earlier`} disabled={disabled || value - STEP_MINUTES < min} onClick={() => onCommit(value - STEP_MINUTES)}>−</button>
        <input
          aria-invalid={invalid || undefined}
          className={`h-11 w-[4.75rem] rounded-lg border bg-white px-2 text-center text-base font-semibold tabular-nums outline-none focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-soft)] ${invalid ? "border-[var(--danger)]" : "border-[var(--border)]"}`}
          disabled={disabled}
          id={id}
          inputMode="numeric"
          maxLength={5}
          onBlur={() => { setFocused(false); commit(); }}
          onChange={(event) => setText(event.target.value)}
          onFocus={(event) => { setFocused(true); event.currentTarget.select(); }}
          onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); commit(); event.currentTarget.blur(); } }}
          placeholder="hh:mm"
          value={text}
        />
        <button type="button" className={stepButton} aria-label={`${label} 5 minutes later`} disabled={disabled || value + STEP_MINUTES > max} onClick={() => onCommit(value + STEP_MINUTES)}>+</button>
      </div>
      {invalid ? <p className="mt-1 text-xs text-[var(--danger)]" role="alert">Type a 24-hour time, like 14:05.</p> : null}
    </div>
  );
}

/** Start and End with − / + (5 min) and typing; the length shows as text. Moving Start moves End. */
export function TimeRangeFields({ start, end, onChange, disabled }: { start: number; end: number; onChange: (next: { start: number; end: number }) => void; disabled?: boolean }) {
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-end gap-x-5 gap-y-3">
        <ClockField disabled={disabled} label="Start" max={1440 - STEP_MINUTES} min={0} onCommit={(minutes) => onChange(moveStart(start, end, minutes))} value={start} />
        <ClockField disabled={disabled} label="End" max={1440} min={start + STEP_MINUTES} onCommit={(minutes) => onChange(moveEnd(start, minutes))} value={end} />
      </div>
      <p className="text-sm text-[var(--text-muted)]" aria-live="polite">Length: <span className="font-medium text-[var(--foreground)]">{lengthLabel(end - start)}</span></p>
    </div>
  );
}

/**
 * Thin timeline of the doctor's day (doc 62 §3): working hours shaded, breaks hatched, booked visits
 * grey; the new booking is blue, orange where it overlaps, light orange for cleanup only.
 * Tapping a free gap moves the booking there and keeps the length.
 */
export function DayStrip({ check, start, end, onPick, disabled }: { check: BookingCheck | null; start: number; end: number; onPick?: (start: number) => void; disabled?: boolean }) {
  const blocks = check?.dayBlocks;
  const working = blocks?.workingHours.map((item) => ({ from: clinicMinutes(item.startsAtIso), to: minutesEnd(item.endsAtIso) })) ?? [];
  const visits = blocks?.visits ?? [];
  const points = [start, end, ...working.flatMap((item) => [item.from, item.to]), ...visits.flatMap((visit) => [clinicMinutes(visit.startsAtIso), minutesEnd(visit.cleanupEndsAtIso)])];
  const from = Math.max(0, Math.floor((Math.min(...points) - 30) / 60) * 60);
  const to = Math.min(1440, Math.ceil((Math.max(...points) + 30) / 60) * 60);
  const span = Math.max(60, to - from);
  const pct = (minutes: number) => `${((Math.max(from, Math.min(to, minutes)) - from) / span) * 100}%`;
  const width = (a: number, b: number) => `${(Math.max(0, Math.min(to, b) - Math.max(from, a)) / span) * 100}%`;
  const hours: number[] = [];
  for (let hour = Math.ceil(from / 60) * 60; hour <= to; hour += span > 600 ? 120 : 60) hours.push(hour);
  const overlaps = check?.overlaps ?? [];
  const real = overlaps.filter((item) => !item.cleanupOnly);
  const cleanup = overlaps.filter((item) => item.cleanupOnly);
  const length = end - start;

  function pick(event: React.MouseEvent<HTMLDivElement>) {
    if (!onPick || disabled) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const minute = from + ((event.clientX - rect.left) / rect.width) * span;
    const busy = visits.some((visit) => minute >= clinicMinutes(visit.startsAtIso) && minute < minutesEnd(visit.cleanupEndsAtIso));
    if (busy) return;
    // Start where tapped, snapped to 5 minutes; keep the length.
    const next = Math.max(0, Math.min(1440 - length, Math.round(minute / STEP_MINUTES) * STEP_MINUTES));
    onPick(next);
  }

  return (
    <div aria-label="Doctor's day" className="space-y-1" role="group">
      <div
        className={`relative h-12 overflow-hidden rounded-lg border border-[var(--border)] bg-[repeating-linear-gradient(135deg,#f4f4f5_0,#f4f4f5_4px,#ffffff_4px,#ffffff_8px)] ${onPick && !disabled ? "cursor-pointer" : ""}`}
        onClick={pick}
        title={onPick ? "Tap a free gap to move the booking there" : undefined}
      >
        {working.map((item, index) => (
          <div className="absolute inset-y-0 bg-white" key={`w${index}`} style={{ left: pct(item.from), width: width(item.from, item.to) }} />
        ))}
        {blocks?.breaks.concat(blocks.blocked).map((item, index) => (
          <div className="absolute inset-y-0 bg-[repeating-linear-gradient(135deg,#e1e1e5_0,#e1e1e5_3px,transparent_3px,transparent_7px)]" key={`b${index}`} style={{ left: pct(clinicMinutes(item.startsAtIso)), width: width(clinicMinutes(item.startsAtIso), minutesEnd(item.endsAtIso)) }} title={item.reason || "Break"} />
        ))}
        {visits.map((visit) => {
          const a = clinicMinutes(visit.startsAtIso);
          const b = minutesEnd(visit.endsAtIso);
          const c = minutesEnd(visit.cleanupEndsAtIso);
          return (
            <div key={visit.appointmentId}>
              <div className="absolute top-1 h-5 overflow-hidden rounded bg-[#d4d4d8] px-1 text-[11px] leading-5 text-[#3f3f46]" style={{ left: pct(a), width: width(a, b) }} title={`${visit.label ?? "Visit"} ${clinicTime(visit.startsAtIso)}–${clinicTime(visit.endsAtIso)}`}>
                <span className="whitespace-nowrap">{visit.label ?? "Visit"} {clinicTime(visit.startsAtIso)}–{clinicTime(visit.endsAtIso)}</span>
              </div>
              {c > b ? <div className="absolute top-1 h-5 rounded-r bg-[#e4e4e7]" style={{ left: pct(b), width: width(b, c) }} title="Cleanup" /> : null}
            </div>
          );
        })}
        <div className="absolute bottom-1 h-5 rounded bg-[var(--color-primary,#0b6e99)]/85" style={{ left: pct(start), width: width(start, end) }} />
        {real.map((item) => {
          const a = Math.max(start, clinicMinutes(item.startsAtIso));
          const b = Math.min(end, minutesEnd(item.endsAtIso));
          return <div className="absolute bottom-1 h-5 rounded bg-orange-500" key={`o${item.appointmentId}`} style={{ left: pct(a), width: width(a, b) }} />;
        })}
        {cleanup.map((item) => {
          const a = Math.max(start, clinicMinutes(item.startsAtIso));
          const b = Math.min(end, minutesEnd(item.cleanupEndsAtIso));
          return <div className="absolute bottom-1 h-5 rounded bg-orange-300" key={`c${item.appointmentId}`} style={{ left: pct(Math.min(a, b)), width: width(Math.min(a, b), Math.max(a, b)) }} />;
        })}
      </div>
      <div className="relative h-4 text-[11px] tabular-nums text-[var(--text-muted)]">
        {hours.map((hour) => <span className="absolute -translate-x-1/2" key={hour} style={{ left: pct(hour) }}>{hhmm(hour)}</span>)}
      </div>
      {real.length ? <p className="text-xs font-medium text-orange-800">overlaps {Math.max(...real.map((item) => item.overlapMinutes))} min</p> : cleanup.length ? <p className="text-xs text-orange-700">cleanup {Math.max(...cleanup.map((item) => item.overlapMinutes))} min</p> : null}
      {!blocks ? <p className="text-xs text-[var(--text-muted)]">Loading the doctor&apos;s day…</p> : null}
    </div>
  );
}

function minutesEnd(iso: string) {
  // An end at midnight reads as 24:00, not 00:00.
  const minutes = clinicMinutes(iso);
  return minutes === 0 ? 1440 : minutes;
}

const toneClass = {
  free: "border-emerald-200 bg-emerald-50 text-emerald-900",
  overlap: "border-orange-300 bg-orange-50 text-orange-950",
  warning: "border-amber-300 bg-[#fff7e0] text-[#7a5200]",
} as const;

/** One-line status plus the one-tap fixes (doc 62 §3). Nothing is disabled; the fixes are shortcuts. */
export function BookingCheckStatus({ check, loading, error, onApply, onOpenVisit, providerName }: {
  check: BookingCheck | null;
  loading: boolean;
  error: string | null;
  onApply?: (suggestion: BookingCheckSuggestion) => void;
  onOpenVisit?: (appointmentId: string) => void;
  providerName?: (providerId: string) => string | undefined;
}) {
  if (error && !check) return <p className="rounded-lg border border-[var(--border)] bg-[var(--surface-muted)] p-3 text-sm text-[var(--text-muted)]" role="status">{error}</p>;
  if (!check) return <p className="rounded-lg border border-[var(--border)] bg-[var(--surface-muted)] p-3 text-sm text-[var(--text-muted)]" role="status">{loading ? "Checking this time…" : "Pick a doctor and time to check."}</p>;
  const status = checkStatusLine(check);
  const suggestions = status.tone === "free" ? [] : (check.suggestions ?? []);
  const busy = check.warnings.find((warning) => warning.code === "CLIENT_BUSY" && warning.appointmentId);
  return (
    <div aria-live="polite" className={`space-y-2 rounded-lg border p-3 text-sm ${toneClass[status.tone]} ${loading ? "opacity-70" : ""}`} role="status">
      <p className={status.strong ? "font-bold" : "font-medium"}>{status.text}{loading ? " · checking…" : ""}</p>
      {suggestions.length || (busy && onOpenVisit) ? (
        <div className="flex flex-wrap gap-2">
          {suggestions.map((suggestion) => (
            <button
              className="min-h-10 rounded-lg border border-[var(--border)] bg-white px-3 text-sm font-medium text-[var(--foreground)] hover:border-[var(--accent)] disabled:opacity-50"
              disabled={!onApply || loading}
              key={`${suggestion.kind}-${suggestion.providerId ?? ""}-${suggestion.startsAtIso}`}
              onClick={() => onApply?.(suggestion)}
              type="button"
            >
              {suggestion.kind === "other_provider" && suggestion.providerId && providerName?.(suggestion.providerId) && !suggestion.label.includes(providerName(suggestion.providerId)!) ? `${providerName(suggestion.providerId)} is free` : suggestion.label}
            </button>
          ))}
          {busy && onOpenVisit ? (
            <button className="min-h-10 rounded-lg border border-[var(--border)] bg-white px-3 text-sm font-medium text-[var(--foreground)] hover:border-[var(--accent)]" onClick={() => onOpenVisit(busy.appointmentId!)} type="button">Open that visit</button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
