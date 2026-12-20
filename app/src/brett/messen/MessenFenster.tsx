import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Dialog } from "../../design/Dialog";
import { SynapseVerknuepfung } from "../../design/SynapseVerknuepfung";
import { DiktatKnopf } from "../../sprache/DiktatKnopf";
import { Text } from "../karten";
import {
  feynmanPunkteAus,
  leseSkizzeBildBase64,
  messen,
  messenApi,
  pruefeSkizzeBild,
  SKIZZE_BILD_TYPEN,
  stichwortAnkerAus,
  type OffeneMessung,
} from "./messen";
import type { EinstufungsAntwort } from "../../../../typen/EinstufungsAntwort";
import type { EinstufungsFrage } from "../../../../typen/EinstufungsFrage";
import type { FeynmanPruefung } from "../../../../typen/FeynmanPruefung";
import type { FeynmanStand } from "../../../../typen/FeynmanStand";
import "./messen.css";

type Antworten = Record<string, { gewaehlt?: number[]; eingabe?: string; geraten?: boolean; weissNicht?: boolean }>;
type MessenModus = "mc" | "feynman" | "explain_draw";
type PunktAnzeige = "ok" | "frage" | "fehlt" | "offen";

const BUCHSTABEN = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

const beantwortet = (f: EinstufungsFrage, a: Antworten[string] | undefined) =>
  f.eingabe ? !!a?.eingabe?.trim() : !!a?.weissNicht || (a?.gewaehlt?.length ?? 0) > 0;

function anzeigeFuer(stand: FeynmanStand | undefined): PunktAnzeige {
  if (stand === "gekonnt") return "ok";
  if (stand === "teilweise") return "frage";
  if (stand === "fehlt") return "fehlt";
  return "offen";
}

