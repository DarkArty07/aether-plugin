---
title: Maintenance
description: Platforms Aether runs on, how to update, pin, roll back and uninstall it, where its data lives, git hygiene, and how to leave 0.6
order: 15
---

# Maintenance

This page covers what keeping an installed Aether running involves: where it runs, how its version moves, where it keeps its data, and how to leave 0.6. The options it mentions are in [Options](options.md#options), and the lanes in [Lanes](lanes.md#lanes).

## Keep Aether running

### Platforms

| Platform | Status | What degrades |
|---|---|---|
| Linux, WSL included | Supported, verified | Nothing. Lanes run when the option is on and a harness's CLI is installed |
| macOS | Supported by design: Aether needs only Node.js 22 and git. Not verified on a Mac | Lanes stay off: they read `/proc` |
| Windows, native | Not verified, not claimed. Hooks run through Git Bash | Lanes stay off |

### Update, pin, roll back and uninstall

Aether 2.0.0 adds two hosts. To upgrade Claude from 1.1.3, update the marketplace and the plugin, then start a fresh session. If you pin the marketplace, use `aether--v2.0.0`. The [other hosts](hosts.md#versions) have separate installers and version numbers.

The 1.x compatible contract covers the `aether-*` bins (including `aether-plan`), the formats of spec, plan and tasks, the `userConfig` options, and the formats of `~/.aether/` and `.agents/`. Minor releases preserve this contract. Only a major release may break it or add support for another host.

To update from 0.56.0 to 1.0.0, run the update command below. If the marketplace is pinned, first change its `ref` to `aether--v1.0.0` or remove it, then start a session to refresh the marketplace before running the command. For rollback to 0.56.0, set the marketplace ref to `aether--v0.56.0` and reinstall 0.56.0 using the pin procedure below. Start a new session after either operation to load the selected version. Data written by 1.0.0 is only guaranteed readable to the extent that 0.56.0 already reads its format.

- **Update:** `claude plugin update aether@aether-plugin`, then start a new session. To update on its own, turn on auto-update for the `aether-plugin` marketplace in `/plugin` → Marketplaces.
- **Pin a release, or roll back:** in `~/.claude/settings.json`, give the marketplace's source a `ref`, a release tag:

      "extraKnownMarketplaces": {
        "aether-plugin": { "source": { "source": "github", "repo": "DarkArty07/aether-plugin", "ref": "aether--v0.7.0" } }
      }

  Edit that entry in place: after an install Claude Code adds `enabledPlugins` and the official marketplace to the same file, and replacing the file would drop them. Then start a session, which fetches that tag, and run `claude plugin update aether@aether-plugin`. Set the `ref` to a newer tag, or remove it, to move forward again.
  - **The session must have network traffic on.** In Aether's acceptance runs, a session started with `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1` did not fetch a changed `ref`, and the same session without that variable did at once. The variable is the probable cause; the runs did not isolate it. If the update does not move the plugin, start one session with the variable unset and run `claude plugin update` again.
- **Never remove the marketplace to change versions:** removing it uninstalls Aether and deletes its data.
- **Uninstall:** `claude plugin uninstall aether@aether-plugin` also deletes Aether's data directory. Add `--keep-data` to keep it. It leaves `aeth`, the command that `/aether:setup` wrote in a folder of your `PATH`; [Update and uninstall](../tutorials/update-and-uninstall.md) shows how to find it and remove it.

### Data

Aether keeps its data in `~/.claude/plugins/data/aether-aether-plugin/`. Set `AETHER_DATA_DIR` to use another directory. The default follows `CLAUDE_CONFIG_DIR` when that is set, and a session that loads the plugin with `--plugin-dir` uses `aether-inline` there instead. A run relaunched from the other install keeps its records in that install's directory, so the reports and `/spend` read both directories and count a record that is in both once. A writer, and the prune, touch only the directory of the install they run in.
- `usage/<session>/` holds the usage meter's files, kept for 30 days;
- `runs.jsonl` holds one record per finalized or abandoned run;
- the lane log is kept for 30 days;
- `spend/<id>.json`, in each install's data directory, holds a summary of that session's spend. The 30-day prune writes the summary before it deletes that session's usage files or lane log, and it does not delete the summary. What was archived is added to what the same id writes later if the session resumes;
- `delegates/` holds the delegate log, `delegates/log.jsonl`, and the files of each launch (briefs, results, patches, answers). The log is shared by every session and kept for 30 days of inactivity per session: before a session's lines are pruned, its `outcome` lines are archived in `spend/<id>.outcomes.jsonl`, and launch files older than 30 days are deleted too. `aether-report --spend` and `/spend` read `usage/`, `lanes/`, this delegate log and `spend/<id>.outcomes.jsonl` in every install's directory (`plugins/aether/lib/spend.js`); they do not read an older router journal. See [Delegates](delegates.md#the-log);
- `sessions/` marks the Aether sessions, kept for 30 days;
- `exams/` holds the Examiner's hidden exams, one folder per repository and feature, so uninstalling without `--keep-data` deletes them. `aether-exam recover` lists the tests a checkout's `.aether/exam/` holds with their index marks, read-only, so a hidden exam the Examiner left is never lost;
- `lanes/` also holds the dry marks (`lanes/marks/`) and the kept quota readings (`lanes/quota/`);
- continuity notes live in the project's Claude memory directory under `memory/continuity/` (one JSON file per session, recording the last assistant message, branch, commit, compaction summary, cuts and closures). Old notes not touched for 30 days and notes belonging to branches already merged into the main branch are pruned automatically on SessionStart; they are never kept in `MEMORY.md`.

A swarm run's final review is `deferred` until it runs. It runs when a launch ends with every unit of that launch merged, once, on the whole change. [The final review has not run](troubleshooting.md#the-final-review-has-not-run) says how that looks and how the review is run on what is already merged.

Project state lives in the repository itself under `.aether/` in its main checkout:
- `.aether/README.md` documents the `.aether/` directory layout and retention policies; `aether-session-start` writes and maintains it;
- `autonomy/`: the autonomy registry (`grants.json`) and run states (`run.json`, `diary.md`, `brief.md`);
- `pending.jsonl`: the owner's list of irreversible commands waiting for authorization;
- `runs/`: state directories for active and completed runs;
- `broken-runs/`: quarantined corrupted or interrupted runs;
- `worktrees/`: unit worktrees (`worktrees/<run>/<task>`), lane worktrees (`worktrees/lanes/`), and exam worktrees (`worktrees/exams/`). Git-ignored files do not count as changes and are removed with the worktree.
- `work/`: design seat rounds (`work/seats/`) and harness delegates (`work/delegates/`), kept for 7 days;
- `tmp/`: temporary briefs, packages and seat messages, kept for 24 hours;
- `exam/`: hidden acceptance exam while drafted by the Examiner.

Per-project cleaning and migration:
- **Per-project cleaning:** SessionStart cleans temporary and stale project items every 10 minutes, tracked by a timestamp stamp in the data directory (`clean` stamp). It removes temporary files in `.aether/tmp/` older than 24 hours and finished seats/delegates in `.aether/work/` older than 7 days, never touching uncommitted work; a registered worktree inside an expired folder of `.aether/work/` is removed only when it is clean (no uncommitted changes and no untracked files). While an autonomous run is open in the project, the cleaning leaves the `.aether/tmp/` folders alone (and leaves them alone too when the open runs cannot be read), but it still removes finished seats/delegates in `.aether/work/` older than 7 days; when it removes, the startup notice names what was removed, the first three paths and how many more. The cleaning also removes, in every registered worktree, the entries of `.aether/tmp/skill-review/` older than 24 hours, which an interrupted design can leave behind.
- **Migration:** Legacy folders from earlier releases (`.aether-tmp`, `.aether-exam`, and old `.aether/` folders like `.aether/lanes`, `.aether/exams`, `.aether/seats`, `.aether/delegates`) migrate automatically into `.aether/tmp/`, `.aether/exam/`, `.aether/worktrees/`, and `.aether/work/`. Migration is deferred when a live session is detected, when old-style session marks exist, or when any write occurred under the roots in the last 2 hours (`recent-writes`).

### Upgrading from 0.6

Version 0.6 ran from `aether-mode`, a fish function that loaded a copy installed by the retired 0.6 installer under `~/.local/share/aether-plugin/installed/`. Both are gone from the repository, and your installed 0.6 copy keeps working until you remove it.

- **Installing from your clone's path works, but is not a release:** `claude plugin marketplace add <clone>` loads the working tree in place. Every edit or branch switch changes Aether at the next session, and a path cannot be pinned to a tag.
- **A pinned copy from your clone, with no push:** once the release is merged and tagged locally (`claude plugin tag plugins/aether`), add to `~/.claude/settings.json`:

      "extraKnownMarketplaces": {
        "aether-plugin": {
          "source": { "source": "git", "url": "file:///path/to/aether-plugin", "ref": "aether--v0.7.0" }
        }
      }

  Start a `claude` session with network traffic on (`CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` unset), which clones it, then run:

      claude plugin install aether@aether-plugin --config lanes=true

  Move between releases by changing `ref`, as in [Update, pin, roll back and uninstall](#update-pin-roll-back-and-uninstall). Once the repository is pushed, the source may become `{ "source": "github", "repo": "DarkArty07/aether-plugin", "ref": "aether--v<version>" }`.
- **Meanwhile `aether-mode` keeps loading 0.6:** it passes `--plugin-dir`, which replaces the installed plugin for that session.
- **Your history stays in `~/.local/share/aether-plugin/`:** `runs.jsonl`, `usage/` and the lane log. Move them into `~/.claude/plugins/data/aether-aether-plugin/` to keep one history.
- **Removing the old copy is your call:** delete `~/.config/fish/functions/aether-mode.fish` and `~/.local/share/aether-plugin/installed/` when you no longer need them.
- **The advisor:** `aether-mode` turned it off for Aether sessions. If you configured an advisor, run `/advisor off`.

## Git hygiene

Once work reaches `main`, Aether tidies the git clutter its runs and delegates leave behind: linked worktrees and local branches that `main` already contains. The sweep is `aether-wt hygiene`. It runs by itself in a Lead session, at these moments:
- at the start of a Lead session, at most every 10 minutes;
- after a merge to `main` or a push;
- when `aether-delegate approve` merges a delegate, which removes that delegate's worktree and branch;
- by hand: `aether-wt hygiene [--dry-run] [--no-fetch]`. `--dry-run` removes and moves nothing (it still fetches; add `--no-fetch` to skip that).

**What it removes.** A linked worktree or a local branch whose commits the reference already contains, when all of these hold:
- The reference is `origin/main` when the repository has a remote, and the local main otherwise. With a remote, the sweep fetches first, with no prompts and a 15-second limit; if the fetch fails, it uses the last fetch and says so.
- The worktree is clean: no changes, no merge, rebase or cherry-pick half done, and not locked.
- Its ignored files are only regenerable ones: `node_modules`, `dist`, `build`, `coverage`, `.next`, `.turbo`, `.cache`, `__pycache__`, `.pytest_cache`, `.venv`, `target` and `.godot` (the import cache of the Godot editor) at any depth, the `tsconfig.json` and `.claude-plugin/types/` that Claude Code writes into `plugins/*/` when it loads a plugin with `--plugin-dir`, and a `.aether/` at the root of the worktree that is empty or holds only `tmp/` (Aether's scratch, such as the files a `/aether:design` round leaves).
- Nobody uses it: no live Aether session has it as its working directory, and no harness process runs in it.
- It is not new. A worktree or branch created less than 24 hours ago, with no commits of its own, stays.

A branch is removed with `git branch -d`. When git refuses only because the checkout is on another branch, the sweep removes it with `git update-ref -d` against the tip it checked, which does nothing if the branch has moved. The sweep never uses `-D` or `--force`.

**What it never touches.**
- The main checkout, `main`, and the protected names: `master`, `develop`, `dev`, `trunk`, `staging`, `production`, `prod`, `stable`, `gh-pages`, `release/*`, `hotfix/*`, and the target of `origin/HEAD`.
- A local branch whose remote branch of the same name exists. That pair follows the remote rule below.
- Unmerged work. The sweep names it once, the first time it sees that tip, and stays quiet until the tip changes.
- A worktree holding ignored files that are not regenerable, such as `.env`, a local database or a `.godot/export_credentials.cfg` (the keys and passwords of Godot's export presets, which the editor does not rebuild). It stays, and the line names the first such path.
- Worktrees under `.aether/`. The run's own cleaning removes those.

**Fast-forward of the main checkout.** After the fetch, the main checkout moves forward with `git merge --ff-only` only when it is on `main`, clean, with no operation half done, its `main` is strictly behind the reference, and no other session works in it. Otherwise it does not move, and the line says how far behind it is and why. This is the one pull-like step Aether takes in the main checkout.

**Remote branches.** A remote branch that is merged into the reference and is not protected is deleted with `git push origin --delete <branch>` only when a `push` grant covers the session (`aether-autonomy check push`). Otherwise the sweep lists it once, with that exact command. A remote branch counts as new, and stays, when its tip is on the first-parent line of the reference (it did not reach `main` through a merge commit) and its remote-tracking ref is less than 24 hours old: it may have been pushed just now to start work. A branch that reached `main` through a merge commit goes in the same sweep.

**The line.** Each sweep that has something to say prints one line in Spanish or English, like the other startup notices. Its shape is `Higiene de git: quité N worktree(s) y M rama(s) que main ya contiene; adelanté main X commit(s)`, followed, when it applies, by `; no toqué K sin fusionar: a, b, c (+n)`. At session start the line goes to the system message; otherwise it goes to the Lead's context. A sweep with nothing to say prints nothing.

**Not the `delete` class.** The guard's `delete` class covers deleting data, or files and branches outside the run's worktrees. Removing merged worktrees and branches with `git worktree remove` and `git branch -d` is git hygiene, and it is not `delete` (decision A150). The guard does not change: a `git branch -D` typed in Bash is still `delete`.

**Other harnesses.** The owner's rule for this lives in `~/.aether/memory/OWNER.md`, the shared file that Claude Code includes and other harnesses read (decision A147). Other harnesses follow the same rule with the same git commands. The automatic sweep runs only in Aether Lead sessions; a session without the Lead does nothing, with no fetch, no mark and no line.
