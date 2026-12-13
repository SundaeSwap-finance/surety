import { createHmac } from "node:crypto";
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

type Answer = (symbol: string, values: bigint[]) => bigint;

export const standInEngine = ({ boundary, seed }: { boundary: Boundary; seed: number | string }): StandInEngine => {
  const reserved = boundary.constants.map(({ value }) => BigInt(value));

  return bindEngine(boundary, (symbol, values) => {
    const value = createHmac("sha256", String(seed))
      .update(`${symbol}|${values.join(",")}`)
      .digest()
      .readBigUInt64LE();
    const kind = value % 10n;
    if (kind <= 1n) return value % 3n;
    if (kind === 2n && reserved.length > 0) return reserved[Number((value >> 8n) % BigInt(reserved.length))];
    return value;
  });
};

export const bindEngine = (boundary: Boundary, answer: Answer): StandInEngine => {
  const positional = Object.fromEntries(
    boundary.exports.map(({ symbol, params }) => [
      symbol,
      (...values: bigint[]) => {
        if (values.length !== params.length || values.some((value) => typeof value !== "bigint")) {
          throw new TypeError(`${symbol} needs ${params.length} bigint arguments`);
        }
        if (values.some((value) => value < 0n || value >= 1n << 64n)) throw new RangeError(`${symbol} takes 64 bit unsigned integers`);
        return answer(symbol, values);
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
