#!/usr/bin/env node
import { Command } from "commander";
import { readFileSync } from "node:fs";
import { newCommand } from "./commands/new.js";
import { addCommand } from "./commands/add.js";
import { infoCommand } from "./commands/info.js";
import { doctorCommand } from "./commands/doctor.js";
import { templatesCommand } from "./commands/templates.js";
import { safeMessage } from "./utils/errors.js";
import { cancelOperation, cancellationSignal } from "./utils/cancellation.js";

const pkg = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
) as { version: string };
const program = new Command()
  .name("forge")
  .description("Project scaffolding and developer tooling")
  .version(pkg.version);
program
  .addCommand(newCommand)
  .addCommand(addCommand)
  .addCommand(infoCommand)
  .addCommand(templatesCommand);
program
  .command("doctor")
  .description("Read-only project diagnostics (exit 1 on failures)")
  .option("--json", "Machine-readable diagnostics")
  .option("--verbose", "Show suggested repair commands")
  .action((options: { json?: boolean; verbose?: boolean }) =>
    doctorCommand(options),
  );
process.once("SIGINT", cancelOperation);
try {
  await program.parseAsync();
} catch (error) {
  if (
    cancellationSignal.aborted ||
    (error instanceof Error &&
      (error.name === "ExitPromptError" || error.name === "AbortPromptError"))
  ) {
    console.error("Operation cancelled.");
    process.exitCode = 130;
    if (
      error instanceof Error &&
      !["ExitPromptError", "AbortPromptError"].includes(error.name)
    )
      console.error(safeMessage(error));
  } else {
    const message = safeMessage(error);
    if (process.argv.includes("--json"))
      console.log(JSON.stringify({ error: message }));
    else {
      console.error(`Forge: ${message}`);
      if (error instanceof Error && error.cause)
        console.error(`Cause: ${safeMessage(error.cause)}`);
    }
    process.exitCode = 1;
  }
} finally {
  process.removeListener("SIGINT", cancelOperation);
}
