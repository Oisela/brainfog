import { writeText } from "@tauri-apps/plugin-clipboard-manager";

/** Writes plain text via Tauri's clipboard plugin first, falling back to the browser API outside Tauri. */
export async function kopiereInZwischenablage(text: string): Promise<void> {
  try {
    await writeText(text);
  } catch {
    if (!navigator.clipboard?.writeText) throw new Error("Keine Zwischenablage verfügbar.");
    await navigator.clipboard.writeText(text);
  }
}
