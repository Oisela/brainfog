import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  notizVorschlaege,
  notizVorschlagAblehnen,
  notizVorschlagAntworten,
  notizVorschlagKommentieren,
  notizVorschlagZuruecknehmen,
  type VorschlagAnker,
  type VorschlagEintrag,
  type VorschlagListe,
} from "../api";
import { Formeltext } from "../markdown/Formeltext";
import { istKommentarKuerzel, type VorschlagSteuerung } from "./editor/vorschlaege";
import { ABFRAGE_MS, markierungen, wer } from "./Vorschlaege";
import "./randkommentare.css";

export { istKommentarKuerzel };

/** Breakpoint below which the margin column collapses into a slide-over side panel / popover. */
export const SCHMAL_KOMMENTARE = "(max-width: 900px)";

const MIN_ANKER = 3;
const MAX_ANKER = 2000;
const MAX_KONTEXT = 200;
const NEU_LADEN_MS = 800;
const KARTE_HOEHE_STD = 112;
const KARTE_HOEHE_ENTWURF = 150;
const KARTE_ABSTAND = 12;

function anzahlTreffer(text: string, anker: VorschlagAnker): number {
  if (!anker.text) return 0;
  let count = 0;
  let ab = 0;
  while (true) {
    const i = text.indexOf(anker.text, ab);
    if (i < 0) break;
    if (text.slice(0, i).endsWith(anker.davor) && text.slice(i + anker.text.length).startsWith(anker.danach)) {
      count++;
    }
    ab = i + 1;
  }
  return count;
}

/**
 * Builds an exact anchor (`text` + minimal `davor`/`danach` context) for `text[von..bis]`,
 * matching `lern_core::notiz_vorschlaege::finde`. Returns `null` if shorter than 3 characters.
 */
export function baueAnker(text: string, von: number, bis: number): VorschlagAnker | null {
  const start = Math.max(0, Math.min(von, bis));
  const ende = Math.min(text.length, Math.max(von, bis));
  const ankerText = text.slice(start, ende);
  if (ankerText.trim().length < MIN_ANKER || Array.from(ankerText).length > MAX_ANKER) return null;
  const ohne: VorschlagAnker = { text: ankerText, davor: "", danach: "" };
  if (anzahlTreffer(text, ohne) === 1) return ohne;
  for (const k of [20, 50, 100, MAX_KONTEXT]) {
    const kandidat: VorschlagAnker = {
      text: ankerText,
      davor: text.slice(Math.max(0, start - k), start),
      danach: text.slice(ende, Math.min(text.length, ende + k)),
    };
    if (anzahlTreffer(text, kandidat) === 1) return kandidat;
  }
  return {
    text: ankerText,
    davor: text.slice(Math.max(0, start - MAX_KONTEXT), start),
    danach: text.slice(ende, Math.min(text.length, ende + MAX_KONTEXT)),
  };
}

/** Places margin cards near their anchor's Y coordinate while preventing overlaps. */
export function ordneKarten(
  eintraege: readonly { id: string; zielY: number; hoehe: number }[],
  abstand = KARTE_ABSTAND,
): Map<string, number> {
  const sortiert = [...eintraege].sort((a, b) => a.zielY - b.zielY);
  const ergebnis = new Map<string, number>();
  let unten = 0;
  for (const e of sortiert) {
    const y = Math.max(0, Math.round(e.zielY), unten);
    ergebnis.set(e.id, y);
    unten = y + Math.max(40, Math.round(e.hoehe)) + abstand;
  }
  return ergebnis;
}

interface Entwurf {
  anker: VorschlagAnker | null;
  von: number;
  bis: number;
  zielY: number;
}

export interface RandkommentareOptionen {
  /** Note ULID or normalized `.md` file path. */
  notiz: string;
  steuerung: VorschlagSteuerung;
  /** When false, another component (e.g. `Vorschlaege`) already pushes marks on initial load. */
  steuertMarken?: boolean;
}

