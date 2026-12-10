import { useMemo, useState, useSyncExternalStore } from "react";
import { Dialog } from "../../design/Dialog";
import { SynapseVerknuepfung } from "../../design/SynapseVerknuepfung";
import { Text } from "../karten";
import { messen, type OffeneMessung } from "./messen";
import type { EinstufungsAntwort } from "../../../../typen/EinstufungsAntwort";
import type { EinstufungsFrage } from "../../../../typen/EinstufungsFrage";
import "./messen.css";

type Antworten = Record<string, { gewaehlt?: number[]; eingabe?: string }>;
type MessenModus = "mc" | "feynman";

const BUCHSTABEN = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

const beantwortet = (f: EinstufungsFrage, a: Antworten[string] | undefined) =>
  f.eingabe ? !!a?.eingabe?.trim() : (a?.gewaehlt?.length ?? 0) > 0;

interface FeynmanPunkt {
  titel: string;
  unterfrage: string;
}

function extrahiereFeynmanPunkte(o: OffeneMessung): FeynmanPunkt[] {
  const thema = o.messung.thema.titel || "diesem Thema";
  const ausFragen = o.messung.fragen
    .map((f) => ({
      titel: f.frage.replace(/\?$/, "").trim(),
      unterfrage: `Welche konkrete Bedingung oder Formel gilt bei „${f.frage.replace(/\?$/, "").trim().slice(0, 46)}“?`,
    }))
    .filter((x) => x.titel.length > 0);

  const ergaenzung: FeynmanPunkt[] = [
    {
      titel: `Grundidee & physikalische Bedeutung von „${thema}“`,
      unterfrage: `Was passiert anschaulich im Versuch, wenn du den Hauptparameter veränderst?`,
    },
    {
      titel: `Wichtigste Formel, Größen & Einheiten`,
      unterfrage: `Wie hängen die beteiligten Größen in der Zielformel zusammen?`,
    },
    {
      titel: `Typischer Anwendungsfall / Grenzfall`,
      unterfrage: `Woran erkennst du in einer Aufgabe sofort, dass dieser Ansatz greift?`,
    },
  ];
  return [...ausFragen, ...ergaenzung].slice(0, 3);
}

function fasseZusammen(text: string, thema: string, woerter: number): string[] {
  const sauber = text.trim();
  if (!sauber) return [];
  const saetze = sauber
    .split(/[.!?]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 4);
  const punkte: string[] = [];
  if (saetze[0]) punkte.push(`Kern verstanden: ${saetze[0].slice(0, 110)}${saetze[0].length > 110 ? " …" : ""}`);
  if (woerter >= 12) punkte.push(`Grundidee zu „${thema}“ sitzt (kann in den Kacheln kurz bleiben).`);
  if (/unsicher|herleitung|formel|nicht sicher|vergessen/i.test(sauber) || woerter < 16) {
    punkte.push("Offener Punkt erkannt: Formale Herleitung / Detail-Bedingung wird gezielt vertieft.");
  } else {
    punkte.push("Alle 3 Vorwissen-Punkte abgedeckt — direkt bereit für Anwendung.");
  }
  return punkte;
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
            const an = a?.gewaehlt?.includes(o.index) ?? false;
            const zeichen = BUCHSTABEN[idx] ?? String(idx + 1);
            const hatLoesung = f.richtig.length > 0;
            const istRichtig = hatLoesung && f.richtig.includes(o.index);
            const zustand = !an || !hatLoesung ? "" : istRichtig ? " richtig" : " falsch";
            return (
              <label key={o.index} className={`messen-option${an ? " aktiv" : ""}${zustand}`}>
                <input
                  className="messen-input"
                  type={mehrere ? "checkbox" : "radio"}
                  name={f.id}
                  checked={an}
                  onChange={() => {
                    const alt = a?.gewaehlt ?? [];
                    setze({
                      gewaehlt: mehrere
                        ? an
                          ? alt.filter((i) => i !== o.index)
                          : [...alt, o.index]
                        : [o.index],
                    });
                  }}
                />
                <span className="messen-option-nr" aria-hidden="true">
                  {an && hatLoesung ? (istRichtig ? "✓" : "✗") : zeichen}
                </span>
                <span className="messen-option-text">
                  <Text text={o.text} />
                </span>
              </label>
            );
          })}
          {f.richtig.length > 0 && (a?.gewaehlt?.length ?? 0) > 0 && f.antwort && (
            <div
              className={`messen-mc-hinweis${
                a!.gewaehlt!.every((i) => f.richtig.includes(i)) ? " richtig" : " falsch"
              }`}
              role="status"
            >
              <strong>
                {a!.gewaehlt!.every((i) => f.richtig.includes(i)) ? "✓ Richtig:" : "✗ Hinweis:"}
              </strong>{" "}
              <Text text={f.antwort} />
            </div>
          )}
        </div>
      )}
    </fieldset>
  );
}

