import { useState } from "react";
import { Markdown } from "../markdown/Markdown";
import { tauriWiederholenApi, type KartenZeile, type WiederholenApi } from "../wiederholen/api";
import { KartenEditor, karteZuruecknehmen, type Gespeichert } from "../wiederholen/KartenEditor";
import { ALLE_THEMEN, artText, filtere, standText, themenVon } from "./karten-liste";
import "../wiederholen/wiederholen.css";

/** Rows drawn at once: formulas are not free, and nobody reads 240 lines. */
const STUECK = 60;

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
  /** `YYYY-MM-DD`: with it each row says when it is due. */
  heute?: string | null;
}) {
  const [suche, setSuche] = useState("");
  const [thema, setThema] = useState(ALLE_THEMEN);
  const [grenze, setGrenze] = useState(stueck);
  const [offen, setOffen] = useState<string | null>(null);
  const [gespeichert, setGespeichert] = useState<(Gespeichert & { id: string }) | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);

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

  const treffer = filtere(zeilen, suche, thema);
  const themen = themenVon(zeilen);
  return (
    <div className="karten-liste">
      <div className="karten-filter">
        <input
          type="search"
          aria-label="Karten suchen"
          placeholder="Suchen"
          value={suche}
          onChange={(e) => {
            setSuche(e.target.value);
            setGrenze(stueck);
          }}
        />
        <select
          aria-label="Thema"
          value={thema}
          onChange={(e) => {
            setThema(e.target.value);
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
        <span className="klein gedaempft">{treffer.length === 1 ? "1 Karte" : `${treffer.length} Karten`}</span>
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
        <p className="gedaempft">Keine Karte passt.</p>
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
