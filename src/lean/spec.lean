
section SuretySpec
open Lean Meta

def suretyQuote (text : String) : String := (Json.str text).compress

def suretyTypeName (type : Expr) : MetaM String := do
  let some name := (← whnfR type).constName? | throwError "Unsupported type at the WASM boundary: {type}"
  pure name.toString

/-- Every function the spec asks for: its field, its WASM symbol, and its signature as JSON members. -/
def suretyFunctions : MetaM (Array (Name × String × String)) := do
  let specName := suretyModule ++ `Spec
  let some specInfo := getStructureInfo? (← getEnv) specName
    | throwError "The spec must define a structure named {specName}"
  let mut functions := #[]
  for field in specInfo.fieldNames do
    let projection ← getConstInfo (specName ++ field)
    let signature? ← forallBoundedTelescope projection.type (some 1) fun _ fieldType => do
      if ← isProp fieldType then return none
      forallTelescope fieldType fun params result => do
        let named ← params.mapM fun param => do
          let decl ← param.fvarId!.getDecl
          if decl.userName.hasMacroScopes then
            throwError "Name every parameter of {specName}.{field}, for example (count : UInt64) → UInt64"
          pure s!"\{\"name\":{suretyQuote decl.userName.toString},\"type\":{suretyQuote (← suretyTypeName decl.type)}}"
        return some s!"\"params\":[{",".intercalate named.toList}],\"result\":{suretyQuote (← suretyTypeName result)}"
    if let some signature := signature? then
      functions := functions.push (field, s!"{suretyPrefix}_{field}", signature)
  return functions

end SuretySpec
