"use client";

import { ClockInput } from "@/components/workspace/clock-input";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Plus } from "lucide-react";

import { Button, Panel } from "@/components/ui";
import { AccessRolesPanel } from "@/components/workspace/access-roles-panel";
import { DataTable, DataTableControls, RowMenu, StatusChip, ToolbarSelect, type TableSort } from "@/components/workspace/data-table";
import { roleLabel, simpleRoles } from "@/components/workspace/staff-setup";
import { StaffSetupDrawer } from "@/components/workspace/staff-setup-drawer";
import { useWorkspaceModules } from "@/components/workspace/use-workspace-modules";
import type { StaffMember } from "@/lib/domain";
import {
  buildBlockedTimeIso,
  formatDualDate,
} from "@/components/workspace/workspace-utils";
import { dateKeyInTimeZone, getMinutesInNepalFromIso, NEPAL_TIME_ZONE } from "@/lib/calendar";
import {
  AvailabilityDraft,
  BlockedTimeDraft,
  RecurringBlockDraft,
  useWorkspaceApp,
} from "@/components/workspace/app-state";
import {
  deactivateStaffMember,
  loadStaffDetail,
  loadStaffDirectory,
  resetStaffMemberPassword,
  restoreStaffMember,
  updateStaffProviderSchedule,
} from "@/lib/staff-api";
import {
  directoryItemToStaffMember,
  type StaffDirectoryData,
  type StaffDirectoryItem,
} from "@/lib/staff-domain";
import { isAbortedRequest, requestErrorMessage } from "@/lib/request-error";
import {
  EmptyState,
  Drawer,
  Field,
  PageHeader,
  inputClassName,
} from "@/components/workspace/elements";

const roleOptions: StaffMember["role"][] = [
  "Owner",
  "Admin",
  "Manager",
  "Receptionist",
  "Scheduler",
  "Provider",
  "Assistant",
  "Finance",
  "InventoryManager",
];

const staffStatusOptions: StaffMember["status"][] = ["Active", "Invited", "Inactive", "Suspended"];
const dayLabels = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const sortOptions = [
  { value: "name", label: "Name" },
  { value: "role", label: "Role" },
  { value: "status", label: "Status" },
  { value: "lastLogin", label: "Last sign-in" },
];
const columns = [
  { key: "name", label: "Name", sortable: true, className: "w-[30%]" },
  { key: "role", label: "Role", sortable: true },
  { key: "contact", label: "Contact", className: "w-[28%]" },
  { key: "status", label: "Status", sortable: true },
  { key: "actions", label: "", className: "w-16" },
];

type DetailTarget = "edit" | "schedule" | "password";

