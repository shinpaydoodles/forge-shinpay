import fs from "node:fs/promises";
import path from "node:path";
import { ForgeError } from "../utils/errors.js";
import {
  runProcess,
  type PackageManager,
  type Runner,
} from "../project/package-manager.js";

export function getExpoCreateCommand(manager: PackageManager, name: string) {
  // Yarn Classic's create shorthand cannot reliably invoke a versioned binary.
  const [command, launcherFlag] =
    manager === "pnpm" ? ["pnpm", "dlx"] :
    manager === "bun" ? ["bun", "x"] : ["npx", "--yes"];
  return {
    command,
    args: [
      launcherFlag,
      "create-expo@5.1.10",
      name,
      "--template",
      "expo-template-default@58.0.37",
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
  const src = path.join(parent, name, "src");
  // Load the SDK's Metro asset declarations even before Expo's dev server runs.
  await fs.writeFile(
    path.join(src, "expo-types.d.ts"),
    '/// <reference types="expo/types" />\n',
    { flag: "wx" },
  );

  // The SDK 58 Router slot types its ref as View. This wrapper renders Pressable.
  const tabs = path.join(src, "components", "app-tabs.web.tsx");
  const source = await fs.readFile(tabs, "utf8");
  const signature = "export function TabButton({ children, isFocused, ...props }: TabTriggerSlotProps)";
  if (!source.includes(signature))
    throw new ForgeError(
      "Unexpected Expo web tab template. Review the pinned template before applying the ref fix.",
      "PROJECT_ERROR",
    );
  const replacement = [
    "type TabButtonProps = Omit<TabTriggerSlotProps, 'ref'> & Pick<React.ComponentProps<typeof Pressable>, 'ref'>;",
    "",
    signature.replace("TabTriggerSlotProps", "TabButtonProps"),
  ].join("\n");
  await fs.writeFile(tabs, source.replace(signature, replacement));
}
