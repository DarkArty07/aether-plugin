// The Agent tool's delegation advice and the Lead's "The three paths" reach the model together.
// register.js applies this edit to the description in Aether sessions (issues 145 and 377).

const SPAWN_RULE = /^\*\*Do not spawn agents unless the user asks\.?\*\*/i
const WHEN_TO_USE = /^#{1,6}[ \t]+When to use:?[ \t]*$/i
const SECTION_HEADING = /^#{1,6}[ \t]+|^(?:Examples?|Permissions):/i
const AGENT_TYPES = /^(?:#{1,6}[ \t]+)?Available agent types(?: for the Agent tool)?:/i
const FENCE = /^ {0,3}(\x60{3,}|~{3,})(.*)$/

// These clauses were observed in 2.1.348. Match the sentences so adjacent advice survives changes to the paragraph.
const FRESH_AGENT = /^A fresh agent costs more than it looks\.(?:[ \t]+|$)/
const WORK_INLINE = /^Do the work yourself when it is a handful of tool calls or a lookup whose target you already know; don't delegate a check you could run inline\.(?:[ \t]+|$)/
// The closing sentence starts its line or follows another sentence; quoted or prefixed text keeps it.
const IN_DOUBT = /(?:^|(?<=[.!?])[ \t]+)When in doubt, don't spawn\.(?=[ \t]*$)/

export function withoutSpawnRule(description) {
  if (typeof description !== 'string') return description
  const lines = description.split('\n')
  const output = []
  let whenToUse = false
  let fence = ''
  for (const [index, original] of lines.entries()) {
    const line = original.endsWith('\r') ? original.slice(0, -1) : original
    const marker = line.match(FENCE)
    if (fence || marker) {
      if (!fence) fence = marker[1]
      else if (marker?.[1].startsWith(fence) && marker[2].trim() === '') fence = ''
      output.push(original)
      continue
    }
    if (AGENT_TYPES.test(line)) return output.concat(lines.slice(index)).join('\n')
    if (SPAWN_RULE.test(line)) continue
    if (SECTION_HEADING.test(line)) whenToUse = WHEN_TO_USE.test(line)
    const edited = whenToUse ? line.replace(FRESH_AGENT, '').replace(WORK_INLINE, '').replace(IN_DOUBT, '') : line
    if (edited === line) output.push(original)
    else if (edited.trim() !== '') output.push(edited + original.slice(line.length))
  }
  return output.join('\n')
}
