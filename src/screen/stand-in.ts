import type { Boundary } from "../boundary";
import type { RawCall } from "./messages";

type NamedEngine = Record<string, (args: Record<string, bigint>) => bigint>;
export type StandInEngine = {
  /** As the generated binding is called: one object of named arguments. */
  named: NamedEngine;
  recordInto: (calls: RawCall[]) => NamedEngine;
  /** As a WASM export is called: the arguments in order. */
  positional: Record<string, (...values: bigint[]) => bigint>;
};

const hash = (key: string): bigint => {
  let state = 0xcbf29ce484222325n;
  for (const char of key) {
    state = BigInt.asUintN(64, (state ^ BigInt(char.codePointAt(0)!)) * 0x100000001b3n);
  }
  return state;
};

/**
 * Stands in for the proven engine with arbitrary answers that depend only on the seed and the arguments.
 * A page can then only match its contract by calling the engine for the arguments it has now.
 */
export const standInEngine = ({ boundary, seed }: { boundary: Boundary; seed: number }): StandInEngine => {
  const reserved = boundary.constants.map(({ value }) => BigInt(value));

  const answer = (key: string): bigint => {
    const value = hash(`${seed}|${key}`);
    const kind = value % 10n;
    if (kind <= 1n) return value % 3n;
    if (kind === 2n && reserved.length > 0) return reserved[Number((value >> 8n) % BigInt(reserved.length))];
    return value;
  };

  const positional = Object.fromEntries(
    boundary.exports.map(({ symbol, params }) => [
      symbol,
      (...values: bigint[]) => {
        if (values.length !== params.length || values.some((value) => typeof value !== "bigint")) {
          throw new TypeError(`${symbol} needs ${params.length} bigint arguments`);
        }
        if (values.some((value) => value < 0n || value >= 1n << 64n)) throw new RangeError(`${symbol} takes 64 bit unsigned integers`);
        return answer(`${symbol}|${values.join(",")}`);
      },
    ]),
  );
  const bind = (calls?: RawCall[]): NamedEngine =>
    Object.fromEntries(
      boundary.exports.map(({ symbol, params }) => [
        symbol,
        (args: Record<string, bigint>) => {
          const values = params.map(({ name }) => args[name]);
          const result = positional[symbol](...values);
          calls?.push({ symbol, values, result });
          return result;
        },
      ]),
    );
  return { named: bind(), positional, recordInto: bind };
};
