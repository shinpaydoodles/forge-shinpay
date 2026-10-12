import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  inspectDestination,
  validateProjectName,
} from "../dist/project/destination.js";
import { parseManifest, packageSpec } from "../dist/boilerplates/manifest.js";
import { loadRegistry, resolveTemplates } from "../dist/boilerplates/loader.js";
import { createInstallPlan } from "../dist/boilerplates/plan.js";
import { applyInstallPlan } from "../dist/boilerplates/installer.js";
import { readProjectState, writeProjectState } from "../dist/project/state.js";
import {
  inspectPackageManager,
  getDependencyInstallCommand,
  verifyPackageManager,
} from "../dist/project/package-manager.js";
import { containedPath, atomicWrite } from "../dist/utils/files.js";
import { safeMessage } from "../dist/utils/errors.js";

async function fixture(t, pkg = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "forge-test-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.writeFile(
    path.join(root, "package.json"),
    JSON.stringify({
      name: "fixture",
      dependencies: { react: "^19.0.0", vite: "^7.0.0" },
      ...pkg,
    }),
  );
  await fs.writeFile(path.join(root, "tsconfig.json"), "{}");
  return root;
}
const manifest = (extra = {}) => ({
  id: "example",
  name: "Example",
  frameworks: ["react-vite-ts"],
  files: [],
  ...extra,
});
const load = (m) => ({ manifest: m, root: "." });
const fakeRunner = async (_command, args, root) => {
  if (args.includes("--version")) return;
  const file = path.join(root, "package.json");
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
};

