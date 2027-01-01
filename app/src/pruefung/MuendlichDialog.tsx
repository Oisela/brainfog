import { useEffect, useId, useState } from "react";
import { chatgptStand } from "../api";
import { Dialog } from "../design/Dialog";
import { ART_EIGENER_SERVER, istGehirn, tauriVerbindungenApi, type VerbindungenStand } from "../tutor/verbindungen";
import type { MuendlichKonfig, MuendlichProtokoll, PrueferStil } from "./api";
import { MuendlichProtokollAnsicht } from "./MuendlichProtokoll";
import { MuendlichSitzung, type MuendlichAbschluss } from "./MuendlichSitzung";
import { MuendlichStart } from "./MuendlichStart";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import "./pruefung.css";

type Schritt =
  | { art: "start" }
  | { art: "sitzung"; sitzungId: string; konfig: MuendlichKonfig }
  | { art: "protokoll"; sitzungId: string; abschluss: MuendlichAbschluss }
  | { art: "archiv"; protokoll: MuendlichProtokoll };

export function hatKiZugang(
  stand: VerbindungenStand | null,
  chatgptAngemeldet?: boolean | null,
): boolean {
  if (!stand || stand.kaputt) return false;
  const id = stand.daten.tutoren.gefuehrt ?? stand.daten.tutoren.frei;
  if (!id) return false;
  const verbindung = stand.daten.verbindungen.find((v) => v.id === id);
  if (!verbindung) return false;
  const artVerfuegbar = stand.arten.some((a) => a.art === verbindung.art && istGehirn(a));
  if (!artVerfuegbar) return false;
  if (verbindung.art === "claude-abo") {
    return Boolean(stand.abo_angemeldet);
  }
  if (verbindung.art === "openai-abo") {
    return chatgptAngemeldet !== false;
  }
  if (verbindung.art === ART_EIGENER_SERVER && !verbindung.schluessel) return true;
  // `known_key()` only reflects the in-memory keyring cache (empty after restart),
  // so only explicitly missing keys (`false`) lock the start button.
  return Boolean(verbindung.schluessel) && stand.schluessel_da[verbindung.id] !== false;
}

function mikrofonVorhanden(): boolean {
  return typeof navigator !== "undefined" && Boolean(navigator.mediaDevices?.getUserMedia);
}

/**
 * Modal host connecting MuendlichStart → MuendlichSitzung → MuendlichProtokollAnsicht.
 */
export function MuendlichDialog({
  fachId,
  fachTitel,
  themen,
  initialStil,
  initialDauerMin,
  initialThemen,
  onSchliessen,
}: {
  fachId: string;
  fachTitel: string;
  themen: string[];
  initialStil?: PrueferStil;
  initialDauerMin?: number | null;
  initialThemen?: string[];
  onSchliessen: () => void;
}) {
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  const titelId = useId();
  const [schritt, setSchritt] = useState<Schritt>({ art: "start" });
  const [kiBereit, setKiBereit] = useState(false);
  const [mikrofonDa] = useState(mikrofonVorhanden);

  useEffect(() => {
    let lebt = true;
    tauriVerbindungenApi
      .lesen()
      .then(async (s) => {
        const id = s.daten.tutoren.gefuehrt ?? s.daten.tutoren.frei;
        const istOpenAiAbo = s.daten.verbindungen.some(
          (v) => v.id === id && v.art === "openai-abo",
        );
        const chatgpt = istOpenAiAbo
          ? await chatgptStand()
              .then((c) => c.angemeldet)
              .catch(() => null)
          : null;
        if (lebt) setKiBereit(hatKiZugang(s, chatgpt));
      })
      .catch(() => lebt && setKiBereit(false));
    return () => {
      lebt = false;
    };
  }, []);

  return (
    <Dialog className="pruefung-dialog" aria-labelledby={titelId} onSchliessen={onSchliessen} portal>
      <div className="pruefung-dialog-kopf">
        <div>
          <h2 id={titelId}>{tr("Mündliche Prüfung", "Oral exam")} · {fachTitel}</h2>
          <p className="gedaempft klein">
            {tr(
              "Feynman-Prüfer-Modus ohne Hilfe während der laufenden Runde.",
              "Feynman examiner mode without help during the active round.",
            )}
          </p>
        </div>
        <button type="button" onClick={onSchliessen}>
          {tr("Schließen", "Close")}
        </button>
      </div>

      {schritt.art === "start" && (
        <MuendlichStart
          fachId={fachId}
          fachTitel={fachTitel}
          themen={themen}
          initialStil={initialStil}
          initialDauerMin={initialDauerMin}
          initialThemen={initialThemen}
          kiBereit={kiBereit}
          onGestartet={({ sitzungId, konfig }) =>
            setSchritt({ art: "sitzung", sitzungId, konfig })
          }
          onProtokollOeffnen={(protokoll) => setSchritt({ art: "archiv", protokoll })}
          onVerbindungenOeffnen={onSchliessen}
        />
      )}

      {schritt.art === "sitzung" && (
        <MuendlichSitzung
          sitzungId={schritt.sitzungId}
          konfig={schritt.konfig}
          mikrofonDa={mikrofonDa}
          onBeenden={(abschluss) =>
            setSchritt({ art: "protokoll", sitzungId: schritt.sitzungId, abschluss })
          }
          onVerbindungenOeffnen={onSchliessen}
        />
      )}

      {schritt.art === "protokoll" && (
        <MuendlichProtokollAnsicht
          sitzungId={schritt.sitzungId}
          fachId={fachId}
          dauerS={schritt.abschluss.dauerS}
          haenger={schritt.abschluss.haenger}
          startBewertungen={schritt.abschluss.bewertungen}
          unbewertet={schritt.abschluss.unbewertet}
          onGespeichert={() => {}}
          onZurueck={() => setSchritt({ art: "start" })}
          onNachuebungGestartet={onSchliessen}
        />
      )}

      {schritt.art === "archiv" && (
        <MuendlichProtokollAnsicht
          sitzungId={schritt.protokoll.id}
          fachId={fachId}
          dauerS={schritt.protokoll.dauer_s ?? 0}
          haenger={schritt.protokoll.haenger}
          startBewertungen={schritt.protokoll.bewertungen}
          fazitStart={schritt.protokoll.fazit ?? ""}
          nurLesen={schritt.protokoll.abgeschlossen_am !== null}
          onGespeichert={() => setSchritt({ art: "start" })}
          onZurueck={() => setSchritt({ art: "start" })}
          onNachuebungGestartet={onSchliessen}
        />
      )}
    </Dialog>
  );
}
