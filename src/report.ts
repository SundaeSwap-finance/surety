import { spinner } from "@clack/prompts";
import { Rejected } from "./run";
import { color, diagnostic, finish, line, terminal } from "./terminal";

const initial = { bound: 0n, proven: 0n, compiled: 0n, matched: 0n, declared: 0n, sites: 0n, tested: 0n };
export type Stage = { kind: keyof typeof initial; name: string; claim: string; run: () => Promise<string | { cached: string }> };

type Outcome = { stage: Stage; status: "PASS" | "OK" | "CACHED" | "FAIL" | "SKIP"; note: string };

export const printable = (text: string) =>
  text.slice(0, 8192).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`);

const indent = (text: string) =>
  text
    .split("\n")
    .map((line) => `      | ${printable(line)}`)
    .join("\n");

const print = ({ stage, status, note }: Outcome, width: { name: number; claim: number }) => {
  if (terminal) {
    const tone = { PASS: color.green, OK: color.green, CACHED: color.cyan, FAIL: color.red, SKIP: color.dim }[status];
    const name = status === "SKIP" ? color.dim(stage.name) : color.bold(stage.name);
    const head = `${tone(status.padStart(6))}  ${name}`;
    if (status === "SKIP") return line(head);

    const detail = status === "FAIL" ? stage.claim : printable(note);
    const fits = width.name + Bun.stringWidth(detail) + 13 <= (process.stdout.columns || 80);
    if (fits) {
      line(`${head}${" ".repeat(width.name - stage.name.length + 2)}${diagnostic(detail)}`);
    } else {
      line(head);
      line(`        ${diagnostic(detail)}`);
    }
    if (status === "FAIL") {
      for (const row of note.slice(0, 8192).split("\n")) line(`      ${color.red("│")} ${diagnostic(printable(row))}`);
    }
    return;
  }
  const head = `${status.padStart(6)}  ${stage.name.padEnd(width.name)}  ${stage.claim.padEnd(width.claim)}`;
  if (status === "FAIL") console.log(`${head.trimEnd()}\n${indent(note.slice(0, 8192))}`);
  else console.log(status === "SKIP" ? head.trimEnd() : `${head}  ${printable(note)}`);
};

/** Stages within a group are independent. Later groups depend on the whole group passing. */
export const runStages = async (groups: (Stage | Stage[])[], mode: "check" | "validate" | "coverage") => {
  const tally = { ...initial, rejected: 0n };
  const stages = groups.flat();
  const width = {
    name: Math.max(...stages.map(({ name }) => name.length)),
    claim: Math.max(...stages.map(({ claim }) => claim.length)),
  };
  const completed = new Set<string>();
  const started = performance.now();
  const counts = { PASS: 0, OK: 0, CACHED: 0, FAIL: 0, SKIP: 0 };
  const record = (stage: Stage, status: Outcome["status"], note = "") => {
    counts[status]++;
    if (status === "FAIL" || status === "SKIP") tally.rejected++;
    else tally[stage.kind]++;
    if (mode !== "coverage" || status === "FAIL" || status === "SKIP") print({ stage, status, note }, width);
  };

  for (const group of groups) {
    const blocked = tally.rejected > 0n;
    for (const stage of Array.isArray(group) ? group : [group]) {
      if (blocked) {
        record(stage, "SKIP");
        continue;
      }
      const progress = terminal ? spinner({ indicator: "timer", withGuide: false, onCancel: () => process.exit(130) }) : undefined;
      progress?.start(stage.name);
      try {
        const key = `${stage.kind}/${stage.name}`;
        if (completed.has(key)) throw new Rejected("Duplicate verification stage");
        const note = await stage.run();
        if (typeof note !== "string" && mode !== "check") throw new Rejected("This mode requires fresh results");
        completed.add(key);
        progress?.clear();
        if (typeof note === "string") record(stage, mode === "validate" ? "PASS" : "OK", note);
        else record(stage, "CACHED", note.cached);
      } catch (error) {
        progress?.clear();
        const note = error instanceof Rejected ? error.message : String(error instanceof Error ? (error.stack ?? error.message) : error);
        record(stage, "FAIL", note);
      }
    }
  }
  const summary = [];
  if (counts.PASS + counts.OK) summary.push(color.green(`${counts.PASS + counts.OK} passed`));
  if (counts.CACHED) summary.push(color.cyan(`${counts.CACHED} cached`));
  if (counts.FAIL) summary.push(color.red(`${counts.FAIL} failed`));
  if (counts.SKIP) summary.push(color.dim(`${counts.SKIP} skipped`));
  const elapsed = ((performance.now() - started) / 1000).toFixed(1);
  finish(`${summary.join("  ·  ")}  ${color.dim(`in ${elapsed}s`)}`);
  return tally;
};
