import { useEffect, useRef, useState, type PointerEvent } from "react";
import { Hilfe } from "../design/Hilfe";
import { Schalter } from "../design/Schalter";
import { SymbolBild } from "../design/SymbolBild";
import { budgetAusEingabe } from "../tutor/BudgetEinstellung";
import {
  istKostenpflichtig,
  type ArtWahl,
  type FallbackEinstellungen,
  type Verbindung,
  type Verbindungen,
} from "../tutor/verbindungen";
import { GespeichertMarke } from "./gespeichert";
import { Zeile } from "./Zeile";
import "./zuordnung.css";

/** Effective ordered list of LLM connections for automatic fallback (non-brain kinds excluded). */
export function fallbackListe(daten: Verbindungen, arten: ArtWahl[]): Verbindung[] {
  const gehirne = daten.verbindungen.filter((v) => {
    const a = arten.find((x) => x.art === v.art);
    return a ? a.modelle.length > 0 : v.art !== "elevenlabs";
  });
  const standard = [
    ...gehirne.filter((v) => !istKostenpflichtig(v)),
    ...gehirne.filter((v) => istKostenpflichtig(v)),
  ];
  const gespeichert = daten.fallback?.reihenfolge ?? [];
  if (gespeichert.length === 0) return standard;
  const geordnet: Verbindung[] = [];
  for (const id of gespeichert) {
    const treffer = standard.find((v) => v.id === id);
    if (treffer && !geordnet.includes(treffer)) geordnet.push(treffer);
  }
  for (const v of standard) {
    if (!geordnet.includes(v)) geordnet.push(v);
  }
  return geordnet;
}

/** Returns a new ID order with the item at `von` moved to `nach`, or `null` for a no-op/invalid move. */
function verschiebeAuf(ids: readonly string[], von: number, nach: number): string[] | null {
  if (von < 0 || nach < 0 || von >= ids.length || nach >= ids.length || von === nach) return null;
  const neu = [...ids];
  const [eintrag] = neu.splice(von, 1);
  neu.splice(nach, 0, eintrag);
  return neu;
}

/** Resolves the fallback list index under the pointer, constrained to this list. */
function fallbackZielBei(el: Element | null, listeEl: Element | null, anzahl: number): number | null {
  const zeile = el?.closest<HTMLElement>("[data-fallback-index]");
  if (!zeile || (listeEl && !listeEl.contains(zeile))) return null;
  const idx = Number(zeile.dataset.fallbackIndex);
  return Number.isInteger(idx) && idx >= 0 && idx < anzahl ? idx : null;
}

function limitText(wert: number | null | undefined): string {
  return wert === null || wert === undefined ? "" : wert.toFixed(2);
}

/**
 * Settings › Verbindungen & MCP: ordered fallback chain and cost protection for automatic failover
 * (KF2389, #2389).
 */
