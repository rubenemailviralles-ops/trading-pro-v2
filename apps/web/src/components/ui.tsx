"use client";
/** shadcn-style primitives: Radix behaviour, local styling. */
import { Dialog as D, Popover as P, Select as S, Slider as Sl, Switch as Sw, Tooltip as T } from "radix-ui";
import { Check, ChevronDown, LoaderCircle, X } from "lucide-react";
import { useEffect, useState, type ButtonHTMLAttributes, type ComponentProps, type InputHTMLAttributes, type ReactNode } from "react";
import { cn } from "@/lib/format";

type Variant = "primary" | "quiet" | "ghost" | "danger" | "live";
const VARIANT: Record<Variant, string> = {
  primary: "bg-ink text-bg hover:bg-white font-semibold",
  quiet: "bg-raised text-ink hover:bg-hover border border-line2",
  ghost: "text-ink2 hover:text-ink hover:bg-raised",
  danger: "border border-down/60 text-down hover:bg-down/15",
  live: "bg-live text-bg hover:brightness-110 font-semibold",
};
export function Button({ variant = "quiet", size = "md", busy, className, children, disabled, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: "sm" | "md" | "icon"; busy?: boolean }) {
  return (
    <button type="button" disabled={disabled || busy} className={cn("inline-flex shrink-0 items-center justify-center gap-1.5 rounded-sm whitespace-nowrap transition-colors disabled:opacity-45", size === "sm" ? "h-7 px-2.5 text-sm pointer-coarse:h-9 pointer-coarse:px-3" : size === "icon" ? "size-8 pointer-coarse:size-10" : "h-8.5 px-3.5 text-sm pointer-coarse:h-11 pointer-coarse:px-4", VARIANT[variant], className)} {...p}>
      {busy && <LoaderCircle className="size-3.5 animate-spin" />}{children}
    </button>
  );
}
export const inputClass = "h-8.5 w-full pointer-coarse:h-11 rounded-sm border border-line2 bg-bg px-2.5 text-sm text-ink placeholder:text-ink3 hover:border-ink3 aria-invalid:border-down";
export const Input = ({ className, ...p }: InputHTMLAttributes<HTMLInputElement>) => <input className={cn(inputClass, className)} {...p} />;

export function Field({ label, hint, children, className }: { label: string; hint?: ReactNode; children: ReactNode; className?: string }) {
  return <label className={cn("block", className)}><span className="mb-1 block text-sm text-ink2">{label}</span>{children}{hint && <span className="mt-1 block text-xs text-ink3">{hint}</span>}</label>;
}

export function Select<V extends string>({ value, onChange, options, label, className, disabled }: { value: V; onChange: (v: V) => void; options: { value: V; label: ReactNode; hint?: string; disabled?: boolean }[]; label: string; className?: string; disabled?: boolean }) {
  return (
    <S.Root value={value} onValueChange={(v) => onChange(v as V)} disabled={disabled}>
      <S.Trigger aria-label={label} className={cn("inline-flex h-8.5 items-center justify-between gap-2 pointer-coarse:h-11 rounded-sm border border-line2 bg-bg px-2.5 text-sm hover:border-ink3 disabled:opacity-50", className)}>
        <span className="truncate"><S.Value /></span><ChevronDown className="size-3.5 shrink-0 text-ink3" />
      </S.Trigger>
      <S.Portal>
        <S.Content position="popper" sideOffset={4} className="z-50 max-h-80 min-w-(--radix-select-trigger-width) overflow-hidden rounded-md border border-line2 bg-raised p-1 shadow-xl shadow-black/40">
          <S.Viewport>
            {options.map((o) => (
              <S.Item key={o.value} value={o.value} disabled={o.disabled} className="flex cursor-pointer items-center gap-2 rounded-sm py-1.5 pr-3 pl-2 text-sm outline-none pointer-coarse:py-2.5 data-disabled:cursor-not-allowed data-disabled:opacity-40 data-highlighted:bg-hover">
                <span className="w-3.5"><S.ItemIndicator><Check className="size-3.5" /></S.ItemIndicator></span>
                <span><S.ItemText>{o.label}</S.ItemText>{o.hint && <span className="ml-2 text-xs text-ink3">{o.hint}</span>}</span>
              </S.Item>
            ))}
          </S.Viewport>
        </S.Content>
      </S.Portal>
    </S.Root>
  );
}

