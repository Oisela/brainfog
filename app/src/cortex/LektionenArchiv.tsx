import { useEffect, useState } from "react";
import {
  lektionenArchivieren,
  lektionenArchivListe,
  type ArchivTreffer,
  type ArchivZeile,
  type ThemenBlock,
} from "./fachApi";

// Archive of a subject (0.8.22, #1103): archive the lessons of the whole subject or one topic,
// see what is archived, bring it back. Nothing is deleted; the lessons only leave the lists.

const GANZES_FACH = "";

function anzahlText(n: number): string {
  return `${n} ${n === 1 ? "Lektion" : "Lektionen"}`;
}

export function LektionenArchiv({
  fach,
  themen,
  onGeaendert,
}: {
  fach: string;
  themen: readonly Pick<ThemenBlock, "id" | "titel">[];
  /** The lists around it read again. */
  onGeaendert: () => void;
}) {
  const [liste, setListe] = useState<ArchivZeile[]>([]);
  const [stand, setStand] = useState(0);
  const [wahl, setWahl] = useState(GANZES_FACH);
  const [frage, setFrage] = useState<ArchivTreffer[] | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);

  useEffect(() => {
    let lebt = true;
    lektionenArchivListe(fach).then(
      (z) => lebt && setListe(z),
      (e) => lebt && setFehler(String(e)),
    );
    return () => {
      lebt = false;
    };
  }, [fach, stand]);

  const ziel = () => (wahl === GANZES_FACH ? {} : { thema: wahl });

  async function ausfuehren<T>(arbeit: () => Promise<T>): Promise<T | undefined> {
    try {
      const r = await arbeit();
      setFehler(null);
      return r;
    } catch (e) {
      setFehler(String(e));
      return undefined;
    }
  }

  async function frageStellen() {
    const t = await ausfuehren(() => lektionenArchivieren(fach, ziel(), true, true));
    if (t) setFrage(t);
  }

  async function archivieren() {
    if (await ausfuehren(() => lektionenArchivieren(fach, ziel(), true, false))) {
      setFrage(null);
      setStand((n) => n + 1);
      onGeaendert();
    }
  }

  async function zurueckholen(lektionen: string[]) {
    if (await ausfuehren(() => lektionenArchivieren(fach, { lektionen }, false, false))) {
      setStand((n) => n + 1);
      onGeaendert();
    }
  }

  return (
    <section className="fach-archiv" aria-label="Archiv" data-testid="lektionen-archiv">
      <h2>Archiv</h2>
      <p className="klein gedaempft">
        Archivierte Lektionen verschwinden aus Listen, Heute und Plan. Nichts wird gelöscht, dein Lernstand bleibt, und du holst sie jederzeit zurück.
      </p>
      <div className="zeile-knoepfe">
        <label className="klein" htmlFor="archiv-wahl">
          Archivieren:
        </label>
        <select
          id="archiv-wahl"
          value={wahl}
          onChange={(e) => {
            setWahl(e.target.value);
            setFrage(null);
          }}
        >
          <option value={GANZES_FACH}>ganzes Fach</option>
          {themen.map((t) => (
            <option key={t.id} value={t.id}>
              Thema: {t.titel}
            </option>
          ))}
        </select>
        <button onClick={() => void frageStellen()}>Archivieren …</button>
      </div>
      {frage && (
        <div className="rahmen" role="group" aria-label="Archivieren bestätigen" data-testid="archiv-frage">
          {frage.length === 0 ? (
            <p>Hier gibt es keine Lektion zum Archivieren.</p>
          ) : (
            <>
              <p>
                {anzahlText(frage.length)} archivieren? Sie bleiben im Vault und lassen sich zurückholen.
              </p>
              <ul className="klein">
                {frage.slice(0, 5).map((t) => (
                  <li key={t.id}>{t.titel}</li>
                ))}
                {frage.length > 5 && <li>… und {frage.length - 5} weitere</li>}
              </ul>
            </>
          )}
          <div className="zeile-knoepfe">
            {frage.length > 0 && <button onClick={() => void archivieren()}>Archivieren</button>}
            <button onClick={() => setFrage(null)}>Abbrechen</button>
          </div>
        </div>
      )}
      {fehler && (
        <p className="klein fehler" role="alert">
          {fehler}
        </p>
      )}
      <h3 className="klein gedaempft">Archiviert ({liste.length})</h3>
      {liste.length === 0 ? (
        <p className="klein gedaempft">Nichts archiviert.</p>
      ) : (
        <>
          <ul className="posten" data-testid="archiv-liste">
            {liste.map((z) => (
              <li key={z.id}>
                <span>
                  {z.titel}
                  {z.thema_titel && <span className="klein gedaempft"> · {z.thema_titel}</span>}
                </span>{" "}
                <button className="verweis" onClick={() => void zurueckholen([z.id])}>
                  Zurückholen
                </button>
              </li>
            ))}
          </ul>
          <button onClick={() => void zurueckholen(liste.map((z) => z.id))}>Alle zurückholen</button>
        </>
      )}
    </section>
  );
}
