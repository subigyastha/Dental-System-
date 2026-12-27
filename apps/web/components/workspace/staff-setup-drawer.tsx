"use client";

import { ClockInput } from "@/components/workspace/clock-input";
import { useMemo, useState, type FormEvent, type ReactNode } from "react";

import { Button } from "@/components/ui";
import { SegmentedControl } from "@/components/workspace/data-table";
import { Drawer, Field, inputClassName } from "@/components/workspace/elements";
import {
  availabilityFromWeek,
  buildStaffDraft,
  contactError,
  dayNames,
  defaultWeek,
  roleLabel,
  simpleRoleFor,
  simpleRoles,
  weekError,
  weekFromAvailability,
  type StaffSetupForm,
  type WeekRow,
} from "@/components/workspace/staff-setup";
import type { StaffMember } from "@/lib/domain";
import { createStaffMember, updateStaffMember, updateStaffProviderSchedule } from "@/lib/staff-api";
import { requestErrorMessage } from "@/lib/request-error";

/** Add / edit staff: name, phone or email, role, and working hours for doctors. One footer, 520px drawer. */
export function StaffSetupDrawer({
  allowedRoles,
  initialStaff,
  onClose,
  onSaved,
  organizationId,
  showAdvancedRoles,
}: {
  allowedRoles: StaffMember["role"][];
  initialStaff?: StaffMember;
  onClose: () => void;
  onSaved: (result: { message: string; failed?: boolean; providerId?: string }) => void;
  organizationId: string;
  showAdvancedRoles: boolean;
}) {
  const [form, setForm] = useState<StaffSetupForm>({
    name: initialStaff?.name ?? "",
    phone: initialStaff?.phone ?? "",
    email: initialStaff?.email ?? "",
    role: initialStaff?.role ?? "Receptionist",
  });
  const originalAvailability = initialStaff?.provider?.availability;
  const [week, setWeek] = useState<WeekRow[]>(() => originalAvailability ? weekFromAvailability(originalAvailability) : defaultWeek());
  const [weekTouched, setWeekTouched] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const simpleRole = simpleRoleFor(form.role) ?? "";
  const roleOptions = useMemo(() => simpleRoles.filter((entry) => allowedRoles.includes(entry.role)).map((entry) => [entry.key, entry.key] as const), [allowedRoles]);
  const draftPreview = buildStaffDraft(form, initialStaff);
  const showHours = draftPreview.isSchedulable;

  function updateDay(dayOfWeek: number, change: Partial<WeekRow>) {
    setWeekTouched(true);
    setWeek((current) => current.map((row) => row.dayOfWeek === dayOfWeek ? { ...row, ...change, kept: undefined } : row));
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const problem = !form.name.trim() ? "Enter a name." : contactError(form) ?? (showHours ? weekError(week) : null);
    if (problem) { setError(problem); return; }
    setIsSaving(true);
    setError(null);
    const draft = buildStaffDraft(form, initialStaff);
    let saved: StaffMember;
    try {
      saved = initialStaff
        ? await updateStaffMember(organizationId, initialStaff.id, draft)
        : await createStaffMember(organizationId, draft);
    } catch (requestError) {
      setError(requestErrorMessage(requestError, "Could not save this person."));
      setIsSaving(false);
      return;
    }
    const verb = initialStaff ? "updated" : "added";
    const newSchedule = !initialStaff?.providerId || saved.providerId !== initialStaff.providerId;
    if (!draft.isSchedulable || !saved.providerId || (!weekTouched && !newSchedule)) {
      onSaved({ message: `${saved.name} ${verb}.`, providerId: saved.providerId });
      return;
    }
    try {
      await updateStaffProviderSchedule(
        organizationId,
        saved.providerId,
        availabilityFromWeek(week, saved.provider?.availability ?? originalAvailability),
        saved.provider?.recurringBlocks ?? [],
        saved.provider?.blockedTimes ?? [],
      );
      onSaved({ message: `${saved.name} ${verb} with working hours.`, providerId: saved.providerId });
    } catch (requestError) {
      onSaved({ failed: true, providerId: saved.providerId, message: `${saved.name} ${verb}, but working hours were not saved: ${requestErrorMessage(requestError, "try again from Edit.")}` });
    }
  }

  const otherRole = simpleRole ? null : form.role;

  return (
    <Drawer closeDisabled={isSaving} context="Name, how to reach them, and their role." onClose={onClose} title={initialStaff ? `Edit ${initialStaff.name}` : "Add staff"}>
      <form className="space-y-5" noValidate onSubmit={handleSubmit}>
        {error ? <div className="rounded-lg border border-[var(--danger)] bg-[var(--danger-soft)] p-3 text-sm text-[var(--danger)]" role="alert">{error}</div> : null}
        <Field label="Name">
          <input autoComplete="off" className={inputClassName} onChange={(event) => setForm({ ...form, name: event.target.value })} required value={form.name} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Phone">
            <input autoComplete="off" className={inputClassName} inputMode="tel" onChange={(event) => setForm({ ...form, phone: event.target.value })} type="tel" value={form.phone} />
          </Field>
          <Field label="Email">
            <input autoComplete="off" className={inputClassName} onChange={(event) => setForm({ ...form, email: event.target.value })} type="email" value={form.email} />
          </Field>
        </div>
        <p className="-mt-2 text-xs text-[var(--text-muted)]">Phone or email is enough. Signing in needs an email and a password (set it later from the ⋯ menu).</p>

        <div className="space-y-2">
          <div className="text-sm font-medium text-[var(--foreground)]">Role</div>
          <SegmentedControl label="Role" onChange={(key) => { const entry = simpleRoles.find((item) => item.key === key); if (entry) setForm({ ...form, role: entry.role }); }} options={roleOptions} value={simpleRole} />
          {otherRole ? <p className="text-xs text-[var(--text-muted)]">Current role: {roleLabel(otherRole)}. It stays unless you pick one above.</p> : null}
          {showAdvancedRoles ? (
            <label className="block pt-1">
              <span className="text-xs text-[var(--text-muted)]">Advanced role</span>
              <select className={inputClassName + " mt-1"} onChange={(event) => setForm({ ...form, role: event.target.value as StaffMember["role"] })} value={form.role}>
                {allowedRoles.map((role) => <option key={role} value={role}>{roleLabel(role)}{simpleRoleFor(role) ? ` (${role})` : ""}</option>)}
              </select>
            </label>
          ) : null}
        </div>

        {showHours ? (
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium text-[var(--foreground)]">Working hours</legend>
            <p className="text-xs text-[var(--text-muted)]">Bookings can use these hours.</p>
            <div className="divide-y divide-[var(--border)] rounded-lg border border-[var(--border)]">
              {week.map((row) => <HoursRow key={row.dayOfWeek} onChange={(change) => updateDay(row.dayOfWeek, change)} row={row} />)}
            </div>
          </fieldset>
        ) : null}

        <DrawerFooter>
          <Button disabled={isSaving} onClick={onClose} variant="ghost">Cancel</Button>
          <Button loading={isSaving} loadingLabel="Saving…" type="submit">{initialStaff ? "Save" : "Add staff"}</Button>
        </DrawerFooter>
      </form>
    </Drawer>
  );
}

