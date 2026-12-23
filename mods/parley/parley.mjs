// Runs in a Herdr pane and owns one session, shown one way at a time: as a chat in the pane's place, or as the agent's own TUI.
//   node parley.mjs <name in agents.json>
// The chat's Terminal button asks the bridge, which exits with SWAP. The Chat button on a terminal drops {do: "swap", run} in
// <dir>/ask. `run` is the side it was drawn for, so a late one is ignored.
import { execFile, execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, watch, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { stripVTControlCharacters } from "node:util";

const SWAP = 10, QUIT = 11; // the bridge's exit codes when the person asked for the terminal, or pressed Ctrl+C to leave
const agent = process.argv[2], cwd = process.cwd(), root = import.meta.dirname, terminal = process.env.HC_TERMINAL_ID;
const AGENTS = JSON.parse(readFileSync(join(root, "agents.json"), "utf8")), spec = AGENTS[agent];
const say = (text) => console.error(`parley: ${stripVTControlCharacters(String(text)).replace(/\p{Cc}/gu, " ")}`);
const fail = (why) => { say(why); process.exit(1); };
if (!spec) fail(`usage: parley <${Object.keys(AGENTS).join("|")}>`);
if (!terminal) fail("run it in a Herdr pane");

const ended = (c) => new Promise((resolve) => { c.on("error", (e) => { say(e.message); resolve(127); }); c.on("exit", (code) => resolve(code ?? 1)); });
const read = (path) => { try { return JSON.parse(readFileSync(path, "utf8")); } catch { return null; } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
process.on("SIGINT", () => {}); // Ctrl+C is the TUI's, and the launcher shares its terminal

const xdg = process.env.XDG_STATE_HOME, home = join(xdg?.startsWith("/") ? xdg : join(homedir(), ".local/state"), "parley");
mkdirSync(home, { recursive: true, mode: 0o700 });
// An agent that can write to Parley's own files could answer its own permission requests, or change what Herdr runs. So a folder that holds them,
// such as home, gets the plain TUI.
const inside = (a, b) => `${b}/`.startsWith(`${a.replace(/\/+$/, "")}/`);
if ([dirname(root), realpathSync(home)].some((own) => inside(cwd, own) || inside(own, cwd))) {
  if (!spec.tui) fail("this folder holds Parley's own files, and this agent has no terminal version");
  say("no chat in a folder that holds Parley's own files, so this is the plain TUI");
  const plain = spawn(spec.tui[0], spec.tui.slice(1), { stdio: "inherit" });
  for (const s of ["SIGTERM", "SIGHUP"]) process.on(s, () => plain.kill(s));
  process.exit(await ended(plain));
}

// What a session that crashed left behind. Transcripts are only kept while a session is open.
const running = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; } };
for (const name of readdirSync(home).filter((n) => /^[\w.-]+-[a-z0-9]+-\d+$/.test(n))) {
  const old = join(home, name);
  try { if (Date.now() - statSync(old).mtimeMs > 60_000 && !running(read(join(old, "launcher.json"))?.pid ?? -1e9)) rmSync(old, { recursive: true }); } catch {}
}

const dir = join(home, `${agent}-${Date.now().toString(36)}-${process.pid}`), ask = join(dir, "ask");
mkdirSync(ask, { recursive: true, mode: 0o700 });
const herdr = (...args) => JSON.parse(execFileSync("herdr-app", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }));
const run = (command, args) => herdr("do", command, JSON.stringify(args));
const reason = (e) => `${e.stdout ?? ""}${e.stderr ?? ""}` || e.message;
const paneOf = () => herdr("ls").spaces.flatMap((s) => s.tabs).flatMap((t) => t.terminals).find((t) => t.terminal === terminal)?.pane;
const label = (value) => { try { execFileSync("hc", ["label", terminal, `parley=${value}`], { stdio: "ignore" }); } catch {} };
const report = (state) => process.stdout.write(`\x1b]7501;state=${state}:app=${spec.app ?? agent}\x1b\\`);

