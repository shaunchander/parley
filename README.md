![parley](preview.png)

<h1 align="center">💬 parley</h1>
<p align="center">Chat with your coding agents in Herdr.<br/>Same agent, same session, just easier to read.</p>

Coding agents are great, but reading long replies in a terminal isn't. parley gives Claude Code and Codex a proper chat window inside [Herdr](https://herdr.dev). Want the terminal back? Click a button and pick up right where you left off.

- ✅ just type `claude` or `codex` like you always do
- ✅ easy-to-read replies, with tables, code blocks, and checklists
- ✅ switch between chat and terminal without losing your place
- ✅ type `/` (or `$` in Codex) to browse commands and skills
- ✅ get a nudge when your agent finishes or needs you
- ✅ can be set up to work with other agents too

## Getting started

You'll need a Mac with the [Herdr](https://herdr.dev) app and [Node](https://nodejs.org) 22 or newer. You should also be signed in to Claude Code or Codex already.

First, grab parley and add it to Herdr (the install is about 800 MB, since it includes the agents):
```bash
git clone https://github.com/shaunchander/parley.git ~/parley
cd ~/parley/mods/parley && npm ci
ln -s ~/parley/mods/parley ~/.config/herdr-app/mods/parley
ln -s ~/parley/mods/parley-header ~/.config/herdr-app/mods/parley-header
```

Now open Herdr's command palette, pick **Parley: new agent chat**, and choose your agent.

🎉 You're now chatting with your agent!

### Make it feel at home

These two are optional, but they're the best part.

**Open a chat by typing `claude` or `codex`.** Add this line to the end of your `~/.zshrc`, then open a new pane:
```bash
source ~/parley/mods/parley/parley.zsh
```

**Get a Chat button on your panes**, so you can come back from the terminal. In your Herdr layout (they live in `~/.config/herdr-app/layouts`), change the pane header from `"pane"` to `"parley-header"`:
```json
"header": { "content": { "mod": "parley-header" } }
```

Using one of Herdr's built-in layouts? Make your own copy of it first, then edit that.

## 📘 Documentation

### Switching between chat and terminal

Click **Terminal** in the chat to go to the agent's normal terminal view. Click **Chat** at the top of the pane to come back. It's the same conversation either way.

Wait for your agent to finish its turn before switching. The output of commands like `/context` doesn't come along, but your messages and replies do.

### Using commands

Type `/` at the start of a message to see what your agent can do. In Codex, type `$` anywhere to find your skills.

| Key | Action |
|-----|--------|
| `↑` / `↓` | Move through the list |
| `Enter` / `Tab` | Pick a command |
| `Esc` | Close the list |

### Opening a new project

The first time you use a folder, parley opens the agent's normal terminal view so it can ask if you trust the folder. Say yes, then click **Chat**.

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
"my-agent": { "acp": ["my-agent", "--acp"] }
```

It'll show up in **Parley: new agent chat**. Only Claude Code and Codex have been tested so far, so your mileage may vary! [CONTRIBUTING.md](CONTRIBUTING.md) covers the other options.

**parley doesn't know how to ask other agents if you trust a folder**, so check that yours does.

## 🔒 Good to know

- **Your agent may approve things for you.** Unless you've changed its settings, Codex reviews most of its own requests in parley, and Claude Code may start in auto mode.
- **Permission prompts are a helping hand, not a lock.** An agent that can already run commands on your computer could get around them. Every answer is noted in the chat, but an agent like that could hide the note too.
- **parley only keeps a chat while it's open.** Close it and parley's copy is deleted (after a crash, that happens the next time you open one). Your agent keeps its own history, same as always.
- **parley uses the account you're already signed in with.** It never sees your password, and your messages only go where your agent sends them. Check that your plan allows using it with other apps.

## 🛟 Troubleshooting

- **`claude` still opens the terminal version.** Open a new pane first. If you have your own `claude` alias, parley leaves it alone, so remove the alias to use parley.
- **"Cannot find package" when a chat opens.** Run `npm ci` in `~/parley/mods/parley`.
- **There's no Chat button.** Check that the layout you edited is the one Herdr is using. The button only shows up in panes that parley started.

## ⬆️ Updating

```bash
cd ~/parley && git pull && cd mods/parley && npm ci
```

Then restart Herdr.

## 👋 Uninstalling

1. Change `"parley-header"` back to `"pane"` in your Herdr layout.
2. Remove the parley line from your `~/.zshrc`.
3. Delete the links and the folders:
```bash
rm ~/.config/herdr-app/mods/parley ~/.config/herdr-app/mods/parley-header
rm -rf ~/parley ~/.local/state/parley
```

## 📄 License

[Apache 2.0](LICENSE). The pane header is a modified copy of [Herdr](https://herdr.dev)'s own.
