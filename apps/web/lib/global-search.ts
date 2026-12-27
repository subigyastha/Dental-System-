/** Helpers for the top-bar client quick search (R11). Pure so they can be unit tested. */

export const globalSearchMinLength = 2;
export const globalSearchLimit = 8;

/** Uses the same tenant-scoped client directory endpoint as the Clients page; no new API. */
export function globalClientSearchPath(query: string) {
  const params = new URLSearchParams({ limit: String(globalSearchLimit), query: query.trim() });
  return "/v1/clients?" + params.toString();
}

export function shouldSearchClients(query: string) {
  return query.trim().length >= globalSearchMinLength;
}

type ShortcutEvent = { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean; defaultPrevented?: boolean };
type ShortcutTarget = { tagName?: string; isContentEditable?: boolean } | null;

function isEditable(target: ShortcutTarget) {
  if (!target) return false;
  const tag = target.tagName?.toUpperCase();
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || Boolean(target.isContentEditable);
}

/** "/" focuses search when not typing elsewhere; Ctrl+K / Cmd+K works anywhere. */
export function isQuickSearchShortcut(event: ShortcutEvent, target: ShortcutTarget) {
  if (event.defaultPrevented || event.altKey) return false;
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") return true;
  return event.key === "/" && !event.ctrlKey && !event.metaKey && !isEditable(target);
}

export function clientHref(id: string) {
  return "/clients/" + encodeURIComponent(id);
}
