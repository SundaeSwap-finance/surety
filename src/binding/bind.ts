import { dirname, relative } from "node:path";
import type { Boundary } from "../boundary";
import type { ModuleConfig } from "../config";
import { generateBinding } from "./generate";

export const bindingFor = ({ module, boundary }: { module: ModuleConfig; boundary: Boundary }) =>
  generateBinding({ moduleName: module.name, source: relative(dirname(module.binding), module.spec), boundary });
