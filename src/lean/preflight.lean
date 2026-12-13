
section SuretyPreflight
open Lean

#eval show MetaM Unit from do
  let source ← Parser.testParseFile (← getEnv) s!"Impl/{suretyModule}.lean"
  let imports := Elab.headerToImports ⟨source[0]⟩
  unless imports.any (fun entry => entry.module == `Spec ++ suretyModule) do
    throwError "Import Spec.{suretyModule} in the implementation"
  for entry in imports do
    unless [`Spec, `Init, `Std].contains entry.module.getRoot do
      throwError "The implementation imports {entry.module}. It may import only Spec, Std and Init."
  let commands := [`Lean.Parser.Command.namespace, `Lean.Parser.Command.end, `Lean.Parser.Command.section,
    `Lean.Parser.Command.open, `Lean.Parser.Command.variable, `Lean.Parser.Command.eoi]
  let declarations := [`Lean.Parser.Command.definition, `Lean.Parser.Command.theorem, `Lean.Parser.Command.abbrev]
  for cmd in source[1].getArgs do
    if commands.contains cmd.getKind then continue
    unless cmd.getKind == `Lean.Parser.Command.declaration && declarations.contains cmd[1].getKind do
      throwError "Disallowed implementation command: {cmd.getKind}"
  if let some _ := source.find? (fun stx => stx.getKind == `Lean.Parser.Term.attrInstance &&
      stx[1].getKind != `Lean.Parser.Attr.export) then
    throwError "The only permitted implementation attribute is export"
  let prohibited := ["run_cmd", "run_tac", "run_meta", "set_option", "unsafe", "partial",
    "sorry", "admit", "native_decide", "bv_decide", "implemented_by", "extern"]
  if let some command := source.find? (fun stx => stx.isAtom && prohibited.contains stx.getAtomVal) then
    throwError "Disallowed in an implementation: {command.getAtomVal}"
  IO.println "SURETY-PREFLIGHT"

end SuretyPreflight
