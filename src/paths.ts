import { constants, open, lstat, mkdir, rename, unlink, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { Rejected } from "./run";

/** Paths are printed the way the person running the check would type them. */
export const shown = (path: string) => relative(process.cwd(), path) || path;

const fileInfo = (path: string) =>
  lstat(path).catch((error) => {
    if (error.code !== "ENOENT") throw error;
  });

export const projectPath = async (root: string, path: string): Promise<string> => {
  if ((await lstat(root)).isSymbolicLink()) throw new Rejected(`Refusing symbolic link ${shown(root)}`);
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

export const commandPath = (path: string) => {
  const absolute = resolve(path);
  const target = process.platform === "darwin" ? absolute.replace(/^\/(tmp|var|etc)\//, "/private/$1/") : absolute;
  return projectPath(sep, target);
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

export const readProjectFile = async (root: string, path: string, limit = 2 * 1024 * 1024) => {
  const target = await projectPath(root, path);
  const handle = await open(target, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.nlink !== 1 || info.size > limit) {
      throw new Rejected(`Expected a regular file without hard links of at most ${limit} bytes at ${shown(target)}`);
    }
    const data = Buffer.alloc(info.size + 1);
    let offset = 0;
    while (offset < data.length) {
      const { bytesRead } = await handle.read(data, offset, data.length - offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    if (offset !== info.size) throw new Rejected(`${shown(target)} changed while being read`);
    return data.subarray(0, offset);
  } finally {
    await handle.close();
  }
};
