import { Rejected } from "./run";

/** `run` resolves with how certain the claim now is, or throws `Rejected` when it does not hold. */
export type Stage = { name: string; claim: string; run: () => Promise<string> };

type Outcome = { stage: Stage; status: "PASS" | "FAIL" | "SKIP"; note: string };

const indent = (text: string) =>
  text
    .split("\n")
    .map((line) => `        ${line}`)
    .join("\n");

const print = ({ stage, status, note }: Outcome, width: { name: number; claim: number }) => {
  const head = `  ${status}  ${stage.name.padEnd(width.name)}  ${stage.claim.padEnd(width.claim)}`;
  console.log(status === "PASS" ? `${head}  ${note}` : status === "SKIP" ? head.trimEnd() : `${head.trimEnd()}\n${indent(note)}`);
};

/** Stages within a group are independent. Later groups depend on the whole group passing. */
export const runStages = async (groups: (Stage | Stage[])[]): Promise<boolean> => {
  const stages = groups.flat();
  const width = {
    name: Math.max(...stages.map(({ name }) => name.length)),
    claim: Math.max(...stages.map(({ claim }) => claim.length)),
  };
  let failed = false;

  for (const group of groups) {
    const blocked = failed;
    for (const stage of Array.isArray(group) ? group : [group]) {
      if (blocked) {
        print({ stage, status: "SKIP", note: "" }, width);
        continue;
      }
      try {
        print({ stage, status: "PASS", note: await stage.run() }, width);
      } catch (error) {
        failed = true;
        const note = error instanceof Rejected ? error.message : String(error instanceof Error ? (error.stack ?? error.message) : error);
        print({ stage, status: "FAIL", note }, width);
      }
    }
  }
  return !failed;
};
