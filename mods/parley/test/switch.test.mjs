// The launcher, against stand-ins for Herdr, hc and an agent's TUI.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const here = import.meta.dirname;
async function open(t, { agent = "claude", trust = true, env = {}, cwd: at, setup, answer } = {}) {
  const top = realpathSync(mkdtempSync(join(tmpdir(), "parley-sw-"))), p = (...x) => join(top, ...x);
  for (const d of ["bin", "home", "mods", "mods/parley", "work", "state", "fake"]) mkdirSync(p(d));
  for (const f of ["parley.mjs", "bridge.mjs"]) cpSync(join(here, "..", f), p("mods/parley", f));
  symlinkSync(join(here, "../node_modules"), p("mods/parley/node_modules"));
  cpSync(join(here, "fake-agent.mjs"), p("mods/parley/fake-agent.mjs"));
  for (const f of ["herdr-app", "hc", "fake-tui"]) cpSync(join(here, f), p("bin", f));
  const spec = { acp: [process.execPath, p("mods/parley/fake-agent.mjs")], tui: ["fake-tui", "new"], resume: ["fake-tui", "resume", "{id}"] };
  writeFileSync(p("mods/parley/agents.json"), JSON.stringify({ claude: spec, codex: spec, other: spec }));
  writeFileSync(p("herdr.json"), JSON.stringify({ terminal: "term0", chat: null, n: 0 })); writeFileSync(p("log"), "");
  const cwd = at ? p(at) : p("work");
  if (trust) { mkdirSync(p("state/parley")); writeFileSync(p("state/parley/trusted.json"), JSON.stringify({ other: [cwd] })); }
  if (trust) writeFileSync(p("home/.claude.json"), JSON.stringify({ projects: { [cwd]: { hasTrustDialogAccepted: true } } }));
  setup?.(p);
  const run = spawn(process.execPath, [p("mods/parley/parley.mjs"), agent], { cwd, stdio: ["pipe", "ignore", "pipe"], env: { ...process.env, CLAUDE_CONFIG_DIR: "", CODEX_HOME: "", HOME: p("home"), XDG_STATE_HOME: p("state"), HC_TERMINAL_ID: "t1", FAKE: top, PATH: `${p("bin")}:${process.env.PATH}`, ...env } });
  run.stdin.end(answer ?? "");
  let err = ""; run.stderr.on("data", (d) => { err += d; });
  const exit = new Promise((r) => run.on("exit", r));
  t.after(async () => { run.kill(); await Promise.race([exit, new Promise((r) => setTimeout(r, 5000))]); rmSync(top, { recursive: true, force: true }); });
  const json = (f) => { try { return JSON.parse(readFileSync(f, "utf8")); } catch { return null; } };
  const dir = () => { const d = readdirSync(p("state/parley")).find((n) => n !== "trusted.json"); return d && p("state/parley", d); };
  const launcher = () => { try { return json(join(dir(), "launcher.json")); } catch { return null; } };
  const herdr = () => json(p("herdr.json")), log = () => readFileSync(p("log"), "utf8").split("\n").filter(Boolean);
  const state = () => { try { return json(join(dir(), String(launcher().run), "state.json")); } catch { return null; } };
  async function until(ok, ms = 12_000) {
    for (const end = Date.now() + ms; ; await new Promise((r) => setTimeout(r, 40))) {
      let v; try { v = ok(); } catch {}
      if (v) return v;
      if (Date.now() > end) throw new Error(`never happened: ${ok}\n${JSON.stringify(launcher())}\n${log().join("\n")}\n${err}`);
    }
  }
  let n = 0;
  const put = (c) => writeFileSync(join(dir(), String(launcher().run), "in", `${Date.now()}-${n++}.json`), JSON.stringify(c));
  const back = () => writeFileSync(join(dir(), "ask", `${Date.now()}.json`), JSON.stringify({ do: "swap", run: launcher().run }));
  const chat = () => until(() => launcher()?.side === "chat" && state()?.status === "idle" && !herdr().terminal);
  const tui = (args) => until(() => launcher()?.side === "terminal" && log().at(-1) === `tui ${args}`);
  const say = async (text) => { put({ do: "send", text }); await until(() => state().status === "idle" && state().spoken && state().rows.length > 1); };
  return { p, put, back, chat, tui, say, until, launcher, herdr, log, state, exit, dir, err: () => err };
}
const quiet = (s) => !s.log().some((l) => l.startsWith("hc kill"));

