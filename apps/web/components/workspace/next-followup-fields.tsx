"use client";

import { useMemo } from "react";
import { clinicDateTime } from "@/lib/followup-work";
import { followupCallPresets, visitFollowupPresets, VISIT_DEFAULT_PRESET, type FollowupPreset } from "@/lib/followup-presets";
import { NO_FOLLOWUP_REASONS, VISIT_FOLLOWUP_REASONS, type NextFollowupChoice, type WhatNextChoice } from "@/lib/next-followup";
import { inputClassName, textareaClassName } from "./elements";

const chip = (selected: boolean) =>
  "min-h-11 rounded-full border px-3 text-sm font-medium disabled:opacity-50 " +
  (selected ? "border-[var(--selected-border)] bg-[var(--accent-soft)] text-[var(--selected-text)]" : "border-[var(--border)] bg-[var(--surface)] text-[var(--foreground)] hover:bg-[var(--color-hover)]");
const segment = (selected: boolean) =>
  "min-h-12 rounded-md border px-2 text-[15px] font-semibold disabled:opacity-50 " +
  (selected ? "border-[var(--selected-border)] bg-[var(--accent-soft)] text-[var(--selected-text)]" : "border-[var(--border)] bg-[var(--surface)] text-[var(--foreground)] hover:bg-[var(--color-hover)]");

export function Chips({ label, options, selected, onPick, disabled }: { label: string; options: Array<{ label: string; value: string }>; selected: string; onPick: (value: string) => void; disabled?: boolean }) {
  return <div className="flex flex-wrap gap-2" role="group" aria-label={label}>
    {options.map((option) => <button key={option.label} type="button" aria-pressed={selected === option.value} className={chip(selected === option.value)} disabled={disabled} onClick={() => onPick(option.value)}>{option.label}</button>)}
  </div>;
}

function presetValue(preset: Pick<FollowupPreset, "date" | "time">) {
  return preset.date + (preset.time ? "T" + preset.time : "");
}

export function defaultVisitChoice(visitDateKey: string, now = new Date()): NextFollowupChoice {
  const presets = visitFollowupPresets(visitDateKey, now);
  const preset = presets.find((item) => item.key === VISIT_DEFAULT_PRESET) ?? presets[0];
  return { kind: "call", date: preset?.date ?? "", reason: "", note: "" };
}

