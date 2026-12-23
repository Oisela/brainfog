import { useEffect, useRef, useState } from "react";
import { faecherUebersicht, probeAufgaben, type Teilaufgabe } from "../api";
import { Dialog } from "../design/Dialog";
import { Schalter } from "../design/Schalter";
import { MuendlichPruefung } from "./MuendlichPruefung";
import { hatErlaubteHilfsmittel, type SchreibModus } from "./PruefKopfLeiste";
import { PruefWhiteboard } from "./PruefWhiteboard";
import {
  istTauri,
  ladeAktiveProbe,
  PROBE_FORTSETZEN_EVENT,
  probeStartenOptionen,
  type AktiveSchriftlicheProbe,
  type PrueferStil,
} from "./api";
import "./pruefung.css";

export const PROBE_START_EVENT = "brainfog:probepruefung-starten";

export interface ProbeStartDetail {
  cortex?: string | null;
  fachId?: string | null;
  pruefungId?: string | null;
  datei?: string | null;
  pfad?: string | null;
  hilfsmittel?: string[];
  hilfsmittelText?: string | null;
  modus?: "schriftlich" | "muendlich";
  dauerMin?: number;
  aufgaben?: Teilaufgabe[];
}

/** True when a string looks like a raw 26-char Crockford Base32 ULID ID rather than a subject name. */
export function istUlid(wert: string): boolean {
  return /^[0-9A-HJKMNP-TV-Z]{26}$/i.test(wert.trim());
}

type AktiveSitzung =
  | {
      art: "schriftlich";
      probeId: string;
      hatBackendProbe: boolean;
      titel: string;
      cortex: string | null;
      quelleLabel: string | null;
      aufgespart?: boolean;
      hilfsmittel: string[];
      zeitAktiv: boolean;
      dauerMin: number;
      initialPausiert?: boolean;
      schreibModus: SchreibModus;
      zwischenKorrektur: boolean;
      teile: Teilaufgabe[];
    }
  | {
      art: "muendlich";
      fach: string;
      fachName: string;
      stil: PrueferStil;
      dauerMin: number | null;
      themen: string[];
    };

/**
 * Central WF3 "Probeprüfung vorbereiten" dialog, mounted once in `Shell`.
 * Listens on `brainfog:probepruefung-starten` from all 4 entry points
 * (Cortex incl. WF6 `hilfsmittel`, Home/Wochenplan, Tutor-Startkarte, Dateien/Explorer)
 * and launches either the written `PruefWhiteboard` or `MuendlichPruefung`.
 */
