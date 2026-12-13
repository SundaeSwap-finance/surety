import { join } from "node:path";
import type { Boundary } from "../boundary";
import type { ModuleConfig } from "../config";
import { Rejected, runOrReject } from "../run";
import audit from "./audit.lean" with { type: "text" };
import reader from "./spec.lean" with { type: "text" };
import { addImplementation, runScript, tagged, untagged, type Workspace } from "./workspace";

export const prove = async ({
  module,
  workspace,
  boundary,
  source,
}: { module: ModuleConfig; workspace: Workspace; boundary: Boundary; source: string }) => {
  await addImplementation(module, workspace, source);
  await runOrReject({
    read: [workspace.prefix],
    lean: workspace.root,
    command: [join(workspace.prefix, "bin", "leanchecker"), `Impl.${module.name}`],
    cwd: workspace.root,
    failure: `The Lean kernel could not replay the declarations of ${module.name}`,
  });

  const finished = await runScript({ module, workspace, name: "Gate", script: reader + audit, withImpl: true });
  if (!finished.ok) {
    throw new Rejected(workspace.readable(`The implementation does not meet the ${module.name} spec\n${untagged(finished)}`.trim()));
  }
  const proven = tagged<string>(finished.stdout, "SURETY-FUNCTION");
  if (proven.length !== boundary.exports.length || boundary.exports.some(({ symbol }) => !proven.includes(symbol))) {
    throw new Rejected(`The audited exports of ${module.name} do not match its spec`);
  }
};
