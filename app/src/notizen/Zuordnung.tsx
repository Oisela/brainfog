import { useMemo, useState } from "react";
import type { FachZeile, NotizSeite, VerweisZiel } from "../api";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { themaTitel, uniZuerst } from "./liste";
import { zielVon } from "./verweise";

export interface Bezuege {
  fach: string | null;
  themen: string[];
  knoten: string[];
}

interface Props {
  seite: NotizSeite;
  faecher: readonly FachZeile[];
  ziele: readonly VerweisZiel[];
  /** The text of the page: a node linked there cannot be taken off, the next save would bring it back. */
  text: string;
  onAendern: (aendere: (b: Bezuege) => Bezuege) => void;
}

function Marke({ wort, titel, onWeg }: { wort: string; titel?: string; onWeg?: () => void }) {
  const [sprache] = useAppSprache();
  return (
    <span className="notiz-marke" title={titel}>
      {wort}
      {onWeg && (
        <button aria-label={uebersetze(sprache, `${wort} entfernen`, `Remove ${wort}`)} onClick={onWeg}>
          ×
        </button>
      )}
    </span>
  );
}

/**
 * What a note is about, in its frontmatter (`fach`, `themen`, `knoten`): how the list groups it
 * and what the brain will read. All of it is optional, a note may stand entirely on its own.
 */
export function Zuordnung({ seite, faecher, ziele, text, onAendern }: Props) {
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  const [knotenFeld, setKnotenFeld] = useState("");
  const geordnet = useMemo(() => uniZuerst(faecher), [faecher]);
  const themaVon = useMemo(() => {
    const m = new Map<string, { titel: string; fach: string }>();
    for (const f of faecher) for (const t of f.themen) m.set(t.id, { titel: themaTitel(t), fach: f.id });
    return m;
  }, [faecher]);
  const knotenZiele = useMemo(() => ziele.filter((z) => z.art === "knoten"), [ziele]);
  const fachZeile = faecher.find((f) => f.id === seite.fach);
  const themenWahl = (fachZeile ? [fachZeile] : geordnet).flatMap((f) => f.themen).filter((t) => !seite.themen.includes(t.id));

  const fachWort = fachZeile ? (fachZeile.kurz ?? fachZeile.titel) : null;
  // The properties under the title, as marks: subject, each topic, each node.
  const teile = [
    ...(fachWort ? [{ art: "fach", wort: fachWort }] : []),
    ...seite.themen.map((t) => ({ art: "thema", wort: themaVon.get(t)?.titel ?? tr("Thema", "Topic") })),
    ...seite.knoten.map((k) => ({ art: "knoten", wort: zielVon(ziele, k)?.titel ?? tr("Knoten", "Node") })),
  ];

  function knotenWahl(wert: string) {
    setKnotenFeld(wert);
    // The datalist puts the chosen title into the field; anything else is still being typed.
    const z = knotenZiele.find((k) => k.titel === wert);
    if (!z) return;
    setKnotenFeld("");
    onAendern((b) => (b.knoten.includes(z.id) ? b : { ...b, knoten: [...b.knoten, z.id] }));
  }

  return (
    <details className="notiz-bezug" data-testid="notiz-bezug">
      <summary className="notiz-eigenschaften klein">
        {teile.length > 0 ? (
          teile.map((t, i) => (
            <span key={i} className="notiz-marke" data-art={t.art}>
              {t.wort}
            </span>
          ))
        ) : (
          <span className="gedaempft">{tr("Freie Notiz", "Free note")}</span>
        )}
      </summary>
      <div className="notiz-bezug-felder">
        <label className="klein">
          <span className="etikett">{tr("Fach oder Bereich", "Subject or area")}</span>
          <select
            aria-label={tr("Fach oder Bereich", "Subject or area")}
            value={seite.fach ?? ""}
            onChange={(e) => {
              const fach = e.target.value || null;
              // Topics of another subject would keep the note in the old group.
              onAendern((b) => ({
                ...b,
                fach,
                themen: b.themen.filter((t) => fach !== null && themaVon.get(t)?.fach === fach),
              }));
            }}
          >
            <option value="">{tr("Keins", "None")}</option>
            {geordnet.map((f) => (
              <option key={f.id} value={f.id}>
                {f.kurz ?? f.titel}
              </option>
            ))}
          </select>
        </label>
        <div className="notiz-marken klein">
          <span className="etikett">{tr("Themen", "Topics")}</span>
          {seite.themen.map((t) => (
            <Marke
              key={t}
              wort={themaVon.get(t)?.titel ?? t}
              onWeg={() => onAendern((b) => ({ ...b, themen: b.themen.filter((x) => x !== t) }))}
            />
          ))}
          {themenWahl.length > 0 && (
            <select
              aria-label={tr("Thema zuordnen", "Assign topic")}
              value=""
              onChange={(e) => {
                const t = e.target.value;
                if (t) onAendern((b) => ({ ...b, fach: b.fach ?? themaVon.get(t)?.fach ?? null, themen: [...b.themen, t] }));
              }}
            >
              <option value="">{tr("Thema wählen", "Choose topic")}</option>
              {themenWahl.map((t) => (
                <option key={t.id} value={t.id}>
                  {themaTitel(t)}
                </option>
              ))}
            </select>
          )}
        </div>
        <div className="notiz-marken klein">
          <span className="etikett">{tr("Knoten", "Nodes")}</span>
          {seite.knoten.map((k) => {
            const verlinkt = text.toUpperCase().includes(k.toUpperCase());
            return (
              <Marke
                key={k}
                wort={zielVon(ziele, k)?.titel ?? k}
                titel={verlinkt ? tr("Im Text verlinkt", "Linked in text") : undefined}
                onWeg={verlinkt ? undefined : () => onAendern((b) => ({ ...b, knoten: b.knoten.filter((x) => x !== k) }))}
              />
            );
          })}
          {knotenZiele.length > 0 && (
            <>
              <input
                list="notiz-knoten-liste"
                aria-label={tr("Knoten zuordnen", "Assign node")}
                placeholder={tr("Knoten suchen", "Search nodes")}
                value={knotenFeld}
                onChange={(e) => knotenWahl(e.target.value)}
              />
              <datalist id="notiz-knoten-liste">
                {knotenZiele.map((k) => (
                  <option key={k.id} value={k.titel} />
                ))}
              </datalist>
            </>
          )}
        </div>
      </div>
    </details>
  );
}
