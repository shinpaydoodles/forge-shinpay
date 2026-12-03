# Forge

Forge scaffolds projects and installs reusable feature files with a reviewed installation plan.

## Requirements and installation

Use Node.js 22.13+ within the 22.x line, or Node.js 24+. Install npm, pnpm, Yarn, or Bun before selecting it. Prior checks exercised Windows PowerShell; Windows CMD and POSIX commands are supported by the implementation, but Linux/macOS execution remains unverified.

This repository is a release candidate. The npm package name remains `project-cli`; this work does not publish or claim availability of a public Forge package.

```sh
npm ci
npm run build
npm link
forge --help
```

If PowerShell blocks npm.ps1, use `npm.cmd` (and `npx.cmd`) instead. No execution-policy change is needed.

## Supported templates

| Kind    | ID             | Support                                       |
| ------- | -------------- | --------------------------------------------- |
| Project | react-vite-ts  | React + Vite + TypeScript                     |
| Project | react-vite-js  | React + Vite + JavaScript                     |
| Project | expo-ts        | Expo SDK 58 + TypeScript with Expo Router and web support |
| Add-on  | zustand        | React + Vite + TypeScript                     |
| Add-on  | tanstack-query | React + Vite + TypeScript                     |
| Add-on  | supabase       | React + Vite + TypeScript                     |
| Add-on  | supabase-auth  | Requires the Supabase add-on                  |
| Add-on  | ui-states      | Loading, error and empty components           |

Tailwind is a project-creation option for React + Vite. It is tracked by doctor but is not an add-on catalog entry. Laravel detection remains available; creation is not offered because no Laravel generator exists.

## Create a project

```sh
forge new
forge new my-app
forge new my-app --stack react-vite-ts --package-manager npm --tailwind --features zustand,tanstack-query --yes
forge new mobile-app --stack expo-ts --package-manager pnpm --yes
forge new simple-app --stack react-vite-js --no-tailwind --yes
```

Names use lowercase letters, numbers, hyphens and underscores, start with a letter or number, and have at most 100 characters. Paths, Windows device names and linked destinations are rejected. Create nested projects by first changing into their parent directory.

Interactive creation shows a summary and asks for confirmation. `--yes` defaults to React + Vite + TypeScript, npm, no Tailwind, and no optional features unless specified.

An existing nonempty project offers add, inspect, rename and cancel choices. Noninteractive creation rejects it without changing its data. An existing empty directory is handled separately and populated only after confirmation.

Generation takes place in a sibling `.forge-create-*` staging directory. Forge rechecks the destination before publishing. If publication fails after Forge removes an empty destination, Forge attempts to recreate that directory and reports the staging path for recovery. A staging cleanup warning identifies the directory that needs attention.

For pnpm, Forge publishes the generated sources first, then installs the project, Tailwind dependencies, and requested features at the final path. This keeps Windows junctions and command shims valid. If setup fails after publication, Forge retains the project and reports its location. Inside that directory, review `package.json`, `pnpm-lock.yaml`, and `.forge.json`. Retry the base install with `pnpm install --ignore-scripts`. If Tailwind was requested, check for the `tailwindcss` and `@tailwindcss/vite` development dependencies. Use `forge add <feature> --repair --yes` for incomplete add-ons.

