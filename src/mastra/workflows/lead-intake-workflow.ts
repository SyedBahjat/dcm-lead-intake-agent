import { createStep, createWorkflow } from "@mastra/core/workflows";
import { z } from "zod";
import {
  leadInputSchema,
  leadResponseSchema,
  qualitySchema,
  summarySchema,
  responderSchema,
  type LeadInput,
} from "../schemas";
import {
  DEFAULT_PROVIDER,
  PROVIDERS,
  getAgent,
  type Provider,
} from "../providers";

/* -------------------------------------------------------------------------- */
/*  RequestContext key — set by the API route, read by every step              */
/* -------------------------------------------------------------------------- */

export const PROVIDER_CONTEXT_KEY = "lead-intake.provider" as const;

function readProvider(
  requestContext: { get: (k: string) => unknown } | undefined,
): Provider {
  const raw = requestContext?.get(PROVIDER_CONTEXT_KEY);
  if (typeof raw === "string" && (PROVIDERS as readonly string[]).includes(raw)) {
    return raw as Provider;
  }
  return DEFAULT_PROVIDER;
}

/* -------------------------------------------------------------------------- */
/*  Helpers                                                                    */
/* -------------------------------------------------------------------------- */

/** Format the raw lead input as a single user message for an agent. */
function formatLeadAsPrompt(input: LeadInput): string {
  return [
    `Lead name: ${input.name}`,
    `Service requested: ${input.service}`,
    `Message:`,
    input.message,
  ].join("\n");
}

/* -------------------------------------------------------------------------- */
/*  Step 1 (parallel) — qualifier                                              */
/* -------------------------------------------------------------------------- */

const qualifierStep = createStep({
  id: "qualifier-step",
  inputSchema: leadInputSchema,
  outputSchema: qualitySchema,
  execute: async ({ inputData, requestContext }) => {
    const provider = readProvider(requestContext);
    const agent = getAgent(provider, "qualifier");
    const response = await agent.generate(formatLeadAsPrompt(inputData), {
      structuredOutput: { schema: qualitySchema },
    });
    return response.object;
  },
});

/* -------------------------------------------------------------------------- */
/*  Step 2 (parallel) — summarizer                                             */
/* -------------------------------------------------------------------------- */

const summarizerStep = createStep({
  id: "summarizer-step",
  inputSchema: leadInputSchema,
  outputSchema: summarySchema,
  execute: async ({ inputData, requestContext }) => {
    const provider = readProvider(requestContext);
    const agent = getAgent(provider, "summarizer");
    const response = await agent.generate(formatLeadAsPrompt(inputData), {
      structuredOutput: { schema: summarySchema },
    });
    return response.object;
  },
});

/* -------------------------------------------------------------------------- */
/*  Step 3 — responder                                                         */
/* -------------------------------------------------------------------------- */

const responderStepInputSchema = leadInputSchema.extend({
  lead_quality: qualitySchema.shape.lead_quality,
  summary: summarySchema.shape.summary,
});

const responderStep = createStep({
  id: "responder-step",
  inputSchema: responderStepInputSchema,
  outputSchema: leadResponseSchema,
  execute: async ({ inputData, requestContext }) => {
    const provider = readProvider(requestContext);
    const agent = getAgent(provider, "responder");

    const firstName = inputData.name.trim().split(/\s+/)[0] ?? inputData.name;

    const prompt = [
      `Lead first name: ${firstName}`,
      `Service requested: ${inputData.service}`,
      `Lead quality: ${inputData.lead_quality}`,
      `Internal summary: ${inputData.summary}`,
      `Original message:`,
      inputData.message,
    ].join("\n");

    const response = await agent.generate(prompt, {
      structuredOutput: { schema: responderSchema },
    });

    return {
      lead_quality: inputData.lead_quality,
      summary: inputData.summary,
      suggested_response: response.object.suggested_response,
    };
  },
});

/* -------------------------------------------------------------------------- */
/*  Workflow                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * Lead Intake Workflow.
 *
 *   ┌──────────────┐    ┌────────────────┐
 *   │ qualifier    │    │ summarizer     │   ← run in parallel,
 *   │ → quality    │    │ → summary      │     both consume raw input
 *   └──────┬───────┘    └────────┬───────┘
 *          │                     │
 *          └──────────┬──────────┘
 *                     ▼
 *           ┌──────────────────┐
 *           │   .map() join    │   ← merge parallel outputs with init data
 *           └──────────┬───────┘
 *                     ▼
 *           ┌──────────────────┐
 *           │   responder      │
 *           │ → final reply    │
 *           └──────────────────┘
 *
 * The active LLM provider is read from RequestContext on every step (see
 * PROVIDER_CONTEXT_KEY). The API route picks Claude or Gemini per request
 * and the workflow uses the right cached agent instances accordingly.
 */
export const leadIntakeWorkflow = createWorkflow({
  id: "lead-intake-workflow",
  inputSchema: leadInputSchema,
  outputSchema: leadResponseSchema,
})
  .parallel([qualifierStep, summarizerStep])
  .map(async ({ inputData, getInitData }) => {
    const init = getInitData<z.infer<typeof leadInputSchema>>();
    return {
      name: init.name,
      service: init.service,
      message: init.message,
      lead_quality: inputData["qualifier-step"].lead_quality,
      summary: inputData["summarizer-step"].summary,
    };
  })
  .then(responderStep)
  .commit();
