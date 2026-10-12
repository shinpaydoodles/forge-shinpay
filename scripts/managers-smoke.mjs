import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { execa } from "execa";
import { satisfies } from "semver";
import {
  getDependencyInstallCommand,
  isYarnClassic,
  runProcess,
} from "../dist/project/package-manager.js";

const cli = fileURLToPath(new URL("../bin/forge.js", import.meta.url));
const results = await Promise.allSettled(
  ["npm", "pnpm", "yarn", "bun"].map(async (manager) => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), `forge-${manager}-`));
    console.log(`Testing ${manager}: ${root}`);
    const forge = (args) =>
      execa(process.execPath, [cli, ...args], { cwd: root });
    await fs.writeFile(
      path.join(root, "package.json"),
      JSON.stringify({
        name: `forge-${manager}-smoke`,
        version: "1.0.0",
        private: true,
        dependencies: { react: "^19.2.8", vite: "^8.3.0" },
      }),
    );
    await fs.writeFile(path.join(root, "tsconfig.json"), "{}");
    await forge(["add", "zustand", "--yes", "--package-manager", manager]);
    assert.match(
      (await forge(["add", "zustand", "--yes"])).stdout,
      /already installed/,
    );
    const install = getDependencyInstallCommand(
      manager,
      ["typescript@^6.0.0"],
      true,
      manager === "yarn" ? await isYarnClassic(root) : false,
    );
    await runProcess(install.command, install.args, root);
    const file = path.join(root, "package.json");
    const pkg = JSON.parse(await fs.readFile(file, "utf8"));
    assert.ok(pkg.dependencies.zustand);
    assert.ok(pkg.devDependencies.typescript);
    const resolvedZustand = JSON.parse(
      await fs.readFile(
        path.join(root, "node_modules/zustand/package.json"),
        "utf8",
      ),
    );
    const resolvedTypeScript = JSON.parse(
      await fs.readFile(
        path.join(root, "node_modules/typescript/package.json"),
        "utf8",
      ),
    );
    assert.ok(satisfies(resolvedZustand.version, "^5.0.0"));
    assert.ok(satisfies(resolvedTypeScript.version, "^6.0.0"));
    const beforeRepair = await fs.readFile(file, "utf8");
    const store = path.join(root, "src/store/exampleStore.ts");
    await fs.unlink(store);
    await forge(["add", "zustand", "--repair", "--yes"]);
    assert.match(await fs.readFile(store, "utf8"), /zustand/);
    assert.equal(await fs.readFile(file, "utf8"), beforeRepair);
    await fs.writeFile(store, "// customized smoke fixture\n");
    await forge(["add", "zustand", "--yes"]);
    assert.equal(
      await fs.readFile(store, "utf8"),
      "// customized smoke fixture\n",
    );
    return {
      manager,
      root,
      result:
        "version constraints, dev dependency, duplicate and repair checks passed",
    };
  }),
);
for (const result of results) {
  if (result.status === "fulfilled") console.log(JSON.stringify(result.value));
  else {
    console.error(result.reason.stderr || result.reason.message);
    process.exitCode = 1;
  }
}
