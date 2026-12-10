"use client";

import { Search, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type RefObject } from "react";

import { apiFetchJson } from "@/lib/api-client";
import { clientHref, globalClientSearchPath, isQuickSearchShortcut, shouldSearchClients } from "@/lib/global-search";
import { isAbortedRequest, requestErrorMessage } from "@/lib/request-error";

export type GlobalSearchClient = { id: string; name: string; phone: string; clientCode: string | null };
type Directory = { data: { items: GlobalSearchClient[] } };

/** Top-bar client quick search: inline on desktop, a search button that opens a sheet on phones. "/" or Ctrl+K focuses it. */
export function GlobalClientSearch() {
  const desktopInput = useRef<HTMLInputElement>(null);
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (!isQuickSearchShortcut(event, target)) return;
      // Leave open dialogs (booking, drawers) alone.
      if (document.querySelector('[aria-modal="true"]:not([data-global-search])')) return;
      event.preventDefault();
      if (window.matchMedia("(min-width: 1024px)").matches && desktopInput.current) { desktopInput.current.focus(); desktopInput.current.select(); }
      else setMobileOpen(true);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  return <>
    <div className="hidden min-w-0 max-w-md flex-1 lg:block"><ClientSearchBox inputRef={desktopInput} /></div>
    <button type="button" aria-label="Search clients" title="Search clients" onClick={() => setMobileOpen(true)}
      className="flex size-11 items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-[var(--color-hover)] hover:text-[var(--foreground)] lg:hidden">
      <Search aria-hidden="true" size={17} />
    </button>
    {mobileOpen ? <div className="fixed inset-0 z-40 bg-black/30 lg:hidden" onClick={() => setMobileOpen(false)}>
      <div role="dialog" aria-modal="true" aria-label="Search clients" data-global-search
        className="absolute inset-x-0 top-0 flex items-start gap-2 border-b border-[var(--border)] bg-[var(--surface)] p-3 pt-[max(0.75rem,env(safe-area-inset-top))] shadow-[var(--popover-shadow)]"
        onClick={event => event.stopPropagation()}>
        <div className="min-w-0 flex-1"><ClientSearchBox autoFocus onDone={() => setMobileOpen(false)} /></div>
        <button type="button" aria-label="Close search" onClick={() => setMobileOpen(false)} className="flex size-10 shrink-0 items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-[var(--color-hover)]"><X aria-hidden="true" size={18} /></button>
      </div>
    </div> : null}
  </>;
}

function ClientSearchBox({ inputRef, autoFocus = false, onDone }: { inputRef?: RefObject<HTMLInputElement | null>; autoFocus?: boolean; onDone?: () => void }) {
  const router = useRouter();
  const listId = useId();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<GlobalSearchClient[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const wrapper = useRef<HTMLDivElement>(null);
  const searching = shouldSearchClients(query);

  useEffect(() => {
    if (!searching) { setResults([]); setLoading(false); setError(null); return; }
    const controller = new AbortController();
    setLoading(true); setError(null);
    const timer = window.setTimeout(() => {
      void apiFetchJson<Directory>(globalClientSearchPath(query), { signal: controller.signal, cache: "no-store" })
        .then(result => { if (!controller.signal.aborted) { setResults(result.data.items); setActive(0); } })
        .catch(cause => { if (!isAbortedRequest(cause)) { setResults([]); setError(requestErrorMessage(cause, "Unable to search clients.")); } })
        .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    }, 200);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [query, searching]);

  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => { if (!(event.target instanceof Node) || !wrapper.current?.contains(event.target)) setOpen(false); };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [open]);

  const choose = (client: GlobalSearchClient | undefined) => {
    if (!client) return;
    setOpen(false); setQuery(""); setResults([]);
    onDone?.();
    router.push(clientHref(client.id));
  };
  const showList = open && searching;
  const optionId = (index: number) => `${listId}-option-${index}`;

  return <div ref={wrapper} className="relative">
    <label className="relative block">
      <span className="sr-only">Search clients by name or phone</span>
      <Search aria-hidden="true" size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
      <input ref={inputRef} type="search" role="combobox" autoComplete="off" spellCheck={false} maxLength={100} autoFocus={autoFocus}
        aria-expanded={showList} aria-controls={listId} aria-autocomplete="list" aria-activedescendant={showList && results[active] ? optionId(active) : undefined}
        placeholder="Search clients by name or phone"
        className="h-10 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] pl-9 pr-3 text-sm text-[var(--foreground)] outline-none focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--focus-ring)]"
        value={query}
        onChange={event => { setQuery(event.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)}
        onKeyDown={event => {
          if (event.key === "ArrowDown") { event.preventDefault(); setOpen(true); setActive(index => results.length ? (index + 1) % results.length : 0); }
          else if (event.key === "ArrowUp") { event.preventDefault(); setActive(index => results.length ? (index - 1 + results.length) % results.length : 0); }
          else if (event.key === "Enter") { event.preventDefault(); choose(results[active]); }
          else if (event.key === "Escape") { if (query) setQuery(""); else { setOpen(false); event.currentTarget.blur(); onDone?.(); } }
        }} />
    </label>
    {showList ? <div className="absolute inset-x-0 top-[calc(100%+0.375rem)] z-40 overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--surface)] shadow-[var(--popover-shadow)]">
      <ul id={listId} role="listbox" aria-label="Matching clients" className="max-h-80 overflow-y-auto p-1">
        {results.map((client, index) => <li key={client.id} id={optionId(index)} role="option" aria-selected={index === active}
          className={"flex min-h-11 cursor-pointer flex-col justify-center rounded-md px-3 py-2 text-sm " + (index === active ? "bg-[var(--accent-soft)] text-[var(--selected-text)]" : "hover:bg-[var(--color-hover)]")}
          onPointerEnter={() => setActive(index)} onPointerDown={event => event.preventDefault()} onClick={() => choose(client)}>
          <span className="truncate font-medium">{client.name}</span>
          <span className="truncate text-xs tabular-nums text-[var(--text-muted)]">{[client.phone, client.clientCode].filter(Boolean).join(" · ") || "No phone"}</span>
        </li>)}
      </ul>
      {!results.length ? <p role="status" className="px-3 py-3 text-sm text-[var(--text-muted)]">{loading ? "Searching…" : error ?? "No matching clients."}</p> : null}
    </div> : null}
  </div>;
}