export function StaffPage() {
  const { data, invalidatePlanningCaches, sessionUser, workspaceBootstrap } = useWorkspaceApp();
  const modules = useWorkspaceModules();
  const advanced = modules.access_matrix;
  const organizationId = workspaceBootstrap.context.organization.id;
  const canManageOwnerAccounts = workspaceBootstrap.context.actor.roles.includes("Owner");
  const assignableRoles = canManageOwnerAccounts
    ? roleOptions
    : roleOptions.filter((option) => option !== "Owner");
  const [directory, setDirectory] = useState<StaffDirectoryData | null>(null);
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [role, setRole] = useState("");
  const [status, setStatus] = useState("");
  const [locationId, setLocationId] = useState("");
  const [sort, setSort] = useState<TableSort>({ key: "name", direction: "asc" });
  const [page, setPage] = useState(1);
  const [editingStaff, setEditingStaff] = useState<StaffMember | null>(null);
  const [scheduleStaff, setScheduleStaff] = useState<StaffMember | null>(null);
  const [passwordStaff, setPasswordStaff] = useState<StaffMember | null>(null);
  const [lifecycleStaff, setLifecycleStaff] = useState<StaffDirectoryItem | null>(null);
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [actionLoadingId, setActionLoadingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(query.trim());
      setPage(1);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [query]);

  const refresh = useCallback(async (signal?: AbortSignal, background = false) => {
    if (!background) setIsLoading(true);
    setError(null);
    try {
      const result = await loadStaffDirectory({
        page,
        limit: 25,
        query: debouncedQuery || undefined,
        role: role || undefined,
        status: status || undefined,
        locationId: locationId || undefined,
        sort: sort.key as "name" | "role" | "status" | "lastLogin",
        direction: sort.direction,
        signal,
      });
      setDirectory(result);
    } catch (requestError) {
      if (!isAbortedRequest(requestError)) {
        setError(requestErrorMessage(requestError, "Could not load staff."));
      }
    } finally {
      if (!signal?.aborted) setIsLoading(false);
    }
  }, [debouncedQuery, locationId, page, role, sort, status]);

  useEffect(() => {
    const controller = new AbortController();
    void refresh(controller.signal);
    return () => controller.abort();
  }, [refresh]);

  const staffForAccess = useMemo(
    () => directory?.items.map((item) => directoryItemToStaffMember(organizationId, item)) ?? [],
    [directory?.items, organizationId],
  );

  const roleFilterOptions = useMemo(
    () => advanced
      ? roleOptions.map((option) => [option, roleLabel(option)] as const)
      : simpleRoles.map((entry) => [entry.role, entry.key] as const),
    [advanced],
  );

  async function loadDetailFor(item: StaffDirectoryItem, target: DetailTarget) {
    setActionLoadingId(item.id);
    setError(null);
    try {
      const detail = await loadStaffDetail(item.id);
      if (target === "edit") setEditingStaff(detail);
      else if (target === "schedule") setScheduleStaff(detail);
      else setPasswordStaff(detail);
    } catch (requestError) {
      setError(requestErrorMessage(requestError, "Could not load this person."));
    } finally {
      setActionLoadingId(null);
    }
  }

  async function lifecycle(item: StaffDirectoryItem) {
    setActionLoadingId(item.id);
    setError(null);
    try {
      if (item.status === "Inactive") await restoreStaffMember(item.id);
      else await deactivateStaffMember(item.id);
      setMessage(item.status === "Inactive" ? `${item.name} restored.` : `${item.name} archived.`);
      setLifecycleStaff(null);
      await refresh(undefined, true);
    } catch (requestError) {
      setError(requestErrorMessage(requestError, "Could not update this person."));
    } finally {
      setActionLoadingId(null);
    }
  }

  async function afterSave(result: { message: string; failed?: boolean; providerId?: string }) {
    setIsCreateOpen(false);
    setEditingStaff(null);
    if (result.failed) { setError(result.message); setMessage(null); } else { setMessage(result.message); }
    if (result.providerId) invalidatePlanningCaches({ providerIds: [result.providerId] });
    await refresh(undefined, true);
  }

  function resetFilters() {
    setQuery("");
    setRole("");
    setStatus("");
    setLocationId("");
    setSort({ key: "name", direction: "asc" });
    setPage(1);
  }

  if (isLoading && !directory) return <StaffSkeleton />;

  if (!directory) {
    return <div className="space-y-5"><PageHeader title="Staff" subtitle="Doctors, reception and admins." /><Panel><div className="p-5"><EmptyState actionLabel="Retry" body={error ?? "Staff is temporarily unavailable."} onAction={() => void refresh()} title="Staff could not load" /></div></Panel></div>;
  }

  const canManage = directory.capabilities.canManageStaff;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Staff"
        subtitle="Doctors, reception and admins. Doctors' working hours decide when they can be booked."
        action={canManage ? <Button onClick={() => setIsCreateOpen(true)}><Plus size={16} />Add staff</Button> : null}
      />

      {error ? <div className="rounded-lg border border-[var(--danger)] bg-[var(--danger-soft)] p-4 text-sm text-[var(--danger)]" role="alert">{error}</div> : null}
      {message ? <div className="rounded-lg border border-[var(--border)] bg-[var(--accent-soft)] p-4 text-sm text-[var(--selected-text)]" role="status">{message}</div> : null}

      <DataTableControls
        onReset={resetFilters}
        onSearch={setQuery}
        onSort={(value) => { setSort(value); setPage(1); }}
        placeholder="Search by name, phone or email"
        search={query}
        searchLabel="Search staff"
        sort={sort}
        sortOptions={sortOptions}
      >
        <ToolbarSelect allLabel="All roles" label="Role" onChange={(value) => { setRole(value); setPage(1); }} options={roleFilterOptions} value={role} />
        <ToolbarSelect allLabel="All statuses" label="Status" onChange={(value) => { setStatus(value); setPage(1); }} options={staffStatusOptions.map((option) => [option, option] as const)} value={status} />
        {data.locations.length > 1 ? <ToolbarSelect allLabel="All locations" label="Location" onChange={(value) => { setLocationId(value); setPage(1); }} options={data.locations.map((location) => [location.id, location.name] as const)} value={locationId} /> : null}
      </DataTableControls>

      {directory.items.length ? (
        <>
          <div className="hidden sm:block">
            <DataTable caption="Staff" columns={columns} onSort={(value) => { setSort(value); setPage(1); }} sort={sort}>
              {directory.items.map((item) => (
                <StaffRow
                  canManage={canManage && canManageItem(item, canManageOwnerAccounts)}
                  isLoading={actionLoadingId === item.id}
                  item={item}
                  key={item.id}
                  menu={staffMenu(item)}
                  onOpen={() => void loadDetailFor(item, "edit")}
                />
              ))}
            </DataTable>
          </div>
          <ul className="divide-y divide-[var(--border)] overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)] sm:hidden">
            {directory.items.map((item) => (
              <li className="flex items-center gap-2 px-3 py-3" key={item.id}>
                <button className="min-w-0 flex-1 text-left disabled:cursor-default" disabled={!canManage || !canManageItem(item, canManageOwnerAccounts) || actionLoadingId === item.id} onClick={() => void loadDetailFor(item, "edit")} type="button">
                  <div className="truncate font-semibold text-[var(--foreground)]">{item.name}</div>
                  <div className="truncate text-sm text-[var(--text-muted)]">{roleLabel(item.primaryRole)} · {contactLine(item)}</div>
                </button>
                <StaffStatus status={item.status} />
                <RowMenu items={staffMenu(item)} label={`Actions for ${item.name}`} />
              </li>
            ))}
          </ul>
        </>
      ) : (
        <Panel><div className="p-5"><EmptyState body="Change the search or filters, or add someone." title="No staff found" /></div></Panel>
      )}

      {directory.pagination.pageCount > 1 ? (
        <div className="flex items-center justify-between gap-3">
          <div className="text-sm text-[var(--text-muted)]">Page {directory.pagination.page} of {directory.pagination.pageCount} · {directory.pagination.total} people</div>
          <div className="flex gap-2"><Button disabled={page <= 1 || isLoading} onClick={() => setPage((value) => Math.max(1, value - 1))} variant="secondary">Previous</Button><Button disabled={page >= directory.pagination.pageCount || isLoading} onClick={() => setPage((value) => value + 1)} variant="secondary">Next</Button></div>
        </div>
      ) : null}

      {directory.capabilities.canManageAccess && advanced ? <AccessRolesPanel currentUser={sessionUser} locations={data.locations} staff={staffForAccess} /> : null}

      {isCreateOpen ? (
        <StaffSetupDrawer
          allowedRoles={assignableRoles}
          onClose={() => setIsCreateOpen(false)}
          onSaved={(result) => void afterSave(result)}
          organizationId={organizationId}
          showAdvancedRoles={advanced}
        />
      ) : null}

      {editingStaff ? (
        <StaffSetupDrawer
          allowedRoles={assignableRoles}
          initialStaff={editingStaff}
          onClose={() => setEditingStaff(null)}
          onSaved={(result) => void afterSave(result)}
          organizationId={organizationId}
          showAdvancedRoles={advanced}
        />
      ) : null}

      {scheduleStaff ? (
        <ScheduleModal
          onClose={() => setScheduleStaff(null)}
          onSubmit={async (availability, recurringBlocks, blockedTimes) => {
            if (!scheduleStaff.providerId) {
              return;
            }

            await updateStaffProviderSchedule(
              organizationId,
              scheduleStaff.providerId,
              availability,
              recurringBlocks,
              blockedTimes,
            );
            invalidatePlanningCaches({ providerIds: [scheduleStaff.providerId] });
            setScheduleStaff(null);
            setMessage("Schedule updated.");
          }}
          staff={scheduleStaff}
        />
      ) : null}

      {passwordStaff ? (
        <ResetPasswordModal
          onClose={() => setPasswordStaff(null)}
          onSubmit={async (password) => {
            await resetStaffMemberPassword(passwordStaff.id, password);
            setPasswordStaff(null);
            setMessage("Password set. Their other sign-ins were ended.");
          }}
          staff={passwordStaff}
        />
      ) : null}

      {lifecycleStaff ? (
        <StaffLifecycleDrawer
          isSaving={actionLoadingId === lifecycleStaff.id}
          onClose={() => setLifecycleStaff(null)}
          onConfirm={() => lifecycle(lifecycleStaff)}
          staff={lifecycleStaff}
        />
      ) : null}
    </div>
  );

  function staffMenu(item: StaffDirectoryItem) {
    if (!canManage || !canManageItem(item, canManageOwnerAccounts) || actionLoadingId === item.id) return [];
    return [
      { label: "Edit", onSelect: () => void loadDetailFor(item, "edit") },
      ...(item.isSchedulable ? [{ label: "Breaks and time off", onSelect: () => void loadDetailFor(item, "schedule") }] : []),
      ...(item.email ? [{ label: "Set password", onSelect: () => void loadDetailFor(item, "password") }] : []),
      { label: item.status === "Inactive" ? "Restore" : "Archive", onSelect: () => setLifecycleStaff(item) },
    ];
  }
}