test("chat, terminal, and chat again on one session", async (t) => {
  const s = await open(t);
  await s.chat(); await s.say("Many");
  s.put({ do: "swap" });
  await s.tui("resume s1");
  assert(s.herdr().terminal && !s.herdr().chat);
  s.back(); await s.chat();
  assert.equal(s.state().sessionId, "s1");
  assert(quiet(s));
});

test("a conversation started in the terminal comes to the chat", async (t) => {
  const s = await open(t, { env: { TUI_SESSION: "fresh" } });
  await s.chat(); s.put({ do: "swap" });
  await s.tui("new"); s.back(); await s.chat();
  assert.equal(s.state().sessionId, "fresh");
});

for (const agent of ["claude", "codex"]) test(`${agent}: a folder the person hasn't trusted opens in the terminal, and stays there`, async (t) => {
  const s = await open(t, { agent, trust: false, setup: (p) => execFileSync("git", ["init", "-q", p("work")]) });
  await s.tui("new"); s.back();
  await s.until(() => s.launcher().note?.includes("trust"));
  assert.equal(s.launcher().side, "terminal");
  assert(!s.log().includes("pane.split"));
});

test("codex: trust is read from its config, for the folder or its repo", async (t) => {
  const s = await open(t, { agent: "codex", trust: false, setup: (p) => execFileSync("git", ["init", "-q", p()]) }); // the work folder is inside this repo
  await s.tui("new");
  mkdirSync(s.p("home/.codex"));
  writeFileSync(s.p("home/.codex/config.toml"), `[projects."/elsewhere"]\ntrust_level = "trusted"\n`);
  s.back(); await s.until(() => s.launcher().note);
  writeFileSync(s.p("home/.codex/config.toml"), `model = "x"\n[projects."/elsewhere"]\ntrust_level = "untrusted"\n\n[projects."${s.p()}"]\ntrust_level = "trusted"\n`);
  s.back(); await s.chat();
});

test("codex: a folder it never asks about opens as a chat", async (t) => {
  const s = await open(t, { agent: "codex", trust: false });
  await s.chat();
});

const trustMain = (p) => { mkdirSync(p("home/.codex")); writeFileSync(p("home/.codex/config.toml"), `[projects."${p("main")}"]\ntrust_level = "trusted"\n`); };
const repo = (p) => {
  const git = (...a) => execFileSync("git", ["-C", p("main"), "-c", "user.name=t", "-c", "user.email=t@t", ...a]);
  mkdirSync(p("main")); git("init", "-q"); git("commit", "-q", "--allow-empty", "-m", "x");
  rmSync(p("work"), { recursive: true }); git("worktree", "add", "-q", p("work"));
  trustMain(p);
};
test("codex: a worktree of a trusted repo opens as a chat", async (t) => {
  const s = await open(t, { agent: "codex", trust: false, setup: repo });
  await s.chat();
});

test("codex: a folder that only claims to be a trusted repo's worktree doesn't", async (t) => {
  const s = await open(t, { agent: "codex", trust: false, cwd: "fake", setup: (p) => { repo(p); mkdirSync(p("fake"), { recursive: true }); cpSync(p("work/.git"), p("fake/.git")); } });
  await s.tui("new");
  assert(!s.log().includes("pane.split"));
});

test("codex: a folder whose .git names a trusted repo doesn't borrow its trust", async (t) => {
  const s = await open(t, { agent: "codex", trust: false, cwd: "fake", setup: (p) => { repo(p); writeFileSync(p("fake/.git"), `gitdir: ${p("main/.git")}\n`); } });
  await s.tui("new");
  assert(!s.log().includes("pane.split"));
});

