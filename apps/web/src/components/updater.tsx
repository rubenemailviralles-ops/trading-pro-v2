"use client";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { STATIC } from "@/lib/links";
import { native } from "@/lib/native";
import { useWorkspace } from "@/lib/store";
import { justUpdated, newerBuild, reloadFor } from "@/lib/update";
import { Button } from "./ui";

/** What the person typed that is not stored anywhere yet. The rules editor saves by itself, so it is left out. */
const typed = new Set<HTMLInputElement | HTMLTextAreaElement>();
const working = () => {
  for (const el of typed) if (!el.isConnected) typed.delete(el);
  return [...typed].some((el) => el.value.trim()) || useWorkspace.getState().save !== "saved" || !!document.querySelector("[role=dialog],[role=alertdialog],[data-working],.animate-spin");
};

/**
 * Brings in a newly published version when the person opens the app or comes back to it. It never does so over
 * something they are in the middle of: then, or while they are using the app, it shows a button instead.
 */
export function Updater({ keysOpen }: { keysOpen: boolean }) {
  const [ready, setReady] = useState<string | null>(null), open = useRef(false);
  // In a browser, loading the page again locks the broker keys, so running strategies would wait for the PIN.
  useEffect(() => { open.current = keysOpen && !native; }, [keysOpen]);
  useEffect(() => {
    if (!STATIC) return;
    if (justUpdated()) toast.success("Updated to the newest version");
    let last = 0, used = 0, found: string | null = null, asking = false;
    const check = async (entering: boolean) => {
      if (asking || (!found && Date.now() - last < 15_000)) return;
      asking = true;
      try {
        if (!found || Date.now() - last > 60_000) { found = await newerBuild(); last = Date.now(); }
        setReady(found);
        if (found && entering && !document.hidden && !open.current && (!used || !working())) reloadFor(found);
      } catch { /* No connection. The next visit checks again. */ } finally { asking = false; }
    };
    const enter = () => { if (!document.hidden) void check(Date.now() - used > 5000); };
    const touch = () => { used = Date.now(); };
    const input = (e: Event) => { touch(); if ((e.target instanceof HTMLInputElement && !["checkbox", "radio", "range", "file"].includes(e.target.type)) || e.target instanceof HTMLTextAreaElement) typed.add(e.target); };
    const timer = setInterval(() => void check(false), 10 * 60_000);
    // "tp-open" comes from the Android app, whose page counts as visible even while the phone is locked.
    const on: [EventTarget, string, (e: Event) => void][] = [[document, "visibilitychange", enter], [window, "focus", enter], [window, "pageshow", enter], [window, "online", enter], [window, "tp-open", enter], [document, "pointerdown", touch], [document, "keydown", touch], [document, "input", input]];
    for (const [t, k, f] of on) t.addEventListener(k, f, true);
    void check(true);
    return () => { clearInterval(timer); for (const [t, k, f] of on) t.removeEventListener(k, f, true); };
  }, []);
  if (!ready) return null;
  return (
    <div role="status" className="flex shrink-0 items-center justify-between gap-3 border-b bg-raised px-4 py-2 text-sm">
      <span>A new version is ready.{keysOpen && !native && " You'll need to enter your PIN again."}</span>
      <Button size="sm" onClick={() => { if (!reloadFor(ready)) location.reload(); }}>Update now</Button>
    </div>
  );
}
