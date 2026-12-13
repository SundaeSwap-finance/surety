import { dirname, join } from "node:path";
import { mkdir } from "node:fs/promises";
import type { SiteConfig } from "../config";
import { readProjectFile, shown } from "../paths";
import { ownBun, Rejected, runOrReject } from "../run";
import { tree } from "../snapshot";

export const verifyOutput = async (directory: string, approved: Set<string>) => {
  const files = await tree(directory);
  if (!files.size) throw new Rejected("The build produced no files");
  for (const [name, bytes] of files) {
    const wasm = name.toLowerCase().endsWith(".wasm") || bytes.subarray(0, 4).toString() === "\0asm";
    if (wasm && !approved.has(Bun.SHA256.hash(bytes, "hex"))) {
      throw new Rejected(`${name} is not a WASM module Surety generated`);
    }
  }
  return files;
};

export const buildSite = async ({ root, site, artifacts }: { root: string; site: SiteConfig; artifacts: Map<string, string> }) => {
  for (const entry of site.entries) await readProjectFile(root, join(site.folder, entry));
  await mkdir(site.output);
  await runOrReject({
    command: [...ownBun, "build", ...site.entries, "--outdir", site.output, "--target=browser", "--no-split-require"],
    bun: true,
    cwd: site.folder,
    read: [...artifacts.keys()].map((path) => dirname(path)),
    write: [site.output],
    failure: "The site does not build",
  });
  const approved = new Set<string>();
  for (const [path, hash] of artifacts) {
    if (Bun.SHA256.hash(await readProjectFile(root, path), "hex") !== hash) throw new Rejected(`The site build changed ${shown(path)}`);
    if (path.endsWith(".wasm")) approved.add(hash);
  }
  return verifyOutput(site.output, approved);
};
