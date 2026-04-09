import { Mastra } from "@mastra/core/mastra";
import { buildAllAgents } from "./providers";
import { leadIntakeWorkflow } from "./workflows/lead-intake-workflow";

/**
 * Single Mastra instance for the app. Registers one agent per
 * (provider, role) pair so observability/tracing works for both
 * Claude and Gemini variants. The Next.js API route resolves the
 * workflow via `mastra.getWorkflow("leadIntakeWorkflow")` and the
 * workflow steps pick the right agent based on RequestContext.
 */
export const mastra = new Mastra({
  agents: buildAllAgents(),
  workflows: {
    leadIntakeWorkflow,
  },
});
