import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type { NotizSpeicher } from "./notiz-speicher";

/** How long closing the window waits for the note. A hanging write must not trap the window. */
export const SCHLIESSEN_WARTEN_MS = 5000;

/** The notes (and annotated PDFs) open in this window. React is not torn down when the window closes. */
const geoeffnet = new Set<Pick<NotizSpeicher, "sofort">>();
/** Writes of notes already closed, by topic: `offenesSchreiben` waits for them. */
const schreiben = new Map<string, Promise<void>>();

/**
 * Registers an open note. The returned function closes it: its last text is written, and
 * until that is done `offenesSchreiben` holds the topic.
 */
export function notizOeffnen(themaId: string, speicher: Pick<NotizSpeicher, "sofort">): () => void {
  fensterSchuetzen();
  if (!schliessenAktiv) schliesst = false;
  geoeffnet.add(speicher);
  return () => {
    geoeffnet.delete(speicher);
    const vorher = schreiben.get(themaId);
    const start = vorher
      ? vorher.catch(() => {}).then(() => speicher.sofort())
      : new Promise<void>((ok) => ok(speicher.sofort()));
    const fertig = start
      .catch(() => {})
      .finally(() => {
        if (schreiben.get(themaId) === fertig) schreiben.delete(themaId);
      });
    schreiben.set(themaId, fertig);
  };
}

/** Resolves once no closed note is still writing `themaId`; read the note only after that. */
export function offenesSchreiben(themaId: string): Promise<void> {
  return schreiben.get(themaId) ?? Promise.resolve();
}

/** Resolves once no closed note is still writing, whichever it was: a page and a topic can show one file. */
export async function alleOffenen(): Promise<void> {
  await Promise.all(schreiben.values());
}

let schliesst = false;
let schliessenAktiv = false;

/** The window is going away: nobody can answer a question about the note any more. */
export function fensterSchliesst(): boolean {
  return schliesst;
}

/** Writes every open note now; resolves once all of them are written or failed. */
export async function allesSpeichern(): Promise<void> {
  await Promise.all([...[...geoeffnet].map((s) => s.sofort()), ...schreiben.values()]);
}

function allesSpeichernHoechstens(ms: number): Promise<void> {
  let uhr: ReturnType<typeof setTimeout>;
  const frist = new Promise<void>((fertig) => {
    uhr = setTimeout(fertig, ms);
  });
  return Promise.race([allesSpeichern(), frist]).finally(() => clearTimeout(uhr));
}

let geschuetzt = false;

/**
 * Closing the window tears nothing down, so nothing else would write the last sentence.
 * `pagehide` and `visibilitychange` also cover Android, which ends apps in the background, but
 * a page going away does not wait for the write: on the desktop `onCloseRequested` does.
 * Tauri keeps the window open while a listener exists and destroys it after the listener,
 * which needs `core:window:allow-destroy` in capabilities/default.json.
 */
function fensterSchuetzen() {
  if (geschuetzt) return;
  geschuetzt = true;
  window.addEventListener("pagehide", () => {
    schliesst = true;
    void allesSpeichern();
  });
  window.addEventListener("pageshow", () => {
    if (!schliessenAktiv) schliesst = false;
  });
  window.addEventListener("focus", () => {
    if (!schliessenAktiv) schliesst = false;
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") void allesSpeichern();
    else if (document.visibilityState === "visible" && !schliessenAktiv) schliesst = false;
  });
  if (isTauri()) {
    getCurrentWindow()
      .onCloseRequested(() => {
        schliesst = true;
        schliessenAktiv = true;
        return allesSpeichernHoechstens(SCHLIESSEN_WARTEN_MS).finally(() => {
          schliessenAktiv = false;
        });
      })
      .catch(() => {});
  }
}
