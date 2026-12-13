import { existsSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { homedir } from "node:os";

export type Task = {
  command: string[];
  cwd: string;
  read?: string[];
  write?: string[];
  lean?: string;
  bun?: boolean;
  timeout?: number;
};

export const toolchain = "leanprover/lean4:v4.36.0";
export const elanHome = join(homedir(), ".elan");
const prefix = join(elanHome, "toolchains", toolchain.replace("/", "--").replace(":", "---"));
export const hasToolchain = () => existsSync(join(prefix, "bin", "lean"));

export const leanPrefix = (name: string) => {
  if (name !== toolchain) throw new Error(`Surety requires ${toolchain}`);
  if (!hasToolchain()) throw new Error(`Install ${name} with elan before running Surety`);
  return realpathSync(prefix);
};

const mac = ({ command, read, write }: { command: string[]; read: string[]; write: string[] }) => {
  const params: string[] = [];
  const path = (value: string) => {
    const key = `P${params.length}`;
    params.push("-D", `${key}=${value}`);
    return `(param "${key}")`;
  };
  const binary = path(command[0]);
  const profile = `(version 1)
(deny default)
(allow sysctl-read (sysctl-name-prefix "hw.") (sysctl-name-prefix "machdep.cpu.")
  (sysctl-name "kern.osrelease" "kern.osversion" "kern.ostype" "kern.osproductversion" "kern.version"
    "kern.argmax" "kern.maxfilesperproc" "kern.maxprocperuid" "vm.pagesize"))
(allow file-read-metadata (path-ancestors ${binary}) ${read.map((dir) => `(path-ancestors ${path(dir)})`).join(" ")})
(allow process-exec (literal ${binary}))
(allow file-read* file-map-executable
  (literal ${binary}) (literal "/") (subpath "/System/Library") (subpath "/System/Volumes/Preboot/Cryptexes")
  (subpath "/usr/lib") (subpath "/usr/share") (literal "/dev/random") (literal "/dev/urandom")
  ${read.map((dir) => `(subpath ${path(dir)})`).join("\n  ")})
(allow file-read* file-write-data (literal "/dev/null") (literal "/dev/zero"))
${write.map((dir) => `(allow file-write* (subpath ${path(dir)}))`).join("\n")}`;
  return ["/usr/bin/sandbox-exec", ...params, "-p", profile, ...command];
};

const linux = ({ command, read, write, cwd }: { command: string[]; read: string[]; write: string[]; cwd: string }) => {
  const bwrap = "/usr/bin/bwrap";
  if (!existsSync(bwrap)) throw new Error("Surety requires bubblewrap to isolate checks on Linux");
  const libraries = ["/usr/lib", "/usr/lib64", "/lib", "/lib64", "/usr/share", "/etc/ld.so.cache"].filter(existsSync);
  return [
    bwrap,
    "--unshare-all",
    "--unshare-user",
    "--disable-userns",
    "--new-session",
    "--die-with-parent",
    "--cap-drop",
    "ALL",
    "--dev",
    "/dev",
    "--proc",
    "/proc",
    ...[...libraries, ...read, command[0]].flatMap((file) => ["--ro-bind", file, file]),
    ...write.flatMap((dir) => ["--bind", dir, dir]),
    "--remount-ro",
    "/",
    "--chdir",
    cwd,
    "--",
    ...command,
  ];
};

export const isolate = (task: Task) => {
  const cwd = realpathSync(task.cwd);
  const write = (task.write ?? []).map((dir) => realpathSync(dir));
  const read = [cwd, ...(task.read ?? []), ...write].map((dir) => realpathSync(dir));
  const command = [realpathSync(task.command[0]), ...task.command.slice(1)];
  const sandbox = process.platform === "darwin" ? mac : process.platform === "linux" ? linux : undefined;
  if (!sandbox) throw new Error("Surety cannot isolate project code on this operating system");
  const env: Record<string, string> = { HOME: "/nonexistent", PATH: "/nonexistent", LANG: "C.UTF-8", TMPDIR: write[0] ?? "/nonexistent" };
  if (task.lean) Object.assign(env, { LEAN_PATH: task.lean, LEAN_SYSROOT: dirname(dirname(command[0])) });
  if (task.bun) Object.assign(env, { BUN_BE_BUN: "1", BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0", BUN_CONFIG_NO_INSTALL: "1" });
  return { command: sandbox({ command, read: [...new Set(read)], write, cwd }), cwd, env };
};