export function Dialog({ open, onOpenChange, title, description, children, wide }: { open: boolean; onOpenChange: (o: boolean) => void; title: string; description?: ReactNode; children: ReactNode; wide?: boolean }) {
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-40 bg-black/60" />
        <D.Content className={cn("fixed z-50 overflow-y-auto overscroll-contain border-line2 bg-panel p-5 shadow-2xl shadow-black/50 max-sm:inset-x-0 max-sm:bottom-0 max-sm:max-h-[88dvh] max-sm:rounded-t-xl max-sm:border-t max-sm:pb-[max(1.25rem,env(safe-area-inset-bottom))] max-sm:animate-[sheet_.22s_ease-out] sm:top-1/2 sm:left-1/2 sm:max-h-[90dvh] sm:w-[calc(100vw-2rem)] sm:-translate-1/2 sm:rounded-md sm:border", wide ? "sm:max-w-3xl" : "sm:max-w-md")} {...(!description && { "aria-describedby": undefined })}>
          <i className="mx-auto -mt-2 mb-3 block h-1 w-9 rounded-full bg-line2 sm:hidden" />
          <div className="mb-4 flex items-start justify-between gap-4">
            <div><D.Title className="text-lg">{title}</D.Title>{description && <D.Description className="mt-1 text-sm text-ink2">{description}</D.Description>}</div>
            <D.Close asChild><Button variant="ghost" size="icon" aria-label="Close" className="-mt-1 -mr-1"><X className="size-4" /></Button></D.Close>
          </div>
          {children}
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
export function Popover({ trigger, children, align = "end", className }: { trigger: ReactNode; children: ReactNode; align?: "start" | "end"; className?: string }) {
  return (
    <P.Root><P.Trigger asChild>{trigger}</P.Trigger><P.Portal>
      <P.Content align={align} sideOffset={6} collisionPadding={8} className={cn("z-50 rounded-md border border-line2 bg-raised p-3 shadow-xl shadow-black/40", className)}>{children}</P.Content>
    </P.Portal></P.Root>
  );
}
export function Tip({ text, children }: { text: ReactNode; children: ReactNode }) {
  return (
    <T.Root><T.Trigger asChild>{children}</T.Trigger><T.Portal>
      <T.Content sideOffset={5} collisionPadding={8} className="z-50 max-w-72 rounded-sm border border-line2 bg-raised px-2.5 py-1.5 text-xs leading-snug text-ink shadow-lg shadow-black/40">{text}</T.Content>
    </T.Portal></T.Root>
  );
}
const noHover = () => typeof window !== "undefined" && matchMedia("(hover: none)").matches;
/** An explanation: hover with a mouse, tap on a touch screen. Use Tip instead on buttons that already do something. */
export function Info({ text, children }: { text: ReactNode; children: ReactNode }) {
  const [touch, setTouch] = useState(false);
  useEffect(() => setTouch(noHover()), []);
  if (!touch) return <Tip text={text}>{children}</Tip>;
  return <P.Root><P.Trigger asChild>{children}</P.Trigger><P.Portal><P.Content side="top" sideOffset={6} collisionPadding={10} onOpenAutoFocus={(e) => e.preventDefault()} className="z-50 max-w-72 rounded-md border border-line2 bg-raised px-3 py-2 text-sm leading-snug shadow-xl shadow-black/50">{text}</P.Content></P.Portal></P.Root>;
}
export const TipProvider = ({ children }: { children: ReactNode }) => <T.Provider delayDuration={250}>{children}</T.Provider>;

export const Slider = ({ label, valueText, className, ...p }: ComponentProps<typeof Sl.Root> & { label: string; valueText?: string }) => (
  <Sl.Root className={cn("relative flex h-5 w-full touch-none items-center select-none pointer-coarse:h-11", className)} {...p}>
    <Sl.Track className="relative h-1 grow rounded-sm bg-line2"><Sl.Range className="absolute h-full rounded-sm bg-ink2" /></Sl.Track>
    <Sl.Thumb aria-label={label} aria-valuetext={valueText} className="block h-4 w-2.5 rounded-sm border border-bg bg-ink pointer-coarse:h-6 pointer-coarse:w-4" />
  </Sl.Root>
);
export const Switch = ({ label, ...p }: ComponentProps<typeof Sw.Root> & { label: string }) => (
  <Sw.Root aria-label={label} className="h-4.5 w-8 shrink-0 rounded-full bg-line2 transition-colors data-[state=checked]:bg-sel pointer-coarse:h-8 pointer-coarse:w-14" {...p}><Sw.Thumb className="block size-3.5 translate-x-0.5 rounded-full bg-ink transition-transform data-[state=checked]:translate-x-4 pointer-coarse:size-6 pointer-coarse:translate-x-1 pointer-coarse:data-[state=checked]:translate-x-7" /></Sw.Root>
);

/** Small set of mutually exclusive choices. */
export function Segmented<V extends string>({ value, onChange, options, label }: { value: V; onChange: (v: V) => void; options: { value: V; label: string }[]; label: string }) {
  return (
    <div role="group" aria-label={label} className="inline-flex shrink-0 rounded-sm border border-line2 p-0.5">
      {options.map((o) => <button key={o.value} type="button" aria-pressed={o.value === value} onClick={() => onChange(o.value)} className={cn("h-6.5 rounded-xs px-2.5 text-sm whitespace-nowrap text-ink2 hover:text-ink pointer-coarse:h-9 pointer-coarse:px-3", o.value === value && "bg-hover text-ink")}>{o.label}</button>)}
    </div>
  );
}
export function Notice({ kind = "info", children, action }: { kind?: "info" | "error" | "warn"; children: ReactNode; action?: ReactNode }) {
  return (
    <div role={kind === "error" ? "alert" : undefined} className={cn("flex items-start justify-between gap-3 border-l-2 bg-raised/60 px-3 py-2 text-sm", kind === "error" ? "border-down" : kind === "warn" ? "border-ink2" : "border-sel")}>
      <div className="min-w-0">{children}</div>{action}
    </div>
  );
}
export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return <div className="flex flex-col items-start gap-3 px-6 py-12"><h3 className="text-lg">{title}</h3>{children && <div className="max-w-prose text-ink2">{children}</div>}{action}</div>;
}
export const Loading = ({ children = "Loading" }: { children?: ReactNode }) => <div role="status" className="flex items-center gap-2 p-6 text-sm text-ink2"><LoaderCircle className="size-4 animate-spin" />{children}</div>;
export const ENV = {
  backtest: { label: "Backtest", cls: "text-ink2 border-line2" }, paper: { label: "Paper", cls: "text-sel border-sel/50" },
  practice: { label: "Practice account", cls: "text-sel border-sel/50" }, live: { label: "Real money", cls: "bg-live text-bg border-live font-semibold" },
} as const;
export const EnvBadge = ({ env }: { env: keyof typeof ENV }) => <span className={cn("inline-flex h-5 items-center rounded-xs border px-1.5 text-xs whitespace-nowrap", ENV[env].cls)}>{ENV[env].label}</span>;
/** Shown wherever results come from random prices, so nobody mistakes them for evidence. */
export const SimulatedNote = ({ className }: { className?: string }) => <p className={cn("border-l-2 border-ink2 pl-3 text-sm text-ink2", className)}><b className="text-ink">Simulated prices.</b> Good for learning the app. These results say nothing about real markets.</p>;
