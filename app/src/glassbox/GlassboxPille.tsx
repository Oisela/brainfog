import { listen } from "@tauri-apps/api/event";
import { useEffect, useState } from "react";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { fordereFeedbackAn } from "../feedback/anfrage";
import { useInspektorAktiv } from "../inspektor/aktiv";
import { ampelVon, nichtErfasst, ZEICHEN } from "./ampel";
import { glassboxOeffnen, letzterZug, type Zug } from "./api";
import "./pille.css";

/** Like `listen`, but usable as an effect: the listener is gone even if it was not there yet. Quiet outside Tauri. */
function hoere<T>(name: string, h: (wert: T) => void): () => void {
  const ab = listen<T>(name, (e) => h(e.payload)).catch(() => () => {});
  return () => void ab.then((f) => f?.());
}

/** "Feedback" in the Glasbox window: opens the normal dialog here, with the redacted excerpt. */
export function useGlassboxFeedback(): void {
  useEffect(
    () =>
      hoere<string>("inspektor:glassbox-feedback", (auszug) =>
        fordereFeedbackAn({ absturzDiagnose: auszug, mitLog: true }),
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
    const ab = hoere<{ zug: Zug; dropped_total: number }>("inspektor:glasbox", (e) =>
      setStand({ zug: e.zug, dropped: e.dropped_total }),
    );
    letzterZug()
      // An event that came first is newer.
      .then((s) => !aus && setStand((alt) => (alt.zug ? alt : { zug: s.zuege.at(-1), dropped: s.statistik.dropped_total })))
      .catch(() => {});
    return () => {
      aus = true;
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
