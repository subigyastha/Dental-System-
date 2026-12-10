"use client";

import { useState } from "react";

import { Button, Panel } from "@/components/ui";
import { Field, inputClassName } from "@/components/workspace/elements";
import { ApiRequestError, apiFetchJson } from "@/lib/api-client";
import type { ModuleKey } from "@/lib/module-switches";

type ClinicModules = {
  organizationId: string;
  modules: Array<{ key: ModuleKey; enabled: boolean; overridden: boolean }>;
};

const moduleLabels: Record<ModuleKey, string> = {
  finance: "Finance",
  inventory: "Inventory",
  archive: "Archive center",
  my_schedule: "My schedule",
  access_matrix: "Access-roles matrix",
  booking_requests: "Booking requests",
  automation: "Automation",
};

function errorText(error: unknown, fallback: string) {
  if (error instanceof ApiRequestError && error.status === 404) return "No clinic with that organization ID.";
  if (error instanceof ApiRequestError && error.status === 403) return "Platform permission denied.";
  return error instanceof Error ? error.message : fallback;
}

/**
 * Per-clinic module switches. Turning a module off hides its screens and
 * makes the API refuse its calls for that clinic only; turning it back on
 * restores them, since no data is removed.
 */
export function ClinicModulesPanel() {
  const [organizationId, setOrganizationId] = useState("");
  const [reason, setReason] = useState("");
  const [clinic, setClinic] = useState<ClinicModules | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const id = organizationId.trim();
  const path = `/platform/organizations/${encodeURIComponent(id)}/modules`;

  async function load() {
    setError(null);
    setBusy("load");
    try {
      setClinic(await apiFetchJson<ClinicModules>(path, { cache: "no-store" }));
    } catch (loadError) {
      setClinic(null);
      setError(errorText(loadError, "Could not load clinic modules."));
    } finally {
      setBusy(null);
    }
  }

  async function toggle(key: ModuleKey, enabled: boolean) {
    setError(null);
    setBusy(key);
    try {
      await apiFetchJson(`/platform/features/${encodeURIComponent(key)}/organizations/${encodeURIComponent(id)}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ enabled, reason: reason.trim() }),
      });
      setClinic(await apiFetchJson<ClinicModules>(path, { cache: "no-store" }));
    } catch (toggleError) {
      setError(errorText(toggleError, "Could not change the module."));
    } finally {
      setBusy(null);
    }
  }

  async function applyCoreOnly() {
    setError(null);
    setBusy("core-only");
    try {
      setClinic(await apiFetchJson<ClinicModules>(`${path}/core-only`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ reason: reason.trim() }),
      }));
    } catch (presetError) {
      setError(errorText(presetError, "Could not apply the core-only preset."));
    } finally {
      setBusy(null);
    }
  }

  const loaded = clinic?.organizationId === id ? clinic : null;
  const hasReason = Boolean(reason.trim());

  return (
    <Panel className="mt-6" title="Clinic modules">
      <div className="border-b border-[var(--border)] px-4 py-3 text-sm text-[var(--text-muted)]">
        Turn modules on or off for one clinic. Off hides the screens and the API refuses their calls; on restores them. New production clinics get the core-only preset.
      </div>
      <form
        className="grid gap-3 px-4 py-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end"
        onSubmit={(event) => {
          event.preventDefault();
          void load();
        }}
      >
        <Field label="Organization ID">
          <input className={inputClassName} onChange={(event) => setOrganizationId(event.target.value)} required value={organizationId} />
        </Field>
        <Field label="Reason (required to change)">
          <input className={inputClassName} onChange={(event) => setReason(event.target.value)} value={reason} />
        </Field>
        <Button disabled={!id} loading={busy === "load"} loadingLabel="Loading..." type="submit" variant="secondary">
          Load clinic
        </Button>
      </form>
      {error ? <p className="px-4 pb-3 text-sm text-[var(--color-danger)]" role="alert">{error}</p> : null}
      {loaded ? (
        <>
          <div className="divide-y divide-[var(--border)] border-t border-[var(--border)]">
            {loaded.modules.map((module) => (
              <label className="flex items-center justify-between gap-3 px-4 py-3 text-sm" key={module.key}>
                <span>
                  <span className="font-medium text-[var(--foreground)]">{moduleLabels[module.key]}</span>
                  <span className="ml-2 font-mono text-xs text-[var(--text-muted)]">{module.key}</span>
                  {module.overridden ? <span className="ml-2 text-xs text-[var(--text-muted)]">clinic setting</span> : null}
                </span>
                <input
                  aria-label={`${moduleLabels[module.key]} ${module.enabled ? "on" : "off"}`}
                  checked={module.enabled}
                  disabled={!hasReason || busy !== null}
                  onChange={(event) => void toggle(module.key, event.target.checked)}
                  type="checkbox"
                />
              </label>
            ))}
          </div>
          <div className="flex justify-end border-t border-[var(--border)] px-4 py-3">
            <Button disabled={!hasReason || busy !== null} loading={busy === "core-only"} loadingLabel="Applying..." onClick={() => void applyCoreOnly()} variant="ghost">
              Apply core-only preset
            </Button>
          </div>
        </>
      ) : null}
    </Panel>
  );
}
