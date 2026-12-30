"use client";
import { useEffect } from "react";
import { Button, Empty } from "@/components/ui";
import { newerBuild, reloadFor } from "@/lib/update";
export default function ErrorPage({ error, reset }: { error: Error; reset: () => void }) {
  // A page left open during an update asks for files that are gone. The new version fixes that by itself.
  useEffect(() => { void newerBuild().then((b) => { if (b) reloadFor(b); }, () => {}); }, [error]);
  return <Empty title="This page stopped working" action={<Button onClick={reset}>Reload this page</Button>}><p>Running strategies are not affected. They run in the engine, not in this window.</p><p className="mt-2 font-mono text-xs text-ink3">{error.message}</p></Empty>;
}
