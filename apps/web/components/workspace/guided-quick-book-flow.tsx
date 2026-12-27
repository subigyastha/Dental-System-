"use client";

import { CalendarDays, ChevronLeft, Search, UserPlus, Users } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

import {
  DualCalendarDatePicker,
} from "@/components/calendar-ui";
import { Button } from "@/components/ui";
import { useWorkspaceApp } from "@/components/workspace/app-state";
import { ClientMinimalIntakeFields } from "@/components/workspace/client-intake-fields";
import { Drawer } from "@/components/workspace/elements";
import { useQuickBook } from "@/components/workspace/quick-book-provider";
import {
  bookButtonLabel,
  checkStatusLine,
  clinicDateKey,
  clinicIso,
  clinicMinutes,
  clinicTime,
  lengthLabel,
  newOverlapsSince,
  type BookingCheckRequest,
  type BookingCheckSuggestion,
} from "@/lib/booking-check";
import { BookingCheckStatus, DayStrip, TimeRangeFields, useBookingCheck } from "@/components/workspace/booking-time-fields";
import { requestOpenAppointment } from "@/lib/open-appointment";
import { ApiRequestError } from "@/lib/api-client";
import { dateKeyInTimeZone, NEPAL_TIME_ZONE } from "@/lib/calendar";
import {
  bookingContactNameForPhone,
  isBookingContactPickerSupported,
  pickBookingContact,
  type BookingContact,
} from "@/lib/booking-contacts";
import { canonicalPhoneDigits } from "@/lib/client-intake";
import {
  confirmBooking,
  type ConfirmBookingRequest,
} from "@/lib/booking-confirmation";
import { isUncertainBookingWriteError } from "@/lib/booking-error";
import {
  loadNumberMatches,
  loadBookingClientIdentity,
  loadRecentBookingClients,
  primaryPhone,
  type BookingClientIdentity,
  type NumberMatchResult,
} from "@/lib/client-identity";
import {
  isValidBookingDuration,
  isSearchablePhone,
  isSameClientIntakeIdentity,
  maskPhone,
  needsMatchReview,
  resolveBookingConfirmationAttempt,
  type GuidedBookingStep,
} from "@/lib/guided-booking";
import type { Appointment } from "@/lib/domain";
import { BOOKING_LIMIT_DAYS, bookingDateLimits, isBeyondBookingLimit } from "@/lib/booking-window";
import { apiFetchJson } from "@/lib/api-client";
import { clinicDateTime } from "@/lib/followup-work";
import { shortDateLabel } from "@/lib/followup-presets";
import { bookedOutcome, closeOpenFollowup } from "@/lib/followup-close";
import { staffFollowupDate } from "@/lib/staff-followup";
import { chooseUpcomingNotice, type ClientUpcoming, type UpcomingNotice } from "@/lib/upcoming-booking";
import { appointmentWhenLabel, findUpcomingAppointment } from "@/lib/appointment-change";
import { pastConfirmMessage } from "@/lib/past-booking";
import { PastBookingPanel } from "@/components/workspace/past-booking-panel";

const inputClass =
  "h-11 w-full rounded-lg border border-[var(--border)] bg-white px-3 text-sm outline-none focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-soft)]";
const choiceClass =
  "min-h-12 rounded-lg border border-[var(--border)] bg-white px-3 py-2 text-left text-sm transition hover:border-[var(--accent)]";
const selectedChoiceClass =
  "border-[var(--selected-border)] bg-[var(--accent-soft)] ring-1 ring-[var(--selected-border)]";

/** "Move that one here": the client's same-day visit, and the time picked in this booking. */
export type MoveExistingRequest = {
  appointment: Appointment;
  slotIso?: string;
  providerId?: string;
  date: string;
};

