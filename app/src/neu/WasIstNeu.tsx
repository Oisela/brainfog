import { useEffect, useRef, useState } from "react";
import { neuAbgehakt, neuAbhaken } from "../einstellungen/befehle";
import { fehlerText } from "../einstellungen/meldungen";
import type { SeiteId } from "../einstellungen/seiten";
import { useNavigation } from "../layout/navigation";
import { useAppVersion } from "../update/appVersion";
import { feedbackZu, gemerktOffen, merkeOffen, offeneAusgaben, zeige, zielAuf, type Neuigkeit } from "./logik";
import "./neu.css";

interface ZeileProps {
  n: Neuigkeit;
  version: string;
  onAbhaken: (n: Neuigkeit, zeile: HTMLLIElement) => void;
  onSeite: (s: SeiteId) => void;
}

/** One novelty: tick it off, read it, go there, say something about it. */
function NeuZeile({ n, version, onAbhaken, onSeite }: ZeileProps) {
  const nav = useNavigation();
  const zeile = useRef<HTMLLIElement>(null);
  const ziel = zielAuf(n.ziel);
  return (
    <li ref={zeile} data-id={n.id}>
      <input
        type="checkbox"
        checked={false}
        aria-label={`Abhaken: ${n.titel}`}
        title="Abhaken: Der Eintrag verschwindet aus der Liste."
        onChange={() => onAbhaken(n, zeile.current!)}
      />
      <div className="neu-text">
        <span className="neu-titel">{n.titel}</span>
        <span className="klein gedaempft">{n.satz}</span>
      </div>
      <span className="neu-knoepfe">
        {ziel && (
          <button type="button" aria-label={`Zeigen: ${n.titel}`} onClick={() => zeige(ziel, nav, onSeite)}>
            Zeigen
          </button>
        )}
        <button type="button" aria-label={`Feedback zu: ${n.titel}`} onClick={() => feedbackZu(n, version, zeile.current!)}>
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
        setFehler(`Abgehakte Einträge ließen sich nicht lesen: ${fehlerText(e)}`);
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
      setFehler(`Nicht abgehakt: ${fehlerText(e)}`);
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
      setFehler(`Nicht abgehakt: ${fehlerText(e)}`);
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
        Was ist neu: alles abgehakt.
      </p>
    );
  }

  return (
    <div className="was-ist-neu">
      <div className="was-ist-neu-kopf">
        <button ref={knopf} type="button" aria-expanded={offen} aria-controls="was-ist-neu-liste" data-testid="was-ist-neu" onClick={klappe}>
          {offen ? "Was ist neu einklappen" : "Was ist neu"} <span className="gedaempft">({anzahl})</span>
        </button>
        {offen && anzahl > 0 && (
          <button
            type="button"
            data-testid="was-ist-neu-alle"
            disabled={laeuft}
            title="Alle Einträge abhaken: Die Liste wird geleert."
            onClick={() => void hakeAlleAb()}
          >
            Alle abhaken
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
            <section key={a.version} aria-label={`Neu in v${a.version}`}>
              <h3 className="neu-version">
                Neu in <span className="mono">v{a.version}</span>
              </h3>
              <ul className="neu-liste">
                {a.eintraege.map((n) => (
                  <NeuZeile key={n.id} n={n} version={a.version} onAbhaken={(e, z) => void hakeAb(e, z)} onSeite={onSeite} />
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
