import { afterEach, beforeAll, expect, test } from "bun:test";
import { chmod, cp, readdir } from "node:fs/promises";
import { join } from "node:path";
import { configName, loadConfig } from "../src/config";
import { bundleScreen, cleanProjects, temporaryProject } from "./project";

beforeAll(bundleScreen);
afterEach(cleanProjects);

const cli = join(import.meta.dir, "..", "src", "cli.ts");
const fixture = join(import.meta.dir, "fixture");
const toolchain = "leanprover/lean4:v4.36.0";

// Keep the developer's PATH, toolchains and shell profiles out of initialization tests.
const host = (root: string) => ({
  HOME: join(root, "host"),
  ELAN_HOME: join(root, "host", ".elan"),
  BUN_INSTALL: join(root, "host", ".bun"),
  PATH: join(root, "host", "bin"),
});

const interactive = async (cwd: string, ...answers: string[]) => {
  let output = "";
  const child = Bun.spawn([process.execPath, cli, "init"], {
    cwd,
    env: { ...host(cwd), TERM: "dumb" },
    terminal: { data: (_, bytes) => (output += new TextDecoder().decode(bytes)) },
    timeout: 4000,
  });
  child.terminal!.write(answers.join("\n") + "\n");
  const code = await child.exited;
  child.terminal!.close();
  return { code, output };
};

