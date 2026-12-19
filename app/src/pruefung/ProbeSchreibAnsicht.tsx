import { useEffect, useRef, useState, type ReactNode } from "react";
import { korrekturKeyDa, korrekturVorschlagHolen, type Teilaufgabe } from "../api";
import { fotoAlsBase64 } from "../ansichten/foto";
import { hashFuer } from "../einstellungen/seiten";
import { Markdown } from "../markdown/Markdown";
import {
  probeEntwurfLaden,
  probeEntwurfLoeschen,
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
 * answer editor on the right, per-task flags, optional photo attachment,
 * crash-safe draft auto-save (`.lern/probe-entwurf/<probe-id>.json`) and hand-in
 * with optional AI evaluation check.
 */
export function ProbeSchreibAnsicht({
  probeId,
  teile,
  restText,
  linksInhalt,
  onAbgeben,
}: {
  probeId: string;
  teile: Teilaufgabe[];
  restText: string;
  /** Optional custom left pane (e.g. PDF viewer). */
  linksInhalt?: ReactNode;
  onAbgeben: () => Promise<void> | void;
}) {
  const [aktivNr, setAktivNr] = useState<string>(teile[0]?.nr ?? "");
  const [antworten, setAntworten] = useState<Record<string, string>>({});
  const [flaggen, setFlaggen] = useState<string[]>([]);
  const [fertig, setFertig] = useState<string[]>([]);
  const [fotos, setFotos] = useState<Record<string, FotoAnhang>>({});
  const [laedt, setLaedt] = useState(true);
  const [gespeichertHinweis, setGespeichertHinweis] = useState<string | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [kiFehler, setKiFehler] = useState<string | null>(null);
  const [kiHinweis, setKiHinweis] = useState<string | null>(null);
  const [kiLaeuft, setKiLaeuft] = useState(false);
  const [gibtAb, setGibtAb] = useState(false);
  const geladen = useRef(false);
  const zeigeLaden = useVerzoegertesLaden(laedt);

  useEffect(() => {
    if (!aktivNr && teile[0]?.nr) setAktivNr(teile[0].nr);
  }, [aktivNr, teile]);

  useEffect(() => {
    let lebt = true;
    geladen.current = false;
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
    if (!geladen.current || teile.length === 0) return;
    const timer = window.setTimeout(() => {
      probeEntwurfSpeichern({
        probe_id: probeId,
        antworten,
        flaggen,
        fertig,
        gespeichert_am: new Date().toISOString(),
      })
        .then(() => setGespeichertHinweis("Zwischengespeichert"))
        .catch((e) => setFehler(`Entwurf konnte nicht gespeichert werden: ${String(e)}`));
    }, 500);
    return () => window.clearTimeout(timer);
  }, [probeId, antworten, flaggen, fertig, teile.length]);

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
    setFlaggen((liste) => (liste.includes(nr) ? liste.filter((x) => x !== nr) : [...liste, nr]));
  }

  function schalteFertig(nr: string) {
    setFertig((liste) => (liste.includes(nr) ? liste.filter((x) => x !== nr) : [...liste, nr]));
  }

  async function waehleFoto(datei: File | undefined) {
    if (!datei) return;
    setFehler(null);
    try {
      const daten = await fotoAlsBase64(datei);
      setFotos((bisher) => ({ ...bisher, [aktivesTeil.nr]: { name: datei.name, daten } }));
    } catch {
      setFehler("Das Foto ließ sich nicht lesen.");
    }
  }

  async function kiAuswerten() {
    if (kiLaeuft) return;
    setKiFehler(null);
    setKiHinweis(null);
    setKiLaeuft(true);
    try {
      const keyDa = await korrekturKeyDa();
      if (!keyDa) {
        setKiFehler("Kein KI-Zugang eingerichtet. Prüfe deine Verbindungen, bevor du eine KI-Auswertung startest.");
        return;
      }
      const ergebnis = await korrekturVorschlagHolen(
        probeId,
        aktivesTeil.nr,
        aktuelleAntwort,
        aktuellesFoto?.daten ?? null,
      );
      setKiHinweis(ergebnis.vorschlag.begruendung || "KI-Vorschlag liegt vor.");
    } catch (e) {
      setKiFehler(`KI-Auswertung fehlgeschlagen: ${String(e)}`);
    } finally {
      setKiLaeuft(false);
    }
  }

  async function abgeben() {
    if (gibtAb) return;
    setGibtAb(true);
    setFehler(null);
    try {
      await onAbgeben();
      await probeEntwurfLoeschen(probeId).catch(() => false);
    } catch (e) {
      setFehler(String(e));
    } finally {
      setGibtAb(false);
    }
  }

  return (
    <section className="stapel" aria-label="Probeprüfung in der App schreiben">
      <div className="pruefung-zeile-abstand">
        <div className="schreib-reiter" role="group" aria-label="Aufgabenwahl">
          {teile.map((t) => {
            const markiert = flaggen.includes(t.nr);
            const erledigt = fertig.includes(t.nr);
            return (
              <button
                key={t.nr}
                type="button"
                className="schreib-tab"
                aria-pressed={t.nr === aktivesTeil.nr}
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
                onClick={() => schalteFlagge(aktivesTeil.nr)}
              >
                {hatFlagge ? "Flagge entfernen" : "Flagge setzen"}
              </button>
              <button
                type="button"
                data-testid="schreib-fertig"
                aria-pressed={istFertig}
                onClick={() => schalteFertig(aktivesTeil.nr)}
              >
                {istFertig ? "Offen markieren" : "Als fertig markieren"}
              </button>
            </div>
          </div>

          <label className="pruefung-feld">
            <span>Deine Lösung</span>
            <textarea
              data-testid="schreib-antwort"
              className="schreib-textarea"
              placeholder="Schreibe deinen Rechenweg oder deine Erklärung …"
              value={aktuelleAntwort}
              onChange={(e) =>
                setAntworten((bisher) => ({ ...bisher, [aktivesTeil.nr]: e.target.value }))
              }
            />
          </label>

          <label className="pruefung-zeile klein">
            <span className="gedaempft">
              {aktuellesFoto ? `Foto angehängt: ${aktuellesFoto.name}` : "Optionales Foto anhängen"}
            </span>
            <input
              type="file"
              accept="image/*"
              aria-label={`Foto zu Aufgabe ${aktivesTeil.nr}`}
              onChange={(e) => void waehleFoto(e.target.files?.[0])}
            />
            {aktuellesFoto && (
              <button
                type="button"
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

          {kiFehler && (
            <div className="pruefung-fehler-box" role="alert">
              <span>{kiFehler}</span>
              <a className="verweis" href={hashFuer("verbindungen")}>
                Zu Verbindungen
              </a>
            </div>
          )}

          {kiHinweis && (
            <div className="pruefung-hinweis" role="status">
              <strong>KI-Einschätzung:</strong> {kiHinweis}
            </div>
          )}

          <div className="pruefung-zeile-abstand">
            <button
              type="button"
              data-testid="schreib-ki-btn"
              disabled={kiLaeuft}
              onClick={() => void kiAuswerten()}
            >
              {kiLaeuft ? "KI prüft …" : "KI-Auswertung"}
            </button>
            <button
              type="button"
              className="primaer"
              data-testid="schreib-abgeben-btn"
              disabled={gibtAb}
              onClick={() => void abgeben()}
            >
              {gibtAb ? "Wird abgegeben …" : "Abgeben"}
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
