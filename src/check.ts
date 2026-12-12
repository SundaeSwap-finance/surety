import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bindingFor } from "./binding/bind";
import type { Boundary } from "./boundary";
import { loadConfig, type Config, type ModuleConfig, type ScreenConfig } from "./config";
import { buildWasm } from "./lean/build";
import { matchWasm } from "./lean/match";
import { prove } from "./lean/prove";
import { readBoundary } from "./lean/read-spec";
import { prepareWorkspace, type Workspace } from "./lean/workspace";
import { writeProjectFile } from "./paths";
import { runStages, type Stage } from "./report";
import { Rejected } from "./run";
import type { AnyContract } from "./screen/actions";
import { checkScreen } from "./screen/check";
import { checkContract } from "./screen/consistency";
import { generateProtocol } from "./screen/generate";
import { buildSite } from "./site/build";

const count = (value: number) => value.toLocaleString("en-US");

type Context = {
  config: Config;
  workDir: string;
  workspace: () => Promise<Workspace>;
  boundaries: Map<string, Boundary>;
  artifacts: Map<string, string>;
  contracts: Map<ScreenConfig, AnyContract>;
  publish: (path: string, data: string | Uint8Array) => Promise<void>;
};

const bindStage = ({ boundaries, workspace, publish }: Context, module: ModuleConfig): Stage => ({
  name: `${module.name} bind`,
  claim: "Callers use the spec's own function and argument names",
  run: async () => {
    const boundary = await readBoundary({ module, workspace: await workspace() });
    const existing = new Set(everyBoundary(boundaries).exports.map(({ symbol }) => symbol));
    for (const { symbol } of boundary.exports) {
      if (existing.has(symbol)) throw new Rejected(`Duplicate WASM symbol ${symbol}`);
      existing.add(symbol);
    }
    boundaries.set(module.name, boundary);
    await publish(module.binding, bindingFor({ module, boundary }));
    return `generated from the spec, ${count(boundary.exports.length)} exported`;
  },
});

const proofStages = ({ config, boundaries, publish, workspace }: Context, module: ModuleConfig): Stage[] => {
  let wasm: Uint8Array<ArrayBuffer>;
  const boundary = () => boundaries.get(module.name)!;
  return [
    {
      name: `${module.name} prove`,
      claim: "The implementation meets the spec",
      run: async () => {
        await prove({ module, boundary: boundary(), workspace: await workspace() });
        return "proven for every input";
      },
    },
    {
      name: `${module.name} build`,
      claim: "The proven module links as freestanding WASM",
      run: async () => {
        wasm = await buildWasm({ module, boundary: boundary(), workspace: await workspace() });
        return "generated from the proven code";
      },
    },
    {
      name: `${module.name} match`,
      claim: "The WASM answers as the proven code does",
      run: async () => {
        const { compared } = await matchWasm({
          config,
          module,
          boundary: boundary(),
          wasm,
          workspace: await workspace(),
        });
        await publish(module.wasm, wasm);
        return `sampled, ${count(compared)} inputs`;
      },
    },
  ];
};

/** A screen may call any module, so its stand-in engine answers for all of them. */
const everyBoundary = (boundaries: Map<string, Boundary>): Boundary => ({
  exports: [...boundaries.values()].flatMap(({ exports }) => exports),
  constants: [...boundaries.values()].flatMap(({ constants }) => constants),
});

const contractStage = ({ contracts }: Context, screen: ScreenConfig): Stage => ({
  name: `${screen.name} contract`,
  claim: "The screen declares valid rules",
  run: async () => {
    const contract = await checkContract({ screen });
    contracts.set(screen, contract);
    const rules =
      Number(contract.onOpen !== undefined) + Object.keys(contract.always ?? {}).length + Object.keys(contract.intents ?? {}).length;
    return `${contract.page ?? "/"}, ${count(rules)} ${rules === 1 ? "rule" : "rules"}`;
  },
});

const siteStage = ({ config, artifacts }: Context): Stage => ({
  name: "site build",
  claim: "The site builds and ships no WASM of its own",
  run: async () => `built, ${count(await buildSite({ root: config.root, site: config.site!, artifacts }))} files`,
});

const screenStage = ({ config, workDir, boundaries, artifacts, contracts }: Context, screen: ScreenConfig): Stage => ({
  name: `${screen.name} screen`,
  claim: "The built site meets every rule in sampled sessions",
  run: async () => {
    const engines = config.modules.map(({ name, wasm }) => ({
      name,
      digest: artifacts.get(wasm)!,
      symbols: boundaries.get(name)!.exports.map(({ symbol }) => symbol),
    }));
    const { enginesInUse, leastExercised } = await checkScreen({
      screen,
      contract: contracts.get(screen)!,
      site: config.site!,
      engines,
      boundary: everyBoundary(boundaries),
      workDir,
    });
    const engine = enginesInUse.length === 0 ? "no engine in use" : `${enginesInUse.join(", ")} bytes as proven`;
    const coverage = leastExercised === undefined ? "" : `, each intent checked ${count(leastExercised)}+ times`;
    return `sampled, ${count(screen.runs)} sessions${coverage}; ${engine}`;
  },
});

export const check = async (configPath: string): Promise<boolean> => {
  const config = await loadConfig(configPath);
  const artifacts = new Map<string, string>();
  const workDir = await mkdtemp(join(tmpdir(), "surety-"));
  let prepared: Promise<Workspace> | undefined;
  const context: Context = {
    config,
    workDir,
    workspace: () => (prepared ??= prepareWorkspace({ config, workDir })),
    boundaries: new Map(),
    contracts: new Map(),
    artifacts,
    publish: async (path, data) => {
      await writeProjectFile(config.root, path, data);
      artifacts.set(path, Bun.SHA256.hash(data, "hex"));
    },
  };
  try {
    if (config.protocol !== undefined) await context.publish(config.protocol, generateProtocol(config.modules));
    const passed = await runStages([
      ...config.modules.map((module) => bindStage(context, module)),
      config.screens.map((screen) => contractStage(context, screen)),
      ...config.modules.flatMap((module) => proofStages(context, module)),
      ...(config.site === undefined ? [] : [siteStage(context)]),
      config.screens.map((screen) => screenStage(context, screen)),
    ]);
    console.log("\n  Review the specs and screen rules to confirm they say what you meant.");
    return passed;
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
};
