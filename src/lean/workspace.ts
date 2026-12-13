import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import type { Config, ModuleConfig } from "../config";
import { projectPath, readProjectFile, shown } from "../paths";
import { Rejected, run, type Finished } from "../run";
import { leanPrefix, type Task } from "../sandbox";
import preflight from "./preflight.lean" with { type: "text" };

export type Workspace = {
  root: string;
  project: string;
  prefix: string;
  readable: (leanOutput: string) => string;
};

export const leanTask = (workspace: Workspace, args: string[], write: string[] = []): Task => ({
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

export const prepareWorkspace = async ({ config, workDir }: { config: Config; workDir: string }): Promise<Workspace> => {
  const root = join(workDir, "lean");
  await mkdir(root, { recursive: true });
  const prefix = leanPrefix(config.lean.toolchain);
  const copies = config.modules.flatMap((module): [string, string][] => [
    [`Spec/${module.name}.lean`, shown(module.spec)],
    [`Impl/${module.name}.lean`, shown(module.impl)],
  ]);
  const readable = (leanOutput: string) =>
    copies.reduce((text, [copy, original]) => text.replaceAll(join(root, copy), original).replaceAll(copy, original), leanOutput);
  const workspace = { root, project: config.root, prefix, readable };
  for (const module of config.modules) {
    await Bun.write(join(root, "Spec", `${module.name}.lean`), await Bun.file(module.spec).text());
  }
  const specs = new Map(config.modules.map((module) => [join(root, "Spec", `${module.name}.olean`), module]));
  const building = new Set<ModuleConfig>();
  const buildSpec = async (module: ModuleConfig) => {
    if (building.has(module)) throw new Rejected(`Circular spec dependency at ${module.name}`);
    building.add(module);
    if (config.modules.length > 1) {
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
  return workspace;
};

export const addImplementation = async ({ module, workspace }: { module: ModuleConfig; workspace: Workspace }) => {
  await projectPath(workspace.project, module.impl);
  if (!(await Bun.file(module.impl).exists())) {
    throw new Rejected(`There is no implementation yet: ${shown(module.impl)} does not exist`);
  }
  await Bun.write(join(workspace.root, "Impl", `${module.name}.lean`), await Bun.file(module.impl).text());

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
