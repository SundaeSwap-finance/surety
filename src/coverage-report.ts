import type { Config, ScreenConfig } from "./config";
import { printable } from "./report";
import { Rejected } from "./run";
import type { declaredControls, ScreenReport } from "./screen/coverage";
import { maxActions } from "./screen/messages";

type Metrics = ScreenReport["metrics"];
type Metric = keyof Metrics;
type Measurements = Partial<Metrics>;
export type CoverageReports = Map<
  ScreenConfig,
  {
    page: string;
    declared: ReturnType<typeof declaredControls>;
    samples?: ScreenReport;
    complete?: boolean;
  }
>;

const labels = {
  native: "Native controls modeled",
  controls: "Controls with intents",
  intents: "Intents in every mode",
  actions: "Actions with an intent",
  values: "Element values compared",
  calls: "Actions with exact calls",
  logs: "Actions with exact logs",
} satisfies Record<Metric, string>;
const metrics = Object.keys(labels) as Metric[];
const count = (n: number) => {
  if (!Number.isSafeInteger(n) || n < 0) throw new Rejected("Invalid coverage count");
  return n.toLocaleString("en-US");
};

export const fraction = ({ covered, total }: Metrics[Metric]) => {
  if (covered > total) throw new Rejected("Invalid coverage ratio");
  if (total === 0 && covered === 0) return "n/a";
  const rounded = Math.round((1000 * covered) / total) / 10;
  const percent = rounded === 100 && covered < total ? ">99.9" : rounded === 0 && covered > 0 ? "<0.1" : rounded;
  return `${percent}% ${count(covered)}/${count(total)}`;
};

const combined = (reports: CoverageReports) => {
  const sums: Measurements = {};
  for (const key of metrics) {
    const sum = { covered: 0, total: 0 };
    for (const { samples } of reports.values()) {
      if (!samples) continue;
      sum.covered += samples.metrics[key].covered;
      sum.total += samples.metrics[key].total;
    }
    sums[key] = sum;
  }
  return sums;
};

const column = (name: string, measured: Measurements) => {
  const lines = [name, ...metrics.map((key) => (measured[key] ? fraction(measured[key]) : "—"))];
  const width = Math.max(...lines.map((line) => line.length));
  return lines.map((line) => line.padStart(width));
};

const table = (screens: ScreenConfig[], reports: CoverageReports) => {
  const columns = screens.map((screen) => {
    const report = reports.get(screen);
    const name = report?.complete ? screen.name : `${screen.name}*`;
    return column(name, report?.samples?.sessions ? report.samples.metrics : { controls: report?.declared.controls });
  });
  if (screens.length > 1 && screens.every((screen) => reports.get(screen)?.complete)) columns.push(column("Combined", combined(reports)));
  const rows = ["", ...Object.values(labels)];
  const width = Math.max(...rows.map((line) => line.length));
  for (let start = 0; start < columns.length; start += 3) {
    const group = columns.slice(start, start + 3);
    console.log();
    rows.forEach((label, i) => console.log(`  ${label.padEnd(width)}   ${group.map((col) => col[i]).join("   ")}`));
  }
};

export const printCoverage = ({
  config,
  reports,
  tally,
}: {
  config: Config;
  reports: CoverageReports;
  tally: { proven: bigint; matched: bigint };
}) => {
  const modules = config.modules.length;
  console.log(`\n  Lean    Stated properties proved for all inputs in ${tally.proven}/${modules} modules`);
  console.log(`  WASM    ${tally.matched}/${modules} modules matched on ${count(config.lean.samples)} sampled inputs per export`);
  if (!config.screens.length) {
    console.log("\n  No screen contracts configured.");
    return;
  }
  console.log(`\n  Sampled screens    Up to ${maxActions} generated actions per sequence`);
  table(config.screens, reports);
  console.log();
  for (const screen of config.screens) {
    const report = reports.get(screen);
    if (!report) {
      console.log(`  ${screen.name}*    Coverage unavailable`);
      continue;
    }
    const { samples, complete, declared } = report;
    const name = `${screen.name}${complete ? "" : "*"}  ${printable(report.page)}`;
    if (!samples?.sessions) {
      console.log(`  ${name}    No samples available`);
      for (const target of declared.missing) console.log(`    - ${printable(target)} has no declared intent`);
      continue;
    }
    const progress = complete ? `${count(screen.runs)} sequences` : `Check failed, ${count(samples.sessions)} successful opens`;
    const depth = samples.longest
      ? `longest run ${count(samples.longest)} ${samples.longest === 1 ? "action" : "actions"}`
      : "no actions performed";
    console.log(printable(`  ${name}    ${progress} · ${samples.modes.join(" + ")} · ${depth}`));
    for (const gap of samples.gaps) console.log(`    - ${printable(gap)}`);
    if (samples.predicates.length) {
      console.log("    Boolean checks cannot be attributed to specific fields or lists");
      for (const [rule, hits] of samples.predicates) console.log(`    - ${printable(rule)} · ${count(hits)} checks`);
    }
  }
  console.log("\n  Percentages describe these contracts and sampled observations only.");
};
