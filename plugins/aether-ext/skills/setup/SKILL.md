---
description: Installs the aeth-ext command, which starts Aether mode with another model for the Lead's main thread, and shows the owner the variables to set. Owner only.
name: setup
disable-model-invocation: true
---

# Setup of aeth-ext

Use this when the owner asks to install or set up `aeth-ext`. The bin writes one small stub named `aeth-ext` into a folder of the PATH. The stub starts the launcher of the newest installed aether-ext release. The bin edits no shell startup file, and this skill does not either.

`aeth-ext` needs `aeth` or `aether-lead` on the PATH. The launcher of the Aether mode is one of them.

## Steps

1. When the owner wants to see first, run `node "${CLAUDE_PLUGIN_ROOT}/bin/aeth-ext-setup" --check`. It writes nothing and prints the JSON that the install would give.
2. To install, run `node "${CLAUDE_PLUGIN_ROOT}/bin/aeth-ext-setup"`. With `--dir <dir>` it writes into that folder instead of `~/.local/bin`.
3. Read the JSON object it prints: `path`, `dir`, `onPath`, `shellHint`, `replaced`, `launcher` and `launcherVersion`.
4. If the command exits with code 3, the file that is there is not a stub of this command. Nothing was written. Tell the owner the path it names and ask for another folder with `--dir`. Never remove or overwrite that file.
5. If `launcher` is null, the aether-ext plugin has no installed release yet. Tell the owner to install it with `/plugin install aether-ext` and to run this setup again.

## The final screen

Write the final screen in the owner's language, in short lines:

- where `aeth-ext` was installed (`path`), and whether it replaced an earlier stub of this command;
- when `onPath` is false, the `shellHint` text, which has one line for each shell: bash and zsh, and fish;
- the variables to set, in the owner's shell:
  - `AETH_EXT_URL`: the Messages URL of the endpoint, which ends in `/v1/messages`;
  - `AETH_EXT_MODEL`: the model name the endpoint serves;
  - `AETH_EXT_KEY`: the endpoint's key, optional;
  - `AETH_EXT_CTX`: fallback window in tokens for the starting model. Without a declared or configured window, `gpt-6.3-astra` advertises 872000 (catalog figure 272000 for summary sizing); other models use 200000. Automatic compaction starts at 400000 tokens or the model's declared window, whichever is smaller.
- In bash and zsh: `export AETH_EXT_URL=...`. In fish: `set -Ux AETH_EXT_URL ...`, and the same for each variable.

Do not write these variables to any file, and do not ask the owner to paste the key into the chat. Tell the owner the key stays in the environment only.
