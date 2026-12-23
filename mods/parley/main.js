// Parley: any ACP agent as a chat. With no `dir` prop it's the picker, which runs parley.mjs in a new tab.
// With one it's the chat: it draws <dir>/state.json and drops commands in <dir>/in. See bridge.mjs.
import { View, div, image, svg } from "gpui-kit";
import { h_flex, v_flex, Editor, EditorState, ScrollHandle, Textarea, TextareaState, TextView } from "gpui-base";
import { appHome, checking, closeOverlay, exec, focused, knownAgents, notify, openOverlay, panes, props, readTextFile, run, terminals, theme, watchFolder, writeTextFile } from "herdr";
import { doing, matches, parts } from "./commands.js";
import { toChat } from "./switch.js";

const ROOT = () => `${appHome()}/mods/parley`;
const WIDTH = 860;
const MONO = "JetBrains Mono";
// A new request ignores presses this long, so a second click on the last one can't answer it.
const GUARD_MS = 600;
const CODE_LINE = 19;
const MAX_CODE = 150; // code views kept at once, newest first: Herdr limits how many a mod can hold
// The highlighter's names for what agents write differently. It has no TypeScript: C#'s rules colour it well, and JavaScript's stop at the first type.
const LANG = { __proto__: null, ts: "cs", tsx: "cs", typescript: "cs", jsx: "js", mjs: "js", shell: "sh", zsh: "sh", console: "sh", golang: "go", yml: "yaml", toml: "yaml", jsonc: "json", kotlin: "java" };
const LIST_KEYS = ["up", "down", "tab", "enter", "escape"];
const STATUS = { pending: "dim", in_progress: "working", completed: "done", failed: "blocked" };

export default class Parley extends View {
  init(_props, cx) {
    const p = props() ?? {};
    this.dir = p.dir ?? null; this.agents = {}; this.known = [];
    this.error = null; this.state = null; this.open = new Set(); this.sent = 0; this.code = new Map();
    if (checking() || props()?.chip) return;
    cx.spawn(async (cx) => {
      this.agents = JSON.parse(await readTextFile(`${ROOT()}/agents.json`)); cx.notify();
      this.known = await knownAgents().catch(() => []); cx.notify();
      this.title();
    });
    if (!this.dir) return;
    this.scroll = ScrollHandle.new();
    this.input = TextareaState.new({ placeholder: "Message", rows: 1 });
    this.input.set_auto_grow(1, 10);
    // Enter types its newline before it submits, wherever the cursor is, so send what was there before it.
    let before = "", now = "";
    this.input.on("change", (_e, cx) => { before = now; now = this.input.value(); this.at = 0; this.hidden = false; cx.notify(); });
    this.commands = []; this.at = 0; this.hidden = false; this.list = ScrollHandle.new();
    // The text box binds these keys itself, so while the list is open they need bindings of our own, added later to win.
    cx.bind_keys(LIST_KEYS.map((k) => ({ keystroke: k, action: `parley_${k}`, context: "ParleyList > Input" })));
    cx.bind_keys(["Parley", "ParleyList"].map((context) => ({ keystroke: "ctrl-c", action: "parley_leave", context })));
    this.input.on("submit", (e, cx) => {
      if (e?.shift) return;
      const typed = [...now.matchAll(/\n/g)].some(({ index: i }) => now.slice(0, i) + now.slice(i + 1) === before);
      this.send(cx, typed ? before : now);
    });
    cx.timer.after(0, () => this.input.focus());
    this.read(cx); this.readCommands(cx);
    cx.spawn(async (cx) => {
      for (;;) {
        const paths = await watchFolder(this.dir).catch(() => null);
        if (!paths) { this.error = "Can't watch the session folder"; cx.notify(); return; }
        if (paths.some((x) => x.endsWith("/commands.json"))) this.readCommands(cx);
        if (paths.some((x) => !x.startsWith(`${this.dir}/in`))) this.read(cx);
      }
    });
    // A hidden chat isn't drawn, so render alone would never see the person leave.
    cx.timer.every(250, () => this.arrive());
    // A wake can be missed.
    cx.timer.every(5000, (cx) => this.read(cx));
  }

