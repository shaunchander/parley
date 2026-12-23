// Holds one ACP session, because a Herdr mod can't keep a process's stdin open.
//   node bridge.mjs [--load <session id>] <session dir> <cwd> <name in agents.json | command...>
// Writes <dir>/state.json for the mod to draw. Reads commands the mod drops in <dir>/in/*.json:
// The agent's commands go in <dir>/commands.json, as the text to type for each.
//   { do: "send", text } | { do: "stop" } | { do: "answer", id, option } | { do: "swap" }: end if idle, with exit code 10
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, watch, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Readable, Writable } from "node:stream";
import * as acp from "@agentclientprotocol/sdk";

const args = process.argv.slice(2), load = args[0] === "--load" ? args.splice(0, 2)[1] : null;
const [dir, cwd, ...agent] = args;
if (!agent.length) { console.error("usage: node bridge.mjs [--load <session id>] <session dir> <cwd> <name in agents.json | command...>"); process.exit(2); }
const inbox = join(dir, "in");
mkdirSync(inbox, { recursive: true, mode: 0o700 });

// Resolved by path, because a package's `exports` can hide its bin.
const AGENTS = JSON.parse(readFileSync(join(import.meta.dirname, "agents.json"), "utf8"));
const spec = AGENTS[agent[0]], [program, ...rest] = spec?.acp ?? agent;
const home = join(import.meta.dirname, "node_modules/@agentclientprotocol", program), adapter = join(home, "dist/index.js");
const argv = existsSync(adapter) ? [process.execPath, adapter, ...rest] : [program, ...rest];
// `own` is the variable that tells an adapter which copy of its agent to run: the person's, since none comes with Parley.
if (spec?.own) {
  const name = spec.tui[0], stop = (why) => { console.error(why); process.exit(1); };
  const ask = (...command) => { try { return execFileSync(command[0], command.slice(1), { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 10_000 }).trim(); } catch { return ""; } };
  const path = process.env[spec.own] ||= ask("/usr/bin/which", name);
  if (!path) stop(`can't find ${name}. Install it, then try again`);
  // The adapter's package.json has the oldest version it works with. One that won't say its version is left for the adapter to judge.
  const oldest = Object.entries(JSON.parse(readFileSync(join(home, "package.json"), "utf8"))).find(([key]) => /^minimum\w+Version$/.test(key))?.[1];
  const version = ask(path, "--version").match(/\d+\.\d+\.\d+/)?.[0];
  if (oldest && version && version.localeCompare(oldest, undefined, { numeric: true }) < 0) stop(`your ${name} is version ${version}, and a chat needs ${oldest} or newer. Update it, then try again`);
}

// shortcut: the mod reads at most 1 MiB, so old rows drop off and long text is cut. Page from a log if this is kept.
const MAX_ROWS = 200, MAX_TEXT = 4000, MAX_REPLY = 200_000, MAX_STATE = 900_000, MAX_ASK = 150_000, MAX_TITLE = 300;
const state = { agent: agent.join(" "), name: null, cwd, status: "starting", rows: [], permission: null, queued: 0, usage: null, error: null, notice: null, sessionId: null, spoken: false, canLoad: false };
let ids = 0, turn = 0, timer = null, sessionId = null, ctx = null, running = false, ending = false;
const queue = [], waiting = new Map();
const calls = new Map(); // tool id -> its full input and content, for the permission card

function flush() {
  clearTimeout(timer); timer = null;
  state.rows = state.rows.slice(-MAX_ROWS);
  state.queued = queue.length;
  let text = JSON.stringify(state);
  while (Buffer.byteLength(text) > MAX_STATE && state.rows.length > 1) {
    state.rows = state.rows.slice(Math.ceil(state.rows.length / 4));
    text = JSON.stringify(state);
  }
  writeFileSync(join(dir, "state.tmp"), text, { mode: 0o600 });
  renameSync(join(dir, "state.tmp"), join(dir, "state.json"));
}
const changed = () => { if (!ending) timer ??= setTimeout(flush, 80); };
const clip = (s, max = MAX_TEXT) => (s.length > max ? `${s.slice(0, max)}\n… cut` : s);
// Characters that can hide or reorder what the person is about to approve are shown as codes.
const visible = (s) => s.replace(/(?![\n\t])[\p{Cc}\p{Cf}\u2028\u2029]/gu, (c) => `\\u{${c.codePointAt(0).toString(16)}}`);
const add = (row) => { state.rows.push({ id: `r${++ids}`, ...row }); changed(); };

function chunk(kind, content, message) {
  const text = content?.type === "text" ? content.text : `[${content?.type ?? "content"}]`;
  const last = state.rows.at(-1);
  if (last?.kind !== kind || (message && last.message && message !== last.message)) add({ kind, text: clip(text, MAX_REPLY), message });
  else if (last.text.length <= MAX_REPLY) last.text = clip(last.text + text, MAX_REPLY);
}

