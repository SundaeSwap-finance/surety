import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import type { Config, ModuleConfig } from "../config";
import preflight from "./preflight.lean" with { type: "text" };
import { projectPath, shown } from "../paths";
import { Rejected, run, type Finished } from "../run";

/**
 * A Lake project Surety writes itself, so neither the person nor the agent configures the Lean build.
 * Specs are compiled with `autoImplicit` off, so a name the person forgot to introduce is an error
 * rather than a silent "for every value".
 */
export type Workspace = {
  root: string;
  project: string;
  /** Rewrites Surety's own file paths in Lean's output back to the files people edit. */
  readable: (leanOutput: string) => string;
};

const lakefile = `name = "surety"

[[lean_lib]]
name = "Spec"
globs = ["Spec.+"]
leanOptions = { autoImplicit = false }

[[lean_lib]]
name = "Impl"
globs = ["Impl.+"]
`;

const withoutTraces = ({ stdout, stderr }: Finished) =>
  `${stdout}${stderr}`
    .split("\n")
    .filter((line) => !line.startsWith("trace: "))
    .join("\n");

/** Holds the specs only. Implementations are added one at a time, when they are about to be checked. */
export const prepareWorkspace = async ({ config, workDir }: { config: Config; workDir: string }): Promise<Workspace> => {
  const root = join(workDir, "lean");
  await mkdir(root, { recursive: true });
  await Bun.write(join(root, "lakefile.toml"), lakefile);
  await Bun.write(join(root, "lean-toolchain"), `${config.lean.toolchain}\n`);

  for (const module of config.modules) {
    if (!(await Bun.file(module.spec).exists())) throw new Rejected(`There is no spec: ${shown(module.spec)} does not exist`);
    await Bun.write(join(root, "Spec", `${module.name}.lean`), await Bun.file(module.spec).text());
  }

  const copies = config.modules.flatMap((module): [string, string][] => [
    [`Spec/${module.name}.lean`, shown(module.spec)],
    [`Impl/${module.name}.lean`, shown(module.impl)],
  ]);
  const readable = (leanOutput: string) =>
    copies.reduce((text, [copy, original]) => text.replaceAll(join(root, copy), original).replaceAll(copy, original), leanOutput);

  const built = await run({ command: ["lake", "build", "Spec"], cwd: root });
  if (!built.ok) throw new Rejected(readable(`The spec does not compile\n${withoutTraces(built)}`.trim()));
  return { root, project: config.root, readable };
};

export const addImplementation = async ({ module, workspace }: { module: ModuleConfig; workspace: Workspace }) => {
  await projectPath(workspace.project, module.impl);
  if (!(await Bun.file(module.impl).exists())) {
    throw new Rejected(`There is no implementation yet: ${shown(module.impl)} does not exist`);
  }
  await Bun.write(join(workspace.root, "Impl", `${module.name}.lean`), await Bun.file(module.impl).text());

  const parsed = await runScript({ module, workspace, name: "Preflight", script: preflight, withImpl: false });
  if (!parsed.ok) throw new Rejected(workspace.readable(untagged(parsed)));
  const built = await run({ command: ["lake", "build", `Impl.${module.name}`], cwd: workspace.root });
  if (!built.ok) throw new Rejected(workspace.readable(`The implementation does not compile\n${withoutTraces(built)}`.trim()));
};

/** Runs one of Surety's own Lean scripts against a module. `withImpl` decides whether the agent's file is in scope. */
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
  return run({ command: ["lake", "env", "lean", file], cwd: workspace.root });
};

/** Surety's Lean scripts report through lines that start with a tag and carry JSON. */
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
