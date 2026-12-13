import { mkdir, readdir, writeFile } from "node:fs/promises";
import { basename, dirname, join, relative } from "node:path";
import { loadConfig, maxSpecFiles, type Config } from "./config";
import { commandPath, projectPath, readProjectFile, shown } from "./paths";
import { Rejected } from "./run";
import { contractInputs } from "./screen/inputs";

type Files = Map<string, Buffer>;

export const digest = (files: Files) => {
  const entries = [...files.keys()].sort().map((name) => [name, Bun.SHA256.hash(files.get(name)!, "hex")]);
  return Bun.SHA256.hash(JSON.stringify(entries), "hex");
};

export const rules = async (configPath: string) => {
  const path = await commandPath(configPath);
  const file = await readProjectFile(dirname(path), path).catch((error) => {
    if (error.code === "ENOENT") {
      throw new Rejected(`No Surety config at ${path}. Run from the project directory or pass --config <file>.`);
    }
    throw error;
  });
  const config = await loadConfig(path, file);
  const files: Files = new Map();
  const specs = [...config.modules.map((m) => m.spec), ...config.screens.map((s) => s.contract)];
  if (specs.length > maxSpecFiles) throw new Rejected("Too many spec files");
  for (const spec of specs) files.set(relative(config.root, spec), await readProjectFile(config.root, spec));
  const contracts = await contractInputs(config, files);
  files.set(basename(path), file);
  return { files, config, contracts, pin: digest(files) };
};

export const tree = async (directory: string, source = false): Promise<Files> => {
  const files: Files = new Map();
  let remaining = 64 * 1024 * 1024;
  let entries = 4096;
  const visit = async (parent: string, depth: number) => {
    if (depth > 24) throw new Rejected("Site directories are too deeply nested");
    for (const entry of await readdir(join(directory, parent), { withFileTypes: true })) {
      const name = join(parent, entry.name);
      if (source && (entry.name.startsWith(".") || ["dist", "node_modules", "bunfig.toml"].includes(entry.name.toLowerCase()))) continue;
      if (--entries < 0) throw new Rejected("Too many site files");
      if (!/^[a-zA-Z0-9_@][a-zA-Z0-9_.@ -]*$/.test(entry.name)) throw new Rejected(`Unsupported site file name ${name}`);
      if (entry.isDirectory()) await visit(name, depth + 1);
      else {
        if (!entry.isFile()) throw new Rejected(`Expected a regular file at ${shown(join(directory, name))}`);
        const bytes = await readProjectFile(directory, name, Math.min(remaining, 16 * 1024 * 1024));
        remaining -= bytes.length;
        files.set(name, bytes);
      }
    }
  };
  await visit("", 0);
  return files;
};

export const writeTree = async (directory: string, files: Files) => {
  for (const [name, data] of files) {
    const path = join(directory, name);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, data, { flag: "wx" });
  }
};

const sources = async (config: Config) => {
  const files: Files = new Map();
  for (const { impl } of config.modules) {
    try {
      files.set(relative(config.root, impl), await readProjectFile(config.root, impl));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  if (config.site) {
    const folder = await projectPath(config.root, config.site.folder);
    try {
      for (const [file, bytes] of await tree(folder, true)) {
        files.set(join(relative(config.root, folder), file), bytes);
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  return files;
};

export const snapshot = async ({ configPath, workDir, expected }: { configPath: string; workDir: string; expected?: string }) => {
  const { files, config: original, contracts, pin } = await rules(configPath);
  if (expected !== undefined && pin !== expected) throw new Rejected("The config or specs differ from the approved SHA-256 digest");
  const root = join(workDir, "project");
  await writeTree(root, files);
  const config = await loadConfig(join(root, basename(configPath)));
  const inputs = await sources(original);
  await writeTree(root, inputs);
  const sourceDigest = digest(inputs);
  const unchanged = async () => (await rules(configPath)).pin === pin && digest(await sources(original)) === sourceDigest;
  return { config, original, contracts, pin, unchanged };
};
