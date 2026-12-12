export type Param = { name: string; type: string };

/** One function the spec asks for, as it appears at the WASM boundary. */
export type ExportSignature = { symbol: string; params: Param[]; result: string };

export type Constant = { name: string; type: string; value: string };

/** Everything that crosses between the proven logic and its callers. It comes from the spec alone. */
export type Boundary = { exports: ExportSignature[]; constants: Constant[] };
