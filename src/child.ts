import { compareWasm } from "./lean/compare";
import { checkScreen } from "./screen/check";
import { checkContract } from "./screen/consistency";
import type { Job } from "./worker";

const evaluate = async (job: Job) => {
  if (job.kind === "match") return compareWasm(job);
  const contract = await checkContract({ screen: job.screen });
  if (job.kind === "contract") {
    const rules =
      Number(contract.onOpen !== undefined) + Object.keys(contract.always ?? {}).length + Object.keys(contract.intents ?? {}).length;
    return { rules, page: contract.page ?? "/" };
  }
  const files = new Map(job.files.map(([name, data]) => [name, Buffer.from(data, "base64")]));
  const summary = await checkScreen({ ...job, contract, files });
  return { ...summary, runs: job.screen.runs, page: contract.page ?? "/" };
};

try {
  const job = (await Bun.file("job.json").json()) as Job;
  const result = await evaluate(job);
  console.log(JSON.stringify({ kind: job.kind, result }));
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
