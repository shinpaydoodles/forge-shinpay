import { Command } from "commander";
import { checkbox, confirm, select } from "@inquirer/prompts";
import { loadRegistry } from "../boilerplates/loader.js";
import { createInstallPlan, needsRepair, type InstallPlan } from "../boilerplates/plan.js";
import { applyInstallPlan } from "../boilerplates/installer.js";
import { detectProject } from "../project/detector.js";
import { getProjectStackId } from "../boilerplates/compatibility.js";
import {
  isPackageManager,
  type PackageManager,
} from "../project/package-manager.js";
import { ForgeError } from "../utils/errors.js";
import { header, requireInteractive } from "../utils/ui.js";
import { readProjectState } from "../project/state.js";

export interface AddOptions {
  yes?: boolean;
  dryRun?: boolean;
  repair?: boolean;
  verify?: boolean;
  keepExisting?: boolean;
  packageManager?: string;
}
export function printPlan(plan: InstallPlan, repair = false) {
  console.log(
    `Package manager: ${plan.manager}\nRequested: ${plan.requested.join(", ")}\nInstallation order: ${plan.features.map((f) => f.id).join(" -> ")}`,
  );
  for (const feature of plan.features) {
    console.log(`\n${feature.id}: ${feature.status}`);
    for (const file of feature.files) {
      const action = repair && file.action === "conflict" ? "preserve" : file.action;
      console.log(`  ${action.padEnd(10)} ${file.relative}`);
    }
    if (feature.missingDependencies.length)
      console.log(
        `  Missing packages: ${feature.missingDependencies.join(", ")}`,
      );
  }
  for (const command of plan.commands)
    console.log(`  ${command.command} ${command.args.join(" ")}`);
  if (plan.manager === "yarn" && plan.commands.length)
    console.log(
      "  Scripts disabled using YARN_ENABLE_SCRIPTS=false; Yarn 1 also receives --ignore-scripts.",
    );
  if (!plan.commands.length) console.log("No dependency installation needed.");
  for (const warning of plan.warnings) console.log(`[WARN] ${warning}`);
}
function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++)
      next[j] = Math.min(
        next[j - 1] + 1,
        row[j] + 1,
        row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    row = next;
  }
  return row[b.length];
}
export async function addFeatures(
  ids: string[] = [],
  options: AddOptions = {},
  root = process.cwd(),
) {
  header("Add features");
  let manager: PackageManager | undefined;
  if (options.packageManager) {
    if (!isPackageManager(options.packageManager))
      throw new ForgeError("Choose npm, pnpm, yarn or bun.", "INPUT_ERROR");
    manager = options.packageManager;
  }
  const registry = await loadRegistry();
  const state = await readProjectState(root);
  const projectStack = getProjectStackId(await detectProject(root));
  if (projectStack === "unknown")
    throw new ForgeError(
      "Forge could not identify this project. Run forge info or use a supported project directory.",
      "PROJECT_ERROR",
    );
  if (!ids.length) {
    requireInteractive();
    const stack = projectStack;
    ids = await checkbox({
      message: "Select features:",
      choices: [...registry.values()].map(({ manifest: m }) => ({
        name: `[${m.category ?? "feature"}] ${m.name}${state.installed.includes(m.id) ? " (tracked)" : ""}`,
        value: m.id,
        disabled: !m.frameworks.includes(stack)
          ? `Requires ${m.frameworks.join(", ")}`
          : false,
      })),
    });
    if (!ids.length) {
      console.log("No features selected.");
      return;
    }
  }
  for (const id of ids)
    if (!registry.has(id)) {
      const suggestions = [...registry.keys()]
        .filter((key) => distance(id.slice(0, 100), key) <= 3)
        .sort();
      throw new ForgeError(
        `Unknown feature. ${suggestions.length ? `Did you mean ${suggestions.join(", ")}?` : "Use forge templates list."}`,
        "UNKNOWN_TEMPLATE",
      );
    }
  console.log(`Project detected: ${projectStack}.`);
  let plan = await createInstallPlan(ids, root, manager, registry);
  printPlan(plan, options.repair);
  if (
    !options.verify && !options.repair && !options.dryRun &&
    plan.features.every((f) => f.status === "installed")
  ) {
    console.log("\nSelected features are already installed.");
    if (options.yes || !process.stdin.isTTY || !process.stdout.isTTY) return;
    const action = await select({
      message: "What would you like to do?",
      choices: [
        { name: "Skip", value: "skip" },
        { name: "Verify installation", value: "verify" },
        { name: "Repair installation", value: "repair" },
        { name: "Cancel", value: "cancel" },
      ],
    });
    if (action === "skip" || action === "cancel") return;
    options = { ...options, verify: action === "verify", repair: action === "repair" };
    plan = await createInstallPlan(ids, root, manager, registry);
    printPlan(plan, options.repair);
  }
  if (options.verify) {
    if (
      plan.warnings.length > 0 ||
      plan.features.some(
        (f) => f.status !== "installed" && f.status !== "untracked",
      )
    ) {
      process.exitCode = 1;
      console.log("Verification failed.");
    } else {
      console.log("Verification passed.");
    }
    return;
  }
  if (options.dryRun) {
    console.log("Dry run complete. No changes applied.");
    return;
  }
  if (plan.warnings.length)
    throw new ForgeError(plan.warnings.join(" "), "DEPENDENCY_ERROR");
  if (options.repair && !plan.features.some(needsRepair)) {
    console.log("\nSelected features have all required files and dependencies.");
    return;
  }
  if (
    plan.features.some((f) =>
      f.files.some((file) => file.action === "conflict"),
    ) &&
    !options.keepExisting && !options.repair
  ) {
    requireInteractive();
    const action = await select({
      message: "Existing files differ from templates. Choose an action:",
      choices: [
        { name: "Keep existing files and create missing files", value: "keep" },
        { name: "Cancel installation", value: "cancel" },
      ],
    });
    if (action === "cancel") {
      console.log("Installation cancelled.");
      return;
    }
    options.keepExisting = true;
  }
  if (!options.yes) {
    requireInteractive();
    if (
      !(await confirm({
        message: "Apply this installation plan?",
        default: false,
      }))
    ) {
      console.log("Installation cancelled.");
      return;
    }
  }
  await applyInstallPlan(plan, options);
  const files = plan.features.flatMap((feature) => feature.files);
  const created = new Set(files.filter((file) => file.action === "create").map((file) => file.relative));
  if (created.size)
    console.log(`${options.repair ? "Restored" : "Created"} ${created.size} feature ${created.size === 1 ? "file" : "files"}.`);
  if (files.some((file) => file.action === "customized" || file.action === "conflict"))
    console.log("Preserved customized files.");
  console.log(`Updated .forge.json. ${plan.requested.join(", ")} ${options.repair ? "repair" : "installation"} completed.`);
}
export const addCommand = new Command("add")
  .description("Install or safely repair add-on features")
  .argument("[features...]", "Feature IDs")
  .option(
    "--dry-run",
    "Show the plan without writes or package-manager execution",
  )
  .option(
    "--verify",
    "Check features without writes. Exit 1 for incomplete features or package-manager conflicts",
  )
  .option(
    "--repair",
    "Create missing files and install missing dependencies, preserving customized files",
  )
  .option("--keep-existing", "Explicitly keep conflicting existing files")
  .option(
    "--package-manager <manager>",
    "Explicit package manager (conflicting metadata blocks installation)",
  )
  .option("-y, --yes", "Accept the displayed installation plan")
  .action((ids: string[], options: AddOptions) => addFeatures(ids, options));
