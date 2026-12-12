import { lstat, mkdir, rename, unlink, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { Rejected } from "./run";

/** Paths are printed the way the person running the check would type them. */
export const shown = (path: string) => relative(process.cwd(), path) || path;

const fileInfo = (path: string) =>
  lstat(path).catch((error) => {
    if (error.code !== "ENOENT") throw error;
  });

export const projectPath = async (root: string, path: string): Promise<string> => {
  const target = resolve(root, path);
  const local = relative(root, target);
  if (local === ".." || local.startsWith(`..${sep}`) || isAbsolute(local)) {
    throw new Rejected(`${shown(target)} is outside ${shown(root)}`);
  }

  let current = root;
  for (const part of local.split(sep)) {
    current = join(current, part);
    const entry = await fileInfo(current);
    if (!entry) break;
    if (entry.isSymbolicLink()) throw new Rejected(`Refusing to follow symbolic link ${shown(current)}`);
    if (!entry.isDirectory() && !entry.isFile()) throw new Rejected(`Unexpected file type at ${shown(current)}`);
  }
  return target;
};

/** Replace the directory entry so writing a hard-linked file never modifies its other owners. */
export const writeProjectFile = async (root: string, path: string, data: string | Uint8Array) => {
  const target = await projectPath(root, path);
  await mkdir(dirname(target), { recursive: true });
  const temporary = join(dirname(target), `.surety-${crypto.randomUUID()}`);
  const previous = await fileInfo(target);
  try {
    await writeFile(temporary, data, { flag: "wx", mode: previous ? previous.mode & 0o777 : 0o644 });
    await rename(temporary, target);
  } finally {
    await unlink(temporary).catch(() => {});
  }
};
