import path from "node:path";
import { execa } from "execa";
import { parse } from "semver";
import { readJson, statOrNull } from "../utils/files.js";
import { ForgeError } from "../utils/errors.js";
import {
  cancellationSignal,
  checkCancellation,
} from "../utils/cancellation.js";

export type PackageManager = "npm" | "pnpm" | "yarn" | "bun";
export function isPackageManager(value: unknown): value is PackageManager {
  return (
    value === "npm" || value === "pnpm" || value === "yarn" || value === "bun"
  );
}
export interface ProcessCommand {
  command: string;
  args: string[];
}
export type Runner = (
  command: string,
  args: string[],
  cwd: string,
) => Promise<string | void>;
export const runProcess: Runner = async (command, args, cwd) => {
  try {
    checkCancellation();
    const result = await execa(command, args, {
      cwd,
      stdio: "pipe",
      shell: false,
      env: { YARN_ENABLE_SCRIPTS: "false" },
      cancelSignal: cancellationSignal,
    });
    return result.stdout;
  } catch (cause) {
    const code = (cause as { exitCode?: number }).exitCode;
    throw new ForgeError(
      `${command} failed${code ? ` (exit ${code})` : ""}. Check network access, package compatibility and manager availability. Dependency files may have changed; inspect package.json and the lockfile before retrying.`,
      "DEPENDENCY_ERROR",
      { cause },
    );
  }
};
export async function verifyPackageManager(
  manager: PackageManager,
  cwd: string,
  runner: Runner = runProcess,
) {
  try {
    return await runner(manager, ["--version"], cwd);
  } catch (cause) {
    throw new ForgeError(
      `${manager} is unavailable. Install or enable ${manager}, then retry.`,
      "DEPENDENCY_ERROR",
      { cause },
    );
  }
}
// Modern Yarn uses the environment flag; Yarn Classic also needs --ignore-scripts.
export function getDependencyInstallCommand(
  manager: PackageManager,
  dependencies: string[],
  dev = false,
  yarnClassic = false,
): ProcessCommand {
  return {
    command: manager,
    args: [
      manager === "npm" ? "install" : "add",
      ...(dev
        ? [manager === "npm" || manager === "pnpm" ? "--save-dev" : "--dev"]
        : []),
      ...(manager !== "yarn" || yarnClassic ? ["--ignore-scripts"] : []),
      ...dependencies,
    ],
  };
}
export function getProjectInstallCommand(
  manager: PackageManager,
  yarnClassic = false,
): ProcessCommand {
  return {
    command: manager,
    args: [
      "install",
      ...(manager !== "yarn" || yarnClassic ? ["--ignore-scripts"] : []),
    ],
  };
}
export async function isYarnClassic(
  manager: PackageManager,
  root: string,
  runner: Runner = runProcess,
): Promise<boolean> {
  if (manager !== "yarn") return false;
  const output = await verifyPackageManager(manager, root, runner);
  const version = typeof output === "string" ? parse(output.trim()) : null;
  if (!version || version.major < 1)
    throw new ForgeError("Could not determine the Yarn version.", "DEPENDENCY_ERROR");
  return version.major === 1;
}
export const lockfiles: Record<string, PackageManager> = {
  "package-lock.json": "npm",
  "npm-shrinkwrap.json": "npm",
  "pnpm-lock.yaml": "pnpm",
  "yarn.lock": "yarn",
  "bun.lock": "bun",
  "bun.lockb": "bun",
};
export async function inspectPackageManager(
  root: string,
  explicit?: PackageManager,
) {
  const state = await readJson(path.join(root, ".forge.json"));
  const pkg = await readJson(path.join(root, "package.json"));
  const recorded = state?.packageManager;
  if (recorded !== undefined && !isPackageManager(recorded))
    throw new ForgeError(
      "Invalid packageManager in .forge.json.",
      "CONFIGURATION_ERROR",
    );
  const declared =
    typeof pkg?.packageManager === "string"
      ? pkg.packageManager.split("@")[0]
      : undefined;
  const found: PackageManager[] = [];
  for (const [file, manager] of Object.entries(lockfiles))
    if (await statOrNull(path.join(root, file))) found.push(manager);
  const distinct = [...new Set(found)];
  const manager =
    explicit ??
    recorded ??
    (isPackageManager(declared) ? declared : undefined) ??
    distinct[0] ??
    "npm";
  const warnings: string[] = [];
  if (distinct.length > 1)
    warnings.push(
      `Conflicting lockfiles: ${distinct.join(", ")}. Keep the lockfile for your chosen manager.`,
    );
  if (distinct.some((item) => item !== manager))
    warnings.push(
      `Selected ${manager} conflicts with an existing lockfile. Resolve this before installation.`,
    );
  if (declared && declared !== manager)
    warnings.push(
      `package.json declares ${declared}, but selection is ${manager}. Align project metadata.`,
    );
  if (recorded && explicit && recorded !== explicit)
    warnings.push(
      `Forge records ${recorded}; explicit selection is ${explicit}. Align project metadata.`,
    );
  return { manager, warnings };
}
export async function detectPackageManager(
  root: string,
): Promise<PackageManager> {
  return (await inspectPackageManager(root)).manager;
}
