// Adds Parley to Herdr, or takes it out again.
//   node setup.mjs            asks which agents should open as a chat; run it again to change your mind
//   node setup.mjs claude     the same without asking
//   node setup.mjs remove     undoes all of it
// It makes one link in Herdr's mods folder and one marked block in .zshrc. It also clears up after Parley's old second mod, parley-header.
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { createInterface } from "node:readline";

const root = import.meta.dirname, args = process.argv.slice(2);
const herdr = process.env.HERDR_APP_HOME || join(homedir(), ".config/herdr-app"), mods = join(herdr, "mods");
const zshrc = join(process.env.ZDOTDIR || homedir(), ".zshrc");
const xdg = process.env.XDG_STATE_HOME, state = join(xdg?.startsWith("/") ? xdg : join(homedir(), ".local/state"), "parley");
const AGENTS = JSON.parse(readFileSync(join(root, "agents.json"), "utf8"));
const NAMES = { claude: "Claude Code", codex: "Codex", opencode: "OpenCode", agy: "Antigravity" };
const BLOCK = /\n?# >>> parley >>>\n[\s\S]*?# <<< parley <<<\n/;
const fail = (why) => { console.error(`parley: ${why}`); process.exit(1); };
const read = (path) => { try { return readFileSync(path, "utf8"); } catch { return ""; } };
const real = (path) => { try { return realpathSync(path); } catch { return null; } };
const entry = (path) => { try { return lstatSync(path); } catch { return null; } };
const installed = (name) => (process.env.PATH ?? "").split(delimiter).some((d) => d && existsSync(join(d, name)));

// Parley's Chat button used to be a second mod, `parley-header`, that people named in their layout. Herdr shows an error on every pane while one still does.
function dropHeader() {
  const layouts = join(herdr, "layouts"), at = join(mods, "parley-header");
  if (existsSync(join(at, "main.js"))) return; // still a working mod, so not Parley's to undo
  if (entry(at)?.isSymbolicLink()) { unlinkSync(at); console.log("✓ took parley-header out of Herdr"); }
  for (const f of existsSync(layouts) ? readdirSync(layouts).filter((n) => n.endsWith(".json")) : []) {
    const text = read(join(layouts, f));
    if (text.includes('"parley-header"')) { writeFileSync(join(layouts, f), text.replaceAll('"parley-header"', '"pane"')); console.log(`✓ put the usual pane header back in ${f}`); }
  }
}

function closeChats() {
  let open = [];
  try { open = readdirSync(state).filter((n) => { try { process.kill(JSON.parse(readFileSync(join(state, n, "launcher.json"), "utf8")).pid, 0); return true; } catch { return false; } }); } catch {}
  if (open.length) fail("close your open Parley chats first, then run this again");
}

function remove() {
  closeChats();
  const rc = read(zshrc);
  if (BLOCK.test(rc)) { writeFileSync(zshrc, rc.replace(BLOCK, "")); console.log(`✓ took Parley's lines out of ${zshrc}`); }
  dropHeader();
  const at = join(mods, "parley");
  if (entry(at)?.isSymbolicLink() && real(at) === real(root)) { unlinkSync(at); console.log("✓ took parley out of Herdr"); }
  if (existsSync(state)) { rmSync(state, { recursive: true }); console.log("✓ deleted Parley's saved files"); }
  console.log(`\nAll done. To finish, delete this folder: ${dirname(dirname(root))}`);
}

async function choose() {
  const had = read(zshrc).match(BLOCK)?.[0].match(/PARLEY_AGENTS="([^"]*)"/)?.[1].split(" ");
  const here = Object.keys(AGENTS).filter((n) => AGENTS[n].tui && installed(n)), picked = [];
  if (!here.length) fail(`none of these are installed yet: ${Object.keys(AGENTS).join(", ")}`);
  const rl = createInterface({ input: process.stdin }), lines = rl[Symbol.asyncIterator]();
  console.log("Which agents should open as a chat when you type their name in Herdr?\n");
  for (const n of here) {
    const yes = had ? had.includes(n) : true;
    process.stdout.write(`  ${NAMES[n] ?? n} (${n}) ${yes ? "[Y/n]" : "[y/N]"} `);
    const { value, done } = await lines.next();
    if (done) fail("stopped, and nothing was changed");
    if (value.trim() ? /^y/i.test(value.trim()) : yes) picked.push(n);
  }
  rl.close();
  return picked;
}

if (args[0] === "remove") { remove(); process.exit(0); }
const odd = args.find((a) => !AGENTS[a]?.tui);
if (odd) fail(`I don't know "${odd}". Pick from ${Object.keys(AGENTS).join(", ")}, or use remove`);
if (Number(process.versions.node.split(".")[0]) < 22) fail(`needs Node 22 or newer, and this is ${process.version}`);
if (!existsSync(herdr)) fail("can't find Herdr. Install it from https://herdr.dev and open it once first");
const at = join(mods, "parley"), old = entry(at);
if (old && !old.isSymbolicLink() && real(at) !== real(root)) fail(`${at} is already there, and it isn't mine to replace`);
const picked = args.length ? [...new Set(args)] : await choose();

// Again after an update that changed what Parley needs.
const changed = (name) => entry(join(root, name))?.mtimeMs ?? 0;
if (changed("node_modules/.package-lock.json") < Math.max(changed("package-lock.json"), changed(".npmrc"))) {
  closeChats(); // they run from the files npm is about to replace
  console.log("\nInstalling (about 28 MB)…");
  try { execFileSync("npm", ["ci", "--no-audit", "--no-fund"], { cwd: root, stdio: "inherit" }); } catch { fail("npm couldn't finish, so nothing else was changed. Try again"); }
}
if (real(at) !== real(root)) { if (old) unlinkSync(at); symlinkSync(root, at); }
dropHeader();
const quoted = `'${join(root, "parley.zsh").replaceAll("'", "'\\''")}'`;
const block = picked.length ? `\n# >>> parley >>>\nPARLEY_AGENTS="${picked.join(" ")}"\nsource ${quoted}\n# <<< parley <<<\n` : "";
const rc = read(zshrc);
if (BLOCK.test(rc) || block) writeFileSync(zshrc, BLOCK.test(rc) ? rc.replace(BLOCK, () => block) : `${rc}${rc && !rc.endsWith("\n") ? "\n" : ""}${block}`);
console.log(picked.length ? `\n🎉 All set! Open a new pane in Herdr and type ${picked.join(" or ")}.` : "\n🎉 All set! Open a chat from Herdr's command palette: Parley: open a chat.");
console.log("Run this again to change your mind, or add remove to undo it.");
