import fs from "node:fs/promises";
import path from "node:path";
import { constants } from "node:fs";
import { containedPath, statOrNull } from "../utils/files.js";
import { ForgeError } from "../utils/errors.js";

export function validateProjectName(name: string): true | string {
  return /^[a-z0-9][a-z0-9_-]{0,99}$/.test(name) &&
    !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(name)
    ? true
    : "Use 1-100 lowercase letters, numbers, hyphens or underscores; start with a letter or number. Reserved Windows names are not allowed.";
}

export async function inspectDestination(name: string, parent = process.cwd()) {
  const valid = validateProjectName(name);
  if (valid !== true) throw new ForgeError(valid, "PROJECT_ERROR");
  const root = await containedPath(parent, name);
  const stats = await statOrNull(root);
  if (stats && !stats.isDirectory())
    throw new ForgeError(
      "Destination is an existing file. Choose another project name.",
      "PROJECT_ERROR",
    );
  await fs.access(stats ? root : path.dirname(root), constants.W_OK);
  return {
    root,
    kind: !stats
      ? ("new" as const)
      : (await fs.readdir(root)).length
        ? ("existing" as const)
        : ("empty" as const),
  };
}
