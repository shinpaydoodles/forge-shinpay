import { Command } from "commander";
import { loadRegistry } from "../boilerplates/loader.js";
import { ForgeError } from "../utils/errors.js";
import { header } from "../utils/ui.js";

export const projectTemplates = [
  { id: "react-vite-ts", name: "React + Vite + TypeScript" },
  { id: "react-vite-js", name: "React + Vite + JavaScript" },
  { id: "expo-ts", name: "React Native + Expo + TypeScript" },
];
async function list(options: { search?: string; category?: string }) {
  header("Templates");
  const query = options.search?.toLowerCase() ?? "";
  const matches = (text: string) => text.toLowerCase().includes(query);
  if (!options.category || options.category === "project") {
    console.log("Project templates");
    for (const item of projectTemplates)
      if (matches(`${item.id} ${item.name}`))
        console.log(`  ${item.id.padEnd(20)} ${item.name}`);
  }
  const registry = await loadRegistry();
  const categories = [
    ...new Set(
      [...registry.values()].map((t) => t.manifest.category ?? "feature"),
    ),
  ].sort();
  for (const category of categories) {
    if (options.category && options.category !== category) continue;
    console.log(`\nAdd-ons: ${category}`);
    for (const { manifest: m } of registry.values())
      if (
        (m.category ?? "feature") === category &&
        matches(`${m.id} ${m.name} ${m.description ?? ""}`)
      ) {
        console.log(`  ${m.id.padEnd(20)} ${m.description ?? m.name}`);
        console.log(`    Supports: ${m.frameworks.join(", ")}`);
      }
  }
  console.log(
    "\nUse forge templates info <template> for installation details.",
  );
}
async function info(id: string) {
  const project = projectTemplates.find((t) => t.id === id);
  if (project) {
    header(project.name);
    console.log(`Project template\nCreate: forge new my-app --stack ${id}`);
    return;
  }
  const item = (await loadRegistry()).get(id);
  if (!item)
    throw new ForgeError(
      "Unknown template. Run forge templates list.",
      "UNKNOWN_TEMPLATE",
    );
  const m = item.manifest;
  header(m.name);
  console.log(
    `${m.description ?? ""}\nType: Add-on (${m.category ?? "feature"})\nVersion: ${m.version ?? "1.0.0"}\nSupports: ${m.frameworks.join(", ")}\nDependencies: ${(m.dependencies ?? []).join(", ") || "None"}\nDevelopment dependencies: ${(m.devDependencies ?? []).join(", ") || "None"}\nPrerequisites: ${(m.requires ?? []).join(", ") || "None"}\nConflicts: ${(m.conflicts ?? []).join(", ") || "None"}`,
  );
  for (const [label, url] of [
    ["Documentation", m.documentationUrl],
    ["Component", m.componentUrl],
    ["Preview", m.previewUrl],
  ])
    if (url) console.log(`${label}: ${url}`);
  console.log(`\nInstall: forge add ${id}\nPreview: forge add ${id} --dry-run`);
}
export const templatesCommand = new Command("templates")
  .description("Browse project templates and add-on features")
  .option("--search <text>", "Filter names and descriptions")
  .option("--category <category>", "Filter project, feature or ui")
  .action((_options, command: Command) => list(command.optsWithGlobals()));
templatesCommand
  .command("list")
  .description("List available templates")
  .option("--search <text>", "Filter names and descriptions")
  .option("--category <category>", "Filter category")
  .action((_options, command: Command) => list(command.optsWithGlobals()));
templatesCommand
  .command("info <template>")
  .description("Show requirements, documentation and installation instructions")
  .action(info);
