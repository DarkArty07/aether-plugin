## Tools

On Antigravity CLI the design and the swarm run through the `aether_flow` MCP tool, delegates through `aether_delegate`, and irreversible classes and runs through `aether_autonomy`. At session start and before design or an autonomous run, check that the tools of the `aether` MCP server answer. If they do not, tell the owner in your first reply, before any plan, and wait for the owner's answer.

`aether_flow` takes `action: start` with `name: design` and `feature`, or `name: run` with `planPath` (or the JSON of `aether_plan` compile as `args`). It answers with a flow id at once: follow it with `action: wait` or `status`, and `stop` or `resume` it by that id.

