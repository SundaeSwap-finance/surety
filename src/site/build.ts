import { existsSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import type { SiteConfig } from "../config";
import { projectPath, shown } from "../paths";
import { Rejected, runOrReject } from "../run";

const digest = async (file: string) => Bun.SHA256.hash(await Bun.file(file).arrayBuffer(), "hex");

const checkOutput = async (directory: string, approved: Set<string>): Promise<number> => {
  let count = 0;
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      count += await checkOutput(path, approved);
      continue;
    }
    if (!entry.isFile()) throw new Rejected(`Expected a regular file at ${shown(path)}`);
    count++;
    const wasm = entry.name.toLowerCase().endsWith(".wasm") || (await Bun.file(path).slice(0, 4).text()) === "\0asm";
    if (wasm && !approved.has(await digest(path))) {
      throw new Rejected(
        `${shown(path)} is not a WASM module Surety generated. The site may ship only the generated modules, byte for byte.`,
      );
    }
  }
  return count;
};

export const buildSite = async ({
  root,
  site,
  artifacts,
}: {
  root: string;
  site: SiteConfig;
  artifacts: Map<string, string>;
}): Promise<number> => {
  if (!existsSync(site.folder)) throw new Rejected(`There is no site yet: ${shown(site.folder)} does not exist`);
  await runOrReject({ command: ["sh", "-c", site.build], cwd: site.folder, failure: `The site does not build with: ${site.build}` });
  if (!existsSync(site.output)) throw new Rejected(`The build left no ${shown(site.output)} folder`);

  const approved = new Set<string>();
  for (const [path, hash] of artifacts) {
    if ((await digest(await projectPath(root, path))) !== hash) throw new Rejected(`The site build changed ${shown(path)}`);
    if (path.endsWith(".wasm")) approved.add(hash);
  }
  const count = await checkOutput(await projectPath(root, site.output), approved);
  if (!count) throw new Rejected(`The build left ${shown(site.output)} empty`);
  return count;
};
