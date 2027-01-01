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
import { uebersetze, useAppSprache, type AppSprache } from "../einstellungen/appSprache";
import "./pruefung.css";

function staendeOptionen(sprache: AppSprache): { wert: MuendlichStand; text: string }[] {
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  return [
    { wert: "sitzt", text: tr("Sitzt", "Solid") },
    { wert: "wacklig", text: tr("Wacklig", "Shaky") },
    { wert: "nicht", text: tr("Lücke", "Gap") },
  ];
}

type StandFilter = "alle" | MuendlichStand;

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
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  const staende = staendeOptionen(sprache);
  const filterOptionen: { wert: StandFilter; text: string }[] = [
    { wert: "alle", text: tr("Alle", "All") },
    ...staende,
  ];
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
    <div className="stapel" aria-label={tr("Abschluss-Protokoll", "Final protocol")}>
      <div className="pruefung-zeile-abstand">
        <strong>{tr("Protokoll", "Protocol")}</strong>
        <span className="klein gedaempft mono">{tr("Dauer:", "Duration:")} {minuten}:{sekunden}</span>
      </div>

      {haenger.length > 0 && (
        <div className="pruefung-hinweis">
          <span className="klein">{tr("Offene Themen / Hänger:", "Open topics / skipped:")} {haenger.join(", ")}</span>
        </div>
      )}

      {unbewertet && !nurLesen && bewertungen.length > 0 && (
        <div className="pruefung-hinweis" role="status">
          <span className="klein">
            {tr(
              "Noch nicht automatisch bewertet: Prüfe jeden Stand selbst, bevor du das Ergebnis ins Gehirn übernimmst.",
              "Not automatically rated yet: review each rating yourself before saving the result to Brain.",
            )}
          </span>
        </div>
      )}

      {bewertungen.length === 0 ? (
        <p className="gedaempft klein">{tr("Keine Bewertungen vorhanden.", "No ratings yet.")}</p>
      ) : (
        <div className="stapel">
          <div
            className="pruefung-zeile muendlich-filter-leiste"
            role="group"
            aria-label={tr("Nach Stand filtern", "Filter by status")}
            data-testid="protokoll-filter"
          >
            {filterOptionen.map((opt) => (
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
              <span className="klein">{tr("Keine Themen mit diesem Stand.", "No topics with this status.")}</span>
              <button
                type="button"
                className="pruef-kopf-knopf"
                data-testid="protokoll-filter-reset"
                onClick={() => setStandFilter("alle")}
              >
                {tr("Alle zeigen", "Show all")}
              </button>
            </div>
          ) : (
            sichtbareBewertungen.map(({ bewertung: b, index: idx }) => (
              <div key={`${b.thema}-${idx}`} className="muendlich-bewertung">
                <div className="pruefung-zeile-abstand">
                  <strong>{b.thema}</strong>
                  {nurLesen ? (
                    <span className={`pruefung-chip-stand ${b.stand}`}>
                      {staende.find((s) => s.wert === b.stand)?.text ?? b.stand}
                    </span>
                  ) : (
                    <select
                      data-testid={`protokoll-stand-${idx}`}
                      aria-label={tr(`Einschätzung für ${b.thema}`, `Rating for ${b.thema}`)}
                      value={b.stand}
                      onChange={(e) => setzeStand(idx, e.target.value as MuendlichStand)}
                    >
                      {staende.map((s) => (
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
                    <strong>{tr("Muster-Antwort:", "Sample answer:")}</strong> {b.muster_antwort}
                  </p>
                )}
                {b.stand !== "sitzt" && (
                  <div className="pruefbilanz-aktionen">
                    <button
                      type="button"
                      className="pruef-kopf-knopf aktiv"
                      data-testid={`protokoll-nachueben-${idx}`}
                      aria-label={tr(`Gezielt nachüben: ${b.thema}`, `Targeted practice: ${b.thema}`)}
                      disabled={nachuebungAktiv !== null}
                      onClick={() => void gezieltNachueben(b.thema)}
                    >
                      {nachuebungAktiv === b.thema ? tr("Startet …", "Starting …") : tr("Gezielt nachüben", "Targeted practice")}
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
            <label htmlFor={fazitId}>{tr("Fazit (optional)", "Summary (optional)")}</label>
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
            placeholder={tr("Kurze Notiz für die nächste Wiederholung …", "Brief note for your next review …")}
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
          {tr(
            "Ergebnis wurde im Protokoll gespeichert und ins Gehirn übernommen.",
            "Result saved to protocol and added to Brain.",
          )}
        </div>
      )}

      <div className="pruefung-zeile-abstand">
        <button type="button" onClick={onZurueck}>
          {tr("Zurück", "Back")}
        </button>
        {!nurLesen && (
          <button
            type="button"
            className="primaer"
            data-testid="protokoll-speichern"
            disabled={speichert || bewertungen.length === 0}
            onClick={() => void speichern()}
          >
            {speichert ? tr("Wird gespeichert …", "Saving …") : tr("Ins Gehirn übernehmen", "Save to Brain")}
          </button>
        )}
      </div>
    </div>
  );
}
