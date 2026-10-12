import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { execa } from "execa";

const cli = fileURLToPath(new URL("../bin/forge.js", import.meta.url));
const parent = await fs.mkdtemp(path.join(os.tmpdir(), "forge-smoke-"));
const root = path.join(parent, "smoke-app");
const forge = (args, cwd = root) =>
  execa(process.execPath, [cli, ...args], { cwd });
console.log(`Smoke artifacts: ${parent}`);
try {
  await forge(
    [
      "new",
      "smoke-app",
      "--yes",
      "--tailwind",
      "--features",
      "zustand,tanstack-query,supabase-auth",
    ],
    parent,
  );
  await execa("npm", ["run", "build"], { cwd: root, stdio: "inherit" });
  const before = await fs.readFile(
    path.join(root, "package-lock.json"),
    "utf8",
  );
  await forge(["add", "zustand", "--yes"]);
  await forge(["add", "zustand", "--yes"]);
  assert.equal(
    await fs.readFile(path.join(root, "package-lock.json"), "utf8"),
    before,
  );
  const repeated = await forge(["new", "smoke-app", "--yes"], parent).catch(
    (e) => e,
  );
  assert.equal(repeated.exitCode, 1);
  const doctor = JSON.parse((await forge(["doctor", "--json"])).stdout);
  assert.equal(doctor.summary.failed, 0);
  await forge(["templates", "list"]);
  await forge(["templates", "info", "zustand"]);
  console.log(
    `Smoke passed: generated app builds; duplicate installs are unchanged; doctor has ${doctor.summary.warnings} expected setup warnings.`,
  );
} catch (error) {
  console.error(`Smoke failed. Artifacts retained for inspection: ${parent}`);
  throw error;
}