test("codex: a repo whose git config names a trusted folder above it doesn't borrow its trust", async (t) => {
  const s = await open(t, { agent: "codex", trust: false, cwd: "main/sub", setup: (p) => {
    mkdirSync(p("main/sub"), { recursive: true }); trustMain(p);
    execFileSync("git", ["init", "-q", p("main/sub")]); execFileSync("git", ["-C", p("main/sub"), "config", "core.worktree", p("main")]);
  } });
  await s.tui("new");
  assert(!s.log().includes("pane.split"));
});

test("codex: a folder that brings its own worktree records doesn't borrow a repo's trust", async (t) => {
  const s = await open(t, { agent: "codex", trust: false, cwd: "fake", setup: (p) => {
    repo(p); mkdirSync(p("fake/meta"));
    for (const [f, text] of [[".git", "gitdir: meta"], ["meta/HEAD", "ref: refs/heads/x"], ["meta/commondir", p("main/.git")], ["meta/gitdir", ".git"]]) writeFileSync(p("fake", f), `${text}\n`);
  } });
  await s.tui("new");
  assert(!s.log().includes("pane.split"));
});

test("codex: a folder posing as a git dir inside a trusted one doesn't borrow its trust", async (t) => {
  const s = await open(t, { agent: "codex", trust: false, cwd: "main/proj/app", setup: (p) => {
    for (const d of ["app", "objects", "refs", "worktrees/x"]) mkdirSync(p("main/proj", d), { recursive: true });
    trustMain(p);
    for (const [f, text] of [["HEAD", "ref: refs/heads/x"], ["worktrees/x/HEAD", "ref: refs/heads/x"], ["worktrees/x/commondir", "../.."], ["worktrees/x/gitdir", ".git"], ["app/.git", "gitdir: ../worktrees/x"]]) writeFileSync(p("main/proj", f), `${text}\n`);
  } });
  await s.tui("new");
  assert(!s.log().includes("pane.split"));
});

test("an agent Parley can't follow isn't switched into an empty chat", async (t) => {
  const s = await open(t, { agent: "other" });
  await s.chat(); s.put({ do: "swap" });
  await s.tui("new"); s.back();
  await s.until(() => s.launcher().note?.includes("can't find"));
  assert.equal(s.launcher().side, "terminal");
});

test("an agent that can't reopen sessions isn't switched back", async (t) => {
  const s = await open(t, { env: { FAKE_NO_LOAD: "1" } });
  await s.chat(); await s.say("Hello"); s.put({ do: "swap" });
  await s.tui("resume s1"); s.back();
  await s.until(() => s.launcher().note?.includes("reopen"));
});

test("a Herdr error doesn't end the person's terminal", async (t) => {
  const s = await open(t);
  await s.chat(); await s.say("Hello");
  writeFileSync(s.p("herdr.json"), JSON.stringify({ ...s.herdr(), fail: { "terminal.keep": 1 } }));
  s.put({ do: "swap" });
  await s.tui("resume s1");
  assert(quiet(s));
});

for (const busy of [false, true]) test(`Ctrl+C gives the shell back in its pane${busy ? ", even mid-turn" : ""}`, async (t) => {
  const s = await open(t);
  await s.chat(); await s.say("Hello");
  if (busy) { s.put({ do: "send", text: "Count" }); await s.until(() => s.state().status === "working"); }
  s.put({ do: "quit" });
  assert.equal(await s.exit, 0);
  assert(s.herdr().terminal && !s.herdr().chat && quiet(s));
  assert(!s.log().some((l) => l.startsWith("tui")));
  assert.match(s.err(), /pick this up again with: fake-tui resume s1/);
});

test("a chat pane that won't close doesn't hold the terminal back", async (t) => {
  const s = await open(t);
  await s.chat(); await s.say("Hello");
  writeFileSync(s.p("herdr.json"), JSON.stringify({ ...s.herdr(), fail: { "pane.close": 99 } }));
  s.put({ do: "swap" });
  await s.tui("resume s1");
  assert.equal(s.log().filter((l) => l === "terminal.keep").length, 1);
  assert(quiet(s));
});

