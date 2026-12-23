# Contributing to parley

## How it fits together

Everything is in `mods/`, so Herdr can use the folders as they are.

- `parley/parley.mjs` runs in the pane and owns one session. It shows it as a chat, with its own terminal parked out of sight, or as the agent's own TUI. Each switch ends one side and resumes the same session on the other.
- `parley/bridge.mjs` holds the ACP connection, because a mod can't keep a process's stdin open. It writes `state.json` for the mod to draw and reads commands from `in/` beside it.
- `parley/main.js` is the picker and the chat. `parley/commands.js` has the parts that need no window: what the `/` list shows, what the working line says, and how a reply splits into prose and code. Herdr's own code view does the coloring; it has no TypeScript, so that borrows C#'s rules.
- `parley/setup.mjs` (run by `setup`) adds Parley and takes it out again. It writes one link and one marked block in `.zshrc`; anything new it changes, `remove` must undo.
- `parley/parley.zsh` makes a plain `claude` in a Herdr pane open as a chat, for the agents in `PARLEY_AGENTS`.
- `parley-header/` is Herdr's own pane header plus the Chat button. It uses the icons of the stock `pane` and `workspace-chrome` mods.

An open session's files are in `~/.local/state/parley` (or `$XDG_STATE_HOME/parley`). They can't be under `mods/`, because Herdr reloads a mod whenever a file in it changes.

## Adding an agent

One line in `parley/agents.json`, keyed by the name Herdr knows the agent by, so its name and icon come along. Keep it on one line: `parley.zsh` reads the file with `sed`.

- `acp`: the command that speaks ACP over stdio, or the folder name of an `@agentclientprotocol` package.
- `own` (optional, needs `tui`): the variable that tells the adapter which copy of the agent to run. Parley sets it to the installed one, and `.npmrc` keeps npm from downloading the copy the adapter would use.
- `tui` (optional): the command for its own interface. It's used in folders that can't have a chat, and lets `parley.zsh` wrap the agent's name.
- `resume` (optional, needs `tui`): the same, for session `{id}`. Without it there's no **Terminal** button, since switching would lose the conversation.
- `app` (optional): the name its status is reported under in Herdr.

ACP can't say whether the person trusts a folder, or which session a TUI has moved to. Claude Code and Codex have code for both in `HARNESS` in `parley.mjs`. Without an entry there, Parley asks about the folder itself and remembers a yes in its state folder, and a conversation started in its TUI can't move to the chat.

parley doesn't handle ACP sign-in, images, model pickers, or agent questions other than permissions.

## Running it from a clone

```bash
cd mods/parley
npm ci
npm test                    # stand-ins for Herdr and the agents; needs no account
node test/live.mjs codex    # or claude: a real agent, on your own account
herdr-app check .           # and ../parley-header
```

Herdr doesn't notice edits through a symlink. Adding or removing any link in `~/.config/herdr-app/mods` makes it reload.
