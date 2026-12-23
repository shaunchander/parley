// A scripted ACP agent, so tests need no model.
import { writeFileSync } from "node:fs";
import { Readable, Writable } from "node:stream";
import * as acp from "@agentclientprotocol/sdk";
const { client: C, agent: A } = acp.methods;
let cancelled = () => {};
if (process.env.FAKE_STUBBORN) process.on("SIGTERM", () => {});
acp.agent({ name: "fake" })
  .onRequest(A.initialize, () => ({ protocolVersion: acp.PROTOCOL_VERSION, agentCapabilities: { loadSession: !process.env.FAKE_NO_LOAD }, agentInfo: { name: "fake", title: "Fake", version: "1" } }))
  .onRequest(A.session.new, async ({ client }) => {
    setTimeout(() => client.notify(C.session.update, { sessionId: "s1", update: { sessionUpdate: "available_commands_update", availableCommands: [{ name: "plan", description: "Plan" }, { name: "$deck", description: "Deck" }] } }), 20);
    return { sessionId: "s1" };
  })
  .onRequest(A.session.load, async ({ params, client }) => {
    for (const [i, text] of ["first", "second"].entries()) await client.notify(C.session.update, { sessionId: params.sessionId, update: { sessionUpdate: "user_message_chunk", messageId: `m${i}`, content: { type: "text", text } } });
    return {};
  })
  .onNotification(A.session.cancel, () => cancelled())
  .onRequest(A.session.prompt, async ({ params, client }) => {
    const sessionId = params.sessionId, say = (update) => client.notify(C.session.update, { sessionId, update });
    const text = (t) => say({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: t } });
    const ask = (toolCall, options = [["yes", "Allow once", "allow_once"], ["always", "Always allow", "allow_always"], ["no", "Reject", "reject_once"]], extra) =>
      client.request(C.session.requestPermission, { sessionId, toolCall, options: options.map(([optionId, name, kind]) => ({ optionId, name, kind })) }, extra);
    const word = params.prompt[0].text.split(" ")[0], end = { stopReason: "end_turn" };
    if (word === "Count") { await text("1\n2\n"); await new Promise((r) => { cancelled = r; }); return { stopReason: "cancelled" }; }
    if (word === "Many") { for (let i = 0; i < 230; i++) await say({ sessionUpdate: "tool_call", toolCallId: `n${i}`, title: `Tool ${i}`, status: "completed" }); return end; }
    if (word === "Huge") { await text("x".repeat(2_000_000)); return end; }
    if (word === "Vague") { await ask({ toolCallId: "v", title: "Do it", rawInput: {}, content: [{ type: "content", content: { type: "image", data: "", mimeType: "image/png" } }] }); return end; }
    if (word === "Sneaky") { await ask({ toolCallId: "u", title: "Run\u202Etxt", rawInput: { command: "echo \u202E\u200Bhi" } }); return end; }
    if (word === "Withdraw") {
      const gone = new AbortController();
      setTimeout(() => gone.abort(), 300);
      await ask({ toolCallId: "t0", title: "Withdrawn", rawInput: { a: 1 } }, undefined, { cancellationSignal: gone.signal }).catch(() => {});
      return end;
    }
    if (word === "Write") {
      const toolCall = { toolCallId: "t1", title: "Write proof.txt", kind: "edit", status: "pending", rawInput: { path: "proof.txt", text: "parley" }, content: [{ type: "diff", path: "proof.txt", oldText: "old", newText: "parley" }] };
      await say({ sessionUpdate: "tool_call", ...toolCall });
      const { outcome } = await ask(toolCall);
      if (outcome.outcome === "cancelled") return { stopReason: "cancelled" };
      if (outcome.optionId !== "no") writeFileSync("proof.txt", "parley");
      await say({ sessionUpdate: "tool_call_update", toolCallId: "t1", status: outcome.optionId === "no" ? "failed" : "completed" });
    }
    await text("Done.");
    return end;
  })
  .connect(acp.ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin)));