function canManageItem(item: StaffDirectoryItem, canManageOwnerAccounts: boolean) {
  return item.primaryRole !== "Owner" || canManageOwnerAccounts;
}

function contactLine(item: StaffDirectoryItem) {
  return [item.phone, item.email].filter(Boolean).join(" · ") || "No contact";
}

function StaffRow({ canManage, isLoading, item, menu, onOpen }: {
  canManage: boolean;
  isLoading: boolean;
  item: StaffDirectoryItem;
  menu: Array<{ label: string; onSelect: () => void }>;
  onOpen: () => void;
}) {
  const open = canManage && !isLoading ? onOpen : undefined;
  return (
    <tr className={open ? "cursor-pointer" : undefined} onClick={open}>
      <td className="px-3 sm:px-4">
        {open ? <button className="block max-w-full truncate text-left font-semibold text-[var(--foreground)]" onClick={(event) => { event.stopPropagation(); open(); }} type="button">{item.name}</button> : <div className="truncate font-semibold text-[var(--foreground)]">{item.name}</div>}
        {item.staffLabel && item.staffLabel !== roleLabel(item.primaryRole) ? <div className="truncate text-sm text-[var(--text-muted)]">{item.staffLabel}</div> : null}
      </td>
      <td className="px-3 sm:px-4">{roleLabel(item.primaryRole)}</td>
      <td className="px-3 sm:px-4">
        {item.phone ? <div className="truncate">{item.phone}</div> : null}
        {item.email ? <div className="truncate text-[var(--text-muted)]">{item.email}</div> : null}
        {!item.phone && !item.email ? <span className="text-[var(--text-muted)]">No contact</span> : null}
      </td>
      <td className="px-3 sm:px-4"><StaffStatus status={item.status} /></td>
      <td className="px-3 text-right sm:px-4" onClick={(event) => event.stopPropagation()}><RowMenu items={menu} label={`Actions for ${item.name}`} /></td>
    </tr>
  );
}

