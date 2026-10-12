import path from "node:path";
import {
  runProcess,
  getProjectInstallCommand,
  isYarnClassic,
  type PackageManager,
  type Runner,
} from "../project/package-manager.js";

export function getCreateCommand(
  manager: PackageManager,
  name: string,
  template: "react-ts" | "react",
) {
  return {
    command: manager,
    args: [
      "create",
      manager === "npm" ? "vite@latest" : "vite",
      ...(manager === "npm" ? ["--yes"] : []),
      name,
      ...(manager === "npm" ? ["--"] : []),
      "--template",
      template,
      "--no-interactive",
      "--no-install",
    ],
  };
}
export async function generateReactProject(
  name: string,
  template: "react-ts" | "react",
  manager: PackageManager,
  parent = process.cwd(),
  runner: Runner = runProcess,
) {
  console.log("Creating React + Vite project...");
  const create = getCreateCommand(manager, name, template);
  await runner(create.command, create.args, parent);
  const root = path.resolve(parent, name);
  const classic =
    manager === "yarn" && runner === runProcess
      ? await isYarnClassic(root)
      : false;
  const install = getProjectInstallCommand(manager, classic);
  console.log(`Installing project dependencies with ${manager}...`);
  await runner(install.command, install.args, root);
}
