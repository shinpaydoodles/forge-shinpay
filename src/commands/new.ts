import { Command } from "commander";
import { input, select, confirm, checkbox } from "@inquirer/prompts";
import fs from "node:fs/promises";
import path from "node:path";
import { generateReactProject } from "../generators/react.js";
import { generateExpoProject } from "../generators/expo.js";
import { configureTailwind, installTailwind } from "../setup/tailwind.js";
import { setProjectMetadata } from "../project/state.js";
import {
  isPackageManager,
  isYarnClassic,
  getProjectInstallCommand,
  inspectPackageManager,
  verifyPackageManager,
  runProcess,
  type PackageManager,
  type Runner,
} from "../project/package-manager.js";
import {
  inspectDestination,
  validateProjectName,
} from "../project/destination.js";
import { createInstallPlan } from "../boilerplates/plan.js";
import { applyInstallPlan } from "../boilerplates/installer.js";
import { loadRegistry, resolveTemplates } from "../boilerplates/loader.js";
import { ForgeError, safeMessage } from "../utils/errors.js";
import { statOrNull } from "../utils/files.js";
import { checkCancellation } from "../utils/cancellation.js";
import { header, requireInteractive } from "../utils/ui.js";
import { addFeatures } from "./add.js";
import { doctorCommand } from "./doctor.js";
import { projectTemplates } from "./templates.js";
import type { StackId } from "../config/stacks.js";

