// compaction-effort: send a compaction request with the same
// reasoning effort as the session it summarizes.
//
// Qwen4's chat template writes "Reasoning effort is set to <effort>." on the
// first line of the system prompt. A compaction request carries no effort, so
// the server renders its default and the prompt diverges from the session's
// cached prefix at its first tokens: the whole conversation is prefilled again.
// This plugin copies the effort of the session's latest assistant turn into
// the compaction request, so the prompt stays token-identical to the cached one.
//
// Options (plugins entry: { "package": "opencode-compaction-effort", "options": { … } }):
//   providers:      provider IDs to act on (default: every provider)
//   thinkingBudget: thinking_token_budget for compaction requests (default:
//                   none). Sent as a raw body field, which Splash reads.
//   debug:          log what the plugin does (default false)
import type { Plugin } from "@opencode/plugin"

// Variant names that are reasoning efforts (as Splash's launcher defines them).
const EFFORTS = new Set(["none", "minimal", "low", "medium", "high", "xhigh", "max"])

type Options = { providers?: string[]; thinkingBudget?: number; debug?: boolean }

const plugin: Plugin.Plugin = {
  id: "compaction-effort",
  async setup(ctx) {
    const options = (ctx.options ?? {}) as Options
    const log = (...args: unknown[]) => {
      if (options.debug || process.env.COMPACTION_EFFORT_DEBUG) console.error("[compaction-effort]", ...args)
    }
    const applies = (providerID: string) => !options.providers || options.providers.includes(providerID)

    // The variant of the session's latest assistant turn, or undefined.
    const sessionVariant = async (sessionID: string): Promise<string | undefined> => {
      const messages = (await ctx.session.context({ sessionID })) as readonly any[]
      for (let i = messages.length - 1; i >= 0; i--) {
        const message = messages[i]
        if (message?.type === "assistant" && message.model?.variant) return message.model.variant
      }
      return undefined
    }

    // sessionID -> effort chosen for its pending compaction request.
    const pending = new Map<string, string>()

    await ctx.session.hook("compaction", async (event) => {
      if (!applies(event.model.providerID)) return
      const variant = await sessionVariant(event.sessionID)
      // A session on no variant ("default") sends no effort at all, and so
      // does its compaction already: nothing to align.
      if (!variant || !EFFORTS.has(variant)) {
        log("session", event.sessionID, "variant", variant, "sets no effort; leaving the request as is")
        return
      }
      // The variants Splash's launcher (and most configs) define are named
      // after the effort they set.
      event.options.reasoningEffort = variant
      pending.set(event.sessionID, variant)
      log("compaction of", event.sessionID, "-> reasoningEffort", variant)
    })

    // Belt and braces: make sure the body carries the effort (and the optional
    // thinking budget), whatever the protocol did with the option above.
    await ctx.session.hook("http.request", async (event: any) => {
      if (event.kind !== "compaction") return
      const effort = pending.get(event.sessionID)
      pending.delete(event.sessionID)
      if (!effort && options.thinkingBudget === undefined) return
      const request: Request = event.request
      if (!request.headers.get("content-type")?.includes("json")) return
      let body: any
      try {
        body = await request.clone().json()
      } catch {
        return
      }
      if (!body || typeof body !== "object" || !Array.isArray(body.messages)) return
      if (effort && body.reasoning_effort === undefined) body.reasoning_effort = effort
      if (options.thinkingBudget !== undefined) body.thinking_token_budget = options.thinkingBudget
      event.request = new Request(request, { body: JSON.stringify(body) })
      log("compaction body: reasoning_effort", body.reasoning_effort, "thinking_token_budget", body.thinking_token_budget)
    })
  },
}

export default plugin
