import { confirm as choice, select } from "@clack/prompts";
import { color, terminal } from "../terminal";
import starter from "./starter.toml" with { type: "text" };

export type Verification = "lean" | "screen" | "both";
export class Cancelled extends Error {}

const answer = <T extends string | boolean>(value: T | symbol): T => {
  if (typeof value === "symbol") throw new Cancelled();
  return value;
};

const interactive = process.stdin.isTTY && process.stdout.isTTY;

export const confirm = async (question: string) => {
  if (!interactive) return false;
  if (terminal) {
    return answer<boolean>(await choice({ message: question, initialValue: false, active: "Yes, install", inactive: "No, skip" }));
  }
  while (true) {
    const value = prompt(`  ${question} [y/N]`)?.trim().toLowerCase();
    if (!value || value === "n" || value === "no") return false;
    if (value === "y" || value === "yes") return true;
    console.log("  Please answer yes or no.");
  }
};

export const chooseVerification = async (): Promise<Verification> => {
  if (!interactive) return "both";
  if (terminal) {
    const selected = await select<Verification>({
      message: color.bold("What should Surety verify?"),
      initialValue: "both",
      options: [
        { value: "lean", label: "Lean logic", hint: "Proofs and WebAssembly" },
        { value: "screen", label: "Screen contracts", hint: "Site behavior without Lean" },
        { value: "both", label: "Both", hint: "Logic, screens and the calls between them" },
      ],
    });
    return answer<Verification>(selected);
  }
  console.log("  What should Surety verify?\n    1. Lean logic\n    2. Screen contracts\n    3. Both");
  while (true) {
    const value = prompt("  Choose lean, screen or both [both]")?.trim().toLowerCase();
    if (!value || value === "both" || value === "3") return "both";
    if (value === "lean" || value === "1") return "lean";
    if (value === "screen" || value === "2") return "screen";
    console.log("  Enter 1, 2 or 3, or type the verification name.");
  }
};

export const starterConfig = (mode: Verification) => {
  if (mode === "both") return starter;
  const config = Bun.TOML.parse(starter) as Record<string, unknown>;
  for (const key of mode === "lean" ? ["screens", "site"] : ["toolchain", "logic"]) delete config[key];
  return Bun.TOML.stringify(config);
};
