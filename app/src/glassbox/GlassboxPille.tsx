import { listen } from "@tauri-apps/api/event";
import { useEffect, useState } from "react";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { fordereFeedbackAn } from "../feedback/anfrage";
import { useInspektorAktiv } from "../inspektor/aktiv";
import { ampelVon, nichtErfasst, ZEICHEN } from "./ampel";
import { blobLaden, glassboxOeffnen, letzterZug, type Zug } from "./api";
import {
  ASSEMBLER_WARTEZEIT_MS,
  cacheAusHttpAntwort,
  cacheQuoteVon,
  glasboxBetreff,
  istRegulaererTutorZugOhneAssembler,
  meldeGlasboxAnomalien,
} from "./autoFeedback";
import "./pille.css";

/** Like `listen`, but usable as an effect: the listener is gone even if it was not there yet. Quiet outside Tauri. */
function hoere<T>(name: string, h: (wert: T) => void): () => void {
  const ab = listen<T>(name, (e) => h(e.payload)).catch(() => () => {});
  return () => void ab.then((f) => f?.());
}

/** "Feedback" in the Glasbox window: opens the normal dialog here, with pre-filled subject and redacted excerpt. */
export function useGlassboxFeedback(): void {
  useEffect(
    () =>
      hoere<string>("inspektor:glassbox-feedback", (auszug) =>
        fordereFeedbackAn({ text: glasboxBetreff(auszug), absturzDiagnose: auszug, mitLog: true }),
      ),
    [],
  );
}

/** Quiet light in the header while the developer inspector is on; opens or focuses the window. */
export function GlassboxPille() {
  return useInspektorAktiv() ? <Pille /> : null;
}

function Pille() {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const [stand, setStand] = useState<{ zug?: Zug; dropped: number }>({ dropped: 0 });
  const [fehler, setFehler] = useState<string | null>(null);

  useEffect(() => {
    let aus = false;
    const offenOhneAssembler = new Map<number, ReturnType<typeof setTimeout>>();
    const ab = hoere<{ zug: Zug; dropped_total: number }>("inspektor:glasbox", (e) => {
      setStand({ zug: e.zug, dropped: e.dropped_total });
      void meldeGlasboxAnomalien(e.zug, e.dropped_total, { mitKeinAssembler: false });

      // Live HTTP events omit `cache`; resolve real usage from the response blob only on a red prefix diff.
      const cd = e.zug.assembler?.cache_diff;
      if (
        cd?.diagnose === "rot" &&
        cd.modell_gleich &&
        cd.abstand_ms <= cd.ttl_ms &&
        cacheQuoteVon(e.zug) === null &&
        e.zug.ausgabe?.blob_id
      ) {
        void blobLaden(e.zug.ausgabe.blob_id)
          .then((buf) => {
            if (aus) return;
            const cache = cacheAusHttpAntwort(new TextDecoder().decode(buf));
            if (cache) void meldeGlasboxAnomalien({ ...e.zug, cache }, e.dropped_total, { mitKeinAssembler: false });
          })
          .catch(() => {});
      }

      const seq = e.zug.seq;
      if (e.zug.assembler) {
        const timer = offenOhneAssembler.get(seq);
        if (timer !== undefined) {
          clearTimeout(timer);
          offenOhneAssembler.delete(seq);
        }
      } else if (istRegulaererTutorZugOhneAssembler(e.zug) && !offenOhneAssembler.has(seq)) {
        const timer = setTimeout(() => {
          offenOhneAssembler.delete(seq);
          if (!aus) void meldeGlasboxAnomalien(e.zug, e.dropped_total, { mitKeinAssembler: true });
        }, ASSEMBLER_WARTEZEIT_MS);
        offenOhneAssembler.set(seq, timer);
      }
    });
    letzterZug()
      // An event that came first is newer.
      .then((s) => !aus && setStand((alt) => (alt.zug ? alt : { zug: s.zuege.at(-1), dropped: s.statistik.dropped_total })))
      .catch(() => {});
    return () => {
      aus = true;
      for (const timer of offenOhneAssembler.values()) clearTimeout(timer);
      offenOhneAssembler.clear();
      ab();
    };
  }, []);

  const ampel = ampelVon(stand.zug, stand.dropped, sprache);
  const name = `${t("Glasbox öffnen", "Open glass box")} (${fehler ?? ampel.wort})`;
  return (
    <button
      type="button"
      className="glassbox-pille"
      data-testid="glassbox-pille"
      data-stufe={fehler ? "fehler" : ampel.stufe}
      aria-label={name}
      title={`${name}. ${nichtErfasst(sprache)}`}
      onClick={() => {
        setFehler(null);
        glassboxOeffnen().catch((e) => setFehler(String(e)));
      }}
    >
      <span className="glassbox-zeichen" aria-hidden="true">
        {ZEICHEN[fehler ? "fehler" : ampel.stufe]}
      </span>
      <span className="glassbox-pille-wort">{t("Glasbox", "Glass box")}</span>
    </button>
  );
}