const toolText = (content) => (content ?? []).filter((c) => c.type !== "terminal").map((c) =>
  c.type === "diff" ? `${c.path}\n${(c.oldText ?? "").split("\n").map((l) => `- ${l}`).join("\n")}\n${c.newText.split("\n").map((l) => `+ ${l}`).join("\n")}`
    : c.type === "content" && c.content.type === "text" ? c.content.text : `[${c.type}]`).join("\n");

function tool(u) {
  let row = state.rows.find((r) => r.tool === u.toolCallId);
  if (!row) { add({ kind: "tool", tool: u.toolCallId, title: "Tool", status: "pending", out: "" }); row = state.rows.at(-1); }
  const call = calls.get(u.toolCallId) ?? {};
  calls.set(u.toolCallId, { input: u.rawInput ?? call.input, content: u.content ?? call.content });
  if (u.title) row.title = u.title.slice(0, MAX_TITLE);
  if (u.status) row.status = u.status;
  if (u.status === "completed" || u.status === "failed") calls.delete(u.toolCallId);
  // An update that only names a terminal says nothing new, and must not wipe the output already here.
  const text = toolText(u.content);
  if (text) row.out = clip(text);
  // Not in the ACP spec: how both adapters stream a command's output to a client without terminals of its own.
  const output = u._meta?.terminal_output?.data;
  if (typeof output === "string") row.out = clip(row.out + output);
}

function update({ update: u }) {
  switch (u.sessionUpdate) {
    // History, while a session loads. A prompt we sent already has its row, so an echo of it is ignored.
    case "user_message_chunk": if (!sessionId) { state.spoken = true; chunk("user", u.content, u.messageId); } break;
    case "agent_message_chunk": chunk("text", u.content, u.messageId); break;
    case "agent_thought_chunk": chunk("thought", u.content, u.messageId); break;
    case "tool_call": case "tool_call_update": tool(u); break;
    case "plan": {
      const text = u.entries.map((e) => `- [${e.status === "completed" ? "x" : " "}] ${e.content}`).join("\n");
      const row = state.rows.findLast((r) => r.kind === "plan" && r.turn === turn);
      if (row) row.text = text; else add({ kind: "plan", turn: turn, text });
      break;
    }
    // ACP's names have no slash. One that starts with a sign of its own, like Codex's $skills, is typed as it is.
    case "available_commands_update":
      writeFileSync(join(dir, "commands.json"), JSON.stringify(u.availableCommands.slice(0, 1000).map((c) =>
        ({ text: /^[\p{L}\p{N}_]/u.test(c.name) ? `/${c.name}` : c.name, about: (c.description ?? "").slice(0, 200), hint: c.input?.hint ?? "" }))), { mode: 0o600 });
      return;
    case "usage_update": state.usage = { used: u.used, size: u.size }; break;
  }
  changed();
}

async function pump() {
  if (running || !sessionId) return;
  running = true;
  while (queue.length) {
    const text = queue.shift();
    turn++;
    add({ kind: "user", text: clip(text, MAX_REPLY) });
    state.spoken = true; state.status = "working"; state.error = null; state.notice = null; changed();
    try {
      const { stopReason } = await ctx.request(acp.methods.agent.session.prompt, { sessionId, prompt: [{ type: "text", text }] });
      if (stopReason !== "end_turn") add({ kind: "note", text: stopReason === "cancelled" ? "Stopped" : `Ended: ${stopReason}` });
    } catch (e) { state.error = message(e); }
  }
  state.status = "idle"; state.notice = null; running = false; changed();
}

const message = (e) => `${e?.message ?? e}${e?.data ? ` ${JSON.stringify(e.data)}` : ""}`.slice(0, 600);

function answer(id, outcome) {
  waiting.get(id)?.({ outcome });
  waiting.delete(id);
  showPermission();
}
// Several tools can ask at once. They're shown one at a time.
function showPermission() {
  state.permission = [...waiting.values()][0]?.ask ?? null;
  if (running) state.status = state.permission ? "blocked" : "working";
  changed();
}

