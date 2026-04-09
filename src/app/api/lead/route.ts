import { NextResponse } from "next/server";
import { RequestContext } from "@mastra/core/request-context";
import { mastra } from "@/mastra";
import { HONEYPOT_FIELD, leadInputSchema } from "@/mastra/schemas";
import {
  DEFAULT_PROVIDER,
  PROVIDERS,
  isProviderAvailable,
  envVarFor,
  type Provider,
} from "@/mastra/providers";
import { PROVIDER_CONTEXT_KEY } from "@/mastra/workflows/lead-intake-workflow";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";

/* -------------------------------------------------------------------------- */
/*  POST /api/lead                                                             */
/* -------------------------------------------------------------------------- */
/**
 * Body: {
 *   name: string,
 *   service: string,
 *   message: string,
 *   provider?: "gemini" | "claude"   // optional, defaults to "gemini"
 * }
 *
 * Provider selection:
 *   - If `provider` is omitted, uses the default (gemini).
 *   - If `provider` is "claude" but ANTHROPIC_API_KEY is not set on the
 *     server, the route silently falls back to Gemini and surfaces this
 *     in the `X-Provider-Fallback` response header so the UI can warn the user.
 *   - The actual provider used is always returned in `X-Provider-Used`.
 *
 * Tier-1 abuse protections (in order of execution):
 *   1. Reject oversized request bodies before parsing      → memory DoS
 *   2. Origin / Referer check for browser submissions      → casual CSRF
 *   3. Per-IP rate limiting (5/min, 30/hour)               → spam / brute force
 *   4. Honeypot field — bots fill it, humans don't        → bot spam
 *   5. Strict input validation with length caps            → token-budget DoS
 *   6. Generic error responses, full details in logs       → info leakage
 *
 * Multi-instance deployments need a shared rate-limit store; see
 * src/lib/rate-limit.ts for the swap-in instructions.
 */

const MAX_BODY_BYTES = 16 * 1024; // 16 KB — way more than a 2000-char message needs

const securityHeaders = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Cache-Control": "no-store",
} as const;

function jsonError(message: string, status: number, extraHeaders: Record<string, string> = {}) {
  return NextResponse.json(
    { error: message },
    { status, headers: { ...securityHeaders, ...extraHeaders } },
  );
}

function jsonOk<T>(body: T, extraHeaders: Record<string, string> = {}) {
  return NextResponse.json(body, {
    headers: { ...securityHeaders, ...extraHeaders },
  });
}

/** Returns true if the request's Origin or Referer matches the request host. */
function isSameOrigin(request: Request): boolean {
  const host = request.headers.get("host");
  if (!host) return false;

  const origin = request.headers.get("origin");
  if (origin) {
    try {
      return new URL(origin).host === host;
    } catch {
      return false;
    }
  }

  const referer = request.headers.get("referer");
  if (referer) {
    try {
      return new URL(referer).host === host;
    } catch {
      return false;
    }
  }

  // No Origin and no Referer → likely a non-browser client (curl, Postman).
  // Allow it through; rate limiting still applies.
  return true;
}

/**
 * Parse the requested provider from the body and resolve it to one that's
 * actually configured server-side. Returns the requested + actual provider
 * so we can tell the client whether a fallback happened.
 */
function resolveProvider(
  body: Record<string, unknown>,
): { requested: Provider; actual: Provider; fellBack: boolean } {
  const raw = body.provider;
  const requested: Provider =
    typeof raw === "string" && (PROVIDERS as readonly string[]).includes(raw)
      ? (raw as Provider)
      : DEFAULT_PROVIDER;

  if (isProviderAvailable(requested)) {
    return { requested, actual: requested, fellBack: false };
  }

  // Requested provider isn't configured — fall back to the default if it is,
  // otherwise fail loudly (server is misconfigured).
  if (isProviderAvailable(DEFAULT_PROVIDER)) {
    return { requested, actual: DEFAULT_PROVIDER, fellBack: true };
  }

  throw new Error(
    `No LLM provider is configured. Set ${envVarFor(DEFAULT_PROVIDER)} or ${envVarFor("claude")}.`,
  );
}

export async function POST(request: Request) {
  /* 1. Body size guard */
  const contentLength = Number(request.headers.get("content-length") ?? "0");
  if (contentLength > MAX_BODY_BYTES) {
    return jsonError("Request body too large", 413);
  }

  /* 2. Origin / Referer check */
  if (!isSameOrigin(request)) {
    return jsonError("Cross-origin requests are not allowed", 403);
  }

  /* 3. Rate limit */
  const ip = getClientIp(request);
  const limit = checkRateLimit(ip);
  if (!limit.ok) {
    return jsonError(
      `Too many requests. Try again in ${limit.retryAfterSeconds}s.`,
      429,
      { "Retry-After": String(limit.retryAfterSeconds) },
    );
  }

  /* 4. Parse JSON */
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return jsonError("Invalid JSON body", 400);
  }
  if (typeof raw !== "object" || raw === null) {
    return jsonError("Invalid request body", 400);
  }
  const body = raw as Record<string, unknown>;

  /* 5. Honeypot — silent fake success if a bot filled the hidden field */
  const honeypotValue = body[HONEYPOT_FIELD];
  if (typeof honeypotValue === "string" && honeypotValue.length > 0) {
    console.warn(`[lead-intake] honeypot triggered for ip=${ip}`);
    return jsonOk({
      lead_quality: "warm",
      summary: "Thanks for your message — we'll get back to you shortly.",
      suggested_response:
        "Thanks for reaching out! We've received your message and will be in touch.",
    });
  }

  /* 6. Validate input shape + length caps */
  const parsed = leadInputSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "Invalid input",
        details: parsed.error.flatten().fieldErrors,
      },
      { status: 400, headers: securityHeaders },
    );
  }

  /* 7. Resolve provider (with fallback) */
  let providerChoice: ReturnType<typeof resolveProvider>;
  try {
    providerChoice = resolveProvider(body);
  } catch (err) {
    console.error("[lead-intake] provider resolution failed:", err);
    return jsonError(
      "No LLM provider is configured on the server.",
      503,
    );
  }

  /* 8. Run the workflow with provider passed via RequestContext */
  try {
    const requestContext = new RequestContext();
    requestContext.set(PROVIDER_CONTEXT_KEY, providerChoice.actual);

    const workflow = mastra.getWorkflow("leadIntakeWorkflow");
    const run = await workflow.createRun();
    const result = await run.start({
      inputData: parsed.data,
      requestContext,
    });

    if (result.status === "success") {
      const headers: Record<string, string> = {
        "X-RateLimit-Remaining-Minute": String(limit.remainingShort),
        "X-RateLimit-Remaining-Hour": String(limit.remainingLong),
        "X-Provider-Used": providerChoice.actual,
      };
      if (providerChoice.fellBack) {
        headers["X-Provider-Fallback"] =
          `requested=${providerChoice.requested}; missing=${envVarFor(providerChoice.requested)}`;
      }
      return jsonOk(result.result, headers);
    }

    if (result.status === "failed") {
      console.error("[lead-intake-workflow] failed:", result.error);
      return jsonError(
        "Lead intake workflow failed. Please try again.",
        500,
      );
    }

    console.error("[lead-intake-workflow] unexpected status:", result.status);
    return jsonError("Internal server error", 500);
  } catch (err) {
    console.error("[lead-intake-workflow] threw:", err);
    return jsonError("Internal server error", 500);
  }
}

/* Reject anything that isn't POST */
export async function GET() {
  return jsonError("Method not allowed", 405, { Allow: "POST" });
}
