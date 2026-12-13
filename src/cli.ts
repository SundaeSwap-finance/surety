#!/usr/bin/env bun
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { check } from "./check";
import { configName } from "./config";
import { init } from "./init/init";
import { printable } from "./report";
import { rules } from "./snapshot";

const usage = `Usage:
  surety init
  surety pin [--config <file>]
  surety check [--config <file>]
  surety coverage [--config <file>]
  surety validate --expect <sha256> [--config <file>] [--out <new-directory>]

  Run check for local feedback or coverage to see gaps.
  Run validate with the digest saved from surety pin for acceptance.`;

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

try {
  if (command === "validate") {
    const index = args.indexOf("--expect");
    if (index !== -1 && (args[index + 1] === undefined || args[index + 1].startsWith("--"))) args[index] = "--expect=";
  }
  const { values, tokens } = parseArgs({
    tokens: true,
    args,
    options: { config: { type: "string" }, expect: { type: "string" }, out: { type: "string" } },
  });
  const names = tokens.flatMap((token) => (token.kind === "option" ? [token.name] : []));
  if (new Set(names).size !== names.length || values.config?.trim() === "" || values.out?.trim() === "") throw new Error(usage);
  const configPath = values.config ?? configName;
  const { expect: expected, out } = values;
  if (command === "--help" && !args.length) {
    console.log(usage);
  } else if (command === "init" && !args.length) {
    await init(process.cwd());
  } else if (command === "pin" && expected === undefined && out === undefined) {
    console.log((await rules(configPath)).pin);
  } else if (command === "check" || command === "coverage") {
    if (expected !== undefined || out !== undefined) {
      console.error('  Only surety validate accepts --expect or --out. Run surety validate --expect "$SURETY_PIN" with your saved digest.');
      process.exitCode = 2;
    } else {
      process.exitCode = (await check({ configPath, mode: command })) ? 0 : 1;
    }
  } else if (command === "validate") {
    if (expected && /^[0-9a-f]{64}$/.test(expected)) {
      process.exitCode = (await check({ configPath, mode: command, expected, out })) ? 0 : 1;
    } else {
      explainPin(configPath, expected);
      process.exitCode = 2;
    }
  } else {
    console.error(usage);
    process.exitCode = 2;
  }
} catch (error) {
  console.error(`  ${printable(error instanceof Error ? error.message : String(error))}`);
  process.exitCode = 1;
}
