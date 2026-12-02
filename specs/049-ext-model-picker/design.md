# Short design: changing the external model inside a conversation (aether-ext 0.2.0)

Intent: [intent.md](intent.md). Builds on spec 047 (decision A138). New decision: A140.

## Today

aether-ext 0.1.0 (`plugins/aether-ext/hooks/register.mjs`) answers the Lead's main thread with the one model of `AETH_EXT_MODEL`. Its command is `/aeth-ext on|off|status`. While the external model is on, choosing a model with Claude Code's `/model` changes nothing about who answers.

## Requirements

- **R1.** `/aeth-ext models` opens a picker with every model the endpoint publishes in its model list: the Messages URL with the trailing `/messages` replaced by `/models`, answering `{"data":[{"id", "context_length"?}]}`. The model in force is preselected. Picking one makes it the external model, turns the external model on and closes the picker; the next step of the main thread goes to it.
- **R2.** `/aeth-ext models <text>` narrows the list to the ids that contain `<text>`, without regard to case. No match is said in words.
- **R3.** `/aeth-ext model <id>` switches directly. An id the list does not hold is refused, naming up to five ids that contain the text. When the list cannot be read, the id is accepted and the answer says it was not checked.
- **R4.** Where no picker can be drawn (a `-p` run, or a surface that refuses the pane), `/aeth-ext models` answers the list as text and says to use `/aeth-ext model <id>`.
- **R5.** A model the person chooses with Claude Code's own model choice turns the external model off, so that choice answers with the Claude account: the hook `classic.PostModelSwitch` with `source` `command`, `picker` or `sdk`. The status line is cleared and one log line says that `/aeth-ext models` or `/aeth-ext on` goes back. The sources `auto` and `resume` change nothing. Claude Code's model menu is not touched.
- **R6.** `/aeth-ext on` returns to the external model last chosen. `/aeth-ext status` names the model in force and its context window.
- **R7.** The context window of a model chosen in the session is the list's `context_length` when it is a positive number, else 200000. The starting model keeps `AETH_EXT_CTX` (default 200000), also when it is chosen again. The compaction threshold and the status line follow the model in force. When the last measured size of the conversation is already at or over the new model's threshold, the answer of the switch says so and suggests `/compact`.
- **R8.** The choice lives in the session's memory only: no file, setting or environment variable is written for it.
- **R9.** Switching mid-conversation works in every direction (external to external, external to Claude, Claude to external) with a history that holds the other side's text, tool calls, tool results and thinking blocks. What the endpoint cannot take is left out of that request only, never removed from the conversation.
- **R10.** Security of the list request: it goes only to the origin of `AETH_EXT_URL`; it follows no redirect (a redirect would carry the key elsewhere); the key, when set, goes in `x-api-key` and `authorization: Bearer`; it has a 10 s timeout and a 2 MB cap on the answer; the key appears in no answer, log, error or status. The list is untrusted data: only ids of printable non-space characters, at most 200 long, are kept, at most 1000 of them, and `context_length` only as a positive safe integer.
- **R11.** A session not started with `aeth-ext` behaves as before: every new hook passes through, the command passes on. Delegates, subagents and workflow agents keep going to Anthropic.
- **R12.** The release: aether-ext's `plugin.json` is 0.2.0; `docs/guide/aether-ext.md` describes the commands and R5, and its sentence about the key's header is corrected for R10; `docs/decisions.md` gets A140 with the owner's words. `docs/changelog.md` gets no new `Version` line: those are the `aether` plugin's. No file of the repository names a private endpoint or product of the owner.

## Design

- The model list is read by a child process, `hooks/models.mjs`, that follows `hooks/stream.mjs`: JSON on standard input (URL and key, so the key is never in the arguments), one JSON line on standard output. Sanitizing (R10) happens there, in pure functions that `node --test` covers.
- `register.mjs` keeps the memoized configuration as it is and adds to its state the chosen `{model, ctx}` (null: the starting one). One function gives the model in force; the step, the status, the compaction and the command read it.
- The picker is the engine's `Select` element in a pane (`$.ui.open`); the types the engine writes for the mod are the reference for both. The engine passes `$` only to functions declared at the top level of the module.
- `classic.PostModelSwitch` is registered like the other events: it calls `next(e)`, and acts only when `config` says the session is ours.
- A step already running ends on the model it started with.

## Verification

- `node --test` for the pure functions and the module with a fake engine; `claude plugin test plugins/aether-ext` for the engine behaviour (R1, R4, R5, R11); `npm run check`.
- The Lead then drives a real interactive session: picker, a switch between two external models, `/model` back to Claude, `/aeth-ext on` again, a tool call after each switch, and what happens when `/model` re-picks the model already marked. What the engine does not signal there is written in the guide's limits.