Forge uses official [Vite](https://vite.dev/guide/) and [Expo](https://docs.expo.dev/more/create-expo/) generators. They require network access and execute their own generator code. Dependency lifecycle scripts are disabled during Forge-managed install commands. Packages requiring such scripts may need a separate, explicitly reviewed setup step.

For `expo-ts`, Forge pins `create-expo@5.1.10` and `expo-template-default@58.0.37`. npm and Yarn use `npx` to launch the generator. The selected package manager installs the app dependencies and records their resolved versions in its lockfile.

## Add, verify and repair features

Run inside the target project:

```sh
forge add
forge add zustand
forge add zustand tanstack-query --yes
forge add supabase-auth --dry-run
forge add zustand --verify
forge add zustand --repair --yes
forge add supabase --keep-existing --yes
```

Interactive selection groups features by category and labels tracked or incompatible entries. Prerequisites are resolved in a stable order; Supabase Auth includes Supabase automatically. Shared dependencies install once.

The plan lists feature status, prerequisites, dependencies, file operations, metadata changes, conflicts and manager commands. `--dry-run` neither writes files nor invokes the manager. `--verify` is read-only. It exits 0 when the requested features are complete and package-manager settings agree. It exits 1 for incomplete features or conflicting package-manager settings, including competing lockfiles. Use `forge doctor` to check environment variables and application wiring.

A package alone is not a complete feature. Forge checks recorded state, dependencies and generated files. Repeated complete installs skip package commands and file writes. Repair creates missing files and installs missing packages, preserving customized files. It does not rewrite user code or rewire providers.

Successful installs, repairs, and duplicate skips exit 0. A duplicate skip displays any package-manager conflict and leaves the project untouched. In the duplicate menu, Verify and Repair recheck the project using the same workflows as `--verify` and `--repair`. A package-manager conflict blocks either workflow and any attempted install with exit 1. Failed installations also exit 1.

Conflicting untracked files offer keep or cancel. `--keep-existing` explicitly preserves them; it never means overwrite. File contents you retain may require manual compatibility review. There is no automatic backup-and-replace or diff viewer in this release.

Dependencies declared in either dependencies or devDependencies are recognized. Existing package scopes are preserved. Manifests may separately request new development dependencies. Built-in features require Supabase JS 2.x, Zustand 5.x and TanStack Query 5.x. Installed resolutions remain recorded in the selected manager's lockfile. Semver requirements are checked conservatively: an existing declared range must be a subset of the requested range; unsupported URL/workspace specs with a constrained requirement need manual review.

## Package manager selection

Precedence: explicit command selection, `.forge.json`, package.json `packageManager`, lockfiles, then npm. Recognized lockfiles include npm shrinkwrap, npm, pnpm, Yarn, and both Bun lock formats.

Doctor reports conflicting evidence. Installation stops on conflicting metadata or lockfiles so Forge cannot create a competing lockfile. Align your metadata and intentionally retain the correct lockfile before retrying. Forge never deletes lockfiles to resolve a conflict.

Availability is checked before installation. Process arguments are passed as arrays without shell interpolation. There is no forced peer-dependency bypass. Yarn Classic receives `--ignore-scripts`; modern Yarn uses `YARN_ENABLE_SCRIPTS=false`.

V1 supports modern Yarn projects with the conventional `node_modules` layout. For a new project using Yarn 2 or later, `forge new` creates a project-local `.yarnrc.yml` containing `nodeLinker: node-modules` before the first dependency install. Yarn Classic uses its own defaults. Existing projects keep their linker configuration when adding or repairing features. Full Plug'n'Play support is deferred.

## Discover templates

```sh
forge templates
forge templates list
forge templates list --search auth
forge templates list --category feature
forge templates info zustand
forge templates info react-vite-ts
```

Details include supported stacks, dependencies, prerequisites, conflicts, installation commands and official documentation links where available. Metadata can also provide HTTPS component and preview links. Forge does not scrape or render component websites in the terminal.

## Inspect and diagnose

```sh
forge info
forge info --json
forge doctor
forge doctor --verbose
forge doctor --json
```

Doctor is read-only and performs local checks for the Node version, manager availability, lockfile consistency, JSON validity, detected framework, tracked features, dependencies, generated files and interrupted installation markers. It checks Tailwind configuration and Supabase environment-variable names without printing values.

If configuration is damaged, independent checks continue and `--json` still returns `checks` and `summary`. Dependency checks inspect declarations in `package.json`. Run the project build and exercise the feature to verify that the packages are installed and working.

Provider checks look for AuthProvider and QueryProvider JSX in main/App files. This is a static heuristic; alternate entry points require manual verification. Supabase variables may instead be supplied by your build environment. A present value is not proof of a valid credential.

Exit codes: 0 for success or warnings, 1 for failures, and 130 for handled cancellation. JSON output contains no branding or spinners. There is no `doctor --fix`; `--verbose` suggests reviewable repair commands.

After installing Query or Auth, wire the generated provider into your application and configure Supabase locally as needed. Forge does not silently edit your React tree.

## Project state

Existing version-1 files and older files without an explicit version remain supported:

```json
{
  "version": 1,
  "installed": ["zustand"],
  "stack": "react-vite-ts",
  "packageManager": "npm"
}
```

New installs also store a `features` object containing template version, installation timestamp and SHA-256 hashes for generated or identical files. Unknown top-level fields are preserved. Duplicate feature IDs are normalized. Missing state is read as an empty project without creating a file.

Writes use a temporary file, flush, and rename. Corrupt or unsupported future versions stop changes and require user repair. Never store secrets in Forge state. Legacy tracked files with custom contents are preserved, even when they predate file hashes.

## Failure recovery

Forge acquires `.forge-install.lock` during an add-on installation. This records intended new file paths and hashes, not credentials. Caught failures roll back newly created, unchanged Forge files and leave existing files intact. Files modified by another actor are retained for manual review.

Forge commits `.forge.json` after dependency installation and feature file creation succeed. If an earlier step fails, Forge leaves the state file as it finds it, including concurrent edits. If a dependency install was attempted, the package manager may have changed `package.json`, lockfiles, caches, or `node_modules` even if Forge removed every feature file it created. Inspect those changes before retrying.

After a hard interruption, inspect `.forge-install.lock` and its listed files. Confirm no Forge process is running before manually removing a stale marker. Do not blindly remove an active lock. Partial generated files are reviewed as conflicts on retry. Normal Ctrl+C attempts graceful cancellation; forced process termination requires this recovery procedure.

## Manifests and contributions

Built-in templates live under `boilerplates/<category>/<name>/`:

```text
template.json
README.md
AGENT.md
files/
```

Example:

```json
{
  "id": "example-feature",
  "name": "Example Feature",
  "version": "1.0.0",
  "description": "Example generated files.",
  "category": "feature",
  "frameworks": ["react-vite-ts"],
  "requires": [],
  "conflicts": [],
  "dependencies": ["example-package@^1.0.0"],
  "devDependencies": [],
  "documentationUrl": "https://example.com/docs",
  "files": [
    { "source": "./files/example.ts", "destination": "./src/lib/example.ts" }
  ]
}
```

Both file arrays and the original single file-mapping object are accepted. IDs, strings, versions, dependency specs, URLs, prerequisites and paths are validated. Circular/unknown prerequisites, conflicting features, missing files, traversal, symlinks and protected metadata destinations fail before installation.

Only registry package names and optional semver ranges are accepted. Script hooks and arbitrary configuration operations are unsupported and rejected. No community code is executed through manifests.

The global `~/.forge/boilerplates` location remains informational; custom directories are **not automatically loaded**. To contribute a template, add it to the built-in registry, use the same parser, and manually verify its installation in a disposable project.

## Development and limitations

```sh
npm run build
npm run dev -- --help
node bin/forge.js --help
node bin/forge.js templates list
```

Compile the CLI and exercise affected workflows in disposable projects before merging changes.

`build` runs the strict TypeScript compiler and emits the CLI into `dist/`; `dev` runs the source through tsx. The `prepack` lifecycle hook builds before npm packaging. Built-in templates remain in the package-root `boilerplates/` directory and are included through package.json's `files` list; no template-copy step is required.

Read [CONTRIBUTING.md](CONTRIBUTING.md) for architecture and development guidance.

The package metadata declares ISC, but the repository does not yet contain an owner-approved LICENSE file. Resolve licensing and the public package name before publication.
