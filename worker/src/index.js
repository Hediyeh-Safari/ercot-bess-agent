import Anthropic from "@anthropic-ai/sdk";
import { DurableObject } from "cloudflare:workers";
import { SYSTEM, makeTools } from "./tools.js";

const MAX_LENGTH = 400;

/** Counts questions. One instance handles all requests, so two at once cannot both take the last. */
export class Limiter extends DurableObject {
  async take(key, limit) {
    const total = "total:" + new Date().toISOString().slice(0, 7);
    const used = (await this.ctx.storage.get(key)) ?? 0;
    const all = (await this.ctx.storage.get(total)) ?? 0;
    if (used >= limit) return { ok: false, reason: "limit" };
    if (all >= this.env.MONTHLY_QUESTIONS) return { ok: false, reason: "closed" };
    await this.ctx.storage.put({ [key]: used + 1, [total]: all + 1 });
    return { ok: true, left: limit - used - 1, total };
  }

  async giveBack(key, total) {
    for (const k of [key, total]) {
      const n = (await this.ctx.storage.get(k)) ?? 0;
      await this.ctx.storage.put(k, Math.max(0, n - 1));
    }
  }

  async left(key, limit) {
    return Math.max(0, limit - ((await this.ctx.storage.get(key)) ?? 0));
  }
}

/** Codes look like "first-code:20,second-code:50": a name and how many questions it allows. */
function findCode(env, code) {
  for (const entry of (env.ACCESS_CODES ?? "").split(",")) {
    const [name, limit] = entry.trim().split(":");
    if (name && name === code) return { key: "code:" + name, limit: Number(limit) || 0 };
  }
  return null;
}

/** Visitors are counted by a salted hash of their address; the address itself is not stored. */
async function visitor(request, env) {
  const text = env.ANTHROPIC_API_KEY + (request.headers.get("cf-connecting-ip") ?? "unknown");
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  const id = [...new Uint8Array(hash)].slice(0, 12).map((b) => b.toString(16).padStart(2, "0")).join("");
  return { key: "visitor:" + id, limit: env.FREE_QUESTIONS };
}

async function answer(question, env) {
  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, baseURL: env.ANTHROPIC_BASE_URL });
  const message = await client.beta.messages.toolRunner({
    model: env.MODEL,
    max_tokens: 4000,
    max_iterations: 6,
    system: SYSTEM,
    output_config: { effort: "low" },
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    tools: makeTools(env.PLAN_URL),
    messages: [{ role: "user", content: question }],
  });
  if (message.stop_reason !== "end_turn") throw new Error("stopped: " + message.stop_reason);
  return message.content.filter((b) => b.type === "text").map((b) => b.text).join("").trim();
}

export default {
  async fetch(request, env) {
    const headers = { "access-control-allow-origin": env.SITE, "access-control-allow-headers": "content-type", vary: "origin" };
    const reply = (body, status = 200) => Response.json(body, { status, headers });
    if (request.method === "OPTIONS") return new Response(null, { headers });
    const path = new URL(request.url).pathname;
    const limiter = env.LIMITER.getByName("all");

    if (request.method === "GET" && path === "/status") {
      const { key, limit } = await visitor(request, env);
      return reply({ left: await limiter.left(key, limit) });
    }
    if (request.method !== "POST" || path !== "/ask") return reply({ error: "not_found" }, 404);
    if (request.headers.get("origin") !== env.SITE) return reply({ error: "wrong_site" }, 403);

    const { question, code } = await request.json().catch(() => ({}));
    if (typeof question !== "string" || !question.trim() || question.length > MAX_LENGTH) {
      return reply({ error: "bad_question" }, 400);
    }
    const who = code ? findCode(env, code) : await visitor(request, env);
    if (!who) return reply({ error: "bad_code" }, 403);
    const turn = await limiter.take(who.key, who.limit);
    if (!turn.ok) return reply({ error: turn.reason === "limit" && code ? "code_used" : turn.reason }, 429);
    try {
      return reply({ answer: await answer(question.trim(), env), left: turn.left });
    } catch (error) {
      console.error(error);
      await limiter.giveBack(who.key, turn.total);
      return reply({ error: "failed" }, 502);
    }
  },
};
