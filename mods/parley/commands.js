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