  // One read at a time, and one more after it if something changed meanwhile.
  read(cx) {
    if (this.reading) { this.again = true; return; }
    this.reading = true;
    cx.spawn(async (cx) => {
      do {
        this.again = false;
        const text = await readTextFile(`${this.dir}/state.json`).catch(() => null);
        if (!text) continue;
        const end = this.atEnd();
        const ask = this.state?.permission?.id, was = this.status;
        try { this.state = JSON.parse(text); } catch { continue; }
        try { this.highlight(); } catch (e) { console.error(`parley: no code colours: ${e?.message ?? e}`); } // the text still shows
        if (this.state.permission?.id !== ask) this.askedAt = Date.now();
        cx.notify();
        if (props()?.launcher) { this.title(); this.tell(was).catch(() => null); }
        // Herdr reports a change every 150 ms or so. While text streams, looking again sooner keeps it smooth.
        if (text !== this.last) cx.timer.after(80, (cx) => this.read(cx));
        this.last = text;
        if (end) cx.timer.after(40, () => this.scroll.scroll_to_item(this.state.rows.length));
      } while (this.again);
      this.reading = false;
    });
  }

  // Herdr's own code view colours each code block. It's kept between draws, so it's made and updated here, not in render.
  highlight() {
    const t = theme(), seen = new Set();
    const syntax = { keyword: t.ansi5, string: t.ansi2, comment: t.dim, function: t.ansi4, type: t.ansi3, number: t.ansi1, constant: t.ansi6 }, look = JSON.stringify(syntax);
    for (const row of this.state.rows.toReversed()) if (row.kind === "text") for (const [i, part] of parts(row.text).entries()) {
      if (part.lang === undefined || seen.size >= MAX_CODE) continue;
      const id = `${row.id}-${i}`, old = this.code.get(id);
      seen.add(id);
      if (old?.lang === part.lang && old.look === look) { if (old.text !== part.text) { old.view.set_value(part.text); old.text = part.text; } continue; }
      old?.view.release();
      this.code.set(id, { ...part, look, view: EditorState.new({ language: LANG[part.lang] ?? part.lang, value: part.text, readonly: true, line_numbers: false, folding: false, font_family: MONO, font_size: 12.5, syntax }) });
    }
    for (const [id, { view }] of this.code) if (!seen.has(id)) { view.release(); this.code.delete(id); }
  }

  readCommands(cx) {
    cx.spawn(async (cx) => {
      try { this.commands = JSON.parse(await readTextFile(`${this.dir}/commands.json`)) ?? []; cx.notify(); } catch {} // null until the agent sends some
    });
  }

  // From Herdr's own table of agents, else what the agent calls itself.
  find(id) { return this.known.find((a) => a.key === id || a.run?.[0] === id); }
  who(id = props()?.agent ?? this.state?.agent) {
    const known = this.find(id);
    return { name: known?.name ?? this.state?.name ?? id ?? "", icon: known?.icon, tint: known?.tint };
  }

  // Names this pane after its agent, once both are known.
  async title() {
    if (this.titled || !props()?.launcher) return;
    const { view } = JSON.parse(await readTextFile(`${props().launcher}/launcher.json`).catch(() => null) ?? "{}");
    // After a switch the file can still name the last chat's pane, which is gone.
    if (!panes().some((p) => p.pane === view)) return;
    this.view = view;
    if (this.titled || !this.known.length) return;
    this.titled = true;
    run("pane.rename", { pane: view, name: this.who().name });
  }

  icon(who, size, t) {
    if (!who.icon) return div().size(size).flex_none().rounded_full().bg(t.hover).flex().items_center().justify_center().text_size(size * 0.6).child(who.name.slice(0, 1).toUpperCase());
    return who.tint ? svg(who.icon).size(size).flex_none().text_color(t.foreground) : image(who.icon).w(size).h(size).flex_none();
  }

  found() { return this.hidden ? [] : matches(this.commands, this.input.value()); }

  pick(command, cx) {
    this.input.set_value(this.input.value().replace(/\S+$/, () => `${command.text} `));
    this.hidden = true; this.input.focus(); cx.notify();
  }

  key(k, cx) {
    const found = this.found(), command = found[this.at];
    if (!command) return;
    if (k === "escape") this.hidden = true;
    else if (k === "up" || k === "down") {
      this.at = (this.at + (k === "down" ? 1 : -1) + found.length) % found.length;
      this.list.scroll_to_item(this.at);
    // Enter on a command already typed in full sends it.
    } else if (k === "enter" && this.input.value().endsWith(command.text)) return this.send(cx);
    else return this.pick(command, cx);
    cx.notify();
  }

  atEnd() {
    const s = this.scroll;
    return s.offset().y + s.viewport_size().height >= s.content_size().height - 40;
  }

