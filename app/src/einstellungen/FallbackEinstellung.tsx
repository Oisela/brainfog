import { useEffect, useRef, useState, type PointerEvent } from "react";
import { Hilfe } from "../design/Hilfe";
import { Schalter } from "../design/Schalter";
import { SymbolBild } from "../design/SymbolBild";
import { budgetAusEingabe } from "../tutor/BudgetEinstellung";
import {
  ART_EIGENER_SERVER,
  istGehirn,
  istKostenpflichtig,
  type ArtWahl,
  type FallbackEinstellungen,
  type Verbindung,
  type Verbindungen,
} from "../tutor/verbindungen";
import { uebersetze, useAppSprache } from "./appSprache";
import { GespeichertMarke } from "./gespeichert";
import { Zeile } from "./Zeile";
import "./zuordnung.css";

/** Effective ordered list of LLM connections for automatic fallback (non-brain kinds excluded). */
export function fallbackListe(daten: Verbindungen, arten: ArtWahl[]): Verbindung[] {
  const gehirne = daten.verbindungen.filter((v) => {
    const a = arten.find((x) => x.art === v.art);
    return a ? istGehirn(a) : v.art !== "elevenlabs";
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
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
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
          name={t("Automatisches Ausweichen & Kostenschutz", "Automatic failover & cost protection")}
          text={t(
            "Bei leerem Abo, Limit oder Ausfall wechselt die App automatisch in dieser Reihenfolge auf die nächste aktive Verbindung. Kostenpflichtige API-Verbindungen bleiben geschützt, bis du sie ausdrücklich erlaubst.",
            "When a subscription runs out, hits a limit, or fails, the app automatically switches to the next active connection in this order. Paid API connections stay protected until you explicitly allow them.",
          )}
        >
          {t("Automatisches Ausweichen & Kostenschutz", "Automatic failover & cost protection")}
        </Hilfe>
      </h2>

      <Zeile
        name={t("Automatisches Ausweichen auf andere Verbindungen", "Automatic failover to other connections")}
        hilfe={t(
          "Standardmäßig an: Bei Limit, Ausfall oder fehlendem Schlüssel wechselt die App in dieser Reihenfolge auf die nächste aktive Verbindung. Aus: Bei einem Fehler wird direkt die Fehlermeldung der gewählten Verbindung angezeigt.",
          "On by default: on limit, outage, or missing key, the app switches to the next active connection in this order. Off: errors from the chosen connection are shown directly.",
        )}
      >
        <span className="zeile-knoepfe">
          <GespeichertMarke zeile="fallback-aktiv" />
          <Schalter
            an={aktiv}
            onWechsel={(an) => aendereFallback({ aktiv: an }, "fallback-aktiv")}
          >
            {t("Automatisches Ausweichen", "Automatic failover")}
          </Schalter>
        </span>
      </Zeile>

      {!aktiv && (
        <p className="klein gedaempft" data-testid="fallback-aus-hinweis">
          {t(
            "Ausgeschaltet — bei Fehlern oder Limits wird direkt die Fehlermeldung der gewählten Verbindung angezeigt.",
            "Disabled — on errors or limits, the error message from the chosen connection is shown directly.",
          )}
        </p>
      )}

      {aktiv && (
        <>
          {liste.length > 0 && (
            <div className="einstellung fallback-reihenfolge">
              <div className="einstellung-text">
                <span className="einstellung-name">
                  {t("Fallback-Reihenfolge", "Fallback order")} <GespeichertMarke zeile="fallback-reihenfolge" />
                </span>
                <span className="klein gedaempft">
                  {t(
                    "Per Ziehen oder mit den Pfeilen sortieren. Jede Verbindung wird pro Anfrage höchstens einmal versucht.",
                    "Reorder by dragging or using the arrows. Each connection is tried at most once per request.",
                  )}
                </span>
              </div>
              <ol
                className="vliste fallback-liste"
                aria-label={t("Fallback-Reihenfolge", "Fallback order")}
                data-testid="fallback-liste"
              >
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
                          title={t("Ziehen, um die Verbindung zu verschieben", "Drag to move connection")}
                          disabled={liste.length <= 1}
                          onPointerDown={(e) => ziehStart(e, i)}
                          onPointerMove={ziehBewegen}
                          onPointerUp={ziehLoslassen}
                          onPointerCancel={ziehAbbruch}
                        >
                          <SymbolBild name="griff" groesse={16} />
                        </button>
                        <span className="fallback-name">{`${i + 1}. ${v.name}`}</span>
                        <span className="vmarke">
                          {istKostenpflichtig(v)
                            ? t("kostenpflichtig", "paid")
                            : v.art === ART_EIGENER_SERVER
                              ? t("eigener Server", "own server")
                              : t("Abo", "Subscription")}
                        </span>
                        <span className="fallback-knoepfe">
                          <button
                            type="button"
                            aria-label={t(`${v.name} nach oben`, `Move ${v.name} up`)}
                            title={t(`${v.name} nach oben`, `Move ${v.name} up`)}
                            disabled={i === 0}
                            onClick={() => verschiebe(i, -1)}
                          >
                            ↑
                          </button>
                          <button
                            type="button"
                            aria-label={t(`${v.name} nach unten`, `Move ${v.name} down`)}
                            title={t(`${v.name} nach unten`, `Move ${v.name} down`)}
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
            name={t("Kostenpflichtigen API-Fallback erlauben", "Allow paid API fallback")}
            hilfe={t(
              "Standardmäßig aus: Bei Limit oder Ausfall eines Abos wird nie unbemerkt auf kostenpflichtige API-Schlüssel ausgewichen.",
              "Off by default: when a subscription hits a limit or fails, paid API keys are never used silently.",
            )}
          >
            <span className="zeile-knoepfe">
              <GespeichertMarke zeile="fallback-schutz" />
              <Schalter
                an={erlaubt}
                onWechsel={(an) => aendereFallback({ kostenpflichtig_erlauben: an }, "fallback-schutz")}
              >
                {t("Kostenpflichtigen API-Fallback erlauben", "Allow paid API fallback")}
              </Schalter>
            </span>
          </Zeile>

          {erlaubt && (
            <>
              <Zeile
                name={t("Tageslimit für API-Fallback", "Daily limit for API fallback")}
                hilfe={t(
                  "Maximaler Tagesverbrauch in Dollar, bis zu dem auf kostenpflichtige API-Verbindungen ausgewichen wird. Leer: kein zusätzliches Tageslimit.",
                  "Maximum daily spend in dollars up to which paid API fallback is used. Leave empty for no extra daily limit.",
                )}
              >
                <span className="zeile-knoepfe">
                  <GespeichertMarke zeile="fallback-tag" />
                  <span className="minuten-feld">
                    <input
                      id="fallback-tageslimit"
                      aria-label={t("Tageslimit für API-Fallback", "Daily limit for API fallback")}
                      inputMode="decimal"
                      autoComplete="off"
                      placeholder={t("kein Limit", "no limit")}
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
                  {t(
                    "Bitte einen Betrag in Dollar eintragen, z. B. 2 oder 2,50, oder leer lassen.",
                    "Please enter an amount in dollars, e.g. 2 or 2.50, or leave empty.",
                  )}
                </p>
              )}

              <Zeile
                name={t("Monatslimit für API-Fallback", "Monthly limit for API fallback")}
                hilfe={t(
                  "Maximaler Monatsverbrauch in Dollar, bis zu dem auf kostenpflichtige API-Verbindungen ausgewichen wird. Leer: kein zusätzliches Monatslimit.",
                  "Maximum monthly spend in dollars up to which paid API fallback is used. Leave empty for no extra monthly limit.",
                )}
              >
                <span className="zeile-knoepfe">
                  <GespeichertMarke zeile="fallback-monat" />
                  <span className="minuten-feld">
                    <input
                      id="fallback-monatslimit"
                      aria-label={t("Monatslimit für API-Fallback", "Monthly limit for API fallback")}
                      inputMode="decimal"
                      autoComplete="off"
                      placeholder={t("kein Limit", "no limit")}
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
                  {t(
                    "Bitte einen Betrag in Dollar eintragen, z. B. 10 oder 15,00, oder leer lassen.",
                    "Please enter an amount in dollars, e.g. 10 or 15.00, or leave empty.",
                  )}
                </p>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}
