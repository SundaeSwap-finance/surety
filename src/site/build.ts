import { existsSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { fileDigest } from "../cache";
import type { SiteConfig } from "../config";
import { projectPath, shown } from "../paths";
import { Rejected, runOrReject } from "../run";

const checkOutput = async (directory: string, approved: Set<string>, files: Map<string, string>): Promise<void> => {
  const entries = await readdir(directory, { withFileTypes: true });
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      await checkOutput(path, approved, files);
      continue;
    }
    if (!entry.isFile()) throw new Rejected(`Expected a regular file at ${shown(path)}`);
    const digest = await fileDigest(path);
    files.set(path, digest);
    const wasm = entry.name.toLowerCase().endsWith(".wasm") || (await Bun.file(path).slice(0, 4).text()) === "\0asm";
    if (wasm && !approved.has(digest)) {
      throw new Rejected(
        `${shown(path)} is not a WASM module Surety generated. The site may ship only the generated modules, byte for byte.`,
      );
    }
  }
};

export const buildSite = async ({
  root,
  site,
  artifacts,
  files = new Map(),
}: {
  root: string;
  site: SiteConfig;
  artifacts: Map<string, string>;
  files?: Map<string, string>;
}): Promise<number> => {
  if (!existsSync(site.folder)) throw new Rejected(`There is no site yet: ${shown(site.folder)} does not exist`);
  await runOrReject({ command: ["sh", "-c", site.build], cwd: site.folder, failure: `The site does not build with: ${site.build}` });
  if (!existsSync(site.output)) throw new Rejected(`The build left no ${shown(site.output)} folder`);

  const approved = new Set<string>();
  for (const [path, hash] of artifacts) {
    if ((await fileDigest(await projectPath(root, path))) !== hash) throw new Rejected(`The site build changed ${shown(path)}`);
    if (path.endsWith(".wasm")) approved.add(hash);
  }
  files.clear();
  await checkOutput(await projectPath(root, site.output), approved, files);
  if (!files.size) throw new Rejected(`The build left ${shown(site.output)} empty`);
  return files.size;
};