function command(c) {
  if (c.do === "send" && typeof c.text === "string" && c.text.trim()) { queue.push(c.text); changed(); pump(); }
  if (c.do === "answer") {
    const ask = waiting.get(c.id)?.ask, option = ask?.options.find((o) => o.id === c.option);
    if (!option) return;
    // Left in the thread, so an answer the person didn't give can be seen.
    add({ kind: "note", text: `${option.name}: ${ask.title}` });
    answer(c.id, { outcome: "selected", optionId: c.option });
  }
  if (c.do === "swap") {
    if (sessionId && !running && !queue.length) return end(null, 10);
    state.notice = sessionId ? "Wait for the turn to finish, or stop it" : "Still starting"; changed();
  }
  if (c.do === "quit") return end(null, 11); // whatever the agent is doing: this is the way out when it hangs
  if (c.do === "stop" && running) {
    for (const text of queue.splice(0)) add({ kind: "note", text: `Not sent: ${text}` });
    ctx.notify(acp.methods.agent.session.cancel, { sessionId });
    // ACP: a cancelled turn's open permission requests must be answered "cancelled".
    for (const id of [...waiting.keys()]) answer(id, { outcome: "cancelled" });
  }
}

let tries = 0;
function drain() {
  for (const name of readdirSync(inbox).filter((n) => n.endsWith(".json")).sort()) {
    const path = join(inbox, name);
    let c;
    try { c = JSON.parse(readFileSync(path, "utf8")); } catch {
      if (tries++ < 20) { setTimeout(drain, 50); return; } // still being written, and later ones must wait their turn
    }
    tries = 0; rmSync(path, { force: true });
    if (c) command(c);
  }
}

const child = spawn(argv[0], argv.slice(1), { cwd, stdio: ["pipe", "pipe", "inherit"] });
// Waits for the agent, so the next side never opens a session this one still holds.
function end(reason, code = reason ? 1 : 0) {
  if (ending) return;
  state.status = "ended"; state.permission = null; state.error ??= reason ?? null;
  flush();
  ending = true;
  if (!child.pid || child.exitCode !== null || child.signalCode) process.exit(code);
  child.once("exit", () => process.exit(code));
  child.kill();
  setTimeout(() => child.kill("SIGKILL"), 3000);
}
child.on("error", (e) => end(`Can't start ${argv[0]}: ${e.message}`));
child.on("exit", (code, signal) => end(`The agent exited (${signal ?? code})`));
for (const s of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(s, () => end());

flush();
watch(inbox, drain);

const connection = acp.client({ name: "parley" })
  .onNotification(acp.methods.client.session.update, ({ params }) => update(params))
  .onRequest(acp.methods.client.session.requestPermission, ({ params, signal }) => new Promise((resolve) => {
    const id = `p${++ids}`;
    tool(params.toolCall);
    const row = state.rows.find((r) => r.tool === params.toolCall.toolCallId);
    // The title is the agent's own summary, so the card always shows the real input as well, never cut. One too big to
    // show whole, or with no details at all, can only be refused.
    const { input, content } = calls.get(row.tool);
    const told = (input && Object.keys(input).length > 0) || (content ?? []).some((c) => c.type === "diff" || c.content?.type === "text");
    const where = (params.toolCall.locations ?? []).map((l) => l.path).join("\n");
    const body = told ? visible([input && JSON.stringify(input, null, 2), toolText(content), where].filter(Boolean).join("\n\n")) : "";
    const whole = body && body.length <= MAX_ASK;
    resolve.ask = {
      id, title: visible(row.title), body: whole ? body : !body ? "The agent gave no details, so it can only be refused." : `Too long to show in full, so it can only be refused.\n\n${body.slice(0, MAX_TEXT)}`,
      options: params.options.filter((o) => whole || !o.kind.startsWith("allow")).map((o) => ({ id: o.optionId, name: visible(o.name), kind: o.kind })),
    };
    waiting.set(id, resolve);
    // The agent can withdraw its request.
    signal.addEventListener("abort", () => answer(id, { outcome: "cancelled" }), { once: true });
    showPermission();
  }))
  .connect(acp.ndJsonStream(Writable.toWeb(child.stdin), Readable.toWeb(child.stdout)));
ctx = connection.agent;

try {
  // No fs or terminal capabilities: the agent uses its own tools.
  const { agentCapabilities, agentInfo } = await ctx.request(acp.methods.agent.initialize, { protocolVersion: acp.PROTOCOL_VERSION, clientInfo: { name: "parley", version: "0.1.0" }, clientCapabilities: { _meta: { terminal_output: true } } });
  state.name = agentInfo?.title ?? null; state.canLoad = Boolean(agentCapabilities?.loadSession);
  if (load) {
    if (!agentCapabilities?.loadSession) throw new Error(`${state.agent} can't load an earlier session`);
    await ctx.request(acp.methods.agent.session.load, { sessionId: load, cwd, mcpServers: [] });
    sessionId = load;
  } else ({ sessionId } = await ctx.request(acp.methods.agent.session.new, { cwd, mcpServers: [] }));
  state.sessionId = sessionId;
  state.status = "idle"; changed();
  drain(); pump();
  console.log(`parley: ${state.agent} ready in ${cwd}`);
} catch (e) { end(message(e)); }
