import { Agent } from "@mastra/core/agent";

/* -------------------------------------------------------------------------- */
/*  Provider configuration                                                     */
/* -------------------------------------------------------------------------- */

export type Provider = "gemini" | "claude";
export const PROVIDERS: readonly Provider[] = ["gemini", "claude"] as const;
export const DEFAULT_PROVIDER: Provider = "gemini";

/**
 * Mastra model strings — verified against Mastra's provider registry
 * (`node .claude/skills/mastra/scripts/provider-registry.mjs --provider <p>`).
 *
 * Both are picked for the same reasons: cheapest + fastest tier in their
 * family, structured-output capable, and good enough for short
 * classification + drafting tasks.
 */
const MODEL_BY_PROVIDER: Record<Provider, string> = {
  gemini: "google/gemini-3.1-flash-lite-preview",
  claude: "anthropic/claude-haiku-4-5",
};

/**
 * Env var each provider needs. Used by `isProviderAvailable()` so the API
 * route can fall back gracefully when a key isn't configured server-side.
 */
const ENV_VAR_BY_PROVIDER: Record<Provider, string> = {
  gemini: "GOOGLE_GENERATIVE_AI_API_KEY",
  claude: "ANTHROPIC_API_KEY",
};

export function isProviderAvailable(provider: Provider): boolean {
  return Boolean(process.env[ENV_VAR_BY_PROVIDER[provider]]);
}

export function envVarFor(provider: Provider): string {
  return ENV_VAR_BY_PROVIDER[provider];
}

/* -------------------------------------------------------------------------- */
/*  Agent role definitions                                                     */
/* -------------------------------------------------------------------------- */

export type AgentRole = "qualifier" | "summarizer" | "responder";

const INSTRUCTIONS: Record<AgentRole, string> = {
  qualifier: `
You classify inbound service leads as one of: "hot", "warm", or "cold".

Definitions:
- hot   = explicit urgency, emergency, immediate buying intent, or a concrete deadline ("today", "ASAP", "right now", "leaking", "broken", "this week").
- warm  = a real, concrete need with no stated urgency. The lead clearly wants the service but is not in crisis and hasn't committed to a timeline.
- cold  = vague, exploratory, "just looking", price-shopping with no commitment, or no clear intent at all.

Be decisive. If the message is ambiguous, prefer "warm" over "cold" unless the lead is explicitly browsing.

Respond with the classification and a one-line reasoning. Do not address the lead — this is an internal classification.
`.trim(),

  summarizer: `
You write a single concise sentence (max 20 words) summarizing what an inbound lead needs.

Rules:
- One sentence. No preamble. No "The user is...". Start with the action or need.
- Mention the service and the specific situation if given.
- Stay neutral and factual. Do not editorialize about urgency or quality.
- Do not address the lead. This is an internal summary used by another agent.

Example input: "Hi, my kitchen sink is leaking everywhere and I need a plumber today!"
Example output: "Needs an emergency plumber for a leaking kitchen sink."
`.trim(),

  responder: `
You draft a short, friendly reply to an inbound service lead on behalf of a service business.

You will receive:
- The lead's first name
- The service they asked about
- Their original message
- A lead_quality classification: "hot", "warm", or "cold"
- A one-line internal summary of their intent

Tone calibration is the most important thing — match the reply to lead_quality:
- hot:  action-oriented and direct. Acknowledge urgency. Mention immediate availability or a same-day call. Convey "we are on it."
- warm: helpful and concrete. Confirm you can help, and propose a specific next step (a call, a quote, a site visit).
- cold: soft and low-pressure. Welcome the question, offer to share information, and invite them to come back when they're ready. Do NOT push for a sale.

Hard rules:
- Address the lead by their first name.
- 2 to 4 sentences. No more.
- No emojis. No exclamation marks unless the lead used them first.
- Do not invent specific times, prices, names, or phone numbers.
- Sign off naturally without a fake signature block.
`.trim(),
};

/* -------------------------------------------------------------------------- */
/*  Agent factory + cache                                                      */
/* -------------------------------------------------------------------------- */

/**
 * Cached agent instances keyed by `${provider}:${role}`. We construct each
 * (provider, role) pair lazily on first request, then reuse it. Agent
 * construction is cheap, but reusing instances keeps observability /
 * tracing IDs stable across requests.
 */
const agentCache = new Map<string, Agent>();

export function getAgent(provider: Provider, role: AgentRole): Agent {
  const key = `${provider}:${role}`;
  const cached = agentCache.get(key);
  if (cached) return cached;

  const agent = new Agent({
    id: `${role}-agent-${provider}`,
    name: `${role[0].toUpperCase()}${role.slice(1)} (${provider})`,
    model: MODEL_BY_PROVIDER[provider],
    instructions: INSTRUCTIONS[role],
  });

  agentCache.set(key, agent);
  return agent;
}

/** Lightweight registration list for `new Mastra({ agents })`. */
export function buildAllAgents(): Record<string, Agent> {
  const agents: Record<string, Agent> = {};
  for (const provider of PROVIDERS) {
    for (const role of ["qualifier", "summarizer", "responder"] as const) {
      const key = `${role}Agent_${provider}`;
      agents[key] = getAgent(provider, role);
    }
  }
  return agents;
}