  // Coming to this chat's tab puts the cursor in the message box. Not a click from a pane beside it, which may be selecting text.
  arrive() {
    const at = focused(), came = at?.tab !== this.tab;
    this.tab = at?.tab;
    if (came && this.view && at?.pane === this.view) this.input.focus();
  }

  get status() { return this.state?.status ?? "starting"; }

  put(command, cx) {
    const name = `${Date.now()}-${String(this.sent++).padStart(4, "0")}`;
    cx.spawn(async (cx) => {
      try { await writeTextFile(`${this.dir}/in/${name}.json`, JSON.stringify(command), null); this.error = null; }
      catch (e) { this.error = `Not sent: ${e?.message ?? e}`; if (command.do === "send") this.input.set_value(command.text); }
      cx.notify();
    });
  }

  send(cx, typed = this.input.value()) {
    const text = typed.trim();
    if (!text || this.status === "ended") return;
    this.input.set_value("");
    this.put({ do: "send", text }, cx);
  }

  // Ctrl+C, as in the agent's own terminal: stops the turn, or clears the message, or leaves. A second one leaves whatever the agent is doing.
  leave(cx) {
    if (this.status === "ended") return;
    const busy = this.status === "working" || this.status === "blocked";
    if (busy && !this.stopping) { this.stopping = true; this.put({ do: "stop" }, cx); return; }
    if (!busy && this.input.value()) { this.input.set_value(""); cx.notify(); return; }
    this.put({ do: "quit" }, cx);
  }

  start(agent) {
    // Herdr runs this in the person's own shell, in a new tab of the space they're in.
    run("tab.new", { name: this.who(agent).name, argv: ["node", `${ROOT()}/parley.mjs`, agent] });
    this.close();
  }

  close() { const overlay = props()?.overlay; if (overlay) closeOverlay(overlay); }

  // The focused pane, when it's a Parley session showing its terminal.
  back() {
    const pane = panes().find((p) => p.focused && p.terminal), dir = pane && terminals().find((x) => x.address === pane.terminal)?.labels?.parley;
    return dir ? { pane, dir } : null;
  }

  // Herdr only watches terminals, and this chat's has no pane, so it says itself when it needs the person.
  async tell(was) {
    const now = this.status;
    if (now === "idle") this.stopping = false;
    if (was === now || !(now === "blocked" || (was === "working" && now === "idle"))) return;
    const { view } = JSON.parse(await readTextFile(`${props().launcher}/launcher.json`));
    if (!view || panes().find((p) => p.pane === view)?.focused) return;
    notify({ title: `${this.who().name} ${now === "blocked" ? "needs you" : "finished"}`, body: this.state.cwd.split("/").at(-1), action: { name: "pane.focus", args: { pane: view } } });
  }

  button(id, label, t, onClick, solid = false) {
    return h_flex().id(id).role("button").accessibility_label(label).h(28).px(12).flex_none().items_center().rounded(14).cursor_pointer().text_size(12.5)
      .border_1().border_color(t.border).bg(solid ? t.solid : t.surface).text_color(solid ? t.solid_foreground : t.foreground)
      .hover((s) => s.opacity(0.85)).on_click((_e, cx) => onClick(cx)).child(label);
  }

  // Terminal's other half, left where Terminal was clicked. It floats, since the terminal's pane isn't Parley's to draw in,
  // and shows only while the focused pane is a session's terminal. Herdr moves it by any press that isn't stopped, so the dots are
  // the handle, and the button can't be pressed by dragging it.
  toTerminal(cx) {
    openOverlay({ mod: "parley", props: { chip: true }, kind: "window", key: "parley-chat", keep: true, frame: "none", at: "pointer" });
    this.put({ do: "swap" }, cx);
  }

  chip(t) {
    // Herdr brings it back after a restart until it's closed, so it goes with the last session, and nothing is left once Parley is removed.
    const all = terminals();
    if (all.length && !all.some((x) => x.labels?.parley)) this.close();
    const back = this.back();
    return div().when(Boolean(back), (e) => e.child(h_flex().items_center().rounded(14).bg(t.surface)
      .child(div().pl(10).pr(6).text_size(12.5).text_color(t.dim).child("⠿"))
      .child(this.button("to-chat", "Chat", t, (cx) => toChat(back.pane, back.dir, cx)).on_mouse_down("left", (_e, cx) => cx.stop_propagation()))));
  }

