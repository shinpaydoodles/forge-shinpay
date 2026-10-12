import fs from "node:fs/promises";
import { getForgeConfig } from "../config/forge.js";
import { boilerplates } from "./registry.js";
import { parseManifest, type BoilerplateManifest } from "./manifest.js";
import { containedPath } from "../utils/files.js";
import { ForgeError } from "../utils/errors.js";

export interface LoadedTemplate {
  manifest: BoilerplateManifest;
  root: string;
}
export async function loadRegistry(): Promise<Map<string, LoadedTemplate>> {
  const result = new Map<string, LoadedTemplate>();
  for (const entry of boilerplates) {
    const root = await containedPath(
      getForgeConfig().builtinBoilerplatesRoot,
      entry.path,
    );
    const file = await containedPath(root, "template.json");
    const manifest = parseManifest(await fs.readFile(file, "utf8"));
    if (manifest.id !== entry.id)
      throw new ForgeError(
        "Registry and manifest identifiers disagree.",
        "MANIFEST_INVALID",
      );
    result.set(entry.id, { manifest, root });
  }
  // Validate even unselected prerequisite references before exposing the catalog.
  resolveTemplates([...result.keys()], result, false);
  return result;
}
export function resolveTemplates(
  ids: string[],
  registry: Map<string, LoadedTemplate>,
  checkConflicts = true,
): LoadedTemplate[] {
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const result: LoadedTemplate[] = [];
  function visit(id: string) {
    if (visiting.has(id))
      throw new ForgeError(
        `Circular prerequisite involving ${id}.`,
        "MANIFEST_INVALID",
      );
    if (visited.has(id)) return;
    const item = registry.get(id);
    if (!item)
      throw new ForgeError(
        `Unknown feature: ${id}. Use forge templates list.`,
        "MANIFEST_INVALID",
      );
    visiting.add(id);
    for (const requirement of item.manifest.requires ?? []) visit(requirement);
    for (const conflict of item.manifest.conflicts ?? [])
      if (!registry.has(conflict))
        throw new ForgeError(
          `Unknown conflict ID: ${conflict}.`,
          "MANIFEST_INVALID",
        );
    visiting.delete(id);
    visited.add(id);
    result.push(item);
  }
  ids.forEach(visit);
  if (checkConflicts)
    for (const { manifest } of result)
      for (const conflict of manifest.conflicts ?? []) {
        if (visited.has(conflict))
          throw new ForgeError(
            `${manifest.id} conflicts with ${conflict}.`,
            "COMPATIBILITY_ERROR",
          );
      }
  return result;
}
