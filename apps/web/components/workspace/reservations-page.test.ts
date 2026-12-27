import assert from "node:assert/strict";
import test from "node:test";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { buildCalendarGrid } from "../../lib/calendar";

test("month cells expose sibling controls instead of nesting a button", async () => {
  const previousReact = (globalThis as { React?: typeof import("react") }).React;
  (globalThis as { React?: typeof import("react") }).React = await import("react");
  const { MonthPanel } = await import("./reservations-page");
  const html = renderToStaticMarkup(createElement(MonthPanel, {
    calendarMode: "AD",
    grid: buildCalendarGrid("2026-08-15", "AD"),
    onChangeMonth: () => undefined,
    onDaySelect: () => undefined,
    onOpenDay: () => undefined,
    selectedDate: "2026-08-15",
    summaries: new Map([["2026-08-15", {
      dateKey: "2026-08-15",
      appointmentCount: 1,
      providerMarkers: [{ providerId: "provider-a", color: "#0f766e", count: 1 }],
      hasAvailability: true,
    }]]),
    summaryLoading: false,
  }));

  assert.doesNotMatch(
    html,
    /<button\b[^>]*>(?:(?!<\/button>)[\s\S])*<button\b/,
    "a button must close before another button starts",
  );
  assert.match(html, /Open day schedule for 2026-08-15/);
  (globalThis as { React?: typeof import("react") }).React = previousReact;
});

test("a minimized workflow removes its modal surface so the workspace stays usable", async () => {
  const previousReact = (globalThis as { React?: typeof import("react") }).React;
  (globalThis as { React?: typeof import("react") }).React = await import("react");
  const { Drawer } = await import("./elements");
  const html = renderToStaticMarkup(createElement(
    Drawer,
    { hidden: true, onClose: () => undefined, title: "Background booking" },
    createElement("p", null, "Protected form"),
  ));

  assert.equal(html, "");
  (globalThis as { React?: typeof import("react") }).React = previousReact;
});

test("appointment editing takes exclusive ownership over the details drawer", async () => {
  const { resolveAppointmentOverlay } = await import("./reservations-page");

  assert.equal(resolveAppointmentOverlay(false, true), "details");
  assert.equal(resolveAppointmentOverlay(true, true), "editor");
  assert.equal(resolveAppointmentOverlay(true, false), "editor");
  assert.equal(resolveAppointmentOverlay(false, false), "none");
});

test("schedule request state starts loading before an empty state can render", async () => {
  const { isScheduleRequestPending } = await import("./reservations-page");

  assert.equal(isScheduleRequestPending(true, "day-a", null), true);
  assert.equal(isScheduleRequestPending(true, "day-a", "day-a"), false);
  assert.equal(isScheduleRequestPending(true, "day-b", "day-a"), true);
  assert.equal(isScheduleRequestPending(false, "day-b", "day-a"), false);
});


test("desktop and mobile occupied cells never become booking actions when details are missing", async () => {
  const previousReact = (globalThis as { React?: typeof import("react") }).React;
  (globalThis as { React?: typeof import("react") }).React = await import("react");
  try {
    const { ScheduleGridTable, MobileDayScheduleList } = await import("./reservations-page");
    const scheduleGrid = {
      date: "2030-01-01", timezone: "Asia/Kathmandu" as const,
      providers: [{ providerId: "provider-a", providerName: "Test Provider", providerColor: "#0f766e", specialty: "Dentist",
        slots: ["08:00", "08:15"].map((time) => ({ startTime: `2030-01-01T${time}:00+05:45`, endTime: "2030-01-01T08:30:00+05:45", state: "BOOKED" as const, appointmentId: "appointment-a", appointmentSummary: { customerName: "Test Client", serviceName: "Consultation", status: "Confirmed" as const } })),
      }],
    };
    for (const Component of [ScheduleGridTable, MobileDayScheduleList]) {
      const html = renderToStaticMarkup(createElement(Component, {
        appointmentById: new Map(), scheduleGrid,
        onBookedSlotClick: () => undefined, onOpenBooking: () => undefined,
      }));
      assert.equal((html.match(/data-appointment-id="appointment-a"/g) ?? []).length, 1, "one appointment spans both occupied cells");
      assert.match(html, /data-appointment-id="appointment-a"[^>]*disabled=""/, "missing details cannot open or book an occupied record");
      if (Component === ScheduleGridTable) assert.match(html, /grid-row:2 \/ span 2/);
      else assert.equal((html.match(/Occupied until/g) ?? []).length, 1);
      assert.doesNotMatch(html, /Tap to book/);
      assert.match(html, /08:30/);
    }
  } finally {
    (globalThis as { React?: typeof import("react") }).React = previousReact;
  }
});


