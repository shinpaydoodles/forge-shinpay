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
  const groups = new Map<string, string[]>();
  const projects = projectTemplates.filter((item) => matches(`${item.id} ${item.name}`));
  if (projects.length && (!options.category || options.category === "project"))
    groups.set("Project templates", projects.map((item) => `  ${item.id.padEnd(20)} ${item.name}`));
  for (const { manifest } of (await loadRegistry()).values()) {
    const category = manifest.category ?? "feature";
    if (options.category && options.category !== category) continue;
    if (!matches(`${manifest.id} ${manifest.name} ${manifest.description ?? ""}`)) continue;
    const title = `Add-ons: ${category}`;
    const rows = groups.get(title) ?? [];
    rows.push(`  ${manifest.id.padEnd(20)} ${manifest.description ?? manifest.name}\n    Supports: ${manifest.frameworks.join(", ")}`);
    groups.set(title, rows);
  }
  if (!groups.size) {
    console.log("No templates match your filters.");
    return;
  }
  for (const [title, rows] of groups) console.log([title, ...rows].join("\n"));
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
