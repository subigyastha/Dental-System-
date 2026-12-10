import type { AvailabilityDraft, StaffDraft } from "@/components/workspace/app-state";
import type { StaffMember } from "@/lib/domain";

/**
 * Simplified staff setup (study 55): three roles, mapped onto the existing
 * auth roles so no permission rules change.
 *
 * | Shown      | Stored role    | Label     | Schedule |
 * |------------|----------------|-----------|----------|
 * | Doctor     | `Provider`     | Doctor    | yes, working hours |
 * | Reception  | `Receptionist` | Reception | no       |
 * | Admin      | `Admin`        | Admin     | no       |
 *
 * Other stored roles (Owner, Manager, Scheduler, Assistant, Finance,
 * InventoryManager) are kept as they are and only changeable from the
 * advanced role list, shown when the `access_matrix` module is on.
 */
export type SimpleRole = "Doctor" | "Reception" | "Admin";

export const simpleRoles: ReadonlyArray<{ key: SimpleRole; role: StaffMember["role"]; staffLabel: string }> = [
  { key: "Doctor", role: "Provider", staffLabel: "Doctor" },
  { key: "Reception", role: "Receptionist", staffLabel: "Reception" },
  { key: "Admin", role: "Admin", staffLabel: "Admin" },
];

export function simpleRoleFor(role: StaffMember["role"]): SimpleRole | null {
  return simpleRoles.find((entry) => entry.role === role)?.key ?? null;
}

export function roleLabel(role: StaffMember["role"]) {
  const simple = simpleRoleFor(role);
  if (simple) return simple;
  return role === "InventoryManager" ? "Inventory Manager" : role === "SuperAdmin" ? "Super Admin" : role;
}

export const dayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export type WeekRow = {
  dayOfWeek: number;
  on: boolean;
  start: string;
  end: string;
  /** Original rows for a day with split or location-specific hours; kept as they are until the day is edited. */
  kept?: AvailabilityDraft[];
};

/** Sunday–Friday 09:00–17:00, Saturday off (matches the API default for a new schedule). */
export function defaultWeek(): WeekRow[] {
  return dayNames.map((_, dayOfWeek) => ({ dayOfWeek, on: dayOfWeek !== 6, start: "09:00", end: "17:00" }));
}

export function weekFromAvailability(availability: AvailabilityDraft[] | undefined): WeekRow[] {
  if (!availability) return defaultWeek();
  return dayNames.map((_, dayOfWeek) => {
    const all = availability.filter((item) => item.dayOfWeek === dayOfWeek);
    const active = all.filter((item) => item.isActive);
    if (!active.length) return { dayOfWeek, on: false, start: "09:00", end: "17:00" };
    const start = active.map((item) => item.startsAtLocal).sort()[0];
    const end = active.map((item) => item.endsAtLocal).sort().at(-1)!;
    const simple = active.length === 1 && !active[0].locationId;
    return simple ? { dayOfWeek, on: true, start, end } : { dayOfWeek, on: true, start, end, kept: all };
  });
}

/** Turns the week back into provider availability: one window per working day, split days left untouched. */
export function availabilityFromWeek(week: WeekRow[], original: AvailabilityDraft[] = []): AvailabilityDraft[] {
  const base = original.find((item) => item.isActive) ?? original[0];
  return week.flatMap((row) => {
    if (row.kept) return row.kept.map((item) => ({ ...item }));
    if (!row.on) return [];
    return [{
      dayOfWeek: row.dayOfWeek,
      startsAtLocal: row.start,
      endsAtLocal: row.end,
      slotDurationMinutes: base?.slotDurationMinutes ?? 60,
      bufferMinutes: base?.bufferMinutes ?? 0,
      isActive: true,
    }];
  });
}

export function weekError(week: WeekRow[]) {
  const bad = week.find((row) => row.on && !row.kept && (!row.start || !row.end || row.start >= row.end));
  return bad ? `${dayNames[bad.dayOfWeek]}: start must be before end.` : null;
}

export type StaffSetupForm = {
  name: string;
  phone: string;
  email: string;
  role: StaffMember["role"];
};

export function contactError(form: Pick<StaffSetupForm, "phone" | "email">) {
  return form.phone.trim() || form.email.trim() ? null : "Enter a phone number or an email.";
}

/** Builds the API draft, keeping every field the simple form doesn't show so an edit never wipes them. */
export function buildStaffDraft(form: StaffSetupForm, initial?: StaffMember): StaffDraft {
  const mapped = simpleRoles.find((entry) => entry.role === form.role);
  const roleUnchanged = initial?.role === form.role;
  const staffLabel = roleUnchanged && initial?.staffLabel ? initial.staffLabel : mapped?.staffLabel ?? roleLabel(form.role);
  const isSchedulable = form.role === "Provider" ? true : roleUnchanged ? initial?.isSchedulable ?? false : false;
  return {
    name: form.name.trim(),
    email: form.email.trim(),
    phone: form.phone.trim() || undefined,
    role: form.role,
    staffLabel,
    department: initial?.department || undefined,
    employeeCode: initial?.employeeCode || undefined,
    licenseNumber: initial?.licenseNumber || undefined,
    employmentType: initial?.employmentType || undefined,
    startDateIso: initial?.startDateIso || undefined,
    emergencyContactName: initial?.emergencyContactName || undefined,
    emergencyContactPhone: initial?.emergencyContactPhone || undefined,
    notes: initial?.notes || undefined,
    status: initial?.status ?? "Active",
    isSchedulable,
    specialty: initial?.provider?.specialty || undefined,
    color: initial?.provider?.color || undefined,
    providerStatus: initial?.provider?.status,
  };
}
