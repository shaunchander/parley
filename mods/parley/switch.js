// Asks a terminal's launcher to show its session as a chat. `dir` is the terminal's `parley` label. See parley.mjs.
import { notify, readTextFile, writeTextFile } from "herdr";

export function toChat(pane, dir, cx) {
  const say = (body) => notify({ title: "Parley", body });
  if (pane.status === "working" || pane.status === "blocked") { say("Wait for the turn to finish first"); return; }
  const look = async () => JSON.parse(await readTextFile(`${dir}/launcher.json`).catch(() => null) ?? "null");
  cx.spawn(async (cx) => {
    const was = await look();
    if (was?.side !== "terminal") { say(was ? "Still switching, try again in a moment" : "This pane's Parley session has ended"); return; }
    await writeTextFile(`${dir}/ask/${Date.now()}.json`, JSON.stringify({ do: "swap", run: was.run }), null);
    // It says why if it can't.
    cx.timer.after(1500, (cx) => cx.spawn(async () => {
      const now = await look();
      if (now?.side === "terminal" && now.note && now.at !== was.at) say(now.note);
    }));
  });
}