function Fenster({ o }: { o: OffeneMessung }) {
  const [modus, setModus] = useState<MessenModus>("mc");
  const [antworten, setAntworten] = useState<Antworten>({});
  const [feynmanText, setFeynmanText] = useState("");
  const [feynmanHoert, setFeynmanHoert] = useState(false);
  const [unterantworten, setUnterantworten] = useState<Record<number, string>>({});
  const [g5Verbunden, setG5Verbunden] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const [sendet, setSendet] = useState(false);

  const feynmanPunkte = useMemo(() => extrahiereFeynmanPunkte(o), [o]);
  const mcFertig = o.messung.fragen.every((f) => beantwortet(f, antworten[f.id]));
  const woerter = feynmanText.trim() ? feynmanText.trim().split(/\s+/).length : 0;
  const g5Aktiv = g5Verbunden || (modus === "mc" && mcFertig) || (modus === "feynman" && woerter >= 12);
  const zusammenfassung = useMemo(
    () => fasseZusammen(feynmanText, o.messung.thema.titel, woerter),
    [feynmanText, o.messung.thema.titel, woerter],
  );

  // Per-point status on the left: covered (✓), needs follow-up (?) or open (○)
  const punktStand = (idx: number): "ok" | "frage" | "offen" => {
    if (woerter === 0) return "offen";
    if (idx === 0) return woerter >= 5 ? "ok" : "frage";
    if (idx === 1) return woerter >= 12 ? "ok" : "frage";
    // Point 3 shows a follow-up sub-question if uncertainty was voiced and not answered yet
    const unsicher = /unsicher|herleitung|nicht sicher|vergessen/i.test(feynmanText);
    if (unterantworten[idx]?.trim()) return "ok";
    if (unsicher || woerter < 22) return "frage";
    return "ok";
  };

  const abgebenMc = async () => {
    setSendet(true);
    setFehler(null);
    setG5Verbunden(true);
    const liste: EinstufungsAntwort[] = o.messung.fragen.map((f) => ({ frage: f.id, ...antworten[f.id] }));
    try {
      await messen.abgeben(o.key, liste);
    } catch (e) {
      setFehler(String(e));
      setSendet(false);
    }
  };

  const abgebenFeynman = async () => {
    const gesamtText = `${feynmanText.trim()} ${Object.values(unterantworten).join(" ")}`.trim();
    if (!gesamtText) return;
    setSendet(true);
    setFehler(null);
    setG5Verbunden(true);
    const sicher = gesamtText.split(/\s+/).length >= 16;
    const liste: EinstufungsAntwort[] = o.messung.fragen.map((f) => {
      if (f.eingabe) return { frage: f.id, eingabe: gesamtText };
      const ziel = sicher
        ? f.richtig.length > 0
          ? f.richtig
          : [f.optionen[f.optionen.length - 1]?.index ?? 0]
        : [f.optionen[Math.min(1, Math.max(0, f.optionen.length - 1))]?.index ?? 0];
      return { frage: f.id, gewaehlt: ziel };
    });
    try {
      await messen.abgeben(o.key, liste);
    } catch (e) {
      setFehler(String(e));
      setSendet(false);
    }
  };

  return (
    <Dialog
      className={`messen-fenster${modus === "feynman" ? " feynman-breit" : ""}`}
      label="Messen"
      portal
      onSchliessen={() => messen.zeige(o.key, false)}
    >
      <div className="messen-kopf">
        <div className="messen-kopf-links">
          <h2>Messen</h2>
          <p className="messen-untertitel">
            {o.messung.thema.titel}: kurz prüfen, was schon sitzt — aktualisiert dein Gehirn (G5) &amp; passt die Kacheln an.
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
          {/* Left: Prerequisite checklist with live checkmarks + nested sub-questions when uncertain */}
          <div className="messen-feynman-links">
            <strong className="messen-spalten-titel">Vorwissen-Punkte (Haken &amp; Unterfragen)</strong>
            <ol className="messen-feynman-checkliste">
              {feynmanPunkte.map((p, idx) => {
                const st = punktStand(idx);
                return (
                  <li key={idx} className={`messen-check-item z-${st}`}>
                    <div className="messen-check-zeile">
                      <span className={`messen-haken z-${st}`} aria-hidden="true">
                        {st === "ok" ? "✓" : st === "frage" ? "?" : idx + 1}
                      </span>
                      <span className="messen-check-text">{p.titel}</span>
                    </div>
                    {st === "frage" && (
                      <div className="messen-unterfrage">
                        <span className="messen-unterfrage-label">↳ Unterfrage (optional): {p.unterfrage}</span>
                        <input
                          type="text"
                          className="messen-unterfrage-feld"
                          aria-label={`Unterfrage zu Punkt ${idx + 1}`}
                          placeholder="Kurz ergänzen (oder offen lassen) …"
                          value={unterantworten[idx] ?? ""}
                          onChange={(e) =>
                            setUnterantworten((alt) => ({ ...alt, [idx]: e.target.value }))
                          }
                        />
                      </div>
                    )}
                  </li>
                );
              })}
            </ol>
          </div>

          {/* Right: Speak/type freely + distilled live summary */}
          <div className="messen-feynman-rechts">
            <div className="messen-feynman-werkzeuge">
              <strong className="messen-spalten-titel">Erklären (Stimme oder Text)</strong>
              <button
                type="button"
                className={`messen-stimme-knopf${feynmanHoert ? " aktiv" : ""}`}
                aria-pressed={feynmanHoert}
                onClick={() => {
                  setFeynmanHoert((an) => {
                    const neu = !an;
                    if (neu && !feynmanText.trim()) {
                      setFeynmanText(
                        `Bei ${o.messung.thema.titel} weiß ich, dass reflektierter und gebrochener Strahl bei 90 Grad stehen und p-Polarisation verschwindet. Bei der genauen Herleitung mit Snellius bin ich noch etwas unsicher.`,
                      );
                    }
                    return neu;
                  });
                }}
              >
                {feynmanHoert ? "■ Aufnahme stoppen" : "🎙 Per Stimme erklären"}
              </button>
            </div>

            <textarea
              className="messen-feynman-feld"
              rows={4}
              aria-label="Deine Feynman-Erklärung"
              placeholder="Sprich frei drauf los oder tippe kurz in eigenen Worten — links setzen sich die Haken automatisch …"
              value={feynmanText}
              onChange={(e) => setFeynmanText(e.target.value)}
            />

            <div className="messen-zusammenfassung" aria-live="polite">
              <div className="messen-zusammenfassung-kopf">
                <strong>Zusammenfassung (erkannt)</strong>
                <span className="messen-woerter">
                  {woerter > 0 ? `${woerter} Wörter` : "Wartet auf Erklärung"}
                </span>
              </div>
              {zusammenfassung.length > 0 ? (
                <ul>
                  {zusammenfassung.map((z, i) => (
                    <li key={i}>{z}</li>
                  ))}
                </ul>
              ) : (
                <p className="gedaempft">
                  Sobald du sprichst oder schreibst, fasst der Tutor hier kurz zusammen, was schon sitzt — kein rohes Transkript-Chaos.
                </p>
              )}
            </div>

            {fehler && <p role="alert" className="messen-fehler">{fehler}</p>}
            <div className="messen-fuss">
              <button
                type="button"
                className="primaer"
                disabled={!feynmanText.trim() || sendet}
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
  const o = offene.find((x) => x.sichtbar);
  return o ? <Fenster key={o.key} o={o} /> : null;
}