export function useRandkommentare({ notiz, steuerung, steuertMarken = true }: RandkommentareOptionen) {
  const [liste, setListe] = useState<VorschlagListe | null>(null);
  const [aktivId, setAktivId] = useState<string | null>(null);
  const [entwurf, setEntwurf] = useState<Entwurf | null>(null);
  const [entwurfText, setEntwurfText] = useState("");
  const [antwortFuer, setAntwortFuer] = useState<string | null>(null);
  const [antwortText, setAntwortText] = useState("");
  const [fehler, setFehler] = useState<string | null>(null);
  const [arbeitet, setArbeitet] = useState(false);
  const [schmal, setSchmal] = useState(() =>
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia(SCHMAL_KOMMENTARE).matches
      : false,
  );
  const [schmalOffen, setSchmalOffen] = useState(false);

  const lebt = useRef(true);
  const frage = useRef(0);
  const gezeigt = useRef<{ liste: string; text: string } | null>(null);
  const kartenRefs = useRef(new Map<string, HTMLElement>());
  const kommentarIdsRef = useRef(new Set<string>());
  const schmalRef = useRef(schmal);
  schmalRef.current = schmal;

  useEffect(() => {
    setListe(null);
    setAktivId(null);
    setEntwurf(null);
    setEntwurfText("");
    setAntwortFuer(null);
    setAntwortText("");
    setFehler(null);
    setSchmalOffen(false);
    kartenRefs.current.clear();
    steuerung.setzeEntwurf(null);
  }, [notiz, steuerung]);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia(SCHMAL_KOMMENTARE);
    setSchmal(mq.matches);
    const onWechsel = (e: MediaQueryListEvent) => setSchmal(e.matches);
    mq.addEventListener?.("change", onWechsel);
    return () => mq.removeEventListener?.("change", onWechsel);
  }, []);

  const laden = useCallback(
    async (erzwingeMarken = false) => {
      const s = steuerung.schnappschuss();
      if (!s) return;
      const nr = ++frage.current;
      try {
        const l = await notizVorschlaege(notiz, s.text);
        if (!lebt.current || nr !== frage.current || !l) return;
        const roh = JSON.stringify(l);
        const g = gezeigt.current;
        if (!erzwingeMarken && g && g.liste === roh && g.text === s.text) return;
        setListe(l);
        if (steuertMarken || erzwingeMarken) steuerung.zeige(markierungen(l), s);
        gezeigt.current = { liste: roh, text: s.text };
      } catch (e) {
        if (lebt.current && nr === frage.current) setFehler(String(e));
      }
    },
    [notiz, steuerung, steuertMarken],
  );

  useEffect(() => {
    lebt.current = true;
    gezeigt.current = null;
    let uhr: ReturnType<typeof setTimeout> | undefined;
    const wegAendern = steuerung.beiAenderung(() => {
      gezeigt.current = null;
      clearTimeout(uhr);
      uhr = setTimeout(() => void laden(), NEU_LADEN_MS);
    });
    const wegAktiv = steuerung.beiAktiv((id) => {
      setAktivId(id);
      if (id && kommentarIdsRef.current.has(id)) {
        if (schmalRef.current) setSchmalOffen(true);
        requestAnimationFrame(() => {
          kartenRefs.current.get(id)?.scrollIntoView?.({ block: "nearest" });
        });
      }
    });
    const abfrage = setInterval(() => {
      if (document.visibilityState === "visible") void laden();
    }, ABFRAGE_MS);
    const zurueck = () => void laden();
    window.addEventListener("focus", zurueck);
    void laden();
    return () => {
      lebt.current = false;
      wegAendern();
      wegAktiv();
      clearTimeout(uhr);
      clearInterval(abfrage);
      window.removeEventListener("focus", zurueck);
    };
  }, [laden, steuerung]);

  const starteKommentar = useCallback(() => {
    setFehler(null);
    const sel = steuerung.auswahl();
    if (sel) {
      const anker = baueAnker(sel.text, sel.von, sel.bis);
      if (!anker) {
        const zuLang = Array.from(sel.text.slice(sel.von, sel.bis)).length > MAX_ANKER;
        setFehler(
          zuLang
            ? `Bitte höchstens ${MAX_ANKER} Zeichen markieren.`
            : `Bitte mindestens ${MIN_ANKER} Zeichen markieren.`,
        );
        if (schmalRef.current) setSchmalOffen(true);
        return;
      }
      const zielY = steuerung.stelleY(sel.von) ?? 0;
      setEntwurf({ anker, von: sel.von, bis: sel.bis, zielY });
      setEntwurfText("");
      steuerung.setzeEntwurf({ von: sel.von, bis: sel.bis });
    } else {
      setEntwurf({ anker: null, von: 0, bis: 0, zielY: 0 });
      setEntwurfText("");
      steuerung.setzeEntwurf(null);
    }
    if (schmalRef.current) setSchmalOffen(true);
  }, [steuerung]);

  useEffect(() => {
    steuerung.setzeKuerzel(starteKommentar);
    return () => steuerung.setzeKuerzel(null);
  }, [steuerung, starteKommentar]);

  const abbrechen = useCallback(() => {
    setEntwurf(null);
    setEntwurfText("");
    setFehler(null);
    steuerung.setzeEntwurf(null);
  }, [steuerung]);

  useEffect(() => {
    if (!schmalOffen) return;
    const onTaste = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setSchmalOffen(false);
      }
    };
    window.addEventListener("keydown", onTaste);
    return () => window.removeEventListener("keydown", onTaste);
  }, [schmalOffen]);

  async function speichern(e?: FormEvent) {
    e?.preventDefault();
    const text = entwurfText.trim();
    if (!entwurf || !text || arbeitet) return;
    setArbeitet(true);
    setFehler(null);
    try {
      const s = steuerung.schnappschuss();
      const neuId = await notizVorschlagKommentieren(notiz, s?.text ?? null, entwurf.anker, text);
      if (!lebt.current) return;
      setEntwurf(null);
      setEntwurfText("");
      steuerung.setzeEntwurf(null);
      gezeigt.current = null;
      await laden(true);
      if (lebt.current && neuId) {
        setAktivId(neuId);
        steuerung.waehle(neuId);
      }
    } catch (err) {
      if (lebt.current) setFehler(String(err));
    } finally {
      if (lebt.current) setArbeitet(false);
    }
  }

  async function antwortSenden(e: FormEvent, id: string) {
    e.preventDefault();
    const text = antwortText.trim();
    if (!text || arbeitet) return;
    setArbeitet(true);
    setFehler(null);
    try {
      await notizVorschlagAntworten(notiz, id, text);
      if (!lebt.current) return;
      setAntwortText("");
      setAntwortFuer(null);
      gezeigt.current = null;
      await laden(true);
    } catch (err) {
      if (lebt.current) setFehler(String(err));
    } finally {
      if (lebt.current) setArbeitet(false);
    }
  }

  async function erledigen(id: string) {
    if (arbeitet) return;
    setArbeitet(true);
    setFehler(null);
    try {
      await notizVorschlagAblehnen(notiz, id);
      if (!lebt.current) return;
      if (aktivId === id) {
        setAktivId(null);
        steuerung.waehle(null);
      }
      gezeigt.current = null;
      await laden(true);
    } catch (err) {
      if (lebt.current) setFehler(String(err));
    } finally {
      if (lebt.current) setArbeitet(false);
    }
  }

  async function wiederOeffnen(id: string) {
    if (arbeitet) return;
    setArbeitet(true);
    setFehler(null);
    try {
      await notizVorschlagZuruecknehmen(notiz, id);
      if (!lebt.current) return;
      gezeigt.current = null;
      await laden(true);
    } catch (err) {
      if (lebt.current) setFehler(String(err));
    } finally {
      if (lebt.current) setArbeitet(false);
    }
  }

  const kommentare = useMemo(
    () => (liste?.eintraege ?? []).filter((e) => e.art === "kommentar"),
    [liste],
  );
  kommentarIdsRef.current = useMemo(() => new Set(kommentare.map((e) => e.id)), [kommentare]);
  const offene = useMemo(() => kommentare.filter((e) => e.status === "offen"), [kommentare]);
  const veraltete = useMemo(() => kommentare.filter((e) => e.status === "veraltet"), [kommentare]);
  const erledigte = useMemo(() => kommentare.filter((e) => e.status === "erledigt"), [kommentare]);

  const hatInhalt = entwurf !== null || kommentare.length > 0 || fehler !== null;

  const { positionen, buehneHoehe } = useMemo(() => {
    const items: { id: string; zielY: number; hoehe: number }[] = [];
    if (entwurf) items.push({ id: "__entwurf__", zielY: entwurf.zielY, hoehe: KARTE_HOEHE_ENTWURF });
    for (const e of offene) {
      const zielY = e.stelle ? (steuerung.stelleY(e.stelle.von) ?? (e.stelle.zeile - 1) * 24) : 0;
      const hoehe = KARTE_HOEHE_STD + e.antworten.length * 36;
      items.push({ id: e.id, zielY, hoehe });
    }
    const pos = ordneKarten(items);
    let max = 0;
    for (const item of items) {
      const y = pos.get(item.id) ?? 0;
      if (y + item.hoehe > max) max = y + item.hoehe;
    }
    return { positionen: pos, buehneHoehe: max };
  }, [entwurf, offene, steuerung]);

  function karteWaehlen(id: string) {
    setAktivId(id);
    steuerung.waehle(id);
  }

  const knoepfe = (
    <span className="kommentar-knoepfe">
      <button
        type="button"
        className="klein"
        data-testid="kommentieren-knopf"
        title="Markierten Text kommentieren (Alt+C)"
        onMouseDown={(e) => e.preventDefault()}
        onClick={starteKommentar}
      >
        Kommentieren
      </button>
      {schmal && (offene.length > 0 || erledigte.length > 0 || veraltete.length > 0) && (
        <button
          type="button"
          className="klein kommentar-schmal-knopf"
          data-testid="kommentare-schmal-knopf"
          title="Kommentare ein- oder ausblenden"
          aria-expanded={schmalOffen}
          onClick={() => setSchmalOffen((o) => !o)}
        >
          Kommentare ({offene.length})
        </button>
      )}
    </span>
  );

  function renderKarte(e: VorschlagEintrag, absolut: boolean) {
    const aktiv = aktivId === e.id;
    const istOffen = e.status === "offen";
    const top = absolut ? positionen.get(e.id) : undefined;
    return (
      <article
        key={e.id}
        ref={(el) => {
          if (el) kartenRefs.current.set(e.id, el);
          else kartenRefs.current.delete(e.id);
        }}
        className={aktiv ? "kommentar-karte kommentar-karte-aktiv" : "kommentar-karte"}
        data-testid="kommentar-karte"
        data-aktiv={aktiv ? "" : undefined}
        style={top !== undefined ? { top } : undefined}
        onClick={() => karteWaehlen(e.id)}
      >
        <header className="kommentar-karte-kopf">
          <span className="klein gedaempft">{wer(e.von, e.client)}</span>
          {e.stelle && <span className="klein gedaempft">Zeile {e.stelle.zeile}</span>}
          {istOffen && (
            <button
              type="button"
              className="klein kommentar-erledigen"
              data-testid="kommentar-erledigen"
              title="Kommentar erledigen"
              disabled={arbeitet}
              onClick={(ev) => {
                ev.stopPropagation();
                void erledigen(e.id);
              }}
            >
              ✓ Erledigen
            </button>
          )}
        </header>
        {e.anker && (
          <p className="kommentar-zitat klein gedaempft">
            „<Formeltext text={e.anker.text} />“
          </p>
        )}
        <p className="kommentar-text">
          <Formeltext text={e.text} />
        </p>
        {e.antworten.length > 0 && (
          <ul className="kommentar-antworten">
            {e.antworten.map((a, i) => (
              <li key={i} className="klein kommentar-antwort">
                <strong>{wer(a.von)}:</strong> <Formeltext text={a.text} />
              </li>
            ))}
          </ul>
        )}
        <div className="kommentar-aktionen" onClick={(ev) => ev.stopPropagation()}>
          {e.status === "veraltet" && (
            <button type="button" className="klein" disabled={arbeitet} onClick={() => void erledigen(e.id)}>
              Erledigen
            </button>
          )}
          {e.status === "erledigt" && (
            <button type="button" className="klein" disabled={arbeitet} onClick={() => void wiederOeffnen(e.id)}>
              Wieder öffnen
            </button>
          )}
          <button
            type="button"
            className="klein"
            data-testid="kommentar-antworten-knopf"
            onClick={() => {
              setAntwortFuer(antwortFuer === e.id ? null : e.id);
              setAntwortText("");
            }}
          >
            Antworten
          </button>
        </div>
        {antwortFuer === e.id && (
          <form
            className="kommentar-antwort-form"
            onClick={(ev) => ev.stopPropagation()}
            onSubmit={(ev) => void antwortSenden(ev, e.id)}
          >
            <textarea
              aria-label="Antwort"
              data-testid="kommentar-antwort-eingabe"
              rows={2}
              placeholder="Antwort schreiben …"
              value={antwortText}
              autoFocus
              onChange={(ev) => setAntwortText(ev.target.value)}
              onKeyDown={(ev) => {
                if (ev.key === "Escape") {
                  ev.stopPropagation();
                  setAntwortFuer(null);
                } else if (ev.key === "Enter" && (ev.ctrlKey || ev.metaKey)) {
                  ev.preventDefault();
                  void antwortSenden(ev, e.id);
                }
              }}
            />
            <div className="kommentar-form-knoepfe">
              <button type="button" className="klein" onClick={() => setAntwortFuer(null)}>
                Abbrechen
              </button>
              <button
                type="submit"
                className="klein primaer"
                data-testid="kommentar-antwort-senden"
                disabled={arbeitet || !antwortText.trim()}
              >
                Senden
              </button>
            </div>
          </form>
        )}
      </article>
    );
  }

  function renderEntwurf(absolut: boolean) {
    if (!entwurf) return null;
    const top = absolut ? positionen.get("__entwurf__") : undefined;
    return (
      <form
        className="kommentar-karte kommentar-entwurf"
        data-testid="kommentar-entwurf"
        style={top !== undefined ? { top } : undefined}
        onSubmit={(ev) => void speichern(ev)}
      >
        <p className="kommentar-zitat klein gedaempft">
          {entwurf.anker ? `„${entwurf.anker.text}“` : "Kommentar zum Dokument"}
        </p>
        <textarea
          aria-label="Kommentar"
          data-testid="kommentar-eingabe"
          rows={3}
          placeholder="Kommentar schreiben …"
          value={entwurfText}
          autoFocus
          onChange={(ev) => setEntwurfText(ev.target.value)}
          onKeyDown={(ev) => {
            if (ev.key === "Escape") {
              ev.preventDefault();
              abbrechen();
            } else if (ev.key === "Enter" && (ev.ctrlKey || ev.metaKey)) {
              ev.preventDefault();
              void speichern();
            }
          }}
        />
        <div className="kommentar-form-knoepfe">
          <button type="button" className="klein" data-testid="kommentar-abbrechen" onClick={abbrechen}>
            Abbrechen
          </button>
          <button
            type="submit"
            className="klein primaer"
            data-testid="kommentar-speichern"
            disabled={arbeitet || !entwurfText.trim()}
          >
            Kommentar speichern
          </button>
        </div>
      </form>
    );
  }

  const restAbschnitte = (
    <>
      {veraltete.length > 0 && (
        <details className="kommentar-gruppe">
          <summary className="klein gedaempft">Stelle geändert ({veraltete.length})</summary>
          <div className="kommentar-stapel">{veraltete.map((e) => renderKarte(e, false))}</div>
        </details>
      )}
      {erledigte.length > 0 && (
        <details className="kommentar-gruppe">
          <summary className="klein gedaempft">Erledigt ({erledigte.length})</summary>
          <div className="kommentar-stapel">{erledigte.map((e) => renderKarte(e, false))}</div>
        </details>
      )}
    </>
  );

  const spalte = !hatInhalt ? null : schmal ? (
    schmalOffen ? (
      <aside
        className="kommentar-rand-panel"
        aria-label="Kommentare"
        data-testid="kommentar-rand-panel"
      >
        <div className="kommentar-panel-kopf">
          <h3>Kommentare</h3>
          <button type="button" className="klein" onClick={() => setSchmalOffen(false)}>
            Schließen
          </button>
        </div>
        {fehler && (
          <p className="klein fehler" role="alert">
            {fehler}
          </p>
        )}
        <div className="kommentar-stapel">
          {renderEntwurf(false)}
          {offene.map((e) => renderKarte(e, false))}
        </div>
        {restAbschnitte}
      </aside>
    ) : null
  ) : (
    <aside className="kommentar-rand" aria-label="Randkommentare" data-testid="kommentar-rand">
      {fehler && (
        <p className="klein fehler" role="alert">
          {fehler}
        </p>
      )}
      {(entwurf || offene.length > 0) && (
        <div className="kommentar-rand-buehne" style={{ minHeight: buehneHoehe }}>
          {renderEntwurf(true)}
          {offene.map((e) => renderKarte(e, true))}
        </div>
      )}
      {restAbschnitte}
    </aside>
  );

  return { knoepfe, spalte, starteKommentar, hatInhalt };
}

/** Standalone wrapper rendering both the toolbar trigger and the margin column (also used in tests). */
export function Randkommentare({ notiz, steuerung, steuertMarken = true }: RandkommentareOptionen) {
  const { knoepfe, spalte } = useRandkommentare({ notiz, steuerung, steuertMarken });
  return (
    <div className="kommentar-container">
      {knoepfe}
      {spalte}
    </div>
  );
}
