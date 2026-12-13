import { intro, outro } from "@clack/prompts";
import pc from "picocolors";

export const terminal = Boolean(process.stdout.isTTY && process.env.TERM !== "dumb");
const useColor = process.env.NO_COLOR === undefined && process.env.FORCE_COLOR !== "0";
export const color = pc.createColors(terminal && useColor);
export const errorColor = pc.createColors(Boolean(process.stderr.isTTY && process.env.TERM !== "dumb" && useColor));

/** Color the tokens in Surety command examples without changing their spacing. */
export const command = (example: string) =>
  example.replace(/surety\b|--[\w-]+|\b(?:init|check|install|pin|coverage|validate|lean|screen|both)\b|<[^>]+>|[\w./-]+\.toml/g, (token) => {
    if (token === "surety") return color.bold(token);
    if (token.startsWith("--")) return color.magenta(token);
    if (["init", "check", "install", "pin", "coverage", "validate"].includes(token)) return color.cyan(token);
    return color.yellow(token);
  });

export const start = (title: string, context: string) => {
  if (terminal) intro(`${color.bold(color.cyan("Surety"))}  ${title}  ${color.dim(context)}`);
};

export const section = (label: string) => {
  if (terminal) console.log(`${color.dim("│")}\n${color.cyan("◇")}  ${color.bold(label)}`);
};

export const line = (text: string) => {
  if (!terminal) return console.log(`  ${text}`);
  const width = Math.max(12, (process.stdout.columns || 80) - 3);
  const wrapped = Bun.wrapAnsi(text, width, { hard: true, trim: false });
  for (const row of wrapped.split("\n")) console.log(`${color.dim("│")}  ${row}`);
};

export const finish = (text: string) => {
  if (terminal) outro(text);
};

export const message = (kind: "success" | "warning" | "hint", text: string) => {
  const mark = { success: color.green("✓"), warning: color.yellow("!"), hint: color.dim("→") };
  line(terminal ? `${mark[kind]}  ${text}` : text);
};

export const diagnostic = (text: string) =>
  Bun.stripANSI(text).replace(/\b(?:error|warning)\b|(?<!\S)[^\s:]+\.(?:lean|tsx?|js|toml)(?::\d+){0,2}\b|\b\d[\d,]*\b/gi, (token) => {
    if (token.toLowerCase() === "error") return color.red(token);
    if (token.toLowerCase() === "warning") return color.yellow(token);
    return color.cyan(token);
  });