test("the chat only closes once the terminal is back", async (t) => {
  const s = await open(t);
  await s.chat(); await s.say("Hello");
  writeFileSync(s.p("herdr.json"), JSON.stringify({ ...s.herdr(), late: 900 }));
  s.put({ do: "swap" });
  await s.tui("resume s1");
  assert(!s.log().includes("LOST THE TAB"));
});

test("a chat that can't start says why, and gives the terminal back", async (t) => {
  const s = await open(t, { setup: (p) => rmSync(p("mods/parley/node_modules")) });
  await s.exit;
  assert.match(s.err(), /Cannot find package '@agentclientprotocol/);
  assert(s.herdr().terminal && quiet(s));
});

test("cleanup deletes only what a dead session left", async (t) => {
  const old = new Date(Date.now() - 3_600_000), kept = [`claude-live-${process.pid}`, "my notes", "claude-new-3"];
  const s = await open(t, { setup: (p) => {
    for (const [name, pid] of [["claude-dead-1", 999_999_999], [kept[0], process.pid], [kept[1], null], [kept[2], 999_999_999]]) {
      const d = p("state/parley", name); mkdirSync(d, { recursive: true });
      if (pid) writeFileSync(join(d, "launcher.json"), JSON.stringify({ pid }));
      if (name !== kept[2]) utimesSync(d, old, old);
    }
  } });
  await s.until(() => s.log().includes("terminal.park"));
  const left = readdirSync(s.p("state/parley"));
  assert(!left.includes("claude-dead-1"));
  for (const name of kept) assert(left.includes(name), name);
});

test("closing the chat ends its agent and its terminal, and deletes the transcript", async (t) => {
  const s = await open(t);
  await s.chat();
  writeFileSync(s.p("herdr.json"), JSON.stringify({ ...s.herdr(), chat: null }));
  await s.exit;
  assert(s.log().includes("hc kill t1"));
  assert.deepEqual(readdirSync(s.p("state/parley")), ["trusted.json"]);
});

test("a folder that holds Parley's files gets the plain terminal", async (t) => {
  const s = await open(t, { cwd: "state" });
  await s.until(() => s.log().at(-1) === "tui new");
  assert(!s.log().includes("pane.split"));
});

test("an agent with no trust record of its own: Parley asks once, and remembers yes", async (t) => {
  const s = await open(t, { agent: "other", trust: false, answer: "y\n" });
  await s.chat();
  assert.match(s.err(), /Do you trust/);
  assert.deepEqual(JSON.parse(readFileSync(s.p("state/parley/trusted.json"), "utf8")), { other: [s.p("work")] });
});

for (const answer of ["n\n", "\n", ""]) test(`no chat, and nothing started, after ${JSON.stringify(answer)}`, async (t) => {
  const s = await open(t, { agent: "other", trust: false, answer });
  assert.equal(await s.exit, 1);
  assert(!s.log().some((l) => l === "pane.split" || l.startsWith("tui")));
});

test("PARLEY_AGENTS picks which agents are wrapped", () => {
  const wrapped = (set) => execFileSync("zsh", ["-fc", `${set}; source ${JSON.stringify(join(here, "../parley.zsh"))}; print -l \${(ok)functions}`], { encoding: "utf8" }).trim().split("\n").filter(Boolean);
  assert.deepEqual(wrapped(":"), ["agy", "claude", "codex", "opencode"]);
  assert.deepEqual(wrapped('PARLEY_AGENTS="claude opencode"'), ["claude", "opencode"]);
  assert.deepEqual(wrapped("PARLEY_AGENTS=(codex)"), ["codex"]);
  assert.deepEqual(wrapped('PARLEY_AGENTS=""'), []);
});

test("parley.zsh wraps agents, wherever it is, and leaves an alias alone", (t) => {
  const out = execFileSync("zsh", ["-fc", `alias codex="codex --x"; source ${JSON.stringify(join(here, "../parley.zsh"))}; whence -w claude codex`], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  assert.equal(out, "claude: function\ncodex: alias\n");
});
