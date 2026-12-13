import type { Boundary, Constant, ExportSignature } from "../boundary";
import type { ModuleConfig } from "../config";
import { shown } from "../paths";
import { Rejected } from "../run";
import signatures from "./signatures.lean" with { type: "text" };
import reader from "./spec.lean" with { type: "text" };
import { runScript, tagged, untagged, type Workspace } from "./workspace";

const supportedTypes = ["UInt64"];

const rejectUnsupported = ({ exports, constants }: Boundary) => {
  const types = [
    ...exports.flatMap(({ params, result }) => [...params.map(({ type }) => type), result]),
    ...constants.map(({ type }) => type),
  ];
  const unsupported = types.find((type) => !supportedTypes.includes(type));
  if (unsupported !== undefined)
    throw new Rejected(`The WASM boundary only carries ${supportedTypes.join(", ")} so far, not ${unsupported}`);
};

/**
 * The functions of `<Name>.Spec` become the WASM exports `<name>_<field>`, and the spec's
 * `UInt64` definitions become constants. No implementation is needed to know either.
 */
export const readBoundary = async ({ module, workspace }: { module: ModuleConfig; workspace: Workspace }): Promise<Boundary> => {
  await workspace.buildSpecs();
  const finished = await runScript({ module, workspace, name: "Signatures", script: reader + signatures, withImpl: false });
  if (!finished.ok) throw new Rejected(workspace.readable(`${shown(module.spec)} cannot be read as a spec\n${untagged(finished)}`.trim()));

  const boundary: Boundary = {
    exports: tagged<ExportSignature>(finished.stdout, "SURETY-EXPORT").sort((a, b) => a.symbol.localeCompare(b.symbol)),
    constants: tagged<Constant>(finished.stdout, "SURETY-CONSTANT").sort((a, b) => a.name.localeCompare(b.name)),
  };
  if (boundary.exports.length === 0) throw new Rejected(`${shown(module.spec)} declares no functions in ${module.name}.Spec`);
  rejectUnsupported(boundary);
  const identifier = /^[A-Za-z_][A-Za-z0-9_]*$/;
  for (const { symbol, params } of boundary.exports) {
    const names = params.map(({ name }) => name);
    if (
      !identifier.test(symbol) ||
      symbol === "__proto__" ||
      !names.length ||
      names.some((name) => !identifier.test(name)) ||
      new Set(names).size !== names.length
    ) {
      throw new Rejected(`Invalid export ${symbol}. Use a function with distinct, named parameters and simple identifiers.`);
    }
  }
  for (const { name, value } of boundary.constants) {
    if (!identifier.test(name) || name === `load${module.name}` || !/^\d+$/.test(value)) {
      throw new Rejected(`Cannot generate a binding for constant ${name}`);
    }
  }
  return boundary;
};
