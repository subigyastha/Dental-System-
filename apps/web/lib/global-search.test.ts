import assert from "node:assert/strict";
import test from "node:test";
import { clientHref, globalClientSearchPath, isQuickSearchShortcut, shouldSearchClients } from "./global-search";

const key = (value: string, extra: Partial<{ ctrlKey: boolean; metaKey: boolean; altKey: boolean; defaultPrevented: boolean }> = {}) =>
  ({ key: value, ctrlKey: false, metaKey: false, altKey: false, ...extra });

test("global search uses the existing tenant-scoped client directory endpoint with a small limit", () => {
  assert.equal(globalClientSearchPath("  Ram & Sita "), "/v1/clients?limit=8&query=Ram+%26+Sita");
  assert.equal(shouldSearchClients(" a "), false); assert.equal(shouldSearchClients("98"), true);
  assert.equal(clientHref("a/b"), "/clients/a%2Fb");
});

test("'/' focuses search only outside text fields; Ctrl+K and Cmd+K work anywhere", () => {
  assert.equal(isQuickSearchShortcut(key("/"), { tagName: "BODY" }), true);
  assert.equal(isQuickSearchShortcut(key("/"), { tagName: "INPUT" }), false);
  assert.equal(isQuickSearchShortcut(key("/"), { tagName: "TEXTAREA" }), false);
  assert.equal(isQuickSearchShortcut(key("/"), { tagName: "DIV", isContentEditable: true }), false);
  assert.equal(isQuickSearchShortcut(key("k", { ctrlKey: true }), { tagName: "INPUT" }), true);
  assert.equal(isQuickSearchShortcut(key("K", { metaKey: true }), null), true);
  assert.equal(isQuickSearchShortcut(key("k"), null), false);
  assert.equal(isQuickSearchShortcut(key("k", { ctrlKey: true, altKey: true }), null), false);
  assert.equal(isQuickSearchShortcut(key("/", { defaultPrevented: true }), null), false);
});
