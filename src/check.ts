import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bindingFor } from "./binding/bind";
import type { Boundary } from "./boundary";
import { type Cache, fileDigest, fingerprint, openCache } from "./cache";
import { loadConfig, type Config, type ModuleConfig, type ScreenConfig } from "./config";
import { buildWasm } from "./lean/build";
import { matchWasm } from "./lean/match";
import { prove } from "./lean/prove";
import { readBoundary } from "./lean/read-spec";
import { prepareWorkspace, readImplementation, type Workspace } from "./lean/workspace";
import { projectPath, shown, writeProjectFile } from "./paths";
import { color, start, terminal } from "./terminal";
import { runStages, type Stage } from "./report";
import { Rejected } from "./run";
import type { AnyContract } from "./screen/actions";
import { checkScreen } from "./screen/check";
import { checkContract } from "./screen/consistency";
import { generateProtocol } from "./screen/generate";
import { contractKey } from "./screen/inputs";
import { buildSite } from "./site/build";

const count = (value: number) => value.toLocaleString("en-US");

type Context = {
  config: Config;
  cache: Cache;
  workDir: string;
  workspace: () => Promise<Workspace>;
  boundaries: Map<string, Boundary>;
  artifacts: Map<string, string>;
  contracts: Map<ScreenConfig, { contract: AnyContract; key?: string }>;
  siteKey?: string;
  publish: (path: string, data: string | Uint8Array) => Promise<void>;
};

const bindStage = ({ cache, boundaries, workspace, publish }: Context, module: ModuleConfig): Stage => ({
  name: `${module.name} bind`,
  claim: "Callers use the spec's own function and argument names",
  run: async () => {
    const lean = await workspace();
    const entry = cache.lookup<Boundary>(`bind/${module.name}`, [lean.specKey, module.name]);
    const boundary = entry.hit ?? await readBoundary({ module, workspace: lean });
    const existing = new Set(everyBoundary(boundaries).exports.map(({ symbol }) => symbol));
    for (const { symbol } of boundary.exports) {
      if (existing.has(symbol)) throw new Rejected(`Duplicate WASM symbol ${symbol}`);
      existing.add(symbol);
    }
    boundaries.set(module.name, boundary);
    await publish(module.binding, bindingFor({ module, boundary }));
    entry.save(boundary);
    const note = `generated from the spec, ${count(boundary.exports.length)} exported`;
    return entry.hit ? { cached: note } : note;
  },
});

const proofStages = ({ cache, config, boundaries, artifacts, publish, workspace }: Context, module: ModuleConfig): Stage[] => {
  let wasm: Uint8Array<ArrayBuffer>;
  let reused = false;
  let save: (digest: string) => void;
  const boundary = () => boundaries.get(module.name)!;
  return [
    {
      name: `${module.name} prove`,
      claim: "The implementation meets the spec",
      run: async () => {
        const lean = await workspace();
        const source = await readImplementation(config.root, module);
        const entry = cache.lookup<string>(`proof/${module.name}`, [lean.specKey, module, source, config.lean!.samples]);
        save = entry.save;
        // Only a full proof, build and match produces a reusable WASM digest.
        // Never accept a replacement just because the sources still match.
        if (entry.hit) {
          const path = await projectPath(config.root, module.wasm);
          if (await Bun.file(path).exists() && await fileDigest(path) === entry.hit) {
            artifacts.set(path, entry.hit);
            reused = true;
          }
        }
        const note = "proven for every input";
        if (reused) return { cached: note };
        await prove({ module, boundary: boundary(), workspace: lean, source });
        return note;
      },
    },
    {
      name: `${module.name} build`,
      claim: "The proven module links as freestanding WASM",
      run: async () => {
        const note = "generated from the proven code";
        if (reused) return { cached: note };
        wasm = await buildWasm({ module, boundary: boundary(), workspace: await workspace() });
        return note;
      },
    },
    {
      name: `${module.name} match`,
      claim: "The WASM answers as the proven code does",
      run: async () => {
        if (!reused) {
          await matchWasm({ config, module, boundary: boundary(), wasm, workspace: await workspace() });
          await publish(module.wasm, wasm);
        }
        save(artifacts.get(module.wasm)!);
        const note = `sampled, ${count(config.lean!.samples * boundary().exports.length)} inputs`;
        return reused ? { cached: note } : note;
      },
    },
  ];
};

