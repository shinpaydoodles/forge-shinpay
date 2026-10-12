import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { diagnose } from "../dist/commands/doctor.js";
import { scaffoldProject } from "../dist/commands/new.js";
import { setupTailwind } from "../dist/setup/tailwind.js";
import { getExpoCreateCommand } from "../dist/generators/expo.js";
import { packageSpec } from "../dist/boilerplates/manifest.js";

const cli = fileURLToPath(new URL("../bin/forge.js", import.meta.url));
async function temporary(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "forge-command-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return root;
}
function run(root, args) {
  return spawnSync(process.execPath, [cli, ...args], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, NO_COLOR: "1" },
  });
}
async function mockGenerator(command, args, cwd) {
  if (args.includes("--version")) return;
  if (args[0] === "create") {
    const name = args[args.indexOf("--yes") + 1];
    const root = path.join(cwd, name);
    await fs.mkdir(path.join(root, "src"), { recursive: true });
    await fs.writeFile(
      path.join(root, "package.json"),
      JSON.stringify({ dependencies: { react: "^19.0.0", vite: "^7.0.0" } }),
    );
    await fs.writeFile(path.join(root, "tsconfig.json"), "{}");
    await fs.writeFile(
      path.join(root, "vite.config.ts"),
      "export default { plugins: [react()] }",
    );
    await fs.writeFile(path.join(root, "src/index.css"), "body { margin: 0 }");
    return;
  }
  const file = path.join(cwd, "package.json");
  const pkg = JSON.parse(await fs.readFile(file, "utf8"));
  const key =
    args.includes("--save-dev") || args.includes("--dev")
      ? "devDependencies"
      : "dependencies";
  pkg[key] ??= {};
  for (const spec of args.slice(1).filter((arg) => !arg.startsWith("--"))) {
    const { name, range } = packageSpec(spec);
    pkg[key][name] = range === "*" ? "^1.0.0" : range;
  }
  await fs.writeFile(file, JSON.stringify(pkg));
}
test("new scaffolds in staging, publishes Tailwind and Zustand, and protects repeated destination", async (t) => {
  const parent = await temporary(t);
  const root = await scaffoldProject(
    "app",
    "react-vite-ts",
    "npm",
    ["zustand"],
    true,
    parent,
    mockGenerator,
  );
  const state = JSON.parse(
    await fs.readFile(path.join(root, ".forge.json"), "utf8"),
  );
  assert.deepEqual(state.installed, ["tailwind", "zustand"]);
  assert.equal(state.stack, "react-vite-ts");
  assert.equal(state.packageManager, "npm");
  await fs.writeFile(path.join(root, "sentinel"), "keep me");
  await assert.rejects(
    scaffoldProject(
      "app",
      "react-vite-ts",
      "npm",
      [],
      false,
      parent,
      mockGenerator,
    ),
    /already exists/,
  );
  assert.equal(
    await fs.readFile(path.join(root, "sentinel"), "utf8"),
    "keep me",
  );
  assert.deepEqual(await fs.readdir(parent), ["app"]);
  const checks = await diagnose(root, async () => {});
  assert.ok(!checks.some((c) => c.status === "fail"));
});
test("new supports an existing empty directory and reports failed staging", async (t) => {
  const parent = await temporary(t);
  await fs.mkdir(path.join(parent, "empty"));
  await scaffoldProject(
    "empty",
    "react-vite-ts",
    "npm",
    [],
    false,
    parent,
    mockGenerator,
  );
  await assert.rejects(
    scaffoldProject(
      "failed",
      "react-vite-ts",
      "npm",
      [],
      false,
      parent,
      async (_command, args) => {
        if (args[0] === "create") throw new Error("simulated failure");
      },
    ),
    /Staging files remain/,
  );
  await assert.rejects(fs.access(path.join(parent, "failed")));
});
test("new preflight validates prerequisites and compatibility before invoking processes", async (t) => {
  const parent = await temporary(t);
  await assert.rejects(
    scaffoldProject(
      "app",
      "react-vite-js",
      "npm",
      ["supabase-auth"],
      false,
      parent,
      () => assert.fail("Must not execute"),
    ),
    /incompatible/,
  );
  assert.deepEqual(await fs.readdir(parent), []);
});
test("Tailwind setup is idempotent and rejects unrecognized plugin syntax before installation", async (t) => {
  const parent = await temporary(t);
  const root = await scaffoldProject(
    "app",
    "react-vite-ts",
    "npm",
    [],
    true,
    parent,
    mockGenerator,
  );
  await setupTailwind(root, "npm", () => assert.fail("No reinstall"));
  const css = await fs.readFile(path.join(root, "src/index.css"), "utf8");
  assert.equal(css.match(/@import/g).length, 1);
  const vite = await fs.readFile(path.join(root, "vite.config.ts"), "utf8");
  assert.equal(vite.match(/tailwindcss\(\)/g).length, 1);
  await fs.writeFile(path.join(root, "vite.config.ts"), "export default {}");
  await assert.rejects(
    setupTailwind(root, "npm", () => assert.fail("Must not execute")),
    /Cannot safely locate/,
  );
});
test("Expo keeps supported generators and requests no automatic install", () => {
  for (const manager of ["npm", "pnpm", "yarn", "bun"])
    assert.ok(
      getExpoCreateCommand(manager, "app").args.includes("--no-install"),
    );
});
test("doctor reports warnings, failures, repair guidance and never prints env values", async (t) => {
  const parent = await temporary(t);
  const root = await scaffoldProject(
    "app",
    "react-vite-ts",
    "npm",
    ["supabase-auth", "tanstack-query"],
    false,
    parent,
    mockGenerator,
  );
  await fs.writeFile(
    path.join(root, ".env"),
    "VITE_SUPABASE_URL=secret-value\nVITE_SUPABASE_ANON_KEY=secret-token",
  );
  const checks = await diagnose(root, async () => {});
  assert.ok(checks.some((c) => c.name === "provider" && c.status === "warn"));
  assert.ok(!JSON.stringify(checks).includes("secret-value"));
  await fs.unlink(path.join(root, "src/query/queryClient.ts"));
  const broken = await diagnose(root, async () => {});
  assert.ok(
    broken.some(
      (c) => c.name === "tanstack-query" && c.status === "fail" && c.fix,
    ),
  );
});
test("CLI catalog, version, JSON failure and noninteractive input work without decorations in JSON", async (t) => {
  const root = await temporary(t);
  const pkg = JSON.parse(
    await fs.readFile(new URL("../package.json", import.meta.url), "utf8"),
  );
  assert.equal(run(root, ["--version"]).stdout.trim(), pkg.version);
  const catalog = run(root, ["templates", "list", "--search", "zustand"]);
  assert.equal(catalog.status, 0);
  assert.match(catalog.stdout, /zustand/);
  assert.doesNotMatch(catalog.stdout, /supabase-auth/);
  const info = run(root, ["templates", "info", "supabase-auth"]);
  assert.equal(info.status, 0);
  assert.match(info.stdout, /Prerequisites: supabase/);
  const doctor = run(root, ["doctor", "--json"]);
  assert.equal(doctor.status, 1);
  assert.ok(JSON.parse(doctor.stdout).summary.failed > 0);
  const create = run(root, ["new"]);
  assert.equal(create.status, 1);
  assert.match(create.stderr, /Interactive input is unavailable/);
  assert.deepEqual(await fs.readdir(root), []);
});
test("CLI dry-run and verify do not create files; unknown IDs offer predictable suggestions", async (t) => {
  const parent = await temporary(t);
  const root = await scaffoldProject(
    "app",
    "react-vite-ts",
    "npm",
    [],
    false,
    parent,
    mockGenerator,
  );
  const before = await fs.readFile(path.join(root, ".forge.json"), "utf8");
  const dry = run(root, ["add", "supabase-auth", "--dry-run"]);
  assert.equal(dry.status, 0);
  assert.match(dry.stdout, /supabase -> supabase-auth/);
  assert.equal(
    await fs.readFile(path.join(root, ".forge.json"), "utf8"),
    before,
  );
  await assert.rejects(fs.access(path.join(root, "src/auth")));
  assert.equal(run(root, ["add", "zustand", "--verify"]).status, 1);
  assert.match(
    run(root, ["add", "zustnd", "--yes"]).stderr,
    /Did you mean zustand/,
  );
});
