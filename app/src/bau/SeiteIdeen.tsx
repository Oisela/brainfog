import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Hilfe } from "../design/Hilfe";
import { Markdown } from "../markdown/Markdown";
import {
  ideenListe,
  ideeSetzen,
  type Idee,
  type IdeeSetzen,
  type Ideen,
} from "../einstellungen/befehle";
import { fehlerText } from "../einstellungen/meldungen";
import { rang, SortKopf, sortiert, type Sortierung } from "./tabelle";

// Display names only; which values exist and which count as active comes from `lern_core::ideen`.
const NAMEN: Record<string, string> = {
  vorschlag: "Vorschlag",
  offen: "Offen",
  geplant: "Geplant",
  "in-arbeit": "In Arbeit",
  erledigt: "Erledigt",
  verworfen: "Verworfen",
  hoch: "Hoch",
  mittel: "Mittel",
  niedrig: "Niedrig",
};

const name = (wert: string) => NAMEN[wert] ?? wert;

interface IdeeZeileProps {
  idee: Idee;
  statusWerte: string[];
  onStatusWechsel: (id: string, neuerStatus: string) => Promise<void>;
}

export function IdeeZeile({ idee, statusWerte, onStatusWechsel }: IdeeZeileProps) {
  const [fehler, setFehler] = useState<string | null>(null);
  // A status the core does not know (written by hand) gets its own option, so it is shown
  // as it is and only replaced when the user picks another one.
  const optionen = statusWerte.includes(idee.status) ? statusWerte : [idee.status, ...statusWerte];

  async function waehle(status: string) {
    setFehler(null);
    try {
      await onStatusWechsel(idee.id, status);
    } catch (e) {
      setFehler(fehlerText(e));
    }
  }

  return (
    <tr className="idee-eintrag" data-testid="idee-eintrag" data-id={idee.id} data-status={idee.status}>
      <td className="bau-datum gedaempft">{idee.zeile}</td>
      <td className="bau-text">
        {idee.text.trim() ? (
          <details>
            <summary>{idee.titel}</summary>
            <div className="idee-text">
              <Markdown text={idee.text} />
            </div>
          </details>
        ) : (
          <span className="bau-titel">{idee.titel}</span>
        )}
        <span className="klein gedaempft idee-id">#{idee.id}</span>
      </td>
      <td>{idee.prio && <span className={`prio-chip prio-${idee.prio}`}>{name(idee.prio)}</span>}</td>
      <td>{idee.quelle && <span className="art-chip">{idee.quelle}</span>}</td>
      <td>
        {/* Never disabled while saving: that would drop the keyboard focus. */}
        <select
          className="idee-status-wahl"
          aria-label={`Status von ${idee.titel}`}
          value={idee.status}
          onChange={(e) => void waehle(e.target.value)}
        >
          {optionen.map((s) => (
            <option key={s} value={s}>
              {statusWerte.includes(s) ? name(s) : `${s} (unbekannt)`}
            </option>
          ))}
        </select>
        {fehler && (
          <p className="klein fehler" role="alert">
            {fehler}
          </p>
        )}
      </td>
    </tr>
  );
}

type Spalte = "datum" | "status";