/** A screen may call any module, so its stand-in engine answers for all of them. */
const everyBoundary = (boundaries: Map<string, Boundary>): Boundary => ({
  exports: [...boundaries.values()].flatMap(({ exports }) => exports),
  constants: [...boundaries.values()].flatMap(({ constants }) => constants),
});

const contractStage = ({ config, contracts }: Context, screen: ScreenConfig): Stage => ({
  name: `${screen.name} contract`,
  claim: "The screen declares valid rules",
  run: async () => {
    const key = await contractKey(config.root, screen.contract);
    const contract = await checkContract({ screen });
    contracts.set(screen, { contract, key });
    const rules =
      Number(contract.onOpen !== undefined) + Object.keys(contract.always ?? {}).length + Object.keys(contract.intents ?? {}).length;
    return `${contract.page ?? "/"}, ${count(rules)} ${rules === 1 ? "rule" : "rules"}`;
  },
});

const siteStage = (context: Context): Stage => ({
  name: "site build",
  claim: "The site builds and ships no WASM of its own",
  run: async () => {
    const { config, artifacts } = context;
    const files = new Map<string, string>();
    const total = await buildSite({ root: config.root, site: config.site!, artifacts, files });
    context.siteKey = fingerprint([config.site, [...files], [...artifacts], everyBoundary(context.boundaries)]);
    return `built, ${count(total)} files`;
  },
});

const screenStage = (context: Context, screen: ScreenConfig): Stage => ({
  name: `${screen.name} screen`,
  claim: "The built site meets every rule in sampled sessions",
  run: async () => {
    const { config, workDir, boundaries, artifacts, contracts, cache, siteKey } = context;
    const { contract, key } = contracts.get(screen)!;
    const entry = key && cache.lookup<string>(`screen/${screen.contract}`, [screen, key, siteKey]);
    if (entry && entry.hit) {
      entry.save(entry.hit);
      return { cached: entry.hit };
    }
    const engines = config.modules.map(({ name, wasm }) => ({
      name,
      digest: artifacts.get(wasm)!,
      symbols: boundaries.get(name)!.exports.map(({ symbol }) => symbol),
    }));
    const { enginesInUse, leastExercised } = await checkScreen({
      screen,
      contract,
      site: config.site!,
      engines,
      boundary: everyBoundary(boundaries),
      workDir,
    });
    const engine = enginesInUse.length === 0 ? "no engine in use" : `${enginesInUse.join(", ")} bytes as proven`;
    const coverage = leastExercised === undefined ? "" : `, each intent checked ${count(leastExercised)}+ times`;
    const note = `sampled, ${count(screen.runs)} sessions${coverage}; ${engine}`;
    if (entry) entry.save(note);
    return note;
  },
});

export const check = async (configPath: string, refresh = false): Promise<boolean> => {
  const config = await loadConfig(configPath);
  const cache = await openCache(config.file, refresh);
  const artifacts = new Map<string, string>();
  const workDir = await mkdtemp(join(tmpdir(), "surety-"));
  let prepared: Promise<Workspace> | undefined;
  const context: Context = {
    config,
    cache,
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
    start("Verification", shown(configPath));
    const passed = await runStages([
      ...config.modules.map((module) => bindStage(context, module)),
      config.screens.map((screen) => contractStage(context, screen)),
      ...config.modules.flatMap((module) => proofStages(context, module)),
      ...(config.site === undefined ? [] : [siteStage(context)]),
      config.screens.map((screen) => screenStage(context, screen)),
    ]);
    await cache.flush();
    const inputs = !config.lean ? "screen rules" : config.screens.length ? "specs and screen rules" : "specs";
    const reminder = `Review the ${inputs} to confirm they say what you meant.`;
    if (!terminal || passed) console.log(terminal ? `   ${color.dim(reminder)}\n` : `\n  ${reminder}`);
    return passed;
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
};
