import fs from "node:fs/promises";
import path from "node:path";
import {
  getDependencyInstallCommand,
  isYarnClassic,
  runProcess,
  type PackageManager,
  type Runner,
} from "../project/package-manager.js";
import {
  readJson,
  containedPath,
  statOrNull,
  atomicWrite,
} from "../utils/files.js";
import { ForgeError } from "../utils/errors.js";
import { dependencyGroups } from "../boilerplates/plan.js";
import { markInstalled } from "../project/state.js";

// Called only on the freshly generated staging project, before publication.
export async function setupTailwind(
  root: string,
  manager: PackageManager,
  runner: Runner = runProcess,
) {
  const ts = await containedPath(root, "vite.config.ts");
  const config = (await statOrNull(ts))
    ? ts
    : await containedPath(root, "vite.config.js");
  const css = await containedPath(root, "src/index.css");
  const originalConfig = await fs.readFile(config, "utf8");
  const originalCss = await fs.readFile(css, "utf8");
  let nextConfig = originalConfig;
  if (!nextConfig.includes("tailwindcss()")) {
    if (!/plugins:\s*\[[^\]]*\]/.test(nextConfig))
      throw new ForgeError(
        "Cannot safely locate Vite plugins. Add the Tailwind plugin manually.",
        "CONFIGURATION_ERROR",
      );
    nextConfig = nextConfig.replace(
      /plugins:\s*\[([^\]]*)\]/,
      (_match, plugins: string) =>
        `plugins: [${plugins.trim().replace(/,\s*$/, "")}${plugins.trim() ? ", " : ""}tailwindcss()]`,
    );
  }
  if (!nextConfig.includes("@tailwindcss/vite"))
    nextConfig = 'import tailwindcss from "@tailwindcss/vite";\n' + nextConfig;
  const nextCss = /@import\s+["']tailwindcss["']/.test(originalCss)
    ? originalCss
    : '@import "tailwindcss";\n\n' + originalCss;
  const pkg = await readJson(path.join(root, "package.json"));
  if (!pkg) throw new ForgeError("Missing package.json.", "PROJECT_ERROR");
  const groups = dependencyGroups(pkg);
  const installed = { ...groups.dependencies, ...groups.devDependencies };
  const missing = ["tailwindcss", "@tailwindcss/vite"].filter(
    (name) => !installed[name],
  );
  if (missing.length) {
    const command = getDependencyInstallCommand(
      manager,
      missing,
      true,
      manager === "yarn" && runner === runProcess
        ? await isYarnClassic(root)
        : false,
    );
    await runner(command.command, command.args, root);
  }
  try {
    if (nextConfig !== originalConfig) await atomicWrite(config, nextConfig);
    if (nextCss !== originalCss) await atomicWrite(css, nextCss);
    await markInstalled(root, "tailwind");
  } catch (cause) {
    await atomicWrite(config, originalConfig);
    await atomicWrite(css, originalCss);
    throw new ForgeError(
      "Tailwind setup failed; original configuration restored. Review dependency files before retrying.",
      "CONFIGURATION_ERROR",
      { cause },
    );
  }
}
