"use client";

import { useMemo } from "react";

import { useWorkspaceApp } from "@/components/workspace/app-state";
import { resolveModuleSwitches } from "@/lib/module-switches";

/** The signed-in clinic's module switches (missing keys count as on). */
export function useWorkspaceModules() {
  const { workspaceBootstrap } = useWorkspaceApp();
  const modules = workspaceBootstrap.context.modules;
  return useMemo(() => resolveModuleSwitches(modules), [modules]);
}