interface NewOptions {
  stack?: string;
  packageManager?: string;
  features?: string;
  tailwind?: boolean;
  yes?: boolean;
}
export async function scaffoldProject(
  name: string,
  stack: StackId,
  manager: PackageManager,
  features: string[],
  tailwind: boolean,
  parent = process.cwd(),
  runner: Runner = runProcess,
) {
  const initial = await inspectDestination(name, parent);
  if (initial.kind === "existing")
    throw new ForgeError(
      "Project already exists. Use forge add inside it.",
      "PROJECT_EXISTS",
    );
  if (!projectTemplates.some((t) => t.id === stack))
    throw new ForgeError("Unsupported project stack.", "PROJECT_ERROR");
  const registry = await loadRegistry();
  for (const item of resolveTemplates(features, registry))
    if (!item.manifest.frameworks.includes(stack))
      throw new ForgeError(
        `${item.manifest.id} is incompatible with ${stack}.`,
        "COMPATIBILITY_ERROR",
      );
  if (tailwind && stack === "expo-ts")
    throw new ForgeError(
      "Tailwind setup is supported for React + Vite only.",
      "COMPATIBILITY_ERROR",
    );
  await verifyPackageManager(manager, parent, runner);
  const staging = await fs.mkdtemp(path.join(parent, ".forge-create-"));
  const generated = path.join(staging, name);
  // pnpm's Windows junctions and command shims can contain absolute paths.
  const installAfterPublication = manager === "pnpm";
  async function installProject(root: string) {
    checkCancellation();
    const { warnings } = await inspectPackageManager(root, manager);
    if (warnings.length) throw new ForgeError(warnings.join(" "), "DEPENDENCY_ERROR");
    const classic = await isYarnClassic(manager, root, runner);
    if (manager === "yarn" && !classic)
      await fs.writeFile(path.join(root, ".yarnrc.yml"), "nodeLinker: node-modules\n", { flag: "wx" });
    const command = getProjectInstallCommand(manager, classic);
    console.log(`Installing project dependencies with ${manager}...`);
    await runner(command.command, command.args, root);
    if (tailwind) await installTailwind(root, manager, runner);
    if (features.length)
      await applyInstallPlan(await createInstallPlan(features, root, manager), { runner });
  }
  let removedDirectoryMode: number | undefined;
  try {
    if (stack === "expo-ts")
      await generateExpoProject(name, manager, staging, runner);
    else
      await generateReactProject(
        name,
        stack === "react-vite-ts" ? "react-ts" : "react",
        manager,
        staging,
        runner,
      );
    await setProjectMetadata(generated, stack, manager);
    if (tailwind) await configureTailwind(generated);
    if (!installAfterPublication) await installProject(generated);
    checkCancellation();
    const destination = await inspectDestination(name, parent);
    if (destination.kind !== initial.kind)
      throw new ForgeError(
        "Destination changed while creating the project. Generated files were retained for review.",
        "PROJECT_EXISTS",
      );
    if (destination.kind === "empty") {
      const { mode } = await fs.lstat(destination.root);
      await fs.rmdir(destination.root);
      removedDirectoryMode = mode;
    }
    checkCancellation();
    await fs.rename(generated, destination.root);
  } catch (cause) {
    let recovery = "";
    if (removedDirectoryMode !== undefined) {
      try {
        await fs.mkdir(initial.root, { mode: removedDirectoryMode });
        recovery = " Restored the empty destination directory.";
      } catch (error) {
        recovery = (error as NodeJS.ErrnoException).code === "EEXIST"
          ? " Another entry now occupies the destination. Forge left it in place."
          : ` Could not restore the empty destination at ${initial.root}: ${safeMessage(error)}.`;
      }
    }
    throw new ForgeError(
      `Project creation failed.${recovery} Inspect the staging directory at ${staging} before retrying.`,
      "PROJECT_ERROR",
      { cause },
    );
  }
  try {
    await fs.rmdir(staging);
  } catch (error) {
    console.warn(`[WARN] Project published at ${initial.root}. Could not remove staging directory ${staging}: ${safeMessage(error)}`);
  }
  if (installAfterPublication) {
    try {
      await installProject(initial.root);
    } catch (cause) {
      throw new ForgeError(
        `Project published at ${initial.root}, but setup is incomplete. Review package.json, the lockfile, and .forge.json in that directory before resuming setup. Run forge doctor there for diagnostics.`,
        "PROJECT_SETUP_INCOMPLETE",
        { cause },
      );
    }
  }
  return initial.root;
}
export async function createProject(
  name: string | undefined,
  options: NewOptions = {},
) {
  header("Create a project");
  while (true) {
    if (!name) {
      requireInteractive();
      name = await input({
        message: "Project name:",
        validate: validateProjectName,
      });
    }
    const destination = await inspectDestination(name);
    if (destination.kind !== "existing") break;
    const forgeProject = await statOrNull(path.join(destination.root, ".forge.json"));
    const packageProject = await statOrNull(path.join(destination.root, "package.json"));
    const label = forgeProject ? "Forge project" : packageProject ? "Existing project" : "Nonempty directory";
    const existing = `${label} at ${destination.root}.`;
    if (!process.stdin.isTTY || options.yes)
      throw new ForgeError(
        `${existing} Choose another project name.`,
        "PROJECT_EXISTS",
      );
    console.log(existing);
    const action = await select({
      message: "What would you like to do?",
      choices: [
        ...(forgeProject || packageProject ? [
          { name: "Add features to this project", value: "add" },
          { name: "Inspect project configuration", value: "inspect" },
        ] : []),
        { name: "Choose another project name", value: "rename" },
        { name: "Cancel", value: "cancel" },
      ],
    });
    if (action === "add") {
      await addFeatures([], {}, destination.root);
      return;
    }
    if (action === "inspect") {
      await doctorCommand({}, destination.root);
      return;
    }
    if (action === "cancel") {
      console.log("Creation cancelled.");
      return;
    }
    name = undefined;
  }
  let stack = options.stack;
  if (!stack) {
    if (options.yes) stack = "react-vite-ts";
    else {
      requireInteractive();
      stack = await select({
        message: "Choose your stack:",
        choices: projectTemplates.map((t) => ({ name: t.name, value: t.id })),
      });
    }
  }
  if (!projectTemplates.some((t) => t.id === stack))
    throw new ForgeError(
      "Unsupported stack. Use forge templates list.",
      "INPUT_ERROR",
    );
  let manager = options.packageManager;
  if (!manager) {
    if (options.yes) manager = "npm";
    else {
      requireInteractive();
      manager = await select({
        message: "Package manager:",
        choices: ["npm", "pnpm", "yarn", "bun"].map((value) => ({
          name: value,
          value,
        })),
      });
    }
  }
  if (!isPackageManager(manager))
    throw new ForgeError("Choose npm, pnpm, yarn or bun.", "INPUT_ERROR");
  let tailwind = options.tailwind;
  if (tailwind === undefined)
    tailwind =
      options.yes || stack === "expo-ts"
        ? false
        : await confirm({ message: "Configure Tailwind CSS?", default: true });
  let features = options.features
    ?.split(",")
    .map((id) => id.trim())
    .filter(Boolean);
  const registry = await loadRegistry();
  if (!features) {
    if (options.yes || stack !== "react-vite-ts") features = [];
    else
      features = await checkbox({
        message: "Optional features:",
        choices: [...registry.values()]
          .filter((t) => t.manifest.frameworks.includes(stack))
          .map((t) => ({ name: t.manifest.name, value: t.manifest.id })),
      });
  }
  const ordered = resolveTemplates(features, registry);
  for (const item of ordered)
    if (!item.manifest.frameworks.includes(stack))
      throw new ForgeError(
        `${item.manifest.id} is incompatible with ${stack}.`,
        "COMPATIBILITY_ERROR",
      );
  const destination = await inspectDestination(name);
  console.log(
    `\nName: ${name}\nStack: ${stack}\nPackage manager: ${manager}\nTailwind: ${tailwind ? "Yes" : "No"}\nFeatures: ${ordered.map((t) => t.manifest.id).join(", ") || "None"}`,
  );
  if (destination.kind === "empty")
    console.log(
      "The existing empty directory will receive the generated project.",
    );
  if (!options.yes) {
    requireInteractive();
    if (!(await confirm({ message: "Create this project?", default: false }))) {
      console.log("Creation cancelled.");
      return;
    }
  }
  await scaffoldProject(name, stack as StackId, manager, features, tailwind);
  console.log(
    `\nProject created successfully.\n\n  cd ${name}\n  ${manager} run ${stack === "expo-ts" ? "start" : "dev"}\n\nRun forge doctor to check feature setup.`,
  );
}
export const newCommand = new Command("new")
  .description("Create a supported project without overwriting existing data")
  .argument("[name]", "Project directory name")
  .option("--stack <stack>", "react-vite-ts, react-vite-js or expo-ts")
  .option("--package-manager <manager>", "npm, pnpm, yarn or bun")
  .option("--features <ids>", "Comma-separated feature IDs")
  .option("--tailwind", "Configure Tailwind for React + Vite")
  .option("--no-tailwind", "Skip Tailwind")
  .option(
    "-y, --yes",
    "Accept summary; default to React + Vite + TypeScript, npm, no optional features",
  )
  .action(createProject);