function Frage({
  f,
  nummer,
  a,
  setze,
}: {
  f: EinstufungsFrage;
  nummer: number;
  a: Antworten[string] | undefined;
  setze: (a: Antworten[string]) => void;
}) {
  const mehrere = f.richtig.length > 1;
  const gewaehlt = a?.gewaehlt ?? [];
  const weissNicht = !!a?.weissNicht;
  const hatLoesung = f.richtig.length > 0;
  const komplettRichtig =
    !weissNicht &&
    hatLoesung &&
    gewaehlt.length === f.richtig.length &&
    gewaehlt.every((i) => f.richtig.includes(i));
  const geraten = komplettRichtig && !!a?.geraten;
  return (
    <fieldset className="messen-frage">
      <legend className="messen-frage-kopf">
        <span className="messen-frage-nr">{nummer}</span>
        <span>
          <Text text={f.frage} />
        </span>
      </legend>
      {f.eingabe ? (
        <input
          type="text"
          className="messen-textfeld"
          aria-label="Deine Antwort"
          placeholder="Kurz antworten …"
          value={a?.eingabe ?? ""}
          onChange={(e) => setze({ eingabe: e.target.value })}
        />
      ) : (
        <div className="messen-optionen">
          {f.optionen.map((o, idx) => {
            const an = !weissNicht && gewaehlt.includes(o.index);
            const zeichen = BUCHSTABEN[idx] ?? String(idx + 1);
            const istRichtig = hatLoesung && f.richtig.includes(o.index);
            const zustand = !an || !hatLoesung ? "" : geraten ? " unsicher" : istRichtig ? " richtig" : " falsch";
            return (
              <label key={o.index} className={`messen-option${an ? " aktiv" : ""}${zustand}`}>
                <input
                  className="messen-input"
                  type={mehrere ? "checkbox" : "radio"}
                  name={f.id}
                  checked={an}
                  onChange={() => {
                    setze({
                      gewaehlt: mehrere
                        ? an
                          ? gewaehlt.filter((i) => i !== o.index)
                          : [...gewaehlt, o.index]
                        : [o.index],
                    });
                  }}
                />
                <span className="messen-option-nr" aria-hidden="true">
                  {an && hatLoesung ? (geraten ? "?" : istRichtig ? "✓" : "✗") : zeichen}
                </span>
                <span className="messen-option-text">
                  <Text text={o.text} />
                </span>
              </label>
            );
          })}
          <label className={`messen-option messen-option-weiss-nicht${weissNicht ? " aktiv unsicher" : ""}`}>
            <input
              className="messen-input"
              type={mehrere ? "checkbox" : "radio"}
              name={f.id}
              checked={weissNicht}
              onChange={() => {
                setze(mehrere && weissNicht ? {} : { weissNicht: true });
              }}
            />
            <span className="messen-option-nr" aria-hidden="true">
              ?
            </span>
            <span className="messen-option-text">Weiß ich nicht</span>
          </label>
          {(weissNicht || (hatLoesung && gewaehlt.length > 0 && (komplettRichtig || f.antwort))) && (
            <div
              className={`messen-mc-hinweis${
                weissNicht || geraten ? " unsicher" : komplettRichtig ? " richtig" : " falsch"
              }`}
              role="status"
            >
              <div className="messen-mc-hinweis-zeile">
                <span className="messen-mc-hinweis-text">
                  <strong>
                    {weissNicht
                      ? "? Kein Problem – wird mit erklärt."
                      : geraten
                        ? `? Geschätzt / Bauchgefühl${f.antwort ? ":" : " – wird kurz gefestigt."}`
                        : komplettRichtig
                          ? `✓ Richtig${f.antwort ? ":" : "."}`
                          : "✗ Hinweis:"}
                  </strong>
                  {f.antwort && (
                    <>
                      {" "}
                      <Text text={f.antwort} />
                    </>
                  )}
                </span>
                {komplettRichtig && (
                  <button
                    type="button"
                    className={`messen-unsicher-knopf${geraten ? " aktiv" : ""}`}
                    aria-pressed={geraten}
                    onClick={() => setze({ gewaehlt, geraten: !geraten })}
                  >
                    War geschätzt / Bauchgefühl
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </fieldset>
  );
}

interface MessenEntwurf {
  modus: MessenModus;
  antworten: Antworten;
  feynmanText: string;
  skizzeText: string;
  ankerOffen: boolean;
  unterantworten: Record<string, string>;
  pruefung: FeynmanPruefung | null;
  gepruefterText: string;
  g5Verbunden: boolean;
}

const entwuerfe = new Map<string, MessenEntwurf>();
const entwurfKey = (o: OffeneMessung) => `${o.key}:${o.id}`;

function Fenster({ o }: { o: OffeneMessung }) {
  const eKey = entwurfKey(o);
  const gespeichert = entwuerfe.get(eKey);
  const [modus, setModus] = useState<MessenModus>(gespeichert?.modus ?? "mc");
  const [antworten, setAntworten] = useState<Antworten>(gespeichert?.antworten ?? {});
  const [feynmanText, setFeynmanText] = useState(gespeichert?.feynmanText ?? "");
  const [skizzeText, setSkizzeText] = useState(gespeichert?.skizzeText ?? "");
  const [ankerOffen, setAnkerOffen] = useState(gespeichert?.ankerOffen ?? false);
  const [unterantworten, setUnterantworten] = useState<Record<string, string>>(gespeichert?.unterantworten ?? {});
  const [pruefung, setPruefung] = useState<FeynmanPruefung | null>(gespeichert?.pruefung ?? null);
  const [gepruefterText, setGepruefterText] = useState<string>(gespeichert?.gepruefterText ?? "");
  const [prueft, setPrueft] = useState(false);
  const [g5Verbunden, setG5Verbunden] = useState(gespeichert?.g5Verbunden ?? false);
  const [fehler, setFehler] = useState<string | null>(null);
  const [skizzeFehler, setSkizzeFehler] = useState<string | null>(null);
  const [erkenntBild, setErkenntBild] = useState(false);
  const [sendet, setSendet] = useState(false);
  const feldRef = useRef<HTMLTextAreaElement | null>(null);
  const skizzeDateiRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    entwuerfe.set(eKey, {
      modus,
      antworten,
      feynmanText,
      skizzeText,
      ankerOffen,
      unterantworten,
      pruefung,
      gepruefterText,
      g5Verbunden,
    });
  }, [eKey, modus, antworten, feynmanText, skizzeText, ankerOffen, unterantworten, pruefung, gepruefterText, g5Verbunden]);

  const feynmanPunkte = useMemo(() => feynmanPunkteAus(o.messung.fragen), [o.messung.fragen]);
  const stichwortAnker = useMemo(() => stichwortAnkerAus(o.messung.fragen), [o.messung.fragen]);
  const istFeynman = modus === "feynman" || modus === "explain_draw";
  const mcFertig = o.messung.fragen.length > 0 && o.messung.fragen.every((f) => beantwortet(f, antworten[f.id]));
  const gesamtText = useMemo(() => {
    const zusatz = Object.values(unterantworten)
      .map((s) => s.trim())
      .filter(Boolean)
      .join(" ");
    return [feynmanText.trim(), zusatz].filter(Boolean).join(" ").trim();
  }, [feynmanText, unterantworten]);
  const aktiveSkizze = modus === "explain_draw" ? skizzeText.trim() : "";
  const hatAntwort = Boolean(gesamtText || aktiveSkizze);
  const pruefSchluessel = `${gesamtText}\0${aktiveSkizze}`;

  const g5Aktiv =
    g5Verbunden ||
    (modus === "mc" && mcFertig) ||
    (istFeynman && !!pruefung && pruefung.punkte.some((p) => p.stand === "gekonnt"));

  const urteilFuer = (frageId: string) => pruefung?.punkte.find((u) => u.frage === frageId);

  const pruefeInhaltlich = async (): Promise<FeynmanPruefung | null> => {
    if (!hatAntwort) return null;
    setPrueft(true);
    setFehler(null);
    try {
      const r = await messenApi.feynmanPruefen(
        o.messung.thema.id,
        o.messung.thema.titel,
        feynmanPunkte,
        gesamtText,
        aktiveSkizze || undefined,
      );
      setPruefung(r);
      setGepruefterText(pruefSchluessel);
      return r;
    } catch (e) {
      setFehler(String(e));
      return null;
    } finally {
      setPrueft(false);
    }
  };

  const erkenneSkizzeBild = async (datei: File | undefined) => {
    if (!datei) return;
    setSkizzeFehler(null);
    const problem = pruefeSkizzeBild(datei);
    if (problem) {
      setSkizzeFehler(problem);
      return;
    }
    setErkenntBild(true);
    try {
      const bild = await leseSkizzeBildBase64(datei);
      const erkannt = (await messenApi.handschriftErkennen(o.messung.thema.titel, bild)).trim();
      if (!erkannt) {
        setSkizzeFehler("Keine lesbare Handschrift oder Formel im Bild erkannt.");
        return;
      }
      setSkizzeText((alt) => (alt.trim() ? `${alt.trim()}\n${erkannt}` : erkannt));
    } catch (e) {
      setSkizzeFehler(e instanceof Error ? e.message : String(e));
    } finally {
      setErkenntBild(false);
    }
  };

  const abgebenMc = async () => {
    setSendet(true);
    setFehler(null);
    setG5Verbunden(true);
    const liste: EinstufungsAntwort[] = o.messung.fragen.map((f) => {
      const ant = antworten[f.id];
      if (ant?.weissNicht) {
        return { frage: f.id, einschaetzung: "fehlt" };
      }
      return {
        frage: f.id,
        ...(ant?.gewaehlt ? { gewaehlt: ant.gewaehlt } : {}),
        ...(ant?.eingabe !== undefined ? { eingabe: ant.eingabe } : {}),
        ...(ant?.geraten ? { geraten: true } : {}),
      };
    });
    try {
      await messen.abgeben(o.key, liste);
    } catch (e) {
      setFehler(String(e));
      setSendet(false);
    }
  };

  const abgebenFeynman = async () => {
    if (!hatAntwort) return;
    setSendet(true);
    setFehler(null);
    try {
      const aktuell = pruefung && gepruefterText === pruefSchluessel ? pruefung : await pruefeInhaltlich();
      if (!aktuell) {
        setSendet(false);
        return;
      }
      setG5Verbunden(true);
      await messen.abgebenFeynman(o.key, gesamtText, aktuell, aktiveSkizze || undefined);
    } catch (e) {
      setFehler(String(e));
      setSendet(false);
    }
  };

  return (
    <Dialog
      className={`messen-fenster${istFeynman ? " feynman-breit" : ""}`}
      label="Messen"
      portal
      onSchliessen={() => messen.zeige(o.key, false)}
    >
      <div className="messen-kopf">
        <div className="messen-kopf-links">
          <h2>Messen</h2>
          <p className="messen-untertitel">
            {o.messung.thema.titel}: kurz fachlich prüfen, was schon sitzt — aktualisiert dein Gehirn (G5) &amp; passt die Kacheln an.
          </p>
        </div>
        <div className="messen-kopf-rechts">
          <SynapseVerknuepfung
            inline
            rechtsLabel="G5"
            verknuepft={g5Aktiv}
            ausloeser={g5Aktiv ? 1 : 0}
            statusText="G5-Wissensstand aktualisiert"
          />
          <button
            type="button"
            className="messen-zu"
            aria-label="Später"
            title="Später, die Marke oben holt es zurück"
            onClick={() => messen.zeige(o.key, false)}
          >
            ×
          </button>
        </div>
      </div>

      <div className="messen-modus-zeile">
        <div className="messen-modus" role="tablist" aria-label="Art der Vorwissen-Prüfung">
          <button
            type="button"
            role="tab"
            aria-selected={modus === "mc"}
            className={`messen-modus-knopf${modus === "mc" ? " aktiv" : ""}`}
            onClick={() => setModus("mc")}
          >
            Multiple Choice
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={modus === "feynman"}
            className={`messen-modus-knopf${modus === "feynman" ? " aktiv" : ""}`}
            onClick={() => setModus("feynman")}
          >
            Feynman-Modus (schnell)
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={modus === "explain_draw"}
            className={`messen-modus-knopf${modus === "explain_draw" ? " aktiv" : ""}`}
            onClick={() => setModus("explain_draw")}
          >
            Erklären &amp; Skizzieren
          </button>
        </div>
      </div>

      {modus === "mc" ? (
        <>
          <div className="messen-liste">
            {o.messung.fragen.map((f, idx) => (
              <Frage
                key={f.id}
                f={f}
                nummer={idx + 1}
                a={antworten[f.id]}
                setze={(a) => setAntworten((x) => ({ ...x, [f.id]: a }))}
              />
            ))}
          </div>
          {fehler && <p role="alert" className="messen-fehler">{fehler}</p>}
          <div className="messen-fuss">
            <button type="button" className="primaer" disabled={!mcFertig || sendet} onClick={() => void abgebenMc()}>
              Abgeben
            </button>
          </div>
        </>
      ) : (
        <div className="messen-feynman-split" data-testid="messen-feynman">
          {/* Left: Concrete domain checkpoints from this exercise/lesson + factual feedback & follow-up */}
          <div className="messen-feynman-links">
            <strong className="messen-spalten-titel">Fachliche Prüfpunkte</strong>
            <ol className="messen-feynman-checkliste">
              {o.messung.fragen.map((f, idx) => {
                const u = urteilFuer(f.id);
                const st = anzeigeFuer(u?.stand);
                return (
                  <li key={f.id} className={`messen-check-item z-${st}`}>
                    <div className="messen-check-zeile">
                      <span className={`messen-haken z-${st}`} aria-hidden="true">
                        {st === "ok" ? "✓" : st === "frage" ? "?" : st === "fehlt" ? "✗" : idx + 1}
                      </span>
                      <span className="messen-check-text">
                        <Text text={f.frage} />
                      </span>
                    </div>
                    {u && <p className="messen-check-hinweis">{u.rueckmeldung}</p>}
                    {u && pruefung?.konsens?.strittig.includes(f.id) && (
                      <p className="messen-check-hinweis">Strittige Bewertung — bitte kurz prüfen.</p>
                    )}
                    {u && u.stand !== "gekonnt" && u.nachfrage && (
                      <div className="messen-unterfrage">
                        <span className="messen-unterfrage-label">↳ Nachfrage: {u.nachfrage}</span>
                        <input
                          type="text"
                          className="messen-unterfrage-feld"
                          aria-label={`Nachfrage zu Punkt ${idx + 1}`}
                          placeholder="Konkret ergänzen …"
                          value={unterantworten[f.id] ?? ""}
                          onChange={(e) =>
                            setUnterantworten((alt) => ({ ...alt, [f.id]: e.target.value }))
                          }
                        />
                      </div>
                    )}
                  </li>
                );
              })}
            </ol>
          </div>

          {/* Right: Speak/type freely + factual evaluation */}
          <div className="messen-feynman-rechts">
            <div className="messen-feynman-werkzeuge">
              <strong className="messen-spalten-titel">In eigenen Worten erklären</strong>
              <DiktatKnopf
                onText={(t) => setFeynmanText((alt) => (alt.trim() ? `${alt.trim()} ${t}` : t))}
                ziel={() => feldRef.current}
                deaktiviert={sendet || prueft}
              />
            </div>

            <textarea
              ref={feldRef}
              className="messen-feynman-feld"
              rows={4}
              aria-label="Deine Feynman-Erklärung"
              placeholder="Erkläre kurz die konkreten Konzepte links in eigenen Worten (Formeln, Bedingungen, Zusammenhänge) …"
              value={feynmanText}
              onChange={(e) => setFeynmanText(e.target.value)}
            />

            {modus === "explain_draw" && (
              <>
                <div className="messen-skizze">
                  <div className="messen-skizze-kopf">
                    <label className="messen-spalten-titel" htmlFor={`messen-skizze-${o.key}`}>
                      Skizze / Handschrift (optional)
                    </label>
                    <input
                      ref={skizzeDateiRef}
                      type="file"
                      className="messen-input"
                      data-testid="messen-skizze-datei"
                      accept={SKIZZE_BILD_TYPEN.join(",")}
                      aria-label="Skizzen-Bild auswählen"
                      disabled={sendet || prueft || erkenntBild}
                      onChange={(e) => {
                        const datei = e.target.files?.[0];
                        e.target.value = "";
                        void erkenneSkizzeBild(datei);
                      }}
                    />
                    <button
                      type="button"
                      className="messen-anker-knopf"
                      disabled={sendet || prueft || erkenntBild}
                      onClick={() => skizzeDateiRef.current?.click()}
                    >
                      {erkenntBild ? "Erkenne Bild …" : "Skizze / Bild erkennen"}
                    </button>
                  </div>
                  <textarea
                    id={`messen-skizze-${o.key}`}
                    className="messen-skizze-feld"
                    rows={3}
                    aria-label="Skizze oder Handschrift beschreiben"
                    placeholder="Beschreibe kurz deine Skizze oder füge erkannte Handschrift ein …"
                    value={skizzeText}
                    onChange={(e) => setSkizzeText(e.target.value)}
                  />
                  {skizzeFehler && <p role="alert" className="messen-fehler">{skizzeFehler}</p>}
                  <p className="messen-skizze-hinweis">
                    Erklärung und Skizze werden gemeinsam gegen die Prüfpunkte ausgewertet.
                  </p>
                </div>

                <div className="messen-anker">
                  <button
                    type="button"
                    className="messen-anker-knopf"
                    aria-expanded={ankerOffen}
                    onClick={() => setAnkerOffen((alt) => !alt)}
                  >
                    {ankerOffen ? "Stichwort-Anker ausblenden" : "Stichwort-Anker anzeigen"}
                  </button>
                  {ankerOffen && (
                    stichwortAnker.length > 0 ? (
                      <ul
                        className="messen-anker-liste"
                        data-testid="messen-anker-liste"
                        aria-label="Stichwort-Anker ohne Lösung"
                      >
                        {stichwortAnker.map((wort) => (
                          <li key={wort} className="messen-anker-chip">
                            {wort}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="messen-anker-leer" data-testid="messen-anker-liste">
                        Keine Stichworte ohne Spoiler verfügbar.
                      </p>
                    )
                  )}
                </div>
              </>
            )}

            <div className="messen-zusammenfassung" aria-live="polite">
              <div className="messen-zusammenfassung-kopf">
                <strong>Inhaltliche Auswertung</strong>
                <span className="messen-woerter">
                  {prueft
                    ? "Prüfe inhaltlich …"
                    : pruefung
                      ? pruefung.mit_ki
                        ? pruefung.konsens
                          ? `KI-Prüfung · ${Math.round(pruefung.konsens.konfidenz * 100)} % sicher`
                          : "KI-Prüfung"
                        : "Nicht bewertet (ohne KI)"
                      : "Noch nicht geprüft"}
                </span>
              </div>
              {pruefung ? (
                <>
                  <p>{pruefung.zusammenfassung}</p>
                  <ul>
                    {pruefung.punkte.map((p) => (
                      <li key={p.frage}>{p.rueckmeldung}</li>
                    ))}
                  </ul>
                </>
              ) : (
                <p className="gedaempft">
                  Klicke auf „Inhaltlich prüfen“ oder direkt auf „Auswerten &amp; mit G5 verbinden“, um deine Erklärung fachlich gegen die Prüfpunkte abzugleichen.
                </p>
              )}
            </div>

            {fehler && <p role="alert" className="messen-fehler">{fehler}</p>}
            <div className="messen-fuss">
              <button
                type="button"
                disabled={!hatAntwort || prueft || sendet || erkenntBild}
                onClick={() => void pruefeInhaltlich()}
              >
                Inhaltlich prüfen
              </button>
              <button
                type="button"
                className="primaer"
                disabled={!hatAntwort || prueft || sendet || erkenntBild}
                onClick={() => void abgebenFeynman()}
              >
                Auswerten &amp; mit G5 verbinden
              </button>
            </div>
          </div>
        </div>
      )}
    </Dialog>
  );
}

/** The window „Messen“ (NO7), over every page; only one at a time, the others wait under their marks. */
export function MessenFenster() {
  const offene = useSyncExternalStore(messen.abonniere, messen.offene);
  useEffect(() => {
    const aktiv = new Set(offene.map(entwurfKey));
    for (const k of entwuerfe.keys()) {
      if (!aktiv.has(k)) entwuerfe.delete(k);
    }
  }, [offene]);
  const o = offene.find((x) => x.sichtbar);
  return o ? <Fenster key={o.key} o={o} /> : null;
}