export function GuidedQuickBookFlow({
  onBack,
  defaultCustomerId,
  onMoveExisting,
}: {
  onBack?: () => void;
  defaultCustomerId?: string;
  onMoveExisting?: (request: MoveExistingRequest) => void;
  [key: string]: unknown;
}) {
  const app = useWorkspaceApp();
  const quickBook = useQuickBook();
  const draft = quickBook.draft;
  const step = normalizeStep(quickBook.currentStep);
  const bootstrap = quickBook.bootstrap!;
  const [recentClients, setRecentClients] = useState<BookingClientIdentity[]>([]);
  const [searchResult, setSearchResult] = useState<NumberMatchResult | null>(null);
  const [isSearching, setIsSearching] = useState(false);
  const [recentError, setRecentError] = useState<string | null>(null);
  const [prefillLoading, setPrefillLoading] = useState(false);
  const [prefillError, setPrefillError] = useState<string | null>(null);
  const [prefillRevision, setPrefillRevision] = useState(0);
  const handledPrefill = useRef<string | null>(null);
  const [matchError, setMatchError] = useState<string | null>(null);
  const [contactPickerSupported, setContactPickerSupported] = useState(false);
  const [isPickingContact, setIsPickingContact] = useState(false);
  const [contactMessage, setContactMessage] = useState<string | null>(null);
  const [contactPhoneChoices, setContactPhoneChoices] = useState<BookingContact | null>(null);
  const [importedContact, setImportedContact] = useState<{ name: string; phone: string } | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  // Past booking (doc 61 Form 5): a start that has passed is logged after a confirm step.
  const [pastConfirmed, setPastConfirmed] = useState(false);
  const todayKey = dateKeyInTimeZone(NEPAL_TIME_ZONE);
  // R16: what the client already has coming up, from the client follow-up list.
  const [upcoming, setUpcoming] = useState<{ clientId: string; data: ClientUpcoming | null } | null>(null);
  const [upcomingAck, setUpcomingAck] = useState("");
  // 60-day limit: "Add a follow-up for that date instead".
  const [limitFollowup, setLimitFollowup] = useState<{ state: "idle" | "saving" | "saved"; error: string | null }>({ state: "idle", error: null });
  const limitRequestId = useRef("");
  // R18: after a confirmed booking the client's open follow-up closes as "Booked for …".
  const [followupClose, setFollowupClose] = useState<"idle" | "closing" | "closed" | "none" | "failed">("idle");
  const draftRef = useRef(draft);
  const intakeMatchRequestRef = useRef<{
    controller: AbortController;
    id: number;
  } | null>(null);
  const intakeMatchSequenceRef = useRef(0);
  const submitLockRef = useRef(false);
  const holdRef = useRef(draft.hold);
  const pendingHoldRef = useRef(draft.pendingHold);
  const contactPickerRequestRef = useRef<object | null>(null);
  const stepRef = useRef(step);
  const confirmationAttemptRef = useRef(draft.confirmationAttempt);
  const preserveHoldRef = useRef(false);
  const fetchProviderSlotsForBookingRef = useRef(
    app.fetchProviderSlotsForBooking,
  );
  draftRef.current = draft;
  stepRef.current = step;
  holdRef.current = draft.hold;
  pendingHoldRef.current = draft.pendingHold;
  confirmationAttemptRef.current = draft.confirmationAttempt;
  fetchProviderSlotsForBookingRef.current = app.fetchProviderSlotsForBooking;
  const selectedLocationId = quickBook.selectedLocationId;
  const setQuickBookDraft = quickBook.setDraft;
  const setQuickBookStep = quickBook.setStep;

  useEffect(() => {
    if (!defaultCustomerId || handledPrefill.current === draft.draftId || draftRef.current.selectedClient || draftRef.current.newClient) return;
    const controller = new AbortController();
    setPrefillLoading(true); setPrefillError(null);
    void loadBookingClientIdentity(defaultCustomerId, controller.signal).then(client => {
      if (controller.signal.aborted) return;
      handledPrefill.current = draft.draftId; setPrefillLoading(false);
      // A late load must not overwrite a client staff selected in the meantime.
      if (draftRef.current.draftId !== draft.draftId || draftRef.current.selectedClient || draftRef.current.newClient) return;
      setQuickBookDraft(current => current.draftId === draft.draftId && !current.selectedClient && !current.newClient
        ? { ...current, selectedClient: client, phone: primaryPhone(client), newClient: null } : current);
      if (stepRef.current === "client") setQuickBookStep("details", { replace: true });
    }).catch(error => {
      if (!controller.signal.aborted) { setPrefillLoading(false); setPrefillError(error instanceof Error ? error.message : "Unable to load the selected client."); }
    });
    return () => controller.abort();
  }, [defaultCustomerId, draft.draftId, prefillRevision, setQuickBookDraft, setQuickBookStep]);

  // Consume the server-issued capability instead of duplicating the role
  // matrix in the browser. This keeps Provider create-only authority aligned
  // with the API as assignments and location scopes evolve.
  const canCreateClient =
    app.workspaceBootstrap.context.capabilities.canCreateClient;
  const provider = bootstrap.providers.find((item) => item.id === draft.providerId);
  const selectedService = bootstrap.services.find(
    (item) => item.id === draft.serviceId,
  );
  const isCustomProcedure = draft.procedureMode === "custom";
  const procedureName = isCustomProcedure ? draft.customProcedureName?.trim() : selectedService?.name;
  const procedureValid = isCustomProcedure ? Boolean(procedureName && procedureName.length <= 120 && draft.durationMinutes !== undefined) : Boolean(draft.serviceId && selectedService);
  const durationValid = isValidBookingDuration(draft.durationMinutes);
  const effectiveDuration = draft.durationMinutes ?? (selectedService ? Math.max(5, Math.ceil(selectedService.durationMinutes / 5) * 5) : undefined);
  // Time-based booking (doc 62 §3): Start/End on the chosen date; End = Start + length.
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  const startIso = draft.selectedSlotIso && draft.date && clinicDateKey(draft.selectedSlotIso) === draft.date ? draft.selectedSlotIso : "";
  const startMinutes = startIso ? clinicMinutes(startIso) : null;
  const lengthMinutes = effectiveDuration ?? 30;
  const endMinutes = startMinutes === null ? null : Math.min(1440, startMinutes + lengthMinutes);
  const endIso = startMinutes === null || endMinutes === null ? "" : clinicIso(draft.date, endMinutes);
  const startIsPast = Boolean(startIso && new Date(startIso).getTime() < nowMs);
  const checkRequest: BookingCheckRequest | null =
    (step === "details" || step === "ready") && selectedLocationId && draft.providerId && startIso && endIso && !startIsPast && !draft.confirmationResult
      ? {
          locationId: selectedLocationId,
          providerId: draft.providerId,
          startsAtIso: startIso,
          endsAtIso: endIso,
          clientId: draft.selectedClient?.id,
          serviceId: isCustomProcedure ? undefined : draft.serviceId || undefined,
          customProcedureName: isCustomProcedure ? draft.customProcedureName?.trim() || undefined : undefined,
        }
      : null;
  const liveCheck = useBookingCheck(checkRequest);
  const shownCheck = checkRequest ? liveCheck.check : null;
  const providerNameById = (id: string) => bootstrap.providers.find((item) => item.id === id)?.name;

  // A booking with no start yet gets one: the next 5-minute mark today, 09:00 on other days.
  useEffect(() => {
    if (step !== "details" || !draft.date || (draft.selectedSlotIso && clinicDateKey(draft.selectedSlotIso) === draft.date)) return;
    const today = clinicDateKey(new Date().toISOString());
    const minutes = draft.date === today ? Math.min(1440 - 5, Math.ceil((clinicMinutes(new Date().toISOString()) + 1) / 5) * 5) : 9 * 60;
    setQuickBookDraft((current) => current.date === draft.date ? { ...current, selectedSlotIso: clinicIso(current.date, minutes) } : current);
  }, [draft.date, draft.selectedSlotIso, setQuickBookDraft, step]);

  useEffect(() => {
    setContactPickerSupported(isBookingContactPickerSupported());
  }, []);

  const upcomingClientId = draft.selectedClient?.id ?? "";
  useEffect(() => {
    if (!upcomingClientId) return;
    const controller = new AbortController();
    void apiFetchJson<{ items: Array<ClientUpcoming & { customerId: string }> }>(
      "/followups/clients?" + new URLSearchParams({ view: "all", customerId: upcomingClientId }).toString(),
      { signal: controller.signal },
    ).then((result) => {
      if (!controller.signal.aborted) setUpcoming({ clientId: upcomingClientId, data: result.items.find((item) => item.customerId === upcomingClientId) ?? null });
    }).catch(() => {
      // The check is advisory; booking still works without it.
      if (!controller.signal.aborted) setUpcoming({ clientId: upcomingClientId, data: null });
    });
    return () => controller.abort();
  }, [upcomingClientId]);
  const bookingDateKey = draft.selectedSlotIso ? clinicDateTime(new Date(draft.selectedSlotIso)).date : draft.date;
  const upcomingNotice: UpcomingNotice = upcoming && upcoming.clientId === upcomingClientId ? chooseUpcomingNotice(upcoming.data, bookingDateKey) : null;
  const upcomingBlocked = upcomingNotice?.kind === "same-day" && upcomingAck !== upcomingNotice.atIso;
  const beyondLimit = isBeyondBookingLimit(draft.date, todayKey);
  useEffect(() => {
    limitRequestId.current = "";
    setLimitFollowup({ state: "idle", error: null });
  }, [draft.date, upcomingClientId]);
  // Only offered when the visit is in the schedule data already loaded (its id is needed).
  const sameDayAppointment = upcomingNotice?.kind === "same-day" && onMoveExisting
    ? findUpcomingAppointment(app.data.appointments, upcomingClientId, upcomingNotice.atIso)
    : null;
  async function moveExistingHere() {
    if (!sameDayAppointment || !onMoveExisting) return;
    onMoveExisting({
      appointment: sameDayAppointment,
      slotIso: startIsPast ? undefined : draftRef.current.selectedSlotIso || undefined,
      providerId: draftRef.current.providerId || undefined,
      date: bookingDateKey,
    });
  }
  const upcomingStrip = upcomingNotice ? (
    <UpcomingStrip
      acknowledged={!upcomingBlocked}
      clientId={upcomingClientId}
      doctorName={sameDayAppointment?.providerSummary?.name}
      notice={upcomingNotice}
      onBookAnyway={() => upcomingNotice.kind === "same-day" && setUpcomingAck(upcomingNotice.atIso)}
      onMoveHere={sameDayAppointment ? () => void moveExistingHere() : undefined}
    />
  ) : null;

  async function addFollowupInstead() {
    if (!draft.selectedClient || limitFollowup.state === "saving") return;
    if (!limitRequestId.current) limitRequestId.current = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `limit-${Date.now()}`;
    setLimitFollowup({ state: "saving", error: null });
    try {
      await apiFetchJson("/followups/clients/" + encodeURIComponent(draft.selectedClient.id) + "/actions", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "schedule", requestId: limitRequestId.current, ...staffFollowupDate(draft.date, ""), reason: "Book appointment" }),
      });
      setLimitFollowup({ state: "saved", error: null });
      window.dispatchEvent(new CustomEvent("clinicflow:followup-changed", { detail: { clientId: draft.selectedClient.id } }));
    } catch (error) {
      setLimitFollowup({ state: "idle", error: error instanceof Error ? error.message : "The follow-up was not saved. Try again." });
    }
  }

  useEffect(() => {
    setImportedContact(null);
    setContactPhoneChoices(null);
    setContactMessage(null);
    setIsPickingContact(false);
    return () => { contactPickerRequestRef.current = null; };
  }, [draft.draftId]);

  useEffect(() => {
    const providerIsValid = bootstrap.providers.some(
      (item) => item.id === draft.providerId,
    );
    if (draft.date && providerIsValid) return;
    quickBook.setDraft((current) => ({
      ...current,
      date: current.date || app.selectedDate,
      providerId:
        (bootstrap.providers.some((item) => item.id === current.providerId)
          ? current.providerId
          : "") ||
        bootstrap.bookingDefaults.defaultProviderId ||
        bootstrap.providers[0]?.id ||
        "",
      selectedSlotIso: providerIsValid ? current.selectedSlotIso : "",
    }));
  }, [app.selectedDate, bootstrap, draft.date, draft.providerId, quickBook]);

  useEffect(() => {
    if (step !== "client") return;
    const controller = new AbortController();
    setRecentError(null);
    void loadRecentBookingClients(controller.signal)
      .then(setRecentClients)
      .catch((error) => {
        if (error instanceof DOMException && error.name === "AbortError") return;
        setRecentError("Recent Clients are temporarily unavailable.");
      });
    return () => controller.abort();
  }, [step]);

  useEffect(() => {
    if (step !== "client" || !isSearchablePhone(draft.phone)) {
      setSearchResult(null);
      setIsSearching(false);
      setMatchError(null);
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setIsSearching(true);
      setMatchError(null);
      void loadNumberMatches(draft.phone, { signal: controller.signal })
        .then(setSearchResult)
        .catch((error) => {
          if (error instanceof DOMException && error.name === "AbortError") return;
          setMatchError("Client search failed. Check the number and try again.");
        })
        .finally(() => {
          if (!controller.signal.aborted) setIsSearching(false);
        });
    }, 250);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [draft.phone, step]);

  // Time-based booking (doc 62 §3): Start/End fields and a live check replace the free-time list and holds.

  useEffect(() => {
    if (step !== "new-client") {
      intakeMatchRequestRef.current?.controller.abort();
      intakeMatchRequestRef.current = null;
    }
    return () => {
      intakeMatchRequestRef.current?.controller.abort();
    };
  }, [step]);

  function updateDraft(patch: Partial<typeof draft>) {
    quickBook.setDraft((current) => ({ ...current, ...patch }));
    quickBook.setDirty(true);
    setFormError(null);
  }

  function changeClientPhone(phone: string, contactName?: string) {
    setImportedContact(contactName ? { name: contactName, phone } : null);
    setContactPhoneChoices(null);
    setContactMessage(null);
    // Reuse an identical phone lookup: changing only the imported name does
    // not rerun the phone-dependent effect.
    if (phone !== draft.phone) {
      setSearchResult(null);
      setMatchError(null);
      setIsSearching(isSearchablePhone(phone));
    }
    updateDraft({
      phone,
      selectedClient: null,
      newClient: draft.newClient &&
        canonicalPhoneDigits(draft.newClient.phone) === canonicalPhoneDigits(phone)
        ? draft.newClient : null,
      numberMatchResult: null,
      skippedPossibleMatchClientIds: [],
    });
  }

  async function choosePhoneContact() {
    if (contactPickerRequestRef.current) return;
    const request = {};
    const snapshot = { draftId: draft.draftId, phone: draft.phone };
    const isCurrentRequest = () => contactPickerRequestRef.current === request &&
      draftRef.current.draftId === snapshot.draftId &&
      draftRef.current.phone === snapshot.phone && stepRef.current === "client";
    contactPickerRequestRef.current = request;
    setIsPickingContact(true);
    setContactMessage(null);
    setContactPhoneChoices(null);
    try {
      const contact = await pickBookingContact();
      if (!isCurrentRequest()) return;
      if (!contact) return;
      if (!contact.phones.length) {
        setContactMessage("This contact has no shared phone number. Enter or paste the number below.");
      } else if (contact.phones.length === 1) {
        changeClientPhone(contact.phones[0], contact.name);
      } else {
        setContactPhoneChoices(contact);
      }
    } catch {
      if (isCurrentRequest()) {
        setContactMessage("Contacts could not be opened. Enter or paste the phone number below.");
      }
    } finally {
      if (contactPickerRequestRef.current === request) {
        contactPickerRequestRef.current = null;
        setIsPickingContact(false);
      }
    }
  }

  function chooseClient(client: BookingClientIdentity) {
    handledPrefill.current = draft.draftId;
    setPrefillError(null);
    updateDraft({
      selectedClient: client,
      newClient: null,
      phone: draft.phone || primaryPhone(client),
      numberMatchResult: searchResult,
    });
    quickBook.setStep(
      draft.path === "slot-first" && draft.selectedSlotIso && procedureValid
        ? "ready"
        : "details",
    );
  }

  async function continueNewClient() {
    const intake = draft.newClient;
    if (!intake?.name.trim() || !isSearchablePhone(intake.phone)) {
      setFormError("Enter a Client name and a valid phone number.");
      return;
    }
    intakeMatchRequestRef.current?.controller.abort();
    const controller = new AbortController();
    const requestId = ++intakeMatchSequenceRef.current;
    intakeMatchRequestRef.current = { controller, id: requestId };
    const requestedIdentity = { name: intake.name, phone: intake.phone };
    setIsSearching(true);
    try {
      const result = await loadNumberMatches(intake.phone, {
        name: intake.name,
        signal: controller.signal,
      });
      const currentIntake = draftRef.current.newClient;
      if (
        controller.signal.aborted ||
        intakeMatchRequestRef.current?.id !== requestId ||
        !isSameClientIntakeIdentity(currentIntake, requestedIdentity)
      ) {
        return;
      }
      updateDraft({
        phone: intake.phone,
        numberMatchResult: result,
        skippedPossibleMatchClientIds: [],
      });
      if (draft.path === "slot-first" && draft.selectedSlotIso && procedureValid) {
        quickBook.setStep(result.matches.length ? "matches" : "ready");
      } else {
        quickBook.setStep("details");
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      setFormError("Possible matches could not be checked. Try again.");
    } finally {
      if (intakeMatchRequestRef.current?.id === requestId) {
        intakeMatchRequestRef.current = null;
        setIsSearching(false);
      }
    }
  }

  async function submitBooking() {
    if (submitLockRef.current) return;
    submitLockRef.current = true;
    quickBook.setBusy(true);
    const retryingUncertain = Boolean(draft.confirmationAttempt?.uncertain);
    if (!retryingUncertain && (!draft.providerId || !procedureValid || !startIso || !endIso || !durationValid)) {
      setFormError("Choose a doctor, procedure, date, start and end.");
      submitLockRef.current = false;
      quickBook.setBusy(false);
      return;
    }
    if (!retryingUncertain && !draft.selectedClient && !draft.newClient) {
      setFormError("Choose or add a Client before booking.");
      submitLockRef.current = false;
      quickBook.setBusy(false);
      return;
    }
    setIsSaving(true);
    setFormError(null);
    let backgroundTimer: number | undefined;
    let activeAttempt = draft.confirmationAttempt;
    try {
      if (!retryingUncertain && !quickBook.selectedLocationId) {
        throw new Error("Choose a clinic location before booking.");
      }
      if (
        !retryingUncertain && !draft.selectedClient &&
        !draft.numberMatchResult?.candidateSetVersion
      ) {
        throw new Error(
          "Review possible Client matches again before booking.",
        );
      }
      const payload: ConfirmBookingRequest = retryingUncertain
        ? draft.confirmationAttempt!.payload
        : {
        draftId: draft.draftId,
        locationId: quickBook.selectedLocationId!,
        providerId: draft.providerId,
        serviceId: isCustomProcedure ? undefined : draft.serviceId,
                customProcedureName: isCustomProcedure ? draft.customProcedureName?.trim() : undefined,
        durationMinutes: lengthMinutes,
        startsAtIso: startIso,
        endsAtIso: endIso,
        priority: draft.priority,
        notes: draft.notes.trim() || undefined,
        client: draft.selectedClient
          ? {
              mode: "existing",
              clientId: draft.selectedClient.id,
              phone:
                canCreateClient && isSearchablePhone(draft.phone)
                  ? draft.phone.trim()
                  : undefined,
            }
          : {
              mode: "new",
              name: draft.newClient!.name.trim(),
              phone: draft.newClient!.phone.trim(),
              address: draft.newClient!.address.trim() || undefined,
              priorVisitedClinic:
                draft.newClient!.priorVisitedClinic,
              duplicateCheckAcknowledged:
                draft.skippedPossibleMatchClientIds.length > 0 ||
                !(draft.numberMatchResult?.matches.length),
              skippedPossibleMatchClientIds:
                draft.skippedPossibleMatchClientIds,
              candidateSetVersion:
                draft.numberMatchResult!.candidateSetVersion,
            },
      };
      const attempt = resolveBookingConfirmationAttempt(
        draft.confirmationAttempt,
        payload,
        () => typeof crypto !== "undefined" && "randomUUID" in crypto
          ? crypto.randomUUID()
          : `confirm-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      );
      activeAttempt = attempt;
      // What staff saw before saving; a new overlap in the saved check means someone booked meanwhile.
      const seenCheck = liveCheck.current ? liveCheck.check : null;
      updateDraft({ confirmationAttempt: attempt });
      preserveHoldRef.current = true;
      backgroundTimer = window.setTimeout(() => {
        if (submitLockRef.current) quickBook.minimize();
      }, 400);
      const result = await confirmBooking(
        attempt.payload,
        attempt.idempotencyKey,
      );
      updateDraft({
        confirmationResult: result,
        confirmationAttempt: {
          ...attempt,
          uncertain: false,
        },
        hold:
          draft.hold && result.hold
            ? { ...draft.hold, status: "consumed" }
            : draft.hold,
      });
      app.applyConfirmedBooking({
        appointmentId: result.appointment.id,
        providerId: draft.providerId,
        dateKey: draft.date,
        clientId: result.client.id,
      });
      quickBook.setDirty(false);
      preserveHoldRef.current = false;
      quickBook.setBusy(false);
      quickBook.setStep("success");
      const fresh = seenCheck ? newOverlapsSince(seenCheck, result.check) : [];
      if (fresh.length && !result.replayed) {
        const other = fresh[0];
        app.showHeadsUp(`Heads-up: ${other.clientLabel || other.clientName || "another visit"} was booked at ${clinicTime(other.startsAtIso)} for ${provider?.name ?? "this doctor"} just now. Both bookings are saved.`, { label: "Adjust", appointmentId: result.appointment.id });
      }
      if (!result.client.created) {
        setFollowupClose("closing");
        void closeOpenFollowup({
          clientId: result.client.id,
          outcome: bookedOutcome(result.appointment.startsAtIso),
          taskId: quickBook.prefill.refs?.followupTaskId,
        }).then((closeResult) => setFollowupClose(closeResult.closed ? "closed" : closeResult.error ? "failed" : "none"));
      }
    } catch (error) {
      const reason =
        error instanceof ApiRequestError ? error.reason : undefined;
      if (reason === "PAST_TIME") {
        // The start passed while the form was open: the past-booking flow logs it instead.
        preserveHoldRef.current = false;
        updateDraft({ confirmationAttempt: null });
        setNowMs(Date.now());
        quickBook.setStep("details");      } else if (
        reason === "IDENTITY_MATCH_CHANGED" ||
        reason === "MATCH_REVIEW_REQUIRED"
      ) {
        preserveHoldRef.current = false;
        updateDraft({ confirmationAttempt: null });
        quickBook.setStep("client");
      } else if (isUncertainBookingWriteError(error)) {
        preserveHoldRef.current = true;
        updateDraft({
          confirmationAttempt: activeAttempt
            ? {
                ...activeAttempt,
                uncertain: true,
              }
            : null,
        });
      } else {
        preserveHoldRef.current = false;
        updateDraft({ confirmationAttempt: activeAttempt ? { ...activeAttempt, uncertain: false } : null });
      }
      setFormError(
        error instanceof Error ? error.message : "The appointment could not be booked.",
      );
    } finally {
      if (backgroundTimer !== undefined) window.clearTimeout(backgroundTimer);
      submitLockRef.current = false;
      quickBook.setBusy(false);
      setIsSaving(false);
    }
  }

  function continueFromDetails() {
    if (beyondLimit) {
      setFormError(`Bookings open ${BOOKING_LIMIT_DAYS} days ahead. Pick an earlier date or add a follow-up instead.`);
      return;
    }
    if (!durationValid || startMinutes === null || endMinutes === null || endMinutes <= startMinutes) {
      setFormError("End must be after Start, in 5-minute steps.");
      return;
    }
    if (!draft.providerId || !procedureValid || !startIso) {
      setFormError("Choose a doctor, procedure, date and start.");
      return;
    }
    if (!draft.selectedClient && !draft.newClient) {
      quickBook.setStep("client");
    } else if (needsMatchReview(draft)) {
      quickBook.setStep("matches");
    } else {
      // One footer: with the client known, Book saves straight from the form (doc 62 §3).
      void submitBooking();
    }
  }

  function updateScheduleSelection(patch: Partial<typeof draft>) {
    if (submitLockRef.current || draft.confirmationAttempt?.uncertain) {
      setFormError("Check the previous booking with Retry safely before changing its details.");
      return;
    }
    if (Object.entries(patch).every(([key, value]) => draft[key as keyof typeof draft] === value)) return;
    updateDraft(patch);
  }

  /** Start/End changed: the start is stored as an ISO time, the end as the length. */
  function changeTime(next: { start: number; end: number }) {
    if (!draft.date) return;
    updateScheduleSelection({ selectedSlotIso: clinicIso(draft.date, next.start), durationMinutes: next.end - next.start });
  }

  /** One-tap fix from the check: moves the booking (and doctor) and keeps the client and procedure. */
  function applySuggestion(suggestion: BookingCheckSuggestion) {
    const minutes = Math.round((new Date(suggestion.endsAtIso).getTime() - new Date(suggestion.startsAtIso).getTime()) / 60_000);
    updateScheduleSelection({
      ...(suggestion.providerId ? { providerId: suggestion.providerId } : {}),
      date: clinicDateKey(suggestion.startsAtIso),
      selectedSlotIso: clinicIso(clinicDateKey(suggestion.startsAtIso), clinicMinutes(suggestion.startsAtIso)),
      durationMinutes: minutes,
    });
  }

  function changeTimeFromSummary() {
    if (submitLockRef.current || draft.confirmationAttempt?.uncertain) {
      setFormError("Check the previous booking with Retry safely before choosing another time.");
      return;
    }
    quickBook.setStep("details");
  }

  const commonDrawer = {
    closeDisabled: isSaving,
    hidden: quickBook.isMinimized,
    onClose: () => {
      if (confirmationAttemptRef.current?.uncertain) {
        quickBook.minimize();
        return false;
      }
      return quickBook.requestClose();
    },
    title: "Book appointment",
  };
  // Time-first path: the chosen time stays on one line, with Change, while the client is picked.
  const timeSummary = draft.path === "slot-first" && startIso && step !== "details" ? (
    <section className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--selected-border)] bg-[var(--accent-soft)] p-3 text-sm">
      <p className="min-w-0">
        <span className="font-semibold">{appointmentWhenLabel(startIso, lengthMinutes, provider?.name)}</span>
        {procedureName ? ` · ${procedureName}` : ""}
      </p>
      <Button onClick={changeTimeFromSummary} variant="ghost">Change</Button>
    </section>
  ) : null;

  if (prefillLoading && step === "client") return <Drawer {...commonDrawer} context="Loading the client selected for this appointment."><p className="text-sm" role="status">Loading selected client…</p></Drawer>;

  if (step === "new-client") {
    const intake = draft.newClient ?? {
      name: "",
      phone: draft.phone,
      address: "",
      priorVisitedClinic: false,
    };
    return (
      <Drawer
        {...commonDrawer}
        key={step}
        context="Name and phone are enough."
        stepLabel="New client"
      >
        <div className="space-y-5">
          {timeSummary}
          <ClientMinimalIntakeFields
            autofocus
            disabled={isSearching}
            intake={intake}
            onChange={(next) =>
              updateDraft({ phone: next.phone, newClient: next })
            }
          />
          <InlineError message={formError} />
          <Footer>
            <Button disabled={isSearching} onClick={quickBook.back} variant="ghost">Back</Button>
            <Button loading={isSearching} loadingLabel="Checking matches" onClick={() => void continueNewClient()}>
              Continue
            </Button>
          </Footer>
        </div>
      </Drawer>
    );
  }

  if (step === "details" && startIsPast && pastConfirmed) {
    const panelClient = draft.selectedClient
      ? { id: draft.selectedClient.id, name: draft.selectedClient.name, phone: primaryPhone(draft.selectedClient) }
      : null;
    return (
      <Drawer {...commonDrawer} key="past" context="Log a visit whose time has passed." stepLabel="Past booking">
        <PastBookingPanel
          customProcedureName={isCustomProcedure ? draft.customProcedureName?.trim() : undefined}
          durationMinutes={lengthMinutes}
          initialClient={panelClient}
          locationId={selectedLocationId!}
          notes={draft.notes}
          onBack={() => setPastConfirmed(false)}
          onDone={() => { quickBook.setDirty(false); quickBook.closeQuickBook(); }}
          onLogged={(result) => {
            app.applyConfirmedBooking({ appointmentId: result.appointment.id, providerId: draft.providerId, dateKey: result.appointment.startsAtIso ? dateKeyInTimeZone(NEPAL_TIME_ZONE, new Date(result.appointment.startsAtIso)) : draft.date, clientId: result.client.id });
          }}
          onRebook={(clientId) => {
            // Rebook / Book now: continue as a normal client-first booking for the same client.
            void (draft.selectedClient?.id === clientId ? Promise.resolve(draft.selectedClient) : loadBookingClientIdentity(clientId)).then((client) => {
              setPastConfirmed(false);
              updateDraft({ path: "client-first", selectedClient: client, newClient: null, phone: primaryPhone(client), selectedSlot: null, selectedSlotIso: "", date: todayKey, hold: null, pendingHold: null, confirmationAttempt: null, confirmationResult: null });
            }).catch(() => setFormError("The client could not be loaded. Close and book again."));
          }}
          procedureName={procedureName}
          providerId={draft.providerId}
          providerName={provider?.name}
          serviceId={isCustomProcedure ? undefined : draft.serviceId}
          startsAtIso={startIso}
        />
      </Drawer>
    );
  }

  if (step === "details") {
    const clientKnown = Boolean(draft.selectedClient || draft.newClient);
    const canBookHere = clientKnown && !needsMatchReview(draft);
    return (
      <Drawer
        {...commonDrawer}
        key={step}
        context="Choose doctor, procedure and time."
        stepLabel="Appointment"
      >
        <div className="space-y-6">
          {draft.selectedClient ? <ClientSummary client={draft.selectedClient} /> : null}
          {draft.newClient ? (
            <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-muted)] p-3 text-sm">
              <strong>{draft.newClient.name}</strong>
              <span className="ml-2 text-[var(--text-muted)]">{maskPhone(draft.newClient.phone)}</span>
            </div>
          ) : null}
          <section>
            <h3 className="mb-2 text-sm font-semibold" data-drawer-autofocus={draft.path === "client-first" && draft.selectedClient ? undefined : true} tabIndex={-1}>Doctor</h3>
            <div className="grid gap-2 sm:grid-cols-2">
              {bootstrap.providers.map((item) => (
                <button
                  aria-pressed={draft.providerId === item.id}
                  className={`${choiceClass} ${draft.providerId === item.id ? selectedChoiceClass : ""}`}
                  disabled={isSaving}
                  key={item.id}
                  onClick={() =>
                    updateScheduleSelection({
                      providerId: item.id,
                      // Keep the procedure when the new doctor offers it.
                      ...(draft.serviceId && !item.serviceOptions.some((option) => option.serviceId === draft.serviceId) ? { serviceId: "", durationMinutes: undefined } : {}),
                    })
                  }
                  type="button"
                >
                  <strong>{item.name}</strong>
                  <span className="block text-xs text-[var(--text-muted)]">{item.specialty || item.roleLabel}</span>
                </button>
              ))}
            </div>
          </section>
          <ProcedurePicker
            autoFocus={draft.path === "client-first" && Boolean(draft.selectedClient)}
            customName={draft.customProcedureName ?? ""}
            disabled={isSaving}
            isCustom={isCustomProcedure}
            onChooseCustom={() => updateScheduleSelection({ procedureMode: "custom", serviceId: "", durationMinutes: effectiveDuration ?? 30 })}
            onChooseService={(service) => updateScheduleSelection({ procedureMode: "catalog", serviceId: service.id, customProcedureName: "", durationMinutes: undefined })}
            onCustomName={(value) => updateScheduleSelection({ customProcedureName: value })}
            selectedServiceId={draft.serviceId}
            services={bootstrap.services.filter((service) => provider ? provider.serviceOptions.some((option) => option.serviceId === service.id) : true)}
          />
          <section className="space-y-4" aria-label="When">
            <h3 className="text-sm font-semibold">When</h3>
            <DualCalendarDatePicker
              disabled={isSaving}
              min={bookingDateLimits(todayKey).min}
              mode={app.calendarMode}
              onChange={(date) => updateScheduleSelection({ date, selectedSlotIso: startMinutes === null ? "" : clinicIso(date, startMinutes) })}
              onModeChange={app.setCalendarMode}
              value={draft.date || app.selectedDate}
            />
            {startMinutes !== null && endMinutes !== null ? (
              <>
                <TimeRangeFields disabled={isSaving} end={endMinutes} onChange={changeTime} start={startMinutes} />
                {!isCustomProcedure && selectedService && draft.durationMinutes !== undefined && draft.durationMinutes !== Math.max(5, Math.ceil(selectedService.durationMinutes / 5) * 5) ? (
                  <button className="min-h-10 text-sm text-[var(--accent)]" disabled={isSaving} type="button" onClick={() => updateScheduleSelection({ durationMinutes: undefined })}>Use procedure length ({lengthLabel(Math.max(5, Math.ceil(selectedService.durationMinutes / 5) * 5))})</button>
                ) : null}
                {draft.providerId && !startIsPast ? (
                  <DayStrip check={shownCheck} disabled={isSaving} end={endMinutes} onPick={(minutes) => changeTime({ start: minutes, end: minutes + (endMinutes - startMinutes) })} start={startMinutes} />
                ) : null}
              </>
            ) : null}
            {beyondLimit ? (
              <div className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950" role="status">
                <p>Bookings open {BOOKING_LIMIT_DAYS} days ahead.</p>
                {limitFollowup.state === "saved" ? (
                  <p className="font-medium">Follow-up added for {shortDateLabel(draft.date)} (Book appointment). Call nearer the time to book.</p>
                ) : draft.selectedClient ? (
                  <Button loading={limitFollowup.state === "saving"} loadingLabel="Adding follow-up" onClick={() => void addFollowupInstead()} variant="secondary">Add a follow-up for {shortDateLabel(draft.date)} instead</Button>
                ) : (
                  <p>Choose the client first to add a follow-up for that date instead.</p>
                )}
                {limitFollowup.error ? <p className="text-[var(--danger)]" role="alert">{limitFollowup.error}</p> : null}
              </div>
            ) : null}
          </section>
          <Field label="Notes">
            <textarea
              className={`${inputClass} min-h-20 py-2`}
              onChange={(event) => updateDraft({ notes: event.target.value })}
              value={draft.notes}
            />
          </Field>
          {upcomingStrip}
          {!startIsPast && draft.providerId ? (
            <BookingCheckStatus
              check={shownCheck}
              error={liveCheck.error}
              loading={liveCheck.loading}
              onApply={applySuggestion}
              onOpenVisit={(appointmentId) => { quickBook.minimize(); requestOpenAppointment(appointmentId); }}
              providerName={providerNameById}
            />
          ) : null}
          <InlineError message={formError} />
          {startIsPast ? (
            <div className="booking-footer sticky -bottom-5 -mx-5 space-y-3 border-t border-amber-300 bg-amber-50 px-5 py-4" role="group" aria-label="Past time">
              <p className="text-sm font-medium text-amber-950">{pastConfirmMessage(startIso)}</p>
              <div className="flex flex-wrap justify-end gap-2">
                <Button onClick={quickBook.back} variant="ghost">Back</Button>
                <Button disabled={!procedureValid || !durationValid} onClick={() => setPastConfirmed(true)}>Log past booking</Button>
              </div>
            </div>
          ) : (
          <Footer>
            <Button disabled={isSaving} onClick={quickBook.back} variant="ghost">Back</Button>
            <Button
              disabled={beyondLimit || (canBookHere && upcomingBlocked && !draft.confirmationAttempt?.uncertain)}
              loading={isSaving}
              loadingLabel="Booking appointment"
              onClick={continueFromDetails}
            >
              {!clientKnown
                ? "Choose Client"
                : needsMatchReview(draft)
                  ? "Review matches"
                  : draft.confirmationAttempt?.uncertain
                    ? "Retry safely"
                    : bookButtonLabel(shownCheck)}
            </Button>
          </Footer>
          )}
        </div>
      </Drawer>
    );
  }

  if (step === "matches") {
    const matches = draft.numberMatchResult?.matches ?? [];
    return (
      <Drawer
        {...commonDrawer}
        key={step}
        context="Pick a record only if it is the same person."
        stepLabel="Possible matches"
      >
        <div className="space-y-4">
          {timeSummary}
          <div aria-live="polite" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900" data-drawer-autofocus tabIndex={-1}>
            No match is selected automatically.
          </div>
          {matches.map((match) => (
            <div className="rounded-lg border border-[var(--border)] p-4" key={match.client.id}>
              <ClientSummary client={match.client} />
              <p className="mt-2 text-xs capitalize text-[var(--text-muted)]">
                {match.classification.replace("_", " ")} · matched on {match.matchedOn.join(" and ")}
              </p>
              <Button
                className="mt-3 w-full"
                disabled={isSaving}
                onClick={() => {
                  updateDraft({ selectedClient: match.client });
                  quickBook.setStep("ready");
                }}
                variant="secondary"
              >
                Use this Client
              </Button>
            </div>
          ))}
          <InlineError message={formError} />
          <Footer>
            <Button disabled={isSaving} onClick={quickBook.back} variant="ghost">Back</Button>
            <Button
              disabled={isSaving}
              onClick={() => {
                updateDraft({
                  skippedPossibleMatchClientIds: matches.map(
                    (match) => match.client.id,
                  ),
                });
                quickBook.setStep("ready");
              }}
            >
                Continue as new Client
            </Button>
          </Footer>
        </div>
      </Drawer>
    );
  }

  if (step === "success" && draft.confirmationResult) {
    const result = draft.confirmationResult;
    return (
      <Drawer
        {...commonDrawer}
        key={step}
        context="Saved."
        stepLabel="Appointment booked"
      >
        <div
          aria-live="polite"
          className="space-y-5"
          data-drawer-autofocus
          tabIndex={-1}
        >
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-5 text-emerald-950">
            <h3 className="text-lg font-semibold">Appointment booked</h3>
            <p className="mt-1 text-sm">
              {result.client.name} is scheduled with {provider?.name}.
            </p>
          </div>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-3 rounded-lg border border-[var(--border)] p-4 text-sm">
            <dt className="text-[var(--text-muted)]">Client</dt>
            <dd className="font-medium">{result.client.name}</dd>
            <dt className="text-[var(--text-muted)]">Procedure</dt>
            <dd className="font-medium">{procedureName ?? selectedService?.name}</dd>
            <dt className="text-[var(--text-muted)]">When</dt>
            <dd className="font-medium">
              {appointmentWhenLabel(result.appointment.startsAtIso, result.appointment.durationMinutes, provider?.name)}
            </dd>
            <dt className="text-[var(--text-muted)]">Status</dt>
            <dd className="font-medium">Booked</dd>
          </dl>
          {result.check && result.check.result !== "free" ? (
            <div className={`rounded-lg border p-3 text-sm ${result.check.result === "overlap" ? "border-orange-300 bg-orange-50 text-orange-950" : "border-amber-300 bg-[#fff7e0] text-[#7a5200]"}`} role="status">
              <p className="font-medium">Saved · {checkStatusLine(result.check).text}</p>
              <p className="mt-1">You can adjust the time from the visit on the schedule.</p>
            </div>
          ) : null}
          {followupClose === "closed" ? (
            <p className="rounded-lg bg-[var(--surface-muted)] p-3 text-sm" role="status">Open follow-up closed: {bookedOutcome(result.appointment.startsAtIso)}.</p>
          ) : followupClose === "failed" ? (
            <p className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950" role="alert">The open follow-up was not closed. Mark it done on the follow-up list.</p>
          ) : null}
          {result.replayed ? (
            <p className="text-sm text-[var(--text-muted)]">
              This confirmed result was safely restored from an earlier
              submission.
            </p>
          ) : null}
          <Button
            className="min-h-11 w-full"
            onClick={quickBook.closeQuickBook}
          >
            Done
          </Button>
        </div>
      </Drawer>
    );
  }

  if (step === "ready") {
    const slotFirstUnavailable = !startIso && !draft.confirmationAttempt?.uncertain;
    return (
      <Drawer
        {...commonDrawer}
        key={step}
        context="Check and book."
        stepLabel="Confirm appointment"
      >
        <div className="space-y-5">
          {timeSummary}
          {draft.selectedClient ? (
            <>
              <ClientSummary client={draft.selectedClient} />
              {canCreateClient &&
              isSearchablePhone(draft.phone) &&
              draft.phone.replace(/\D/g, "") !==
                primaryPhone(draft.selectedClient).replace(/\D/g, "") ? (
                <p className="rounded-lg bg-blue-50 p-3 text-sm text-blue-900">
                  The searched phone will be added as a secondary Client
                  number when the booking is confirmed.
                </p>
              ) : null}
            </>
          ) : draft.newClient ? (
            <div className="rounded-lg border border-[var(--border)] p-4 text-sm">
              <strong className="block">{draft.newClient.name}</strong>
              <span className="text-[var(--text-muted)]">
                {maskPhone(draft.newClient.phone)}
              </span>
            </div>
          ) : null}
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-3 rounded-lg border border-[var(--border)] bg-[var(--surface-muted)] p-4 text-sm">
            <dt className="text-[var(--text-muted)]">Provider</dt>
            <dd className="font-medium">{provider?.name}</dd>
            <dt className="text-[var(--text-muted)]">Service</dt>
            <dd className="font-medium">
              {procedureName} · {lengthLabel(lengthMinutes)}
            </dd>
            <dt className="text-[var(--text-muted)]">When</dt>
            <dd className="font-medium">{startIso ? appointmentWhenLabel(startIso, lengthMinutes, undefined) : "Not selected"}</dd>
          </dl>
          <details className="rounded-lg border border-[var(--border)] p-3">
            <summary className="cursor-pointer text-sm font-semibold">
              Additional details
            </summary>
            <div className="mt-3 space-y-2 text-sm">
              <p>Location: {bootstrap.location.name}</p>
              <p>Notes: {draft.notes.trim() || "None"}</p>
            </div>
          </details>
          {upcomingStrip}
          {startIsPast ? (
            <p className="rounded-lg border border-amber-300 bg-[#fff7e0] p-3 text-sm text-[#7a5200]" role="status">This time has passed. Go back and use Log past booking.</p>
          ) : (
            <BookingCheckStatus
              check={shownCheck}
              error={liveCheck.error}
              loading={liveCheck.loading}
              onApply={applySuggestion}
              providerName={providerNameById}
            />
          )}
          <InlineError message={formError} />
          {draft.confirmationAttempt?.uncertain ? (
            <div className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
              The previous response was uncertain. Retry safely to restore
              the same confirmed result without creating a duplicate.
            </div>
          ) : null}
          {slotFirstUnavailable ? (
            <Button className="w-full" onClick={changeTimeFromSummary}>
              Choose another time
            </Button>
          ) : (
            <Footer>
              <Button
                disabled={isSaving || Boolean(draft.confirmationAttempt?.uncertain)}
                onClick={quickBook.back}
                variant="ghost"
              >
                Back
              </Button>
              <Button
                disabled={(upcomingBlocked || startIsPast) && !draft.confirmationAttempt?.uncertain}
                loading={isSaving}
                loadingLabel="Booking appointment"
                onClick={() => void submitBooking()}
              >
                {draft.confirmationAttempt?.uncertain
                  ? "Retry safely"
                  : bookButtonLabel(shownCheck)}
              </Button>
            </Footer>
          )}
        </div>
      </Drawer>
    );
  }

  return (
      <Drawer
        {...commonDrawer}
        key={step}
      context="Search by phone or pick a recent client."
      stepLabel="Client"
    >
      <div className="space-y-5">
        {onBack ? <BackButton onClick={onBack} /> : null}
        {prefillError ? <div className="space-y-2 text-sm" role="alert"><p>{prefillError}</p><Button onClick={() => setPrefillRevision(value => value + 1)} variant="secondary">Retry selected client</Button></div> : null}
          {timeSummary}
        <Field label="Client phone number">
          <div className="relative">
            <Search aria-hidden="true" className="absolute left-3 top-3 text-[var(--text-muted)]" size={17} />
            <input
              autoComplete="tel"
              className={`${inputClass} pl-10`}
              data-drawer-autofocus
              inputMode="tel"
              onChange={(event) => changeClientPhone(event.target.value)}
              placeholder="Enter at least 7 digits"
              value={draft.phone}
            />
          </div>
        </Field>
        <div className="space-y-2 text-xs text-[var(--text-muted)]">
          {contactPickerSupported ? (
            <Button loading={isPickingContact} loadingLabel="Choosing contact" onClick={() => void choosePhoneContact()} variant="secondary">
              Choose phone contact
            </Button>
          ) : null}
          {contactMessage ? <p role="status">{contactMessage}</p> : null}
          {contactPhoneChoices ? (
            <fieldset className="space-y-2 rounded-lg border border-[var(--border)] p-3">
              <legend className="px-1 text-sm font-semibold">Choose a phone number{contactPhoneChoices.name ? ` for ${contactPhoneChoices.name}` : ""}</legend>
              {contactPhoneChoices.phones.map((phone) => (
                <button className={`${choiceClass} block w-full`} key={canonicalPhoneDigits(phone)} onClick={() => changeClientPhone(phone, contactPhoneChoices.name)} type="button">
                  {phone}
                </button>
              ))}
              <Button onClick={() => setContactPhoneChoices(null)} variant="ghost">Cancel</Button>
            </fieldset>
          ) : null}
        </div>
        <div aria-live="polite">
          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-sm font-semibold">
              {isSearchablePhone(draft.phone) ? "Matching Clients" : "Recent Clients"}
            </h3>
            {isSearching ? <span className="text-xs text-[var(--text-muted)]">Searching…</span> : null}
          </div>
          <div className="space-y-2">
            {isSearchablePhone(draft.phone)
              ? searchResult?.matches.map((match) => (
                  <button
                    className={`${choiceClass} w-full`}
                    key={match.client.id}
                    onClick={() => chooseClient(match.client)}
                    type="button"
                  >
                    <span className="flex items-center justify-between gap-2">
                      <strong>{match.client.name}</strong>
                      <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-semibold capitalize text-amber-800">
                        {match.classification.replace("_", " ")}
                      </span>
                    </span>
                    <span className="mt-1 block text-xs text-[var(--text-muted)]">
                      {maskPhone(primaryPhone(match.client))} · matched on {match.matchedOn.join(" and ")}
                    </span>
                  </button>
                ))
              : recentClients.map((client) => (
                  <button className={`${choiceClass} w-full`} key={client.id} onClick={() => chooseClient(client)} type="button">
                    <strong>{client.name}</strong>
                    <span className="ml-2 text-xs text-[var(--text-muted)]">{maskPhone(primaryPhone(client))}</span>
                  </button>
                ))}
            {!isSearching && !matchError &&
            (isSearchablePhone(draft.phone)
              ? searchResult !== null && searchResult.matches.length === 0
              : recentClients.length === 0) ? (
              <p className="rounded-lg bg-[var(--surface-muted)] p-3 text-sm text-[var(--text-muted)]">
                {isSearchablePhone(draft.phone) ? "No existing Client matches this number." : "No recent Clients to show."}
              </p>
            ) : null}
          </div>
        </div>
        <InlineError
          message={
            isSearchablePhone(draft.phone) ? matchError : recentError
          }
        />
        <div className="grid gap-2 sm:grid-cols-2">
          {canCreateClient ? (
            <Button
              className="h-11"
              onClick={() => {
                updateDraft({
                  newClient: {
                    name: draft.newClient?.name || (!isSearching && !matchError && searchResult?.matches.length === 0
                      ? bookingContactNameForPhone(importedContact, draft.phone) : ""),
                    phone: draft.phone,
                    address: draft.newClient?.address ?? "",
                    priorVisitedClinic: draft.newClient?.priorVisitedClinic ?? false,
                  },
                  selectedClient: null,
                });
                quickBook.setStep("new-client");
              }}
              variant="secondary"
            >
              <UserPlus aria-hidden="true" size={17} />
              New Client
            </Button>
          ) : null}
          {draft.path === "slot-first" && draft.selectedSlotIso ? (
            <Button className="h-11" onClick={changeTimeFromSummary} variant="secondary">
              <CalendarDays aria-hidden="true" size={17} />
              Change time
            </Button>
          ) : (
            <Button
              className="h-11"
              onClick={() => {
                updateDraft({ path: "slot-first", selectedClient: null });
                quickBook.setStep("details");
              }}
              variant="secondary"
            >
              <CalendarDays aria-hidden="true" size={17} />
              Pick time first
            </Button>
          )}
        </div>
      </div>
    </Drawer>
  );
}

function normalizeStep(value: string | null): GuidedBookingStep {
  return value === "new-client" ||
    value === "details" ||
    value === "matches" ||
    value === "ready" ||
    value === "success"
    ? value
    : "client";
}

function UpcomingStrip({ acknowledged, clientId, doctorName, notice, onBookAnyway, onMoveHere }: { acknowledged: boolean; clientId: string; doctorName?: string; notice: NonNullable<UpcomingNotice>; onBookAnyway: () => void; onMoveHere?: () => void }) {
  const viewHref = "/clients/" + encodeURIComponent(clientId);
  if (notice.kind === "same-day") {
    const time = clinicDateTime(new Date(notice.atIso)).time;
    return (
      <div className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950" role="status">
        <p className="font-medium">Already booked today {time}{doctorName ? ` · ${doctorName}` : ""}.{acknowledged ? " Booking another visit anyway." : ""}</p>
        {!acknowledged ? (
          <div className="flex flex-wrap gap-2">
            {onMoveHere ? <Button onClick={onMoveHere} variant="secondary">Move that one here</Button> : null}
            <a className="inline-flex min-h-10 items-center rounded-md border border-amber-300 bg-white px-3 font-medium" href={viewHref} rel="noopener" target="_blank">View that visit</a>
            <Button onClick={onBookAnyway} variant="secondary">Book anyway</Button>
          </div>
        ) : null}
      </div>
    );
  }
  if (notice.kind === "other-day") {
    const at = clinicDateTime(new Date(notice.atIso));
    return (
      <p className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--selected-border)] bg-[var(--accent-soft)] p-3 text-sm" role="status">
        <span>Next visit {shortDateLabel(at.date, at.time)}</span>
        <a className="font-medium text-[var(--accent)] underline" href={viewHref} rel="noopener" target="_blank">View</a>
      </p>
    );
  }
  const due = clinicDateTime(new Date(notice.dueAtIso));
  return (
    <p className="rounded-lg border border-[var(--selected-border)] bg-[var(--accent-soft)] p-3 text-sm" role="status">
      Follow-up planned {shortDateLabel(due.date, notice.dateOnly === false || (notice.dateOnly !== true && due.time !== "00:00") ? due.time : undefined)}. Booking will close it.
    </p>
  );
}

function BackButton({ disabled = false, onClick }: { disabled?: boolean; onClick: () => void }) {
  return (
    <button className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-[var(--accent-strong)] disabled:opacity-50" disabled={disabled} onClick={onClick} type="button">
      <ChevronLeft aria-hidden="true" size={16} />
      Back
    </button>
  );
}

function ClientSummary({ client }: { client: BookingClientIdentity }) {
  return (
    <div className="flex items-center gap-3">
      <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[var(--ink)]">
        <Users aria-hidden="true" size={17} />
      </span>
      <span>
        <strong className="block text-sm">{client.name}</strong>
        <span className="block text-xs text-[var(--text-muted)]">{maskPhone(primaryPhone(client))}</span>
      </span>
    </div>
  );
}

function Field({ children, label, required = false }: { children: ReactNode; label: string; required?: boolean }) {
  return (
    <label className="block text-sm font-medium">
      <span className="mb-1.5 block">{label}{required ? " *" : ""}</span>
      {children}
    </label>
  );
}

function InlineError({ message }: { message: string | null }) {
  return message ? (
    <p aria-live="assertive" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-[var(--danger)]" role="alert">
      {message}
    </p>
  ) : null;
}

function Footer({ children }: { children: ReactNode }) {
  return (
    <div className="booking-footer sticky -bottom-5 -mx-5 flex justify-end gap-2 border-t border-[var(--border)] bg-white px-5 py-4">
      {children}
    </div>
  );
}

/** One picker for catalog services and a one-off "Other" procedure (replaces the type select + service select). */
export function ProcedurePicker({ autoFocus = false, services, selectedServiceId, isCustom, customName, disabled, onChooseService, onChooseCustom, onCustomName }: {
  autoFocus?: boolean; services: Array<{ id: string; name: string; durationMinutes: number }>; selectedServiceId: string; isCustom: boolean; customName: string; disabled: boolean;
  onChooseService: (service: { id: string; durationMinutes: number }) => void; onChooseCustom: () => void; onCustomName: (value: string) => void;
}) {
  const chip = (selected: boolean) => `min-h-10 rounded-full border px-3 text-sm font-medium disabled:opacity-50 ${selected ? "border-[var(--selected-border)] bg-[var(--accent-soft)] text-[var(--selected-text)]" : "border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--color-hover)]"}`;
  return <fieldset className="space-y-2">
    <legend className="mb-2 text-sm font-medium" data-drawer-autofocus={autoFocus || undefined} tabIndex={autoFocus ? -1 : undefined}>Procedure <span className="text-[var(--danger)]">*</span></legend>
    <div className="flex flex-wrap gap-2">
      {services.map((service) => <button key={service.id} type="button" aria-pressed={!isCustom && selectedServiceId === service.id} className={chip(!isCustom && selectedServiceId === service.id)} disabled={disabled} onClick={() => onChooseService(service)}>{service.name} <span className="text-[var(--text-muted)]">· {service.durationMinutes} min</span></button>)}
      <button type="button" aria-pressed={isCustom} className={chip(isCustom)} disabled={disabled} onClick={onChooseCustom}>Other</button>
    </div>
    {isCustom ? <input aria-label="Other procedure" className="h-11 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 text-sm outline-none focus:border-[var(--accent)]" maxLength={120} value={customName} disabled={disabled} onChange={(event) => onCustomName(event.target.value)} placeholder="Describe this visit" autoFocus /> : null}
  </fieldset>;
}
