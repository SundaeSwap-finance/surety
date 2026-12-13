import { Rejected } from "./run";

const initial = { bound: 0n, proven: 0n, compiled: 0n, matched: 0n, declared: 0n, sites: 0n, tested: 0n };
export type Stage = { kind: keyof typeof initial; name: string; claim: string; run: () => Promise<string> };

type Outcome = { stage: Stage; status: "PASS" | "OK" | "FAIL" | "SKIP"; note: string };

export const printable = (text: string) =>
  text.slice(0, 8192).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`);

const indent = (text: string) =>
  text
    .split("\n")
    .map((line) => `      | ${printable(line)}`)
    .join("\n");

const print = ({ stage, status, note }: Outcome, width: { name: number; claim: number }) => {
  const head = `  ${status}  ${stage.name.padEnd(width.name)}  ${stage.claim.padEnd(width.claim)}`;
  console.log(
    status === "PASS" || status === "OK"
      ? `${head}  ${printable(note)}`
      : status === "SKIP"
        ? head.trimEnd()
        : `${head.trimEnd()}\n${indent(note.slice(0, 8192))}`,
  );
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

  for (const group of groups) {
    const blocked = tally.rejected > 0n;
    for (const stage of Array.isArray(group) ? group : [group]) {
      if (blocked) {
        tally.rejected++;
        print({ stage, status: "SKIP", note: "" }, width);
        continue;
      }
      try {
        const key = `${stage.kind}/${stage.name}`;
        if (completed.has(key)) throw new Rejected("Duplicate verification stage");
        const note = await stage.run();
        completed.add(key);
        tally[stage.kind]++;
        if (mode !== "coverage") print({ stage, status: mode === "validate" ? "PASS" : "OK", note }, width);
      } catch (error) {
        tally.rejected++;
        const note = error instanceof Rejected ? error.message : String(error instanceof Error ? (error.stack ?? error.message) : error);
        print({ stage, status: "FAIL", note }, width);
      }
    }
  }
  return tally;
};
