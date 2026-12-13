import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import type { Boundary } from "../boundary";
import type { ModuleConfig } from "../config";
import { readProjectFile } from "../paths";
import { runOrReject } from "../run";
import type { Workspace } from "./workspace";

const toolchain = async (workspace: Workspace) => {
  const { prefix } = workspace;
  const linkers = ["ld.lld", "ld64.lld"].map((name) => join(prefix, "bin", name));
  const linker = (await Bun.file(linkers[0]).exists()) ? linkers[0] : linkers[1];
  return { prefix, clang: join(prefix, "bin", "clang"), linker };
};

/** Compiles only the implementation module, with no Lean runtime and no libc, so nothing unproven can be linked in. */
export const buildWasm = async ({ module, boundary, workspace }: { module: ModuleConfig; boundary: Boundary; workspace: Workspace }) => {
  const { prefix, clang, linker } = await toolchain(workspace);
  const source = join(workspace.root, "Impl", `${module.name}.c`);
  const output = join(workspace.root, "wasm", module.name);
  await mkdir(output, { recursive: true });
  const object = join(output, `${module.name}.o`);

  await runOrReject({
    command: [
      clang,
      "--target=wasm32",
      "-O3",
      "-ffunction-sections",
      "-fdata-sections",
      "-nostdlib",
      "-mllvm",
      "-opt-disable=aggressive-instcombine",
      "-mllvm",
      "-opt-bisect-verbose=false",
      "-nostdinc",
      "-isystem",
      join(prefix, "include", "clang"),
      `-I${join(prefix, "include")}`,
      "-c",
      source,
      "-o",
      object,
    ],
    cwd: workspace.root,
    read: [prefix],
    write: [output],
    failure: `${module.impl} does not compile to freestanding WASM`,
  });

  const wasm = join(output, `${module.name}.wasm`);
  await runOrReject({
    command: [
      linker,
      "-flavor",
      "wasm",
      "--no-entry",
      "--gc-sections",
      ...boundary.exports.map(({ symbol }) => `--export=${symbol}`),
      object,
      "-o",
      wasm,
    ],
    cwd: workspace.root,
    read: [prefix],
    write: [output],
    failure: "The WASM does not link: an exported function reaches the Lean runtime or code outside the implementation",
  });
  return new Uint8Array(await readProjectFile(output, wasm));
};
