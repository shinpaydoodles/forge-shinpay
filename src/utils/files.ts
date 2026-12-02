import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { ForgeError } from "./errors.js";

export async function statOrNull(file: string) {
  try {
    return await fs.lstat(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

export function validateRelativePath(value: string): void {
  const parts = value.replace(/\\/g, "/").replace(/^\.\//, "").split("/");
  if (
    !value ||
    path.posix.isAbsolute(value) ||
    path.win32.isAbsolute(value) ||
    parts.some(
      (p) =>
        !p ||
        p === ".." ||
        p === "." ||
        /[<>:"|?*\x00-\x1f\x7f-\x9f]/.test(p) ||
        /[. ]$/.test(p) ||
        /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(p),
    )
  ) {
    throw new ForgeError(
      "Unsafe relative path in manifest or project configuration.",
      "UNSAFE_PATH",
    );
  }
}

export function validateManagedDestination(value: string): void {
  validateRelativePath(value);
  if (
    /(^|\/)(\.git|\.forge[^/]*|node_modules|\.husky)(\/|$)/i.test(
      value.replace(/\\/g, "/"),
    ) ||
    /(^|\/)(package\.json|package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|\.npmrc|\.yarnrc.*)$/i.test(
      value.replace(/\\/g, "/"),
    )
  ) {
    throw new ForgeError(
      "Template targets protected project metadata.",
      "UNSAFE_PATH",
    );
  }
}

/** Reject links at every existing component, including the authorized root. */
export async function containedPath(
  root: string,
  relative: string,
): Promise<string> {
  validateRelativePath(relative);
  const target = path.resolve(root, relative.replace(/\\/g, "/"));
  const absoluteRoot = path.resolve(root);
  const rel = path.relative(absoluteRoot, target);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel))
    throw new ForgeError("Path escapes its authorized root.", "UNSAFE_PATH");
  let current = path.parse(absoluteRoot).root;
  for (const component of path.relative(current, target).split(path.sep)) {
    current = path.join(current, component);
    const stats = await statOrNull(current);
    if (stats?.isSymbolicLink())
      throw new ForgeError(
        "Symbolic links are not supported for managed paths.",
        "UNSAFE_PATH",
      );
  }
  return target;
}

export async function readJson(
  file: string,
): Promise<Record<string, unknown> | null> {
  let text: string;
  try {
    text = await fs.readFile(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  try {
    const value: unknown = JSON.parse(text);
    if (!value || typeof value !== "object" || Array.isArray(value))
      throw new Error();
    return value as Record<string, unknown>;
  } catch {
    throw new ForgeError(
      `Invalid JSON object in ${path.basename(file)}. Repair it before continuing.`,
      "CONFIGURATION_ERROR",
    );
  }
}

export async function atomicWrite(file: string, text: string): Promise<void> {
  const temp = `${file}.${randomUUID()}.tmp`;
  try {
    const handle = await fs.open(temp, "wx", 0o600);
    try {
      await handle.writeFile(text, "utf8");
      await handle.sync();
    } finally {
      await handle.close();
    }
    await fs.rename(temp, file);
  } catch (cause) {
    await fs.rm(temp, { force: true });
    throw cause;
  }
}
