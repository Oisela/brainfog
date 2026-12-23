import { useEffect, useState } from "react";
import type { DateiEditEreignis } from "../../../../typen/DateiEditEreignis";
import { fuelle } from "../../design/steckplatz";
import { beiErledigt, dateiEditApi, useImEditor } from "../../explorer/dateiEdit";
import { TutorEditLeiste } from "../../explorer/TutorEditLeiste";

type Bearbeitet = Extract<DateiEditEreignis, { art: "bearbeitet" }>;

/** The undo of a tutor edit where he asked for it: the editor's bar only exists while the file is open (#2821). */
export function TutorEditImFenster() {
  const [offen, setOffen] = useState<Bearbeitet[]>([]);
  const [laeuft, setLaeuft] = useState(false);
  const [fehler, setFehler] = useState<{ token: string; text: string } | null>(null);
  const imEditor = useImEditor();
  const weg = (token: string) => setOffen((o) => o.filter((e) => e.token !== token));

  useEffect(() => {
    let lebt = true;
    let stopp: (() => void) | null = null;
    void dateiEditApi
      .bei((ev) => {
        if (!lebt || ev.art === "oeffnen") return;
        setFehler(null);
        if (ev.art === "zurueckgesetzt") weg(ev.token);
        // Like the editor: only the newest edit of a file can be undone, an older one would drop it too.
        else setOffen((o) => [...o.filter((e) => e.pfad !== ev.pfad || e.datei_vault !== ev.datei_vault), ev]);
      })
      .then((unlisten) => {
        if (lebt) stopp = unlisten;
        else unlisten();
      });
    return () => {
      lebt = false;
      stopp?.();
    };
  }, []);

  useEffect(() => beiErledigt(weg), []);

  const ev = offen.filter((e) => !imEditor.includes(e.token)).at(-1);
  if (!ev) return null;
  return (
    <TutorEditLeiste
      imFenster
      info={{
        token: ev.token,
        zusammenfassung: `${ev.pfad.slice(ev.pfad.lastIndexOf("/") + 1)}: ${ev.zusammenfassung}`,
        neu_angelegt: ev.neu_angelegt,
      }}
      laeuft={laeuft}
      fehler={fehler?.token === ev.token ? fehler.text : null}
      onRueckgaengig={() => {
        setLaeuft(true);
        setFehler(null);
        void dateiEditApi
          .undo(ev.token)
          .catch((e) => setFehler({ token: ev.token, text: String(e) }))
          .finally(() => setLaeuft(false));
      }}
      onBehalten={() => {
        setFehler(null);
        void dateiEditApi.verwerfen(ev.token).catch(() => {});
      }}
    />
  );
}

fuelle("inhalt", TutorEditImFenster, -4);
