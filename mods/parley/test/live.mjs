// Checks a real agent, on your own account: node test/live.mjs <claude|codex>. Asks for a file write and allows it if asked.
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert";
const dir = mkdtempSync(join(tmpdir(), "parley-")), cwd = mkdtempSync(join(tmpdir(), "parley-cwd-"));
const bridge = spawn(process.execPath, [join(import.meta.dirname, "../bridge.mjs"), dir, cwd, process.argv[2] ], { stdio: "inherit" });
const read = () => { try { return JSON.parse(readFileSync(join(dir, "state.json"), "utf8")); } catch { return null; } };
let n = 0;
const put = (c) => writeFileSync(join(dir, "in", `${Date.now()}-${n++}.json`), JSON.stringify(c));
async function until(what, ok, ms = 50_000) {
  const end = Date.now() + ms;
  for (;;) {
    const s = read();
    if (s?.permission && !asked.has(s.permission.id)) {
      asked.add(s.permission.id); console.log("permission:", JSON.stringify(s.permission));
      put({ do: "answer", id: s.permission.id, option: s.permission.options.find((o) => o.kind === "allow_once").id });
    }
    if (s && ok(s)) return s;
    if (s?.status === "ended" || Date.now() > end) { console.log(JSON.stringify(s, null, 1)); throw new Error(`never saw: ${what}`); }
    await new Promise((r) => setTimeout(r, 50));
  }
}
const asked = new Set();
try {
  await until("ready", (s) => s.status === "idle");
  put({ do: "send", text: "Run the shell command `echo parley | tee proof.txt` in the current folder, then reply with one short sentence containing the word **done** in bold." });
  const s = await until("turn end", (s) => s.status === "idle" && s.rows.length > 1);
  console.log(JSON.stringify(s, null, 1));
  assert(s.rows.some((r) => r.kind === "tool" && r.status === "completed"), "a finished tool row");
  assert(s.rows.some((r) => r.kind === "tool" && r.out.includes("parley")), "the tool's output");
  assert(s.rows.some((r) => r.kind === "text" && r.text), "a reply");
  assert(existsSync(join(cwd, "proof.txt")), "the file was written");
  put({ do: "send", text: "Count from 1 to 400, one number per line, no tools." });
  await until("working", (s) => s.status === "working");
  await new Promise((r) => setTimeout(r, 1500));
  put({ do: "send", text: "Queued" });
  await until("queued", (s) => s.queued === 1);
  put({ do: "stop" });
  const t = await until("stopped", (s) => s.status === "idle", 20_000);
  assert(t.rows.some((r) => r.kind === "note" && r.text === "Stopped"), "a stopped note");
  assert(t.rows.some((r) => r.text === "Not sent: Queued"), "a queued message isn't lost");
  console.log(`ok: ${process.argv[2]} (${asked.size} permission prompts)`);
} finally { bridge.kill(); }
