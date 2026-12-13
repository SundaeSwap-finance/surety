import { join } from "node:path";
import type { Boundary, ExportSignature } from "../boundary";
import type { Config, ModuleConfig } from "../config";
import { Rejected, runOrReject } from "../run";
import type { Workspace } from "./workspace";
import sampler from "./sampler.lean" with { type: "text" };

const tag = "SURETY-SAMPLE";

const samplingLoop = (
  { symbol, params }: ExportSignature,
  { module, seed, samples }: { module: ModuleConfig; seed: bigint; samples: number },
) => {
  const names = params.map((_, index) => `a${index}`);
  const field = symbol.slice(module.name.length + 1);
  return [
    "#eval show IO Unit from do",
    `  let mut state : UInt64 := ${seed}`,
    `  for i in [0:${samples}] do`,
    ...names.map((name) => `    let ${name} := suretySample i state; state := state + suretyStep`),
    `    IO.println s!"${tag} ${symbol} ${names.map((name) => `{${name}}`).join(" ")} {${module.name}.verified.${field} ${names.join(" ")}}"`,
  ].join("\n");
};

type WasmFunction = (...args: bigint[]) => bigint;

export const matchWasm = async ({
  config,
  module,
  boundary,
  workspace,
  wasm,
}: {
  config: Config;
  module: ModuleConfig;
  boundary: Boundary;
  workspace: Workspace;
  wasm: Uint8Array<ArrayBuffer>;
}) => {
  const { samples } = config.lean!;
  const seed = crypto.getRandomValues(new BigUint64Array(1))[0];
  const file = join(workspace.root, `${module.name}Samples.lean`);
  const loops = boundary.exports.map((signature) => samplingLoop(signature, { module, seed, samples }));
  await Bun.write(file, [`import Spec.${module.name}\nimport Impl.${module.name}\n`, sampler, ...loops].join("\n"));

  const output = await runOrReject({
    command: ["lake", "env", "lean", file],
    cwd: workspace.root,
    failure: "Lean could not evaluate the exported functions",
  });
  const { instance } = await WebAssembly.instantiate(wasm);
  const remaining = new Map(boundary.exports.map(({ symbol, params }) => [symbol, { arity: params.length, count: samples }]));
  const lines = output.split("\n").filter((line) => line.startsWith(`${tag} `));
  for (const line of lines) {
    const [symbol, ...numbers] = line.slice(tag.length + 1).split(" ");
    const target = remaining.get(symbol);
    if (
      !target ||
      target.count === 0 ||
      numbers.length !== target.arity + 1 ||
      numbers.some((n) => !/^\d+$/.test(n) || BigInt(n) >= 1n << 64n)
    ) {
      throw new Rejected(`Unexpected Lean sample: ${line}`);
    }
    target.count--;
    const expected = numbers.pop()!;
    const actual = BigInt.asUintN(64, (instance.exports[symbol] as WasmFunction)(...numbers.map(BigInt))).toString();
    if (actual !== expected) {
      throw new Rejected(`${symbol}(${numbers.join(", ")}) is ${expected} in the proven code but ${actual} in the WASM (seed ${seed})`);
    }
  }
  if (lines.length !== samples * boundary.exports.length)
    throw new Rejected(`Expected ${samples * boundary.exports.length} samples from Lean, got ${lines.length}`);
  return { compared: lines.length };
};
