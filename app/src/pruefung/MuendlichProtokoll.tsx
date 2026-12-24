import { useId, useRef, useState } from "react";
import { FeldDiktat } from "../sprache/DiktatKnopf";
import type { Aufnahme } from "../sprache/aufnahme";
import {
  muendlichErgebnisEintragen,
  starteGezielteNachuebung,
  type MuendlichStand,
  type NachuebungZiel,
  type ThemaBewertung,
} from "./api";
import "./pruefung.css";

const STAENDE: { wert: MuendlichStand; text: string }[] = [
  { wert: "sitzt", text: "Sitzt" },
  { wert: "wacklig", text: "Wacklig" },
  { wert: "nicht", text: "Lücke" },
];

type StandFilter = "alle" | MuendlichStand;

const FILTER_OPTIONEN: { wert: StandFilter; text: string }[] = [
  { wert: "alle", text: "Alle" },
  ...STAENDE,
];

/**
 * Closing protocol for an oral exam: displays ratings, unlocked sample answers,
 * skipped topics (`haenger`), allows correcting each topic rating and commits
 * the final result into the append-only session log for the brain.
 */
export function MuendlichProtokollAnsicht({
  sitzungId,
  fachId,
  dauerS,
  haenger,
  startBewertungen,
  fazitStart = "",
  nurLesen = false,
  unbewertet = false,
  onGespeichert,
  onZurueck,
  onGezieltNachueben,
  onNachuebungGestartet,
  aufnahme,
}: {
  sitzungId: string;
  fachId: string;
  dauerS: number;
  haenger: string[];
  startBewertungen: ThemaBewertung[];
  fazitStart?: string;
  nurLesen?: boolean;
  unbewertet?: boolean;
  onGespeichert: () => void;
  onZurueck: () => void;
  onGezieltNachueben?: (ziel: NachuebungZiel) => void | Promise<void>;
  onNachuebungGestartet?: () => void;
  aufnahme?: Aufnahme;
}) {
  const fazitId = useId();
  const fazitFeldRef = useRef<HTMLTextAreaElement>(null);
  const nachuebungLaeuftRef = useRef(false);
  const [letzteSitzungId, setLetzteSitzungId] = useState(sitzungId);
  const [bewertungen, setBewertungen] = useState<ThemaBewertung[]>(startBewertungen);
  const [standFilter, setStandFilter] = useState<StandFilter>("alle");
  const [fazit, setFazit] = useState(fazitStart);
  const [speichert, setSpeichert] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const [erfolg, setErfolg] = useState(false);
  const [nachuebungAktiv, setNachuebungAktiv] = useState<string | null>(null);
  const [nachuebungFehler, setNachuebungFehler] = useState<string | null>(null);

  if (letzteSitzungId !== sitzungId) {
    setLetzteSitzungId(sitzungId);
    setBewertungen(startBewertungen);
    setStandFilter("alle");
    setFazit(fazitStart);
    setFehler(null);
    setErfolg(false);
  }

  const minuten = Math.floor(dauerS / 60);
  const sekunden = String(dauerS % 60).padStart(2, "0");

  const zaehler: Record<StandFilter, number> = {
    alle: bewertungen.length,
    sitzt: 0,
    wacklig: 0,
    nicht: 0,
  };
  for (const b of bewertungen) {
    zaehler[b.stand] += 1;
  }

  const sichtbareBewertungen = bewertungen
    .map((bewertung, index) => ({ bewertung, index }))
    .filter(({ bewertung }) => standFilter === "alle" || bewertung.stand === standFilter);

  function setzeStand(index: number, stand: MuendlichStand) {
    setBewertungen((liste) => liste.map((b, i) => (i === index ? { ...b, stand } : b)));
    setErfolg(false);
  }

  async function gezieltNachueben(thema: string) {
    if (nachuebungLaeuftRef.current) return;
    nachuebungLaeuftRef.current = true;
    setNachuebungAktiv(thema);
    setNachuebungFehler(null);
    const ziel: NachuebungZiel = { thema, cortex: fachId };
    try {
      if (onGezieltNachueben) {
        await onGezieltNachueben(ziel);
      } else {
        await starteGezielteNachuebung(ziel);
        onNachuebungGestartet?.();
      }
    } catch (e) {
      setNachuebungFehler(e instanceof Error ? e.message : String(e));
    } finally {
      nachuebungLaeuftRef.current = false;
      setNachuebungAktiv(null);
    }
  }

  async function speichern() {
    if (speichert) return;
    setSpeichert(true);
    setFehler(null);
    try {
      await muendlichErgebnisEintragen(
        sitzungId,
        fachId,
        dauerS,
        bewertungen,
        fazit.trim() || null,
      );
      setErfolg(true);
      onGespeichert();
    } catch (e) {
      setFehler(String(e));
    } finally {
      setSpeichert(false);
    }
  }

  return (
    <div className="stapel" aria-label="Abschluss-Protokoll">
      <div className="pruefung-zeile-abstand">
        <strong>Protokoll</strong>
        <span className="klein gedaempft mono">Dauer: {minuten}:{sekunden}</span>
      </div>

      {haenger.length > 0 && (
        <div className="pruefung-hinweis">
          <span className="klein">Offene Themen / Hänger: {haenger.join(", ")}</span>
        </div>
      )}

      {unbewertet && !nurLesen && bewertungen.length > 0 && (
        <div className="pruefung-hinweis" role="status">
          <span className="klein">
            Noch nicht automatisch bewertet: Prüfe jeden Stand selbst, bevor du das Ergebnis ins Gehirn übernimmst.
          </span>
        </div>
      )}

      {bewertungen.length === 0 ? (
        <p className="gedaempft klein">Keine Bewertungen vorhanden.</p>
      ) : (
        <div className="stapel">
          <div
            className="pruefung-zeile muendlich-filter-leiste"
            role="group"
            aria-label="Nach Stand filtern"
            data-testid="protokoll-filter"
          >
            {FILTER_OPTIONEN.map((opt) => (
              <button
                key={opt.wert}
                type="button"
                className="pruef-kopf-knopf muendlich-filter-knopf"
                data-testid={`protokoll-filter-${opt.wert}`}
                aria-pressed={standFilter === opt.wert}
                onClick={() => setStandFilter(opt.wert)}
              >
                <span>{opt.text}</span>
                <span className="muendlich-filter-zahl">{zaehler[opt.wert]}</span>
              </button>
            ))}
          </div>

          {sichtbareBewertungen.length === 0 ? (
            <div className="pruefung-hinweis pruefung-zeile-abstand" data-testid="protokoll-filter-leer">
              <span className="klein">Keine Themen mit diesem Stand.</span>
              <button
                type="button"
                className="pruef-kopf-knopf"
                data-testid="protokoll-filter-reset"
                onClick={() => setStandFilter("alle")}
              >
                Alle zeigen
              </button>
            </div>
          ) : (
            sichtbareBewertungen.map(({ bewertung: b, index: idx }) => (
              <div key={`${b.thema}-${idx}`} className="muendlich-bewertung">
                <div className="pruefung-zeile-abstand">
                  <strong>{b.thema}</strong>
                  {nurLesen ? (
                    <span className={`pruefung-chip-stand ${b.stand}`}>
                      {STAENDE.find((s) => s.wert === b.stand)?.text ?? b.stand}
                    </span>
                  ) : (
                    <select
                      data-testid={`protokoll-stand-${idx}`}
                      aria-label={`Einschätzung für ${b.thema}`}
                      value={b.stand}
                      onChange={(e) => setzeStand(idx, e.target.value as MuendlichStand)}
                    >
                      {STAENDE.map((s) => (
                        <option key={s.wert} value={s.wert}>
                          {s.text}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
                <p className="klein gedaempft">{b.grund}</p>
                {b.muster_antwort && (
                  <p className="klein">
                    <strong>Muster-Antwort:</strong> {b.muster_antwort}
                  </p>
                )}
                {b.stand !== "sitzt" && (
                  <div className="pruefbilanz-aktionen">
                    <button
                      type="button"
                      className="pruef-kopf-knopf aktiv"
                      data-testid={`protokoll-nachueben-${idx}`}
                      aria-label={`Gezielt nachüben: ${b.thema}`}
                      disabled={nachuebungAktiv !== null}
                      onClick={() => void gezieltNachueben(b.thema)}
                    >
                      {nachuebungAktiv === b.thema ? "Startet …" : "Gezielt nachüben"}
                    </button>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {!nurLesen && (
        <div className="pruefung-feld">
          <div className="pruefung-zeile-abstand">
            <label htmlFor={fazitId}>Fazit (optional)</label>
            <FeldDiktat
              feld={fazitFeldRef}
              wert={fazit}
              onWert={setFazit}
              deaktiviert={speichert}
              aufnahme={aufnahme}
            />
          </div>
          <textarea
            id={fazitId}
            ref={fazitFeldRef}
            rows={2}
            placeholder="Kurze Notiz für die nächste Wiederholung …"
            value={fazit}
            disabled={speichert}
            onChange={(e) => setFazit(e.target.value)}
          />
        </div>
      )}

      {nachuebungFehler && (
        <div className="pruefung-fehler-box" role="alert" data-testid="protokoll-nachuebung-fehler">
          <span>{nachuebungFehler}</span>
        </div>
      )}

      {fehler && (
        <div className="pruefung-fehler-box" role="alert">
          <span>{fehler}</span>
        </div>
      )}

      {erfolg && (
        <div className="pruefung-hinweis" role="status">
          Ergebnis wurde im Protokoll gespeichert und ins Gehirn übernommen.
        </div>
      )}

      <div className="pruefung-zeile-abstand">
        <button type="button" onClick={onZurueck}>
          Zurück
        </button>
        {!nurLesen && (
          <button
            type="button"
            className="primaer"
            data-testid="protokoll-speichern"
            disabled={speichert || bewertungen.length === 0}
            onClick={() => void speichern()}
          >
            {speichert ? "Wird gespeichert …" : "Ins Gehirn übernehmen"}
          </button>
        )}
      </div>
    </div>
  );
}
