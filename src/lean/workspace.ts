import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { fingerprint } from "../cache";
import type { Config, ModuleConfig } from "../config";
import { readProjectFile, shown } from "../paths";
import { Rejected, run, runOrReject, type Finished } from "../run";
import { leanPrefix, type Task } from "../sandbox";
import preflight from "./preflight.lean" with { type: "text" };

export type Workspace = {
  root: string;
  specKey: string;
  buildSpecs: () => Promise<void>;
  prefix: string;
  readable: (leanOutput: string) => string;
};

export const leanTask = (workspace: Pick<Workspace, "root" | "prefix">, args: string[], write: string[] = []): Task => ({
  command: [join(workspace.prefix, "bin", "lean"), "-j2", "-M2048", ...args],
  cwd: workspace.root,
  lean: workspace.root,
  read: [workspace.prefix],
  write,
});

const compile = async ({ workspace, module, kind }: { workspace: Workspace; module: ModuleConfig; kind: "Spec" | "Impl" }) => {
  const base = join(kind, module.name);
  const output = join(workspace.root, "out", base);
  await mkdir(output, { recursive: true });
  const args = kind === "Spec" ? ["-DautoImplicit=false"] : ["-c", join(output, "module.c")];
  const built = await run(leanTask(workspace, [...args, "-o", join(output, "module.olean"), `${base}.lean`], [output]));
  if (!built.ok) {
    const label = kind === "Spec" ? "spec" : "implementation";
    throw new Rejected(workspace.readable(`The ${label} does not compile\n${built.stdout}${built.stderr}`.trim()));
  }
  for (const suffix of kind === "Spec" ? ["olean"] : ["olean", "c"]) {
    const data = await readProjectFile(output, `module.${suffix}`, 32 * 1024 * 1024);
    await Bun.write(join(workspace.root, `${base}.${suffix}`), data);
  }
};

const compileSpecs = async (workspace: Workspace, modules: ModuleConfig[]) => {
  const { root } = workspace;
  const specs = new Map(modules.map((module) => [join(root, "Spec", `${module.name}.olean`), module]));
  const building = new Set<ModuleConfig>();
  const buildSpec = async (module: ModuleConfig) => {
    if (building.has(module)) throw new Rejected(`Circular spec dependency at ${module.name}`);
    building.add(module);
    if (modules.length > 1) {
      const deps = await run(leanTask(workspace, ["--deps", `Spec/${module.name}.lean`]));
      if (!deps.ok) throw new Rejected(workspace.readable(untagged(deps)));
      for (const path of deps.stdout.split("\n")) {
        const dependency = specs.get(path);
        if (dependency) await buildSpec(dependency);
      }
    }
    await compile({ module, workspace, kind: "Spec" });
    specs.delete(join(root, "Spec", `${module.name}.olean`));
    building.delete(module);
  };
  for (const module of specs.values()) await buildSpec(module);
};

export const prepareWorkspace = async ({ config, workDir }: { config: Config; workDir: string }): Promise<Workspace> => {
  const root = join(workDir, "lean");
  await mkdir(root, { recursive: true });
  if (!config.lean) throw new Rejected("No Lean toolchain configured");
  const prefix = leanPrefix(config.lean.toolchain);
  const copies = config.modules.flatMap((module): [string, string][] => [
    [`Spec/${module.name}.lean`, shown(module.spec)],
    [`Impl/${module.name}.lean`, shown(module.impl)],
  ]);
  const readable = (leanOutput: string) =>
    copies.reduce((text, [copy, original]) => text.replaceAll(join(root, copy), original).replaceAll(copy, original), leanOutput);
  const specs = [];
  for (const module of config.modules) {
    const source = await readProjectFile(config.root, module.spec);
    specs.push([module.name, Bun.SHA256.hash(source, "hex")]);
    await Bun.write(join(root, "Spec", `${module.name}.lean`), source);
  }
  const version = await runOrReject({
    ...leanTask({ root, prefix }, ["--version"]),
    failure: "Cannot determine Lean version",
  });
  // Any module may import any other spec. Compile the shared set only on a cache miss.
  let built: Promise<void> | undefined;
  const workspace: Workspace = {
    root,
    prefix,
    readable,
    specKey: fingerprint([config.lean.toolchain, version, specs]),
    buildSpecs: () => (built ??= compileSpecs(workspace, config.modules)),
  };
  return workspace;
};

export const readImplementation = async (root: string, module: ModuleConfig) => {
  try {
    return (await readProjectFile(root, module.impl)).toString();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    throw new Rejected(`There is no implementation yet: ${shown(module.impl)} does not exist`);
  }
};

export const addImplementation = async (module: ModuleConfig, workspace: Workspace, source: string) => {
  await workspace.buildSpecs();
  await Bun.write(join(workspace.root, "Impl", `${module.name}.lean`), source);

  const parsed = await runScript({ module, workspace, name: "Preflight", script: preflight, withImpl: false });
  if (!parsed.ok || !parsed.stdout.split("\n").includes("SURETY-PREFLIGHT")) throw new Rejected(workspace.readable(untagged(parsed)));
  await compile({ module, workspace, kind: "Impl" });
};

export const runScript = async ({
  module,
  workspace,
  name,
  script,
  withImpl,
}: {
  module: ModuleConfig;
  workspace: Workspace;
  name: string;
  script: string;
  withImpl: boolean;
}): Promise<Finished> => {
  const file = join(workspace.root, `${module.name}${name}.lean`);
  const imports = [`import Spec.${module.name}`, ...(withImpl ? [`import Impl.${module.name}`] : [])];
  const names = [`def suretyModule : Lean.Name := \`${module.name}`, `def suretyPrefix : String := "${module.name.toLowerCase()}"`];
  await Bun.write(file, ["import Lean", ...imports, "", ...names, script].join("\n"));
  return run(leanTask(workspace, [file]));
};

export const tagged = <T>(output: string, tag: string): T[] =>
  output
    .split("\n")
    .filter((line) => line.startsWith(`${tag} `))
    .map((line) => JSON.parse(line.slice(tag.length + 1)) as T);

export const untagged = ({ stdout, stderr }: Finished) =>
  `${stdout}${stderr}`
    .split("\n")
    .filter((line) => !line.startsWith("SURETY-"))
    .join("\n");