test("destination naming rejects traversal, reserved names, flags, nested paths and uppercase", () => {
  for (const name of [
    "../app",
    ".",
    "CON",
    "nul",
    "-x",
    "a/b",
    "C:\\x",
    "foo.",
    "MyApp",
    "",
  ])
    assert.notEqual(validateProjectName(name), true);
  assert.equal(validateProjectName("my-app_2"), true);
});
test("destinations distinguish new, empty, existing and files", async (t) => {
  const root = await fixture(t);
  assert.equal((await inspectDestination("app", root)).kind, "new");
  await fs.mkdir(path.join(root, "app"));
  assert.equal((await inspectDestination("app", root)).kind, "empty");
  await fs.writeFile(path.join(root, "app", "sentinel"), "keep");
  assert.equal((await inspectDestination("app", root)).kind, "existing");
  await fs.writeFile(path.join(root, "file"), "keep");
  await assert.rejects(inspectDestination("file", root), /existing file/);
});
test("permission errors propagate before destination changes", async (t) => {
  const root = await fixture(t);
  t.mock.method(fs, "access", async () => {
    throw Object.assign(new Error("Permission denied"), { code: "EACCES" });
  });
  await assert.rejects(inspectDestination("app", root), { code: "EACCES" });
  assert.ok(!(await fs.readdir(root)).includes("app"));
});
test("containment rejects symlink directories including Windows junctions", async (t) => {
  const root = await fixture(t);
  const outside = await fixture(t);
  await fs.symlink(outside, path.join(root, "link"), "junction");
  await assert.rejects(containedPath(root, "link/test.txt"), /Symbolic links/);
});
test("all built-in manifests load, including legacy UI States mapping", async () => {
  const registry = await loadRegistry();
  assert.equal(registry.size, 5);
  assert.equal(registry.get("ui-states").manifest.files.length, 1);
  assert.deepEqual(
    resolveTemplates(["supabase-auth", "supabase"], registry).map(
      (t) => t.manifest.id,
    ),
    ["supabase", "supabase-auth"],
  );
});
test("manifest rejects malformed data, executable specs, hooks and unsafe URLs", () => {
  for (const value of [
    "{",
    "null",
    JSON.stringify(manifest({ dependencies: ["--force"] })),
    JSON.stringify(manifest({ scripts: {} })),
    JSON.stringify(manifest({ previewUrl: "javascript:alert(1)" })),
    JSON.stringify(manifest({ name: "\u001b[31mExample" })),
  ])
    assert.throws(() => parseManifest(value));
  assert.equal(
    parseManifest(
      JSON.stringify(
        manifest({
          devDependencies: ["typescript@^5.0.0"],
          documentationUrl: "https://example.com/docs",
        }),
      ),
    ).devDependencies.length,
    1,
  );
});
test("manifest rejects traversal on either platform and protected metadata", () => {
  for (const destination of [
    "../outside",
    "..\\outside",
    "/etc/passwd",
    "C:\\outside",
    "src/../../x",
    ".git/config",
    "package.json",
    ".forge.json",
    "src/NUL",
    "src/a:stream",
  ])
    assert.throws(() =>
      parseManifest(
        JSON.stringify(
          manifest({ files: [{ source: "./files/a", destination }] }),
        ),
      ),
    );
});
test("resolver rejects unknown prerequisites, cycles and conflicts", () => {
  assert.throws(
    () =>
      resolveTemplates(
        ["a"],
        new Map([["a", load(manifest({ id: "a", requires: ["missing"] }))]]),
      ),
    /Unknown/,
  );
  const cycle = new Map([
    ["a", load(manifest({ id: "a", requires: ["b"] }))],
    ["b", load(manifest({ id: "b", requires: ["a"] }))],
  ]);
  assert.throws(() => resolveTemplates(["a"], cycle), /Circular/);
  const conflict = new Map([
    ["a", load(manifest({ id: "a", conflicts: ["b"] }))],
    ["b", load(manifest({ id: "b" }))],
  ]);
  assert.throws(() => resolveTemplates(["a", "b"], conflict), /conflicts/);
});
test("missing and old states normalize without writing; unknown metadata survives", async (t) => {
  const root = await fixture(t);
  assert.deepEqual(await readProjectState(root), { version: 1, installed: [] });
  await fs.writeFile(
    path.join(root, ".forge.json"),
    JSON.stringify({
      installed: ["zustand", "zustand"],
      custom: { keep: true },
      stack: "react-vite-ts",
    }),
  );
  const state = await readProjectState(root);
  assert.deepEqual(state.installed, ["zustand"]);
  await writeProjectState(root, state);
  assert.deepEqual((await readProjectState(root)).custom, { keep: true });
});
test("corrupt and future state are rejected without replacement", async (t) => {
  const root = await fixture(t);
  for (const value of ["broken", '{"version":2}', '{"features":[]}']) {
    await fs.writeFile(path.join(root, ".forge.json"), value);
    await assert.rejects(readProjectState(root));
    assert.equal(
      await fs.readFile(path.join(root, ".forge.json"), "utf8"),
      value,
    );
  }
});
test("interrupted temporary write leaves original state readable; failed rename cleans its temporary file", async (t) => {
  const root = await fixture(t);
  await writeProjectState(root, { version: 1, installed: [] });
  await fs.writeFile(path.join(root, ".forge.json.interrupted.tmp"), "{");
  assert.equal((await readProjectState(root)).version, 1);
  const destination = path.join(root, "directory");
  await fs.mkdir(destination);
  await assert.rejects(atomicWrite(destination, "data"));
  assert.equal(
    (await fs.readdir(root)).filter((f) => f.startsWith("directory.")).length,
    0,
  );
});
test("manager precedence and lockfile conflicts", async (t) => {
  const root = await fixture(t, { packageManager: "pnpm@10.0.0" });
  assert.equal((await inspectPackageManager(root)).manager, "pnpm");
  await fs.writeFile(path.join(root, "yarn.lock"), "");
  assert.equal((await inspectPackageManager(root)).warnings.length, 1);
  await writeProjectState(root, {
    version: 1,
    installed: [],
    packageManager: "bun",
  });
  assert.equal((await inspectPackageManager(root)).manager, "bun");
  assert.equal((await inspectPackageManager(root, "npm")).manager, "npm");
  await fs.writeFile(path.join(root, "package-lock.json"), "{}");
  assert.match(
    (await inspectPackageManager(root)).warnings.join(" "),
    /Conflicting lockfiles/,
  );
});
test("all manager commands separate dev dependencies and disable scripts", async () => {
  for (const manager of ["npm", "pnpm", "yarn", "bun"]) {
    const command = getDependencyInstallCommand(
      manager,
      ["example"],
      true,
      true,
    );
    assert.equal(command.command, manager);
    assert.ok(
      command.args.includes(
        manager === "npm" || manager === "pnpm" ? "--save-dev" : "--dev",
      ),
    );
    assert.ok(command.args.includes("--ignore-scripts"));
  }
  await assert.rejects(
    verifyPackageManager("pnpm", ".", async () => {
      throw new Error("ENOENT");
    }),
    /Install or enable pnpm/,
  );
});
test("dry planning is read-only and identifies missing sources", async (t) => {
  const root = await fixture(t);
  const before = await fs.readdir(root);
  const plan = await createInstallPlan(["zustand"], root);
  assert.equal(plan.features[0].status, "new");
  assert.deepEqual(await fs.readdir(root), before);
  const registry = new Map([
    [
      "example",
      {
        root,
        manifest: manifest({
          files: [{ source: "missing", destination: "src/file.ts" }],
        }),
      },
    ],
  ]);
  await assert.rejects(
    createInstallPlan(["example"], root, undefined, registry),
    /Missing template source/,
  );
});
test("all features install in one plan, prerequisites deduplicate and repeats do not run commands", async (t) => {
  const root = await fixture(t);
  const plan = await createInstallPlan(
    ["supabase-auth", "supabase", "zustand", "tanstack-query", "ui-states"],
    root,
  );
  assert.equal(
    plan.dependencies.filter(
      (d) => packageSpec(d).name === "@supabase/supabase-js",
    ).length,
    1,
  );
  await applyInstallPlan(plan, { runner: fakeRunner });
  const again = await createInstallPlan(plan.requested, root);
  assert.ok(again.features.every((f) => f.status === "installed"));
  await applyInstallPlan(again, {
    runner: async () => {
      assert.fail("No duplicate installation");
    },
  });
  assert.equal((await readProjectState(root)).installed.length, 5);
});
test("package alone is a partial installation; repair preserves customized files", async (t) => {
  const root = await fixture(t, {
    dependencies: { react: "*", vite: "*", zustand: "^5.0.0" },
  });
  const plan = await createInstallPlan(["zustand"], root);
  assert.equal(plan.features[0].status, "partial");
  assert.equal(plan.commands.length, 0);
  await applyInstallPlan(plan);
  const store = path.join(root, "src/store/exampleStore.ts");
  await fs.writeFile(store, "// customized");
  const again = await createInstallPlan(["zustand"], root);
  assert.equal(again.features[0].files[0].action, "customized");
  await applyInstallPlan(again);
  assert.equal(await fs.readFile(store, "utf8"), "// customized");
  await fs.unlink(store);
  const repair = await createInstallPlan(["zustand"], root);
  assert.equal(repair.features[0].status, "partial");
  await applyInstallPlan(repair);
  assert.match(await fs.readFile(store, "utf8"), /zustand/);
});
test("untracked customized file conflicts before dependency execution", async (t) => {
  const root = await fixture(t);
  await fs.mkdir(path.join(root, "src/store"), { recursive: true });
  await fs.writeFile(path.join(root, "src/store/exampleStore.ts"), "// keep");
  const plan = await createInstallPlan(["zustand"], root);
  await assert.rejects(
    applyInstallPlan(plan, { runner: () => assert.fail("Must not execute") }),
    /Existing files/,
  );
  await applyInstallPlan(plan, { runner: fakeRunner, keepExisting: true });
  assert.equal(
    await fs.readFile(path.join(root, "src/store/exampleStore.ts"), "utf8"),
    "// keep",
  );
});
test("dependency failure leaves feature files and Forge state untouched", async (t) => {
  const root = await fixture(t);
  await assert.rejects(
    applyInstallPlan(await createInstallPlan(["zustand"], root), {
      verifyManager: false,
      runner: async () => {
        throw new Error("network failed");
      },
    }),
    /rolled back/,
  );
  assert.deepEqual((await readProjectState(root)).installed, []);
  await assert.rejects(fs.access(path.join(root, "src/store/exampleStore.ts")));
  await assert.rejects(fs.access(path.join(root, ".forge-install.lock")));
});
test("mid-install state change rolls back copied files and preserves the other state", async (t) => {
  const root = await fixture(t);
  await assert.rejects(
    applyInstallPlan(await createInstallPlan(["zustand"], root), {
      verifyManager: false,
      runner: async (command, args, cwd) => {
        await fakeRunner(command, args, cwd);
        await writeProjectState(root, { version: 1, installed: ["other"] });
      },
    }),
    /rolled back/,
  );
  assert.deepEqual((await readProjectState(root)).installed, ["other"]);
  await assert.rejects(fs.access(path.join(root, "src/store/exampleStore.ts")));
});
test("interrupted lock prevents a second installation", async (t) => {
  const root = await fixture(t);
  await fs.writeFile(path.join(root, ".forge-install.lock"), "{}");
  await assert.rejects(
    applyInstallPlan(await createInstallPlan(["zustand"], root)),
    /interrupted/,
  );
});
test("version conflicts and framework mismatch fail in preflight", async (t) => {
  const root = await fixture(t, {
    dependencies: { react: "*", vite: "*", zustand: "^4.0.0" },
  });
  const registry = await loadRegistry();
  registry.get("zustand").manifest.dependencies = ["zustand@^5.0.0"];
  await assert.rejects(
    createInstallPlan(["zustand"], root, undefined, registry),
    /does not satisfy/,
  );
  await fs.unlink(path.join(root, "tsconfig.json"));
  await assert.rejects(
    createInstallPlan(["supabase"], root),
    /supports react-vite-ts/,
  );
});
test("error text strips control sequences and credentials", () => {
  const output = safeMessage(
    new Error("\u001b secret=abc https://user:pass@example.com"),
  );
  assert.ok(
    !output.includes("abc") &&
      !output.includes("user:pass") &&
      !output.includes("\u001b"),
  );
});
test("file or package changes after dry planning are rejected before installation", async (t) => {
  const root = await fixture(t);
  const plan = await createInstallPlan(["zustand"], root);
  await fs.writeFile(path.join(root, "package.json"), "{}");
  await assert.rejects(
    applyInstallPlan(plan, { runner: () => assert.fail("Must not execute") }),
    /metadata changed/,
  );
});
test("directory mappings cannot smuggle protected metadata into the project", async (t) => {
  const root = await fixture(t);
  await fs.mkdir(path.join(root, "templates"));
  await fs.writeFile(path.join(root, "templates/package.json"), "{}");
  const registry = new Map([
    [
      "example",
      {
        root,
        manifest: manifest({
          files: [{ source: "templates", destination: "src" }],
        }),
      },
    ],
  ]);
  await assert.rejects(
    createInstallPlan(["example"], root, undefined, registry),
    /protected project metadata/,
  );
});
test("saved stack metadata cannot bypass required framework dependencies", async (t) => {
  const root = await fixture(t, { dependencies: {} });
  await writeProjectState(root, {
    version: 1,
    installed: [],
    stack: "react-vite-ts",
  });
  await assert.rejects(
    createInstallPlan(["zustand"], root),
    /metadata disagrees/,
  );
});
