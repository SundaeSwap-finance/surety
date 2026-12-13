import { dirname, extname, relative, resolve } from "node:path";
import { fingerprint } from "../cache";
import { maxSpecFiles, ownedByPerson, type Config } from "../config";
import { readProjectFile } from "../paths";
import { Rejected } from "../run";

export type ContractInputs = { directories: string[]; key?: string };

const extensions = [".tsx", ".ts", ".jsx", ".js", ".mjs", ".cjs", ".mts", ".cts", ".json"];

/** Capture local helpers in the approved snapshot. Only the isolated worker loads them. */
export const contractInputs = async (config: Config, files: Map<string, Buffer>) => {
  const { root, screens } = config;
  const inputs = new Map<string, ContractInputs>();
  const generated = new Set([config.protocol, ...config.modules.map((module) => module.binding)]);

  const helper = async (path: string) => {
    const candidates = extensions.includes(extname(path)) ? [path] : extensions.map((extension) => path + extension);
    for (const candidate of candidates) {
      const name = relative(root, candidate);
      if (files.has(name)) return name;
      try {
        const data = await readProjectFile(root, candidate);
        if (files.size >= maxSpecFiles) throw new Rejected("Too many spec files");
        files.set(name, data);
        return name;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
    }
  };

  for (const screen of screens) {
    const visited = new Map<string, string>();
    let cacheable = true;
    const visit = async (name: string) => {
      if (visited.has(name)) return;
      const bytes = files.get(name)!;
      visited.set(name, Bun.SHA256.hash(bytes, "hex"));
      if (extname(name) === ".json") return;
      const source = bytes.toString();
      if (/\b(?:import|require)\s*\(|\b(?:Bun|process|Deno)\s*\./.test(source)) cacheable = false;
      const scanner = new Bun.Transpiler({ loader: name.endsWith("x") ? "tsx" : "ts" });
      let imports;
      try {
        imports = scanner.scanImports(source);
      } catch {
        // The worker reports contract syntax errors.
        cacheable = false;
        return;
      }
      for (const dependency of imports) {
        if (dependency.kind !== "import-statement" || !dependency.path.startsWith(".")) {
          cacheable = false;
          continue;
        }
        const path = resolve(root, dirname(name), dependency.path);
        if (generated.has(path) || generated.has(path + ".ts")) continue;
        const local = relative(root, path);
        const file = ownedByPerson(dirname(local)) && (await helper(path));
        if (file) await visit(file);
        else cacheable = false;
      }
    };
    const contract = relative(root, screen.contract);
    await visit(contract);
    const directories = [...new Set([...visited.keys()].map((file) => dirname(file)))];
    inputs.set(screen.name, { directories, key: cacheable ? fingerprint([...visited]) : undefined });
  }
  return inputs;
};
