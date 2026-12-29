"use client";
import { ImagePlus, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { photoStore, type Photo } from "@/lib/idb";
import { Dialog, Tip } from "./ui";

export const MAX_PHOTOS = 8;
/** Phone photos are far larger than anything needs to be to read a chart, so shrink them before keeping or sending. */
async function shrink(f: File): Promise<Photo> {
  const img = await createImageBitmap(f, { imageOrientation: "from-image" }), k = Math.min(1, 1568 / Math.max(img.width, img.height)), c = document.createElement("canvas");
  c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  const g = c.getContext("2d")!; g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height); img.close();
  return { id: crypto.randomUUID(), name: f.name, data: c.toDataURL("image/jpeg", 0.85) };
}
export function usePhotos(id: string | null) {
  const [photos, set] = useState<Photo[]>([]);
  useEffect(() => { let live = true; if (id) void photoStore.get(id).then((p) => { if (live) set(p); }).catch(() => {}); return () => { live = false; }; }, [id]);
  const save = useCallback((p: Photo[]) => { set(p); if (id) void photoStore.put(id, p).catch(() => toast.error("This browser couldn't store the photos. They stay until you leave the page")); }, [id]);
  return [photos, save] as const;
}
export function Photos({ photos, onChange }: { photos: Photo[]; onChange: (p: Photo[]) => void }) {
  const file = useRef<HTMLInputElement>(null), [open, setOpen] = useState<Photo | null>(null), [over, setOver] = useState(false);
  const add = async (files: Iterable<File>) => {
    const all = [...files].filter((f) => f.type.startsWith("image/") || /\.(heic|jpe?g|png|webp)$/i.test(f.name)), room = MAX_PHOTOS - photos.length, out: Photo[] = [];
    if (all.length > room) toast.warning(`Up to ${MAX_PHOTOS} photos. ${room > 0 ? `The first ${room} were added` : "Remove one first"}`);
    for (const f of all.slice(0, room)) try { out.push(await shrink(f)); } catch { toast.error(`${f.name} can't be opened here. Save it as JPG or PNG and try again`); }
    if (out.length) onChange([...photos, ...out]);
  };
  useEffect(() => {
    const paste = (e: ClipboardEvent) => { const f = [...(e.clipboardData?.files ?? [])]; if (f.length) { e.preventDefault(); void add(f); } };
    window.addEventListener("paste", paste); return () => window.removeEventListener("paste", paste);
  });
  return (
    <div onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); void add(e.dataTransfer.files); }} className={over ? "rounded-sm outline-2 outline-sel" : ""}>
      <input ref={file} type="file" accept="image/*" multiple className="sr-only" tabIndex={-1} aria-label="Chart photos" onChange={(e) => { void add([...(e.target.files ?? [])]); e.target.value = ""; }} />
      <div className="flex flex-wrap gap-2">{photos.map((p) => <div key={p.id} className="relative"><button type="button" onClick={() => setOpen(p)} aria-label={`Open ${p.name}`} className="block size-16 overflow-hidden rounded-sm border border-line2"><img src={p.data} alt="" className="size-full object-cover" /></button><button type="button" aria-label={`Remove ${p.name}`} onClick={() => onChange(photos.filter((x) => x.id !== p.id))} className="absolute -top-1.5 -right-1.5 grid size-5 place-items-center rounded-full border border-line2 bg-raised pointer-coarse:size-7"><X className="size-3" /></button></div>)}
        {photos.length < MAX_PHOTOS && <Tip text="Choose several at once, drop them here, or paste a screenshot"><button type="button" onClick={() => file.current?.click()} className={photos.length ? "grid size-16 place-items-center rounded-sm border border-dashed border-line2 text-ink2 hover:border-ink3 hover:text-ink" : "inline-flex h-8.5 items-center gap-1.5 rounded-sm border border-line2 bg-raised px-3 text-sm hover:bg-hover pointer-coarse:h-11"} aria-label="Add chart photos"><ImagePlus className="size-4" />{!photos.length && "Add photos"}</button></Tip>}</div>
      <Dialog open={!!open} onOpenChange={(o) => !o && setOpen(null)} title={open?.name ?? "Photo"} wide>{open && <img src={open.data} alt="Your chart photo" className="max-h-[72dvh] w-full rounded-sm object-contain" />}</Dialog>
    </div>
  );
}