export function ProbeStartDialog({
  initialOffen = false,
  initialDetail,
}: {
  /** Optional prop for tests & visual preview without dispatching a window event. */
  initialOffen?: boolean;
  initialDetail?: ProbeStartDetail;
}) {
  const [offen, setOffen] = useState(initialOffen);
  const [detail, setDetail] = useState<ProbeStartDetail>(initialDetail ?? {});
  const [art, setArt] = useState<"schriftlich" | "muendlich">(initialDetail?.modus ?? "schriftlich");
  const [zeitAktiv, setZeitAktiv] = useState(true);
  const [dauerMin, setDauerMin] = useState(String(initialDetail?.dauerMin ?? 90));
  const [schreibModus, setSchreibModus] = useState<SchreibModus>("app");
  const [zwischenKorrektur, setZwischenKorrektur] = useState(false);
  const [prueferStil, setPrueferStil] = useState<PrueferStil>("nachbohrend");
  const [muendlichDauer, setMuendlichDauer] = useState("15");
  const [themenText, setThemenText] = useState("");
  const [aufgeloesterFachName, setAufgeloesterFachName] = useState<string | null>(null);
  const [startFehler, setStartFehler] = useState<string | null>(null);
  const [aktiv, setAktiv] = useState<AktiveSitzung | null>(null);
  const startLaeuftRef = useRef(false);

  // Detect an active written mock exam persisted from before an app restart (#2768).
  useEffect(() => {
    if (istTauri()) {
      void ladeAktiveProbe();
    }
  }, []);

  useEffect(() => {
    const onStart = (ev: Event) => {
      const d = (ev as CustomEvent<ProbeStartDetail | undefined>).detail ?? {};
      setDetail(d);
      setArt(d.modus ?? "schriftlich");
      setZeitAktiv(true);
      setDauerMin(String(d.dauerMin ?? 90));
      setSchreibModus("app");
      setZwischenKorrektur(false);
      setPrueferStil("nachbohrend");
      setStartFehler(null);
      setOffen(true);
    };
    const onFortsetzen = (ev: Event) => {
      const p = (ev as CustomEvent<AktiveSchriftlicheProbe | undefined>).detail;
      if (!p) return;
      const fachLabel = p.fach_name && !istUlid(p.fach_name) ? p.fach_name : "Allgemein";
      setOffen(false);
      setStartFehler(null);
      setAktiv({
        art: "schriftlich",
        probeId: p.probe_id,
        hatBackendProbe: true,
        titel: `Probeprüfung · ${fachLabel}`,
        cortex: fachLabel,
        quelleLabel: p.titel || null,
        aufgespart: p.aufgespart,
        hilfsmittel: p.hilfsmittel,
        zeitAktiv: p.zeit_aktiv,
        dauerMin: p.dauer_min,
        initialPausiert: p.pausiert,
        schreibModus: p.schreib_modus,
        zwischenKorrektur: p.zwischen_korrektur,
        teile: p.teile,
      });
    };
    window.addEventListener(PROBE_START_EVENT, onStart);
    window.addEventListener(PROBE_FORTSETZEN_EVENT, onFortsetzen);
    return () => {
      window.removeEventListener(PROBE_START_EVENT, onStart);
      window.removeEventListener(PROBE_FORTSETZEN_EVENT, onFortsetzen);
    };
  }, []);

  // Resolve a raw ULID subject ID to its readable title so ULIDs never appear in the UI (#2759).
  useEffect(() => {
    const rawCortex = detail.cortex?.trim() ?? "";
    const rawFachId = detail.fachId?.trim() ?? "";
    const ulidKandidat = istUlid(rawCortex) ? rawCortex : !rawCortex && istUlid(rawFachId) ? rawFachId : null;
    if (!ulidKandidat) {
      setAufgeloesterFachName(null);
      return;
    }
    if (!istTauri()) {
      setAufgeloesterFachName(null);
      return;
    }
    let aktivLauf = true;
    void faecherUebersicht()
      .then((u) => {
        if (!aktivLauf) return;
        const treffer = u.faecher.find((f) => f.id === ulidKandidat);
        setAufgeloesterFachName(treffer?.titel?.trim() || null);
      })
      .catch(() => {
        if (aktivLauf) setAufgeloesterFachName(null);
      });
    return () => {
      aktivLauf = false;
    };
  }, [detail.cortex, detail.fachId]);

  const hilfsmittel = detail.hilfsmittel ?? [];
  const erlaubt = hatErlaubteHilfsmittel(hilfsmittel);
  const hilfsmittelAnzeige = detail.hilfsmittelText
    ? detail.hilfsmittelText
    : erlaubt
      ? hilfsmittel.join(", ")
      : "Keine Hilfsmittel erlaubt";

  const rawCortex = detail.cortex?.trim() ?? "";
  const fachName = aufgeloesterFachName || (rawCortex && !istUlid(rawCortex) ? rawCortex : "Allgemein");
  const quelleName = detail.pfad?.trim() || detail.datei?.trim() || null;
  const hatAufgaben = Boolean(detail.aufgaben && detail.aufgaben.length > 0);
  const hatPruefungId = Boolean(detail.pruefungId?.trim());
  const kannSchriftlichStarten = hatAufgaben || hatPruefungId;

  async function starten() {
    if (startLaeuftRef.current) return;
    startLaeuftRef.current = true;
    setStartFehler(null);
    try {
      if (art === "muendlich") {
        setOffen(false);
        const themen = themenText
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);
        const parsedMuendlich = muendlichDauer.trim() ? Number(muendlichDauer) : null;
        const gueltigeMuendlichDauer =
          parsedMuendlich !== null && Number.isFinite(parsedMuendlich) && parsedMuendlich >= 1
            ? Math.round(parsedMuendlich)
            : null;
        setAktiv({
          art: "muendlich",
          fach: detail.fachId?.trim() || fachName,
          fachName,
          stil: prueferStil,
          dauerMin: gueltigeMuendlichDauer,
          themen,
        });
        return;
      }

      if (!kannSchriftlichStarten) {
        setStartFehler("Bitte zuerst eine Altprüfung mit Aufgaben auswählen oder auf „Mündlich“ wechseln.");
        return;
      }

      const parsedDauer = Number(dauerMin);
      const gueltigeDauer = Number.isFinite(parsedDauer) && parsedDauer >= 1 ? Math.round(parsedDauer) : 90;
      let teile: Teilaufgabe[] = detail.aufgaben && detail.aufgaben.length > 0 ? detail.aufgaben : [];
      let probeId = `probe_${Date.now()}`;
      let hatBackendProbe = false;
      const pruefungId = detail.pruefungId?.trim();
      if (pruefungId && istTauri()) {
        try {
          probeId = await probeStartenOptionen(pruefungId, {
            limit_min: zeitAktiv ? gueltigeDauer : null,
            zeit_aktiv: zeitAktiv,
            schreib_modus: schreibModus,
            zwischen_korrektur: zwischenKorrektur,
            brett_id: null,
          });
          hatBackendProbe = true;
          if (teile.length === 0) {
            teile = await probeAufgaben(probeId);
          }
          void ladeAktiveProbe();
        } catch (e) {
          if (teile.length === 0) {
            setStartFehler(String(e));
            return;
          }
        }
      }
      if (teile.length === 0) {
        setStartFehler("Für diese Prüfung sind keine Aufgaben hinterlegt.");
        return;
      }
      setOffen(false);
      setAktiv({
        art: "schriftlich",
        probeId,
        hatBackendProbe,
        titel: `Probeprüfung · ${fachName}`,
        cortex: fachName,
        quelleLabel: quelleName,
        hilfsmittel,
        zeitAktiv,
        dauerMin: gueltigeDauer,
        schreibModus,
        zwischenKorrektur,
        teile,
      });
    } finally {
      startLaeuftRef.current = false;
    }
  }

  return (
    <>
      {offen && (
        <Dialog
          className="dialog-fenster"
          label="Probeprüfung vorbereiten"
          onSchliessen={() => setOffen(false)}
        >
          <div className="stapel probe-start-dialog" data-testid="probe-start-dialog">
            <h2>Probeprüfung vorbereiten</h2>
            <div className="probe-start-kontext klein gedaempft">
              <span>
                <strong>Fach / Cortex:</strong> {fachName}
              </span>
              {quelleName && (
                <span>
                  <strong>Quelle:</strong> {quelleName}
                </span>
              )}
            </div>

            <div className="pruef-umschalter" role="group" aria-label="Prüfungsart">
              <button
                type="button"
                className="pruef-kopf-knopf"
                aria-pressed={art === "schriftlich"}
                title="Schriftliche Probeprüfung auf dem Whiteboard"
                aria-label="Schriftliche Probeprüfung"
                onClick={() => setArt("schriftlich")}
              >
                Schriftlich
              </button>
              <button
                type="button"
                className="pruef-kopf-knopf"
                aria-pressed={art === "muendlich"}
                title="Mündliche Probeprüfung im Feynman-Prüfer-Modus"
                aria-label="Mündliche Probeprüfung"
                onClick={() => setArt("muendlich")}
              >
                Mündlich
              </button>
            </div>

            {art === "schriftlich" ? (
              <div className="stapel">
                <div className="probe-start-zeile">
                  <Schalter
                    an={zeitAktiv}
                    onWechsel={setZeitAktiv}
                    title={zeitAktiv ? "Zeitlimit ausschalten" : "Zeitlimit einschalten"}
                  >
                    Zeitlimit (Countdown)
                  </Schalter>
                </div>

                {zeitAktiv && (
                  <label className="pruefung-feld">
                    <span>Dauer (Minuten)</span>
                    <input
                      type="number"
                      min={1}
                      max={360}
                      value={dauerMin}
                      onChange={(e) => setDauerMin(e.target.value)}
                    />
                  </label>
                )}

                <div className="probe-start-zeile">
                  <span>Schreibmodus</span>
                  <div className="pruef-umschalter" role="group" aria-label="Schreibmodus wählen">
                    <button
                      type="button"
                      className="pruef-kopf-knopf"
                      aria-pressed={schreibModus === "app"}
                      title="Direkt auf dem A4-Lösungsblatt in der App schreiben"
                      aria-label="In der App schreiben"
                      onClick={() => setSchreibModus("app")}
                    >
                      In der App
                    </button>
                    <button
                      type="button"
                      className="pruef-kopf-knopf"
                      aria-pressed={schreibModus === "papier"}
                      title="Auf Papier oder externem Gerät rechnen"
                      aria-label="Auf Papier rechnen"
                      onClick={() => setSchreibModus("papier")}
                    >
                      Auf Papier
                    </button>
                  </div>
                </div>

                <div className="probe-start-zeile">
                  <Schalter
                    an={zwischenKorrektur}
                    onWechsel={setZwischenKorrektur}
                    title="Freiwillige Zwischenprüfung pro Aufgabe aktivieren"
                  >
                    Zwischen-Korrektur (optional, ohne Spoiler)
                  </Schalter>
                </div>

                <div className="probe-start-hilfsmittel" data-testid="probe-start-hilfsmittel">
                  <strong className="klein">Hilfsmittel (aus Cortex-Regeln, fest)</strong>
                  <p className="klein gedaempft">{hilfsmittelAnzeige}</p>
                </div>

                {!kannSchriftlichStarten && (
                  <div className="pruefung-hinweis" role="status" data-testid="probe-keine-aufgaben">
                    Für eine schriftliche Probeprüfung sind noch keine Aufgaben gewählt. Wähle zuerst eine
                    Altprüfung im Fach oder wechsle auf „Mündlich“.
                  </div>
                )}
              </div>
            ) : (
              <div className="stapel">
                <label className="pruefung-feld">
                  <span>Prüfer-Stil</span>
                  <select value={prueferStil} onChange={(e) => setPrueferStil(e.target.value as PrueferStil)}>
                    <option value="wohlwollend">Wohlwollend</option>
                    <option value="nachbohrend">Nachbohrend</option>
                    <option value="streng">Streng</option>
                  </select>
                </label>
                <label className="pruefung-feld">
                  <span>Dauer (Minuten, leer = offen)</span>
                  <input
                    type="number"
                    min={1}
                    max={120}
                    value={muendlichDauer}
                    onChange={(e) => setMuendlichDauer(e.target.value)}
                  />
                </label>
                <label className="pruefung-feld">
                  <span>Themen-Fokus (optional, kommasepariert)</span>
                  <input
                    type="text"
                    placeholder="z. B. Gaußsches Gesetz, Potential, Kondensator"
                    value={themenText}
                    onChange={(e) => setThemenText(e.target.value)}
                  />
                </label>
              </div>
            )}

            {startFehler && (
              <p className="fehler klein" role="alert" data-testid="probe-start-fehler">
                {startFehler}
              </p>
            )}

            <div className="zeile pruef-dialog-knoepfe">
              <button
                type="button"
                title="Vorbereitung abbrechen"
                aria-label="Abbrechen"
                onClick={() => setOffen(false)}
              >
                Abbrechen
              </button>
              <button
                type="button"
                className="primaer"
                data-testid="probe-start-los"
                disabled={art === "schriftlich" && !kannSchriftlichStarten}
                title={
                  art === "schriftlich" && !kannSchriftlichStarten
                    ? "Für eine schriftliche Probeprüfung bitte zuerst eine Prüfung mit Aufgaben wählen"
                    : "Probeprüfung jetzt starten"
                }
                aria-label="Probeprüfung starten"
                onClick={starten}
              >
                Probeprüfung starten
              </button>
            </div>
          </div>
        </Dialog>
      )}

      {aktiv?.art === "schriftlich" && (
        <div className="pruef-wb-overlay" role="dialog" aria-modal="true" aria-label={aktiv.titel}>
          <PruefWhiteboard
            probeId={aktiv.probeId}
            hatBackendProbe={aktiv.hatBackendProbe}
            titel={aktiv.titel}
            cortex={aktiv.cortex}
            quelleLabel={aktiv.quelleLabel}
            aufgespart={aktiv.aufgespart}
            teile={aktiv.teile}
            hilfsmittel={aktiv.hilfsmittel}
            initialZeitAktiv={aktiv.zeitAktiv}
            initialDauerMin={aktiv.dauerMin}
            initialPausiert={aktiv.initialPausiert}
            initialSchreibModus={aktiv.schreibModus}
            zwischenKorrektur={aktiv.zwischenKorrektur}
            onSchliessen={() => setAktiv(null)}
          />
        </div>
      )}

      {aktiv?.art === "muendlich" && (
        <Dialog
          className="dialog-fenster"
          label={`Mündliche Probeprüfung · ${aktiv.fachName}`}
          onSchliessen={() => setAktiv(null)}
        >
          <div className="stapel">
            <h2>Mündliche Probeprüfung · {aktiv.fachName}</h2>
            <MuendlichPruefung
              fach={aktiv.fach}
              initialStil={aktiv.stil}
              initialDauerMin={aktiv.dauerMin}
              initialThemen={aktiv.themen}
              onRundeBeendet={() => setAktiv(null)}
            />
          </div>
        </Dialog>
      )}
    </>
  );
}
