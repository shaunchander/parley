# In a Herdr pane, typing just the name of an agent in agents.json that has a TUI opens it as a Parley chat.
# With arguments, or outside Herdr, nothing changes. `command claude` always gives the TUI.
# An alias of the same name is yours, so it's left alone.
_parley_dir=${${(%):-%x}:A:h}
for _parley in $(sed -nE 's/^  "([a-z0-9-]+)":.*"tui".*/\1/p' "$_parley_dir/agents.json"); do
  (( ${+aliases[$_parley]} )) && continue
  eval "$_parley() { if [[ \$# -eq 0 && -n \$HC_TERMINAL_ID && -t 0 && -t 1 ]]; then node ${(q)_parley_dir}/parley.mjs $_parley; else command $_parley \"\$@\"; fi; }"
done
unset _parley _parley_dir
