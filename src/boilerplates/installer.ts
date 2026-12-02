import fs from "node:fs/promises";
import path from "node:path";
import { constants } from "node:fs";
import {
  createInstallPlan,
  dependencyGroups,
  hash,
  needsRepair,
  type InstallPlan,
} from "./plan.js";
import { packageSpec } from "./manifest.js";
import type { Boilerplate } from "./registry.js";
import { readProjectState, writeProjectState } from "../project/state.js";
import { containedPath, readJson, statOrNull } from "../utils/files.js";
import { ForgeError } from "../utils/errors.js";
import { checkCancellation } from "../utils/cancellation.js";
import {
  runProcess,
  verifyPackageManager,
  getDependencyInstallCommand,
  inspectPackageManager,
  isYarnClassic,
  type Runner,
} from "../project/package-manager.js";

export interface ApplyOptions {
  repair?: boolean;
  keepExisting?: boolean;
  runner?: Runner;
  verifyManager?: boolean;
}
export async function applyInstallPlan(
  plan: InstallPlan,
  options: ApplyOptions = {},
): Promise<void> {
  if (plan.warnings.length)
    throw new ForgeError(plan.warnings.join(" "), "DEPENDENCY_ERROR");
  if (
    !options.keepExisting && !options.repair &&
    plan.features.some((f) =>
      f.files.some((file) => file.action === "conflict"),
    )
  ) {
    throw new ForgeError(
      "Existing files differ from templates. Review the plan and use --keep-existing to preserve them, or cancel.",
      "FILE_CONFLICT",
    );
  }
  const featuresToUpdate = options.repair
    ? plan.features.filter(needsRepair)
    : plan.features;
  if (featuresToUpdate.every((f) => f.status === "installed")) return;
  const runner = options.runner ?? runProcess;
  const lockPath = await containedPath(plan.root, ".forge-install.lock");
  let lock;
  try {
    lock = await fs.open(lockPath, "wx");
  } catch (cause) {
    throw new ForgeError(
      "Another or interrupted Forge installation exists. Inspect .forge-install.lock and its listed files; remove the lock only after confirming no Forge process is running.",
      "INSTALLATION_LOCKED",
      { cause },
    );
  }
  const created: Array<{ file: string; hash: string }> = [];
  const directories: string[] = [];
  let completed = false;
  let rollbackFailed = false;
  let preflightComplete = false;
  let dependencyInstallAttempted = false;
  try {
    await lock.writeFile(
      JSON.stringify(
        {
          version: 1,
          features: plan.features.map((f) => f.id),
          startedAt: new Date().toISOString(),
          creates: plan.features.flatMap((f) =>
            f.files
              .filter((file) => file.action === "create")
              .map((file) => ({ path: file.relative, hash: file.hash })),
          ),
        },
        null,
        2,
      ),
    );
    await lock.sync();
    // Recheck the entire plan before the first external installation or managed write.
    const statePath = await containedPath(plan.root, ".forge.json");
    const previousState = (await statOrNull(statePath))
      ? await fs.readFile(statePath)
      : null;
    const packagePath = await containedPath(plan.root, "package.json");
    if (
      plan.stateHash !== (previousState ? hash(previousState) : null) ||
      !(await statOrNull(packagePath)) ||
      plan.packageHash !== hash(await fs.readFile(packagePath))
    ) {
      throw new ForgeError(
        "Project metadata changed after preflight. Run the command again.",
        "STALE_PLAN",
      );
    }
    const state = await readProjectState(plan.root);
    const { manager, warnings } = await inspectPackageManager(
      plan.root,
      plan.explicitManager,
    );
    if (manager !== plan.manager || warnings.length) {
      throw new ForgeError(
        [`Package-manager evidence changed after preflight (planned ${plan.manager}, selected ${manager}).`, ...warnings, "Run the command again."].join(" "),
        "STALE_PLAN",
      );
    }
    for (const feature of plan.features)
      for (const file of feature.files) {
        const target = await containedPath(plan.root, file.relative);
        if (hash(await fs.readFile(file.source)) !== file.hash)
          throw new ForgeError(
            "Template changed since preflight. Run the command again.",
            "STALE_PLAN",
          );
        const exists = await statOrNull(target);
        if (file.action === "create" && exists)
          throw new ForgeError(
            "A destination appeared after preflight. Run the command again.",
            "STALE_PLAN",
          );
        if (file.action !== "create" && !exists)
          throw new ForgeError(
            "A destination disappeared after preflight. Run the command again.",
            "STALE_PLAN",
          );
        if (exists && hash(await fs.readFile(target)) !== file.existingHash)
          throw new ForgeError(
            "A file changed after preflight. Run the command again.",
            "STALE_PLAN",
          );
        if (file.action !== "create") continue;
        let writable = path.dirname(target);
        while (!(await statOrNull(writable))) writable = path.dirname(writable);
        await fs.access(writable, constants.W_OK);
      }
    preflightComplete = true;
    if (plan.commands.length) {
      if (plan.manager !== "yarn" && options.verifyManager !== false)
        await verifyPackageManager(plan.manager, plan.root, runner);
      const classic = await isYarnClassic(plan.manager, plan.root, runner);
      for (const [dev, specs] of [
        [false, plan.dependencies],
        [true, plan.devDependencies],
      ] as const)
        if (specs.length) {
          const command = getDependencyInstallCommand(
            plan.manager,
            specs,
            dev,
            classic,
          );
          dependencyInstallAttempted = true;
          await runner(command.command, command.args, plan.root);
        }
    }
    const pkg = await readJson(path.join(plan.root, "package.json"));
    const groups = dependencyGroups(pkg ?? {});
    const dependencies = { ...groups.devDependencies, ...groups.dependencies };
    if (
      [...plan.dependencies, ...plan.devDependencies].some(
        (spec) => !dependencies[packageSpec(spec).name],
      )
    ) {
      throw new ForgeError(
        "Package manager did not record all requested dependencies.",
        "DEPENDENCY_ERROR",
      );
    }
    for (const feature of plan.features)
      for (const file of feature.files) {
        checkCancellation();
        if (file.action !== "create") continue;
        const target = await containedPath(plan.root, file.relative);
        if (created.some((entry) => entry.file === target)) continue;
        let parent = path.dirname(target);
        const missing: string[] = [];
        while (parent !== plan.root && !(await statOrNull(parent))) {
          missing.unshift(parent);
          parent = path.dirname(parent);
        }
        for (const dir of missing) {
          await fs.mkdir(dir);
          directories.push(dir);
        }
        await fs.copyFile(file.source, target, constants.COPYFILE_EXCL);
        created.push({ file: target, hash: file.hash });
      }
    // Never overwrite state changed by another actor during dependency installation.
    const currentState = (await statOrNull(statePath))
      ? await fs.readFile(statePath)
      : null;
    if (previousState?.toString() !== currentState?.toString())
      throw new ForgeError(
        "Forge state changed during installation. Retry after reviewing the other operation.",
        "STALE_PLAN",
      );
    state.packageManager = plan.manager;
    state.features ??= {};
    for (const feature of featuresToUpdate) {
      if (!state.installed.includes(feature.id))
        state.installed.push(feature.id);
      const previous = state.features[feature.id];
      state.features[feature.id] = {
        version: feature.version,
        installedAt: previous?.installedAt ?? new Date().toISOString(),
        files: {
          ...previous?.files,
          ...Object.fromEntries(
            feature.files
              .filter((f) => f.action === "create" || f.action === "same")
              .map((f) => [f.relative, f.hash]),
          ),
        },
      };
    }
    checkCancellation();
    await writeProjectState(plan.root, state);
    completed = true;
  } catch (cause) {
    if (!preflightComplete) throw cause;
    for (const entry of created.reverse()) {
      try {
        if (hash(await fs.readFile(entry.file)) === entry.hash)
          await fs.unlink(entry.file);
        else rollbackFailed = true;
      } catch {
        rollbackFailed = true;
      }
    }
    for (const dir of directories.reverse()) {
      try {
        await fs.rmdir(dir);
      } catch {
        /* Retain nonempty directories. */
      }
    }
    const fileRecovery = rollbackFailed
      ? "Forge could not remove every new feature file. Review the paths listed in .forge-install.lock."
      : created.length
        ? "Forge removed the feature files it created."
        : "Forge created no feature files.";
    const dependencyRecovery = dependencyInstallAttempted
      ? `${plan.manager} may have changed package.json, lockfiles, or installed dependencies. Inspect those changes before retrying.`
      : "Forge did not attempt a dependency install.";
    throw new ForgeError(
      `Installation failed. ${fileRecovery} Forge did not update .forge.json. ${dependencyRecovery}`,
      "INSTALLATION_FAILED",
      { cause },
    );
  } finally {
    await lock.close();
    if (completed || !rollbackFailed) await fs.unlink(lockPath);
  }
}
export async function installBoilerplate(
  boilerplate: Boilerplate,
  projectRoot = process.cwd(),
) {
  const plan = await createInstallPlan([boilerplate.id], projectRoot);
  await applyInstallPlan(plan);
}
