import fs from "node:fs/promises";
import path from "node:path";
import { isPackageManager, type PackageManager } from "./package-manager.js";
import { isStackId, type StackId } from "../config/stacks.js";
import { atomicWrite, containedPath } from "../utils/files.js";

export interface ForgeProjectState {
  [key: string]: unknown;
  version: number;
  installed: string[];
  packageManager?: PackageManager;
  stack?: StackId;
  features?: Record<
    string,
    { version: string; installedAt: string; files: Record<string, string> }
  >;
}

const DEFAULT_STATE: ForgeProjectState = {
  version: 1,
  installed: [],
};

function invalidState(statePath: string, reason: string): Error {
  return new Error(
    `Invalid Forge state at ${statePath}: ${reason}. Fix the file or move it aside to start with fresh state.`,
  );
}

function normalizeProjectState(
  value: unknown,
  statePath: string,
): ForgeProjectState {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw invalidState(statePath, "expected a JSON object");
  }

  const state = value as Record<string, unknown>;
  const version =
    state.version === undefined ? DEFAULT_STATE.version : state.version;
  const installed = state.installed === undefined ? [] : state.installed;

  if (version !== 1) {
    throw invalidState(
      statePath,
      "unsupported schema version; this Forge supports version 1",
    );
  }
  if (
    !Array.isArray(installed) ||
    !installed.every(
      (id) => typeof id === "string" && /^[a-z][a-z0-9-]*$/.test(id),
    )
  ) {
    throw invalidState(statePath, '"installed" must be an array of strings');
  }
  if (
    state.packageManager !== undefined &&
    !isPackageManager(state.packageManager)
  ) {
    throw invalidState(
      statePath,
      '"packageManager" must be npm, pnpm, yarn, or bun',
    );
  }
  if (state.stack !== undefined && !isStackId(state.stack)) {
    throw invalidState(statePath, '"stack" must be a supported Forge stack');
  }

  if (state.features !== undefined) {
    if (
      !state.features ||
      typeof state.features !== "object" ||
      Array.isArray(state.features)
    )
      throw invalidState(statePath, '"features" must be an object');
    for (const metadata of Object.values(state.features)) {
      if (
        !metadata ||
        typeof metadata !== "object" ||
        typeof metadata.version !== "string" ||
        typeof metadata.installedAt !== "string" ||
        !Number.isFinite(Date.parse(metadata.installedAt)) ||
        !metadata.files ||
        typeof metadata.files !== "object" ||
        Array.isArray(metadata.files) ||
        !Object.values(metadata.files).every(
          (hash) => typeof hash === "string" && /^[a-f0-9]{64}$/.test(hash),
        )
      ) {
        throw invalidState(statePath, "invalid feature metadata");
      }
    }
  }
  return {
    ...state,
    version: version as number,
    installed: [...new Set(installed)],
    ...(state.packageManager === undefined
      ? {}
      : { packageManager: state.packageManager as PackageManager }),
    ...(state.stack === undefined ? {} : { stack: state.stack as StackId }),
  };
}

function getStatePath(projectRoot: string) {
  return path.join(projectRoot, ".forge.json");
}

export async function readProjectState(
  projectRoot: string,
): Promise<ForgeProjectState> {
  const statePath = getStatePath(projectRoot);

  let contents: string;
  try {
    contents = await fs.readFile(statePath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { ...DEFAULT_STATE, installed: [] };
    }
    throw error;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(contents);
  } catch {
    throw invalidState(statePath, "malformed JSON");
  }

  return normalizeProjectState(parsed, statePath);
}

export async function writeProjectState(
  projectRoot: string,
  state: ForgeProjectState,
) {
  const statePath = await containedPath(projectRoot, ".forge.json");
  await atomicWrite(
    statePath,
    JSON.stringify(normalizeProjectState(state, statePath), null, 2) + "\n",
  );
}

export async function markInstalled(
  projectRoot: string,
  boilerplateId: string,
) {
  const state = await readProjectState(projectRoot);

  if (!state.installed.includes(boilerplateId)) {
    state.installed.push(boilerplateId);
  }

  await writeProjectState(projectRoot, state);
}

export async function isInstalled(projectRoot: string, boilerplateId: string) {
  const state = await readProjectState(projectRoot);

  return state.installed.includes(boilerplateId);
}

export async function setPackageManager(
  projectRoot: string,
  packageManager: PackageManager,
) {
  const state = await readProjectState(projectRoot);
  await writeProjectState(projectRoot, {
    ...state,
    packageManager,
  });
}

export async function setProjectMetadata(
  projectRoot: string,
  stack: StackId,
  packageManager: PackageManager,
) {
  const state = await readProjectState(projectRoot);
  await writeProjectState(projectRoot, {
    ...state,
    stack,
    packageManager,
  });
}
