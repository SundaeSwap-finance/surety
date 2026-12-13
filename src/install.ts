import { tmpdir } from "node:os";
import { basename, delimiter, join } from "node:path";
import { configName, parseSettings } from "./config";
import { confirm, starterConfig, type Verification } from "./init/questions";
import { projectPath, readProjectFile } from "./paths";
import { printable } from "./report";
import { Rejected } from "./run";
import { elanHome, hasToolchain, toolchain } from "./sandbox";
import { color, command, finish, message, start } from "./terminal";

type Consent = "install" | "ask";
const approved = (consent: Consent, question: string) => consent === "install" || confirm(question);

const elanInstaller = "https://raw.githubusercontent.com/leanprover/elan/master/elan-init.sh";
const findElan = () => Bun.which("elan", { PATH: [process.env.PATH, join(elanHome, "bin")].filter(Boolean).join(delimiter) });

// Keep installer progress visible, especially during large toolchain downloads.
const runInstaller = async (command: string[], failure: string, script?: Blob) => {
  const child = Bun.spawn(command, {
    cwd: tmpdir(),
    env: { ...process.env, ELAN_HOME: elanHome },
    stdin: script ?? "ignore",
    stdout: "inherit",
    stderr: "inherit",
  });
  if ((await child.exited) !== 0) throw new Rejected(failure);
};

const installFrom = async (url: string, command: string[]) => {
  const response = await fetch(url);
  if (!response.ok) throw new Rejected(`Could not download ${url} (HTTP ${response.status})`);
  await runInstaller(command, `Installer failed: ${url}`, await response.blob());
};

type Requirements = { logic?: { toolchain: string } };

export const checkDependencies = async ({ logic }: Requirements, consent: Consent) => {
  if (!logic) {
    message("hint", "The site build uses Surety’s bundled Bun runtime. No host tools needed.");
    return;
  }
  if (logic.toolchain !== toolchain) throw new Rejected(`Surety requires ${toolchain}`);
  if (hasToolchain()) {
    message("success", `Found Lean (${color.cyan(toolchain)}).`);
    return;
  }
  const elan = findElan();
  message("warning", `Missing Lean toolchain ${color.yellow(toolchain)}.`);
  if (!elan) message("hint", `Installer  ${color.dim(elanInstaller)}`);
  const question = elan ? `Install ${toolchain} with Elan?` : "Install Elan and the Lean toolchain?";
  if (!(await approved(consent, question))) {
    message("hint", `Run ${command("surety install")} later to set up Lean.`);
    return;
  }
  if (!elan) await installFrom(elanInstaller, ["sh", "-s", "--", "-y", "--default-toolchain", "none"]);
  const manager = elan ?? findElan();
  if (!manager) throw new Rejected("Could not find Elan after installation.");
  await runInstaller([manager, "toolchain", "install", toolchain], `Failed to install ${toolchain} with Elan`);
  if (!hasToolchain()) throw new Rejected(`Elan did not install ${toolchain} in ${elanHome}.`);
  message("success", `Installed ${color.cyan(toolchain)}.`);
};

/** Install only host tools. Never run a project build or write setup files. */
export const install = async (directory: string, verify?: Verification) => {
  const path = await projectPath(directory, configName);
  const file = Bun.file(path);
  const defaults = parseSettings(path, starterConfig("both"));
  const configured = (await file.exists()) ? parseSettings(path, (await readProjectFile(directory, path)).toString()) : defaults;
  start("Host tools", printable(basename(directory)));

  // Explicit choices use the project's settings where available, otherwise the starter's.
  const logic = verify === "screen" ? undefined : configured.logic ?? (verify && defaults.logic);
  await checkDependencies({ logic }, "install");
  finish(color.green("Host tools ready."));
};
