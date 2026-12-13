import { dirname, extname } from "node:path";
import { fingerprint } from "../cache";
import { projectPath } from "../paths";

/** Follow each contract's own local imports. If inputs can't be traced,
 * run the sessions normally instead of guessing at a dependency list. */
export const contractKey = async (root: string, contract: string) => {
  const files = new Map<string, string>();
  const visit = async (path: string): Promise<boolean> => {
    if (files.has(path)) return true;
    const source = await Bun.file(await projectPath(root, path)).text();
    files.set(path, source);
    const extension = extname(path);
    if (extension === ".json") return true;
    if (!/^\.[cm]?[jt]sx?$/.test(extension)) return false;
    if (/\b(?:import|require)\s*\(|\b(?:Bun|process|Deno)\s*\./.test(source)) return false;
    const scanner = new Bun.Transpiler({ loader: extension.endsWith("x") ? "tsx" : "ts" });
    for (const dependency of scanner.scanImports(source)) {
      if (dependency.kind !== "import-statement" || !dependency.path.startsWith(".")) return false;
      if (!(await visit(Bun.resolveSync(dependency.path, dirname(path))))) return false;
    }
    return true;
  };
  try {
    if (await visit(contract)) return fingerprint([...files]);
  } catch {
    // Resolution and contract errors are reported by the real loader.
  }
};
