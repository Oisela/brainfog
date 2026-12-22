import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type { DateiEditEreignis } from "../../../typen/DateiEditEreignis";
import type { UndoErgebnis as DateiEditUndoErgebnis } from "../../../typen/DateiEditUndoErgebnis";
import type { UndoInfo as DateiEditUndoInfo } from "../../../typen/DateiEditUndoInfo";

/** Tauri event & window CustomEvent name for live tutor file edits and direct opens (#2738). */
export const DATEI_EDIT_EREIGNIS = "datei-edit";

export interface DateiEditApi {
  undo(token: string): Promise<DateiEditUndoErgebnis>;
  verwerfen(token: string): Promise<void>;
  offenerUndo(params: {
    dateiVault?: string | null;
    kennung?: string | null;
    pfad?: string | null;
  }): Promise<DateiEditUndoInfo | null>;
  bei(fn: (ev: DateiEditEreignis) => void): Promise<UnlistenFn>;
}

export type OffenesZiel = Extract<DateiEditEreignis, { art: "oeffnen" }>;

let wartendesOeffnen: OffenesZiel | null = null;

/** Remembers a tutor open-file request while switching to the Dateien tab. */
export function merkeOeffnen(ev: OffenesZiel): void {
  wartendesOeffnen = ev;
}

/** Consumes and returns a pending open-file request, or `null` if none is waiting. */
export function holeWartendesOeffnen(): OffenesZiel | null {
  const z = wartendesOeffnen;
  wartendesOeffnen = null;
  return z;
}

/** Clears any pending open-file request (e.g. in test cleanup). */
export function loescheWartendesOeffnen(): void {
  wartendesOeffnen = null;
}

/** Dispatches a synthetic file-edit event on `window` (used by tests and local callers). */
export function sendeDateiEditEreignis(ev: DateiEditEreignis): void {
  window.dispatchEvent(new CustomEvent<DateiEditEreignis>(DATEI_EDIT_EREIGNIS, { detail: ev }));
}

/** Checks whether a file-edit event targets the currently open file in the editor. */
export function passtZuDatei(
  ev: Pick<DateiEditEreignis, "pfad" | "datei_vault" | "kennung">,
  vault: string | null | undefined,
  datei: { kennung: string; pfad: string },
): boolean {
  if (ev.kennung && datei.kennung && ev.kennung === datei.kennung) return true;
  if (!ev.pfad || !datei.pfad) return false;
  if ((ev.datei_vault ?? null) !== (vault || null)) return false;
  return ev.pfad === datei.pfad;
}

export const dateiEditApi: DateiEditApi = {
  undo: (token) => invoke<DateiEditUndoErgebnis>("datei_edit_undo", { token }),
  verwerfen: (token) => invoke<void>("datei_edit_undo_verwerfen", { token }),
  offenerUndo: ({ dateiVault, kennung, pfad }) =>
    invoke<DateiEditUndoInfo | null>("datei_edit_offener_undo", {
      dateiVault: dateiVault ?? null,
      kennung: kennung ?? null,
      pfad: pfad ?? null,
    }),
  bei: async (fn) => {
    const lokal = (e: Event) => {
      const detail = (e as CustomEvent<DateiEditEreignis>).detail;
      if (detail) fn(detail);
    };
    window.addEventListener(DATEI_EDIT_EREIGNIS, lokal);
    let tauriStopp: UnlistenFn = () => {};
    try {
      tauriStopp = await listen<DateiEditEreignis>(DATEI_EDIT_EREIGNIS, (e) => fn(e.payload));
    } catch {
      // Outside Tauri (browser preview / Vitest), window events still drive live updates.
    }
    return () => {
      window.removeEventListener(DATEI_EDIT_EREIGNIS, lokal);
      tauriStopp();
    };
  },
};
