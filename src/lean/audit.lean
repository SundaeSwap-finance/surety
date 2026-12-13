
section SuretyAudit
open Lean Meta

#eval show MetaM Unit from do
  let env ← getEnv
  let specName := suretyModule ++ `Spec
  let some idx := env.getModuleIdxFor? specName
    | throwError "Missing specification {specName}"
  unless env.header.moduleNames[idx.toNat]! == `Spec ++ suretyModule do
    throwError "{specName} must be defined by the specification"
  let verifiedName := suretyModule ++ `verified

  let mut written : Array Name := #[]
  for (name, _) in env.constants.map₁.toList do
    let some idx := env.getModuleIdxFor? name | continue
    if env.header.moduleNames[idx.toNat]! == `Impl ++ suretyModule then
      written := written.push name

  let trusted : List Name := [`Spec, `Init, `Std]
  for (moduleName, moduleData) in env.header.moduleNames.zip env.header.moduleData do
    unless moduleName.getRoot == `Impl do continue
    for imported in moduleData.imports do
      unless trusted.contains imported.module.getRoot do
        throwError "The implementation imports {imported.module}. It may import only Spec, Std and Init."

  for name in written do
    let some info := env.find? name | continue
    let generated := match name with
      | .str type "ctorIdx" | .str (.str type "ctorIdx") "_impl" => isInductiveCore env type
      | _ => false
    if generated then continue
    if info.isUnsafe then
      throwError "Disallowed unsafe declaration: {name}"
    if (Compiler.getImplementedBy? env name).isSome then
      throwError "Disallowed @[implemented_by] on {name}"
    if isExtern env name then
      throwError "Disallowed @[extern] on {name}"
    if let .str _ "_unsafe_rec" := name then
      unless info.isPartial do
        throwError "Disallowed hand-written compiler override: {name}"

  let allowed : List Name := [``propext, ``Classical.choice, ``Quot.sound]
  for name in written do
    let used ← collectAxioms name
    let illegal := used.toList.filter (fun ax => !allowed.contains ax)
    unless illegal.isEmpty do
      throwError "Disallowed axioms under {name}: {illegal}"

  let some verified := env.find? verifiedName
    | throwError "The implementation must define {verifiedName} : {specName}"
  unless verified.type.isConstOf specName do
    throwError "{verifiedName} must have type {specName}"
  unless written.contains verifiedName do
    throwError "{verifiedName} must be defined by the implementation"

  let functions ← suretyFunctions
  for name in written do
    if let some symbol := getExportNameFor? env name then
      unless functions.any (fun (_, expected, _) => symbol == Name.mkSimple expected) do
        throwError "Unexpected export: {symbol}"
  for (field, symbol, _) in functions do
    let some function := written.find? (fun name => getExportNameFor? env name == some (Name.mkSimple symbol))
      | throwError "No function carries @[export {symbol}] for {specName}.{field}"
    let identity : Declaration := .thmDecl {
      name := `Surety.identity ++ field
      levelParams := []
      type := ← mkEq (mkConst function) (← mkProjection (mkConst verifiedName) field)
      value := ← mkEqRefl (mkConst function)
    }
    try addDecl identity
    catch _ => throwError "{function} is not the function proven as {verifiedName}.{field}"
    IO.println s!"SURETY-FUNCTION {suretyQuote symbol}"

end SuretyAudit
