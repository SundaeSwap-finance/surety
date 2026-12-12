
section SuretyPreflight
open Lean

#eval show MetaM Unit from do
  let source ← Parser.testParseFile (← getEnv) s!"Impl/{suretyModule}.lean"
  for entry in Elab.headerToImports ⟨source[0]⟩ do
    unless [`Spec, `Init, `Std].contains entry.module.getRoot do
      throwError "The implementation imports {entry.module}. It may import only Spec, Std and Init."
  let prohibited := ["syntax", "syntax_cat", "declare_syntax_cat", "macro", "macro_rules",
    "notation", "infix", "infixl", "infixr", "prefix", "postfix", "elab", "elab_rules",
    "initialize", "builtin_initialize", "run_cmd", "run_tac", "run_meta", "#eval", "#eval!"]
  if let some command := source.find? (fun stx => stx.isAtom && prohibited.contains stx.getAtomVal) then
    throwError "Disallowed in an implementation: {command.getAtomVal}"

end SuretyPreflight