/** Required "Next follow-up" step: presets counted from the visit date, Book now, or No follow-up. */
export function NextFollowupFields({ visitDateKey, value, onChange, disabled, canBook = true }: { visitDateKey: string; value: NextFollowupChoice | null; onChange: (value: NextFollowupChoice) => void; disabled?: boolean; canBook?: boolean }) {
  const presets = useMemo(() => visitFollowupPresets(visitDateKey), [visitDateKey]);
  const today = clinicDateTime(new Date()).date;
  const call = value?.kind === "call" ? value : null;
  return <fieldset className="space-y-4" disabled={disabled}>
    <legend className="mb-2 text-base font-semibold">Next follow-up <span className="text-[var(--danger)]">*</span></legend>
    <div className={"grid gap-2 " + (canBook ? "grid-cols-3" : "grid-cols-2")} role="group" aria-label="Next step">
      <button type="button" aria-pressed={value?.kind === "call"} className={segment(value?.kind === "call")} onClick={() => onChange(call ?? defaultVisitChoice(visitDateKey))}>Follow-up call</button>
      {canBook ? <button type="button" aria-pressed={value?.kind === "book"} className={segment(value?.kind === "book")} onClick={() => onChange({ kind: "book" })}>Book now</button> : null}
      <button type="button" aria-pressed={value?.kind === "none"} className={segment(value?.kind === "none")} onClick={() => onChange({ kind: "none", reason: value?.kind === "none" ? value.reason : "" })}>No follow-up</button>
    </div>
    {call ? <div className="space-y-3">
      <Chips label="When to call" options={presets.map((preset) => ({ label: preset.label, value: presetValue(preset) }))} selected={presetValue(call)} onPick={(next) => onChange({ ...call, date: next.slice(0, 10), time: undefined })} />
      <label className="block text-sm font-medium">Pick date
        <input className={inputClassName + " mt-1"} type="date" min={today} value={call.date} onChange={(event) => onChange({ ...call, date: event.target.value, time: undefined })} />
      </label>
      <Chips label="Reason" options={VISIT_FOLLOWUP_REASONS.map((reason) => ({ label: reason, value: reason }))} selected={call.reason} onPick={(reason) => onChange({ ...call, reason: call.reason === reason ? "" : reason })} />
      <label className="block text-sm font-medium">Note (optional)
        <textarea className={textareaClassName + " mt-1"} rows={2} maxLength={400} value={call.note} onChange={(event) => onChange({ ...call, note: event.target.value })} />
      </label>
    </div> : null}
    {value?.kind === "book" ? <p className="rounded-lg bg-[var(--surface-muted)] p-3 text-sm">Booking opens next with this client. A “Book next visit” follow-up stays open for today and closes when the booking is made.</p> : null}
    {value?.kind === "none" ? <div className="space-y-2">
      <p className="text-sm font-medium">Why no follow-up? <span className="text-[var(--danger)]">*</span></p>
      <Chips label="No follow-up reason" options={NO_FOLLOWUP_REASONS.map((reason) => ({ label: reason, value: reason }))} selected={NO_FOLLOWUP_REASONS.includes(value.reason) ? value.reason : value.reason ? "Other" : ""} onPick={(reason) => onChange({ kind: "none", reason: reason === "Other" ? "" : reason })} />
      {!NO_FOLLOWUP_REASONS.slice(0, -1).includes(value.reason) ? <input aria-label="Other reason" className={inputClassName} maxLength={200} placeholder="Reason" value={value.reason} onChange={(event) => onChange({ kind: "none", reason: event.target.value })} /> : null}
    </div> : null}
  </fieldset>;
}

/** "What next?" after Cancel or No-show: Rebook now, Call later (same-day presets first) or No follow-up. */
export function WhatNextFields({ value, onChange, disabled, canBook = true }: { value: WhatNextChoice | null; onChange: (value: WhatNextChoice) => void; disabled?: boolean; canBook?: boolean }) {
  const presets = useMemo(() => followupCallPresets(), []);
  const today = clinicDateTime(new Date()).date;
  const call = value?.kind === "call" ? value : null;
  return <fieldset className="space-y-3" disabled={disabled}>
    <legend className="mb-2 text-base font-semibold">What next? <span className="text-[var(--danger)]">*</span></legend>
    <div className={"grid gap-2 " + (canBook ? "grid-cols-3" : "grid-cols-2")} role="group" aria-label="What next">
      {canBook ? <button type="button" aria-pressed={value?.kind === "rebook"} className={segment(value?.kind === "rebook")} onClick={() => onChange({ kind: "rebook" })}>Rebook now</button> : null}
      <button type="button" aria-pressed={value?.kind === "call"} className={segment(value?.kind === "call")} onClick={() => onChange(call ?? { kind: "call", date: presets.find((preset) => preset.key === "tomorrow")!.date, reason: "Call to rebook" })}>Call later</button>
      <button type="button" aria-pressed={value?.kind === "none"} className={segment(value?.kind === "none")} onClick={() => onChange({ kind: "none" })}>No follow-up</button>
    </div>
    {call ? <>
      <Chips label="When to call" options={presets.map((preset) => ({ label: preset.label, value: presetValue(preset) }))} selected={presetValue(call)} onPick={(next) => onChange({ ...call, date: next.slice(0, 10), time: next.length > 10 ? next.slice(11) : undefined })} />
      <label className="block text-sm font-medium">Pick date
        <input className={inputClassName + " mt-1"} type="date" min={today} value={call.date} onChange={(event) => onChange({ ...call, date: event.target.value, time: undefined })} />
      </label>
    </> : null}
  </fieldset>;
}
