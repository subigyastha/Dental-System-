"use client";

import { type ReactNode, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui";

export type TableSort = { key: string; direction: "asc" | "desc" };
export type TableColumn = { key: string; label: string; sortable?: boolean; className?: string };

const toolbarInput = "h-10 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 text-sm text-[var(--foreground)] outline-none focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--focus-ring)]";

/** Soulful DataTable toolbar: search on its own full-width line, then filters with sort on the right. Labels stay for screen readers. */
export function DataTableControls({ search, onSearch, searchLabel = "Search", placeholder, sort, sortOptions, onSort, children, onReset }: {
  search: string; onSearch: (value: string) => void; searchLabel?: string; placeholder?: string;
  sort: TableSort; sortOptions: Array<{ value: string; label: string }>; onSort: (value: TableSort) => void;
  children?: ReactNode; onReset: () => void;
}) {
  return <div className="space-y-2" role="group" aria-label="List controls">
    <label className="block min-w-0"><span className="sr-only">{searchLabel}</span><input type="search" className={toolbarInput + " w-full"} maxLength={100} value={search} placeholder={placeholder ?? searchLabel} onChange={event => onSearch(event.target.value)} /></label>
    <div className="flex flex-wrap items-center gap-2">
    {children}
    <span className="hidden flex-1 sm:block" />
    <label><span className="sr-only">Sort by</span><select className={toolbarInput} value={sort.key} onChange={event => onSort({ ...sort, key: event.target.value })}>{sortOptions.map(option => <option key={option.value} value={option.value}>Sort: {option.label}</option>)}</select></label>
    <button type="button" className={toolbarInput + " min-w-10 font-medium"} aria-label={`Order: ${sort.direction === "asc" ? "Ascending" : "Descending"}`} title="Change order" onClick={() => onSort({ ...sort, direction: sort.direction === "asc" ? "desc" : "asc" })}>{sort.direction === "asc" ? "↑" : "↓"}</button>
    <Button variant="ghost" onClick={onReset}>Reset filters</Button>
    </div>
  </div>;
}

/** Compact filter select for the toolbar; the label is read by screen readers and shown as the "all" option. */
export function ToolbarSelect({ label, value, onChange, options, allLabel }: { label: string; value: string; onChange: (value: string) => void; options: ReadonlyArray<readonly [string, string]>; allLabel: string }) {
  return <label><span className="sr-only">{label}</span><select className={toolbarInput + (value ? " border-[var(--selected-border)] bg-[var(--accent-soft)] text-[var(--selected-text)]" : "")} value={value} onChange={event => onChange(event.target.value)}>
    <option value="">{allLabel}</option>{options.map(([key, text]) => <option key={key} value={key}>{text}</option>)}
  </select></label>;
}

/** Pill segmented control for the one main split of a list (Soulful SegmentedControl). */
export function SegmentedControl({ label, value, onChange, options }: { label: string; value: string; onChange: (value: string) => void; options: ReadonlyArray<readonly [string, string]> }) {
  return <div role="group" aria-label={label} className="flex max-w-full gap-1 overflow-x-auto rounded-full bg-[var(--surface-strong)] p-1">
    {options.map(([key, text]) => <button key={key || "all"} type="button" aria-pressed={value === key} onClick={() => onChange(key)}
      className={"h-8 shrink-0 rounded-full px-3.5 text-sm font-medium " + (value === key ? "bg-[var(--surface)] text-[var(--selected-text)] shadow-[0_1px_2px_rgba(17,20,22,0.12)]" : "text-[var(--text-muted)] hover:text-[var(--foreground)]")}>{text}</button>)}
  </div>;
}

/** Framed table: 40px grey header band, 56px rows, whole row hover. */
export function DataTable({ caption, columns, sort, onSort, children }: { caption: string; columns: TableColumn[]; sort?: TableSort; onSort?: (value: TableSort) => void; children: ReactNode }) {
  return <div className="max-w-full overflow-x-auto rounded-xl border border-[var(--border)] bg-[var(--surface)]"><table className="w-full table-fixed border-separate border-spacing-0 text-left text-sm sm:min-w-[760px]">
    <caption className="sr-only">{caption}</caption>
    <thead><tr>{columns.map(column => <th key={column.key} scope="col" className={"h-10 whitespace-nowrap bg-[var(--surface-muted)] px-3 text-xs font-medium text-[var(--text-muted)] sm:px-4 " + (column.className ?? "")} aria-sort={column.sortable && sort ? sort.key === column.key ? sort.direction === "asc" ? "ascending" : "descending" : "none" : undefined}>
      {column.sortable && onSort ? <button className="inline-flex min-h-10 items-center gap-1 text-left hover:text-[var(--foreground)]" onClick={() => onSort({ key: column.key, direction: sort?.key === column.key && sort.direction === "asc" ? "desc" : "asc" })}>{column.label}{sort?.key === column.key ? sort.direction === "asc" ? " ↑" : " ↓" : ""}</button> : column.label}
    </th>)}</tr></thead><tbody className="[&>tr:hover>td]:bg-[var(--surface-muted)] [&>tr>td]:border-t [&>tr>td]:border-[var(--border)] [&>tr>td]:align-middle [&>tr>td]:h-14">{children}</tbody>
  </table></div>;
}

/** Row "⋯" menu (Soulful: row actions live in a menu, not three inline buttons). Fixed-positioned so table frames never clip it. */
export function RowMenu({ label, items }: { label: string; items: Array<{ label: string; onSelect: () => void }> }) {
  const [at, setAt] = useState<{ top: number; right: number } | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!at) return;
    const close = (event: Event) => { if (!(event.target instanceof Node) || !buttonRef.current?.parentElement?.contains(event.target)) setAt(null); };
    const closeNow = () => setAt(null);
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") { setAt(null); buttonRef.current?.focus(); } };
    document.addEventListener("pointerdown", close); window.addEventListener("scroll", closeNow, true); window.addEventListener("resize", closeNow); document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("pointerdown", close); window.removeEventListener("scroll", closeNow, true); window.removeEventListener("resize", closeNow); document.removeEventListener("keydown", onKey); };
  }, [at]);
  if (!items.length) return null;
  return <span className="relative inline-flex">
    <button ref={buttonRef} type="button" aria-label={label} aria-haspopup="menu" aria-expanded={Boolean(at)} className="inline-flex size-10 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--color-hover)] hover:text-[var(--foreground)]"
      onClick={() => { if (at) { setAt(null); return; } const rect = buttonRef.current!.getBoundingClientRect(); setAt({ top: rect.bottom + 4, right: window.innerWidth - rect.right }); }}>
      <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5" fill="currentColor"><circle cx="5" cy="12" r="1.6" /><circle cx="12" cy="12" r="1.6" /><circle cx="19" cy="12" r="1.6" /></svg>
    </button>
    {at ? <span role="menu" className="fixed z-50 min-w-44 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-1 shadow-[var(--popover-shadow)]" style={{ top: at.top, right: at.right }}>
      {items.map(item => <button key={item.label} role="menuitem" type="button" className="block min-h-10 w-full rounded-md px-3 text-left text-sm hover:bg-[var(--color-hover)]" onClick={() => { setAt(null); item.onSelect(); }}>{item.label}</button>)}
    </span> : null}
  </span>;
}

/** Status chip (Soulful StatusChip): grey by default, colour only where it changes what staff do next. */
export function StatusChip({ children, tone = "default" }: { children: ReactNode; tone?: "default" | "accent" | "warning" | "critical" | "plain" }) {
  const tones = { default: "bg-[var(--surface-strong)] text-[var(--foreground)]", accent: "bg-[var(--accent-soft)] text-[var(--selected-text)]", warning: "bg-[var(--warning-soft)] text-[#7a5200]", critical: "bg-[var(--danger-soft)] text-[var(--danger)]", plain: "bg-[var(--surface-strong)] text-[var(--text-muted)]" };
  return <span className={"inline-flex h-[26px] items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-xs font-semibold " + tones[tone]}>{tone === "plain" ? null : <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />}{children}</span>;
}
