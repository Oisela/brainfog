import { useRef, useState } from "react";
import { Markdown } from "../markdown/Markdown";
import { tauriWiederholenApi, type KartenZeile, type WiederholenApi } from "../wiederholen/api";
import { KartenEditor, karteZuruecknehmen, type Gespeichert } from "../wiederholen/KartenEditor";
import { ALLE_THEMEN, artText, filtere, nachStatus, standText, themenVon, type KartenStatus } from "./karten-liste";
import "../wiederholen/wiederholen.css";

/** Rows drawn at once: formulas are not free, and nobody reads 240 lines. */
const STUECK = 60;

const STATUS: { wert: KartenStatus; text: string }[] = [
  { wert: "alle", text: "Alle" },
  { wert: "faellig", text: "Fällig" },
  { wert: "gesperrt", text: "Gesperrt" },
];

/**
 * The cards of a subject: find one, open it, change it. Locked cards are here too, because
 * changing a card is not being asked it; they still wait for stage A before they come.
 */
export function KartenListe({
  zeilen,
  onGeaendert,
  api = tauriWiederholenApi,
  stueck = STUECK,
  heute = null,
}: {
  zeilen: readonly KartenZeile[];
  /** After a change: read the list again. */
  onGeaendert: () => void;
  api?: Pick<WiederholenApi, "entwurf" | "speichern" | "bildVerdeckungSpeichern">;
  /** Rows drawn at once, the button "Auf einmal" (0.8.20, S5). */
  stueck?: number;
  /** `YYYY-MM-DD`: with it each row says when it is due, and "Fällig" can be chosen. */
  heute?: string | null;
}) {
  const [suche, setSuche] = useState("");
  const [themaWahl, setThemaWahl] = useState(ALLE_THEMEN);
  const [status, setStatus] = useState<KartenStatus>("alle");
  const [grenze, setGrenze] = useState(stueck);
  const [offen, setOffen] = useState<string | null>(null);
  const [gespeichert, setGespeichert] = useState<(Gespeichert & { id: string }) | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const sucheRef = useRef<HTMLInputElement>(null);

  async function nimmZurueck() {
    if (!gespeichert) return;
    try {
      await karteZuruecknehmen(api, gespeichert.id, gespeichert);
      setGespeichert(null);
      setFehler(null);
      onGeaendert();
    } catch (e) {
      setFehler(String(e));
    }
  }

  if (offen) {
    return (
      <KartenEditor
        api={api}
        karte={offen}
        onGespeichert={(g) => {
          setGespeichert({ ...g, id: offen });
          setOffen(null);
          onGeaendert();
        }}
        onSchliessen={() => setOffen(null)}
      />
    );
  }

  function sucheNach(text: string) {
    setSuche(text);
    setGrenze(stueck);
  }

  // The button that was pressed disappears, so the focus moves on to the search.
  function leereSuche() {
    sucheNach("");
    sucheRef.current?.focus();
  }

  const themen = themenVon(zeilen);
  // A reload can take the chosen topic away; the select then shows "Alle Themen", and so does the list.
  const gewaehlt = themen.find((t) => t.id === themaWahl);
  const thema = gewaehlt?.id ?? ALLE_THEMEN;
  const gefunden = filtere(zeilen, suche, thema);
  const treffer = nachStatus(gefunden, status, heute);
  const aktiv = [
    suche.trim() && `„${suche.trim()}“`,
    gewaehlt?.titel,
    status !== "alle" && STATUS.find((s) => s.wert === status)?.text,
  ].filter(Boolean);
  return (
    <div className="karten-liste">
      <div className="karten-filter">
        <div className="auswahl" role="group" aria-label="Karten nach Status filtern">
          {STATUS.filter((s) => s.wert !== "faellig" || heute).map((s) => (
            <button
              key={s.wert}
              type="button"
              aria-pressed={status === s.wert}
              data-testid={`karten-status-${s.wert}`}
              onClick={() => {
                setStatus(s.wert);
                setGrenze(stueck);
              }}
            >
              <span>{s.text}</span>
              <span>{nachStatus(gefunden, s.wert, heute).length}</span>
            </button>
          ))}
        </div>
        <div className="karten-filter-suche">
          <input
            ref={sucheRef}
            type="search"
            aria-label="Karten suchen"
            placeholder="Suchen"
            value={suche}
            onChange={(e) => sucheNach(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape" && suche) {
                e.preventDefault();
                e.stopPropagation();
                sucheNach("");
              }
            }}
          />
          {suche && (
            <button type="button" className="karten-filter-leeren" aria-label="Suche leeren" onClick={leereSuche}>
              ×
            </button>
          )}
        </div>
        <select
          aria-label="Thema"
          value={thema}
          onChange={(e) => {
            setThemaWahl(e.target.value);
            setGrenze(stueck);
          }}
        >
          <option value={ALLE_THEMEN}>Alle Themen</option>
          {themen.map((t) => (
            <option key={t.id} value={t.id}>
              {t.titel}
            </option>
          ))}
        </select>
        <span className="klein gedaempft" role="status" data-testid="karten-anzahl">
          {treffer.length === 1 ? "1 Karte" : `${treffer.length} Karten`}
        </span>
        {aktiv.length > 0 && (
          <button
            type="button"
            data-testid="karten-filter-reset"
            onClick={() => {
              setThemaWahl(ALLE_THEMEN);
              setStatus("alle");
              leereSuche();
            }}
          >
            Filter zurücksetzen
          </button>
        )}
      </div>

      {gespeichert && (
        <p className="karte-gespeichert klein" role="status" data-testid="karte-gespeichert">
          <span>Gespeichert. Der Lernstand bleibt.</span>
          <button className="verweis" onClick={() => void nimmZurueck()}>
            Rückgängig
          </button>
        </p>
      )}
      {fehler && (
        <p className="fehler klein" role="alert">
          {fehler}
        </p>
      )}

      {treffer.length === 0 ? (
        <p className="gedaempft karten-filter-leer">
          {aktiv.length > 0 ? `Keine Karte passt zu ${aktiv.join(" · ")}.` : "Hier gibt es noch keine Karten."}
        </p>
      ) : (
        <ul className="karten-zeilen">
          {treffer.slice(0, grenze).map((z) => (
            <li key={z.id}>
              <button className="karten-zeile" data-testid="karten-zeile" onClick={() => setOffen(z.id)}>
                <Markdown text={z.frage} />
                <span className="klein gedaempft">
                  {[
                    artText(z.art),
                    z.thema_titel,
                    heute ? standText(z, heute) : null,
                    z.gesperrt ? "ohne bekanntes Thema, kommt nicht dran" : null,
                    z.bearbeitet ? "bearbeitet" : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {treffer.length > grenze && (
        <button onClick={() => setGrenze((g) => g + stueck)}>Mehr zeigen</button>
      )}
    </div>
  );
}
