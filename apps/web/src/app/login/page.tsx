"use client";
import { notFound } from "next/navigation";
import { useState } from "react";
import { Button, Field, Input } from "@/components/ui";
export default function Login() {
  if (process.env.NEXT_PUBLIC_STATIC === "1") notFound();
  return <Form />;
}
function Form() {
  const [password, setPassword] = useState(""), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  return (
    <form className="mx-auto mt-[22vh] w-80 space-y-4 px-4" onSubmit={async (e) => {
      e.preventDefault(); setBusy(true); setError("");
      const r = await fetch("/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password }) }).catch(() => null);
      if (r?.ok) location.assign("/"); else { setBusy(false); setError(((await r?.json().catch(() => null)) as { error?: string } | null)?.error ?? "The server can't be reached"); }
    }}>
      <h1 className="text-xl">Trading Pro</h1>
      <Field label="Password"><Input type="password" autoFocus autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} aria-invalid={!!error} /></Field>
      {error && <p role="alert" className="text-sm text-down">{error}</p>}
      <Button type="submit" variant="primary" busy={busy} disabled={!password} className="w-full">Sign in</Button>
    </form>
  );
}
