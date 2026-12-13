import { tmpdir } from "node:os";
import { basename, dirname } from "node:path";
import { configName, parseSettings } from "./config";
import { confirm, starterConfig, type Verification } from "./init/questions";
import { projectPath } from "./paths";
import { findTool, Rejected, runOrReject } from "./run";
import { color, command, finish, message, start } from "./terminal";

type Consent = "install" | "ask";
const approved = (consent: Consent, question: string) => consent === "install" || confirm(question);

const elanInstaller = "https://raw.githubusercontent.com/leanprover/elan/master/elan-init.sh";
const bunInstaller = "https://bun.com/install";

// Keep installer progress visible, especially during large toolchain downloads.
const runInstaller = async (command: string[], failure: string, script?: Blob) => {
  const child = Bun.spawn(command, { cwd: tmpdir(), stdin: script ?? "ignore", stdout: "inherit", stderr: "inherit" });
  if ((await child.exited) !== 0) throw new Rejected(failure);
};

const installFrom = async (url: string, command: string[]) => {
  const response = await fetch(url);
  if (!response.ok) throw new Rejected(`Could not download ${url} (HTTP ${response.status})`);
  await runInstaller(command, `Installer failed: ${url}`, await response.blob());
};

const requireTool = (name: string) => {
  const path = findTool(name);
  if (!path) throw new Rejected(`Could not find ${name}. Check the installation and your PATH.`);
  return path;
};

const leanRelease = /^(?:leanprover\/lean4:)?v?(\d+\.\d+\.\d+(?:-rc\d+)?)$/;
const releaseName = (name: string) => name.replace(leanRelease, "leanprover/lean4:v$1");

// Running lean or lake through Elan can trigger a download, even for --version.
const hasToolchain = async (elan: string, toolchain: string) => {
  const list = await runOrReject({
    command: [elan, "toolchain", "list"],
    cwd: tmpdir(),
    failure: "Could not list installed Lean toolchains",
  });
  return list.split("\n").some((line) => releaseName(line.trim().split(/\s/)[0]) === releaseName(toolchain));
};

const checkLean = async (toolchain: string, consent: Consent) => {
  const lean = findTool("lean");
  const lake = findTool("lake");
  const elan = findTool("elan");
  // A standalone installation on PATH takes precedence over a separate Elan installation.
  if (lean && lake && (!elan || (dirname(lean) !== dirname(elan) && dirname(lake) !== dirname(elan)))) {
    message("success", `Found Lean at ${color.cyan(lean)} and Lake at ${color.cyan(lake)}. This project requires ${color.yellow(toolchain)}.`);
    return;
  }
  if (elan && (await hasToolchain(elan, toolchain))) {
    requireTool("lean");
    requireTool("lake");
    message("success", `Found Lean and Lake (${color.cyan(toolchain)}).`);
    return;
  }

  message("warning", `Missing Lean toolchain ${color.yellow(toolchain)} (Lean and Lake).`);
  if (!leanRelease.test(toolchain)) {
    const hint = "Set up this custom toolchain manually and put lean and lake on PATH.";
    if (consent === "install") throw new Rejected(hint);
    message("hint", hint);
    return;
  }
  if (!elan) message("hint", `Installer  ${color.dim(elanInstaller)}`);
  const question = elan ? `Install ${toolchain} with Elan?` : "Install Elan and the Lean toolchain?";
  if (!(await approved(consent, question))) {
    message("hint", `Run ${command("surety install")} later to set up Lean and Lake.`);
    return;
  }
  if (!elan) await installFrom(elanInstaller, ["sh", "-s", "--", "-y", "--default-toolchain", "none"]);
  const manager = elan ?? requireTool("elan");
  await runInstaller([manager, "toolchain", "install", toolchain], `Failed to install ${toolchain} with Elan`);
  if (!(await hasToolchain(manager, toolchain))) throw new Rejected(`Elan did not install ${toolchain}.`);
  requireTool("lean");
  requireTool("lake");
  message("success", `Installed ${color.cyan(toolchain)}.`);
};

const checkBun = async (consent: Consent) => {
  const bun = findTool("bun");
  if (bun) {
    message("success", `Found Bun at ${color.cyan(bun)} for the site build.`);
    return;
  }
  message("warning", "The site build needs Bun.");
  if (!(await approved(consent, `Install Bun from ${color.cyan(bunInstaller)}?`))) {
    message("hint", `Run ${command("surety install")} later to set up Bun or change ${color.cyan("site.build")} in ${configName}.`);
    return;
  }
  await installFrom(bunInstaller, ["bash"]);
  message("success", `Installed Bun at ${color.cyan(requireTool("bun"))}.`);
};

type Requirements = { logic?: { toolchain: string }; site?: { build: string } };

export const checkDependencies = async ({ logic, site }: Requirements, consent: Consent) => {
  const needsBun = site && /(?:^|[;&|\n])\s*bun(?:\s|$)/.test(site.build);
  if (logic) await checkLean(logic.toolchain, consent);
  if (needsBun) await checkBun(consent);
  if (!logic && !needsBun) message("hint", "No Surety tools to install for this site build.");
};

/** Install only host tools. Never run a project build or write setup files. */
export const install = async (directory: string, verify?: Verification) => {
  const path = await projectPath(directory, configName);
  const file = Bun.file(path);
  const defaults = parseSettings(path, starterConfig("both"));
  const configured = (await file.exists()) ? parseSettings(path, await file.text()) : defaults;
  start("Host tools", basename(directory));

  // Explicit choices use the project's settings where available, otherwise the starter's.
  const logic = verify === "screen" ? undefined : configured.logic ?? (verify && defaults.logic);
  const site = verify === "lean" ? undefined : configured.site ?? (verify && defaults.site);
  await checkDependencies({ logic, site }, "install");
  finish(color.green("Host tools ready."));
};
