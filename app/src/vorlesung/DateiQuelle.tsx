import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { hoereBildAbwurf } from "../api";
import { leseAppSprache, uebersetze, useAppSprache, type AppSprache } from "../einstellungen/appSprache";
import { gemerkterTextWeg, vorlesungText } from "./text";

/**
 * A sound or video file as the source of a lecture (VL8): chosen in the file dialog or dropped on
 * the subject. The shell reads its length and only remembers where it lies, the file is neither
 * copied nor changed; then the text is written the way he chose, like after a recording.
 */

export const ENDUNGEN = ["mp3", "m4a", "mp4", "wav", "ogg", "flac"] as const;

export const keineTonDatei = `Das ist keine Ton- oder Videodatei (${ENDUNGEN.join(", ")}).`;

export function keineTonDateiText(sprache: AppSprache = leseAppSprache()): string {
  return uebersetze(
    sprache,
    keineTonDatei,
    `This is not an audio or video file (${ENDUNGEN.join(", ")}).`,
  );
}

export const istTonDatei = (pfad: string) =>
  ENDUNGEN.some((e) => pfad.toLowerCase().endsWith(`.${e}`));

export interface AusDatei {
  id: string;
  titel: string;
  dauer: number;
}

export interface DateiApi {
  waehlen(): Promise<string | null>;
  anlegen(fach: string, pfad: string): Promise<AusDatei>;
  /** Paths dropped on the window. Gives the undo. */
  beiAblage(f: (pfade: string[]) => void): () => void;
  startText(id: string): Promise<unknown>;
}

export const tauriDateiApi: DateiApi = {
  waehlen: async () => {
    const sprache = leseAppSprache();
    const p = await open({
      multiple: false,
      title: uebersetze(
        sprache,
        "Ton- oder Videodatei der Vorlesung wählen",
        "Choose lecture audio or video file",
      ),
      filters: [
        {
          name: uebersetze(sprache, "Ton oder Video", "Audio or video"),
          extensions: [...ENDUNGEN],
        },
      ],
    });
    return typeof p === "string" ? p : null;
  },
  anlegen: (fach, pfad) => invoke("vorlesung_aus_datei", { fach, pfad }),
  beiAblage: (f) =>
    hoereBildAbwurf((a) => {
      if (a.art === "da") f(a.pfade);
    }),
  startText: (id) => vorlesungText.start(id, gemerkterTextWeg()),
};

const text = (e: unknown) => (e instanceof Error ? e.message : String(e));

export interface DateiStand {
  laeuft: boolean;
  meldung: { text: string; fehler: boolean } | null;
}

/** The file of a subject: chosen with `waehle` or dropped anywhere in the window while it is shown. */
export function useVorlesungAusDatei(
  fachId: string,
  api: DateiApi = tauriDateiApi,
): DateiStand & { waehle: () => Promise<void> } {
  const [laeuft, setLaeuft] = useState(false);
  const [meldung, setMeldung] = useState<{
    text: string;
    fehler: boolean;
  } | null>(null);
  // One file at a time: a second drop while the first is read would make two lectures of it.
  const beschaeftigt = useRef(false);
  const aktivRef = useRef(true);
  const fachNrRef = useRef(0);

  useEffect(() => {
    aktivRef.current = true;
    fachNrRef.current += 1;
    return () => {
      aktivRef.current = false;
      fachNrRef.current += 1;
    };
  }, [fachId]);

  async function uebernehme(pfad: string) {
    if (beschaeftigt.current) return;
    if (!istTonDatei(pfad)) {
      setMeldung({ text: keineTonDateiText(), fehler: true });
      return;
    }
    const nr = fachNrRef.current;
    beschaeftigt.current = true;
    setLaeuft(true);
    setMeldung(null);
    try {
      const v = await api.anlegen(fachId, pfad);
      if (aktivRef.current && fachNrRef.current === nr) {
        const sprache = leseAppSprache();
        setMeldung({
          text: uebersetze(
            sprache,
            `„${v.titel}“ ist angelegt, der Text wird geschrieben.`,
            `“${v.titel}” created, transcript is being written.`,
          ),
          fehler: false,
        });
      }
      await api.startText(v.id);
    } catch (e) {
      if (aktivRef.current && fachNrRef.current === nr) {
        setMeldung({ text: text(e), fehler: true });
      }
    } finally {
      beschaeftigt.current = false;
      if (aktivRef.current) setLaeuft(false);
    }
  }

  async function waehle() {
    const nr = fachNrRef.current;
    try {
      const pfad = await api.waehlen();
      if (!aktivRef.current || fachNrRef.current !== nr) return;
      if (pfad) await uebernehme(pfad);
    } catch (e) {
      if (aktivRef.current && fachNrRef.current === nr) {
        setMeldung({ text: text(e), fehler: true });
      }
    }
  }

  const neueste = useRef(uebernehme);
  neueste.current = uebernehme;
  useEffect(
    () =>
      api.beiAblage((pfade) => {
        // Pictures go to the feedback, not here: only what is sound or video counts.
        const datei = pfade.find(istTonDatei);
        if (datei) void neueste.current(datei);
      }),
    [api],
  );

  return { laeuft, meldung, waehle };
}

export function DateiKnopf({
  stand,
  onWaehlen,
}: {
  stand: DateiStand;
  onWaehlen: () => void;
}) {
  const [sprache] = useAppSprache();
  return (
    <button
      className="fach-reiter-neu klein"
      data-testid="vorlesung-aus-datei"
      disabled={stand.laeuft}
      title={uebersetze(
        sprache,
        "Eine Ton- oder Videodatei wählen oder hierher ziehen. Die Datei wird nicht kopiert und nicht verändert.",
        "Choose or drop an audio or video file here. The file is neither copied nor modified.",
      )}
      onClick={onWaehlen}
    >
      {stand.laeuft
        ? uebersetze(sprache, "Länge wird gelesen …", "Reading duration …")
        : uebersetze(sprache, "Vorlesung aus Datei", "Lecture from file")}
    </button>
  );
}

export function DateiMeldung({ stand }: { stand: DateiStand }) {
  const m = stand.meldung;
  if (!m) return null;
  return (
    <p
      className={m.fehler ? "fehler klein" : "gedaempft klein"}
      role={m.fehler ? "alert" : "status"}
    >
      {m.text}
    </p>
  );
}
