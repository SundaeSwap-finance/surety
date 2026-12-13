import { projectPath, readProjectFile, writeProjectFile } from "../paths";
import { configName } from "../config";
import { protect, settingsFile } from "./protect";
import rules from "./rules.md" with { type: "text" };
import starter from "./starter.toml" with { type: "text" };

const rulesName = "h.SURETY.md";
const agentsFile = "AGENTS.md";

const reference = `## Surety\n\nSurety checks this repository. Read \`${rulesName}\` in full before writing any code, and follow it.\n`;

/**
 * Safe to run again: the rules are rewritten to this binary's version, and nothing a person wrote
 * (the config, the rest of AGENTS.md, other Claude Code settings) is replaced.
 */
export const init = async (directory: string) => {
  const report = (action: string, file: string) => console.log(`  ${action.padEnd(9)} ${file}`);

  const [configPath, agentsPath] = await Promise.all(
    [configName, agentsFile, rulesName, settingsFile].map((file) => projectPath(directory, file)),
  );
  const config = Bun.file(configPath);
  if (await config.exists()) {
    report("kept", configName);
  } else {
    await writeProjectFile(directory, configName, starter);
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
};
