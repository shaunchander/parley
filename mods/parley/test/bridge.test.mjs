import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { doing, matches, parts } from "../commands.js";

const here = import.meta.dirname;
async function open(t, { load, env } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "parley-")), cwd = mkdtempSync(join(tmpdir(), "parley-cwd-"));
  const bridge = spawn(process.execPath, [join(here, "../bridge.mjs"), ...(load ? ["--load", load] : []), dir, cwd, process.execPath, join(here, "fake-agent.mjs")], { stdio: "ignore", env: { ...process.env, ...env } });
  const code = new Promise((r) => bridge.on("exit", r));
  t.after(() => bridge.kill("SIGKILL"));
  let n = 0;
  const put = (c, raw) => writeFileSync(join(dir, "in", `${Date.now()}-${String(n++).padStart(4, "0")}.json`), raw ?? JSON.stringify(c));
  async function until(ok, ms = 8000) {
    for (const end = Date.now() + ms; ; await new Promise((r) => setTimeout(r, 25))) {
      let s = null;
      try { s = JSON.parse(readFileSync(join(dir, "state.json"), "utf8")); } catch {}
      if (s && ok(s)) return s;
      if (Date.now() > end) throw new Error(`never happened: ${ok}\n${JSON.stringify(s).slice(0, 600)}`);
    }
  }
  const send = async (text) => { put({ do: "send", text }); return until((s) => s.status !== "idle" || s.rows.some((r) => r.text === text)); };
  await until((s) => s.status === "idle");
  return { dir, cwd, put, send, until, code };
}

test("a permission shows the input and the diff, and the answer is left in the thread", async (t) => {
  const b = await open(t);
  await b.send("Write a file");
  const { permission } = await b.until((s) => s.permission);
  assert(permission.body.includes('"text": "parley"') && permission.body.includes("+ parley"));
  b.put({ do: "answer", id: permission.id, option: "yes" });
  const s = await b.until((s) => s.status === "idle" && s.rows.some((r) => r.text === "Done."));
  assert(existsSync(join(b.cwd, "proof.txt")));
  assert(s.rows.some((r) => r.kind === "note" && r.text === "Allow once: Write proof.txt"));
});

test("a request that doesn't say what it does can only be refused", async (t) => {
  const b = await open(t);
  await b.send("Vague");
  const { permission } = await b.until((s) => s.permission);
  assert.deepEqual(permission.options.map((o) => o.kind), ["reject_once"]);
});

test("characters that hide or reorder text are shown as codes", async (t) => {
  const b = await open(t);
  await b.send("Sneaky");
  const { permission } = await b.until((s) => s.permission);
  assert(!/[\u202E\u200B]/.test(permission.title + permission.body));
  assert(permission.body.includes("\\u{202e}"));
});

test("a withdrawn request goes away", async (t) => {
  const b = await open(t);
  await b.send("Withdraw");
  await b.until((s) => s.permission?.title === "Withdrawn");
  await b.until((s) => s.status === "idle" && !s.permission);
});

test("stop keeps a queued message as a note", async (t) => {
  const b = await open(t);
  await b.send("Count");
  b.put({ do: "send", text: "Queued" });
  await b.until((s) => s.queued === 1);
  b.put({ do: "stop" });
  const s = await b.until((s) => s.status === "idle");
  assert(s.rows.some((r) => r.text === "Not sent: Queued") && s.rows.some((r) => r.text === "Stopped"));
});

test("a message sent just before Terminal isn't lost: the switch waits", async (t) => {
  const b = await open(t);
  b.put({ do: "send", text: "Count" }); b.put({ do: "swap" });
  const s = await b.until((s) => s.notice);
  assert.equal(s.rows[0].text, "Count");
  b.put({ do: "stop" });
  await b.until((s) => s.status === "idle" && !s.notice);
  b.put({ do: "swap" });
  assert.equal(await b.code, 10);
});

test("a session is remembered after its first message has scrolled out", async (t) => {
  const b = await open(t);
  b.put({ do: "send", text: "Many" });
  const s = await b.until((s) => s.status === "idle" && s.rows.length === 200);
  assert(!s.rows.some((r) => r.kind === "user") && s.spoken);
});

test("a huge reply stays small enough for Herdr to read", async (t) => {
  const b = await open(t);
  await b.send("Huge");
  await b.until((s) => s.status === "idle" && s.rows.length === 2);
  assert(statSync(join(b.dir, "state.json")).size < 1_000_000);
});

test("a broken command file is dropped, and later ones still arrive", async (t) => {
  const b = await open(t);
  b.put(null, "null"); b.put(null, "{oops");
  await b.send("Hello");
  await b.until((s) => s.rows.some((r) => r.text === "Done."));
});

