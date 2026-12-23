---
title: aether-ext: the Lead on another model
description: Run the Lead's main thread on another model over the Anthropic messages protocol, with Remote Control and WebSearch kept, through the second plugin aether-ext
order: 20
---

# aether-ext: the Lead on another model

aether-ext is a second plugin of the same marketplace. It lets the main thread of the Lead answer through a model that is not Claude, over the Anthropic Messages protocol (`/v1/messages`) of an endpoint you configure. It is opt-in: the plugin sleeps in every session except the ones that you open with its own command, `aeth-ext`.

## What it changes and what it keeps

- The main thread of the Lead and its compaction (`manual`, `auto` and `plugin` triggers) go to the external model, and `precompute` is skipped while the external model is active. Session recap is turned off for `aeth-ext` sessions (`CLAUDE_CODE_ENABLE_AWAY_SUMMARY=0` in the launcher, without touching settings files).
- The launcher disables [prompt suggestions](https://code.claude.com/docs/en/env-vars) for its child process with `CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION=false`. Other launches retain their settings.
- What still goes to Anthropic: delegates, subagents and workflow agents (Writer, Judge, Examiner, the swarm), WebSearch and WebFetch, and a `/recap` you type by hand.
- The session keeps the Anthropic services: Remote Control, WebSearch, WebFetch and the rest of what your account gives. The tools of the session are offered to the other model, and the session runs them.
- `ANTHROPIC_BASE_URL` is never changed, and the login is never changed. No request to the endpoint carries an Anthropic credential.
- The endpoint's key, if you set one, goes only in the `x-api-key` header to that endpoint on Messages requests, and the model list request sends both `x-api-key` and `authorization: Bearer`. It is not written to a file, a log, a status line or an error text.
- The Lead's steps through the other model report no usage to the `aether` mod, so no spend is recorded under a Claude model's name.

## What the external model receives

aether-ext does not send the external model Claude Code's system prompt as it is written for Claude. It sends a neutral one, built from that prompt:

- The introduction says the model is an agent that works with you toward your goals, and asks it to answer directly, without warnings, disclaimers or lectures you did not ask for.
- Anthropic's usage-policy paragraph is left out, and so is the text that only describes Claude: the list of Claude models, Claude Code's surfaces, fast mode, the ultrareview hint and the end-of-conversation hint.
- Everything else stays as Claude Code writes it: the harness rules, the rules about private data and about confirming hard-to-reverse actions, the pronoun rule, memory, context management and Aether's instructions.
- Where the conversation says the model is Claude, it names the external model instead: "You are powered by the model `<id>`." replaces the model sentence, and the commit attribution `Co-Authored-By: <id>` replaces the Claude one, both in the messages and in the description of the Bash tool.

These changes are only in the request to the endpoint. The conversation on your side is not changed, and Claude's own sessions, its subagents and the delegates keep Claude Code's prompt.

## Install and set up

Install the plugin from the marketplace, then run the setup:

```
/plugin install aether-ext --marketplace DarkArty07/aether-plugin
/aether-ext:setup
```

The setup writes a small stub named `aeth-ext` into a folder of your PATH (by default `~/.local/bin`). It edits no shell startup file. To do it by hand, copy the launcher `plugins/aether-ext/launcher/aeth-ext` of the installed plugin to a folder of your PATH and make it executable.

`aeth-ext` needs `aeth` or `aether-lead` on the PATH, because it starts the Aether launcher. If neither is there, install the `aether` plugin and run `/aether:setup`.

## Variables

Set them in your shell before you run `aeth-ext`:

- `AETH_EXT_URL` (required): the Messages URL of the endpoint, which ends in `/v1/messages`.
- `AETH_EXT_MODEL` (required): the model name the endpoint serves.
- `AETH_EXT_KEY` (optional): the endpoint's key.
- `AETH_EXT_CTX`: fallback window in tokens for the starting model. A valid `context_length` from the endpoint takes precedence. Other models do not inherit this setting. The first external step checks the endpoint's model list for this value. Messages reuses the list from the picker if available, otherwise it checks once with a 1.5-second timeout. Astra uses its existing protocol check.
- `AETH_EXT_MAX_TOKENS`: the most tokens of one answer. Default 16384.

`AETH_EXT_COMPACT_PCT` no longer changes the threshold. Automatic compaction uses a token count, not a percentage.

In bash and zsh:

```
export AETH_EXT_URL=https://host/v1/messages
export AETH_EXT_MODEL=model-name
```

In fish:

```
set -Ux AETH_EXT_URL https://host/v1/messages
set -Ux AETH_EXT_MODEL model-name
```

Then start the session:

```
aeth-ext
```

Every argument goes on to the Aether launcher, so `aeth-ext -p "<task>"` and `aeth-ext --resume` work as they do with `aeth`.

## Turn it on, off, pick a model or ask

Inside the session, the command `/aeth-ext` takes these forms:

- `/aeth-ext models [text]`: reads the endpoint's model list (`/models`, derived from `AETH_EXT_URL`) and opens a picker with the matching ids (case-insensitive). Lists of more than 64 models are shown in pages, opening on the page of the last external model chosen. Picking one switches the external model for the rest of the session, turns it on and updates the context window. The picker and `/aeth-ext model` both use the selected model's `context_length` when available, even when returning to the starting model. In a `-p` run or a surface that refuses panes, it prints the list as text instead.
- `/aeth-ext model <id>`: switches directly to `<id>` (verified against the list when available, or unchecked when the list cannot be read).
- `/aeth-ext on` turns the external model on (returning to the last external model chosen in the session).
- `/aeth-ext off` turns it off so the session answers as an ordinary Aether session does, and the `aether` mod acts as before.
- `/aeth-ext status` shows the active model, its context window and the model ID requested on the most recent successful external step in this session. Claude Code can put its own model label and zero usage in the transcript for that step. A later model switch keeps the previous ID visible until the next successful external request. A router may map the requested ID to a different backend.
- `/aeth-ext effort [level]`: with no level, opens a picker of the reasoning effort the external model gets: `auto`, `low`, `medium`, `high`, `xhigh`, `max`, `ultra` and `persistent`. The level is sent as `output_config.effort` in every request of the main thread and of compaction. `auto`, the default, sends none, so the endpoint's default applies. With a level, `/aeth-ext effort <level>` sets it directly, and takes any level the endpoint accepts, such as `none`. The choice lasts for the session and is kept when the model changes. When the endpoint refuses a request that sends an effort (HTTP 400 or 422), the error names the effort and says that `/aeth-ext effort auto` stops sending it. Claude Code's `/effort` does not change the external model.

Choosing a model with Claude Code's `/model` command or picker turns the external model off so your Claude account answers (including when you re-pick the Claude model already active; closing `/model` with Esc changes nothing). Claude Code's `/model` menu is not touched. Use `/aeth-ext models` or `/aeth-ext on` to return to the external model. The choice lives in the session's memory only.

## The compatible target: Responses, continuity and context

When the model is `gpt-6.3-astra`, the URL ends in `/messages` and the `/v1/models` list has a row for that model whose owner is the service, aether-ext sends the step over the Responses protocol instead of Messages. Every other target keeps the Messages flow unchanged.

- **Continuity.** After successive or parallel tool calls the model gets its original encrypted items back in order, with their phases, identifiers, calls and results. This opaque state stays only in the memory of the process: it is never shown, logged, written to a file or put in an error, and it does not cross sessions, models, servers, branches, compactions or restarts.
- **Credentials.** Messages requests carry `x-api-key`; Responses requests and the model list carry `Authorization: Bearer`. The key goes only to the configured origin.
- **Automatic compaction.** The threshold is 400000 tokens or the active model's declared window, whichever is smaller. For example, an 872000-token model compacts at 400000; a 128000-token model compacts at 128000. With a current usage count, `auto` skips earlier requests. At the threshold, the plugin requests a summary at the end of the turn if one has not already run. Manual compaction and recovery from a context overflow do not wait for this threshold.
- **Reading the counter.** The status line shows usage against the compaction threshold. `/aeth-ext status` gives the window separately. Without a valid declaration or configuration, Astra uses its advertised maximum of 872000; other models use 200000. The effective window is not verified by the plugin.
- **Compaction budget.** The size of the summary request is separate from the threshold. Astra uses its catalog figure of 272000 for this budget unless configured otherwise. The transcript sent to be summarized is limited to half of the budget window in tokens, at 3 characters per token. What is cut is marked `[aether-ext reduced: N chars omitted]`, and the last 6 pairs of calls and results are protected, as is any pair with an error.
- **Attachments.** Only text documents and png, jpeg, gif and webp images reach the model. Any other attachment is replaced by a notice that says it was not sent.
- **Optional parameters.** Optional tool parameters are really optional: empty values are not filled in, and `false`, `0` and meaningful empty strings are kept.

## Known limits

1. While the external model answers the main thread, the main thread does not pass through the `aether` mod's `meteredStep`, `workflowStep` or `brakeStep`. So the warning that the Lead has no `Workflow` tool is not shown, and the usage meter and the brakes do not count those turns. With `/aeth-ext off` the mod acts as before.
2. The descriptions of tools may reach the model cut at 300 characters.
3. If the plugin is reloaded while the session is open, the mark is lost and the plugin sleeps until the session is reopened with `aeth-ext`.
4. The spend of the external model is not in `aether-report`.
5. An endpoint that hangs is stopped by you: interrupt the turn.
