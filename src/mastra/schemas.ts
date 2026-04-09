import { z } from "zod";

/**
 * Raw form input from the lead intake UI / API.
 *
 * Length caps are deliberate — without them, an attacker could send a 10MB
 * `message` and burn the project's Gemini token budget on a single request.
 */
export const leadInputSchema = z.object({
  name: z.string().min(1, "name is required").max(100, "name is too long"),
  service: z
    .string()
    .min(1, "service is required")
    .max(100, "service is too long"),
  message: z
    .string()
    .min(1, "message is required")
    .max(2000, "message is too long (max 2000 chars)"),
});
export type LeadInput = z.infer<typeof leadInputSchema>;

/**
 * Name of the honeypot field rendered (invisibly) in the form.
 * Bots fill every field on a form; humans don't see this one. If it
 * arrives non-empty, the route silently returns a fake success so the
 * bot doesn't learn it's been caught.
 */
export const HONEYPOT_FIELD = "company_website" as const;

/** Output of the qualifier agent. */
export const qualitySchema = z.object({
  lead_quality: z.enum(["hot", "warm", "cold"]),
  reasoning: z
    .string()
    .describe("Brief internal justification for the classification."),
});
export type LeadQuality = z.infer<typeof qualitySchema>;

/** Output of the summarizer agent. */
export const summarySchema = z.object({
  summary: z
    .string()
    .describe("One concise sentence (max 20 words) summarizing the lead's intent."),
});
export type LeadSummary = z.infer<typeof summarySchema>;

/** Output of the responder agent. */
export const responderSchema = z.object({
  suggested_response: z
    .string()
    .describe("A short friendly reply (2-4 sentences) addressed to the lead by name."),
});
export type LeadResponderOutput = z.infer<typeof responderSchema>;

/**
 * Final API response shape — matches the spec in task.txt exactly:
 * { lead_quality, summary, suggested_response }
 */
export const leadResponseSchema = z.object({
  lead_quality: z.enum(["hot", "warm", "cold"]),
  summary: z.string(),
  suggested_response: z.string(),
});
export type LeadResponse = z.infer<typeof leadResponseSchema>;