test("an agent that ignores SIGTERM is gone before the bridge is", async (t) => {
  const b = await open(t, { env: { FAKE_STUBBORN: "1" } });
  const from = Date.now();
  b.put({ do: "swap" });
  assert.equal(await b.code, 10);
  assert(Date.now() - from > 2500);
});

test("loaded messages stay apart", async (t) => {
  const b = await open(t, { load: "s9" });
  const s = await b.until((s) => s.rows.length === 2);
  assert.deepEqual(s.rows.map((r) => r.text), ["first", "second"]);
  assert(s.spoken && s.sessionId === "s9");
});

test("the agent's own signs open the list, and an exact match comes first", async (t) => {
  const b = await open(t);
  await b.until(() => existsSync(join(b.dir, "commands.json")));
  assert.deepEqual(JSON.parse(readFileSync(join(b.dir, "commands.json"), "utf8")).map((c) => c.text), ["/plan", "$deck"]);
  const list = ["/review-pr", "/review", "/x-review", "$deck"].map((text) => ({ text })), found = (text) => matches(list, text).map((c) => c.text);
  assert.deepEqual(found("/review"), ["/review", "/review-pr", "/x-review"]);
  assert.deepEqual(found("use $de"), ["$deck"]);
  assert.deepEqual(found("use /re"), []);
  assert.deepEqual(found("/review "), []);
});

test("the indicator says what the agent is doing", () => {
  const user = { kind: "user" }, tool = (status) => ({ kind: "tool", title: "ls", status }), at = (status, ...rows) => doing({ status, rows });
  assert.equal(at("working", user), "Working");
  assert.equal(at("working", user, { kind: "thought" }), "Thinking");
  assert.equal(at("working", user, tool("in_progress"), { kind: "text" }), "Running ls");
  assert.equal(at("working", user, tool("completed"), { kind: "text" }), "Writing");
  assert.equal(at("working", tool("pending"), user), "Working"); // left by a stopped turn
  assert.equal(at("idle", user, tool("pending")), null);
  assert.equal(at("blocked", user, tool("pending")), null);
});

test("a reply splits into prose and code, even while a block is still being written", () => {
  assert.deepEqual(parts("Hi\n```ts\nlet a;\n```\nBye"), [{ text: "Hi" }, { lang: "ts", text: "let a;" }, { text: "Bye" }]);
  assert.deepEqual(parts("```PY title=x\nprint("), [{ lang: "py", text: "print(" }]);
  assert.deepEqual(parts("````md\n```js\n1\n```\n````"), [{ lang: "md", text: "```js\n1\n```" }]);
  assert.deepEqual(parts("1. a\n   ```sh\n   ls\n   ```"), [{ text: "1. a\n   ```sh\n   ls\n   ```" }]);
  assert.deepEqual(parts("```js\n1\n  ```\nBye"), [{ lang: "js", text: "1" }, { text: "Bye" }]);
  assert.deepEqual(parts("~~~js `t`\n1\n~~~\nBye"), [{ lang: "js", text: "1" }, { text: "Bye" }]);
  assert.deepEqual(parts("See [a]\n```\n1\n```\n[a]: http://b"), [{ text: "See [a]\n\n[a]: http://b" }, { lang: "", text: "1" }, { text: "[a]: http://b\n\n[a]: http://b" }]);
  assert.deepEqual(parts("```not a fence``` here"), [{ text: "```not a fence``` here" }]);
});

test("a hostile reply can't hang the chat or fill it with code views", () => {
  const start = Date.now();
  for (const line of ["```" + " ".repeat(199_000) + "`", "~~~" + "x".repeat(199_000) + "`", "`".repeat(199_000) + " `", "[".repeat(199_000)]) parts(line);
  assert(Date.now() - start < 500);
  const many = parts("```\n```\n".repeat(25_000));
  assert.equal(many.filter((p) => p.lang !== undefined).length, 40);
  assert(many.at(-1).text.startsWith("```\n```"));
});

test("Claude and Codex need the person's own copy, and one the adapter can use", () => {
  const top = mkdtempSync(join(tmpdir(), "parley-own-")), bin = join(top, "bin");
  mkdirSync(bin);
  const { CLAUDE_CODE_EXECUTABLE: _a, CODEX_PATH: _b, ...env } = process.env;
  const run = (name) => spawnSync(process.execPath, [join(here, "../bridge.mjs"), join(top, "s"), top, name], { encoding: "utf8", env: { ...env, PATH: `${bin}:/usr/bin:/bin` }, timeout: 8000 });
  for (const name of ["claude", "codex"]) {
    assert.match(run(name).stderr, new RegExp(`^can't find ${name}\\.`));
    writeFileSync(join(bin, name), "#!/bin/sh\necho 0.9.10\n", { mode: 0o755 });
    const r = run(name);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /is version 0\.9\.10, and a chat needs \d+\.\d+\.\d+ or newer/);
  }
});
