import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { bindingFor } from "./binding/bind";
import type { Boundary } from "./boundary";
import { type Cache, fingerprint, openCache } from "./cache";
import type { Config, ModuleConfig, ScreenConfig } from "./config";
import { printCoverage, type CoverageReports } from "./coverage-report";
import { buildWasm } from "./lean/build";
import { matchWasm } from "./lean/match";
import { prove } from "./lean/prove";
import { readBoundary } from "./lean/read-spec";
import { prepareWorkspace, readImplementation, type Workspace } from "./lean/workspace";
import { loadGate } from "../build/generated/gate.ts";
import gateWasm from "../build/generated/gate.wasm" with { type: "file" };
import { commandPath, readProjectFile, writeProjectFile } from "./paths";
import { printable, runStages, type Stage } from "./report";
import { Rejected } from "./run";
import { digest, snapshot, tree, writeTree } from "./snapshot";
import { runWorker } from "./worker";
import { generateProtocol } from "./screen/generate";
import type { ContractInputs } from "./screen/inputs";
import { buildSite } from "./site/build";
import { color, command, line, start, terminal } from "./terminal";

const count = (value: number) => value.toLocaleString("en-US");

type Context = {
  config: Config;
  cache?: Cache;
  contracts: Map<string, ContractInputs>;
  siteKey?: string;
  workDir: string;
  workspace: () => Promise<Workspace>;
  boundaries: Map<string, Boundary>;
  artifacts: Map<string, string>;
  files: Map<string, Buffer>;
  pages: Map<ScreenConfig, string>;
  coverage?: CoverageReports;
  publish: (path: string, data: string | Uint8Array) => Promise<void>;
};

const bindStage = ({ cache, boundaries, workspace, publish }: Context, module: ModuleConfig): Stage => ({
  kind: "bound",
  name: `${module.name} bind`,
  claim: "Callers use the spec's own function and argument names",
  run: async () => {
    const lean = await workspace();
    const entry = cache?.lookup<Boundary>(`bind/${module.name}`, lean.specKey);
    const boundary = entry?.hit ?? (await readBoundary({ module, workspace: lean }));
    const existing = new Set(everyBoundary(boundaries).exports.map(({ symbol }) => symbol));
    for (const { symbol } of boundary.exports) {
      if (existing.has(symbol)) throw new Rejected(`Duplicate WASM symbol ${symbol}`);
      existing.add(symbol);
    }
    boundaries.set(module.name, boundary);
    await publish(module.binding, bindingFor({ module, boundary }));
    entry?.save(boundary);
    const note = `generated from the spec, ${count(boundary.exports.length)} exported`;
    return entry?.hit ? { cached: note } : note;
  },
});

type CachedProof = { digest: string; wasm: string };