let turn = 0, view = null, id = null, child = null, wanted = null, canLoad = true, refuse = () => null;
// What the mods read: which side is up, and why the last press of Chat did nothing.
function publish(side, note = null) {
  writeFileSync(join(dir, "launcher.tmp"), JSON.stringify({ side, run: turn, view, note, pid: process.pid, at: Date.now() }), { mode: 0o600 });
  renameSync(join(dir, "launcher.tmp"), join(dir, "launcher.json"));
}
publish("starting");

let tries = 0;
function asked() {
  for (const name of readdirSync(ask).filter((n) => n.endsWith(".json"))) {
    const path = join(ask, name), c = read(path);
    if (!c && tries++ < 20) { setTimeout(asked, 50); return; } // still being written
    tries = 0; rmSync(path, { force: true });
    if (c?.do !== "swap" || c.run !== turn || wanted) continue;
    const note = refuse();
    if (note) { publish("terminal", note); continue; }
    wanted = "swap";
    child?.kill("SIGTERM");
  }
}
watch(ask, asked);
let hungUp = false;
for (const s of ["SIGTERM", "SIGHUP"]) process.on(s, () => { hungUp = true; wanted = "quit"; child?.kill("SIGTERM"); });

// What ACP can't say, so it takes code for each agent: whether the person has trusted this folder in the agent's own
// prompt (its adapter doesn't ask, and a repo's settings can run code), and which session its TUI is on now, since
// /clear, /new and /resume change it. For an agent without an entry Parley asks about the folder itself, and a new TUI session can't
// come to the chat.
const parents = (path) => (dirname(path) === path ? [path] : [path, ...parents(dirname(path))]);
const git = (...args) => { try { return execFileSync("git", ["rev-parse", "--path-format=absolute", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { return null; } };
const claudeDir = process.env.CLAUDE_CONFIG_DIR;
const HARNESS = {
  claude: {
    trusted() {
      const projects = read(join(claudeDir || homedir(), ".claude.json"))?.projects ?? {};
      return parents(cwd).some((p) => projects[p]?.hasTrustDialogAccepted === true);
    },
    session(pid) {
      const base = claudeDir || join(homedir(), ".claude"), now = read(join(base, "sessions", `${pid}.json`))?.sessionId;
      if (!now) return id;
      const projects = join(base, "projects");
      // A session nobody has spoken in isn't saved, so there's nothing to bring back.
      return existsSync(projects) && readdirSync(projects).some((p) => existsSync(join(projects, p, `${now}.jsonl`))) ? now : null;
    },
  },
  codex: {
    // It only asks in a repo or a folder with settings of its own. Looks for `.git` itself, since the folder's own git config can change what git says.
    trusted() {
      const top = parents(cwd).find((p) => existsSync(join(p, ".git")));
      if (!top && !existsSync(join(cwd, ".codex"))) return true;
      let text = "";
      try { text = readFileSync(join(process.env.CODEX_HOME || join(homedir(), ".codex"), "config.toml"), "utf8"); } catch {}
      const common = git("--git-common-dir"), roots = [cwd, top];
      // A worktree goes by its main repo, if that repo knows it too: a `.git` file can point anywhere, even at a folder made to look like a repo's records.
      const known = attempt(() => realpathSync(readFileSync(join(git("--git-dir"), "gitdir"), "utf8").trim()));
      const inside = attempt(() => dirname(realpathSync(git("--git-dir"))) === join(realpathSync(common), "worktrees"));
      if (top && inside && known === join(top, ".git") && common.endsWith("/.git")) roots.push(dirname(common));
      const levels = [...text.matchAll(/^\[projects\.(?:"([^"\n]+)"|'([^'\n]+)')\][^\n]*\n((?:(?!\[)[^\n]*(?:\n|$))*)/gm)]
        .filter((m) => roots.includes(m[1] ?? m[2])).map((m) => m[3].match(/^\s*trust_level\s*=\s*["'](\w+)["']/m)?.[1]);
      return levels.includes("trusted") && !levels.includes("untrusted");
    },
    session(pid) {
      const tree = [pid];
      for (const p of tree) try { tree.push(...execFileSync("pgrep", ["-P", String(p)], { encoding: "utf8" }).trim().split("\n")); } catch {}
      let open = "";
      try { open = execFileSync("lsof", ["-Fn", "-p", tree.join(",")], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }); } catch (e) { open = String(e.stdout ?? ""); }
      return open.match(/rollout-.*-([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.jsonl/)?.[1] ?? id;
    },
  },
}[agent];
const trustFile = join(home, "trusted.json");
const trusted = () => (HARNESS ? HARNESS.trusted() : parents(cwd).some((p) => read(trustFile)?.[agent]?.includes(p)));
async function askTrust() {
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  const answer = await new Promise((resolve) => {
    rl.on("SIGINT", () => rl.close()); rl.on("close", () => resolve(""));
    rl.question(`Do you trust ${JSON.stringify(cwd)}?\nIts settings can run code on your computer as soon as ${agent} starts. [y/N] `, resolve);
  });
  rl.close();
  if (!/^y(es)?$/i.test(answer.trim())) return false;
  const all = read(trustFile) ?? {};
  writeFileSync(trustFile, JSON.stringify({ ...all, [agent]: [...(all[agent] ?? []), cwd] }), { mode: 0o600 });
  return true;
}

// Gives the terminal its place back from the chat. False when the person closed the chat, which was this pane.
async function restore() {
  for (let told = false, stuck = 0; ; await sleep(2000)) {
    try {
      if (!paneOf()) {
        run("pane.focus", { pane: view }); // `terminal.keep` splits the focused pane
        run("terminal.keep", { terminal, place: "right" });
        for (let i = 0; i < 20 && !paneOf(); i++) await sleep(250); // it can finish later, and closing the chat first would lose the tab
        if (!paneOf()) throw new Error("the terminal didn't come back");
      }
      try { run("pane.close", { pane: view }); } catch (e) { if (!reason(e).includes("no pane") && ++stuck < 3) throw e; } // a leftover pane is better than no terminal
      return true;
    } catch (e) {
      if (hungUp) return true;
      if (reason(e).includes("no pane")) try { return Boolean(paneOf()); } catch {} // Herdr didn't say, so ask again
      if (!told) say(`waiting for Herdr: ${reason(e)}`); // closed or restarting; never a reason to end the terminal
      told = true;
    }
  }
}
const attempt = (f) => { try { return f(); } catch { return null; } };

async function chat() {
  const at = join(dir, String(turn)), state = join(at, "state.json");
  mkdirSync(join(at, "in"), { recursive: true, mode: 0o700 });
  child = spawn(process.execPath, [join(root, "bridge.mjs"), ...(id ? ["--load", id] : []), at, cwd, agent], { stdio: ["ignore", "ignore", openSync(join(at, "agent.log"), "w", 0o600)] });
  const done = ended(child);
  // The chat takes this terminal's place on screen. Parked, the terminal keeps running this launcher without a pane.
  try {
    const pane = paneOf();
    if (!pane) throw new Error("this terminal isn't in the Herdr window");
    view = run("pane.split", { direction: "right", pane, mod: "parley", props: { agent, dir: at, launcher: dir } }).pane;
    run("terminal.park", { terminal });
  } catch (e) { child.kill(); await done; if (view) attempt(() => run("pane.close", { pane: view })); label(""); rmSync(dir, { recursive: true, force: true }); fail(reason(e)); }
  label(dir); // how the Chat button finds this session. Not sooner, since Herdr can drop a label set while it opens the tab.
  publish("chat");
  let last = null, misses = 0;
  const status = setInterval(() => { const s = read(state)?.status; if (s !== last && ["idle", "working", "blocked"].includes(s)) report(s === "idle" && last === "working" ? "done" : s); last = s ?? last; }, 300);
  // Closing the chat ends its agent. A mod in a tab that isn't showing isn't told, so ask Herdr whether its pane is there.
  // `herdr-app ls` leaves mod panes out. Swapping a pane with itself does nothing, and fails with "no pane" once it's gone.
  const alive = setInterval(() => execFile("herdr-app", ["do", "pane.swap", JSON.stringify({ pane: view, target: view })], (_e, out, err) => {
    misses = `${out}${err}`.replaceAll("\\", "").includes(`no pane "${view}"`) ? misses + 1 : 0;
    if (misses === 2 && !wanted) { wanted = "quit"; child.kill("SIGTERM"); }
  }), 1500);
  const code = await done;
  clearInterval(status); clearInterval(alive);
  if (code === SWAP) wanted ??= "swap";
  if (code === QUIT) wanted ??= "leave";
  const s = read(state);
  canLoad = s?.canLoad ?? canLoad;
  // A session nobody has spoken in was never saved, so there'd be nothing to resume.
  if (s?.sessionId && s.spoken) id = s.sessionId;
  if (hungUp) return;
  if (wanted === "quit" || !(await restore())) { wanted = "closed"; return; }
  view = null;
  if (wanted) return;
  const log = (attempt(() => readFileSync(join(at, "agent.log"), "utf8")) ?? "").split("\n").filter((l) => l.trim());
  say(s?.error ?? log.find((l) => /error/i.test(l)) ?? log.at(-1) ?? "the chat stopped without saying why");
}

async function tui() {
  const [command, ...args] = id && spec.resume ? spec.resume.map((a) => a.replace("{id}", id)) : spec.tui;
  label(dir);
  child = spawn(command, args, { stdio: "inherit" });
  const done = ended(child), pid = child.pid;
  publish("terminal");
  refuse = () => {
    if (!trusted()) return "Tell the agent you trust this folder first";
    if (!canLoad) return "This agent can't reopen a session as a chat";
    if (!HARNESS && !id) return "Parley can't find this agent's session, so it can't open it as a chat";
    if (HARNESS) id = HARNESS.session(pid);
    return null;
  };
  await done;
  // A TUI ended from outside can leave the terminal in its own modes.
  if (!hungUp) process.stdout.write("\x1b[?1049l\x1b[?25h\x1b[?1000l\x1b[?1002l\x1b[?1003l\x1b[?1006l\x1b[?2004l\x1b[<u");
  try { execFileSync("stty", ["sane"], { stdio: ["inherit", "ignore", "ignore"] }); } catch {}
}

let side = chat;
if (!HARNESS && !trusted() && !(await askTrust())) {
  label(""); rmSync(dir, { recursive: true, force: true });
  fail(`no chat in a folder you don't trust${spec.tui ? `. For its own terminal version, run: command ${agent}` : ""}`);
}
if (HARNESS && spec.tui && !trusted()) { side = tui; say("new folder, so the terminal comes first to ask if you trust it. Then come back with Parley: open a chat, in Herdr's command palette."); }
while (side) {
  turn++; wanted = null;
  await side();
  side = wanted === "swap" ? (side === chat ? tui : chat) : null;
}
rmSync(dir, { recursive: true, force: true });
if (wanted === "closed") execFileSync("hc", ["kill", terminal]);
if (wanted === "leave" && process.stdout.isTTY) process.stdout.write("\r\x1b[J"); // what a TUI left on the line
if (wanted === "leave" && id && spec.resume) say(`pick this up again with: ${spec.resume.join(" ").replace("{id}", id)}`);
if (!hungUp && wanted !== "closed") { label(""); report("idle"); }
process.exit(0);
