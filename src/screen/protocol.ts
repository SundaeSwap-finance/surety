/** The part of fast-check a contract may use, so a contract needs no dependencies of its own. */
export type Arbitrary<T> = {
  map: <U>(mapper: (value: T) => U) => Arbitrary<U>;
  filter: (keep: (value: T) => boolean) => Arbitrary<T>;
};

export type Generators = {
  constant: <const T>(value: T) => Arbitrary<T>;
  constantFrom: <const T>(...values: T[]) => Arbitrary<T>;
  oneof: <T extends unknown[]>(...options: { [K in keyof T]: Arbitrary<T[K]> }) => Arbitrary<T[number]>;
  record: <T>(shape: { [K in keyof T]: Arbitrary<T[K]> }) => Arbitrary<T>;
  string: (limits?: { minLength?: number; maxLength?: number }) => Arbitrary<string>;
  stringMatching: (pattern: RegExp) => Arbitrary<string>;
  integer: (range?: { min?: number; max?: number }) => Arbitrary<number>;
  bigInt: (range: { min: bigint; max: bigint }) => Arbitrary<bigint>;
  boolean: () => Arbitrary<boolean>;
};

type Locator = { testId?: string };
type InputOptions = Locator & {
  /** Values to try when typing. Defaults to arbitrary strings. */
  generate?: (generators: Generators) => Arbitrary<string>;
};

export const text = (options: Locator = {}) => ({ ...options, kind: "text" as const });
export const input = (options: InputOptions = {}) => ({ ...options, kind: "input" as const });
export const button = (options: Locator = {}) => ({ ...options, kind: "button" as const });

export type ScreenElement = ReturnType<typeof input | typeof text | typeof button>;
export type Elements = Record<string, ScreenElement>;
type Named<E extends Elements, Kind extends ScreenElement["kind"]> = {
  [Name in keyof E]: Kind extends E[Name]["kind"] ? Name : never;
}[keyof E] &
  string;

type Read<Kind> = Kind extends "button" ? { readonly enabled: boolean } : string;
export type Snapshot<E extends Elements = Elements> = { readonly [Name in keyof E]: Read<E[Name]["kind"]> };
export type Trigger<E extends Elements = Elements> = { click: Named<E, "button"> } | { type: Named<E, "input"> };

/** Surety adds the exports from every logic module when generating this file. */
export interface Engine {}

export type Call<Logic = Engine> = {
  [Name in keyof Logic]: Logic[Name] extends (args: infer Args) => infer Result ? { name: Name; args: Args; result: Result } : never;
}[keyof Logic];

type Effects<Logic> = { calls: readonly Call<Logic>[]; logs: readonly unknown[] };
type State<E extends Elements, Logic> = Effects<Logic> & { screen: Snapshot<E>; engine: Logic };
type Situation<E extends Elements, Logic> = { before: Snapshot<E>; engine: Logic };
type Result<E extends Elements, Logic, Event> = Situation<E, Logic> &
  Effects<Logic> & { after: Snapshot<E> } & (Event extends { type: string } ? { value: string } : {});

/** Only the named elements are checked. Calls and logs, when given, must match exactly in order. */
export type Outcome<E extends Elements, Logic = Engine> = Partial<Effects<Logic>> & { screen?: Partial<Snapshot<E>> };
type Expectation<Context, Expected> = Expected | ((context: Context) => Expected | boolean);
type ScreenRule<E extends Elements, Logic> = Expectation<State<E, Logic>, Partial<Snapshot<E>>>;

export type Intent<E extends Elements, Logic, Event extends Trigger<E>> = {
  given?: (situation: Situation<E, Logic>) => boolean;
  when: Event;
  /** Calling engine here requires the page to make the same calls in order. Use calls: [] to require none. */
  expect: Expectation<Result<E, Logic, Event>, Outcome<E, Logic>>;
};

export type ScreenContract<E extends Elements, Logic = Engine, Events extends Record<string, Trigger<E>> = Record<string, Trigger<E>>> = {
  /** Path to open for this screen. Defaults to /. */
  page?: string;
  elements: E;
  onOpen?: ScreenRule<E, Logic>;
  /** Checked on open and after each action. */
  always?: Record<string, ScreenRule<E, Logic>>;
  intents?: { [Name in keyof Events]: Intent<E, Logic, Events[Name]> };
};

export const defineScreen = <const E extends Elements, const Events extends Record<string, Trigger<E>>>(
  contract: ScreenContract<E, Engine, Events>,
) => contract;