function StaffStatus({ status }: { status: StaffMember["status"] }) {
  return <StatusChip tone={status === "Active" ? "accent" : status === "Suspended" ? "critical" : status === "Invited" ? "warning" : "plain"}>{status}</StatusChip>;
}

function StaffSkeleton() { return <div aria-busy="true" className="space-y-5" role="status"><span className="sr-only">Loading staff</span><div className="h-16 animate-pulse rounded-xl bg-[var(--surface-muted)] motion-reduce:animate-none" /><div className="h-96 animate-pulse rounded-xl border border-[var(--border)] bg-[var(--surface-muted)] motion-reduce:animate-none" /></div>; }

function StaffLifecycleDrawer({
  isSaving,
  onClose,
  onConfirm,
  staff,
}: {
  isSaving: boolean;
  onClose: () => void;
  onConfirm: () => Promise<void>;
  staff: StaffDirectoryItem;
}) {
  const restoring = staff.status === "Inactive";
  const [confirmation, setConfirmation] = useState("");
  const confirmText = staff.email || staff.name;
  const matches = confirmation.trim().toLowerCase() === confirmText.toLowerCase();

  return (
    <Drawer
      closeDisabled={isSaving}
      context={contactLine(staff)}
      onClose={onClose}
      title={restoring ? `Restore ${staff.name}` : `Archive ${staff.name}`}
    >
      <div className="space-y-5">
        <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-muted)] p-4 text-sm text-[var(--foreground)]">
          {restoring
            ? "Restoring reactivates this account. Existing role assignments remain governed separately."
            : "Archiving removes this account from active clinic work. It can be restored later; this does not permanently delete the staff record."}
        </div>
        <Field label={`Type ${confirmText} to confirm`}>
          <input
            autoComplete="off"
            className={inputClassName}
            onChange={(event) => setConfirmation(event.target.value)}
            value={confirmation}
          />
        </Field>
        <div className="flex justify-end gap-2">
          <Button disabled={isSaving} onClick={onClose} variant="ghost">Cancel</Button>
          <Button
            disabled={!matches}
            loading={isSaving}
            loadingLabel={restoring ? "Restoring..." : "Archiving..."}
            onClick={() => void onConfirm()}
          >
            {restoring ? "Restore account" : "Archive account"}
          </Button>
        </div>
      </div>
    </Drawer>
  );
}