function HoursRow({ onChange, row }: { onChange: (change: Partial<WeekRow>) => void; row: WeekRow }) {
  const day = dayNames[row.dayOfWeek];
  return (
    <div className="flex min-h-14 flex-wrap items-center gap-3 px-3 py-2">
      <label className="flex w-32 items-center gap-2 text-sm">
        <input checked={row.on} onChange={(event) => onChange({ on: event.target.checked })} type="checkbox" />
        {day}
      </label>
      {row.kept ? (
        <span className="flex flex-1 items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
          Split hours {row.start}–{row.end}
          <button className="text-[var(--selected-text)] underline" onClick={() => onChange({})} type="button">Use one window</button>
        </span>
      ) : row.on ? (
        <span className="flex flex-1 items-center gap-2">
          <ClockInput aria-label={`${day} start`} className={inputClassName + " w-auto flex-1"} onChange={(event) => onChange({ start: event.target.value })} value={row.start} />
          <span aria-hidden="true" className="text-[var(--text-muted)]">–</span>
          <ClockInput aria-label={`${day} end`} className={inputClassName + " w-auto flex-1"} onChange={(event) => onChange({ end: event.target.value })} value={row.end} />
        </span>
      ) : <span className="text-sm text-[var(--text-muted)]">Off</span>}
    </div>
  );
}

function DrawerFooter({ children }: { children: ReactNode }) {
  return <div className="sticky -bottom-5 -mx-5 flex justify-end gap-2 border-t border-[var(--border)] bg-[var(--surface)] px-5 py-4">{children}</div>;
}