/** The ideas as a table, sortable by their place in ideen.md (newest last there) and by status. */
function IdeenTabelle({ ideen, statusWerte, onStatusWechsel }: {
  ideen: readonly Idee[];
  statusWerte: string[];
  onStatusWechsel: (id: string, neuerStatus: string) => Promise<void>;
}) {
  const [sortierung, setSortierung] = useState<Sortierung<Spalte>>({ spalte: "datum", ab: true });
  const zeilen =
    sortierung.spalte === "datum"
      ? sortiert(ideen, (i) => i.zeile, sortierung.ab)
      : sortiert(ideen, (i) => rang(statusWerte, i.status), sortierung.ab);
  return (
    <div className="bau-tabelle-huelle">
      <table className="blatt-tabelle bau-tabelle" aria-label="Ideenliste">
        <thead>
          <tr>
            <SortKopf spalte="datum" sortierung={sortierung} onSortiere={setSortierung}>
              Zeile
            </SortKopf>
            <th scope="col">Idee</th>
            <th scope="col">Prio</th>
            <th scope="col">Quelle</th>
            <SortKopf spalte="status" sortierung={sortierung} onSortiere={setSortierung}>
              Status
            </SortKopf>
          </tr>
        </thead>
        <tbody>
          {zeilen.map((idee) => (
            <IdeeZeile key={idee.id} idee={idee} statusWerte={statusWerte} onStatusWechsel={onStatusWechsel} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

interface NeueIdeeProps {
  prioWerte: string[];
  onNeu: (aenderung: IdeeSetzen) => Promise<void>;
}

export function NeueIdeeForm({ prioWerte, onNeu }: NeueIdeeProps) {
  const [offen, setOffen] = useState(false);
  const [titel, setTitel] = useState("");
  const [prio, setPrio] = useState("");
  const [text, setText] = useState("");
  const [beschaeftigt, setBeschaeftigt] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const t = titel.trim();
    if (!t) return;
    setBeschaeftigt(true);
    setFehler(null);
    try {
      await onNeu({
        titel: t,
        prio: prio ? prio : null,
        text: text.trim() ? text.trim() : null,
        // Tells ideas from the app apart from `mcp` ones (docs/FORMAT.md, "Ideen").
        quelle: "nutzer",
      });
      setTitel("");
      setPrio("");
      setText("");
      setOffen(false);
    } catch (err) {
      setFehler(fehlerText(err));
    } finally {
      setBeschaeftigt(false);
    }
  }

  return (
    <details className="neue-idee-kasten" open={offen} onToggle={(e) => setOffen(e.currentTarget.open)}>
      <summary className="neue-idee-schalter">+ Neue Idee vorschlagen</summary>
      <form className="neue-idee-form" onSubmit={(e) => void onSubmit(e)}>
        {fehler && (
          <p className="fehler" role="alert">
            {fehler}
          </p>
        )}
        <div className="form-zeile">
          <label htmlFor="neue-idee-titel">Titel</label>
          <input
            id="neue-idee-titel"
            type="text"
            required
            maxLength={200}
            value={titel}
            placeholder="Kurzer, prägnanter Titel"
            onChange={(e) => setTitel(e.target.value)}
            disabled={beschaeftigt}
          />
        </div>
        <div className="form-zeile">
          <label htmlFor="neue-idee-prio">Priorität (optional)</label>
          <select
            id="neue-idee-prio"
            value={prio}
            onChange={(e) => setPrio(e.target.value)}
            disabled={beschaeftigt}
          >
            <option value="">Ohne Prio</option>
            {prioWerte.map((p) => (
              <option key={p} value={p}>
                {name(p)}
              </option>
            ))}
          </select>
        </div>
        <div className="form-zeile">
          <label htmlFor="neue-idee-text">Beschreibung (optional, Markdown)</label>
          <textarea
            id="neue-idee-text"
            rows={4}
            value={text}
            placeholder="Worum geht es? Was ist das Ziel?"
            onChange={(e) => setText(e.target.value)}
            disabled={beschaeftigt}
          />
        </div>
        <button type="submit" disabled={beschaeftigt || !titel.trim()}>
          {beschaeftigt ? "Speichere …" : "Idee anlegen"}
        </button>
      </form>
    </details>
  );
}

type Stand =
  | { art: "laedt" }
  | { art: "fehler"; text: string }
  | { art: "da"; daten: Ideen };

/** Puts the idea the core returned into the list, replacing one with the same id. */
function mitIdee(prev: Stand, idee: Idee): Stand {
  if (prev.art !== "da") return prev;
  const alt = prev.daten.ideen;
  const ideen = alt.some((i) => i.id === idee.id)
    ? alt.map((i) => (i.id === idee.id ? idee : i))
    : [...alt, idee];
  return { art: "da", daten: { ...prev.daten, ideen, vorhanden: true } };
}

export function SeiteIdeen() {
  const [stand, setStand] = useState<Stand>({ art: "laedt" });
  const [filter, setFilter] = useState("aktiv");

  const lade = useCallback(() => {
    let aktiv = true;
    ideenListe().then(
      (daten) => aktiv && setStand({ art: "da", daten }),
      (e) => aktiv && setStand({ art: "fehler", text: fehlerText(e) }),
    );
    return () => {
      aktiv = false;
    };
  }, []);

  useEffect(lade, [lade]);

  // Both take the idea the core wrote; a failed write throws to the caller, which shows it.
  const onStatusWechsel = useCallback(async (id: string, status: string) => {
    const g = await ideeSetzen({ id, status });
    setStand((prev) => mitIdee(prev, g.idee));
  }, []);

  const onNeu = useCallback(async (aenderung: IdeeSetzen) => {
    const g = await ideeSetzen(aenderung);
    setStand((prev) => mitIdee(prev, g.idee));
  }, []);

  const daten = stand.art === "da" ? stand.daten : null;

  const gefiltert = useMemo(() => {
    if (!daten) return [];
    switch (filter) {
      case "alle":
        return daten.ideen;
      case "aktiv":
        return daten.ideen.filter((i) => daten.aktiv_werte.includes(i.status));
      default:
        return daten.ideen.filter((i) => i.status === filter);
    }
  }, [daten, filter]);

  const aktivAnzahl = daten ? daten.ideen.filter((i) => daten.aktiv_werte.includes(i.status)).length : null;
  // Known statuses first, then unknown ones from the file, so each has a filter button.
  const filterStatus = daten
    ? [...new Set([...daten.status_werte, ...daten.ideen.map((i) => i.status)])]
    : [];

  return (
    <section aria-labelledby="h-ideen">
      <h2 id="h-ideen" className="mit-aktion">
        <Hilfe
          name="Ideen"
          text="Ideen für die Plattform selbst, gesammelt in ideen.md im Vault. Du, die Leitung und MCP-Werkzeuge greifen auf dieselbe Liste zu."
        >
          Ideen
        </Hilfe>
        {aktivAnzahl !== null && <span className="anzahl">{aktivAnzahl} aktiv</span>}
        <button type="button" className="verweis" onClick={() => void lade()}>
          Neu lesen
        </button>
      </h2>

      {stand.art === "laedt" && <p className="gedaempft">Ideen werden gelesen …</p>}
      {stand.art === "fehler" && <p className="fehler">{stand.text}</p>}

      {stand.art === "da" && (
        <>
          {daten && !daten.vorhanden && daten.ideen.length === 0 && (
            <p className="gedaempft">
              Die Datei <code>ideen.md</code> existiert noch nicht im Vault. Sobald die erste Idee angelegt wird, wird sie erstellt.
            </p>
          )}

          {daten && daten.kaputt.length > 0 && (
            <div className="kaputt-hinweis" data-testid="kaputt-hinweis">
              <p className="etikett">Beschädigte Abschnitte in ideen.md</p>
              <ul>
                {daten.kaputt.map((k, i) => (
                  <li key={i}>
                    Zeile {k.zeile}: {k.grund}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <NeueIdeeForm prioWerte={stand.daten.prio_werte} onNeu={onNeu} />

          <div className="ideen-filter-leiste" role="group" aria-label="Ideen filtern">
            <button
              type="button"
              className={filter === "aktiv" ? "aktiv" : ""}
              aria-pressed={filter === "aktiv"}
              onClick={() => setFilter("aktiv")}
            >
              Aktiv
            </button>
            <button
              type="button"
              className={filter === "alle" ? "aktiv" : ""}
              aria-pressed={filter === "alle"}
              onClick={() => setFilter("alle")}
            >
              Alle ({daten?.ideen.length ?? 0})
            </button>
            {filterStatus.map((s) => {
              const anzahl = daten?.ideen.filter((i) => i.status === s).length ?? 0;
              // The pressed button stays, even at 0, so the current choice never vanishes.
              if (anzahl === 0 && filter !== s) return null;
              return (
                <button
                  key={s}
                  type="button"
                  className={filter === s ? "aktiv" : ""}
                  aria-pressed={filter === s}
                  onClick={() => setFilter(s)}
                >
                  {name(s)} ({anzahl})
                </button>
              );
            })}
          </div>

          {gefiltert.length === 0 ? (
            <p className="gedaempft">Keine Ideen in dieser Auswahl.</p>
          ) : (
            <IdeenTabelle ideen={gefiltert} statusWerte={stand.daten.status_werte} onStatusWechsel={onStatusWechsel} />
          )}
        </>
      )}
    </section>
  );
}