function ScheduleModal({
  onClose,
  onSubmit,
  staff,
}: {
  onClose: () => void;
  onSubmit: (
    availability: AvailabilityDraft[],
    recurringBlocks: RecurringBlockDraft[],
    blockedTimes: BlockedTimeDraft[],
  ) => Promise<void>;
  staff: StaffMember;
}) {
  const { calendarMode } = useWorkspaceApp();
  const [availability, setAvailability] = useState<AvailabilityDraft[]>(
    staff.provider?.availability ?? [],
  );
  const [recurringBlocks, setRecurringBlocks] = useState<RecurringBlockDraft[]>(
    staff.provider?.recurringBlocks ?? [],
  );
  const [blockedTimes, setBlockedTimes] = useState<BlockedTimeDraft[]>(
    staff.provider?.blockedTimes ?? [],
  );
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!staff.providerId || !staff.provider) {
    return (
      <Drawer context={staff.name} onClose={onClose} title="Schedule">
        <EmptyState
          body="This account does not yet own a schedule profile. Mark it schedulable first."
          title="No provider schedule"
        />
      </Drawer>
    );
  }

  async function handleSave() {
    setIsSaving(true);
    setError(null);
    try {
      await onSubmit(availability, recurringBlocks, blockedTimes);
    } catch (requestError) {
      setError(requestErrorMessage(requestError, "Could not update this Provider schedule."));
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <Drawer
      closeDisabled={isSaving}
      context="Weekly windows, recurring blocks, and date-specific exceptions."
      onClose={onClose}
      title={`${staff.name} schedule`}
    >
      <div className="space-y-6">
        {error ? <div className="rounded-lg border border-[var(--danger)] bg-[var(--danger-soft)] p-3 text-sm text-[var(--danger)]" role="alert">{error}</div> : null}
        <div className="space-y-3">
          <div className="text-sm font-medium text-[var(--foreground)]">Weekly availability</div>
          {availability.length ? (
            availability.map((entry, index) => (
              <div className="grid gap-3 rounded-md border border-[var(--border)] p-3 md:grid-cols-[120px_1fr_1fr_130px_130px_80px]" key={entry.id ?? `${entry.dayOfWeek}-${index}`}>
                <select
                  className={inputClassName}
                  onChange={(event) =>
                    setAvailability((current) =>
                      current.map((item, itemIndex) =>
                        itemIndex === index ? { ...item, dayOfWeek: Number(event.target.value) } : item,
                      ),
                    )
                  }
                  value={entry.dayOfWeek}
                >
                  {dayLabels.map((label, dayIndex) => (
                    <option key={label} value={dayIndex}>
                      {label}
                    </option>
                  ))}
                </select>
                <ClockInput
                  className={inputClassName}
                  onChange={(event) =>
                    setAvailability((current) =>
                      current.map((item, itemIndex) =>
                        itemIndex === index ? { ...item, startsAtLocal: event.target.value } : item,
                      ),
                    )
                  }
                 
                  value={entry.startsAtLocal}
                />
                <ClockInput
                  className={inputClassName}
                  onChange={(event) =>
                    setAvailability((current) =>
                      current.map((item, itemIndex) =>
                        itemIndex === index ? { ...item, endsAtLocal: event.target.value } : item,
                      ),
                    )
                  }
                 
                  value={entry.endsAtLocal}
                />
                <input
                  className={inputClassName}
                  disabled
                  type="number"
                  value={entry.slotDurationMinutes}
                />
                <input
                  className={inputClassName}
                  min={0}
                  onChange={(event) =>
                    setAvailability((current) =>
                      current.map((item, itemIndex) =>
                        itemIndex === index
                          ? { ...item, bufferMinutes: Number(event.target.value) }
                          : item,
                      ),
                    )
                  }
                  type="number"
                  value={entry.bufferMinutes}
                />
                <Button
                  onClick={() =>
                    setAvailability((current) => current.filter((_, itemIndex) => itemIndex !== index))
                  }
                  variant="ghost"
                >
                  Remove
                </Button>
              </div>
            ))
          ) : (
            <div className="text-sm text-[var(--text-muted)]">
              No recurring windows set yet.
            </div>
          )}
          <Button
            onClick={() =>
              setAvailability((current) => [
                ...current,
                {
                  dayOfWeek: 1,
                  startsAtLocal: "09:00",
                  endsAtLocal: "17:00",
                  slotDurationMinutes: 60,
                  bufferMinutes: 10,
                  isActive: true,
                },
              ])
            }
            variant="secondary"
          >
            Add weekly window
          </Button>
        </div>

        <div className="space-y-3">
          <div className="text-sm font-medium text-[var(--foreground)]">Recurring blocks</div>
          {recurringBlocks.map((entry, index) => (
            <div className="grid gap-3 rounded-md border border-[var(--border)] p-3 md:grid-cols-[120px_1fr_1fr_minmax(0,1fr)_80px]" key={entry.id ?? `${entry.dayOfWeek}-${index}`}>
              <select
                className={inputClassName}
                onChange={(event) =>
                  setRecurringBlocks((current) =>
                    current.map((item, itemIndex) =>
                      itemIndex === index ? { ...item, dayOfWeek: Number(event.target.value) } : item,
                    ),
                  )
                }
                value={entry.dayOfWeek}
              >
                {dayLabels.map((label, dayIndex) => (
                  <option key={label} value={dayIndex}>
                    {label}
                  </option>
                ))}
              </select>
              <ClockInput
                className={inputClassName}
                onChange={(event) =>
                  setRecurringBlocks((current) =>
                    current.map((item, itemIndex) =>
                      itemIndex === index ? { ...item, startsAtLocal: event.target.value } : item,
                    ),
                  )
                }
               
                value={entry.startsAtLocal}
              />
              <ClockInput
                className={inputClassName}
                onChange={(event) =>
                  setRecurringBlocks((current) =>
                    current.map((item, itemIndex) =>
                      itemIndex === index ? { ...item, endsAtLocal: event.target.value } : item,
                    ),
                  )
                }
               
                value={entry.endsAtLocal}
              />
              <input
                className={inputClassName}
                onChange={(event) =>
                  setRecurringBlocks((current) =>
                    current.map((item, itemIndex) =>
                      itemIndex === index ? { ...item, reason: event.target.value } : item,
                    ),
                  )
                }
                placeholder="Lunch, rounds, admin"
                value={entry.reason}
              />
              <Button
                onClick={() =>
                  setRecurringBlocks((current) => current.filter((_, itemIndex) => itemIndex !== index))
                }
                variant="ghost"
              >
                Remove
              </Button>
            </div>
          ))}
          <Button
            onClick={() =>
              setRecurringBlocks((current) => [
                ...current,
                {
                  dayOfWeek: 1,
                  startsAtLocal: "13:00",
                  endsAtLocal: "14:00",
                  reason: "Break",
                  isActive: true,
                },
              ])
            }
            variant="secondary"
          >
            Add recurring block
          </Button>
        </div>

        <div className="space-y-3">
          <div className="text-sm font-medium text-[var(--foreground)]">Unavailable blocks</div>
          {blockedTimes.map((entry, index) => (
            <BlockedTimeEditor
              calendarMode={calendarMode}
              entry={entry}
              key={entry.id ?? `${entry.startsAtIso}-${index}`}
              onChange={(nextEntry) =>
                setBlockedTimes((current) =>
                  current.map((item, itemIndex) => (itemIndex === index ? nextEntry : item)),
                )
              }
              onRemove={() =>
                setBlockedTimes((current) => current.filter((_, itemIndex) => itemIndex !== index))
              }
            />
          ))}
          <Button
            onClick={() =>
            setBlockedTimes((current) => [
                ...current,
                {
                  startsAtIso: buildBlockedTimeIso(dateKeyInTimeZone(NEPAL_TIME_ZONE), "12:00"),
                  endsAtIso: buildBlockedTimeIso(dateKeyInTimeZone(NEPAL_TIME_ZONE), "13:00"),
                  reason: "Break",
                },
              ])
            }
            variant="secondary"
          >
            Add time block
          </Button>
        </div>

        <div className="flex justify-end gap-2">
          <Button disabled={isSaving} onClick={onClose} variant="ghost">
            Cancel
          </Button>
          <Button loading={isSaving} loadingLabel="Saving…" onClick={() => void handleSave()}>Save schedule</Button>
        </div>
      </div>
    </Drawer>
  );
}

