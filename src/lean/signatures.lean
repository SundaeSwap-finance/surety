
section SuretySignatures
open Lean Meta

#eval show MetaM Unit from do
  let env ← getEnv
  for (_, symbol, signature) in ← suretyFunctions do
    IO.println s!"SURETY-EXPORT \{\"symbol\":{suretyQuote symbol},{signature}}"

  for (name, info) in env.constants.map₁.toList do
    let .str namespaceName shortName := name | continue
    unless namespaceName == suretyModule do continue
    let some idx := env.getModuleIdxFor? name | continue
    unless env.header.moduleNames[idx.toNat]! == `Spec ++ suretyModule do continue
    let .defnInfo definition := info | continue
    if definition.type.isConstOf ``UInt64 then
      let value : UInt64 ← unsafe evalConstCheck UInt64 ``UInt64 name
      IO.println s!"SURETY-CONSTANT \{\"name\":{suretyQuote shortName},\"type\":\"UInt64\",\"value\":{suretyQuote (toString value)}}"

end SuretySignatures