  picker(t) {
    const back = this.back();
    return v_flex().id("parley-picker").w_full().p(16).gap(10).bg(t.popover).text_color(t.foreground)
      .when(Boolean(back), (e) => e.child(h_flex().child(this.button("back-to-chat", "Back to chat", t, (cx) => { toChat(back.pane, back.dir, cx); this.close(); }, true))))
      .child(div().text_size(14).font_semibold().child("New agent chat"))
      .child(h_flex().flex_wrap().gap(8).children(Object.keys(this.agents).filter((id) => this.find(id)?.installed !== false).map((id) => this.button(`start-${id}`, this.who(id).name, t, () => this.start(id)))))
      .child(div().text_size(12).text_color(this.error ? t.blocked : t.dim).child(this.error ?? "Opens a tab in this space"));
  }

  // Three dots that pulse one after another. Herdr animates them, so nothing is redrawn for it.
  typing(text, t) {
    const dot = (period) => div().size(6).flex_none().rounded_full().bg(t.working ?? t.dim).loop("opacity", { from: 0.2, to: 1, period });
    return h_flex().id("typing").role("status").accessibility_label(`${this.who().name}: ${text}`).w_full().max_w(WIDTH).h(24).gap(5).items_center()
      .children([900, 1100, 1300].map(dot)).child(div().flex_1().min_w(0).pl(5).truncate().text_size(12.5).text_color(t.dim).child(text));
  }

