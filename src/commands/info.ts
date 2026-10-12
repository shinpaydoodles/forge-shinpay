import { Command } from "commander";
import path from "node:path";
import { detectProject } from "../project/detector.js";
import { getForgeConfig } from "../config/forge.js";
import { readProjectState } from "../project/state.js";
import { inspectPackageManager } from "../project/package-manager.js";
import { header } from "../utils/ui.js";

export const infoCommand = new Command("info")
  .description("Show detected project and Forge configuration")
  .option("--json", "Machine-readable project information")
  .action(async (options: { json?: boolean }) => {
    const project = await detectProject();
    const config = getForgeConfig();
    const state = await readProjectState(project.root);
    const manager = await inspectPackageManager(project.root);
    if (options.json) {
      console.log(
        JSON.stringify(
          {
            project,
            state: {
              version: state.version,
              stack: state.stack,
              installed: state.installed,
            },
            config,
            warnings: manager.warnings,
          },
          null,
          2,
        ),
      );
      return;
    }
    header("Project information");
    console.log(
      `Project: ${path.basename(project.root)}\nFramework: ${project.framework}\nLanguage: ${project.language}\nStyling: ${project.styling}\nPackage manager: ${project.packageManager}\nTracked features: ${state.installed.join(", ") || "None"}\n\nBuilt-in templates: ${config.builtinBoilerplatesRoot}\nCustom template location (not auto-loaded): ${config.customBoilerplatesRoot}`,
    );
    for (const warning of manager.warnings) console.log(`[WARN] ${warning}`);
  });
