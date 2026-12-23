[![Typing claude in Herdr opens a chat, Claude answers with colorful code, and a button switches to the terminal and back](assets/demo.webp)](assets/demo.mp4)

<h1 align="center">💬 parley</h1>
<p align="center">Chat with your coding agents in Herdr.<br/>Same agent, same session, just easier to read.</p>

Coding agents are great, but reading long replies in a terminal isn't. parley gives Claude Code, Codex, OpenCode, and Antigravity a proper chat window inside [Herdr](https://herdr.dev). Want the terminal back? Click a button and pick up right where you left off.

- ✅ just type `claude`, `codex`, `opencode`, or `agy` like you always do
- ✅ pick which agents use it, and leave the rest alone
- ✅ easy-to-read replies, with tables, colorful code, and checklists
- ✅ watch replies as they're written, and see what your agent is up to
- ✅ switch between chat and terminal without losing your place
- ✅ type `/` (or `$` in Codex) to browse commands and skills
- ✅ get a nudge when your agent finishes or needs you
- ✅ one command to add, one command to remove

## Getting started

You'll need a Mac with the [Herdr](https://herdr.dev) app and [Node](https://nodejs.org) 22 or newer. You should also have your agent installed and be signed in to it.

```bash
git clone https://github.com/shaunchander/parley.git ~/parley
~/parley/setup
```

It asks which agents you want to open as a chat, then sets everything up (the install is about 28 MB, and it uses the agents you already have). Open a new pane in Herdr and type `claude`, or whichever you picked.

🎉 You're now chatting with your agent!

### Or let your agent do it

Paste this into Claude Code, Codex, or whichever agent you use:

```text
Install parley for me. It's a mod for the Herdr app on Mac that shows coding agents as a chat: https://github.com/shaunchander/parley

1. Check that I'm on a Mac, that `node --version` is 22 or newer, and that ~/.config/herdr-app exists. If something is missing, tell me what to install and stop.
2. Check which of these commands I have: claude, codex, opencode, agy. Ask me which ones should open as a chat, and wait for my answer.
3. Tell me what setup will change: it links parley into ~/.config/herdr-app/mods, adds a marked block to the end of ~/.zshrc, and installs about 28 MB into ~/parley. Ask if that's OK before going on.
4. Run `git clone https://github.com/shaunchander/parley.git ~/parley`. If ~/parley already exists, don't delete or overwrite it. Ask me what to do.
5. Run `~/parley/setup` followed by the names I picked, for example `~/parley/setup claude codex`. It can take a few minutes, so give it time.
6. Check that ~/.config/herdr-app/mods/parley links to ~/parley/mods/parley, and that ~/.zshrc has the "# >>> parley >>>" block.
7. Tell me to open a new pane in Herdr, go to a project folder, and type the agent's name. Also tell me that `~/parley/setup remove` undoes it.

