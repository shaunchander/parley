import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";

const root = dirname(import.meta.dirname), RC = "export A=1\nalias x=y\n";
function home({ agents = ["claude", "codex", "opencode"], rc = RC } = {}) {
  const top = realpathSync(mkdtempSync(join(tmpdir(), "parley-setup-"))), p = (...x) => join(top, ...x);
  mkdirSync(p("bin")); mkdirSync(p(".config/herdr-app/mods"), { recursive: true }); mkdirSync(p(".config/herdr-app/layouts"));
  for (const a of agents) writeFileSync(p("bin", a), "");
  writeFileSync(p(".zshrc"), rc);
  const run = (args = [], input = "") => spawnSync(process.execPath, [join(root, "setup.mjs"), ...args], { input, encoding: "utf8", env: { HOME: top, PATH: p("bin") } });
  return { p, run, rc: () => readFileSync(p(".zshrc"), "utf8"), mod: p(".config/herdr-app/mods/parley") };
}

test("it asks about each installed agent, and enter means yes", () => {
  const h = home(), r = h.run([], "\nn\ny\n");
  assert.equal(r.status, 0, r.stderr);
  assert(!r.stdout.includes("agy"));
  assert.match(h.rc(), /PARLEY_AGENTS="claude opencode"\n/);
  assert.equal(realpathSync(h.mod), realpathSync(root));
});

test("running it again changes the choice, and keeps it on enter", () => {
  const h = home();
  h.run(["codex"]); h.run([], "\n\n\n");
  assert.match(h.rc(), /PARLEY_AGENTS="codex"\n/);
  h.run(["claude", "opencode"]);
  assert.equal(h.rc().match(/PARLEY_AGENTS/g).length, 1);
  h.run([], "n\nn\nn\n");
  assert.equal(h.rc(), RC);
});

test("stopping halfway changes nothing", () => {
  const h = home(), r = h.run([], "y\n");
  assert.equal(r.status, 1);
  assert.equal(h.rc(), RC); assert(!existsSync(h.mod));
});

test("remove puts everything back as it was", () => {
  for (const rc of [RC, "", "# no newline at the end\n"]) {
    const h = home({ rc }), layout = h.p(".config/herdr-app/layouts/mine.json");
    h.run(["claude"]);
    writeFileSync(layout, '{ "mod": "parley-header" }\n');
    mkdirSync(h.p(".local/state/parley"), { recursive: true });
    const r = h.run(["remove"]);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(h.rc(), rc);
    assert.equal(readFileSync(layout, "utf8"), '{ "mod": "pane" }\n');
    assert.deepEqual(readdirSync(dirname(h.mod)), []);
    assert(!existsSync(h.p(".local/state/parley")));
    assert.equal(h.run(["remove"]).status, 0);
  }
});

test("remove waits for open chats", () => {
  const h = home();
  h.run(["claude"]);
  mkdirSync(h.p(".local/state/parley/claude-x-1"), { recursive: true });
  writeFileSync(h.p(".local/state/parley/claude-x-1/launcher.json"), JSON.stringify({ pid: process.pid }));
  assert.equal(h.run(["remove"]).status, 1);
  assert(existsSync(h.mod) && h.rc().includes("parley"));
});

test("someone else's parley folder is left alone", () => {
  const h = home();
  mkdirSync(h.mod); writeFileSync(join(h.mod, "main.js"), "mine");
  assert.equal(h.run(["claude"]).status, 1);
  h.run(["remove"]);
  assert.equal(readFileSync(join(h.mod, "main.js"), "utf8"), "mine");
  assert.equal(h.rc(), RC);
});

test("the header mod Parley used to have is taken out, by setup and by remove", () => {
  for (const args of [["claude"], ["remove"]]) {
    const h = home(), layout = h.p(".config/herdr-app/layouts/mine.json"), old = h.p(".config/herdr-app/mods/parley-header");
    writeFileSync(layout, '{ "mod": "parley-header" }\n'); symlinkSync("../../gone/parley-header", old);
    assert.equal(h.run(args).status, 0);
    assert.equal(readFileSync(layout, "utf8"), '{ "mod": "pane" }\n');
    assert(!readdirSync(dirname(old)).includes("parley-header"));
  }
});

test("a working mod of that name is left alone, and so is the layout that uses it", () => {
  const h = home(), layout = h.p(".config/herdr-app/layouts/mine.json"), old = h.p(".config/herdr-app/mods/parley-header");
  writeFileSync(layout, '{ "mod": "parley-header" }\n'); mkdirSync(old); writeFileSync(join(old, "main.js"), "");
  h.run(["claude"]);
  assert.equal(readFileSync(layout, "utf8"), '{ "mod": "parley-header" }\n');
  assert(existsSync(join(old, "main.js")));
});