function BlockedTimeEditor({
  calendarMode,
  entry,
  onChange,
  onRemove,
}: {
  calendarMode: "BS" | "AD";
  entry: BlockedTimeDraft;
  onChange: (entry: BlockedTimeDraft) => void;
  onRemove: () => void;
}) {
  const adDate = dateKeyInTimeZone(NEPAL_TIME_ZONE, new Date(entry.startsAtIso));
  const startTime = minutesToTimeInput(getMinutesInNepalFromIso(entry.startsAtIso));
  const endTime = minutesToTimeInput(getMinutesInNepalFromIso(entry.endsAtIso));

  return (
    <div className="grid gap-3 rounded-md border border-[var(--border)] p-3 md:grid-cols-[1.3fr_140px_140px_minmax(0,1fr)_80px]">
      <div className="space-y-1">
        <input
          className={inputClassName}
          onChange={(event) =>
            onChange({
              ...entry,
              startsAtIso: buildBlockedTimeIso(event.target.value, startTime),
              endsAtIso: buildBlockedTimeIso(event.target.value, endTime),
            })
          }
          type="date"
          value={adDate}
        />
        <div className="text-xs text-[var(--text-muted)]">{formatDualDate(adDate, calendarMode, "short")}</div>
      </div>
      <ClockInput
        className={inputClassName}
        onChange={(event) =>
          onChange({
            ...entry,
            startsAtIso: buildBlockedTimeIso(adDate, event.target.value),
          })
        }
       
        value={startTime}
      />
      <ClockInput
        className={inputClassName}
        onChange={(event) =>
          onChange({
            ...entry,
            endsAtIso: buildBlockedTimeIso(adDate, event.target.value),
          })
        }
       
        value={endTime}
      />
      <input
        className={inputClassName}
        onChange={(event) => onChange({ ...entry, reason: event.target.value })}
        placeholder="Break, procedure, leave"
        value={entry.reason}
      />
      <Button onClick={onRemove} variant="ghost">
        Remove
      </Button>
    </div>
  );
}