const run = async (cwd: string, ...args: string[]) => {
  const child = Bun.spawn([process.execPath, cli, ...args], {
    cwd,
    env: args[0] === "check" ? { ...host(cwd), PATH: host(cwd).PATH + ":/usr/bin:/bin" } : host(cwd),
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const [code, out, err] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
  return { code, output: out + err };
};

test("setup retries an invalid choice and offers only the Lean dependencies", async () => {
  const root = await temporaryProject();
  const { code, output } = await interactive(root, "maybe", "lean", "n");
  expect(code, output).toBe(0);
  expect(output).toContain("Install Elan");
  expect(output).not.toContain("Install Bun");
  const source = await Bun.file(join(root, configName)).text();
  expect(source).toContain("[logic]");
  expect(source).not.toContain("[site]");
  expect(source).not.toContain("[screens]");
  await cp(join(fixture, "h.specs/logic"), join(root, "h.specs/logic"), { recursive: true });
  const config = await loadConfig(join(root, configName));
  expect(config.modules).toHaveLength(1);
  expect(config.site).toBeUndefined();
});

test("screen-only setup offers Bun and checks a real page with no Lean tools or bindings", async () => {
  const root = await temporaryProject();
  const { code, output } = await interactive(root, "2", "");
  expect(code, output).toBe(0);
  expect(output).toContain("Install Bun");
  expect(output).not.toContain("Install Elan");
  const path = join(root, configName);
  const source = await Bun.file(path).text();
  expect(source).not.toContain("[logic]");
  expect(source).not.toContain("toolchain");
  await expect(loadConfig(path)).rejects.toThrow("No .ts or .tsx");
  await Bun.write(path, source.replace("[screens]", "[screens]\nruns = 1").replace("bun install && bun run build", "true"));
  await cp(join(fixture, "h.specs/screens/status.ts"), join(root, "h.specs/screens/status.ts"));
  await cp(join(fixture, "site/status.html"), join(root, "site/dist/status.html"));
  const result = await run(root, "check");
  expect(result.code, result.output).toBe(0);
  expect(result.output).toContain("PASS  status screen");
  expect(result.output).not.toContain(" prove ");
  await Bun.write(join(root, "site/dist/status.html"), '<output data-testid="form-status">Wrong</output>');
  expect((await run(root, "check")).code).toBe(1);
});

test("noninteractive init defaults to both and never installs, and --verify selects a single mode", async () => {
  const root = await temporaryProject();
  const { code, output } = await run(root, "init");
  expect(code, output).toBe(0);
  expect(output).not.toContain("[y/N]");
  expect(await Bun.file(join(root, configName)).text()).toBe(await Bun.file(join(import.meta.dir, "../src/init/starter.toml")).text());
  const other = await temporaryProject();
  expect((await run(other, "init", "--verify", "none")).code).toBe(2);
  expect((await run(other, "init", "--verify", "screen")).code).toBe(0);
  const config = await Bun.file(join(other, configName)).text();
  expect(config).not.toContain("[logic]");
  expect((await run(other, "init", "--verify", "lean")).code).toBe(1);
  expect(await Bun.file(join(other, configName)).text()).toBe(config);
});

test("init inspects existing settings without running the build or asking to replace the config", async () => {
  const root = await temporaryProject();
  const source = 'generated = "gen"\n[screens]\nspecs = "h.custom"\n[site]\nfolder = "."\nbuild = "echo built > built"\noutput = "dist"\n';
  await Bun.write(join(root, configName), source);
  await Bun.write(join(root, "h.custom/page.tsx"), "throw new Error('do not import during init')");
  const { code, output } = await interactive(root);
  expect(code, output).toBe(0);
  expect(output).toContain("h.custom");
  expect(output).not.toContain("Which verifications");
  expect(output).not.toContain("[y/N]");
  expect(await Bun.file(join(root, configName)).text()).toBe(source);
  expect(await Bun.file(join(root, "built")).exists()).toBe(false);
});

const executable = async (root: string, name: string, body: string, bin = host(root).PATH) => {
  const file = join(bin, name);
  await Bun.write(file, "#!/bin/sh\n" + body);
  await chmod(file, 0o755);
};

test("setup uses standalone tools on PATH before looking in user installation directories", async () => {
  const root = await temporaryProject();
  for (const name of ["lean", "lake", "bun"]) await executable(root, name, "exit 0");
  await executable(root, "elan", "exit 1", join(host(root).ELAN_HOME, "bin"));
  await executable(root, "bun", "exit 1", join(host(root).BUN_INSTALL, "bin"));
  const setup = await interactive(root, "both");
  expect(setup.code, setup.output).toBe(0);
  expect(setup.output).not.toContain("[y/N]");
  const install = await run(root, "install");
  expect(install.code, install.output).toBe(0);
  for (const name of ["lean", "lake", "bun"]) expect(install.output).toContain(join(host(root).PATH, name));
});

test("the site build reuses Bun in BUN_INSTALL until a PATH entry takes precedence", async () => {
  const root = await temporaryProject();
  await executable(root, "bun", 'echo fallback > "$HOME/used"', join(host(root).BUN_INSTALL, "bin"));
  const setup = await interactive(root, "screen");
  expect(setup.code, setup.output).toBe(0);
  expect(setup.output).not.toContain("[y/N]");
  const path = join(root, configName);
  await Bun.write(path, (await Bun.file(path).text()).replace("[screens]", "[screens]\nruns = 1"));
  await cp(join(fixture, "h.specs/screens/status.ts"), join(root, "h.specs/screens/status.ts"));
  await cp(join(fixture, "site/status.html"), join(root, "site/dist/status.html"));
  for (const source of ["fallback", "path"]) {
    if (source === "path") await executable(root, "bun", 'echo path > "$HOME/used"');
    const checked = await run(root, "check");
    expect(checked.code, checked.output).toBe(0);
    expect(await Bun.file(join(host(root).HOME, "used")).text()).toBe(source + "\n");
  }
});

const withElan = async () => {
  const root = await temporaryProject();
  await executable(root, "elan", `
    case "$2" in
      list) if [ -f "$HOME/installed" ]; then echo "${toolchain} (default)"; fi ;;
      install) echo "$*" > "$HOME/installed" ;;
      *) exit 1 ;;
    esac`);
  for (const name of ["lean", "lake", "bun"]) await executable(root, name, "exit 1");
  return root;
};

test("install sets up the host without initializing the directory and skips installed tools", async () => {
  const root = await withElan();
  const screen = await run(root, "install", "--verify", "screen");
  expect(screen.code, screen.output).toBe(0);
  expect(screen.output).toContain("Found Bun");
  expect(await readdir(root)).toEqual(["host"]);
  expect(await Bun.file(join(root, "host", "installed")).exists()).toBe(false);

  const first = await run(root, "install");
  expect(first.code, first.output).toBe(0);
  expect(first.output).toContain("Found Bun");
  expect(await Bun.file(join(root, "host", "installed")).text()).toBe(`toolchain install ${toolchain}\n`);
  const second = await run(root, "install");
  expect(second.code, second.output).toBe(0);
  expect(second.output).toContain("Found Lean and Lake");
  expect((await readdir(root)).sort()).toEqual(["host"]);
});

test("install uses the configured build and never runs it", async () => {
  const root = await withElan();
  const source = 'generated = "gen"\n[screens]\nspecs = "h.pages"\n[site]\nfolder = "."\nbuild = "echo built > built"\noutput = "dist"\n';
  await Bun.write(join(root, configName), source);
  const result = await run(root, "install");
  expect(result.code, result.output).toBe(0);
  expect(result.output).not.toContain("Found Bun");
  expect(await Bun.file(join(root, "host", "installed")).exists()).toBe(false);
  expect((await readdir(root)).sort()).toEqual([configName, "host"]);
  expect(await Bun.file(join(root, configName)).text()).toBe(source);
});

test("install recognizes a shortened Lean version and leaves custom toolchains to the user", async () => {
  const root = await withElan();
  const path = join(root, configName);
  const config = (toolchain: string) =>
    `toolchain = "${toolchain}"\ngenerated = "generated"\n[logic]\nspecs = "h.logic"\nimpl = "impl"\n`;
  await Bun.write(path, config("4.36.0"));
  const result = await run(root, "install");
  expect(result.code, result.output).toBe(0);
  expect(result.output).not.toContain("Found Bun");
  const installed = join(root, "host", "installed");
  expect(await Bun.file(installed).text()).toBe("toolchain install 4.36.0\n");
  await Bun.write(path, config("someone/other:branch"));
  const custom = await run(root, "install");
  expect(custom.code).toBe(1);
  expect(custom.output).toContain("custom toolchain");
  expect(await Bun.file(installed).text()).toBe("toolchain install 4.36.0\n");
});

test("Elan installs the pinned toolchain only on consent and skips it on rerun", async () => {
  const root = await withElan();
  const installed = join(root, "host", "installed");
  const declined = await interactive(root, "", "no");
  expect(declined.code, declined.output).toBe(0);
  expect(declined.output).toContain(`Install ${toolchain}`);
  expect(await Bun.file(installed).exists()).toBe(false);
  const accepted = await interactive(root, "yes");
  expect(accepted.code, accepted.output).toBe(0);
  expect(await Bun.file(installed).text(), accepted.output).toBe(`toolchain install ${toolchain}\n`);
  const rerun = await interactive(root);
  expect(rerun.code, rerun.output).toBe(0);
  expect(rerun.output).not.toContain("[y/N]");
});

test("a failed install reports the failure and keeps the chosen configuration", async () => {
  const root = await temporaryProject();
  await executable(root, "elan", 'if [ "$2" = install ]; then echo failed >&2; exit 1; fi');
  const { code, output } = await interactive(root, "lean", "y");
  expect(code).toBe(1);
  expect(output).toContain("Failed to install");
  expect(await Bun.file(join(root, configName)).exists()).toBe(true);
});

test("a project cannot silently disable all checks", async () => {
  const root = await temporaryProject();
  await Bun.write(join(root, configName), 'generated = "generated"');
  await expect(loadConfig(join(root, configName))).rejects.toThrow("must enable");
});

/** Send keys only once the prompt has entered raw mode and displayed its choices. */
const terminalRun = async (cwd: string, args: string[], steps: [string, string][] = [], noColor = false) => {
  let output = "";
  const child = Bun.spawn([process.execPath, cli, ...args], {
    cwd,
    env: { ...host(cwd), TERM: "xterm-256color", ...(noColor && { NO_COLOR: "1" }) },
    terminal: {
      cols: 70,
      data: (tty, bytes) => {
        output += new TextDecoder().decode(bytes);
        if (steps.length && Bun.stripANSI(output).includes(steps[0][0])) tty.write(steps.shift()![1]);
      },
    },
    timeout: 4000,
  });
  const code = await child.exited;
  child.terminal!.close();
  return { code, output, plain: Bun.stripANSI(output) };
};

test("arrow keys choose screen verification and Enter skips installation by default", async () => {
  const root = await temporaryProject();
  const result = await terminalRun(root, ["init"], [["to navigate", "\x1b[A\r"], ["No, skip", "\r"]]);
  expect(result.code, result.plain).toBe(0);
  expect(result.plain).toContain("Screen contracts");
  expect(result.plain).toContain("Install Bun");
  expect(result.plain).not.toContain("Install Elan");
  const source = await Bun.file(join(root, configName)).text();
  expect(source).toContain("[screens]");
  expect(source).not.toContain("[logic]");
});

test("cancelling the selection exits without writing setup files", async () => {
  const root = await temporaryProject();
  const result = await terminalRun(root, ["init"], [["to navigate", "\x03"]]);
  expect(result.code, result.plain).toBe(130);
  expect(result.plain).toContain("Setup cancelled");
  expect(await Bun.file(join(root, configName)).exists()).toBe(false);
  expect(await Bun.file(join(root, "AGENTS.md")).exists()).toBe(false);
});

test("help highlights flags and TOML only on color terminals", async () => {
  const root = await temporaryProject();
  const help = await terminalRun(root, ["init", "--help"]);
  expect(help.code).toBe(0);
  expect(help.output).toMatch(/\x1b\[\d+m--verify/);
  expect(help.output).toMatch(/\x1b\[\d+m\[logic\]/);
  const monochrome = await terminalRun(root, ["init", "--help"], [], true);
  expect(monochrome.output).toBe(help.plain);
  const piped = await run(root, "init", "--help");
  expect(piped.output).toBe(help.plain.replaceAll("\r", ""));
  expect(await Bun.file(join(root, configName)).exists()).toBe(false);
});

test("terminal reports distinguish failures from blocked checks and summarize totals", async () => {
  const root = await temporaryProject();
  await run(root, "init", "--verify", "screen");
  await Bun.write(join(root, "h.specs/screens/test.ts"), "export const contract = {};");
  const result = await terminalRun(root, ["check"]);
  expect(result.code, result.plain).toBe(1);
  expect(result.plain).toContain("FAIL  test contract");
  expect(result.plain).toContain("SKIP  site build");
  expect(result.plain).toContain("1 failed");
  expect(result.plain).toContain("2 skipped");
});