  // The agent's words. Images are turned to plain links, so nothing is fetched just by being shown.
  markdown(id, text) {
    return TextView.markdown(`md-${id}`, text.replace(/!+(?=\[)/g, "")).raw_html(false).selectable(true)
      .on_link_click((url) => { if (/^https?:\/\//i.test(url)) exec("open", [url]); });
  }

  row(row, t) {
    const box = div().id(row.id).w_full().flex_none();
    if (row.kind === "user") return h_flex().id(row.id).w_full().flex_none().justify_end()
      .child(div().max_w(600).min_w(0).px(14).py(9).rounded(14).bg(t.solid).text_color(t.solid_foreground).child(row.text));
    if (row.kind === "plan") return box.line_height("22px").child(this.markdown(row.id, row.text));
    if (row.kind === "text") return v_flex().id(row.id).w_full().flex_none().gap(10).line_height("22px").children(parts(row.text).map((part, i) => {
      const code = this.code.get(`${row.id}-${i}`);
      if (part.lang === undefined) return div().w_full().child(this.markdown(`${row.id}-${i}`, part.text));
      return div().id(`code-${row.id}-${i}`).w_full().flex_none().p(12).rounded(10).border_1().border_color(t.border).bg(t.background)
        .child(!code ? div().font_family(MONO).text_size(12.5).line_height(`${CODE_LINE}px`).child(part.text) : Editor.new(code.view).accessibility_label(`${part.lang || "Plain"} code`).w_full().h(code.text.split("\n").length * CODE_LINE).font_family(MONO).text_size(12.5).line_height(`${CODE_LINE}px`));
    }));
    if (row.kind === "note") return box.text_size(12.5).text_color(t.dim).child(row.text);
    const open = this.open.has(row.id), body = row.kind === "tool" ? row.out : row.text;
    const flip = (cx) => { open ? this.open.delete(row.id) : this.open.add(row.id); cx.notify(); };
    return v_flex().id(row.id).w_full().flex_none().rounded(10).border_1().border_color(t.border).bg(t.background)
      .child(h_flex().id(`${row.id}-head`).role("button").accessibility_label(`${open ? "Hide" : "Show"} ${row.kind === "tool" ? row.title : "thinking"}`).h(30).px(10).gap(8).items_center().cursor_pointer().on_click((_e, cx) => flip(cx))
        .child(div().size(7).flex_none().rounded_full().bg(row.kind === "tool" ? t[STATUS[row.status]] ?? t.dim : t.dim))
        .child(div().flex_1().min_w(0).truncate().text_size(12.5).font_family(row.kind === "tool" ? MONO : "Geist").text_color(t.muted).child(row.kind === "tool" ? row.title : "Thinking"))
        .child(div().text_size(11).text_color(t.dim).child(!body ? "" : open ? "Hide" : "Show")))
      .when(open && Boolean(body), (e) => e.child(div().px(10).pb(10).text_size(12).font_family(MONO).text_color(t.muted).child(body)));
  }

  permission(ask, t) {
    return v_flex().id("permission").w_full().max_w(WIDTH).flex_none().p(14).gap(10).rounded(14).border_1().border_color(t.blocked).bg(t.surface)
      .child(div().id("permission-title").max_h(66).overflow_y_scroll().font_medium().child(ask.title))
      .when(ask.body.length > 600 || ask.body.split("\n").length > 8, (e) => e.child(div().text_size(12).text_color(t.blocked).child("Long request: scroll to read all of it before you answer.")))
      .child(div().id("permission-body").max_h(190).overflow_y_scroll().p(10).rounded(8).bg(t.canvas).font_family(MONO).text_size(12).child(ask.body))
      .child(h_flex().flex_wrap().gap(8).children(ask.options.map((o) =>
        this.button(`answer-${ask.id}-${o.id}`, o.name, t, (cx) => { if (Date.now() - this.askedAt > GUARD_MS) this.put({ do: "answer", id: ask.id, option: o.id }, cx); }, o.kind === "allow_once"))));
  }

  popover(found, t) {
    return v_flex().id("commands").absolute().bottom(8).left(0).w_full().max_h(290).overflow_y_scroll().track_scroll(this.list).p(5).rounded(12)
      .border_1().border_color(t.border).bg(t.popover).shadow_lg()
      .children(found.map((c, i) => h_flex().id(`command-${c.text}`).role("button").accessibility_label(c.text).w_full().h(30).flex_none().px(9).gap(10).items_center().rounded(8).cursor_pointer()
        .when(i === this.at, (e) => e.bg(t.hover)).hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.pick(c, cx))
        .child(div().flex_none().max_w(320).truncate().font_family(MONO).text_size(12.5).child(c.hint ? `${c.text} ${c.hint}` : c.text))
        .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.dim).child(c.about.replace(/\s+/g, " ")))));
  }

  render() {
    const t = theme();
    if (props()?.chip) return this.chip(t);
    if (!this.dir) return this.picker(t);
    if (!this.input) return div();
    this.arrive();
    const s = this.state, act = s && doing(s), status = this.status, busy = status === "working" || status === "blocked";
    const use = s?.usage?.size ? ` · ${Math.round((s.usage.used / s.usage.size) * 100)}% context` : "";
    const error = this.error ?? s?.error ?? s?.notice, who = this.who(), found = status === "ended" ? [] : this.found();
    return v_flex().id("parley").size_full().min_h(0).bg(t.canvas).text_color(t.foreground).text_size(14)
      // The last child is the foot, empty when the agent is, so there's always an item to scroll to.
      .child(v_flex().id("thread").flex_1().min_h(0).overflow_y_scroll().track_scroll(this.scroll).px(24).py(18).gap(12).items_center()
        .children((s?.rows ?? []).map((r) => this.row(r, t).max_w(WIDTH))).child(v_flex().id("foot").w_full().min_h(1).flex_none().items_center().children(act ? [this.typing(act, t)] : [])))
      .child(v_flex().w_full().flex_none().items_center().px(24).pb(14).gap(10)
      .children(s?.permission && status !== "ended" ? [this.permission(s.permission, t)] : [])
      // Nothing tall, so the list hangs above the box without moving the thread.
      .child(div().relative().w_full().max_w(WIDTH).h(0).flex_none().when(found.length > 0, (e) => e.child(this.popover(found, t))))
      .child(LIST_KEYS.reduce((e, k) => e.on_action(`parley_${k}`, (_e, cx) => this.key(k, cx)), v_flex().key_context(found.length ? "ParleyList" : "Parley").on_action("parley_leave", (_e, cx) => this.leave(cx)))
        .w_full().max_w(WIDTH).flex_none().rounded(14).border_1().border_color(t.border).bg(t.surface)
        .child(h_flex().items_start().px(14).pt(12).pb(6).gap(10).child(this.icon(who, 20, t)).child(div().flex_1().min_w(0).child(Textarea.new(this.input).accessibility_label("Message").w_full().text_size(14).text_color(t.foreground))))
        .child(h_flex().h(42).px(12).gap(8).items_center()
          .child(div().size(7).flex_none().rounded_full().bg(t[status] ?? t.dim))
          .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(error ? t.blocked : t.dim)
            .child(error ?? `${who.name} ${status}${s?.queued ? ` · ${s.queued} queued` : ""}${use}`))
          .when(status !== "ended" && Boolean(this.agents[props()?.agent ?? s?.agent]?.resume), (e) => e.child(this.button("to-terminal", "Terminal", t, (cx) => this.toTerminal(cx))))
          .when(busy, (e) => e.child(this.button("stop", "Stop", t, (cx) => this.put({ do: "stop" }, cx))))
          .when(status !== "ended", (e) => e.child(this.button("send", "Send", t, (cx) => this.send(cx), true))))));
  }
}
