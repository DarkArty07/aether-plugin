## The delegate ladder

The system holds the ladder, `config/ladder.json`: Hydrogen `low` and `medium`, Neon `low`, Hydrogen `high`, Neon `medium`, `high` and `xhigh`. Every delegate task is a call of the `aether_delegate` MCP tool with `action: run` and a self-contained `prompt`. Do not call `invoke_subagent` for Aether's roles: the guard refuses it.

**The call.** The prompt carries these lines:
- `AETHER-TASK: <id>`: the task's name. Launch the next attempt, a rise, with the same id; a new id is a new task.
- `AETHER-OWNS: <globs>`, separated by commas, never by spaces, and `AETHER-TESTS: <command>`, when it edits. Without them the task is read-only.

A task that edits runs in a worktree of its own, never in the checkout. Judge it with `aether_delegate` `action: approve` (checks, merges and tests it) or `action: verdict` with `fix` and concrete `findings`, or `infeasible` with a `reason`. A rejected attempt rises one rung, and after the seventh the task is exhausted and deferred.

**The owner's placement.** A higher start is only by the owner's own words, recorded with `action: authorize`, `model` and `quote`. Never invent quotes.

