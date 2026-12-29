"use client";
import { Button, Empty } from "@/components/ui";
export default function ErrorPage({ error, reset }: { error: Error; reset: () => void }) {
  return <Empty title="This page stopped working" action={<Button onClick={reset}>Reload this page</Button>}><p>Running strategies are not affected. They run in the engine, not in this window.</p><p className="mt-2 font-mono text-xs text-ink3">{error.message}</p></Empty>;
}
