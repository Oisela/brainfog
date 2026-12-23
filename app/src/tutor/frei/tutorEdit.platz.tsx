import { useEffect, useState } from "react";
import type { DateiEditEreignis } from "../../../../typen/DateiEditEreignis";
import { arbeitsort } from "../../arbeitsort/arbeitsort";
import { fuelle, type Plaetze } from "../../design/steckplatz";
import { dateiEditApi, passtZuDatei } from "../../explorer/dateiEdit";
import { TutorEditLeiste } from "../../explorer/TutorEditLeiste";

type Bearbeitet = Extract<DateiEditEreignis, { art: "bearbeitet" }>;

/** Dateien shows the bar in the editor of the open file itself. */
function imEditor(ev: Bearbeitet): boolean {
  const d = arbeitsort.lese()?.datei;
  return !!d && passtZuDatei(ev, d.vault, { kennung: d.kennung, pfad: d.pfad ?? "" });
}

/** The undo of a tutor edit where he asked for it: the editor's bar only exists while the file is open (#2821). */
export function TutorEditImFenster({ ansicht }: Plaetze["inhalt"]) {
  const [offen, setOffen] = useState<Bearbeitet[]>([]);
  const [laeuft, setLaeuft] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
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

  // „Behalten“ in the editor sends no event, so ask again when the view changes.
  useEffect(() => {
    for (const e of offen)
      void dateiEditApi
        .offenerUndo({ dateiVault: e.datei_vault, kennung: e.kennung, pfad: e.pfad })
        .then((info) => info?.token !== e.token && weg(e.token))
        .catch(() => {});
  }, [ansicht]);

  const ev = offen.filter((e) => ansicht !== "dateien" || !imEditor(e)).at(-1);
  if (!ev) return null;
  return (
    <TutorEditLeiste
      info={{
        token: ev.token,
        zusammenfassung: `${ev.pfad.slice(ev.pfad.lastIndexOf("/") + 1)}: ${ev.zusammenfassung}`,
        neu_angelegt: false,
      }}
      laeuft={laeuft}
      fehler={fehler}
      onRueckgaengig={() => {
        setLaeuft(true);
        setFehler(null);
        void dateiEditApi
          .undo(ev.token)
          .then(() => weg(ev.token))
          .catch((e) => setFehler(String(e)))
          .finally(() => setLaeuft(false));
      }}
      onBehalten={() => {
        setFehler(null);
        weg(ev.token);
        void dateiEditApi.verwerfen(ev.token).catch(() => {});
      }}
    />
  );
}

fuelle("inhalt", TutorEditImFenster, -4);
