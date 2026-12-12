import fc from "fast-check";
import { shown } from "../paths";
import { Rejected } from "../run";
import type { Performed } from "./messages";
import type { ScreenContract, Elements, Generators } from "./protocol";
import type { StandInEngine } from "./stand-in";

export type AnyContract = ScreenContract<Elements, StandInEngine["named"]>;

export const loadContract = async (path: string): Promise<AnyContract> => {
  const { contract } = (await import(path)) as { contract?: AnyContract };
  if (contract === undefined) throw new Rejected(`${shown(path)} must export a value named contract`);
  return contract;
};

/** Everything a user can do to the elements a contract declares. */
export const actionsFor = (contract: AnyContract): fc.Arbitrary<Performed[]> => {
  const kinds = Object.entries(contract.elements).flatMap(([name, element]): fc.Arbitrary<Performed>[] => {
    if (element.kind === "input") {
      const text = element.generate ? (element.generate(fc as unknown as Generators) as unknown as fc.Arbitrary<string>) : fc.string();
      return [fc.record({ kind: fc.constant("type" as const), element: fc.constant(name), text })];
    }
    return element.kind === "button" ? [fc.record({ kind: fc.constant("click" as const), element: fc.constant(name) })] : [];
  });
  return kinds.length ? fc.array(fc.oneof(...kinds), { maxLength: 12 }) : fc.constant([]);
};

type Counterexample = [seed: number, actions: Performed[]];

export const rejection = (result: fc.RunDetails<Counterexample>): Rejected => {
  const [seed, actions] = result.counterexample!;
  const cause = result.errorInstance instanceof Error ? result.errorInstance.message : String(result.errorInstance);
  return new Rejected([cause, "Smallest failing case:", `  engine seed: ${seed}`, `  actions:     ${fc.stringify(actions)}`].join("\n"));
};
