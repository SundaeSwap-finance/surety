#!/usr/bin/env bun
import { check } from "./check";
import { configName } from "./config";
import { init } from "./init/init";

const usage = `Usage:
  surety init                           write the rules for agents, and a starter config if there is none
  surety check [--config <file>]        decide whether the work may ship`;

const findConfig = async (options: string[]): Promise<string> => {
  if (options.length) return options[1];
  if (await Bun.file(configName).exists()) return configName;
  console.error(`No ${configName} here. Run surety init, or pass one with --config.`);
  process.exit(2);
};

const [command, ...options] = process.argv.slice(2);
const explicitConfig = options.length === 2 && options[0] === "--config" && options[1]?.trim();

try {
  if (command === "init" && !options.length) {
    await init(process.cwd());
  } else if (command === "check" && (!options.length || explicitConfig)) {
    process.exit((await check(await findConfig(options))) ? 0 : 1);
  } else {
    console.error(usage);
    process.exit(2);
  }
} catch (error) {
  console.error(`  ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
