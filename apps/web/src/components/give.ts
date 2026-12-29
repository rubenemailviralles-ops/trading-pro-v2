import { toast } from "sonner";
import { native, saveFile } from "@/lib/native";
/** Saves a file for the person. In the Android app there is no browser to show a download, so say where it went. */
export async function give(name: string, mime: string, text: string): Promise<void> {
  const ok = await saveFile(name, mime, text);
  if (native) { if (ok) toast(`Saved ${name} in Downloads`); else toast.error("The phone couldn't save the file"); }
}
