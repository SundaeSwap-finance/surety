import { readdir } from "node:fs/promises";
import { basename, dirname, extname, join, relative, resolve, sep } from "node:path";
import { projectPath, shown } from "./paths";
import { Rejected } from "./run";

/** Surety's convention: anything a person owns has a name starting with `h.`, so one pair of deny rules protects all of it. */
export const ownedByPerson = (path: string) => path.split(sep).some((segment) => segment.startsWith("h."));

export const configName = "h.surety.toml";

/** One spec file. Everything else about the module follows from its name. */
export type ModuleConfig = {
  name: string;
  spec: string;
  impl: string;
  wasm: string;
  binding: string;
};

/** One screen contract file. A page of the built site must satisfy it. */
export type ScreenConfig = {
  name: string;
  contract: string;
  runs: number;
};

/** Where the agent builds the site, and how a person says it is built. The stack inside is the agent's choice. */
export type SiteConfig = {
  folder: string;
  build: string;
  output: string;
};

export type Config = {
  root: string;
  lean: { toolchain: string; samples: number };
  modules: ModuleConfig[];
  screens: ScreenConfig[];
  /** Absent when the config has no `[screens]`. */
  site?: SiteConfig;
  /** Where the screen contract's types are written. Absent when the config has no `[screens]`. */
  protocol?: string;
};

/** The config names folders by who writes them. Files are matched across folders by name. */
type RawConfig = {
  toolchain: string;
  generated: string;
  logic: { specs: string; impl: string; samples?: number };
  screens?: { specs: string; runs?: number };
  site?: { folder: string; build: string; output: string };
};

const filesIn = async (directory: string, extensions: string[]): Promise<string[]> => {
  const entries = await readdir(directory, { withFileTypes: true }).catch(() => {
    throw new Rejected(`Cannot read specs in ${shown(directory)}`);
  });
  const files = entries.filter((entry) => extensions.includes(extname(entry.name)));
  const invalid = files.find((entry) => !entry.isFile());
  if (invalid) throw new Rejected(`${shown(join(directory, invalid.name))} must be a regular file`);
  if (!files.length) throw new Rejected(`No ${extensions.join(" or ")} files in ${shown(directory)}`);
  return files.map((entry) => entry.name).sort();
};

const nameOf = (file: string) => basename(file, extname(file));

const required = (value: string | undefined, key: string) => {
  if (typeof value !== "string" || !value.trim() || value.includes("\0")) throw new Rejected(`${key} must be a nonempty string`);
  return value;
};

const positiveCount = (value: number, key: string) => {
  if (!Number.isSafeInteger(value) || value < 1) throw new Rejected(`${key} must be a positive integer`);
  return value;
};

export const loadConfig = async (path: string): Promise<Config> => {
  const file = resolve(path);
  const root = dirname(file);
  const raw = Bun.TOML.parse(await Bun.file(await projectPath(root, file)).text()) as RawConfig;
  const folder = (value: string | undefined, key: string) => projectPath(root, required(value, key));
  const specsFolder = async (value: string | undefined, key: string) => {
    const directory = await folder(value, key);
    if (!ownedByPerson(relative(root, directory))) {
      throw new Rejected(
        `${shown(file)} keeps specs in "${value}". A specs folder must sit in a folder whose name starts with h. (for example h.specs), so that agents cannot edit it.`,
      );
    }
    return directory;
  };

  const toolchain = required(raw.toolchain, "toolchain");
  const samples = positiveCount(raw.logic?.samples ?? 10_000, "logic.samples");
  const runs = positiveCount(raw.screens?.runs ?? 1000, "screens.runs");
  const generated = await folder(raw.generated, "generated");
  if (generated === root || ownedByPerson(relative(root, generated).toLowerCase())) {
    throw new Rejected("generated must be a separate folder outside person-owned paths");
  }
  const logicSpecs = await specsFolder(raw.logic?.specs, "logic.specs");
  const impl = await folder(raw.logic?.impl, "logic.impl");
  if (raw.screens !== undefined && raw.site === undefined) {
    throw new Rejected(
      `${shown(file)} has [screens] but no [site]. Add a [site] section with folder, build and output, so Surety can build the site and check it.`,
    );
  }

  const specs = await filesIn(logicSpecs, [".lean"]);
  const names = new Set<string>();
  for (const spec of specs) {
    const name = nameOf(spec);
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new Rejected(`Invalid Lean module name: ${name}`);
    if (names.has(name.toLowerCase())) throw new Rejected(`Duplicate generated file name for ${name}`);
    names.add(name.toLowerCase());
  }

  let site: SiteConfig | undefined;
  if (raw.site !== undefined) {
    const directory = await folder(raw.site.folder, "site.folder");
    site = {
      folder: directory,
      build: required(raw.site.build, "site.build"),
      output: await projectPath(root, resolve(directory, required(raw.site.output, "site.output"))),
    };
  }
  const screens: ScreenConfig[] = [];
  if (raw.screens !== undefined) {
    const directory = await specsFolder(raw.screens.specs, "screens.specs");
    for (const contract of await filesIn(directory, [".ts", ".tsx"])) {
      screens.push({ name: nameOf(contract), contract: join(directory, contract), runs });
    }
  }

  return {
    root,
    lean: { toolchain, samples },
    modules: specs.map((spec) => ({
      name: nameOf(spec),
      spec: join(logicSpecs, spec),
      impl: join(impl, spec),
      wasm: join(generated, `${nameOf(spec).toLowerCase()}.wasm`),
      binding: join(generated, `${nameOf(spec).toLowerCase()}.ts`),
    })),
    screens,
    site,
    protocol: raw.screens && join(generated, "screen-protocol.ts"),
  };
};
