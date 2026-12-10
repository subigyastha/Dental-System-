# Design system: monochrome with colour-coded meaning

Date: 2026-12-10. Applies to the current app shell. Inspired by the Soulful OS rule "greys do the work, one accent marks the action". Sizes come from batch 1 of the [current UI audit](57-current-ui-audit.md).

## 1. Rules

1. **Greys for everything structural:** page, sidebar, panels, borders, text, hover, selected items, tabs and chips that only label.
2. **One accent, blue `#0b6e99`, only for actions:** the main button of a view (at most one filled button), links and the keyboard focus ring.
3. **Colour only when it means something:**
   - appointment and follow-up status;
   - alerts (error, warning, saved);
   - doctor colours in the schedule.
   Never use colour for decoration.
4. Colour never stands alone: status always has a text label, plus a dot or bar.

## 2. Colour tokens

| Role | Token | Value |
|---|---|---|
| Canvas (cards, drawers) | `--color-canvas` | `#ffffff` |
| Page background | `--color-surface` | `#fafafa` |
| Sidebar, table header, panel band | `--color-sidebar` | `#f4f4f5` |
| Hover | `--color-hover` | `#efeff1` |
| Selected (nav item, chosen option) | `--color-selected` | `#e7e7ea`, with ink text and a 1px ink border on options |
| Border | `--color-border` | `#e1e1e5` |
| Text | `--color-text` | `#18181b` |
| Secondary text | `--color-text-muted` | `#5c5c66` (6.4:1 on white) |
| Action | `--color-primary` / hover | `#0b6e99` / `#085a7d` |

**Status (kept in colour):**

| Status | Background | Text |
|---|---|---|
| Scheduled (not confirmed) | `#fdf3d7` | `#7a5200` |
| Confirmed | `#dceef9` | `#085a7d` |
| Checked in / In progress | `#e3f4e8` | `#12672f` |
| Completed | `#ececef` | `#3f3f46` |
| Cancelled / No-show / overdue | `#fbe5e3` | `#a12b22` |

**Alerts:** error uses the red pair; warning uses amber `#fff7e0` / `#7a5200`; saved uses green text `#16803c`.

**Doctors:** each doctor keeps their own schedule colour. It appears as the left bar and dot of their appointments, never as a full fill.

## 3. Type and size

| Use | Size |
|---|---|
| Page title | 26px / 600 |
| Panel title | 17px / 600 |
| Body, table cells, inputs | 15px (16px on phone inputs) |
| Name in a table row | 16px / 600, with a 14px grey second line |
| Small labels, chips | 13px; 12px only inside calendar blocks |
| Buttons | 40px high (48px main button in drawers); inputs 44px; phone targets 44px |
| Table rows | about 56px; headers 14px grey, normal case |

## 4. Components

- **Button:** primary is filled blue; secondary is white with a grey border; ghost is grey text.
- **Option / tab (segmented):** grey track; the chosen option is white on the track, grey fill with an ink border, or ink fill with white text for two-way switches (AD/BS, Table/Board). Never blue.
- **Priority:** Low and Normal are not shown; High is amber, Urgent red.
- **Chip:** status chips per §2 with a dot; label chips are grey.
- **Panel:** white card, grey title band, 12px radius.
- **Table:** grey header band; the whole row opens its drawer; numbers use tabular figures.
- **Drawer** for editing a record and **dialog** for booking, as today.
- **Message strips:** grey for information; amber, red or green only for warning, error or success.

Canvas: "Design system" board and v5 screens on the [canvas](https://claude.ai/artifact/TmKFWJey743tCuKPz1rufC).

## 5. Applied in code (2026-12-10, uncommitted)

- **Tokens** in `apps/web/app/globals.css`:
  - neutral greys;
  - selected state is grey;
  - `--brand-strong`, `--secondary-*` and the sidebar active text are now ink.
- **Status pill:** Confirmed keeps an explicit blue.
- **Selected options** in the booking, client and finance screens use an ink border on grey.
- **Active toggles and nav items** use ink or grey.
- **Priority tag:** hidden for Low and Normal.
- **Schedule:** the tinted rounded toolbar card and its non-working search box are gone; the toolbar is one plain white bar.
- **Kept in colour:**
  - status;
  - alerts;
  - doctor colours and appointment bars;
  - weekend dates;
  - the blue primary buttons, links and focus.

## 6. Revision: colour for selection, Soulful tables, fixed sizes (2026-12-10)

Owner feedback: the monochrome pass went too far. Selection and warnings need colour, and nothing selected may be black.

**Colour**
- **Selected** (segments, chips, choice cards, nav item, picked date): soft blue `--accent-soft` #e4f1f7, border `--selected-border` (primary blue), text `--selected-text`. Never black (`--ink`) for selection.
- **Warning**: `--warning-soft` #fdf3d7 with dark amber text (waiting, provider review, needs attention).
- **Critical**: `--danger-soft` with red text (late follow-ups, high priority). Late dates read in red words, for example "Oct 11 · late".
- Status chip tones follow the Soulful StatusChip: grey by default; blue for in progress; amber for waiting/review; red for late or critical; plain (no dot) for done.

**Tables** (Soulful DataTable, artifact `f5b241b5…`, project/components/DataTable)
- Frame: white, 1px border, 12px radius. Header band 40px, grey fill, 13px muted labels.
- Rows at least 56px, content centred vertically, hover tint on the whole row.
- First column: name in bold dark text, second line 14px muted (phone or code).
- One visible action per row plus a ⋯ menu (Book, Reschedule, History). Never stacked buttons.
- Toolbar on one line: search, segmented control for the main split, compact filters, then sort and order on the right. Labels are kept for screen readers only.
- Code: `DataTable`, `DataTableControls`, `SegmentedControl`, `ToolbarSelect`, `RowMenu`, `StatusChip` in `components/workspace/data-table.tsx`.

**Fixed sizes**

| Element | Phone (<640px) | Tablet and laptop (≥640px) |
|---|---|---|
| Side drawer (all forms, booking, follow-up log, edit) | Full-width bottom sheet, up to 92% height | **520px**, full height, every step the same width |
| Wide drawer (invoice detail only) | Bottom sheet | 720px |
| Sidebar | Hidden; bottom bar | 272px |
| Buttons / inputs | 48px tap height on phone screens | 40px buttons, 44px inputs |
| Table rows | Become cards or lists | 56px |
| Chips / segments | 40px tap height | 32–40px |

Booking no longer switches between 480px and 720px across steps.
