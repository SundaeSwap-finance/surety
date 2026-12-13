import type { ModuleConfig } from "../config";
import protocol from "../../build/screen-protocol.txt" with { type: "text" };

export const generateProtocol = (modules: ModuleConfig[]) => {
  if (!modules.length) return protocol;
  const types = modules.map(({ name }) => `${name}Exports`);
  const imports = modules.map(({ name }) => `import type { ${name}Exports } from "./${name.toLowerCase()}";`);
  return [...imports, protocol, `export interface Engine extends ${types.join(", ")} {}`, ""].join("\n");
};
