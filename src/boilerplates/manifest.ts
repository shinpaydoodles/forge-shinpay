import { valid, validRange } from "semver";
import {
  validateRelativePath,
  validateManagedDestination,
} from "../utils/files.js";
import { ForgeError } from "../utils/errors.js";

export interface BoilerplateFile {
  source: string;
  destination: string;
}
export interface BoilerplateManifest {
  id: string;
  name: string;
  description?: string;
  category?: string;
  version?: string;
  frameworks: string[];
  requires?: string[];
  conflicts?: string[];
  dependencies?: string[];
  devDependencies?: string[];
  files: BoilerplateFile[];
  documentationUrl?: string;
  componentUrl?: string;
  previewUrl?: string;
}
export class ManifestValidationError extends ForgeError {
  constructor(public readonly issues: string[]) {
    super(
      [
        "Invalid boilerplate manifest:",
        ...issues.map((issue) => `- ${issue}`),
      ].join("\n"),
      "MANIFEST_INVALID",
    );
    this.name = "ManifestValidationError";
  }
}
export const featureIdPattern = /^[a-z][a-z0-9-]*$/;
export function packageSpec(spec: string): { name: string; range: string } {
  const match =
    /^(@[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._-]*|[a-z0-9][a-z0-9._-]*)(?:@(.+))?$/.exec(
      spec,
    );
  if (!match || (match[2] && !validRange(match[2])))
    throw new ManifestValidationError([
      "Dependencies must be registry package names with optional semver ranges. URLs, tags and executable flags are not allowed.",
    ]);
  return { name: match[1], range: match[2] ?? "*" };
}
function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
export function parseManifest(contents: string): BoilerplateManifest {
  let data: unknown;
  try {
    data = JSON.parse(contents);
  } catch {
    throw new ManifestValidationError(["template.json contains invalid JSON."]);
  }
  if (!object(data))
    throw new ManifestValidationError(["Manifest root must be an object."]);
  const issues: string[] = [];
  const text = (value: unknown) =>
    typeof value === "string" &&
    value.trim().length > 0 &&
    !/[\x00-\x1f\x7f-\x9f]/.test(value);
  for (const field of ["id", "name"])
    if (!text(data[field])) issues.push(`Missing or invalid ${field}.`);
  if (typeof data.id === "string" && !featureIdPattern.test(data.id))
    issues.push("Invalid feature identifier.");
  for (const field of ["description", "category", "version"])
    if (data[field] !== undefined && !text(data[field]))
      issues.push(`Invalid ${field}.`);
  if (
    data.version !== undefined &&
    (typeof data.version !== "string" || !valid(data.version))
  )
    issues.push("version must be semver.");
  for (const field of [
    "frameworks",
    "requires",
    "conflicts",
    "dependencies",
    "devDependencies",
  ]) {
    const value = data[field];
    if (value === undefined && field !== "frameworks") continue;
    if (!Array.isArray(value) || !value.every(text)) {
      issues.push(`${field} must be an array of safe strings.`);
      continue;
    }
    if (field === "frameworks" && !value.length)
      issues.push("frameworks must not be empty.");
    if (
      ["requires", "conflicts"].includes(field) &&
      !value.every((v) => featureIdPattern.test(v))
    )
      issues.push(`Invalid identifiers in ${field}.`);
    if (["dependencies", "devDependencies"].includes(field))
      for (const spec of value) {
        try {
          packageSpec(spec);
        } catch {
          issues.push(`Invalid registry dependency in ${field}.`);
        }
      }
  }
  for (const field of ["documentationUrl", "componentUrl", "previewUrl"])
    if (data[field] !== undefined) {
      try {
        if (!text(data[field])) throw new Error();
        const url = new URL(data[field] as string);
        if (url.protocol !== "https:" || url.username || url.password)
          throw new Error();
      } catch {
        issues.push(`${field} must be a safe HTTPS URL without credentials.`);
      }
    }
  const allowed = new Set([
    "id",
    "name",
    "description",
    "category",
    "version",
    "frameworks",
    "requires",
    "conflicts",
    "dependencies",
    "devDependencies",
    "files",
    "documentationUrl",
    "componentUrl",
    "previewUrl",
  ]);
  for (const key of Object.keys(data))
    if (!allowed.has(key))
      issues.push(`Unsupported field: ${key.replace(/[^a-zA-Z0-9_-]/g, "?")}.`);
  // Support the original single-object file mapping as well as the array schema.
  const files = object(data.files) ? [data.files] : data.files;
  if (!Array.isArray(files)) issues.push("files must be an object or array.");
  else
    for (const file of files) {
      if (
        !object(file) ||
        typeof file.source !== "string" ||
        typeof file.destination !== "string"
      ) {
        issues.push("Invalid file mapping.");
        continue;
      }
      try {
        validateRelativePath(file.source);
        validateManagedDestination(file.destination);
      } catch {
        issues.push("Unsafe or reserved file path.");
      }
    }
  if (issues.length) throw new ManifestValidationError(issues);
  return { ...data, files } as unknown as BoilerplateManifest;
}
