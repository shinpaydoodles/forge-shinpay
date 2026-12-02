import fs from "node:fs/promises";
import path from "node:path";
import { readProjectState } from "../project/state.js";
import {
  inspectPackageManager,
  verifyPackageManager,
  type Runner,
} from "../project/package-manager.js";
import { readJson, statOrNull } from "../utils/files.js";
import { safeMessage } from "../utils/errors.js";
import { loadRegistry } from "../boilerplates/loader.js";
import { createInstallPlan, dependencyGroups } from "../boilerplates/plan.js";
import { detectProject } from "../project/detector.js";
import { header } from "../utils/ui.js";
export interface CheckResult {
  name: string;
  status: "pass" | "warn" | "fail";
  message: string;
  fix?: string;
}
export async function diagnose(
  root: string,
  runner?: Runner,
): Promise<CheckResult[]> {
  const results: CheckResult[] = [];
  const add = (
    name: string,
    status: CheckResult["status"],
    message: string,
    fix?: string,
  ) => results.push({ name, status, message, ...(fix ? { fix } : {}) });
  async function check(name: string, run: () => Promise<void>) {
    try {
      await run();
    } catch (error) {
      add(name, "fail", safeMessage(error));
    }
  }
  let declarations: Record<string, string> | undefined;
  const [major, minor] = process.versions.node.split(".").map(Number);
  add(
    "node",
    major >= 24 || (major === 22 && minor >= 13) ? "pass" : "fail",
    "Node.js requirement: 22.13+ (22.x) or 24+.",
  );
  try {
    const pkg = await readJson(path.join(root, "package.json"));
    if (!pkg) add("package", "fail", "package.json is missing.");
    else {
      const groups = dependencyGroups(pkg);
      declarations = { ...groups.devDependencies, ...groups.dependencies };
      add("package", "pass", "package.json is valid. Dependency checks inspect declarations only. Run the project build to verify installation.");
    }
  } catch (e) {
    add("package", "fail", safeMessage(e));
  }
  let installed: string[] | undefined;
  try {
    const state = await readProjectState(root);
    installed = state.installed;
    if (!declarations && state.stack)
      add("framework", "pass", `Saved project stack: ${state.stack}.`);
    add(
      "state",
      (await statOrNull(path.join(root, ".forge.json"))) ? "pass" : "warn",
      installed.length
        ? `Tracked features: ${installed.join(", ")}.`
        : "No Forge-managed features recorded.",
    );
  } catch (e) {
    add("state", "fail", safeMessage(e));
  }
  if (declarations) {
    try {
      const manager = await inspectPackageManager(root);
      add("manager", "pass", `Package manager detected: ${manager.manager}.`);
      for (const warning of manager.warnings) add("lockfiles", "warn", warning);
      await verifyPackageManager(manager.manager, root, runner);
      add("manager-availability", "pass", `${manager.manager} is available.`);
    } catch (e) {
      add("manager-availability", "fail", safeMessage(e));
    }
    try {
      const project = await detectProject(root);
      const required =
        project.framework === "react-vite"
          ? ["react", "vite"]
          : project.framework === "expo"
            ? ["expo"]
            : [];
      const missing = required.filter((name) => !declarations[name]);
      if (missing.length)
        add(
          "stack-consistency",
          "fail",
          `Detected or saved stack is missing core packages: ${missing.join(", ")}. Repair dependencies or correct .forge.json.`,
        );
      add(
        "framework",
        project.framework === "unknown" ? "fail" : "pass",
        `Detected framework: ${project.framework} / ${project.language}.`,
      );
    } catch (e) {
      add("framework", "fail", safeMessage(e));
    }
  } else {
    add("manager", "warn", "Package-manager detection skipped because package metadata is unavailable.");
  }
  await check("recovery", async () => {
    if (await statOrNull(path.join(root, ".forge-install.lock")))
      add(
        "recovery",
        "fail",
        "Interrupted or active installation found. Review .forge-install.lock before retrying.",
      );
  });
  if (!installed) return results;
  let registry: Awaited<ReturnType<typeof loadRegistry>> | undefined;
  await check("registry", async () => {
    registry = await loadRegistry();
  });
  for (const id of installed) {
    if (id === "tailwind") {
      if (!declarations) {
        add("tailwind", "warn", "Tailwind check skipped because package metadata is unavailable.");
        continue;
      }
      const packages = declarations;
      await check("tailwind", async () => {
        let vite = "";
        for (const file of ["vite.config.ts", "vite.config.js"])
          if (await statOrNull(path.join(root, file)))
            vite = await fs.readFile(path.join(root, file), "utf8");
        const css = (await statOrNull(path.join(root, "src/index.css")))
          ? await fs.readFile(path.join(root, "src/index.css"), "utf8")
          : "";
        const healthy =
          packages.tailwindcss &&
          packages["@tailwindcss/vite"] &&
          /tailwindcss\s*\(/.test(vite) &&
          /@import\s+["']tailwindcss["']/.test(css);
        add(
          "tailwind",
          healthy ? "pass" : "fail",
          healthy
            ? "Tailwind dependency declarations, Vite plugin and CSS import found."
            : "Tailwind configuration is incomplete. Review Vite configuration and src/index.css.",
        );
      });
      continue;
    }
    if (!registry) continue;
    if (!registry.has(id)) {
      add("feature", "fail", `Unknown tracked feature: ${id}.`);
      continue;
    }
    if (!declarations) {
      add(id, "warn", `${id} verification skipped because package metadata is unavailable.`);
      continue;
    }
    try {
      const plan = await createInstallPlan([id], root, undefined, registry);
      const incomplete = plan.features.filter(
        (f) => f.status !== "installed" && f.status !== "untracked",
      );
      add(
        id,
        incomplete.length ? "fail" : "pass",
        incomplete.length
          ? `${id} is incomplete: missing packages or generated files.`
          : `${id} dependencies are declared and generated files are present.`,
        incomplete.length ? `forge add ${id} --repair --dry-run` : undefined,
      );
      const requirements = registry.get(id)?.manifest.requires ?? [];
      for (const requirement of requirements)
        if (!installed.includes(requirement))
          add(id, "warn", `${id} prerequisite ${requirement} is not tracked.`);
    } catch (e) {
      add(id, "fail", safeMessage(e));
    }
  }
  if (installed.includes("supabase")) {
    await check("environment", async () => {
      let environment = "";
      for (const file of [".env", ".env.local"])
        if (await statOrNull(path.join(root, file)))
          environment +=
            "\n" + (await fs.readFile(path.join(root, file), "utf8"));
      for (const name of ["VITE_SUPABASE_URL", "VITE_SUPABASE_ANON_KEY"]) {
        const found = new RegExp(
          `^\\s*(?:export\\s+)?${name}\\s*=\\s*[^\\s#]+`,
          "m",
        ).test(environment);
        add(
          "environment",
          found ? "pass" : "warn",
          `${name}: ${found ? "defined locally (value not displayed or validated)" : "not found in .env or .env.local; supply it locally or in your build environment"}.`,
        );
      }
    });
  }
  if (!installed.some((id) => id === "supabase-auth" || id === "tanstack-query")) return results;
  await check("provider", async () => {
    let entry = "";
    for (const file of [
      "src/main.tsx",
      "src/main.jsx",
      "src/App.tsx",
      "src/App.jsx",
    ])
      if (await statOrNull(path.join(root, file)))
        entry += await fs.readFile(path.join(root, file), "utf8");
    for (const [id, provider] of [
      ["supabase-auth", "AuthProvider"],
      ["tanstack-query", "QueryProvider"],
    ])
      if (installed.includes(id)) {
        add(
          "provider",
          entry.includes(`<${provider}`) ? "pass" : "warn",
          entry.includes(`<${provider}`)
            ? `${provider} usage found (static heuristic).`
            : `Wrap the application with ${provider}; no usage found in main/App. Custom entry points need manual verification.`,
        );
      }
  });
  return results;
}
export async function doctorCommand(
  options: { json?: boolean; verbose?: boolean } = {},
  root = process.cwd(),
) {
  const checks = await diagnose(root);
  const summary = {
    passed: checks.filter((c) => c.status === "pass").length,
    warnings: checks.filter((c) => c.status === "warn").length,
    failed: checks.filter((c) => c.status === "fail").length,
  };
  if (options.json) console.log(JSON.stringify({ checks, summary }, null, 2));
  else {
    header("Project diagnostics");
    for (const check of checks) {
      console.log(`[${check.status.toUpperCase()}] ${check.message}`);
      if (options.verbose && check.fix)
        console.log(`  Review repair: ${check.fix}`);
    }
    console.log(
      `\n${summary.passed} passed, ${summary.warnings} warnings, ${summary.failed} failed.`,
    );
  }
  if (summary.failed) process.exitCode = 1;
}
