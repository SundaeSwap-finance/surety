import { projectPath, readProjectFile, writeProjectFile } from "../paths";
import { join } from "node:path";

export const settingsFile = join(".claude", "settings.json");

type Settings = { permissions?: { deny?: string[] } & Record<string, unknown> } & Record<string, unknown>;

/** `Edit(...)` is the rule Claude Code applies to every file-writing tool. These two cover every `h.` file and folder. */
const rules = ["Edit(**/h.*)", "Edit(**/h.*/**)"];

/** Adds the deny rules that are missing and keeps every other setting. Returns what it did, for the report. */
export const protect = async (directory: string): Promise<"wrote" | "added to" | "kept" | "skipped"> => {
  const file = Bun.file(await projectPath(directory, settingsFile));
  const existed = await file.exists();

  let settings: Settings = {};
  if (existed) {
    try {
      settings = JSON.parse((await readProjectFile(directory, settingsFile)).toString()) as Settings;
    } catch {
      return "skipped";
    }
  }

  if (!settings || typeof settings !== "object" || Array.isArray(settings)) return "skipped";
  const permissions = settings.permissions;
  if (permissions !== undefined && (!permissions || typeof permissions !== "object" || Array.isArray(permissions))) return "skipped";
  const present = permissions?.deny === undefined ? [] : permissions.deny;
  if (!Array.isArray(present) || !present.every((rule) => typeof rule === "string")) return "skipped";
  const missing = rules.filter((rule) => !present.includes(rule));
  if (missing.length === 0) return "kept";

  const merged: Settings = { ...settings, permissions: { ...settings.permissions, deny: [...present, ...missing] } };
  await writeProjectFile(directory, settingsFile, `${JSON.stringify(merged, null, 2)}\n`);
  return existed ? "added to" : "wrote";
};
