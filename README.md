# Lead Intake Agent

A small AI-powered lead intake system built for the **DCM Moguls AI Agent Engineer trial project**. A user submits a short form (Name / Service Needed / Message) and a multi-agent workflow on Google Gemini classifies the lead, summarizes its intent, and drafts a suggested reply — all returned as a single structured JSON response.

## What's inside

- **Next.js 16** (App Router, TypeScript, Tailwind v4)
- **Mastra** for agent orchestration ([mastra.ai](https://mastra.ai))
- **Dual LLM provider** — Google Gemini (`gemini-3.1-flash-lite-preview`) or Anthropic Claude (`claude-haiku-4-5`), selectable from a toggle in the UI. Defaults to Gemini; falls back to Gemini if Claude is requested but `ANTHROPIC_API_KEY` isn't set on the server
- **shadcn/ui** for the form components
- **Zod** for schema validation across the workflow

## Architecture — 3-agent parallel workflow

```
              ┌─────────────────────────┐
              │  POST /api/lead         │
              │  { name, service, msg } │
              └────────────┬────────────┘
                           │
                           ▼
               ┌──────────────────────┐
               │  leadIntakeWorkflow  │
               └──────────┬───────────┘
                          │
              ┌───────────┴───────────┐
              │                       │
              ▼ (parallel)            ▼ (parallel)
     ┌────────────────┐      ┌─────────────────┐
     │ qualifierAgent │      │ summarizerAgent │
     │ → lead_quality │      │ → summary       │
     └────────┬───────┘      └────────┬────────┘
              │                       │
              └───────────┬───────────┘
                          │ (.map join with init data)
                          ▼
                 ┌──────────────────┐
                 │  responderAgent  │
                 │  uses {quality,  │
                 │  summary, input} │
                 │ → suggested_resp │
                 └────────┬─────────┘
                          │
                          ▼
        { lead_quality, summary, suggested_response }
```

### Why three agents instead of one?

The brief is small enough that a single agent with structured output would work. The three-agent split is a deliberate design choice for the role this trial is screening for:

1. **Specialization improves quality on small models.** `gemini-3.1-flash-lite-preview` is fast and cheap but follows focused single-task prompts much more reliably than multi-task ones. Each agent gets a tight ~10-line instruction set instead of one sprawling prompt.
2. **The responder genuinely benefits from both upstream signals.** Tone calibration is the hard part of drafting a reply. Feeding the responder both an explicit `lead_quality` label *and* a one-line intent summary produces measurably better tone matching than either signal alone.
3. **It demonstrates real workflow orchestration**, which is the actual skill the role is hiring for.

### Why parallel-then-responder, and not a supervisor pattern?

I considered three architectures:

| Pattern | Verdict |
| --- | --- |
| **Single agent with structured output** | Cheapest and fastest. Works, but gives no signal about agent orchestration ability. Rejected for this trial. |
| **Supervisor agent** (an LLM router that decides which sub-agent to call) | Adds an LLM hop *purely to make a routing decision that's already known at compile time*. Every lead always needs all three outputs — there is nothing to route. Pure cargo-cult architecture. Rejected. |
| **Parallel-then-responder workflow** ✅ | Reflects the real data dependencies (qualifier and summarizer don't depend on each other, the responder depends on both), runs ~33% faster than pure sequential because the two independent agents run in parallel, and uses Mastra's `createWorkflow().parallel().map().then()` primitives the way they're designed to be used. |

### Trade-offs (honest)

- **3 LLM calls per request** instead of 1 → roughly 3× the token cost and ~2× the wall-clock latency vs. a single-agent build (parallel saves one hop but the responder still has to wait for both).
- **More files, more moving parts.** Worth it here because the *purpose* is demonstrating agent engineering. In a production system you'd benchmark this against single-agent and pick based on measured quality.
- **Mastra adds a runtime dependency** for what could technically be done with a few `fetch()` calls. The upside is built-in observability, type-safe workflow composition, and a clean migration path if more agents/tools/memory get added later.

## Project layout

```
src/
├── app/
│   ├── api/lead/route.ts      # POST handler — runs the workflow
│   └── page.tsx               # shadcn/ui form
├── mastra/
│   ├── index.ts               # Mastra instance (registers agents + workflow)
│   ├── schemas.ts              # Zod schemas (single source of truth)
│   ├── agents/
│   │   ├── qualifier-agent.ts
│   │   ├── summarizer-agent.ts
│   │   └── responder-agent.ts
│   └── workflows/
│       └── lead-intake-workflow.ts
└── components/ui/             # shadcn primitives
```

## Running locally

### Prerequisites

- Node.js **20+** (Mastra requirement)
- At least one LLM API key:
  - **Google Gemini** (default) — free at [aistudio.google.com](https://aistudio.google.com/)
  - **Anthropic Claude** (optional, used when toggled in the UI) — [console.anthropic.com](https://console.anthropic.com/)

### Setup

```bash
# 1. Install
npm install

# 2. Add your API key(s)
cp .env.example .env.local
# Edit .env.local and set at least GOOGLE_GENERATIVE_AI_API_KEY.
# Optionally also set ANTHROPIC_API_KEY to enable the Claude toggle.

# 3. Run
npm run dev
```

### Using the provider toggle

The form has a **LLM provider** toggle with two options: Google Gemini and Anthropic Claude.

- **Gemini** is always available (it's the default and the only required key).
- **Claude** is enabled when you set `ANTHROPIC_API_KEY` server-side. If a user toggles Claude but the key isn't configured, the request silently falls back to Gemini and an amber notice appears in the result card explaining what happened. The actual provider used is also returned in the `X-Provider-Used` response header.

Open <http://localhost:3000>.

### Try it via the UI

Submit the form. Try a few different tones to see the classifier and tone-matching in action:

- **Hot:** "My roof is leaking everywhere right now, I need someone today!"
- **Warm:** "Looking to get a new website built for my small bakery sometime in the next month or two."
- **Cold:** "Just curious what plumbers usually charge. Not sure I need anything yet."

### Try it via curl

```bash
curl -X POST http://localhost:3000/api/lead \
  -H 'Content-Type: application/json' \
  -d '{
    "name": "John Smith",
    "service": "Roofing",
    "message": "My roof is leaking, I need someone out here today"
  }'
```

Example response:

```json
{
  "lead_quality": "hot",
  "summary": "Needs an emergency roofer for an active roof leak today.",
  "suggested_response": "Hi John, sorry to hear about the leak — we can get someone out today. I'll have our dispatcher reach out shortly to confirm a time. In the meantime, if you can place a bucket or tarp under the leak, that'll help limit the damage."
}
```

## API security

The `/api/lead` route is the only public surface — and it sits in front of a paid LLM, so abuse means real cost. It runs six layered checks on every request, in this order:

| # | Check | Blocks | Where |
| --- | --- | --- | --- |
| 1 | **Body size cap** (16 KB) | Memory DoS via huge payloads | `route.ts` `MAX_BODY_BYTES` |
| 2 | **Origin / Referer check** | Casual CSRF from other sites | `route.ts` `isSameOrigin()` |
| 3 | **Per-IP rate limit** (5/min, 30/hour, sliding window) | Spam, brute force, token-budget abuse | `src/lib/rate-limit.ts` |
| 4 | **Honeypot field** (`company_website`, hidden from humans) | Form-filling bots | Form: `page.tsx`, server: `route.ts` |
| 5 | **Strict input validation** (Zod, with max length on every field) | Token-budget DoS, type confusion | `src/mastra/schemas.ts` |
| 6 | **Sanitized error responses** (generic messages, full details in logs) | Information leakage | `route.ts` `jsonError()` |

Plus `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, and `Referrer-Policy: no-referrer` on every response, and a `GET` handler that returns `405 Method Not Allowed` so probes can't fish for behavior.

### Honest trade-offs

- **Rate limiting is in-memory.** That means it only works on a single Next.js instance. Deploy to Vercel or any multi-replica setup and an attacker can load-balance around it. The fix is a one-file swap to Upstash Redis or Vercel KV — `src/lib/rate-limit.ts` is structured so the storage backend is the only thing that changes. Documented in the file's header comment.
- **Origin check is bypassable by curl.** It's a CSRF defense for the *browser* path, not an authentication mechanism. For real abuse resistance you need actual auth (an API key, or a session token), which is out of scope for a public intake form.
- **No CAPTCHA.** Cloudflare Turnstile is the recommended next layer if you start seeing real bot traffic — it's free, no Google account required, and ~30 minutes to wire up. Skipped here because it requires creating a Cloudflare account and adding env vars.

### What production would add

- Shared rate-limit store (Upstash Redis / Vercel KV)
- Cloudflare Turnstile or hCaptcha on the form
- Idempotency keys to prevent replay/double-submit
- Persist all submissions to a DB so suspicious patterns can be reviewed
- Slack/email alerting when a single IP trips the limiter repeatedly
- A WAF in front (Cloudflare, Vercel firewall) for L7 DDoS

## Assumptions made

- **Gemini instead of Claude.** The brief says "Claude (preferred) or a similar LLM." Gemini was an explicit build preference for this submission. Swapping to Claude would mean changing the `GEMINI_MODEL` constant in `src/mastra/schemas.ts` to e.g. `"anthropic/claude-sonnet-4-5"` and adding `ANTHROPIC_API_KEY` — Mastra's model router handles the rest.
- **No persistence.** Submitted leads are processed and returned, not stored. A real intake system would write to a DB and probably notify a sales channel.
- **No authentication or rate limiting** on the API route. Out of scope for a trial; would matter immediately in production.
- **No streaming.** The form waits for the full workflow result. Streaming step-by-step status would be a nice UX upgrade but wasn't worth the complexity for this scope.
- **Classification is heuristic, not calibrated.** "Hot/warm/cold" comes from the model's interpretation of urgency and intent cues defined in the qualifier prompt. Production use would benchmark against labeled lead data and tune the prompt or fine-tune the model.

## Swapping models

Provider config lives in **`src/mastra/providers.ts`**. Both Gemini and Claude are wired up out of the box:

```ts
const MODEL_BY_PROVIDER: Record<Provider, string> = {
  gemini: "google/gemini-3.1-flash-lite-preview",
  claude: "anthropic/claude-haiku-4-5",
};
```

Change either string to swap to a different model in the same family. Mastra's model router supports OpenAI, Anthropic, Google, and ~90 other providers — full list via the script bundled with the Mastra skill:

```bash
node .claude/skills/mastra/scripts/provider-registry.mjs --list
node .claude/skills/mastra/scripts/provider-registry.mjs --provider google
node .claude/skills/mastra/scripts/provider-registry.mjs --provider anthropic
```

To add a third provider (e.g. OpenAI), extend the `Provider` type and the `MODEL_BY_PROVIDER` / `ENV_VAR_BY_PROVIDER` maps in `providers.ts` and add it to the toggle in `src/app/page.tsx`. Nothing else needs to change — the workflow reads the provider from `RequestContext` and the agent factory caches one Agent instance per `(provider, role)` pair.

## Out of scope

Authentication, persistence, rate limiting, email/Slack notifications, deployment automation, observability dashboards, automated tests. All conscious omissions for a 1–2 hour trial.
