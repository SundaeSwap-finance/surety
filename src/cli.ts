#!/usr/bin/env bun
import { check } from "./check";
import { configName } from "./config";
import { init } from "./init/init";
import { Cancelled, starterConfig } from "./init/questions";
import { install } from "./install";
import { color, command as highlight, errorColor, finish } from "./terminal";

const commands = {
  init: ["[--verify lean|screen|both]", "Inspect the repository and set up verification"],
  install: ["[--verify lean|screen|both]", "Install missing host tools"],
  check: ["[--config <file>] [--no-cache]", "Verify the configured specs and screens"],
};

const usage = Object.entries(commands).map(([name, [args]]) => `  surety ${name} ${args}`).join("\n");

const help = (topic?: string) => {
  console.log(`\n  ${color.bold(color.cyan("Surety"))}  ${color.dim("Verify Lean logic and screen contracts")}\n`);
  for (const [name, [args, description]] of Object.entries(commands)) {
    if (!topic || name === topic) {
      console.log(`  ${highlight(`surety ${name} ${args}`)}\n    ${description}\n`);
    }
  }
  if (topic === "init") {
    console.log(`  ${color.bold("Starter config")}  ${color.dim(configName)}\n`);
    for (const row of starterConfig("both").trim().split("\n")) {
      const [key, ...rest] = row.split(" = ");
      const value = rest.join(" = ");
      console.log(!row ? "" : value ? `    ${color.cyan(key)} = ${color.yellow(value)}` : `    ${color.magenta(row)}`);
    }
    console.log();
  } else if (topic === "install") {
    console.log("  Installs missing tools without prompting. Uses the project settings\n  or defaults to both checks when there is no config.\n");
  } else {
    if (topic === "check") {
      console.log(`  Reuses successful proofs and screen sessions when their inputs match.\n  Use ${color.magenta("--no-cache")} to rerun all checks and refresh the cache.\n`);
    }
    console.log(`  ${color.bold("Examples")}`);
    console.log(`    ${highlight(topic ? "surety check" : "surety init --verify screen")}`);
    console.log(`    ${highlight("surety check --config app/h.surety.toml")}`);
    if (topic === "check") console.log(`    ${highlight("surety check --no-cache")}`);
    console.log();
  }
};

const findConfig = async (options: string[]): Promise<string> => {
  if (options.length) return options[1];
  if (await Bun.file(configName).exists()) return configName;
  console.error(`  ${errorColor.red("Missing")}  ${configName}. Run ${errorColor.cyan("surety init")}, or pass one with --config.`);
  process.exit(2);
};

const [command, ...options] = process.argv.slice(2);
const checkOptions = options[0] === "--no-cache" ? options.slice(1) : options.at(-1) === "--no-cache" ? options.slice(0, -1) : options;
const explicitConfig = checkOptions.length === 2 && checkOptions[0] === "--config" && checkOptions[1]?.trim() && !checkOptions[1].startsWith("--");
const verify = options[1];
const explicitMode = options.length === 2 && options[0] === "--verify" && (verify === "lean" || verify === "screen" || verify === "both");
const helpFlag = (value: string) => value === "--help" || value === "-h";

try {
  if ((!command || helpFlag(command) || command === "help") && !options.length) {
    help();
  } else if (Object.hasOwn(commands, command) && options.length === 1 && helpFlag(options[0])) {
    help(command);
  } else if (command === "init" && (!options.length || explicitMode)) {
    await init(process.cwd(), explicitMode ? verify : undefined);
  } else if (command === "install" && (!options.length || explicitMode)) {
    await install(process.cwd(), explicitMode ? verify : undefined);
  } else if (command === "check" && (!checkOptions.length || explicitConfig)) {
    process.exit((await check(await findConfig(checkOptions), options.includes("--no-cache"))) ? 0 : 1);
  } else {
    console.error(`${errorColor.bold("Usage")}\n${usage}\n\n  Run ${errorColor.cyan("surety --help")} for examples.`);
    process.exit(2);
  }
} catch (error) {
  if (error instanceof Cancelled) {
    finish(color.yellow("Setup cancelled."));
    process.exit(130);
  }
  console.error(`  ${errorColor.bold(errorColor.red("Error"))}  ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
