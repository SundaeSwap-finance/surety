import { mkdir } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import { commandPath, readProjectFile, writeProjectFile } from "./paths";

export const fingerprint = (inputs: unknown) => Bun.SHA256.hash(JSON.stringify(inputs), "hex");

const fileDigest = async (path: string) => {
  const hash = new Bun.SHA256();
  const stream = Bun.file(path).stream();
  await stream.pipeTo(new WritableStream({ write: (chunk) => { hash.update(chunk); } }));
  return hash.digest("hex");
};

// A compiled CLI includes the verifier, browser and Lean scripts. When running
// from source, fingerprint the corresponding inputs instead of the Bun binary.
const verifier = async () => {
  if (Bun.embeddedFiles.length) return fileDigest(process.execPath);
  const cwd = dirname(import.meta.dir);
  const files = ["bun.lock", "build/worker.js", "build/screen-protocol.txt", "build/generated/gate.ts", "build/generated/gate.wasm"];
  for await (const file of new Bun.Glob("src/**/*").scan({ cwd, onlyFiles: true })) files.push(file);
  const inputs = await Promise.all(files.sort().map(async (file) => [file, await fileDigest(join(cwd, file))]));
  return fingerprint([Bun.revision, process.platform, process.arch, inputs]);
};

type Entry = { key: string; value: unknown };

/** Keep one successful result per stage, outside the checkout. A missing,
 * unreadable or damaged cache must never prevent a normal verification. */
export const openCache = async (configPath: string, refresh: boolean) => {
  const custom = process.env.XDG_CACHE_HOME;
  const base = custom && isAbsolute(custom) ? custom : join(homedir(), ".cache");
  const directory = await commandPath(join(base, "surety")).catch(() => undefined);
  if (!directory) return;
  const local = relative(dirname(configPath), directory);
  if (local !== ".." && !local.startsWith(`..${sep}`)) return;
  const path = join(directory, fingerprint(configPath) + ".json");
  const version = await verifier().catch(() => undefined);
  if (!version) return;
  let entries = new Map<string, Entry>();
  if (!refresh) {
    try {
      const { checksum, results } = JSON.parse((await readProjectFile(directory, path, 64 * 1024 * 1024)).toString());
      if (checksum === fingerprint([version, results])) entries = new Map(results);
    } catch {
      // Cold cache.
    }
  }
  return {
    lookup<T>(id: string, inputs: unknown) {
      const key = fingerprint(inputs);
      const previous = entries.get(id);
      // Only restore the entry once all the checks for this result pass.
      entries.delete(id);
      return {
        hit: previous?.key === key ? (previous.value as T) : undefined,
        save: (value: T) => entries.set(id, { key, value }),
      };
    },
    async flush() {
      const results = [...entries];
      const checksum = fingerprint([version, results]);
      try {
        await mkdir(directory, { recursive: true, mode: 0o700 });
        await writeProjectFile(directory, path, JSON.stringify({ checksum, results }));
      } catch {
        // A read-only cache directory is fine.
      }
    },
  };
};

export type Cache = NonNullable<Awaited<ReturnType<typeof openCache>>>;
