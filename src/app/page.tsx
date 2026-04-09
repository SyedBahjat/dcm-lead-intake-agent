"use client";

import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";

type Provider = "gemini" | "claude";

type LeadResponse = {
  lead_quality: "hot" | "warm" | "cold";
  summary: string;
  suggested_response: string;
};

type ResultMeta = {
  data: LeadResponse;
  providerUsed: Provider | null;
  fallbackNotice: string | null;
};

const QUALITY_BADGE_CLASS: Record<LeadResponse["lead_quality"], string> = {
  hot: "bg-red-100 text-red-800 border-red-200 hover:bg-red-100",
  warm: "bg-amber-100 text-amber-800 border-amber-200 hover:bg-amber-100",
  cold: "bg-sky-100 text-sky-800 border-sky-200 hover:bg-sky-100",
};

export default function Home() {
  const [name, setName] = useState("");
  const [service, setService] = useState("");
  const [message, setMessage] = useState("");
  const [provider, setProvider] = useState<Provider>("gemini");
  // Honeypot — must stay empty. Bots fill every field; humans never see this.
  const [companyWebsite, setCompanyWebsite] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ResultMeta | null>(null);

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    setResult(null);

    try {
      const res = await fetch("/api/lead", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          service,
          message,
          provider,
          company_website: companyWebsite,
        }),
      });

      const data = await res.json();

      if (!res.ok) {
        setError(data.error ?? "Something went wrong.");
        return;
      }

      const providerUsedHeader = res.headers.get("x-provider-used");
      const fallbackHeader = res.headers.get("x-provider-fallback");
      const providerUsed: Provider | null =
        providerUsedHeader === "gemini" || providerUsedHeader === "claude"
          ? providerUsedHeader
          : null;

      const fallbackNotice =
        fallbackHeader && providerUsed
          ? `You requested ${provider}, but the server doesn't have an ${
              provider === "claude" ? "ANTHROPIC_API_KEY" : "GOOGLE_GENERATIVE_AI_API_KEY"
            } configured. Falling back to ${providerUsed}.`
          : null;

      setResult({
        data: data as LeadResponse,
        providerUsed,
        fallbackNotice,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Network error");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="min-h-screen bg-zinc-50 px-4 py-12 dark:bg-zinc-950">
      <div className="mx-auto flex max-w-2xl flex-col gap-6">
        <header className="space-y-2">
          <h1 className="text-3xl font-semibold tracking-tight">
            Lead Intake Agent
          </h1>
          <p className="text-zinc-600 dark:text-zinc-400">
            Submit a lead. A 3-agent Mastra workflow (Gemini or Claude)
            classifies it, summarizes the intent, and drafts a reply — all in
            one round trip.
          </p>
        </header>

        <Card>
          <CardHeader>
            <CardTitle>New lead</CardTitle>
            <CardDescription>
              Fill in the form to run the workflow.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSubmit} className="flex flex-col gap-4">
              {/*
                Honeypot field. Hidden from humans (off-screen + tab-skipped +
                aria-hidden + autocomplete off) but bots that auto-fill every
                input will populate it. Server silently rejects any submission
                where it's non-empty.
              */}
              <div
                aria-hidden="true"
                style={{
                  position: "absolute",
                  left: "-10000px",
                  width: "1px",
                  height: "1px",
                  overflow: "hidden",
                }}
              >
                <label htmlFor="company_website">
                  Company website (leave blank)
                </label>
                <input
                  id="company_website"
                  name="company_website"
                  type="text"
                  tabIndex={-1}
                  autoComplete="off"
                  value={companyWebsite}
                  onChange={(e) => setCompanyWebsite(e.target.value)}
                />
              </div>

              <div className="flex flex-col gap-2">
                <Label htmlFor="name">Name</Label>
                <Input
                  id="name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Jane Doe"
                  required
                  disabled={loading}
                />
              </div>

              <div className="flex flex-col gap-2">
                <Label htmlFor="service">Service needed</Label>
                <Input
                  id="service"
                  value={service}
                  onChange={(e) => setService(e.target.value)}
                  placeholder="Roofing, plumbing, web design…"
                  required
                  disabled={loading}
                />
              </div>

              <div className="flex flex-col gap-2">
                <Label htmlFor="message">Message</Label>
                <Textarea
                  id="message"
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  placeholder="Describe what you need…"
                  rows={5}
                  required
                  disabled={loading}
                />
              </div>

              {/* Provider toggle */}
              <fieldset className="flex flex-col gap-2" disabled={loading}>
                <legend className="text-sm font-medium leading-none mb-2">
                  LLM provider
                </legend>
                <div className="flex flex-wrap gap-2">
                  {(["gemini", "claude"] as const).map((p) => {
                    const active = provider === p;
                    return (
                      <button
                        key={p}
                        type="button"
                        onClick={() => setProvider(p)}
                        aria-pressed={active}
                        className={`flex-1 rounded-md border px-4 py-2 text-sm font-medium transition-colors ${
                          active
                            ? "border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-900"
                            : "border-zinc-200 bg-white text-zinc-700 hover:border-zinc-400 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300"
                        }`}
                      >
                        {p === "gemini" ? "Google Gemini" : "Anthropic Claude"}
                      </button>
                    );
                  })}
                </div>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  Claude requires <code>ANTHROPIC_API_KEY</code> to be set on the
                  server. If it&apos;s missing, the request silently falls back to
                  Gemini and shows a notice in the result.
                </p>
              </fieldset>

              <Button type="submit" disabled={loading} className="w-full sm:w-auto">
                {loading ? "Processing…" : "Submit lead"}
              </Button>
            </form>
          </CardContent>
        </Card>

        {error && (
          <Card className="border-red-200 bg-red-50 dark:bg-red-950/20">
            <CardContent className="pt-6">
              <p className="text-sm text-red-800 dark:text-red-200">{error}</p>
            </CardContent>
          </Card>
        )}

        {result && (
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between gap-4">
                <div className="flex flex-col gap-1">
                  <CardTitle>Workflow result</CardTitle>
                  {result.providerUsed && (
                    <CardDescription>
                      Generated with{" "}
                      <span className="font-medium">
                        {result.providerUsed === "claude"
                          ? "Anthropic Claude"
                          : "Google Gemini"}
                      </span>
                    </CardDescription>
                  )}
                </div>
                <Badge
                  variant="outline"
                  className={QUALITY_BADGE_CLASS[result.data.lead_quality]}
                >
                  {result.data.lead_quality.toUpperCase()}
                </Badge>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              {result.fallbackNotice && (
                <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
                  {result.fallbackNotice}
                </div>
              )}

              <section>
                <h3 className="mb-1 text-sm font-medium text-zinc-500 uppercase tracking-wide">
                  Summary
                </h3>
                <p className="text-zinc-900 dark:text-zinc-100">
                  {result.data.summary}
                </p>
              </section>

              <section>
                <h3 className="mb-1 text-sm font-medium text-zinc-500 uppercase tracking-wide">
                  Suggested response
                </h3>
                <p className="whitespace-pre-wrap text-zinc-900 dark:text-zinc-100">
                  {result.data.suggested_response}
                </p>
              </section>

              <details className="rounded-md border border-zinc-200 bg-zinc-50 p-3 text-xs dark:border-zinc-800 dark:bg-zinc-900">
                <summary className="cursor-pointer font-medium text-zinc-600 dark:text-zinc-400">
                  Raw JSON response
                </summary>
                <pre className="mt-2 overflow-x-auto text-zinc-800 dark:text-zinc-200">
                  {JSON.stringify(result.data, null, 2)}
                </pre>
              </details>
            </CardContent>
          </Card>
        )}
      </div>
    </main>
  );
}
