// Tool arguments that the model sends empty when the argument does not apply to the call. The table names,
// per builtin tool, the keys whose empty value is dropped before the call reaches Claude Code. Any other
// value (false, 0, a non-empty string) is an answer and stays. Pure data and functions: no imports, no I/O,
// so that the hook graph of register.mjs can load it too.
export const NOT_APPLICABLE = {
  Agent: { isolation: '' },
  Read: { pages: '' },
  Bash: { description: '' },
}

function isPlainObject(value) {
  if (typeof value !== 'object' || value === null) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

// The same object when nothing has to go; otherwise a copy without the keys that do not apply.
export function normalizeToolInput(name, input) {
  if (!isPlainObject(input) || !Object.hasOwn(NOT_APPLICABLE, name)) return input
  const rules = NOT_APPLICABLE[name]
  let out = null
  for (const key of Object.keys(rules)) {
    if (Object.hasOwn(input, key) && input[key] === rules[key]) {
      if (out === null) out = { ...input }
      delete out[key]
    }
  }
  return out === null ? input : out
}
