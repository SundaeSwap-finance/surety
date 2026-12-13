import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bindingFor } from "./binding/bind";
import { configName } from "./config";
import { buildWasm } from "./lean/build";
import { matchWasm } from "./lean/match";
import { prove } from "./lean/prove";
import { readBoundary } from "./lean/read-spec";
import { prepareWorkspace, readImplementation } from "./lean/workspace";
import { writeProjectFile } from "./paths";
import { snapshot } from "./snapshot";

const workDir = await realpath(await mkdtemp(join(tmpdir(), "surety-bootstrap-")));
try {
  const { config, original, pin } = await snapshot({ configPath: configName, workDir });
  const [module] = config.modules;
  if (config.modules.length !== 1 || module.name !== "Gate" || config.site || !config.lean || config.lean.samples < 10_000) {
    throw new Error("The bootstrap requires the Gate logic contract");
  }
  const workspace = await prepareWorkspace({ config, workDir });
  const boundary = await readBoundary({ module, workspace });
  await prove({ module, boundary, workspace, source: await readImplementation(config.root, module) });
  const wasm = await buildWasm({ module, boundary, workspace });
  const { compared } = await matchWasm({ config, module, boundary, workspace, wasm });
  await writeProjectFile(original.root, "build/generated/gate.ts", bindingFor({ module, boundary }));
  await writeProjectFile(original.root, "build/generated/gate.wasm", wasm);
  console.log(`Gate proven, ${compared} WASM comparisons. Spec digest ${pin}`);
} finally {
  await rm(workDir, { recursive: true, force: true });
}
