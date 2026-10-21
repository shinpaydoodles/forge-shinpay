# Contributing

Preserve existing functionality and user files. Keep changes narrow, run relevant tests, and use conventional commits. Never force install dependencies to bypass peer conflicts.

## Local workflow

Use Node 22.13+ in the 22.x line or Node 24+, then run:

```sh
npm ci
npm run check
npm run pack:check
```

Use `npm.cmd` in PowerShell if script execution is blocked. `npm run dev -- --help` runs TypeScript directly. `npm run format` applies formatting. The optional `npm run test:smoke` installs packages from the network in a fresh temporary directory.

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

The planner accepts a registry and the installer accepts a process runner for offline tests. Avoid executing network installations in unit tests. Tests should assert external behavior and preserved data, not implementation details.

## Adding or changing a template

Keep it within the current supported stack unless framework expansion is explicitly part of the task. Update template.json, template files, documentation and registry metadata together. Verify directory mappings cannot copy protected metadata or follow symlinks. Use source-relative imports that compile under generated TypeScript defaults.

Only manifest fields with implemented behavior belong in the schema. No lifecycle scripts or arbitrary commands. Test prerequisites, conflicting features, repeated installations, customized files and failure recovery.

Do not put tokens, private credentials, personal data or production environment files in fixtures or state. Generated Supabase clients must use public browser credentials only.

## QA scope

`npm run lint` combines JavaScript ESLint and strict TypeScript checking. TypeScript ESLint adoption is blocked on compatibility with TypeScript 7; do not downgrade or force incompatible tooling without an explicit migration decision.

CI is configured for Windows, Linux and macOS on Node 22 and 24. A configured matrix is not evidence of a completed remote run. Report the actual platform and package managers exercised.

Before publishing, inspect `npm pack --dry-run`, install the tarball in a temporary consumer, verify built-in templates are included, and resolve license/package-name ownership. Publishing and pushing require explicit authorization.
