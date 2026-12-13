import { runWorker } from "../worker";
import { join } from "node:path";
import type { Boundary, ExportSignature } from "../boundary";
import type { Config, ModuleConfig } from "../config";
import { Rejected, runOrReject } from "../run";
import { leanTask, type Workspace } from "./workspace";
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
    ...leanTask(workspace, [file]),
    failure: "Lean could not evaluate the exported functions",
  });
  const result = await runWorker(workspace.root, {
    kind: "match",
    boundary,
    output,
    samples,
    seed: String(seed),
    wasm: Buffer.from(wasm).toString("base64"),
  });
  if (result.compared !== samples * boundary.exports.length) throw new Rejected("Incomplete WASM comparison");
  return result;
};
