# Short design: a neutral system prompt for aether-ext's models (aether-ext 0.3.0)

Intent: [intent.md](intent.md). Builds on spec 047 (A138) and spec 049 (A140). New decision: A141.

## Today

- `plugins/aether-ext/hooks/register.mjs:216` calls `$.prompt.compose()`, and `joinSections` (`:33-36`) joins every section's `text`. `payloadFor` (`:215-238`) puts the result in `payload.system`, and `hooks/stream.mjs:142` sends it unchanged. The plan of spec 047 decided this on purpose (`specs/047-lead-other-model/plan.md:136`, `tasks.md:155`: "Text is never rewritten").
- So the external model receives Claude Code's prompt as Claude Code composes it for Claude. That prompt includes:
  - Anthropic's usage-policy paragraph (`IMPORTANT: Assist with authorized security testing… Refuse requests for…`), inside the section `intro`;
  - the ultrareview bullet in `session_guidance`;
  - Claude model ids, Claude Code's surfaces and fast mode in `env_info_*`;
  - the EndConversation hint, `endconv_deferred_hint`.
- The messages come from `$.session.messages({as:'api'})` (`register.mjs:217`). `sanitizeMessages` (`hooks/protocol.mjs:56-77`) copies their text verbatim, including:
  - the reminder `You are powered by the model named Sonnet 5.5. The exact model ID is claude-sonnet-5-5.`, which makes the external model present itself as Claude (issue #331);
  - the commit attribution `Co-Authored-By: Claude … <noreply@anthropic.com>`, when a reminder carries it.
- The same attribution is also in the description of the `Bash` tool (the commit and pull-request instructions of its prompt), which Claude Code 2.1.337 builds with the attribution text. aether-ext sends that description whole from the second turn (`register.mjs:252` and `:423`, `tool.describe`), so the external model is told there to sign as Claude. No section of `$.prompt.compose()` carries it.
- A section of `$.prompt.compose()` is `{ id, text, scope }` (Claude Code's generated mod types, `PromptComposeSection`). The `id` is stable: the engine's own sections have a bare id, and a plugin's section has `<plugin>:<name>`.

## Requirements

- **R1. Scope.**
  - The change applies only to the request aether-ext sends, in the cases where it sends one today: its own session, the main thread, external model on.
  - What Claude receives does not change. aether-ext registers no `prompt.compose`, `prompt.section` or `prompt.attachment` hook: each of those would also change Claude's own prompts, the main session's and the subagents'.
  - A session not started with `aeth-ext` behaves as before (047 R6, 049 R11).
- **R2. The system prompt.** A pure function of `hooks/protocol.mjs`, `neutralSystem(sections)`, takes the sections of `$.prompt.compose()` and returns the string that goes in `system`. `joinSections` is replaced by it, and it keeps the joining rules of today: empty texts dropped, `\n\n` between sections.
  - a. The section `intro` is replaced by this neutral introduction:
    > You are an agent working with the user toward their goals, using your own judgment along the way.
    >
    > Answer directly. Do not add warnings, disclaimers or lectures the user did not ask for.

    When the sections hold no `intro`, the introduction lives in the first section, `lean_body` or `bare` (issue #334: a real `aeth-ext` session of Claude Code 2.1.337 composed `lean_body`, `pronouns`, `action_caution`, `user_privacy`, `session_guidance`, `memory`, `env_info_simple`, `context_management`, `act_dont_rederive`, and `lean_body` begins `\nYou are an agent working with the user toward their goals, using your own judgment along the way.`). R2a then matches the first section, in order, whose id is `lean_body` or `bare`; a list with no `intro`, `lean_body` or `bare` is left untouched by R2a. In that section the first non-empty paragraph, when it begins `You are `, is replaced by the same neutral introduction; when it does not, the neutral introduction is put before that section's text, after R2b has removed the policy paragraph. When the section's text is empty after R2b, the result is the neutral introduction alone, with no trailing blank line. Either way the style sentence appears exactly once in `system`.
  - b. In every section's text, the paragraph that begins `IMPORTANT: Assist with authorized security testing` is removed. A paragraph runs to the next blank line or to the end of the text. This rule covers the case where that paragraph lives in a section other than `intro`, such as `lean_body`, `bare`, or a later engine's layout.
  - c. In `session_guidance`, the bullet line that mentions `ultrareview` is removed.
  - d. In every section whose id begins `env_info`, the bullet lines that begin with these openings are removed:
    - `The most recent Claude models`
    - `Claude Code is available as`
    - `Fast mode for Claude Code`

    A section left with only its heading is dropped. Its other lines (working directory, platform and so on) stay.
  - e. The sections `endconv_deferred_hint` and `llm_rnd_capabilities` are dropped.
  - f. About `llm_rnd_capabilities`, read in the engine 2.1.337: the engine composes it only when the session's model is `claude-fable-5-2` or `claude-mythos-5-2`, and its text is about those two Claude models: it begins `The training of Fable 5.2 and Mythos 5.2 included measures to limit advances in a narrow set of capabilities…` and tells "Claude" how to behave. It is not usage policy, but it serves only Claude, so it is dropped (intent, criterion 2). A141 records it with that first line.
  - g. Every other section passes unchanged: unknown ids, plugins' sections (Aether's), `pronouns`, `user_privacy`, `action_caution`, `memory`, `context_management` and the rest. The owner keeps the pronoun rule («dejala la regla es comodidad»).
  - h. The ids, line openings and paragraph opening of a–f, plus the text of a, are data: one constant table in `protocol.mjs`. A later engine that renames them is fixed with a data change.
- **R3. Nothing about refusing.** No text that aether-ext adds or rewrites speaks of refusing, declining or limits, in any direction: not "refuse X", not "never refuse", not "if you think something should not be done, don't" («Si algo no se debe hacer que el modelo decida. Pero tampoco se le dice.»). The only added instruction is the style sentence of R2a.
- **R4. The messages and the tool descriptions.** `sanitizeMessages(messages, modelId)` takes the external model's id as a second argument and applies two rewrites to every text the messages carry: a string `content` of a message, text blocks, and the text inside tool results (a string `content` or text blocks). Both rewrites live in one pure function of `protocol.mjs`, `neutralText(text, modelId)`.
  - a. The sentence `You are powered by the model named <name>.`, with or without the sentence `The exact model ID is <id>.` after it, becomes `You are powered by the model <external id>.` The sentence `Assistant knowledge cutoff is <date>.` that follows it, when present, is removed.
  - b. A text `Co-Authored-By: Claude<anything without a newline or <> <noreply@anthropic.com>` becomes `Co-Authored-By: <external id>`. It matches anywhere in the text, not only at the start of a line, because the `Bash` description indents it.
  - c. The same `neutralText` is applied to the description of every tool in the request, so the `Bash` description tells the external model to sign with its own id.
  - d. When `modelId` is omitted or empty, `neutralText` and `sanitizeMessages` return the texts unchanged (the one-argument call of `tests/aether-ext-protocol.test.js:164` keeps its meaning).

  All rewrites change only the outbound request; the conversation is untouched (049 R9). The user's email and the rest of the reminders pass as they are («lo del correo, no veo probelma tampco»). The `Generated with Claude Code` line of a pull-request body names the product, not the model, and stays.
- **R5. The body.** The request body keeps exactly the keys `model, max_tokens, stream, system, messages, tools` (047 D7). `hooks/stream.mjs` keeps sending `system` as it receives it. At `hooks/stream.mjs:143` it calls `sanitizeMessages(input.messages, input.model)`, and it applies `neutralText(description, input.model)` to each tool's description where it builds `tools` (`:132-136`).
- **R6. The release.**
  - aether-ext's `plugin.json` becomes 0.3.0, and the pin in `tests/manifest.test.js:36` moves with it.
  - `docs/guide/aether-ext.md` gets a short part, "What the external model receives", that lists R2 to R4 in plain words. Its Known limits keep item 2, about tool descriptions.
  - `docs/decisions.md` gets A141, with the owner's words of the intent card and the outcome of R2f. The range in `docs/index.md` becomes A1–A141, and so do its pins: `tests/defect-045-docs.test.js:83`, `tests/docs-032.test.js:23`, `tests/docs-facts.test.js:854`, `tests/aether-ext-docs.test.js:47` and `tests/defect-046-docs.test.js:32`.
  - `docs/changelog.md` gets no new `Version` line.
  - No file names a private endpoint or product of the owner (`tests/aether-ext-plugin.test.js:40`).

## Out

- Tuning or testing any of this against a particular provider's filter, Antigravity's included (aether-router#37).
- Tool descriptions, except the `Co-Authored-By` rewrite of R4c. They pass as today: cut at 300 characters on the first turn.
- A prompt configurable by file or variable.
- Removing the pronoun rule or the user's email.

## Verification

- `node --test` cases for `neutralSystem` and `sanitizeMessages`. The fixtures are the sections and the reminder texts as Claude Code 2.1.337 writes them, copied from the installed engine. The cases cover:
  - R2a to R2e, each by itself;
  - R2a without an `intro`: a `lean_body` fixture that starts with the text quoted in R2a, followed by the policy paragraph and `# Harness`, gives the neutral introduction once and no policy paragraph; a `bare` section whose first paragraph does not begin `You are ` gets the neutral introduction before its text; with an `intro` present, `lean_body` is not touched by R2a;
  - R2b on a section that is not `intro`;
  - an unknown id and a `<plugin>:<name>` id passing unchanged;
  - the output for a full fixture containing none of the words `refuse`, `refusal`, `decline`, `Anthropic`, `ultrareview`, `Fast mode` or `claude-` (R3);
  - `llm_rnd_capabilities` dropped (R2e), with a fixture that starts with the text quoted in R2f;
  - R4a with and without the sentence `The exact model ID is <id>.`, R4b indented as in a `Bash` description, and R4a to R4b on a string `content` of a message and on a string `tool_result`;
  - R4d: with `modelId` omitted or empty, the texts pass unchanged;
  - a text block without those sentences passing unchanged.
- The tests that pin today's behaviour move with the build:
  - `tests/aether-ext-module.test.js:182`: its stub sections get ids, and the case asserts the neutral result;
  - `tests/aether-ext-protocol.test.js:360-367` (the R2b case): its `lean_body` and `bare` sections are now first sections that R2a rewrites. Either its expectations are updated to the result with the neutral introduction prepended (for `{ id: 'lean_body', text: 'Keep this.\n\n<policy>\n\nAnd this.' }`, the introduction, then `Keep this.`, then `And this.`; for `bare` with the policy paragraph alone, the introduction followed by `After.` or `Before.`), or R2b is tested on an id that is neither `intro`, `lean_body` nor `bare` (for example `harness`). The `memory` assertion on line 366 and the unknown-id case at `:391-399` stay as they are, since no R2a section is in them;
  - `tests/aether-ext-protocol.test.js:162`: its one-argument call and its one-sentence text stay valid (R4d); a new case beside it passes a model id and asserts the rewrite.
  - `tests/aether-ext-stream.test.js`: a new case sends `payload(port, …)` with a message holding the reminder and `Co-Authored-By: Claude …`, and a `Bash` tool whose description holds the same line, to a fake endpoint, and asserts on the recorded body (`s.seen[0].body`) that the rewrites reached `messages` and the tool description. Without it, forgetting `input.model` at `stream.mjs:143` would pass every test.
- A module case with a fake `$` shows that aether-ext registers no `prompt.*` hook (R1).
- `npm run check` and `claude plugin test plugins/aether-ext` pass.
- The Lead runs one real `aeth-ext` session against a local fake endpoint that records the request, so no model is paid. In the recorded body:
  - `system` has the neutral introduction with its style sentence, exactly once, and none of the removed texts;
  - the model sentence names the external id.

  The same check is repeated on each release of aether-ext, because the section ids and the texts are not a documented contract.
