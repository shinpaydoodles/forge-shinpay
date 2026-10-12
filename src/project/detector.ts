import fs from "node:fs/promises";
import path from "node:path";
import { detectPackageManager, type PackageManager } from "./package-manager.js";
import { readProjectState } from "./state.js";
import type { StackId } from "../config/stacks.js";
import { readJson } from "../utils/files.js";

export type Framework =
  | "react-vite"
  | "expo"
  | "laravel"
  | "unknown";

export type Language =
  | "typescript"
  | "javascript"
  | "php"
  | "unknown";

export type Styling =
  | "tailwind"
  | "nativewind"
  | "css"
  | "unknown";

export interface ProjectInfo {
  root: string;
  framework: Framework;
  language: Language;
  styling: Styling;
  packageManager: PackageManager | "composer";
}

function projectTypeForStack(stack: StackId): {
  framework: Framework;
  language: Language;
} {
  switch (stack) {
    case "react-vite-ts":
      return { framework: "react-vite", language: "typescript" };
    case "react-vite-js":
      return { framework: "react-vite", language: "javascript" };
    case "expo-ts":
      return { framework: "expo", language: "typescript" };
    case "laravel":
      return { framework: "laravel", language: "php" };
  }
}

async function exists(filePath: string) {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function readPackageJson(
  projectRoot: string
): Promise<Record<string, unknown> | null> {
  const packagePath = path.join(
    projectRoot,
    "package.json"
  );

  if (!(await exists(packagePath))) {
    return null;
  }

  return readJson(packagePath);
}

function hasDependency(
  packageJson: Record<string, unknown> | null,
  dependency: string
) {
  if (!packageJson) {
    return false;
  }

  return [packageJson.dependencies, packageJson.devDependencies].some(group =>
    !!group && typeof group === "object" && Object.hasOwn(group, dependency));
}

export async function detectProject(
  projectRoot = process.cwd()
): Promise<ProjectInfo> {
  const state = await readProjectState(projectRoot);
  const packageJson =
    await readPackageJson(projectRoot);

  let framework: Framework = "unknown";
  let language: Language = "unknown";
  let styling: Styling = "unknown";

  if (state.stack) {
    ({ framework, language } = projectTypeForStack(state.stack));
  } else {
    // Older projects have no saved stack, so inspect their files.
    if (hasDependency(packageJson, "expo")) {
      framework = "expo";
    } else if (
      hasDependency(packageJson, "react") &&
      hasDependency(packageJson, "vite")
    ) {
      framework = "react-vite";
    } else if (await exists(path.join(projectRoot, "artisan"))) {
      framework = "laravel";
    }

    if (await exists(path.join(projectRoot, "tsconfig.json"))) {
      language = "typescript";
    } else if (framework === "laravel") {
      language = "php";
    } else if (packageJson) {
      language = "javascript";
    }
  }

  // NativeWind
  if (
    hasDependency(packageJson, "nativewind")
  ) {
    styling = "nativewind";
  }

  // Tailwind
  else if (
    hasDependency(packageJson, "tailwindcss")
  ) {
    styling = "tailwind";
  }

  // Basic Vite CSS
  else if (
    await exists(
      path.join(projectRoot, "src", "index.css")
    )
  ) {
    styling = "css";
  }

  const packageManager = framework === "laravel" &&
    (await exists(path.join(projectRoot, "composer.lock")))
      ? "composer"
      : await detectPackageManager(projectRoot);

  return {
    root: projectRoot,
    framework,
    language,
    styling,
    packageManager,
  };
}
