// The commands that fit the last word of the message, best first. What opens the list is whatever sign the agent's own
// commands start with. A slash command has to start the message; the others can go anywhere.
// shortcut: looks at the last word, not the one at the cursor. Use selected_range() if people edit in the middle.
export function matches(commands, text) {
  const word = text.match(/\S+$/)?.[0];
  if (!word || (word[0] === "/" && word !== text)) return [];
  const q = word.slice(1).toLowerCase(), name = (c) => c.text.slice(1).toLowerCase();
  const rank = (c) => (name(c) === q ? 0 : name(c).startsWith(q) ? 1 : 2);
  return commands.filter((c) => c.text[0] === word[0] && name(c).includes(q)).sort((a, b) => rank(a) - rank(b)).slice(0, 50);
}

// What the agent is doing, for the line under the thread. ACP has no "typing" message, so it's read from the last row.
export function doing({ status, rows }) {
  if (status === "starting") return "Starting";
  if (status !== "working") return null; // blocked waits on the person, not the agent
  const tool = rows.findLast((r) => r.kind === "tool" && (r.status === "in_progress" || r.status === "pending"));
  const last = rows.at(-1);
  // Only this turn's: a stopped turn can leave a tool unfinished.
  if (tool && rows.indexOf(tool) > rows.findLastIndex((r) => r.kind === "user")) return `Running ${tool.title}`;
  return { thought: "Thinking", text: "Writing" }[last?.kind] ?? "Working";
}

// A reply as prose and code blocks, in order. A block still being written counts as one, so it's coloured as it streams.
// shortcut: only blocks that start at the margin. Ones inside lists and quotes stay in the prose, without colour.
export function parts(text, max = 40) {
  const out = [], links = [];
  let fence = null, lines = [], blocks = 0;
  const close = (part) => { if (part.lang !== undefined || part.text.trim()) out.push(part); lines = []; };
  for (const line of text.split("\n")) {
    if (fence) {
      // The end is the same sign, at least as many, and nothing after it.
      const end = line.match(/^ {0,3}(`{3,}|~{3,})\s*$/)?.[1];
      if (end?.startsWith(fence.mark)) { close({ lang: fence.lang, text: lines.join("\n") }); fence = null; } else lines.push(line);
      continue;
    }
    // The lookaheads keep a long line from being tried again and again.
    const mark = blocks < max && line.match(/^(?:(`{3,})(?!`)([^`]*)|(~{3,})(?!~)(.*))$/);
    if (mark) {
      close({ text: lines.join("\n") }); blocks++;
      fence = { mark: mark[1] ?? mark[3], lang: (mark[2] ?? mark[4]).trim().split(/\s/)[0].toLowerCase() };
    } else { lines.push(line); if (/^ {0,3}\[[^\]]+\]:\s*\S/.test(line)) links.push(line); }
  }
  close(fence ? { lang: fence.lang, text: lines.join("\n") } : { text: lines.join("\n") });
  // A link can be used in one piece and defined in another. Repeating a definition shows nothing.
  if (links.length && blocks) for (const part of out) if (part.lang === undefined) part.text += `\n\n${links.join("\n")}`;
  return out;
}
