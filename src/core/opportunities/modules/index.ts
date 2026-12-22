import type { ModuleDef } from "../module";
import type { ModuleId } from "../types";
import { engineeringAreas, expansion } from "./expansion";
import { isEngineering } from "../edition";
import { engineeringFrameworks, sponsors } from "./sponsors";
import { engineeringSuppliers, suppliers } from "./suppliers";
import { tenders } from "./tenders";

export const MODULES: Record<ModuleId, ModuleDef<Record<string, unknown>>> = {
  tenders: tenders as unknown as ModuleDef<Record<string, unknown>>,
  sponsors: sponsors as unknown as ModuleDef<Record<string, unknown>>,
  suppliers: suppliers as unknown as ModuleDef<Record<string, unknown>>,
  expansion: expansion as unknown as ModuleDef<Record<string, unknown>>,
};

/** Modules whose questions differ in the engineering edition. Stored data is the same. */
const ENGINEERING: Partial<typeof MODULES> = {
  sponsors: engineeringFrameworks as unknown as ModuleDef<Record<string, unknown>>,
  suppliers: engineeringSuppliers as unknown as ModuleDef<Record<string, unknown>>,
  expansion: engineeringAreas as unknown as ModuleDef<Record<string, unknown>>,
};

export function moduleDef(id: ModuleId): ModuleDef<Record<string, unknown>> {
  return (isEngineering() && ENGINEERING[id]) || MODULES[id];
}

export function statusLabel(id: ModuleId, status: string | null | undefined): string {
  if (!status) return "Not saved";
  return moduleDef(id).statuses.find((s) => s.id === status)?.label ?? status;
}
