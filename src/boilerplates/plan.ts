import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { subset, validRange } from "semver";
import {
  containedPath,
  readJson,
  statOrNull,
  validateManagedDestination,
} from "../utils/files.js";
import { ForgeError } from "../utils/errors.js";
import { readProjectState } from "../project/state.js";
import { detectProject } from "../project/detector.js";
import { getProjectStackId } from "./compatibility.js";
import {
  inspectPackageManager,
  getDependencyInstallCommand,
  type PackageManager,
} from "../project/package-manager.js";
import {
  loadRegistry,
  resolveTemplates,
  type LoadedTemplate,
} from "./loader.js";
import { packageSpec } from "./manifest.js";

export const hash = (content: Buffer | string) =>
  createHash("sha256").update(content).digest("hex");
export interface PlannedFile {
  source: string;
  relative: string;
  hash: string;
  existingHash?: string;
  action: "create" | "same" | "customized" | "conflict";
}
export interface PlannedFeature {
  id: string;
  version: string;
  status: "installed" | "partial" | "untracked" | "new";
  files: PlannedFile[];
  missingDependencies: string[];
}
export function needsRepair(feature: PlannedFeature): boolean {
  return feature.missingDependencies.length > 0 ||
    feature.files.some((file) => file.action === "create");
}
export interface InstallPlan {
  root: string;
  requested: string[];
  manager: PackageManager;
  explicitManager?: PackageManager;
  warnings: string[];
  features: PlannedFeature[];
  dependencies: string[];
  devDependencies: string[];
  packageHash: string;
  stateHash: string | null;
  commands: ReturnType<typeof getDependencyInstallCommand>[];
}
export async function templateFiles(
  template: LoadedTemplate,
  projectRoot: string,
): Promise<PlannedFile[]> {
  const files: PlannedFile[] = [];
  async function walk(sourceRelative: string, destinationRelative: string) {
    validateManagedDestination(destinationRelative);
    const source = await containedPath(template.root, sourceRelative);
    const destination = await containedPath(projectRoot, destinationRelative);
    const stats = await statOrNull(source);
    if (!stats)
      throw new ForgeError(
        `Missing template source for ${template.manifest.id}.`,
        "SOURCE_NOT_FOUND",
      );
    if (stats.isDirectory()) {
      for (const name of (await fs.readdir(source)).sort())
        await walk(
          `${sourceRelative}/${name}`,
          `${destinationRelative}/${name}`,
        );
      return;
    }
    if (!stats.isFile())
      throw new ForgeError(
        "Template source must be a regular file.",
        "UNSAFE_PATH",
      );
    const existing = await statOrNull(destination);
    if (existing && !existing.isFile())
      throw new ForgeError(
        `Destination is not a regular file: ${destinationRelative}`,
        "FILE_CONFLICT",
      );
    const sourceHash = hash(await fs.readFile(source));
    const existingHash = existing
      ? hash(await fs.readFile(destination))
      : undefined;
    files.push({
      source,
      relative: path
        .relative(projectRoot, destination)
        .split(path.sep)
        .join("/"),
      hash: sourceHash,
      existingHash,
      action: !existing
        ? "create"
        : existingHash === sourceHash
          ? "same"
          : "conflict",
    });
  }
  for (const entry of template.manifest.files)
    await walk(entry.source, entry.destination);
  return files;
}
export function dependencyGroups(pkg: Record<string, unknown>): {
  dependencies: Record<string, string>;
  devDependencies: Record<string, string>;
} {
  const result = { dependencies: {}, devDependencies: {} } as {
    dependencies: Record<string, string>;
    devDependencies: Record<string, string>;
  };
  for (const key of ["dependencies", "devDependencies"] as const) {
    const group = pkg[key];
    if (group === undefined) continue;
    if (
      !group ||
      typeof group !== "object" ||
      Array.isArray(group) ||
      !Object.values(group).every((v) => typeof v === "string")
    )
      throw new ForgeError(
        `Invalid ${key} in package.json.`,
        "CONFIGURATION_ERROR",
      );
    result[key] = group as Record<string, string>;
  }
  return result;
}
export async function createInstallPlan(
  ids: string[],
  root = process.cwd(),
  explicit?: PackageManager,
  registry?: Map<string, LoadedTemplate>,
): Promise<InstallPlan> {
  root = path.resolve(root);
  const pkg = await readJson(await containedPath(root, "package.json"));
  if (!pkg)
    throw new ForgeError(
      "package.json is missing. Run Forge inside a supported project.",
      "PROJECT_ERROR",
    );
  const groups = dependencyGroups(pkg);
  const installed = { ...groups.devDependencies, ...groups.dependencies };
  const statePath = await containedPath(root, ".forge.json");
  const state = await readProjectState(root);
  const project = await detectProject(root);
  const stack = getProjectStackId(project);
  if (stack.startsWith("react-vite") && (!installed.react || !installed.vite)) {
    throw new ForgeError(
      "Saved React + Vite metadata disagrees with package.json: react and vite are required. Repair project dependencies or correct .forge.json before adding features.",
      "COMPATIBILITY_ERROR",
    );
  }
  const catalog = registry ?? (await loadRegistry());
  const ordered = resolveTemplates(ids, catalog);
  const selected = new Set([
    ...state.installed,
    ...ordered.map((t) => t.manifest.id),
  ]);
  const manager = await inspectPackageManager(root, explicit);
  const plan: InstallPlan = {
    root,
    requested: ids,
    manager: manager.manager,
    explicitManager: explicit,
    warnings: manager.warnings,
    features: [],
    dependencies: [],
    devDependencies: [],
    commands: [],
    packageHash: hash(await fs.readFile(path.join(root, "package.json"))),
    stateHash: (await statOrNull(statePath))
      ? hash(await fs.readFile(statePath))
      : null,
  };
  const destinations = new Map<string, string>();
  const desired = new Map<
    string,
    { spec: string; range: string; dev: boolean }
  >();
  for (const id of selected)
    for (const conflict of catalog.get(id)?.manifest.conflicts ?? [])
      if (selected.has(conflict))
        throw new ForgeError(
          `${id} conflicts with ${conflict}.`,
          "COMPATIBILITY_ERROR",
        );
  for (const template of ordered) {
    const m = template.manifest;
    if (!m.frameworks.includes(stack))
      throw new ForgeError(
        `${m.id} supports ${m.frameworks.join(", ")}; detected ${stack}.`,
        "COMPATIBILITY_ERROR",
      );
    const files = await templateFiles(template, root);
    for (const file of files) {
      const key = file.relative.toLowerCase();
      if (destinations.has(key) && destinations.get(key) !== file.hash)
        throw new ForgeError(
          `Features write different content to ${file.relative}.`,
          "FILE_CONFLICT",
        );
      destinations.set(key, file.hash);
      if (file.action === "conflict" && state.installed.includes(m.id))
        file.action = "customized";
    }
    const missing: string[] = [];
    for (const [dev, specs] of [
      [false, m.dependencies ?? []],
      [true, m.devDependencies ?? []],
    ] as const)
      for (const spec of specs) {
        const { name, range } = packageSpec(spec);
        const previous = desired.get(name);
        if (previous && previous.range !== range)
          throw new ForgeError(
            `Features require different ranges for ${name}; align manifest ranges.`,
            "COMPATIBILITY_ERROR",
          );
        desired.set(name, {
          spec,
          range,
          dev: previous ? previous.dev && dev : dev,
        });
        if (installed[name]) {
          if (
            range !== "*" &&
            (!validRange(installed[name]) || !subset(installed[name], range))
          )
            throw new ForgeError(
              `Existing ${name} does not satisfy ${range}. Resolve its version before installing.`,
              "COMPATIBILITY_ERROR",
            );
        } else missing.push(name);
      }
    const complete =
      !missing.length &&
      files.every((f) => f.action !== "create" && f.action !== "conflict");
    const evidence =
      state.installed.includes(m.id) ||
      files.some((f) => f.action !== "create") ||
      (m.dependencies ?? []).some((d) => installed[packageSpec(d).name]);
    plan.features.push({
      id: m.id,
      version: m.version ?? "1.0.0",
      status:
        state.installed.includes(m.id) && complete
          ? "installed"
          : complete
            ? "untracked"
            : evidence
              ? "partial"
              : "new",
      files,
      missingDependencies: missing,
    });
  }
  for (const [name, item] of desired)
    if (!installed[name])
      (item.dev ? plan.devDependencies : plan.dependencies).push(item.spec);
  if (plan.dependencies.length)
    plan.commands.push(
      getDependencyInstallCommand(plan.manager, plan.dependencies),
    );
  if (plan.devDependencies.length)
    plan.commands.push(
      getDependencyInstallCommand(plan.manager, plan.devDependencies, true),
    );
  return plan;
}
