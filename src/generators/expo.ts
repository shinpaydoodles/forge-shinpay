import {
  runProcess,
  type PackageManager,
  type Runner,
} from "../project/package-manager.js";

export function getExpoCreateCommand(manager: PackageManager, name: string) {
  return manager === "npm"
    ? {
        command: "npx",
        args: [
          "--yes",
          "create-expo-app@latest",
          name,
          "--yes",
          "--no-install",
        ],
      }
    : {
        command: manager,
        args: [
          "create",
          manager === "bun" ? "expo" : "expo-app",
          name,
          "--yes",
          "--no-install",
        ],
      };
}
export async function generateExpoProject(
  name: string,
  manager: PackageManager,
  parent = process.cwd(),
  runner: Runner = runProcess,
) {
  console.log("Creating Expo project...");
  const create = getExpoCreateCommand(manager, name);
  await runner(create.command, create.args, parent);
}
