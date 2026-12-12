# opencode-compaction-effort

An [OpenCode](https://opencode.ai) 2.x plugin that sends compaction requests with
the same reasoning effort as the session they summarize, so a local inference
server can reuse its cached prefix instead of prefilling the whole conversation
again.

## The problem

Some chat templates write the reasoning effort into the prompt itself. Qwen4's
template, for example, starts the system prompt with:

```
Reasoning effort is set to high.
```

OpenCode sends the session's turns with the effort of the selected variant
(`#high`, `#low`, …), but it sends the compaction request with no effort at all.
The server then renders its default effort, the prompt differs from the cached
one within its first few tokens, and nothing of the conversation can be reused.
At 190K tokens on a laptop that is minutes of prefill for every compaction, and
the same happens to a manual `/compact`.

Setting `agent.compaction.variant` does not help: OpenCode ignores it during
compaction ([anomalyco/opencode#41578](https://github.com/anomalyco/opencode/issues/41578)),
and a fixed variant would be wrong for sessions on another effort anyway.

## What the plugin does

When a session is compacted, the plugin looks up the variant of the session's
latest assistant turn and, when it is a reasoning effort (`none`, `minimal`,
`low`, `medium`, `high`, `xhigh`, `max`), sets it on the compaction request: as
the `reasoningEffort` option and, if the request body still lacks it, as
`reasoning_effort` in the body. The rendered prompt is then token-identical to the
session's cached prefix up to the summary instruction.

A session with no variant sends no effort, and neither does its compaction: the
plugin leaves those requests alone.

## Measured effect

Splash 1.8.0, Qwen4-35B-A3B (GGUF), M4 Pro, a ~9K-token test session compacted
manually, prompt tokens served from the cache:

| Session variant | Without the plugin | With the plugin |
|---|---|---|
| `high` | 0 (13,298 prefilled) | 8,896 (597 prefilled) |
| `low` | — | 8,832 (591 prefilled) |
| `none` | — | 8,768 (610 prefilled) |
| no variant | already aligned | 8,576 (593 prefilled) |

In a real session the automatic compaction at ~195K tokens took about 1 second
of prefill (195,072 of 195,832 tokens from the cache) instead of several minutes.

## Install

```sh
opencode plugin add opencode-compaction-effort
```

or add it to `opencode.json`:

```json
{ "plugins": ["opencode-compaction-effort"] }
```

To try it without npm, copy `index.ts` to
`~/.config/opencode/plugins/compaction-effort/index.ts`.

## Options

```json
{
  "plugins": [
    {
      "package": "opencode-compaction-effort",
      "options": { "providers": ["splash"], "debug": true }
    }
  ]
}
```

| Option | Default | Meaning |
|---|---|---|
| `providers` | every provider | Provider IDs to act on |
| `thinkingBudget` | none | `thinking_token_budget` to send with compaction requests (a raw body field some servers read). Experimental, not tested |
| `debug` | `false` | Log what the plugin does to stderr; the environment variable `COMPACTION_EFFORT_DEBUG=1` does the same |

## When you need it

- A local server with a prefix cache: Splash, llama.cpp, vLLM, SGLang, MLX
  servers, and so on. Hosted APIs cache differently and are mostly unaffected.
- A chat template that renders the effort into the prompt (Qwen4 and others
  with a "reasoning effort" line), or any template whose rendering depends on
  the effort.
- Sessions run on a variant that sets the effort.

If your server logs a cache miss (or a few thousand cached tokens) on
compaction requests while ordinary turns hit the cache, this is a likely cause.

## Limits

- The variant name must be the effort name, as in Splash's launcher config and
  most configs. Variants with other names are left alone.
- The plugin does not touch anything else in the request. A compaction can
  still miss the cache for other reasons, for example when OpenCode falls back
  to a shortened transcript because the conversation no longer fits.

## License

MIT
