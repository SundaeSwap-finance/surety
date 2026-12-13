import { spinner } from "@clack/prompts";
import { Rejected } from "./run";
import { color, diagnostic, finish, line, terminal } from "./terminal";

/** `run` resolves with how certain the claim now is, or throws `Rejected` when it does not hold. */
export type Stage = { name: string; claim: string; run: () => Promise<string | { cached: string }> };

type Outcome = { stage: Stage; status: "PASS" | "CACHED" | "FAIL" | "SKIP"; note: string };

const indent = (text: string) =>
  text
    .split("\n")
    .map((line) => `        ${line}`)
    .join("\n");

const print = ({ stage, status, note }: Outcome, width: { name: number; claim: number }) => {
  if (terminal) {
    const tone = { PASS: color.green, CACHED: color.cyan, FAIL: color.red, SKIP: color.dim }[status];
    const name = status === "SKIP" ? color.dim(stage.name) : color.bold(stage.name);
    const head = `${tone(status.padStart(6))}  ${name}`;
    if (status === "SKIP") return line(head);

    const detail = status === "FAIL" ? stage.claim : note;
    const fits = width.name + Bun.stringWidth(detail) + 13 <= (process.stdout.columns || 80);
    if (fits) {
      line(`${head}${" ".repeat(width.name - stage.name.length + 2)}${diagnostic(detail)}`);
    } else {
      line(head);
      line(`        ${diagnostic(detail)}`);
    }
    if (status === "FAIL") {
      for (const row of note.split("\n")) line(`      ${color.red("│")} ${diagnostic(row)}`);
    }
    return;
  }
  const head = `${status.padStart(6)}  ${stage.name.padEnd(width.name)}  ${stage.claim.padEnd(width.claim)}`;
  if (status === "FAIL") console.log(`${head.trimEnd()}\n${indent(note)}`);
  else console.log(status === "SKIP" ? head.trimEnd() : `${head}  ${note}`);
};

/** Stages within a group are independent. Later groups depend on the whole group passing. */
export const runStages = async (groups: (Stage | Stage[])[]): Promise<boolean> => {
  const stages = groups.flat();
  const width = {
    name: Math.max(...stages.map(({ name }) => name.length)),
    claim: Math.max(...stages.map(({ claim }) => claim.length)),
  };
  const started = performance.now();
  const counts = { PASS: 0, CACHED: 0, FAIL: 0, SKIP: 0 };
  const record = (stage: Stage, status: Outcome["status"], note = "") => {
    counts[status]++;
    print({ stage, status, note }, width);
  };

  for (const group of groups) {
    const blocked = counts.FAIL > 0;
    for (const stage of Array.isArray(group) ? group : [group]) {
      if (blocked) {
        record(stage, "SKIP");
        continue;
      }
      const progress = terminal ? spinner({ indicator: "timer", withGuide: false, onCancel: () => process.exit(130) }) : undefined;
      progress?.start(stage.name);
      try {
        const note = await stage.run();
        progress?.clear();
        if (typeof note === "string") record(stage, "PASS", note);
        else record(stage, "CACHED", note.cached);
      } catch (error) {
        progress?.clear();
        const note = error instanceof Rejected ? error.message : String(error instanceof Error ? (error.stack ?? error.message) : error);
        record(stage, "FAIL", note);
      }
    }
  }
  const summary = [];
  if (counts.PASS) summary.push(color.green(`${counts.PASS} passed`));
  if (counts.CACHED) summary.push(color.cyan(`${counts.CACHED} cached`));
  if (counts.FAIL) summary.push(color.red(`${counts.FAIL} failed`));
  if (counts.SKIP) summary.push(color.dim(`${counts.SKIP} skipped`));
  const elapsed = ((performance.now() - started) / 1000).toFixed(1);
  finish(`${summary.join("  ·  ")}  ${color.dim(`in ${elapsed}s`)}`);
  return !counts.FAIL;
};
