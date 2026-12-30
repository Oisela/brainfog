import { useEffect, useRef, useState } from "react";
import { uebersetze, useAppSprache, type AppSprache } from "../einstellungen/appSprache";
import { neuAbgehakt, neuAbhaken } from "../einstellungen/befehle";
import { fehlerText } from "../einstellungen/meldungen";
import type { SeiteId } from "../einstellungen/seiten";
import { useNavigation } from "../layout/navigation";
import { useAppVersion } from "../update/appVersion";
import { feedbackZu, gemerktOffen, merkeOffen, neuigkeitText, offeneAusgaben, zeige, zielAuf, type Neuigkeit } from "./logik";
import "./neu.css";

interface ZeileProps {
  n: Neuigkeit;
  version: string;
  sprache: AppSprache;
  onAbhaken: (n: Neuigkeit, zeile: HTMLLIElement) => void;
  onSeite: (s: SeiteId) => void;
}

/** One novelty: tick it off, read it, go there, say something about it. */
function NeuZeile({ n, version, sprache, onAbhaken, onSeite }: ZeileProps) {
  const nav = useNavigation();
  const zeile = useRef<HTMLLIElement>(null);
  const ziel = zielAuf(n.ziel);
  const text = neuigkeitText(n, sprache);
  return (
    <li ref={zeile} data-id={n.id}>
      <input
        type="checkbox"
        checked={false}
        aria-label={uebersetze(sprache, `Abhaken: ${text.titel}`, `Dismiss: ${text.titel}`)}
        title={uebersetze(
          sprache,
          "Abhaken: Der Eintrag verschwindet aus der Liste.",
          "Dismiss: removes this entry from the list.",
        )}
        onChange={() => onAbhaken(n, zeile.current!)}
      />
      <div className="neu-text">
        <span className="neu-titel">{text.titel}</span>
        <span className="klein gedaempft">{text.satz}</span>
      </div>
      <span className="neu-knoepfe">
        {ziel && (
          <button
            type="button"
            aria-label={uebersetze(sprache, `Zeigen: ${text.titel}`, `Show: ${text.titel}`)}
            onClick={() => zeige(ziel, nav, onSeite)}
          >
            {uebersetze(sprache, "Zeigen", "Show")}
          </button>
        )}
        <button
          type="button"
          aria-label={uebersetze(sprache, `Feedback zu: ${text.titel}`, `Feedback on: ${text.titel}`)}
          onClick={() => feedbackZu(n, version, zeile.current!)}
        >
          Feedback
        </button>
      </span>
    </li>
  );
}

/**
 * Einstellungen › Über: everything new that is not ticked off yet, old releases included.
 * Ticks live in the vault, so they outlast updates; open or closed is remembered per device.
 */
export function WasIstNeu({ onSeite }: { onSeite: (s: SeiteId) => void }) {
  const [sprache] = useAppSprache();
  const spracheRef = useRef(sprache);
  spracheRef.current = sprache;
  const version = useAppVersion();
  const [offen, setOffen] = useState(gemerktOffen);
  const [abgehakt, setAbgehakt] = useState<ReadonlySet<string> | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [laeuft, setLaeuft] = useState(false);
  const knopf = useRef<HTMLButtonElement>(null);
  const liste = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let aktiv = true;
    neuAbgehakt().then(
      (ids) => aktiv && setAbgehakt(new Set(ids)),
      (e) => {
        if (!aktiv) return;
        // The list itself comes with the app; only the ticks could not be read.
        setAbgehakt(new Set());
        setFehler(
          uebersetze(
            spracheRef.current,
            `Abgehakte Einträge ließen sich nicht lesen: ${fehlerText(e)}`,
            `Could not read dismissed entries: ${fehlerText(e)}`,
          ),
        );
      },
    );
    return () => {
      aktiv = false;
    };
  }, []);

  if (!abgehakt) return null;
  const ausgaben = offeneAusgaben(version, abgehakt);
  const anzahl = ausgaben.reduce((summe, a) => summe + a.eintraege.length, 0);

  async function hakeAb(n: Neuigkeit, zeile: HTMLLIElement) {
    // The row goes away with its checkbox: keep a keyboard user in the list.
    const haken = [...(liste.current?.querySelectorAll<HTMLInputElement>('input[type="checkbox"]') ?? [])];
    const danach = haken[haken.indexOf(zeile.querySelector("input")!) + 1] ?? knopf.current;
    try {
      const ids = await neuAbhaken(n.id);
      setFehler(null);
      danach?.focus();
      setAbgehakt(new Set(ids));
    } catch (e) {
      setFehler(uebersetze(sprache, `Nicht abgehakt: ${fehlerText(e)}`, `Could not dismiss: ${fehlerText(e)}`));
    }
  }

  async function hakeAlleAb() {
    if (laeuft) return;
    const offeneIds = ausgaben.flatMap((a) => a.eintraege.map((n) => n.id));
    if (offeneIds.length === 0) return;
    setLaeuft(true);
    let letzteIds: string[] | null = null;
    try {
      for (const id of offeneIds) {
        letzteIds = await neuAbhaken(id);
      }
      setFehler(null);
    } catch (e) {
      setFehler(uebersetze(sprache, `Nicht abgehakt: ${fehlerText(e)}`, `Could not dismiss: ${fehlerText(e)}`));
    } finally {
      if (letzteIds) {
        setAbgehakt(new Set(letzteIds));
      }
      setLaeuft(false);
    }
  }

  function klappe() {
    merkeOffen(!offen);
    setOffen(!offen);
  }

  if (anzahl === 0 && !fehler) {
    return (
      <p className="was-ist-neu klein gedaempft" data-testid="was-ist-neu-leer">
        {uebersetze(sprache, "Was ist neu: alles abgehakt.", "What's new: all caught up.")}
      </p>
    );
  }

  return (
    <div className="was-ist-neu">
      <div className="was-ist-neu-kopf">
        <button ref={knopf} type="button" aria-expanded={offen} aria-controls="was-ist-neu-liste" data-testid="was-ist-neu" onClick={klappe}>
          {offen
            ? uebersetze(sprache, "Was ist neu einklappen", "Collapse what's new")
            : uebersetze(sprache, "Was ist neu", "What's new")}{" "}
          <span className="gedaempft">({anzahl})</span>
        </button>
        {offen && anzahl > 0 && (
          <button
            type="button"
            data-testid="was-ist-neu-alle"
            disabled={laeuft}
            title={uebersetze(
              sprache,
              "Alle Einträge abhaken: Die Liste wird geleert.",
              "Dismiss all entries: clears the list.",
            )}
            onClick={() => void hakeAlleAb()}
          >
            {uebersetze(sprache, "Alle abhaken", "Dismiss all")}
          </button>
        )}
      </div>
      {fehler && (
        <p className="fehler klein" role="status">
          {fehler}
        </p>
      )}
      {offen && (
        <div id="was-ist-neu-liste" ref={liste}>
          {ausgaben.map((a) => (
            <section key={a.version} aria-label={uebersetze(sprache, `Neu in v${a.version}`, `New in v${a.version}`)}>
              <h3 className="neu-version">
                {uebersetze(sprache, "Neu in", "New in")} <span className="mono">v{a.version}</span>
              </h3>
              <ul className="neu-liste">
                {a.eintraege.map((n) => (
                  <NeuZeile
                    key={n.id}
                    n={n}
                    version={a.version}
                    sprache={sprache}
                    onAbhaken={(e, z) => void hakeAb(e, z)}
                    onSeite={onSeite}
                  />
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
