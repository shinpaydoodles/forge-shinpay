import chalk from "chalk";
import { ForgeError } from "./errors.js";

export function header(title: string) {
  if (process.env.NO_COLOR !== undefined || !process.stdout.isTTY)
    chalk.level = 0;
  console.log(`\n${chalk.blue("  ___\n _| |___\n \\_____/\n   | |")}`);
  console.log(`${chalk.bold("FORGE")}  ${title}\n`);
}
export function requireInteractive() {
  if (!process.stdin.isTTY || !process.stdout.isTTY)
    throw new ForgeError(
      "Interactive input is unavailable. Supply command arguments and --yes; use --help for options.",
      "INPUT_REQUIRED",
    );
}
