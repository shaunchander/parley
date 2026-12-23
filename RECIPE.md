# parley

A coding agent's session as a chat instead of a terminal: readable replies, tool calls you can open, permission requests as cards, and a button to go to the agent's own terminal interface and back on the same session. It works with Claude Code, Codex, OpenCode and Antigravity over the Agent Client Protocol (ACP), and can be given others.

![parley](preview.png)

**Before adding it:** this is more than a mod folder. It runs Node programs and the agents themselves, needs `npm ci` in `mods/parley` (about 85 MB, from the npm registry; it runs the `claude` and `codex` already installed), and reads and writes `~/.local/state/parley`. To check that a folder is trusted it reads `~/.claude.json` or `~/.codex/config.toml`, and to follow a session it reads file names in `~/.claude`. `node mods/parley/setup.mjs` does the install and asks which agents should open as a chat when their name is typed; `setup.mjs remove` undoes it. Two parts are optional and need the person's say: its lines in `~/.zshrc`, and `parley-header` in place of `pane` in their layout. Keep the folder names: `parley.mjs` opens the mod by the name `parley`.

## What you see

- **Picker** (420px dialog, "Parley: open a chat" in the palette): "Back to chat" when the focused pane is a parley terminal, "New agent chat" at 14px semibold, one pill button per installed agent, and "Opens a tab in this space" at 12px.
- **Thread:** one column, at most 860px wide, centered, 12px between rows, on `canvas`.
  - The person's messages: right-aligned bubbles, `solid`, radius 14, at most 600px wide.
  - Replies: Markdown at 14px with a 22px line height. Images are shown as links.
  - Tool calls and thinking: 30px bordered lines, radius 10, with a 7px status dot, the title, and Show or Hide.
  - Notes, such as "Stopped" or "Allow once: Write proof.txt": 12.5px in `dim`.
- **Permission card**, above the composer with a `blocked` border: the title, the full input and diff in a mono box that scrolls at 190px, and one button per option the agent offers.
- **Composer:** a `surface` box, radius 14, with the agent's 20px icon on the left of the text. Below it: a status dot, "Claude Code idle · 4% context", then Terminal, Stop (during a turn) and Send.
- **Command list:** hangs above the composer without moving the thread, at most 290px tall, 30px rows, name in mono and description in `dim`.
- **Pane header** (`parley-header`): Herdr's stock header with a 20px Chat pill, only on terminals running a parley session.

## How it behaves

- **working:** the dot takes `working`, and Stop appears. Messages sent now are queued and counted.
- **blocked:** the dot takes `blocked` and the card shows. Its buttons ignore presses for the first 600 ms, so a second click can't answer a new request.
- **done, idle:** the dot goes quiet. If the chat isn't focused, it posts a notice that focuses it when clicked.
- **Terminal** ends the chat's agent and resumes the session in the agent's TUI, in the same pane. **Chat** does the reverse. Either waits for the turn to finish and says so.
- A folder the person hasn't trusted opens in the TUI first, so the agent can ask. For agents other than Claude Code and Codex, parley asks in the terminal, once per folder.
- **Ctrl+C** stops the turn, else clears the message, else ends the chat and gives the shell back in the same pane. A second press during a turn leaves at once.
- Closing the chat ends the agent and its shell, and deletes parley's copy of the conversation.
- Typing a sign the agent's commands start with (`/`, or Codex's `$`) opens the list. Up, Down, Enter, Tab and Escape work in it.
- Nothing animates, except the stock header's spinner.

## Built from

- `mods/parley` (place none): `main.js` is the picker without props, and the chat with `{ agent, dir, launcher }`. `commands.js` filters the command list.
- `mods/parley/parley.mjs`, run by `node` in the pane: owns the session and switches sides. `bridge.mjs` holds the ACP connection. `agents.json` lists the agents.
- `mods/parley-header`: `props().pane`; finds sessions through the terminal's `parley` label.
- From `herdr`: `knownAgents` (names and icons), `watchFolder`, `readTextFile`, `writeTextFile`, `notify`, `panes`, `terminals`, `theme`, `appHome`, `run`, `exec("open")` for links.
- Commands: `tab.new`, `pane.split`, `pane.focus`, `pane.close`, `pane.rename`, `pane.swap`, `terminal.park`, `terminal.keep`, `mod.open`; `hc label` and `hc kill`.
- Status is reported with OSC 7501.
- npm: `@agentclientprotocol/sdk`, `claude-agent-acp` and `codex-acp`, pinned.

## Watch out

- A mod can't hold a process's stdin open, so the ACP connection needs its own process, and the two talk through files. Keep those files out of `mods/`: a file saved there reloads the mod.
- Both adapters skip the agent's "do you trust this folder?" prompt, and a repo's settings can run code. Check the agent's own record before opening a chat.
- An agent with shell access can write the answer to its own request. The card is not a security boundary.
- Start Codex's TUI with `--no-daemon`, or its daemon keeps the session and the chat can't reopen it.
- `terminal.keep` can finish later. Close the chat's pane only once the terminal has its place back.
- `herdr-app ls` doesn't list mod panes. Swapping a pane with itself is the harmless way to ask if one exists.
- A Textarea binds Enter, arrows, Tab and Escape itself. The list needs its own bindings on `ParleyList > Input`.
- `readTextFile` stops at 1 MiB: the state file keeps 200 rows and cuts long text.
- While a chat is up its terminal is parked, so the sidebar doesn't list the agent.
- Only run on macOS with zsh.

## Done when

- The palette entry opens the picker, and picking an agent opens a chat in a new tab.
- A reply with a table and a code block is drawn as both.
- Terminal, then Chat, shows the same conversation, in the same place among the tab's other panes.
- Closing the chat leaves no `bridge.mjs` running and nothing in `~/.local/state/parley`.
- In a folder the agent has never seen, its trust prompt comes before any chat.
- `npm test` passes in `mods/parley`.
