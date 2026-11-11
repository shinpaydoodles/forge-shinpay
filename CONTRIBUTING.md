# Contributing

Preserve existing functionality and user files. Keep changes narrow, build and manually verify affected workflows, and use conventional commits. Never force install dependencies to bypass peer conflicts.

## Local workflow

Use Node 22.13+ in the 22.x line or Node 24+, then run:

```sh
npm ci
npm run build
node bin/forge.js --help
node bin/forge.js templates list
```

Use `npm.cmd` in PowerShell if script execution is blocked. `npm run dev -- --help` runs TypeScript directly. `build` compiles with strict TypeScript checks; the `prepack` lifecycle hook invokes it before npm packaging. Built-in templates are packaged directly from `boilerplates/` through package.json's `files` list, so no copy script is needed.

## Architecture

- `commands/`: Commander arguments, prompts, output and exit status.
- `project/destination.ts`: project names, destination classification, permissions.
- `project/detector.ts`: saved stack metadata and fallback filesystem detection.
- `project/package-manager.ts`: selection evidence, command building and process execution.
- `project/state.ts`: backward-compatible version-1 normalization and atomic writes.
- `boilerplates/manifest.ts`: runtime schema, URLs, package specs and path validation.
- `boilerplates/loader.ts`: manifest loading, graph validation and stable prerequisite order.
- `boilerplates/plan.ts`: read-only feature assessment, dependency checks and file planning.
- `boilerplates/installer.ts`: lock, stale-plan checks, dependency execution, exclusive file creation, rollback and state commit.
- `utils/files.ts`: path containment, JSON reads and atomic file writes.
- `generators/`: official generator invocation in staging.
- `setup/tailwind.ts`: fresh-project Tailwind setup, preserving CSS and restoring configuration on failure.

The planner accepts a registry and the installer accepts a process runner. These interfaces remain unchanged by the temporary removal of automated testing infrastructure. Preserve the planning, validation and recovery behavior when adding features.

## Adding or changing a template

Keep it within the current supported stack unless framework expansion is explicitly part of the task. Update template.json, template files, documentation and registry metadata together. Verify directory mappings cannot copy protected metadata or follow symlinks. Use source-relative imports that compile under generated TypeScript defaults.

Only manifest fields with implemented behavior belong in the schema. No lifecycle scripts or arbitrary commands. Manually verify prerequisites, conflicting features, repeated installations, customized files and failure recovery in disposable projects.

Do not put tokens, private credentials, personal data or production environment files in example projects or state. Generated Supabase clients must use public browser credentials only.

## QA scope

The dedicated automated suite, smoke scripts, lint/format tooling and verification CI are temporarily removed. Testing and CI will be rebuilt later. There is no automated regression gate, and a successful build does not prove end-to-end behavior or production readiness.

For each change, compile with `npm run build`, launch the CLI, inspect command help and the template catalog, and manually exercise affected workflows in a disposable project. Check preservation of existing files and recovery when relevant. Report the actual platform and package managers exercised; prior Windows results do not establish Linux/macOS coverage.

Before publishing, inspect `npm pack --dry-run`, install the tarball in a temporary consumer, verify built-in templates are included, and resolve license/package-name ownership. Publishing and pushing require explicit authorization.
