import { readdir } from "node:fs/promises";
import { basename, dirname, extname, join, relative, resolve, sep } from "node:path";
import { projectPath, readProjectFile, shown } from "./paths";
import { Rejected } from "./run";

/** Surety's convention: anything a person owns has a name starting with `h.`, so one pair of deny rules protects all of it. */
export const ownedByPerson = (path: string) => path.split(sep).some((segment) => segment.startsWith("h."));

export const configName = "h.surety.toml";
export const maxSpecFiles = 128;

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

export type SiteConfig = {
  folder: string;
  entries: string[];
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
  site?: { folder: string; entries: string[] };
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
  const keys = (value: object, allowed: string[]) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Rejected("Expected a config table");
    for (const key of Object.keys(value)) if (!allowed.includes(key)) throw new Rejected(`Unexpected config key ${key}`);
  };
  keys(raw, ["toolchain", "generated", "logic", "screens", "site"]);
  if (raw.logic !== undefined) keys(raw.logic, ["specs", "impl", "samples"]);
  if (raw.screens !== undefined) keys(raw.screens, ["specs", "runs"]);
  if (raw.site !== undefined) {
    if (raw.site && typeof raw.site === "object" && Object.hasOwn(raw.site, "build")) {
      throw new Rejected(
        "Surety cannot run project build commands. Set site.folder to the HTML source directory and list its pages in site.entries.",
      );
    }
    keys(raw.site, ["folder", "entries"]);
  }
  if (raw.logic === undefined && raw.screens === undefined) {
    throw new Rejected(`${shown(file)} must enable [logic], [screens] or both`);
  }
  if ((raw.screens !== undefined) !== (raw.site !== undefined)) {
    throw new Rejected(`${shown(file)} must specify both [screens] and [site] or neither.`);
  }

  const logic = raw.logic && {
    ...raw.logic,
    toolchain: required(raw.toolchain, "toolchain").replace(/^(?:leanprover\/lean4:)?v?(\d+\.\d+\.\d+)$/, "leanprover/lean4:v$1"),
  };
  return { ...raw, logic };
};

export const inspectProject = async (file: string, source: string) => {
  const root = dirname(file);
  const raw = parseSettings(file, source);
  const folder = (value: string | undefined, key: string) => {
    const path = required(value, key);
    if (!path.split("/").every((part) => /^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(part))) {
      throw new Rejected(`${key} must be a simple project-relative path`);
    }
    return projectPath(root, path);
  };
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
    if (ownedByPerson(relative(root, directory).toLowerCase())) throw new Rejected("site.folder cannot be person-owned");
    const entries = raw.site.entries;
    if (
      !Array.isArray(entries) ||
      !entries.length ||
      entries.some((entry) => typeof entry !== "string" || !/^[a-zA-Z0-9_][a-zA-Z0-9_.-]*\.html$/.test(entry))
    ) {
      throw new Rejected("site.entries must list HTML files in the site folder");
    }
    site = { folder: directory, entries, output: join(directory, "dist") };
  }
  let screens;
  if (raw.screens !== undefined) {
    screens = {
      specs: await specsFolder(raw.screens.specs, "screens.specs", [".ts", ".tsx"]),
      runs: positiveCount(raw.screens.runs ?? 1000, "screens.runs"),
    };
  }
  if ((logic && logic.samples > 100_000) || (screens && screens.runs > 10_000)) {
    throw new Rejected("Too many samples or screen runs");
  }
  const paths = [generated];
  if (logic) {
    if (ownedByPerson(relative(root, logic.impl).toLowerCase())) throw new Rejected("logic.impl cannot be person-owned");
    paths.push(logic.specs.directory, logic.impl);
  }
  if (screens && site) paths.push(screens.specs.directory, site.folder);
  const all = paths.map((path) => relative(root, path).toLowerCase() + "/");
  if (all.some((path, i) => all.some((other, j) => i !== j && path.startsWith(other)))) {
    throw new Rejected("Keep specs, implementation, generated files and site in separate directories");
  }
  return { root, generated, logic, screens, site };
};

export const loadConfig = async (path: string, source?: Buffer): Promise<Config> => {
  const file = resolve(path);
  const contents = source ?? (await readProjectFile(dirname(file), file));
  const { root, generated, logic, screens, site } = await inspectProject(file, contents.toString());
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

  const contracts: ScreenConfig[] = [];
  if (screens) {
    const seen = new Set<string>();
    for (const contract of screens.specs.files) {
      const name = nameOf(contract);
      const key = name.toLowerCase();
      if (!/^[a-z0-9_-]+$/.test(key) || seen.has(key)) throw new Rejected(`Invalid or duplicate screen name: ${contract}`);
      seen.add(key);
      contracts.push({ name, contract: join(screens.specs.directory, contract), runs: screens.runs });
    }
  }
  return {
    file,
    root,
    lean: logic && { toolchain: logic.toolchain, samples: logic.samples },
    modules,
    screens: contracts,
    site,
    protocol: screens && join(generated, "screen-protocol.ts"),
  };
};