export function FallbackEinstellung({
  daten,
  arten,
  onSpeichere,
}: {
  daten: Verbindungen;
  arten: ArtWahl[];
  onSpeichere: (neu: Verbindungen, wo: string) => void;
}) {
  const fb: FallbackEinstellungen = daten.fallback ?? {};
  const aktiv = fb.aktiv !== false;
  const erlaubt = fb.kostenpflichtig_erlauben === true;
  const liste = fallbackListe(daten, arten);

  const [tagesEingabe, setTagesEingabe] = useState(() => limitText(fb.max_tages_usd));
  const [monatsEingabe, setMonatsEingabe] = useState(() => limitText(fb.max_monats_usd));
  const [tagesFehler, setTagesFehler] = useState(false);
  const [monatsFehler, setMonatsFehler] = useState(false);
  const [ziehtIndex, setZiehtIndex] = useState<number | null>(null);
  const [zielIndex, setZielIndex] = useState<number | null>(null);
  const ziehStand = useRef<{
    quelle: number;
    ziel: number | null;
    griffEl: HTMLElement;
    pointerId: number;
  } | null>(null);

  useEffect(() => {
    setTagesEingabe(limitText(fb.max_tages_usd));
  }, [fb.max_tages_usd]);

  useEffect(() => {
    setMonatsEingabe(limitText(fb.max_monats_usd));
  }, [fb.max_monats_usd]);

  function ziehEnde() {
    const s = ziehStand.current;
    ziehStand.current = null;
    if (s && (!s.griffEl.hasPointerCapture || s.griffEl.hasPointerCapture(s.pointerId))) {
      s.griffEl.releasePointerCapture?.(s.pointerId);
    }
    setZiehtIndex(null);
    setZielIndex(null);
  }

  useEffect(() => {
    if (ziehtIndex === null) return;
    function onTaste(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      ziehEnde();
    }
    window.addEventListener("keydown", onTaste, true);
    return () => window.removeEventListener("keydown", onTaste, true);
  }, [ziehtIndex]);

  function aendereFallback(teil: Partial<FallbackEinstellungen>, wo: string) {
    const neu: FallbackEinstellungen = { ...fb, ...teil };
    if (neu.max_tages_usd === null) delete neu.max_tages_usd;
    if (neu.max_monats_usd === null) delete neu.max_monats_usd;
    onSpeichere({ ...daten, fallback: neu }, wo);
  }

  function verschiebe(index: number, richtung: -1 | 1) {
    const neu = verschiebeAuf(liste.map((v) => v.id), index, index + richtung);
    if (neu) aendereFallback({ reihenfolge: neu }, "fallback-reihenfolge");
  }

  // Pointer events instead of HTML5 drag-and-drop: Tauri's native drop handler on Windows
  // consumes non-file drag events (`api.ts`, `ansichten/themen-ziehen.ts`).
  function ziehStart(e: PointerEvent<HTMLElement>, index: number) {
    if (liste.length <= 1 || e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    ziehStand.current = { quelle: index, ziel: index, griffEl: e.currentTarget, pointerId: e.pointerId };
    setZiehtIndex(index);
    setZielIndex(index);
  }

  function ziehBewegen(e: PointerEvent<HTMLElement>) {
    const s = ziehStand.current;
    if (!s || s.pointerId !== e.pointerId) return;
    const el = document.elementFromPoint?.(e.clientX, e.clientY) ?? null;
    const ziel = fallbackZielBei(el, e.currentTarget.closest("[data-testid='fallback-liste']"), liste.length);
    s.ziel = ziel;
    if (zielIndex !== ziel) setZielIndex(ziel);
  }

  function ziehLoslassen(e: PointerEvent<HTMLElement>) {
    const s = ziehStand.current;
    if (!s || s.pointerId !== e.pointerId) return;
    ziehEnde();
    if (s.ziel !== null) {
      const neu = verschiebeAuf(liste.map((v) => v.id), s.quelle, s.ziel);
      if (neu) aendereFallback({ reihenfolge: neu }, "fallback-reihenfolge");
    }
  }

  function ziehAbbruch(e: PointerEvent<HTMLElement>) {
    if (ziehStand.current?.pointerId === e.pointerId) ziehEnde();
  }

  function speichereLimit(art: "tag" | "monat") {
    const roh = (art === "tag" ? tagesEingabe : monatsEingabe).trim();
    const leer = roh === "";
    const usd = leer ? null : budgetAusEingabe(roh);
    const ungueltig = !leer && usd === null;
    if (art === "tag") setTagesFehler(ungueltig);
    else setMonatsFehler(ungueltig);
    if (ungueltig) return;
    const bisher = (art === "tag" ? fb.max_tages_usd : fb.max_monats_usd) ?? null;
    if (usd === bisher) return;
    aendereFallback(
      art === "tag" ? { max_tages_usd: usd } : { max_monats_usd: usd },
      art === "tag" ? "fallback-tag" : "fallback-monat",
    );
  }

  return (
    <section id="e-fallback" aria-labelledby="h-fallback" data-testid="fallback-einstellung">
      <h2 id="h-fallback">
        <Hilfe
          name="Automatisches Ausweichen & Kostenschutz"
          text="Bei leerem Abo, Limit oder Ausfall wechselt die App automatisch in dieser Reihenfolge auf die nächste aktive Verbindung. Kostenpflichtige API-Verbindungen bleiben geschützt, bis du sie ausdrücklich erlaubst."
        >
          Automatisches Ausweichen & Kostenschutz
        </Hilfe>
      </h2>

      <Zeile
        name="Automatisches Ausweichen auf andere Verbindungen"
        hilfe="Standardmäßig an: Bei Limit, Ausfall oder fehlendem Schlüssel wechselt die App in dieser Reihenfolge auf die nächste aktive Verbindung. Aus: Bei einem Fehler wird direkt die Fehlermeldung der gewählten Verbindung angezeigt."
      >
        <span className="zeile-knoepfe">
          <GespeichertMarke zeile="fallback-aktiv" />
          <Schalter
            an={aktiv}
            onWechsel={(an) => aendereFallback({ aktiv: an }, "fallback-aktiv")}
          >
            Automatisches Ausweichen
          </Schalter>
        </span>
      </Zeile>

      {!aktiv && (
        <p className="klein gedaempft" data-testid="fallback-aus-hinweis">
          Ausgeschaltet — bei Fehlern oder Limits wird direkt die Fehlermeldung der gewählten Verbindung angezeigt.
        </p>
      )}

      {aktiv && (
        <>
          {liste.length > 0 && (
            <div className="einstellung fallback-reihenfolge">
              <div className="einstellung-text">
                <span className="einstellung-name">
                  Fallback-Reihenfolge <GespeichertMarke zeile="fallback-reihenfolge" />
                </span>
                <span className="klein gedaempft">
                  Per Ziehen oder mit den Pfeilen sortieren. Jede Verbindung wird pro Anfrage höchstens einmal versucht.
                </span>
              </div>
              <ol className="vliste fallback-liste" aria-label="Fallback-Reihenfolge" data-testid="fallback-liste">
                {liste.map((v, i) => {
                  const klassen = [
                    "fallback-eintrag",
                    ziehtIndex === i ? "fallback-zieht" : "",
                    zielIndex === i && ziehtIndex !== null && ziehtIndex !== i ? "fallback-ziel" : "",
                  ]
                    .filter(Boolean)
                    .join(" ");
                  return (
                    <li
                      key={v.id}
                      data-testid={`fallback-eintrag-${v.id}`}
                      data-fallback-index={i}
                      className={klassen}
                    >
                      <span className="zeile-knoepfe">
                        <button
                          type="button"
                          className="fallback-griff"
                          data-testid={`fallback-griff-${v.id}`}
                          tabIndex={-1}
                          aria-hidden="true"
                          title="Ziehen, um die Verbindung zu verschieben"
                          disabled={liste.length <= 1}
                          onPointerDown={(e) => ziehStart(e, i)}
                          onPointerMove={ziehBewegen}
                          onPointerUp={ziehLoslassen}
                          onPointerCancel={ziehAbbruch}
                        >
                          <SymbolBild name="griff" groesse={16} />
                        </button>
                        <span className="fallback-name">{`${i + 1}. ${v.name}`}</span>
                        <span className="vmarke">{istKostenpflichtig(v) ? "kostenpflichtig" : "Abo"}</span>
                        <span className="fallback-knoepfe">
                          <button
                            type="button"
                            aria-label={`${v.name} nach oben`}
                            title={`${v.name} nach oben`}
                            disabled={i === 0}
                            onClick={() => verschiebe(i, -1)}
                          >
                            ↑
                          </button>
                          <button
                            type="button"
                            aria-label={`${v.name} nach unten`}
                            title={`${v.name} nach unten`}
                            disabled={i === liste.length - 1}
                            onClick={() => verschiebe(i, 1)}
                          >
                            ↓
                          </button>
                        </span>
                      </span>
                    </li>
                  );
                })}
              </ol>
            </div>
          )}

          <Zeile
            name="Kostenpflichtigen API-Fallback erlauben"
            hilfe="Standardmäßig aus: Bei Limit oder Ausfall eines Abos wird nie unbemerkt auf kostenpflichtige API-Schlüssel ausgewichen."
          >
            <span className="zeile-knoepfe">
              <GespeichertMarke zeile="fallback-schutz" />
              <Schalter
                an={erlaubt}
                onWechsel={(an) => aendereFallback({ kostenpflichtig_erlauben: an }, "fallback-schutz")}
              >
                Kostenpflichtigen API-Fallback erlauben
              </Schalter>
            </span>
          </Zeile>

          {erlaubt && (
            <>
              <Zeile
                name="Tageslimit für API-Fallback"
                hilfe="Maximaler Tagesverbrauch in Dollar, bis zu dem auf kostenpflichtige API-Verbindungen ausgewichen wird. Leer: kein zusätzliches Tageslimit."
              >
                <span className="zeile-knoepfe">
                  <GespeichertMarke zeile="fallback-tag" />
                  <span className="minuten-feld">
                    <input
                      id="fallback-tageslimit"
                      aria-label="Tageslimit für API-Fallback"
                      inputMode="decimal"
                      autoComplete="off"
                      placeholder="kein Limit"
                      value={tagesEingabe}
                      onChange={(e) => {
                        setTagesEingabe(e.target.value);
                        setTagesFehler(false);
                      }}
                      onBlur={() => speichereLimit("tag")}
                      onKeyDown={(e) => e.key === "Enter" && speichereLimit("tag")}
                    />
                    <span className="gedaempft">$</span>
                  </span>
                </span>
              </Zeile>
              {tagesFehler && (
                <p className="fehler klein" role="alert">
                  Bitte einen Betrag in Dollar eintragen, z. B. 2 oder 2,50, oder leer lassen.
                </p>
              )}

              <Zeile
                name="Monatslimit für API-Fallback"
                hilfe="Maximaler Monatsverbrauch in Dollar, bis zu dem auf kostenpflichtige API-Verbindungen ausgewichen wird. Leer: kein zusätzliches Monatslimit."
              >
                <span className="zeile-knoepfe">
                  <GespeichertMarke zeile="fallback-monat" />
                  <span className="minuten-feld">
                    <input
                      id="fallback-monatslimit"
                      aria-label="Monatslimit für API-Fallback"
                      inputMode="decimal"
                      autoComplete="off"
                      placeholder="kein Limit"
                      value={monatsEingabe}
                      onChange={(e) => {
                        setMonatsEingabe(e.target.value);
                        setMonatsFehler(false);
                      }}
                      onBlur={() => speichereLimit("monat")}
                      onKeyDown={(e) => e.key === "Enter" && speichereLimit("monat")}
                    />
                    <span className="gedaempft">$</span>
                  </span>
                </span>
              </Zeile>
              {monatsFehler && (
                <p className="fehler klein" role="alert">
                  Bitte einen Betrag in Dollar eintragen, z. B. 10 oder 15,00, oder leer lassen.
                </p>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}
