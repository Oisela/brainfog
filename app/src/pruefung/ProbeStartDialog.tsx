import { useEffect, useRef, useState } from "react";
import { altpruefungen, faecherUebersicht, probeAufgaben, type FachZeile, type Teilaufgabe } from "../api";
import { lektionFenster } from "../brett/lektion";
import { Dialog } from "../design/Dialog";
import { Schalter } from "../design/Schalter";
import { leseAppSprache, uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { useNavigation } from "../layout/navigation";
import { MuendlichDialog } from "./MuendlichDialog";
import { hatErlaubteHilfsmittel, type SchreibModus } from "./PruefKopfLeiste";
import { PruefWhiteboard } from "./PruefWhiteboard";
import {
  istTauri,
  ladeAktiveProbe,
  PROBE_FORTSETZEN_EVENT,
  probeStartenOptionen,
  useVerzoegertesLaden,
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

export interface AltpruefungAuswahl {
  id: string;
  titel: string;
  datum: string | null;
  dauer_min: number | null;
  link: string | null;
  fachId: string;
  fachTitel: string;
}

/** True when a string looks like a raw 26-char Crockford Base32 ULID ID rather than a subject name. */
export function istUlid(wert: string): boolean {
  return /^[0-9A-HJKMNP-TV-Z]{26}$/i.test(wert.trim());
}

function findeFach(faecher: FachZeile[], detail: ProbeStartDetail): FachZeile | null {
  const fid = detail.fachId?.trim();
  if (fid) {
    const byId = faecher.find((f) => f.id === fid);
    if (byId) return byId;
  }
  const ctx = detail.cortex?.trim();
  if (!ctx) return null;
  const byCtxId = faecher.find((f) => f.id === ctx);
  if (byCtxId) return byCtxId;
  const norm = ctx.toLowerCase();
  return (
    faecher.find((f) => f.titel.trim().toLowerCase() === norm || f.kurz?.trim().toLowerCase() === norm) ?? null
  );
}

function normBasisname(wert: string): string {
  const ohneHash = wert.split("#")[0].trim().replace(/\\/g, "/");
  const basis = ohneHash.split("/").pop() ?? ohneHash;
  return basis.replace(/\.[^.]+$/, "").toLowerCase();
}

/** Matches an exam entry against a caller-supplied file identifier or path (e.g. from Explorer). */
export function findePassendePruefung(
  liste: AltpruefungAuswahl[],
  datei?: string | null,
  pfad?: string | null,
): AltpruefungAuswahl | null {
  const roh = [datei?.trim(), pfad?.trim()].filter((s): s is string => Boolean(s));
  if (roh.length === 0) return null;
  const exakt = liste.find((p) => roh.includes(p.id));
  if (exakt) return exakt;
  const normPfade = roh.map((s) => s.split("#")[0].replace(/\\/g, "/").toLowerCase());
  const linkTreffer = liste.find((p) => {
    const link = p.link?.split("#")[0].trim().replace(/\\/g, "/").toLowerCase();
    if (!link) return false;
    return normPfade.some((np) => link === np || link.endsWith(`/${np}`) || np.endsWith(`/${link}`));
  });
  if (linkTreffer) return linkTreffer;
  const stems = roh.map(normBasisname).filter((s) => s.length >= 2);
  return (
    liste.find((p) => {
      const linkStem = p.link ? normBasisname(p.link) : "";
      const titelNorm = p.titel.trim().toLowerCase();
      return stems.some(
        (st) =>
          (linkStem && linkStem === st) ||
          titelNorm === st ||
          (st.length >= 3 && (titelNorm.includes(st) || st.includes(titelNorm))),
      );
    }) ?? null
  );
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
      fachThemen: string[];
    };

/**
 * Central WF3 "Probeprüfung vorbereiten" dialog, mounted once in `Shell`.
 * Listens on `brainfog:probepruefung-starten` from all entry points
 * (Cortex incl. WF6 `hilfsmittel`, Home/Wochenplan, Tutor-Startkarte, Fächer, Dateien/Explorer)
 * and launches either the written `PruefWhiteboard` or `MuendlichDialog`.
 */
export function ProbeStartDialog({
  initialOffen = false,
  initialDetail,
}: {
  /** Optional prop for tests & visual preview without dispatching a window event. */
  initialOffen?: boolean;
  initialDetail?: ProbeStartDetail;
}) {
  const [sprache] = useAppSprache();
  const tx = (de: string, en: string) => uebersetze(sprache, de, en);
  const { geheZu } = useNavigation();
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
  const [aufgeloesterFachId, setAufgeloesterFachId] = useState<string | null>(null);
  const [aufgeloesterFachName, setAufgeloesterFachName] = useState<string | null>(null);
  const [fachThemen, setFachThemen] = useState<string[]>([]);
  const [verfuegbarePruefungen, setVerfuegbarePruefungen] = useState<AltpruefungAuswahl[]>([]);
  const [gewaehltePruefungId, setGewaehltePruefungId] = useState("");
  const [laedtPruefungen, setLaedtPruefungen] = useState(false);
  const [pruefungLadeFehler, setPruefungLadeFehler] = useState<string | null>(null);
  const [startFehler, setStartFehler] = useState<string | null>(null);
  const [aktiv, setAktiv] = useState<AktiveSitzung | null>(null);
  const startLaeuftRef = useRef(false);
  const zeigePruefungLaden = useVerzoegertesLaden(laedtPruefungen);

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
      setVerfuegbarePruefungen([]);
      setGewaehltePruefungId("");
      setPruefungLadeFehler(null);
      setStartFehler(null);
      setOffen(true);
    };
    const onFortsetzen = (ev: Event) => {
      const p = (ev as CustomEvent<AktiveSchriftlicheProbe | undefined>).detail;
      if (!p) return;
      const aktSprache = leseAppSprache();
      const fachLabel =
        p.fach_name && !istUlid(p.fach_name) ? p.fach_name : uebersetze(aktSprache, "Allgemein", "General");
      setOffen(false);
      setStartFehler(null);
      setAktiv({
        art: "schriftlich",
        probeId: p.probe_id,
        hatBackendProbe: true,
        titel: uebersetze(aktSprache, `Probeprüfung · ${fachLabel}`, `Mock exam · ${fachLabel}`),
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

  // Resolve subject names (never show raw ULIDs, #2759) and load selectable past exams when no pruefungId/tasks were passed.
  useEffect(() => {
    if (!offen || !istTauri()) {
      setAufgeloesterFachId(null);
      setAufgeloesterFachName(null);
      setFachThemen([]);
      setVerfuegbarePruefungen([]);
      setGewaehltePruefungId("");
      setLaedtPruefungen(false);
      setPruefungLadeFehler(null);
      return;
    }

    const brauchtPruefungen = !detail.pruefungId?.trim() && !(detail.aufgaben && detail.aufgaben.length > 0);
    let aktivLauf = true;
    if (brauchtPruefungen) {
      setLaedtPruefungen(true);
      setPruefungLadeFehler(null);
    }

    void faecherUebersicht()
      .then(async (u) => {
        if (!aktivLauf) return;
        const treffer = findeFach(u.faecher, detail);
        setAufgeloesterFachId(treffer?.id ?? null);
        setAufgeloesterFachName(treffer?.titel?.trim() || null);
        setFachThemen(treffer?.themen?.map((t) => t.titel).filter(Boolean) ?? []);

        if (!brauchtPruefungen) return;

        const zielFaecher = treffer ? [treffer] : u.faecher;
        const ergebnisse = await Promise.all(
          zielFaecher.map(async (f) => {
            try {
              const res = await altpruefungen(f.id);
              return res.pruefungen.map((p) => ({
                id: p.id,
                titel: p.titel,
                datum: p.datum,
                dauer_min: p.dauer_min,
                link: p.link ?? null,
                fachId: f.id,
                fachTitel: f.titel.trim() || f.id,
              }));
            } catch {
              return [];
            }
          }),
        );
        if (!aktivLauf) return;
        const liste = ergebnisse.flat();
        const passend = findePassendePruefung(liste, detail.datei, detail.pfad) ?? liste[0] ?? null;
        setVerfuegbarePruefungen(liste);
        setGewaehltePruefungId(passend?.id ?? "");
        if (!detail.dauerMin && passend?.dauer_min) {
          setDauerMin(String(passend.dauer_min));
        }
        setLaedtPruefungen(false);
      })
      .catch((e) => {
        if (!aktivLauf) return;
        setAufgeloesterFachId(null);
        setAufgeloesterFachName(null);
        setFachThemen([]);
        if (brauchtPruefungen) {
          setVerfuegbarePruefungen([]);
          setGewaehltePruefungId("");
          setPruefungLadeFehler(String(e));
          setLaedtPruefungen(false);
        }
      });

    return () => {
      aktivLauf = false;
    };
  }, [offen, detail]);

  const hilfsmittel = detail.hilfsmittel ?? [];
  const erlaubt = hatErlaubteHilfsmittel(hilfsmittel);
  const hilfsmittelAnzeige = detail.hilfsmittelText
    ? detail.hilfsmittelText
    : erlaubt
      ? hilfsmittel.join(", ")
      : tx("Keine Hilfsmittel erlaubt", "No aids allowed");

  const allgemeinLabel = tx("Allgemein", "General");
  const rawCortex = detail.cortex?.trim() ?? "";
  const fachName = aufgeloesterFachName || (rawCortex && !istUlid(rawCortex) ? rawCortex : allgemeinLabel);
  const quelleName = detail.pfad?.trim() || detail.datei?.trim() || null;
  const hatAufgaben = Boolean(detail.aufgaben && detail.aufgaben.length > 0);
  const effektivePruefungId = detail.pruefungId?.trim() || gewaehltePruefungId.trim();
  const gewaehltePruefung = verfuegbarePruefungen.find((p) => p.id === effektivePruefungId) ?? null;
  const hatPruefungId = Boolean(effektivePruefungId);
  const kannSchriftlichStarten = hatAufgaben || hatPruefungId;
  const mehrereFaecherInAuswahl = new Set(verfuegbarePruefungen.map((p) => p.fachId)).size > 1;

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
          fach: detail.fachId?.trim() || aufgeloesterFachId || fachName,
          fachName,
          stil: prueferStil,
          dauerMin: gueltigeMuendlichDauer,
          themen,
          fachThemen,
        });
        return;
      }

      if (!kannSchriftlichStarten) {
        setStartFehler(
          tx(
            "Bitte zuerst eine Altprüfung mit Aufgaben auswählen oder auf „Mündlich“ wechseln.",
            "Please select a past exam with tasks first or switch to “Oral”.",
          ),
        );
        return;
      }

      const parsedDauer = Number(dauerMin);
      const gueltigeDauer = Number.isFinite(parsedDauer) && parsedDauer >= 1 ? Math.round(parsedDauer) : 90;
      let teile: Teilaufgabe[] = detail.aufgaben && detail.aufgaben.length > 0 ? detail.aufgaben : [];
      let probeId = `probe_${Date.now()}`;
      let hatBackendProbe = false;
      if (effektivePruefungId && istTauri()) {
        try {
          probeId = await probeStartenOptionen(effektivePruefungId, {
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
        setStartFehler(tx("Für diese Prüfung sind keine Aufgaben hinterlegt.", "No tasks are stored for this exam."));
        return;
      }
      const effektiverFachName = fachName !== allgemeinLabel ? fachName : gewaehltePruefung?.fachTitel || allgemeinLabel;
      setOffen(false);
      setAktiv({
        art: "schriftlich",
        probeId,
        hatBackendProbe,
        titel: tx(`Probeprüfung · ${effektiverFachName}`, `Mock exam · ${effektiverFachName}`),
        cortex: effektiverFachName,
        quelleLabel: quelleName || gewaehltePruefung?.titel || null,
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
          label={tx("Probeprüfung vorbereiten", "Prepare mock exam")}
          onSchliessen={() => setOffen(false)}
        >
          <div className="stapel probe-start-dialog" data-testid="probe-start-dialog">
            <h2>{tx("Probeprüfung vorbereiten", "Prepare mock exam")}</h2>
            <div className="probe-start-kontext klein gedaempft">
              <span>
                <strong>{tx("Fach / Cortex:", "Subject / Cortex:")}</strong> {fachName}
              </span>
              {quelleName && (
                <span>
                  <strong>{tx("Quelle:", "Source:")}</strong> {quelleName}
                </span>
              )}
            </div>

            <div className="pruef-umschalter" role="group" aria-label={tx("Prüfungsart", "Exam type")}>
              <button
                type="button"
                className="pruef-kopf-knopf"
                aria-pressed={art === "schriftlich"}
                title={tx("Schriftliche Probeprüfung auf dem Whiteboard", "Written mock exam on the whiteboard")}
                aria-label={tx("Schriftliche Probeprüfung", "Written mock exam")}
                onClick={() => setArt("schriftlich")}
              >
                {tx("Schriftlich", "Written")}
              </button>
              <button
                type="button"
                className="pruef-kopf-knopf"
                aria-pressed={art === "muendlich"}
                title={tx("Mündliche Probeprüfung im Feynman-Prüfer-Modus", "Oral mock exam in Feynman examiner mode")}
                aria-label={tx("Mündliche Probeprüfung", "Oral mock exam")}
                onClick={() => setArt("muendlich")}
              >
                {tx("Mündlich", "Oral")}
              </button>
            </div>

            {art === "schriftlich" ? (
              <div className="stapel">
                {!detail.pruefungId?.trim() && !hatAufgaben && (
                  <>
                    {zeigePruefungLaden && (
                      <p className="gedaempft klein" role="status">
                        {tx("Altprüfungen werden geladen …", "Loading past exams …")}
                      </p>
                    )}
                    {pruefungLadeFehler && (
                      <p className="fehler klein" role="alert">
                        {tx(
                          `Altprüfungen konnten nicht geladen werden: ${pruefungLadeFehler}`,
                          `Could not load past exams: ${pruefungLadeFehler}`,
                        )}
                      </p>
                    )}
                    {verfuegbarePruefungen.length > 0 && (
                      <label className="pruefung-feld">
                        <span>{tx("Altprüfung", "Past exam")}</span>
                        <select
                          data-testid="probe-altpruefung-auswahl"
                          value={gewaehltePruefungId}
                          onChange={(e) => {
                            const id = e.target.value;
                            setGewaehltePruefungId(id);
                            const eintrag = verfuegbarePruefungen.find((p) => p.id === id);
                            if (!detail.dauerMin && eintrag?.dauer_min) {
                              setDauerMin(String(eintrag.dauer_min));
                            }
                          }}
                        >
                          {verfuegbarePruefungen.map((p) => (
                            <option key={p.id} value={p.id}>
                              {mehrereFaecherInAuswahl ? `${p.fachTitel} · ` : ""}
                              {p.titel}
                              {p.datum ? ` (${p.datum})` : ""}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                  </>
                )}

                <div className="probe-start-zeile">
                  <Schalter
                    an={zeitAktiv}
                    onWechsel={setZeitAktiv}
                    title={zeitAktiv ? tx("Zeitlimit ausschalten", "Disable time limit") : tx("Zeitlimit einschalten", "Enable time limit")}
                  >
                    {tx("Zeitlimit (Countdown)", "Time limit (countdown)")}
                  </Schalter>
                </div>

                {zeitAktiv && (
                  <label className="pruefung-feld">
                    <span>{tx("Dauer (Minuten)", "Duration (minutes)")}</span>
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
                  <span>{tx("Schreibmodus", "Writing mode")}</span>
                  <div className="pruef-umschalter" role="group" aria-label={tx("Schreibmodus wählen", "Select writing mode")}>
                    <button
                      type="button"
                      className="pruef-kopf-knopf"
                      aria-pressed={schreibModus === "app"}
                      title={tx("Direkt auf dem A4-Lösungsblatt in der App schreiben", "Write directly on the A4 answer sheet in the app")}
                      aria-label={tx("In der App schreiben", "Write in the app")}
                      onClick={() => setSchreibModus("app")}
                    >
                      {tx("In der App", "In the app")}
                    </button>
                    <button
                      type="button"
                      className="pruef-kopf-knopf"
                      aria-pressed={schreibModus === "papier"}
                      title={tx("Auf Papier oder externem Gerät rechnen", "Work on paper or an external device")}
                      aria-label={tx("Auf Papier rechnen", "Work on paper")}
                      onClick={() => setSchreibModus("papier")}
                    >
                      {tx("Auf Papier", "On paper")}
                    </button>
                  </div>
                </div>

                <div className="probe-start-zeile">
                  <Schalter
                    an={zwischenKorrektur}
                    onWechsel={setZwischenKorrektur}
                    title={tx("Freiwillige Zwischenprüfung pro Aufgabe aktivieren", "Enable optional intermediate check per task")}
                  >
                    {tx("Zwischen-Korrektur (optional, ohne Spoiler)", "Intermediate check (optional, no spoilers)")}
                  </Schalter>
                </div>

                <div className="probe-start-hilfsmittel" data-testid="probe-start-hilfsmittel">
                  <strong className="klein">{tx("Hilfsmittel (aus Cortex-Regeln, fest)", "Aids (from Cortex rules, fixed)")}</strong>
                  <p className="klein gedaempft">{hilfsmittelAnzeige}</p>
                </div>

                {!laedtPruefungen && !kannSchriftlichStarten && (
                  <div className="pruefung-hinweis" role="status" data-testid="probe-keine-aufgaben">
                    {tx(
                      "Für eine schriftliche Probeprüfung sind noch keine Aufgaben gewählt. Wähle zuerst eine Altprüfung im Fach oder wechsle auf „Mündlich“.",
                      "No tasks are selected for a written mock exam yet. Choose a past exam in the subject first or switch to “Oral”.",
                    )}
                  </div>
                )}
              </div>
            ) : (
              <div className="stapel">
                <label className="pruefung-feld">
                  <span>{tx("Prüfer-Stil", "Examiner style")}</span>
                  <select value={prueferStil} onChange={(e) => setPrueferStil(e.target.value as PrueferStil)}>
                    <option value="wohlwollend">{tx("Wohlwollend", "Supportive")}</option>
                    <option value="nachbohrend">{tx("Nachbohrend", "Probing")}</option>
                    <option value="streng">{tx("Streng", "Strict")}</option>
                  </select>
                </label>
                <label className="pruefung-feld">
                  <span>{tx("Dauer (Minuten, leer = offen)", "Duration (minutes, empty = open)")}</span>
                  <input
                    type="number"
                    min={1}
                    max={120}
                    value={muendlichDauer}
                    onChange={(e) => setMuendlichDauer(e.target.value)}
                  />
                </label>
                <label className="pruefung-feld">
                  <span>{tx("Themen-Fokus (optional, kommasepariert)", "Topic focus (optional, comma-separated)")}</span>
                  <input
                    type="text"
                    placeholder={tx("z. B. Gaußsches Gesetz, Potential, Kondensator", "e.g. Gauss's law, potential, capacitor")}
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
                title={tx("Vorbereitung abbrechen", "Cancel setup")}
                aria-label={tx("Abbrechen", "Cancel")}
                onClick={() => setOffen(false)}
              >
                {tx("Abbrechen", "Cancel")}
              </button>
              <button
                type="button"
                className="primaer"
                data-testid="probe-start-los"
                disabled={art === "schriftlich" && !kannSchriftlichStarten}
                title={
                  art === "schriftlich" && !kannSchriftlichStarten
                    ? tx("Für eine schriftliche Probeprüfung bitte zuerst eine Prüfung mit Aufgaben wählen", "Please select an exam with tasks first for a written mock exam")
                    : tx("Probeprüfung jetzt starten", "Start mock exam now")
                }
                aria-label={tx("Probeprüfung starten", "Start mock exam")}
                onClick={starten}
              >
                {tx("Probeprüfung starten", "Start mock exam")}
              </button>
            </div>
          </div>
        </Dialog>
      )}

      {aktiv?.art === "schriftlich" && (
        <Dialog
          className="pruef-wb-overlay"
          label={aktiv.titel}
          schleier={false}
          onSchliessen={() => setAktiv(null)}
        >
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
            onAufgabeZerlegen={(nr) => {
              const cortex = aktiv.cortex ?? undefined;
              setAktiv(null);
              lektionFenster.oeffne({ uebung: true, cortex, aufgabe: nr });
              geheZu("tutor");
            }}
          />
        </Dialog>
      )}

      {aktiv?.art === "muendlich" && (
        <MuendlichDialog
          fachId={aktiv.fach}
          fachTitel={aktiv.fachName}
          themen={aktiv.fachThemen}
          initialStil={aktiv.stil}
          initialDauerMin={aktiv.dauerMin}
          initialThemen={aktiv.themen}
          onSchliessen={() => setAktiv(null)}
        />
      )}
    </>
  );
}
