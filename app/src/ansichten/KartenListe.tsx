import { useRef, useState } from "react";
import { FilterLeerZustand, FilterLeiste } from "../design/FilterLeiste";
import { Markdown } from "../markdown/Markdown";
import { tauriWiederholenApi, type KartenZeile, type WiederholenApi } from "../wiederholen/api";
import { KartenEditor, karteZuruecknehmen, type Gespeichert } from "../wiederholen/KartenEditor";
import { ALLE_THEMEN, artText, filtere, nachStatus, standText, themenVon, type KartenStatus } from "./karten-liste";
import { uebersetze, useAppSprache, type AppSprache } from "../einstellungen/appSprache";
import "../wiederholen/wiederholen.css";

/** Rows drawn at once: formulas are not free, and nobody reads 240 lines. */
const STUECK = 60;

function statusOptionen(sprache: AppSprache): { wert: KartenStatus; text: string }[] {
  return [
    { wert: "alle", text: uebersetze(sprache, "Alle", "All") },
    { wert: "faellig", text: uebersetze(sprache, "Fällig", "Due") },
    { wert: "gesperrt", text: uebersetze(sprache, "Gesperrt", "Locked") },
  ];
}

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
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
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

  function filterZuruecksetzen() {
    setThemaWahl(ALLE_THEMEN);
    setStatus("alle");
    leereSuche();
  }

  const statusListe = statusOptionen(sprache);
  const themen = themenVon(zeilen);
  // A reload can take the chosen topic away; the select then shows "Alle Themen", and so does the list.
  const gewaehlt = themen.find((t) => t.id === themaWahl);
  const thema = gewaehlt?.id ?? ALLE_THEMEN;
  const gefunden = filtere(zeilen, suche, thema);
  const treffer = nachStatus(gefunden, status, heute);
  const filterTeile = [
    gewaehlt?.titel,
    status !== "alle" && statusListe.find((s) => s.wert === status)?.text,
  ].filter(Boolean) as string[];
  const hatFilter = suche.trim() !== "" || filterTeile.length > 0;
  return (
    <div className="karten-liste">
      <FilterLeiste
        name="karten"
        optionen={statusListe.filter((s) => s.wert !== "faellig" || heute).map((s) => ({
          wert: s.wert,
          label: s.text,
          anzahl: nachStatus(gefunden, s.wert, heute).length,
        }))}
        wahl={status}
        onWahl={(wert) => {
          setStatus(wert);
          setGrenze(stueck);
        }}
        wahlLabel={tr("Karten nach Status filtern", "Filter cards by status")}
        suche={suche}
        onSuche={sucheNach}
        sucheLabel={tr("Karten suchen", "Search cards")}
        platzhalter={tr("Suchen", "Search")}
        sucheRef={sucheRef}
      >
        <select
          aria-label={tr("Thema", "Topic")}
          value={thema}
          onChange={(e) => {
            setThemaWahl(e.target.value);
            setGrenze(stueck);
          }}
        >
          <option value={ALLE_THEMEN}>{tr("Alle Themen", "All topics")}</option>
          {themen.map((t) => (
            <option key={t.id} value={t.id}>
              {t.titel}
            </option>
          ))}
        </select>
        <span className="klein gedaempft" role="status" data-testid="karten-anzahl">
          {treffer.length === 1 ? tr("1 Karte", "1 card") : tr(`${treffer.length} Karten`, `${treffer.length} cards`)}
        </span>
        {hatFilter && treffer.length > 0 && (
          <button
            type="button"
            data-testid="karten-filter-reset"
            onClick={filterZuruecksetzen}
          >
            {tr("Filter zurücksetzen", "Reset filters")}
          </button>
        )}
      </FilterLeiste>

      {gespeichert && (
        <p className="karte-gespeichert klein" role="status" data-testid="karte-gespeichert">
          <span>{tr("Gespeichert. Der Lernstand bleibt.", "Saved. Progress is preserved.")}</span>
          <button className="verweis" onClick={() => void nimmZurueck()}>
            {tr("Rückgängig", "Undo")}
          </button>
        </p>
      )}
      {fehler && (
        <p className="fehler klein" role="alert">
          {fehler}
        </p>
      )}

      {treffer.length === 0 ? (
        hatFilter ? (
          <FilterLeerZustand
            name="karten"
            was={tr("Karten", "cards")}
            suche={suche}
            filter={filterTeile.length > 0 ? filterTeile.join(" · ") : undefined}
            onZuruecksetzen={filterZuruecksetzen}
          />
        ) : (
          <p className="gedaempft karten-filter-leer">{tr("Hier gibt es noch keine Karten.", "There are no cards here yet.")}</p>
        )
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
                    z.gesperrt ? tr("ohne bekanntes Thema, kommt nicht dran", "no known topic, skipped") : null,
                    z.bearbeitet ? tr("bearbeitet", "edited") : null,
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
        <button onClick={() => setGrenze((g) => g + stueck)}>{tr("Mehr zeigen", "Show more")}</button>
      )}
    </div>
  );
}
