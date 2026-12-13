#!/usr/bin/env bun
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { check } from "./check";
import { configName } from "./config";
import { init } from "./init/init";
import { Cancelled, starterConfig } from "./init/questions";
import { install } from "./install";
import { printable } from "./report";
import { rules } from "./snapshot";
import { color, command as highlight, errorColor, finish } from "./terminal";

const commands = {
  init: ["[--verify lean|screen|both]", "Inspect the repository and set up verification"],
  install: ["[--verify lean|screen|both]", "Install the pinned Lean toolchain when needed"],
  pin: ["[--config <file>]", "Print the digest of the configuration and contracts"],
  check: ["[--config <file>] [--no-cache]", "Check the project locally without publishing artifacts"],
  coverage: ["[--config <file>]", "Run fresh checks and report gaps in sampled screen coverage"],
  validate: ["--expect <sha256> [--config <file>] [--out <new-directory>]", "Verify against an approved digest for acceptance"],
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
    console.log("  Uses the project settings or defaults to both checks. Installs missing\n  tools without prompting. Screen checks use the bundled Bun runtime.\n");
  } else {
    if (topic === "check") {
      console.log(`  Reuses successful proofs and screen sessions when their inputs match.\n  Use ${color.magenta("--no-cache")} to rerun all checks and refresh the cache.\n`);
    } else if (topic === "pin" || topic === "validate") {
      console.log(`  Save the output of ${highlight("surety pin")} before assigning work.\n  Validation runs fresh checks against that digest.\n`);
    }
    console.log(`  ${color.bold("Examples")}`);
    const examples = [
      "surety init --verify screen",
      "surety pin",
      "surety check --config app/h.surety.toml",
      "surety check --no-cache",
      "surety coverage",
      'surety validate --expect "$SURETY_PIN" --out release',
    ];
    for (const example of examples) {
      if (!topic || example.startsWith(`surety ${topic}`)) console.log(`    ${highlight(example)}`);
    }
    console.log();
  }
};

const [command, ...args] = process.argv.slice(2);

const explainPin = (configPath: string, expected?: string) => {
  const problem =
    expected === undefined
      ? "surety validate requires --expect with an approved SHA-256 digest."
      : !expected.trim()
        ? "--expect is empty. If you used $SURETY_PIN, check that it is set."
        : "--expect must contain exactly 64 lowercase hexadecimal characters.";
  console.error(`  ${problem}
  Config path    ${printable(resolve(configPath))}

  Local feedback    surety check
  Acceptance        surety validate --expect "$SURETY_PIN"
  Use the digest you saved with surety pin before assigning the work.`);
};

const helpFlag = (value: string) => value === "--help" || value === "-h";

const showUsage = () => {
  console.error(`${errorColor.bold("Usage")}\n${usage}\n\n  Run ${errorColor.cyan("surety --help")} for examples.`);
  process.exitCode = 2;
};

const run = async () => {
  if ((!command || helpFlag(command) || command === "help") && !args.length) return help();
  if (!Object.hasOwn(commands, command)) return showUsage();
  if (args.length === 1 && helpFlag(args[0])) return help(command);
  if (command === "init" || command === "install") {
    const setup = command === "init" ? init : install;
    if (!args.length) return setup(process.cwd());
    const verify = args[1];
    if (args.length !== 2 || args[0] !== "--verify" || (verify !== "lean" && verify !== "screen" && verify !== "both")) {
      return showUsage();
    }
    return setup(process.cwd(), verify);
  }

  if (command === "validate") {
    const index = args.indexOf("--expect");
    if (index !== -1 && (args[index + 1] === undefined || args[index + 1].startsWith("--"))) args[index] = "--expect=";
  }
  let options;
  try {
    options = parseArgs({
      tokens: true,
      args,
      options: {
        config: { type: "string" },
        expect: { type: "string" },
        out: { type: "string" },
        "no-cache": { type: "boolean" },
      },
    });
  } catch {
    return showUsage();
  }
  const { values, tokens } = options;
  const names = tokens.flatMap((token) => (token.kind === "option" ? [token.name] : []));
  if (new Set(names).size !== names.length || values.config?.trim() === "" || values.out?.trim() === "") return showUsage();
  const configPath = values.config ?? configName;
  const { expect: expected, out, "no-cache": refresh } = values;
  if (refresh && command !== "check") return showUsage();
  if (command !== "validate" && (expected !== undefined || out !== undefined)) {
    console.error('  Only surety validate accepts --expect or --out. Run surety validate --expect "$SURETY_PIN" with your saved digest.');
    process.exitCode = 2;
  } else if (command === "pin") {
    console.log((await rules(configPath)).pin);
  } else if (command === "check" || command === "coverage") {
    process.exitCode = (await check({ configPath, mode: command, refresh })) ? 0 : 1;
  } else if (command === "validate") {
    if (expected && /^[0-9a-f]{64}$/.test(expected)) {
      process.exitCode = (await check({ configPath, mode: command, expected, out })) ? 0 : 1;
    } else {
      explainPin(configPath, expected);
      process.exitCode = 2;
    }
  }
};

try {
  await run();
} catch (error) {
  if (error instanceof Cancelled) {
    finish(color.yellow("Setup cancelled."));
    process.exitCode = 130;
  } else {
    const message = printable(error instanceof Error ? error.message : String(error));
    console.error(`  ${errorColor.bold(errorColor.red("Error"))}  ${message}`);
    process.exitCode = 1;
  }
}
