import { statSync } from "node:fs";
import { basename, relative } from "node:path";
import { projectPath, readProjectFile, writeProjectFile } from "../paths";
import { configName, inspectProject } from "../config";
import { checkDependencies } from "../install";
import { printable } from "../report";
import { protect, settingsFile } from "./protect";
import { color, command, finish, line, section, start, terminal } from "../terminal";
import { chooseVerification, starterConfig, type Verification } from "./questions";
import rules from "./rules.md" with { type: "text" };

const rulesName = "h.SURETY.md";
const agentsFile = "AGENTS.md";

const reference = `## Surety\n\nSurety checks this repository. Read \`${rulesName}\` in full before writing any code, and follow it.\n`;

/**
 * Safe to run again: the rules are rewritten to this binary's version, and nothing a person wrote
 * (the config, the rest of AGENTS.md, other Claude Code settings) is replaced.
 */
export const init = async (directory: string, verify?: Verification) => {
  start("Setup", printable(basename(directory)));
  const report = (action: string, file: string) => {
    const tone = action === "needed" || action === "skipped" ? color.yellow : action === "kept" ? color.dim : color.green;
    line(`${tone(action.padEnd(9))} ${file}`);
  };

  const [configPath, agentsPath] = await Promise.all(
    [configName, agentsFile, rulesName, settingsFile].map((file) => projectPath(directory, file)),
  );
  const config = Bun.file(configPath);
  const existing = await config.exists();
  const source = existing ? (await readProjectFile(directory, configPath)).toString() : starterConfig(verify ?? (await chooseVerification()));
  const project = await inspectProject(configPath, source);
  const { logic, screens, site } = project;
  const mode = logic && screens ? "both" : logic ? "lean" : "screen";
  if (existing && verify && mode !== verify) {
    throw new Error(`${configName} already selects ${mode}. Edit it to switch to ${verify}.`);
  }
  const checks = [logic && "Lean logic", screens && "screen contracts"].filter(Boolean);
  if (terminal) section(`Repository  ${color.dim(checks.join(" + "))}`);
  else console.log(`  Checking this repository for ${checks.join(" and ")}.`);
  for (const group of [logic, screens]) {
    if (!group) continue;
    const { directory: folder, extensions, files } = group.specs;
    const path = color.cyan(relative(directory, folder));
    if (files.length) report("found", `${files.length} ${files.length === 1 ? "spec" : "specs"} in ${path}`);
    else report("needed", `a ${extensions.map(color.cyan).join(" or ")} file in ${path}`);
  }
  if (site) {
    const folder = relative(directory, site.folder) || ".";
    const info = statSync(site.folder, { throwIfNoEntry: false });
    if (info && !info.isDirectory()) throw new Error(`site.folder must be a directory. Check ${folder} in ${configName}.`);
    if (info) report("found", `${color.cyan(folder)}  ${color.dim("(site.folder)")}`);
    else report("needed", `${color.cyan(folder)}  ${color.dim(`(site.folder in ${configName})`)}`);
  }

  section("Project files");
  if (existing) {
    report("kept", configName);
  } else {
    await writeProjectFile(directory, configName, source);
    report("wrote", configName);
  }

  await writeProjectFile(directory, rulesName, rules);
  report("wrote", rulesName);

  const agents = Bun.file(agentsPath);
  const written = (await agents.exists()) ? (await readProjectFile(directory, agentsPath)).toString() : undefined;
  if (written?.includes(rulesName)) {
    report("kept", agentsFile);
  } else if (written === undefined) {
    await writeProjectFile(directory, agentsFile, `# Rules for agents\n\n${reference}`);
    report("wrote", agentsFile);
  } else {
    await writeProjectFile(directory, agentsFile, `${written.trimEnd()}\n\n${reference}`);
    report("added to", agentsFile);
  }

  const outcome = await protect(directory);
  report(outcome, outcome === "skipped" ? `${settingsFile} (its format is invalid, so it was left alone)` : settingsFile);

  section("Host tools");
  await checkDependencies(project, "ask");
  finish(`When ready, run ${command("surety check")}.`);
};
