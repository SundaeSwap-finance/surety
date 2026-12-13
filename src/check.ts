import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative } from "node:path";
import { bindingFor } from "./binding/bind";
import type { Boundary } from "./boundary";
import type { Config, ModuleConfig, ScreenConfig } from "./config";
import { printCoverage, type CoverageReports } from "./coverage-report";
import { buildWasm } from "./lean/build";
import { matchWasm } from "./lean/match";
import { prove } from "./lean/prove";
import { readBoundary } from "./lean/read-spec";
import { prepareWorkspace, type Workspace } from "./lean/workspace";
import { loadGate } from "../build/generated/gate.ts";
import gateWasm from "../build/generated/gate.wasm" with { type: "file" };
import { commandPath, readProjectFile, writeProjectFile } from "./paths";
import { printable, runStages, type Stage } from "./report";
import { Rejected } from "./run";
import { digest, snapshot, tree, writeTree } from "./snapshot";
import { runWorker } from "./worker";
import { generateProtocol } from "./screen/generate";
import { buildSite } from "./site/build";

const count = (value: number) => value.toLocaleString("en-US");

type Context = {
  config: Config;
  workDir: string;
  workspace: () => Promise<Workspace>;
  boundaries: Map<string, Boundary>;
  artifacts: Map<string, string>;
  files: Map<string, Buffer>;
  pages: Map<ScreenConfig, string>;
  coverage?: CoverageReports;
  publish: (path: string, data: string | Uint8Array) => Promise<void>;
};

const bindStage = ({ boundaries, workspace, publish }: Context, module: ModuleConfig): Stage => ({
  kind: "bound",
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
      kind: "proven",
      name: `${module.name} prove`,
      claim: "The implementation meets the spec",
      run: async () => {
        await prove({ module, boundary: boundary(), workspace: await workspace() });
        return "proven for every input";
      },
    },
    {
      kind: "compiled",
      name: `${module.name} build`,
      claim: "The proven module links as freestanding WASM",
      run: async () => {
        wasm = await buildWasm({ module, boundary: boundary(), workspace: await workspace() });
        return "generated from the proven code";
      },
    },
    {
      kind: "matched",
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

const contractRead = (config: Config, screen: ScreenConfig) => [dirname(screen.contract), dirname(config.protocol!)];

const contractStage = ({ config, workDir, pages, coverage }: Context, screen: ScreenConfig): Stage => ({
  kind: "declared",
  name: `${screen.name} contract`,
  claim: "The screen declares valid rules",
  run: async () => {
    const { rules, page, declared } = await runWorker(
      workDir,
      { kind: "contract", screen, coverage: !!coverage },
      contractRead(config, screen),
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
    return `built, ${count(context.files.size)} files`;
  },
});

const screenStage = (context: Context, screen: ScreenConfig): Stage => ({
  kind: "tested",
  name: `${screen.name} screen`,
  claim: "The built site meets every rule in sampled sessions",
  run: async () => {
    const { config, workDir, boundaries, artifacts, files } = context;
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
      contractRead(config, screen),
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
    return `sampled, ${count(screen.runs)} sessions${coverage}; ${engine}`;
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
  | { mode: "check" | "coverage"; expected?: never; out?: never }
  | { mode: "validate"; expected: string; out?: string }
);

export const check = async ({ configPath, mode, expected, out }: Check): Promise<boolean> => {
  const validating = mode === "validate";
  if (validating && !expected) throw new Rejected("Validation requires the approved digest");
  if (!validating && (expected !== undefined || out !== undefined)) throw new Rejected("Only validation accepts a digest or export path");
  const workDir = await realpath(await mkdtemp(join(tmpdir(), "surety-")));
  try {
    const { config, original, pin, unchanged } = await snapshot({ configPath, workDir, expected });
    if (out && !config.site) throw new Rejected("Export requires a site");
    const title = validating ? "VALIDATION" : mode === "coverage" ? "LOCAL COVERAGE" : "LOCAL CHECK";
    console.log(`  ${title}    ${printable(join(original.root, basename(configPath)))}`);
    if (validating) console.log(`  Approved specs ${pin}`);

    const artifacts = new Map<string, string>();
    let prepared: Promise<Workspace> | undefined;
    const context: Context = {
      config,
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
    if (tally.rejected) {
      if (context.coverage) printCoverage({ config, reports: context.coverage, tally });
      return false;
    }
    if (!inputsStable) throw new Rejected("Inputs changed during verification");
    if (!artifactsStable) throw new Rejected("Artifacts changed during verification");
    if (verdict === 1n && !validating) {
      if (context.coverage) printCoverage({ config, reports: context.coverage, tally });
      console.log('\n  Local checks passed. For acceptance, run surety validate --expect "$SURETY_PIN" with your saved digest.');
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
    if (config.site) console.log(`\n  Checked site SHA-256 ${digest(context.files)}`);
    return true;
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
};
