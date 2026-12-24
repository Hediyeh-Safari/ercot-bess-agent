// Runs the real worker locally against a stand-in for the Claude API, so tests cost nothing.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { after, before, test } from "node:test";
import { unstable_startWorker as startWorker } from "wrangler";

const SITE = "https://hediyeh-safari.github.io";
let worker, api, broken = false;
const seen = [];

before(async () => {
  api = createServer((request, response) => {
    let text = "";
    request.on("data", (d) => { text += d; });
    request.on("end", () => {
      const body = JSON.parse(text);
      seen.push(body);
      const last = body.messages.at(-1).content;
      const done = Array.isArray(last) && last.some((b) => b.type === "tool_result");
      response.writeHead(broken ? 400 : 200, { "content-type": "application/json" });
      response.end(JSON.stringify(broken ? { type: "error", error: { type: "invalid_request_error", message: "no" } } : {
        id: "msg_1", type: "message", role: "assistant", model: body.model, stop_sequence: null,
        usage: { input_tokens: 1, output_tokens: 1 },
        stop_reason: done ? "end_turn" : "tool_use",
        content: done ? [{ type: "text", text: "Answer from the tool." }] : [{
          type: "tool_use", id: "toolu_1", name: "backtest_results",
          input: { hubs: ["HB_WEST"], years: [2026], hours: [2], strategies: ["spike_aware"] } }],
      }));
    });
  });
  await new Promise((ok) => api.listen(0, "127.0.0.1", ok));
  worker = await startWorker({
    config: "wrangler.jsonc",
    bindings: {
      ANTHROPIC_API_KEY: { type: "plain_text", value: "test" },
      ANTHROPIC_BASE_URL: { type: "plain_text", value: `http://127.0.0.1:${api.address().port}` },
      ACCESS_CODES: { type: "plain_text", value: "friend-of-hediyeh:2" },
      MONTHLY_QUESTIONS: { type: "json", value: 100 },
    },
    dev: { persist: false, server: { port: 0 }, inspector: false, logLevel: "error" },
  });
  await worker.ready;
});
after(async () => { await worker?.dispose(); api.close(); });

const ask = async (body, origin = SITE) => {
  const r = await worker.fetch("http://chat/ask", {
    method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify(body) });
  return { status: r.status, ...(await r.json()) };
};

test("other sites and bad questions are refused without using a question", async () => {
  assert.equal((await ask({ question: "Hi" }, "https://example.com")).status, 403);
  assert.equal((await ask({ question: "x".repeat(401) })).status, 400);
  assert.equal((await ask({ question: "Hi", code: "wrong" })).error, "bad_code");
  assert.equal(seen.length, 0);
});

test("a failed answer is not counted", async () => {
  broken = true;
  assert.equal((await ask({ question: "Hi" })).status, 502);
  broken = false;
  assert.equal((await (await worker.fetch("http://chat/status")).json()).left, 3);
});

test("the agent calls the tool and gets the real backtest rows", async () => {
  seen.length = 0;
  const r = await ask({ question: "What did HB_WEST earn in 2026?" });
  assert.equal(r.answer, "Answer from the tool.");
  assert.equal(r.left, 2);
  const result = seen[1].messages.at(-1).content.find((b) => b.type === "tool_result");
  assert.match(JSON.stringify(result.content), /revenue/);
});

test("the fourth question is refused, also when sent at the same time", async () => {
  const all = await Promise.all([1, 2, 3].map(() => ask({ question: "Again?" })));
  assert.deepEqual(all.map((r) => r.status).sort(), [200, 200, 429]);
  assert.equal((await ask({ question: "Again?" })).error, "limit");
});

test("an access code gives its own number of questions", async () => {
  const code = "friend-of-hediyeh";
  assert.equal((await ask({ question: "Hi", code })).left, 1);
  assert.equal((await ask({ question: "Hi", code })).left, 0);
  assert.equal((await ask({ question: "Hi", code })).error, "code_used");
});