Don't use sudo, and don't edit my Herdr layout or any agent's settings. If a step fails, show me the error instead of working around it.
```

### What does it change?

Two small things. Your agents and their settings aren't touched.

**1. A link in Herdr's `mods` folder**, so Herdr can find parley.

**2. A few lines at the end of your `~/.zshrc`**, listing the agents you picked:
```bash
# >>> parley >>>
PARLEY_AGENTS="claude codex"
source '/Users/you/parley/mods/parley/parley.zsh'
# <<< parley <<<
```

### So what happens when I type `claude`?

Those lines give your shell its own small `claude` command, which runs before the real one (same for `codex` and any others you picked). The real program isn't replaced or changed. Here's what it does:

1. **It checks where you are.** If you're in a Herdr pane and typed just `claude`, it starts parley. Anywhere else, or with anything after the name, it runs the real `claude` as usual.
2. **parley starts your agent in the background** and opens the chat in place of that pane. In a folder you haven't trusted yet, you'll see the terminal version first, so you can be asked about it.
3. **Click Terminal** and parley stops the background agent, brings your pane back, and opens the same session in the real `claude`. **Chat** does the reverse.
4. **Close the chat** and the agent stops, and so does parley. Press Ctrl+C instead if you want your shell back in the same pane.

Want to read it for yourself? It's all in [`parley.zsh`](mods/parley/parley.zsh), and it's only a few lines long.

Changed your mind? Run `~/parley/setup` again to pick different agents, or [take it all out](#-uninstalling) with one command.

## 📘 Documentation

### Switching between chat and terminal

Click **Terminal** in the chat to go to the agent's normal terminal view. To come back, open Herdr's command palette and pick **Parley: open a chat**, then **Back to chat**. It's the same conversation either way.

Wait for your agent to finish its turn before switching. The output of commands like `/context` doesn't come along, but your messages and replies do.

If you start a brand new conversation in the terminal view, only Claude Code and Codex can bring it back to the chat.

**Want a Chat button on your panes instead?** Add the second mod:
```bash
ln -s ~/parley/mods/parley-header ~/.config/herdr-app/mods/parley-header
```
Then, in your Herdr layout (they live in `~/.config/herdr-app/layouts`), change the pane header from `"pane"` to `"parley-header"`:
```json
"header": { "content": { "mod": "parley-header" } }
```
Using one of Herdr's built-in layouts? Make your own copy of it first, then edit that.

### Leaving a chat

Press `Ctrl+C`, just like in the terminal. It stops your agent if it's working, clears your message if you've typed one, and otherwise takes you back to where you started. Agent stuck? Press it twice.

You'll also get the command to pick that conversation up again later.

### Using commands

Type `/` at the start of a message to see what your agent can do. In Codex, type `$` anywhere to find your skills.

| Key | Action |
|-----|--------|
| `↑` / `↓` | Move through the list |
| `Enter` / `Tab` | Pick a command |
| `Esc` | Close the list |

### Opening a new project

The first time you use a folder, you'll be asked if you trust it. Claude Code and Codex ask in their normal terminal view, so say yes there and then come back to the chat. For other agents, parley asks you itself.

This matters because a project can come with settings that run code on your computer. Only say yes to projects you trust!

### Skipping parley

Want the plain terminal version? Put `command` in front:
```bash
command claude
```

You'll also get the plain version if you add anything after the name, like `claude --resume`, or if you're in a folder that holds parley's own files, like your home folder.

### Adding another agent

parley can talk to agents that support the [Agent Client Protocol](https://agentclientprotocol.com). Add a line to `mods/parley/agents.json` with the command that starts yours:
```json
"my-agent": { "acp": ["my-agent", "--acp"], "tui": ["my-agent"] }
```

Then run `~/parley/setup` again. Only Claude Code, Codex, OpenCode, and Antigravity have been tested so far, so your mileage may vary! [CONTRIBUTING.md](CONTRIBUTING.md) covers the other options.

## 🔒 Good to know

- **Your agent may approve things for you.** Unless you've changed its settings, Codex reviews most of its own requests in parley, Claude Code may start in auto mode, and OpenCode allows most things by default.
- **Permission prompts are a helping hand, not a lock.** An agent that can already run commands on your computer could get around them. Every answer is noted in the chat, but an agent like that could hide the note too.
- **parley only keeps a chat while it's open.** Close it and parley's copy is deleted (after a crash, that happens the next time you open one). Your agent keeps its own history, same as always.
- **parley uses the account you're already signed in with.** It never sees your password, and your messages only go where your agent sends them. Check that your plan allows using it with other apps.

## 🛟 Troubleshooting

- **`claude` still opens the terminal version.** Open a new pane first. If you have your own `claude` alias, parley leaves it alone, so remove the alias to use parley.
- **"A chat needs … or newer."** parley runs your own copy of Claude Code or Codex, and it's a bit old. Update it and try again.
- **"Cannot find package" when a chat opens.** Run `npm ci` in `~/parley/mods/parley`.
- **There's no Chat button.** It's an [optional extra](#switching-between-chat-and-terminal). If you added it, check that the layout you edited is the one Herdr is using. The button only shows up in panes that parley started.

## ⬆️ Updating

```bash
cd ~/parley && git pull && cd mods/parley && npm ci
```

Then restart Herdr.

## 👋 Uninstalling

Close your open chats, then:
```bash
~/parley/setup remove
rm -rf ~/parley
```

That undoes everything parley added. Your agents keep all their own conversations.

## 📄 License

[Apache 2.0](LICENSE). The pane header is a modified copy of [Herdr](https://herdr.dev)'s own.