const proofStages = ({ cache, config, boundaries, publish, workspace }: Context, module: ModuleConfig): Stage[] => {
  let reused = false;
  let save: ((result: CachedProof) => void) | undefined;
  let wasm: Uint8Array<ArrayBuffer>;
  const boundary = () => boundaries.get(module.name)!;
  return [
    {
      kind: "proven",
      name: `${module.name} prove`,
      claim: "The implementation meets the spec",
      run: async () => {
        const lean = await workspace();
        const source = await readImplementation(config.root, module);
        const entry = cache?.lookup<CachedProof>(`proof/${module.name}`, [lean.specKey, source, config.lean!.samples]);
        save = entry?.save;
        const note = "proven for every input";
        if (entry?.hit) {
          const bytes = Buffer.from(entry.hit.wasm, "base64");
          if (Bun.SHA256.hash(bytes, "hex") === entry.hit.digest) {
            wasm = new Uint8Array(bytes);
            reused = true;
            return { cached: note };
          }
        }
        await prove({ module, boundary: boundary(), workspace: lean, source });
        return note;
      },
    },
    {
      kind: "compiled",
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
      kind: "matched",
      name: `${module.name} match`,
      claim: "The WASM answers as the proven code does",
      run: async () => {
        if (!reused) {
          await matchWasm({ config, module, boundary: boundary(), wasm, workspace: await workspace() });
        }
        await publish(module.wasm, wasm);
        save?.({ digest: Bun.SHA256.hash(wasm, "hex"), wasm: Buffer.from(wasm).toString("base64") });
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

const contractRead = ({ config, contracts }: Context, screen: ScreenConfig) => [
  dirname(config.protocol!),
  ...contracts.get(screen.name)!.directories.map((directory) => join(config.root, directory)),
];

const contractStage = (context: Context, screen: ScreenConfig): Stage => ({
  kind: "declared",
  name: `${screen.name} contract`,
  claim: "The screen declares valid rules",
  run: async () => {
    const { workDir, pages, coverage } = context;
    const { rules, page, declared } = await runWorker(
      workDir,
      { kind: "contract", screen, coverage: !!coverage },
      contractRead(context, screen),
    );
    if (!Number.isSafeInteger(rules) || rules < 1 || typeof page !== "string") throw new Rejected("Invalid contract result");
    if (coverage) {
      if (!declared) throw new Rejected("Missing control declarations");
      coverage.set(screen, { page, declared });
    }
    pages.set(screen, page);
    return `${page}, ${count(rules)} ${rules === 1 ? "rule" : "rules"}`;
  },
});

const siteStage = (context: Context): Stage => ({
  kind: "sites",
  name: "site build",
  claim: "The site builds and ships no WASM of its own",
  run: async () => {
    const { config, artifacts } = context;
    context.files = await buildSite({ root: config.root, site: config.site!, artifacts });
    const covered = new Set([...context.pages.values()].map((page) => (page === "/" ? "index.html" : page.slice(1))));
    for (const file of context.files.keys()) {
      if (/\.html?$/i.test(file) && !covered.has(file)) throw new Rejected(`No contract covers ${file}`);
    }
    if (context.cache) {
      const generated = [...artifacts].map(([path, hash]) => [relative(config.root, path), hash]);
      context.siteKey = fingerprint([digest(context.files), generated, everyBoundary(context.boundaries)]);
    }
    return `built, ${count(context.files.size)} files`;
  },
});

const screenStage = (context: Context, screen: ScreenConfig): Stage => ({
  kind: "tested",
  name: `${screen.name} screen`,
  claim: "The built site meets every rule in sampled sessions",
  run: async () => {
    const { config, workDir, boundaries, artifacts, files } = context;
    const { key } = context.contracts.get(screen.name)!;
    const entry = key
      ? context.cache?.lookup<string>(`screen/${screen.name}`, [key, screen.runs, context.pages.get(screen), context.siteKey])
      : undefined;
    if (entry?.hit) {
      entry.save(entry.hit);
      return { cached: entry.hit };
    }
    const engines = config.modules.map(({ name, wasm }) => ({
      name,
      digest: artifacts.get(wasm)!,
      symbols: boundaries.get(name)!.exports.map(({ symbol }) => symbol),
    }));
    const result = await runWorker(
      workDir,
      {
        kind: "screen",
        screen,
        coverage: !!context.coverage,
        engines,
        boundary: everyBoundary(boundaries),
        files: [...files].map(([name, data]) => [name, data.toString("base64")]),
      },
      contractRead(context, screen),
    );
    const report = context.coverage?.get(screen);
    if (report) {
      if (!result.coverage) throw new Rejected("Missing screen coverage");
      report.samples = result.coverage;
    }
    if ("failure" in result) throw new Rejected(result.failure);
    const { runs, page, enginesInUse, leastExercised } = result;
    if (
      runs !== screen.runs ||
      page !== context.pages.get(screen) ||
      !Array.isArray(enginesInUse) ||
      enginesInUse.some((name) => !engines.some((engine) => engine.name === name)) ||
      (leastExercised !== undefined && (!Number.isSafeInteger(leastExercised) || leastExercised < 1))
    ) {
      throw new Rejected("Incomplete or inconsistent screen result");
    }
    if (report) report.complete = true;
    const engine = enginesInUse.length === 0 ? "no engine in use" : `${enginesInUse.join(", ")} bytes as proven`;
    const coverage = leastExercised === undefined ? "" : `, each intent checked ${count(leastExercised)}+ times`;
    const note = `sampled, ${count(screen.runs)} sessions${coverage}; ${engine}`;
    entry?.save(note);
    return note;
  },
});

const intact = async ({ artifacts, files, config }: Context) => {
  const required = config.modules.flatMap((module) => [module.binding, module.wasm]);
  if (config.protocol) required.push(config.protocol);
  for (const path of required) {
    const hash = artifacts.get(path);
    if (Bun.SHA256.hash(await readProjectFile(config.root, path), "hex") !== hash) return false;
  }
  return !config.site || digest(await tree(config.site.output)) === digest(files);
};

type Check = { configPath: string } & (
  | { mode: "check" | "coverage"; expected?: never; out?: never; refresh?: boolean }
  | { mode: "validate"; expected: string; out?: string; refresh?: never }
);

export const check = async ({ configPath, mode, expected, out, refresh }: Check): Promise<boolean> => {
  const validating = mode === "validate";
  if (validating && !expected) throw new Rejected("Validation requires the approved digest");
  if (!validating && (expected !== undefined || out !== undefined)) throw new Rejected("Only validation accepts a digest or export path");
  const workDir = await realpath(await mkdtemp(join(tmpdir(), "surety-")));
  try {
    const { config, original, contracts, pin, unchanged } = await snapshot({ configPath, workDir, expected });
    if (out && !config.site) throw new Rejected("Export requires a site");
    const title = validating ? "VALIDATION" : mode === "coverage" ? "LOCAL COVERAGE" : "LOCAL CHECK";
    if (terminal) start(title, printable(original.file));
    else console.log(`  ${title}    ${printable(original.file)}`);
    if (validating) line(`Approved specs ${color.dim(pin)}`);

    const artifacts = new Map<string, string>();
    let prepared: Promise<Workspace> | undefined;
    const context: Context = {
      config,
      contracts,
      cache: mode === "check" ? await openCache(original.file, refresh ?? false) : undefined,
      workDir,
      workspace: () => (prepared ??= prepareWorkspace({ config, workDir })),
      boundaries: new Map(),
      files: new Map(),
      pages: new Map(),
      coverage: mode === "coverage" ? new Map() : undefined,
      artifacts,
      publish: async (path, data) => {
        await writeProjectFile(config.root, path, data);
        if (validating && !path.endsWith(".wasm")) await writeProjectFile(original.root, relative(config.root, path), data);
        artifacts.set(path, Bun.SHA256.hash(data, "hex"));
      },
    };
    if (config.protocol !== undefined) await context.publish(config.protocol, generateProtocol(config.modules));
    const tally = await runStages(
      [
        ...config.modules.map((module) => bindStage(context, module)),
        config.screens.map((screen) => contractStage(context, screen)),
        ...config.modules.flatMap((module) => proofStages(context, module)),
        ...(config.site === undefined ? [] : [siteStage(context)]),
        config.screens.map((screen) => screenStage(context, screen)),
      ],
      mode,
    );
    const inputsStable = tally.rejected === 0n && (await unchanged());
    const artifactsStable = inputsStable && (await intact(context));
    const gate = await loadGate(await Bun.file(gateWasm).arrayBuffer());
    const verdict = gate.gate_verdict({
      ...tally,
      pinned: BigInt(validating && expected === pin),
      modules: BigInt(config.modules.length),
      screens: BigInt(config.screens.length),
      inputsStable: BigInt(inputsStable),
      artifactsStable: BigInt(artifactsStable),
    });
    if (tally.rejected || verdict === 1n) await context.cache?.flush();
    if (tally.rejected) {
      if (context.coverage) printCoverage({ config, reports: context.coverage, tally });
      return false;
    }
    if (!inputsStable) throw new Rejected("Inputs changed during verification");
    if (!artifactsStable) throw new Rejected("Artifacts changed during verification");
    if (verdict === 1n && !validating) {
      if (context.coverage) printCoverage({ config, reports: context.coverage, tally });
      const validate = command('surety validate --expect "$SURETY_PIN"');
      console.log(`\n  ${color.green("Local checks passed.")} For acceptance, run ${validate} with your saved digest.`);
      return true;
    }
    if (!validating || verdict !== 2n || expected !== pin) throw new Rejected("Incomplete verification");
    for (const [path, hash] of artifacts) {
      const target = relative(config.root, path);
      if (path.endsWith(".wasm")) {
        const data = await readProjectFile(config.root, path);
        if (Bun.SHA256.hash(data, "hex") !== hash) throw new Rejected("WASM changed before publication");
        await writeProjectFile(original.root, target, data);
      }
      if (Bun.SHA256.hash(await readProjectFile(original.root, target), "hex") !== hash) {
        throw new Rejected(`Generated file changed during verification: ${target}`);
      }
    }
    if (out) {
      const destination = await commandPath(out);
      await mkdir(destination, { mode: 0o700 });
      await writeTree(destination, context.files);
      if (digest(await tree(destination)) !== digest(context.files)) throw new Rejected("Published bytes differ from the checked site");
    }
    if (config.site) console.log(`\n  ${color.bold("Checked site SHA-256")} ${digest(context.files)}`);
    return true;
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
};
