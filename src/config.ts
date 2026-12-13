import { readdir, realpath } from "node:fs/promises";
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
  file: string;
  root: string;
  lean?: { toolchain: string; samples: number };
  modules: ModuleConfig[];
  screens: ScreenConfig[];
  site?: SiteConfig;
  /** Where the screen contract's types are written. Absent when the config has no `[screens]`. */
  protocol?: string;
};

/** The config names folders by who writes them. Files are matched across folders by name. */
type RawConfig = {
  toolchain?: string;
  generated: string;
  logic?: { specs: string; impl: string; samples?: number };
  screens?: { specs: string; runs?: number };
  site?: { folder: string; build: string; output: string };
};

/** Initialization can inspect the project before the first specs have been written. */
const inspectSpecs = async (directory: string, extensions: string[]) => {
  const entries = await readdir(directory, { withFileTypes: true }).catch((error) => {
    if (error.code === "ENOENT") return [];
    throw new Rejected(`Cannot read specs in ${shown(directory)}`);
  });
  const files = entries.filter((entry) => extensions.includes(extname(entry.name)));
  const invalid = files.find((entry) => !entry.isFile());
  if (invalid) throw new Rejected(`${shown(join(directory, invalid.name))} must be a regular file`);
  return { directory, extensions, files: files.map((entry) => entry.name).sort() };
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

/** Resolve the enabled checks without reading files or executing project code. */
export const parseSettings = (file: string, source: string) => {
  const raw = Bun.TOML.parse(source) as RawConfig;
  if (raw.logic === undefined && raw.screens === undefined) {
    throw new Rejected(`${shown(file)} must enable [logic], [screens] or both`);
  }
  if (raw.screens !== undefined && raw.site === undefined) {
    throw new Rejected(
      `${shown(file)} has [screens] but no [site]. Add a [site] section with folder, build and output, so Surety can build the site and check it.`,
    );
  }

  return {
    ...raw,
    logic: raw.logic === undefined ? undefined : { ...raw.logic, toolchain: required(raw.toolchain, "toolchain") },
    site: raw.site === undefined ? undefined : { ...raw.site, build: required(raw.site.build, "site.build") },
  };
};

export const inspectProject = async (file: string, source: string) => {
  const root = dirname(file);
  const raw = parseSettings(file, source);
  const folder = (value: string | undefined, key: string) => projectPath(root, required(value, key));
  const specsFolder = async (value: string | undefined, key: string, extensions: string[]) => {
    const directory = await folder(value, key);
    if (!ownedByPerson(relative(root, directory))) {
      throw new Rejected(
        `${shown(file)} keeps specs in "${value}". A specs folder must sit in a folder whose name starts with h. (for example h.specs), so that agents cannot edit it.`,
      );
    }
    return inspectSpecs(directory, extensions);
  };

  const generated = await folder(raw.generated, "generated");
  if (generated === root || ownedByPerson(relative(root, generated).toLowerCase())) {
    throw new Rejected("generated must be a separate folder outside person-owned paths");
  }
  let logic;
  if (raw.logic !== undefined) {
    logic = {
      toolchain: raw.logic.toolchain,
      samples: positiveCount(raw.logic.samples ?? 10_000, "logic.samples"),
      specs: await specsFolder(raw.logic.specs, "logic.specs", [".lean"]),
      impl: await folder(raw.logic.impl, "logic.impl"),
    };
  }
  let site: SiteConfig | undefined;
  if (raw.site !== undefined) {
    const directory = await folder(raw.site.folder, "site.folder");
    site = {
      folder: directory,
      build: raw.site.build,
      output: await projectPath(root, resolve(directory, required(raw.site.output, "site.output"))),
    };
  }
  let screens;
  if (raw.screens !== undefined) {
    screens = {
      specs: await specsFolder(raw.screens.specs, "screens.specs", [".ts", ".tsx"]),
      runs: positiveCount(raw.screens.runs ?? 1000, "screens.runs"),
    };
  }
  return { root, generated, logic, screens, site };
};

export const loadConfig = async (path: string): Promise<Config> => {
  const absolute = resolve(path);
  const file = await realpath(await projectPath(dirname(absolute), absolute));
  const source = await Bun.file(file).text();
  const { root, generated, logic, screens, site } = await inspectProject(file, source);
  for (const group of [logic, screens]) {
    if (group && !group.specs.files.length) {
      throw new Rejected(`No ${group.specs.extensions.join(" or ")} files in ${shown(group.specs.directory)}`);
    }
  }

  const names = new Set<string>();
  const modules: ModuleConfig[] = [];
  if (logic) {
    for (const spec of logic.specs.files) {
      const name = nameOf(spec);
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new Rejected(`Invalid Lean module name: ${name}`);
      if (names.has(name.toLowerCase())) throw new Rejected(`Duplicate generated file name for ${name}`);
      names.add(name.toLowerCase());
      modules.push({
        name,
        spec: join(logic.specs.directory, spec),
        impl: join(logic.impl, spec),
        wasm: join(generated, `${name.toLowerCase()}.wasm`),
        binding: join(generated, `${name.toLowerCase()}.ts`),
      });
    }
  }

  return {
    file,
    root,
    lean: logic && { toolchain: logic.toolchain, samples: logic.samples },
    modules,
    screens: screens
      ? screens.specs.files.map((file) => ({
          name: nameOf(file),
          contract: join(screens.specs.directory, file),
          runs: screens.runs,
        }))
      : [],
    site,
    protocol: screens && join(generated, "screen-protocol.ts"),
  };
};