function minutesToTimeInput(minutes: number) {
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  return `${String(hours).padStart(2, "0")}:${String(mins).padStart(2, "0")}`;
}

function ResetPasswordModal({
  onClose,
  onSubmit,
  staff,
}: {
  onClose: () => void;
  onSubmit: (password: string) => Promise<void>;
  staff: StaffMember;
}) {
  const [password, setPassword] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setIsSaving(true);
    setError(null);
    try {
      await onSubmit(password);
    } catch (requestError) {
      setError(requestErrorMessage(requestError, "Could not reset this password."));
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <Drawer closeDisabled={isSaving} context="This revokes every active session for the selected account." onClose={onClose} title={`Reset password · ${staff.name}`}>
      <form className="space-y-4" onSubmit={handleSubmit}>
        {error ? <div className="rounded-lg border border-[var(--danger)] bg-[var(--danger-soft)] p-3 text-sm text-[var(--danger)]" role="alert">{error}</div> : null}
        <Field label="New password">
          <input
            className={inputClassName}
            minLength={15}
            onChange={(event) => setPassword(event.target.value)}
            required
            type="password"
            value={password}
          />
        </Field>

        <div className="flex justify-end gap-2">
          <Button disabled={isSaving} onClick={onClose} variant="ghost">
            Cancel
          </Button>
          <Button loading={isSaving} loadingLabel="Saving…" type="submit">Update password</Button>
        </div>
      </form>
    </Drawer>
  );
}
