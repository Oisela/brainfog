import { useSyncExternalStore } from "react";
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

const normPfad = (p: string) => p.replace(/\\/g, "/");

/** Checks whether a file-edit event targets the currently open file in the editor. */
export function passtZuDatei(
  ev: Pick<DateiEditEreignis, "pfad" | "datei_vault" | "kennung">,
  vault: string | null | undefined,
  datei: { kennung: string; pfad: string },
): boolean {
  if (ev.kennung && datei.kennung && ev.kennung === datei.kennung) return true;
  if (!ev.pfad || !datei.pfad) return false;
  if ((ev.datei_vault ?? null) !== (vault || null)) return false;
  return normPfad(ev.pfad) === normPfad(datei.pfad);
}

const ERLEDIGT_EREIGNIS = "datei-edit-erledigt";
const melde = (token: string) => window.dispatchEvent(new CustomEvent(ERLEDIGT_EREIGNIS, { detail: token }));

/** Calls `fn` when an edit was kept or undone in this window: "Behalten" sends no file-edit event. */
export function beiErledigt(fn: (token: string) => void): () => void {
  const lokal = (e: Event) => fn((e as CustomEvent<string>).detail);
  window.addEventListener(ERLEDIGT_EREIGNIS, lokal);
  return () => window.removeEventListener(ERLEDIGT_EREIGNIS, lokal);
}

let imEditor: readonly string[] = [];
const editorHoerer = new Set<() => void>();
function setzeImEditor(neu: readonly string[]): void {
  imEditor = neu;
  editorHoerer.forEach((h) => h());
}

/** An editor shows the undo bar of this edit until the returned function runs. A list: two columns may show the same file. */
export function zeigtImEditor(token: string): () => void {
  setzeImEditor([...imEditor, token]);
  return () => {
    const i = imEditor.indexOf(token);
    setzeImEditor(imEditor.filter((_, n) => n !== i));
  };
}

/** The edits whose undo bar an editor shows right now, in any column. */
export function useImEditor(): readonly string[] {
  return useSyncExternalStore(
    (h) => {
      editorHoerer.add(h);
      return () => editorHoerer.delete(h);
    },
    () => imEditor,
  );
}

export const dateiEditApi: DateiEditApi = {
  undo: async (token) => {
    const erg = await invoke<DateiEditUndoErgebnis>("datei_edit_undo", { token });
    melde(token);
    return erg;
  },
  verwerfen: (token) => {
    melde(token);
    return invoke<void>("datei_edit_undo_verwerfen", { token });
  },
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