test("Schedule colors distinguish unconfirmed communication, confirmed visits and cancellations", async () => {
  const { scheduleAppointmentColor } = await import("./reservations-page");
  assert.equal(scheduleAppointmentColor("Scheduled", "Unconfirmed", "#123456"), "#ca8a04");
  assert.equal(scheduleAppointmentColor("Scheduled", "SMS sent", "#123456"), "#ca8a04");
  assert.equal(scheduleAppointmentColor("Scheduled", "Confirmed by phone", "#123456"), "#123456");
  assert.equal(scheduleAppointmentColor("Confirmed", "Unconfirmed", "#123456"), "#123456");
  assert.equal(scheduleAppointmentColor("Cancelled", "Confirmed by phone", "#123456"), "#dc2626");
});

test("Day renders separate visits in time order across providers", async () => {
  const previousReact = (globalThis as { React?: typeof import("react") }).React;
  (globalThis as { React?: typeof import("react") }).React = await import("react");
  try {
    const { ScheduleGridTable } = await import("./reservations-page");
    const slot = (time: string, end: string, appointmentId: string) => ({
      startTime: `2030-01-01T${time}:00+05:45`,
      endTime: `2030-01-01T${end}:00+05:45`,
      state: "BOOKED" as const, appointmentId,
      appointmentSummary: { customerName: "Same Client", serviceName: "Consultation", status: "Confirmed" as const },
    });
    const provider = (id: string, slots: ReturnType<typeof slot>[]) => ({
      providerId: id, providerName: id, providerColor: "#0f766e", specialty: "Dentist", slots,
    });
    const html = renderToStaticMarkup(createElement(ScheduleGridTable, {
      appointmentById: new Map(),
      onBookedSlotClick: () => undefined, onOpenBooking: () => undefined,
      scheduleGrid: {
        date: "2030-01-01", timezone: "Asia/Kathmandu",
        providers: [
          provider("provider-a", [slot("08:00", "08:30", "visit-a"), slot("08:15", "08:30", "visit-a"), slot("08:30", "08:45", "visit-c")]),
          provider("provider-b", [slot("08:15", "08:30", "visit-b")]),
        ],
      },
    }));
    assert.deepEqual([...html.matchAll(/data-appointment-id="([^"]+)"/g)].map(match => match[1]), ["visit-a", "visit-b", "visit-c"]);
    assert.match(html, /grid-row:2 \/ span 2/);
    assert.match(html, /Unavailable/, "missing provider rows keep their unavailable state");
  } finally {
    (globalThis as { React?: typeof import("react") }).React = previousReact;
  }
});

test("desktop and mobile retain completed/cancelled records alongside their replacement", async () => {
  const previousReact = (globalThis as { React?: typeof import("react") }).React;
  (globalThis as { React?: typeof import("react") }).React = await import("react");
  try {
    const { ScheduleGridTable, MobileDayScheduleList } = await import("./reservations-page");
    const { buildAppointmentView } = await import("./workspace-utils");
    const appointment = (id: string, status: import("../../lib/domain").AppointmentStatus) => ({
      id, status, organizationId: "clinic-a", providerId: "provider-a", customerId: "client-a", serviceIds: [], startsAtIso: "2030-01-01T08:00:00+05:45", durationMinutes: 30, bufferMinutes: 0, priority: "Normal" as const, chair: "", notes: "", communicationState: "Unconfirmed" as const, cancellationReason: status === "Cancelled" ? "Changed plans" : undefined,
      clientSummary: {id:"client-a",name:`Client ${id}`},
    });
    const appointments = [appointment("completed","Completed"),appointment("cancelled","Cancelled"),appointment("replacement","Confirmed")];
    const appointmentById = new Map(appointments.map(record=>[record.id,buildAppointmentView(record,[],[],[])]));
    const slots = ["08:00","08:15"].map(time=>({startTime:`2030-01-01T${time}:00+05:45`,endTime:"2030-01-01T08:30:00+05:45",state:"BOOKED" as const,appointmentId:"replacement"}));
    const scheduleGrid: import("../../lib/domain").ProviderDayScheduleGrid = {date:"2030-01-01",timezone:"Asia/Kathmandu",providers:[{providerId:"provider-a",providerName:"Doctor A",providerColor:"#0f766e",specialty:"Dentist",slots}]};
    for (const Component of [ScheduleGridTable, MobileDayScheduleList]) {
      const html = renderToStaticMarkup(createElement(Component,{appointmentById,scheduleGrid,onBookedSlotClick:()=>undefined,onOpenBooking:()=>undefined}));
      for (const id of ["completed","cancelled","replacement"]) assert.equal((html.match(new RegExp(`data-appointment-id="${id}"`,"g"))??[]).length,1);
      assert.match(html,/Completed/);
      assert.match(html,/Rebooked time.*prior cancellation/);
      assert.match(html,/Changed plans/);
      assert.equal((html.match(/data-history="true"/g)??[]).length,2);
    }
    scheduleGrid.providers[0].slots = slots.map(slot=>({...slot,state:"AVAILABLE",appointmentId:undefined}));
    appointmentById.delete("replacement");
    const html = renderToStaticMarkup(createElement(ScheduleGridTable,{appointmentById,scheduleGrid,onBookedSlotClick:()=>undefined,onOpenBooking:()=>undefined}));
    assert.match(html,/Book Doctor A at 08:15/);
    assert.doesNotMatch(html,/<button[^>]*aria-label="Book Doctor A at 08:15[^>]*disabled=/,"completed history does not disable free capacity");
  } finally {
    (globalThis as { React?: typeof import("react") }).React = previousReact;
  }
});

test("week keeps a mobile day strip and bounds the desktop schedule scroll region", async () => {
  const { WeekPanel } = await import("./reservations-page");
  const html = renderToStaticMarkup(createElement(WeekPanel, {
    appointmentsByDate: new Map(), isLoading: false, onBookedSlotClick: () => undefined,
    onOpenBooking: () => undefined, onOpenDay: () => undefined, providerDetailsById: new Map(),
    visibleProviders: [], weekDateKeys: ["2030-01-01"], weekSummaryByDate: new Map(),
  }));
  assert.match(html, /md:max-h-\[70vh\] md:overflow-auto/);
  assert.match(html, /mobile-week-context md:hidden/);
  assert.match(html, /aria-label="Week schedule days"/);
  assert.match(html, /sticky top-0 z-10/);
  assert.match(html, /Tue/);
  assert.match(html, /sm:min-w-\[1960px\]/);
  assert.match(html, /w-\[700%\]/);
});

test("the main date label identifies the weekday in both calendars", async () => {
  const { ScheduleDateLabel } = await import("./reservations-page");
  for (const mode of ["AD", "BS"] as const) {
    const html = renderToStaticMarkup(createElement(ScheduleDateLabel, { adDateKey: "2026-10-10", mode }));
    assert.match(html, /Saturday/);
    assert.match(html, /2026/);
    assert.match(html, /2083/);
  }
});

test("Month exposes weekday headings and keeps civil-date buttons aligned across AD and BS", async () => {
  const { MonthPanel } = await import("./reservations-page");
  for (const calendarMode of ["AD", "BS"] as const) {
    const grid = buildCalendarGrid("2026-10-10", calendarMode);
    const html = renderToStaticMarkup(createElement(MonthPanel, {
      calendarMode, grid, selectedDate: "2026-10-10", summaries: new Map(), summaryLoading: false,
      onChangeMonth() {}, onDaySelect() {}, onOpenDay() {},
    }));
    for (const day of ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]) assert.match(html, new RegExp(`title="${day}"`));
    assert.equal((html.match(/aria-label="Select /g) ?? []).length, 42);
    assert.match(html, /Open selected day/);
    assert.match(html, /data-date="2026-10-10"/);
    assert.match(html, /aria-pressed="true"/);
    assert.doesNotMatch(html, /<button\b[^>]*>(?:(?!<\/button>)[\s\S])*<button\b/);
  }
});

test("phone schedule shows back-to-back free time as one row with time buttons", async () => {
  const previousReact = (globalThis as { React?: typeof import("react") }).React;
  (globalThis as { React?: typeof import("react") }).React = await import("react");
  try {
    const { MobileDayScheduleList } = await import("./reservations-page");
    const at = (minutes: number) => { const value = new Date(Date.parse("2030-01-01T08:00:00+05:45") + minutes * 60000); return value.toISOString(); };
    // 08:00–11:00 free (12 slots), 11:00–11:15 blocked, 11:15–11:45 free (2 slots).
    const slots = Array.from({ length: 15 }, (_, index) => ({ startTime: at(index * 15), endTime: at(index * 15 + 15), state: index === 12 ? "BLOCKED" as const : "AVAILABLE" as const }));
    const scheduleGrid: import("../../lib/domain").ProviderDayScheduleGrid = { date: "2030-01-01", timezone: "Asia/Kathmandu", providers: [{ providerId: "provider-a", providerName: "Doctor A", providerColor: "#0f766e", specialty: "Dentist", slots }] };
    const html = renderToStaticMarkup(createElement(MobileDayScheduleList, { appointmentById: new Map(), scheduleGrid, onBookedSlotClick: () => undefined, onOpenBooking: () => undefined }));
    assert.equal((html.match(/>Free /g) ?? []).length, 2);
    assert.doesNotMatch(html, />Available</);
    assert.match(html, /aria-label="Book Doctor A at 08:00"/);
    assert.match(html, /\+4 more/, "long gaps show the first 8 times");
    assert.match(html, /aria-label="Book Doctor A at 11:30"/);
  } finally {
    (globalThis as { React?: typeof import("react") }).React = previousReact;
  }
});

test("R6/R7: day grid cards sit at exact minutes and a visit stays one block across another doctor's off-grid row", async () => {
  const previousReact = (globalThis as { React?: typeof import("react") }).React;
  (globalThis as { React?: typeof import("react") }).React = await import("react");
  try {
    const { ScheduleGridTable, MobileDayScheduleList } = await import("./reservations-page");
    const { buildAppointmentView } = await import("./workspace-utils");
    const iso = (time: string) => `2030-01-01T${time}:00+05:45`;
    const booked = (time: string, end: string, appointmentId?: string) => ({
      startTime: iso(time), endTime: iso(end), state: "BOOKED" as const, appointmentId,
      ...(appointmentId ? { appointmentSummary: { customerName: `Client ${appointmentId}`, serviceName: "Consultation", status: "Confirmed" as const } } : {}),
    });
    const free = (time: string, end: string) => ({ startTime: iso(time), endTime: iso(end), state: "AVAILABLE" as const });
    const provider = (id: string, slots: Array<ReturnType<typeof booked> | ReturnType<typeof free>>) => ({ providerId: id, providerName: id, providerColor: "#0f766e", specialty: "Dentist", slots });
    // Doctor A: 30-min visit 08:00–08:30, plus a hidden (other location) visit 08:30–09:00.
    // Doctor B: an off-grid visit at 08:07 adds a grid row inside Doctor A's visit.
    const scheduleGrid: import("../../lib/domain").ProviderDayScheduleGrid = {
      date: "2030-01-01", timezone: "Asia/Kathmandu",
      providers: [
        provider("doctor-a", [booked("08:00", "08:30", "visit-a"), booked("08:15", "08:30", "visit-a"), booked("08:30", "09:00"), booked("08:45", "09:00")]),
        provider("doctor-b", [free("08:00", "08:15"), booked("08:07", "08:22", "visit-b"), booked("08:15", "08:22", "visit-b"), free("08:30", "08:45"), free("08:45", "09:00")]),
      ],
    };
    const completed = { id: "visit-done", status: "Completed" as const, organizationId: "clinic-a", providerId: "doctor-b", customerId: "client-a", serviceIds: [], startsAtIso: iso("08:30"), durationMinutes: 30, bufferMinutes: 0, priority: "Normal" as const, chair: "", notes: "", communicationState: "Unconfirmed" as const, clientSummary: { id: "client-a", name: "Client done" } };
    const appointmentById = new Map([[completed.id, buildAppointmentView(completed, [], [], [])]]);
    const grid = renderToStaticMarkup(createElement(ScheduleGridTable, { appointmentById, scheduleGrid, onBookedSlotClick: () => undefined, onOpenBooking: () => undefined }));
    // Time-based booking (doc 62 §4): fixed rows, cards sized and placed at their exact minutes.
    assert.match(grid, /grid-template-rows:auto repeat\(4, 5rem\)/, "fixed rows; the 08:07 off-grid start gets no row of its own");
    assert.doesNotMatch(grid, /80px/);
    assert.doesNotMatch(grid, /line-clamp/);
    for (const id of ["visit-a", "visit-b", "visit-done"]) assert.equal((grid.match(new RegExp(`data-appointment-id="${id}"`, "g")) ?? []).length, 1, `${id} renders once`);
    assert.match(grid, /data-appointment-id="visit-a"[^>]*style="grid-column:2;grid-row:2 \/ span 2/, "08:00 and 08:15 rows");
    assert.match(grid, /data-appointment-id="visit-done"[^>]*grid-row:4 \/ span 2/);
    assert.equal((grid.match(/aria-label="Booked, Consultation|aria-label="Client, Booked/g) ?? []).length, 1, "the hidden visit is one block");
    assert.match(grid, /aria-label="Client, Booked[^"]*"[^>]*style="grid-column:2;grid-row:4 \/ span 2/);

    const phone = renderToStaticMarkup(createElement(MobileDayScheduleList, { appointmentById, scheduleGrid, onBookedSlotClick: () => undefined, onOpenBooking: () => undefined }));
    for (const id of ["visit-a", "visit-b", "visit-done"]) assert.equal((phone.match(new RegExp(`data-appointment-id="${id}"`, "g")) ?? []).length, 1, `${id} once on phone`);
    assert.equal((phone.match(/Occupied until/g) ?? []).length, 3, "visit-a, visit-b and the hidden visit, one card each");
  } finally {
    (globalThis as { React?: typeof import("react") }).React = previousReact;
  }
});

test("R7: week lists each visit once, whatever its length or state", async () => {
  const previousReact = (globalThis as { React?: typeof import("react") }).React;
  (globalThis as { React?: typeof import("react") }).React = await import("react");
  try {
    const { WeekPanel } = await import("./reservations-page");
    const { buildAppointmentView } = await import("./workspace-utils");
    const record = (id: string, status: import("../../lib/domain").AppointmentStatus, durationMinutes: number) => buildAppointmentView({ id, status, organizationId: "clinic-a", providerId: "provider-a", customerId: "client-a", serviceIds: [], startsAtIso: "2030-01-01T08:00:00+05:45", durationMinutes, bufferMinutes: 0, priority: "Normal", chair: "", notes: "", communicationState: "Unconfirmed", clientSummary: { id: "client-a", name: `Client ${id}` } }, [], [], []);
    const appointments = [record("long", "Confirmed", 60), record("cancelled", "Cancelled", 30), record("completed", "Completed", 45)];
    const html = renderToStaticMarkup(createElement(WeekPanel, {
      appointmentsByDate: new Map([["2030-01-01", appointments]]), isLoading: false, onBookedSlotClick: () => undefined,
      onOpenBooking: () => undefined, onOpenDay: () => undefined, providerDetailsById: new Map(),
      visibleProviders: [], weekDateKeys: ["2030-01-01"], weekSummaryByDate: new Map(),
    }));
    for (const id of ["long", "cancelled", "completed"]) assert.equal((html.match(new RegExp(`Client ${id}<`, "g")) ?? []).length, 1);
    assert.match(html, /8:00 AM - 9:00 AM/, "a 60-min visit is one card with its full range");
  } finally {
    (globalThis as { React?: typeof import("react") }).React = previousReact;
  }
});

test("A5: a day picked in Month becomes the chosen date for Day and Week", async () => {
  const { selectMonthDay } = await import("./reservations-page");
  const calls: string[] = [];
  selectMonthDay("2030-03-14", (date) => calls.push(`details:${date}`), (date) => calls.push(`selected:${date}`));
  assert.deepEqual(calls, ["details:2030-03-14", "selected:2030-03-14"]);
});

test("schedule rows drop off-grid visit starts so cards keep a clean 15-minute grid", async () => {
  const previousReact = (globalThis as { React?: typeof import("react") }).React;
  (globalThis as { React?: typeof import("react") }).React = await import("react");
  const { alignRowsToGrid } = await import("./reservations-page");
  const rows = ["04:15", "04:30", "04:35", "04:45", "05:00"].map((time) => `2026-12-21T${time}:00.000Z`);
  assert.deepEqual(alignRowsToGrid(rows), rows.filter((row) => !row.includes("04:35")));
  assert.deepEqual(alignRowsToGrid(rows.slice(0, 2)), rows.slice(0, 2));
  (globalThis as { React?: typeof import("react") }).React = previousReact;
});
