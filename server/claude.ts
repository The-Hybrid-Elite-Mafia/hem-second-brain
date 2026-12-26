import Anthropic from "@anthropic-ai/sdk";
import type { Env } from "./index";
import { Trouble } from "./trouble";
import { AI } from "./settings";
import { costOf, type Money, mostFor } from "./money";

/** The only place that talks to Claude. */
export class Claude {
  private client: Anthropic;
  /** The model that really answered. */
  answered?: string;
  constructor(env: Env, private money: Money, private job: string, private signal: AbortSignal) {
    // No silent retries: each try has to go through the money count first.
    this.client = new Anthropic({ maxRetries: 0, timeout: 12 * 60_000, apiKey: env.ANTHROPIC_API_KEY!.trim(), baseURL: env.CLAUDE_API ?? "https://api.anthropic.com" });
  }

  /** `shared` is the long part that a second question can reuse at a much lower price. */
  async ask<T>(o: { system: string; shared?: string; question: string; schema: Record<string, unknown>; maxOut: number; effort?: "low" | "medium" | "high" }): Promise<T> {
    for (let again = false; ; again = true) {
      const reply = await this.once(o);
      if (reply.stop_reason === "end_turn") {
        const text = reply.content.findLast((b) => b.type === "text")?.text ?? "";
        try {
          return JSON.parse(text) as T;
        } catch {
          // Handled like an answer in the wrong shape.
        }
      } else if (reply.stop_reason === "refusal") throw new Trouble("declined", "Claude declined this question.", 502);
      else if (reply.stop_reason === "max_tokens") throw new Trouble("too-long", "Claude's answer was too long and got cut off, so it wasn't used.", 502);
      if (again) throw new Trouble("bad-answer", "Claude's answer came back in the wrong shape twice, so it wasn't used.", 502);
    }
  }

  private async once(o: { system: string; shared?: string; question: string; schema: Record<string, unknown>; maxOut: number; effort?: "low" | "medium" | "high" }) {
    const bytes = new TextEncoder().encode(o.system + (o.shared ?? "") + o.question + JSON.stringify(o.schema)).length;
    const held = this.money.hold(this.job, mostFor(bytes, o.maxOut));
    let sent = true;
    try {
      const reply = await this.client.messages
        .stream(
          {
            model: AI.model,
            max_tokens: o.maxOut,
            output_config: { effort: o.effort ?? AI.effort, format: { type: "json_schema", schema: o.schema } },
            system: o.system,
            messages: [{ role: "user", content: [...(o.shared ? [{ type: "text" as const, text: o.shared, cache_control: { type: "ephemeral" as const } }] : []), { type: "text" as const, text: o.question }] }],
          },
          { signal: this.signal },
        )
        .finalMessage();
      this.money.settle(held, costOf(reply.usage));
      this.answered = properName(reply.model);
      return reply;
    } catch (e) {
      // An error status means Claude never started, so nothing was charged. Anything else may still be charged.
      if (e instanceof Anthropic.APIError && e.status) sent = false;
      if (!sent) this.money.settle(held, 0);
      throw plainTrouble(e);
    }
  }
}

function plainTrouble(e: unknown) {
  if (e instanceof Anthropic.APIUserAbortError) return new Trouble("stopped", "Stopped.", 499);
  if (!(e instanceof Anthropic.APIError)) return e;
  const said = e.message;
  if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) return new Trouble("claude-key", "Claude didn't accept the Claude key. Check ANTHROPIC_API_KEY in Cloudflare.", 502);
  if (e instanceof Anthropic.PaymentRequiredError || /credit balance is too low/i.test(said)) return new Trouble("no-credits", "Your Claude credits are used up until your plan renews. Nothing was bought.", 402);
  if (/reached your specified (?:workspace )?API usage limits/i.test(said) || /enforced_spend_limit_reached/.test(JSON.stringify(e.error ?? ""))) return new Trouble("console-cap", "Claude's own spending limit for this app is reached. It resets on the 1st.", 402);
  if (e instanceof Anthropic.BadRequestError) return new Trouble("claude-refused", "Claude couldn't take this request. That's a fault in the app, not your question.", 502);
  return new Trouble("claude-busy", "Claude isn't answering right now. Try again in a few minutes.", 503);
}

/** claude-sonnet-5-6 → Claude Sonnet 5.6 */
export const properName = (id: string) => {
  const m = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/.exec(id);
  return m ? `Claude ${m[1]![0]!.toUpperCase()}${m[1]!.slice(1)} ${m[2]}${m[3] ? `.${m[3]}` : ""}` : id;
};
