import { useEffect, useId, useRef, useState, type MutableRefObject, type ReactNode } from "react";
import type { Teilaufgabe } from "../api";
import { fotoAlsBase64 } from "../ansichten/foto";
import { Markdown } from "../markdown/Markdown";
import { FeldDiktat } from "../sprache/DiktatKnopf";
import type { Aufnahme } from "../sprache/aufnahme";
import {
  probeEntwurfLaden,
  probeEntwurfSpeichern,
  useVerzoegertesLaden,
} from "./api";
import "./pruefung.css";

interface FotoAnhang {
  name: string;
  daten: string;
}

/**
 * In-app writing surface for mock exams: split task/PDF statement on the left,
 * answer editor on the right, per-task flags, optional photo attachment and
 * crash-safe draft auto-save (`.lern/probe-entwurf/<probe-id>.json`).
 * Hand-in stays in the exam header (single primary action); AI correction runs
 * only after hand-in in `KorrekturTutor`.
 */
export function ProbeSchreibAnsicht({
  probeId,
  teile,
  restText,
  linksInhalt,
  speicherRef,
  onAntwortenStand,
  gesperrt = false,
  aufnahme,
}: {
  probeId: string;
  teile: Teilaufgabe[];
  restText: string;
  /** Optional custom left pane (e.g. PDF viewer). */
  linksInhalt?: ReactNode;
  /** Lets the exam host flush unsaved draft edits right before hand-in. */
  speicherRef?: MutableRefObject<(() => Promise<void>) | null>;
  /** Reports how many tasks currently have non-empty text or are marked done. */
  onAntwortenStand?: (bearbeitet: number, gesamt: number) => void;
  /** True after hand-in: disables editing, dictation, flags, and photo changes. */
  gesperrt?: boolean;
  /** Replaceable for deterministic dictation tests. */
  aufnahme?: Aufnahme;
}) {
  const antwortId = useId();
  const antwortFeldRef = useRef<HTMLTextAreaElement>(null);
  const [aktivNr, setAktivNr] = useState<string>(teile[0]?.nr ?? "");
  const [antworten, setAntworten] = useState<Record<string, string>>({});
  const [flaggen, setFlaggen] = useState<string[]>([]);
  const [fertig, setFertig] = useState<string[]>([]);
  const [fotos, setFotos] = useState<Record<string, FotoAnhang>>({});
  const [laedt, setLaedt] = useState(true);
  const [gespeichertHinweis, setGespeichertHinweis] = useState<string | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const geladen = useRef(false);
  const versionRef = useRef(0);
  const savedVersionRef = useRef(0);
  const speicherLaufRef = useRef<Promise<void> | null>(null);
  const lebtRef = useRef(true);
  const timerRef = useRef<number | null>(null);
  const aktuellRef = useRef({ probeId, antworten, flaggen, fertig, teileLen: teile.length });
  aktuellRef.current = { probeId, antworten, flaggen, fertig, teileLen: teile.length };
  const zeigeLaden = useVerzoegertesLaden(laedt);

  async function schreibeStand() {
    if (!geladen.current || aktuellRef.current.teileLen === 0) return;
    while (versionRef.current > savedVersionRef.current) {
      if (speicherLaufRef.current) {
        await speicherLaufRef.current;
        continue;
      }
      const stand = aktuellRef.current;
      const zielVersion = versionRef.current;
      const lauf = probeEntwurfSpeichern({
        probe_id: stand.probeId,
        antworten: stand.antworten,
        flaggen: stand.flaggen,
        fertig: stand.fertig,
        gespeichert_am: new Date().toISOString(),
      })
        .then(() => {
          if (zielVersion > savedVersionRef.current) savedVersionRef.current = zielVersion;
          if (lebtRef.current) setGespeichertHinweis("Zwischengespeichert");
        })
        .finally(() => {
          if (speicherLaufRef.current === lauf) speicherLaufRef.current = null;
        });
      speicherLaufRef.current = lauf;
      await lauf;
    }
  }

  async function speichereJetzt() {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    await schreibeStand();
  }

  useEffect(() => {
    lebtRef.current = true;
    return () => {
      lebtRef.current = false;
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      // Flush pending draft edits if unmounted directly before debounce fires.
      if (geladen.current && versionRef.current > savedVersionRef.current) {
        void schreibeStand().catch(() => {});
      }
    };
  }, []);

  useEffect(() => {
    if (!speicherRef) return;
    speicherRef.current = speichereJetzt;
    return () => {
      speicherRef.current = null;
    };
  });

  useEffect(() => {
    if (!aktivNr && teile[0]?.nr) setAktivNr(teile[0].nr);
  }, [aktivNr, teile]);

  useEffect(() => {
    let lebt = true;
    geladen.current = false;
    versionRef.current = 0;
    savedVersionRef.current = 0;
    setLaedt(true);
    setFehler(null);
    probeEntwurfLaden(probeId)
      .then((entwurf) => {
        if (!lebt) return;
        if (entwurf) {
          setAntworten(entwurf.antworten);
          setFlaggen(entwurf.flaggen);
          setFertig(entwurf.fertig);
          setGespeichertHinweis("Entwurf wiederhergestellt");
        }
        geladen.current = true;
        setLaedt(false);
      })
      .catch((e) => {
        if (!lebt) return;
        setFehler(`Entwurf konnte nicht geladen werden: ${String(e)}`);
        geladen.current = true;
        setLaedt(false);
      });
    return () => {
      lebt = false;
    };
  }, [probeId]);

  useEffect(() => {
    if (!geladen.current || versionRef.current <= savedVersionRef.current || teile.length === 0) {
      return;
    }
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      void schreibeStand().catch((e) => {
        if (lebtRef.current) setFehler(`Entwurf konnte nicht gespeichert werden: ${String(e)}`);
      });
    }, 500);
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [probeId, antworten, flaggen, fertig, teile.length]);

  useEffect(() => {
    if (!onAntwortenStand) return;
    const bearbeitet = teile.filter(
      (t) => (antworten[t.nr]?.trim().length ?? 0) > 0 || fertig.includes(t.nr),
    ).length;
    onAntwortenStand(bearbeitet, teile.length);
  }, [antworten, fertig, teile, onAntwortenStand]);

  if (teile.length === 0) {
    return (
      <section className="schreib-seite" aria-label="In der App schreiben">
        <strong>Noch keine Teilaufgaben</strong>
        <p className="gedaempft klein">
          Für diese Probeprüfung sind noch keine Aufgaben hinterlegt. Nutze das PDF oder schließe die Ansicht.
        </p>
      </section>
    );
  }

  const aktivesTeil = teile.find((t) => t.nr === aktivNr) ?? teile[0];
  const aktuelleAntwort = antworten[aktivesTeil.nr] ?? "";
  const hatFlagge = flaggen.includes(aktivesTeil.nr);
  const istFertig = fertig.includes(aktivesTeil.nr);
  const aktuellesFoto = fotos[aktivesTeil.nr] ?? null;

  function schalteFlagge(nr: string) {
    if (gesperrt) return;
    versionRef.current += 1;
    setFlaggen((liste) => (liste.includes(nr) ? liste.filter((x) => x !== nr) : [...liste, nr]));
  }

  function schalteFertig(nr: string) {
    if (gesperrt) return;
    versionRef.current += 1;
    setFertig((liste) => (liste.includes(nr) ? liste.filter((x) => x !== nr) : [...liste, nr]));
  }

  function setzeAntwort(nr: string, text: string) {
    if (gesperrt) return;
    versionRef.current += 1;
    setAntworten((bisher) => ({ ...bisher, [nr]: text }));
  }

  async function waehleFoto(datei: File | undefined) {
    if (gesperrt || !datei) return;
    setFehler(null);
    try {
      const daten = await fotoAlsBase64(datei);
      setFotos((bisher) => ({ ...bisher, [aktivesTeil.nr]: { name: datei.name, daten } }));
    } catch {
      setFehler("Das Foto ließ sich nicht lesen.");
    }
  }

  return (
    <section className="stapel" aria-label="Probeprüfung in der App schreiben">
      <div className="pruefung-zeile-abstand">
        <div className="schreib-reiter" role="group" aria-label="Aufgabenwahl">
          {teile.map((t) => {
            const markiert = flaggen.includes(t.nr);
            const erledigt = fertig.includes(t.nr);
            const beschriftung = `Aufgabe ${t.nr}${markiert ? " (Flagge)" : ""}${erledigt ? " (fertig)" : ""}`;
            return (
              <button
                key={t.nr}
                type="button"
                className="schreib-tab"
                aria-pressed={t.nr === aktivesTeil.nr}
                aria-label={beschriftung}
                title={beschriftung}
                onClick={() => setAktivNr(t.nr)}
              >
                {t.nr}
                {markiert ? " (Flagge)" : ""}
                {erledigt ? " (fertig)" : ""}
              </button>
            );
          })}
        </div>
        <span className="klein gedaempft mono" aria-live="off">
          {restText}
          {gespeichertHinweis ? ` · ${gespeichertHinweis}` : ""}
        </span>
      </div>

      {zeigeLaden && <p className="gedaempft klein">Entwurf wird geladen …</p>}

      {fehler && (
        <div className="pruefung-fehler-box" role="alert">
          <span>{fehler}</span>
        </div>
      )}

      <div className="schreib-split">
        <div className="schreib-seite" aria-label="Aufgabenstellung">
          {linksInhalt ?? (
            <>
              <div className="pruefung-zeile-abstand">
                <strong>
                  Aufgabe {aktivesTeil.nr}
                  {aktivesTeil.titel ? `: ${aktivesTeil.titel}` : ""}
                </strong>
                <span className="klein gedaempft">{aktivesTeil.punkte} P.</span>
              </div>
              {aktivesTeil.altaufgaben && aktivesTeil.altaufgaben.length > 0 ? (
                aktivesTeil.altaufgaben.map((a) => (
                  <div key={a.lektion} className="stapel">
                    <Markdown text={a.aufgabe} />
                  </div>
                ))
              ) : (
                <p className="gedaempft klein">
                  {aktivesTeil.link
                    ? `Aufgabenblatt: ${aktivesTeil.link}`
                    : "Kein Aufgabentext hinterlegt."}
                </p>
              )}
            </>
          )}
        </div>

        <div className="schreib-seite" aria-label="Antwortfeld">
          <div className="pruefung-zeile-abstand">
            <strong>Antwort zu {aktivesTeil.nr}</strong>
            <div className="pruefung-zeile">
              <button
                type="button"
                data-testid="schreib-flagge"
                aria-pressed={hatFlagge}
                aria-label={hatFlagge ? `Flagge für Aufgabe ${aktivesTeil.nr} entfernen` : `Flagge für Aufgabe ${aktivesTeil.nr} setzen`}
                title={hatFlagge ? "Flagge entfernen" : "Aufgabe für später markieren"}
                disabled={gesperrt}
                onClick={() => schalteFlagge(aktivesTeil.nr)}
              >
                {hatFlagge ? "Flagge entfernen" : "Flagge setzen"}
              </button>
              <button
                type="button"
                data-testid="schreib-fertig"
                aria-pressed={istFertig}
                aria-label={istFertig ? `Aufgabe ${aktivesTeil.nr} wieder als offen markieren` : `Aufgabe ${aktivesTeil.nr} als fertig markieren`}
                title={istFertig ? "Wieder als offen markieren" : "Aufgabe als fertig markieren"}
                disabled={gesperrt}
                onClick={() => schalteFertig(aktivesTeil.nr)}
              >
                {istFertig ? "Offen markieren" : "Als fertig markieren"}
              </button>
            </div>
          </div>

          <div className="pruefung-feld">
            <div className="pruefung-zeile-abstand">
              <label htmlFor={antwortId}>Deine Lösung</label>
              <FeldDiktat
                feld={antwortFeldRef}
                wert={aktuelleAntwort}
                onWert={(text) => setzeAntwort(aktivesTeil.nr, text)}
                deaktiviert={gesperrt}
                aufnahme={aufnahme}
              />
            </div>
            <textarea
              id={antwortId}
              ref={antwortFeldRef}
              data-testid="schreib-antwort"
              className="schreib-textarea"
              placeholder="Schreibe oder diktiere deinen Rechenweg oder deine Erklärung …"
              value={aktuelleAntwort}
              disabled={gesperrt}
              onChange={(e) => setzeAntwort(aktivesTeil.nr, e.target.value)}
            />
          </div>

          <label className="pruefung-zeile klein">
            <span className="gedaempft">
              {aktuellesFoto ? `Foto angehängt: ${aktuellesFoto.name}` : "Optionales Foto anhängen"}
            </span>
            <input
              type="file"
              accept="image/*"
              aria-label={`Foto zu Aufgabe ${aktivesTeil.nr}`}
              disabled={gesperrt}
              onChange={(e) => void waehleFoto(e.target.files?.[0])}
            />
            {aktuellesFoto && (
              <button
                type="button"
                title={`Angehängtes Foto zu Aufgabe ${aktivesTeil.nr} entfernen`}
                aria-label={`Foto zu Aufgabe ${aktivesTeil.nr} entfernen`}
                disabled={gesperrt}
                onClick={() =>
                  setFotos((bisher) => {
                    const neu = { ...bisher };
                    delete neu[aktivesTeil.nr];
                    return neu;
                  })
                }
              >
                Foto entfernen
              </button>
            )}
          </label>

          <p className="gedaempft klein">
            Abgabe und KI-gestützte Korrektur laufen nach Ende der Prüfung über „Abgeben“ oben.
          </p>
        </div>
      </div>
    </section>
  );
}
