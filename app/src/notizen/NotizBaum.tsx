import { memo, useCallback, useContext, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import type { FachZeile, NotizZeile } from "../api";
import { SymbolBild } from "../design/SymbolBild";
import { pl, uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { lies, schreib } from "../einstellungen/speicher";
import { enthaelt, normalisiere } from "../lernen/liste";
import { VaultContext } from "../vault";
import { ebene, filtereBaum, MAX_EBENEN, notizenIm, notizPasst, ordnerVon, ziele, type BaumOrdner } from "./baum";
import { uniZuerst } from "./liste";
import { Zeichen } from "./Zeichen";
import { useNotizZiehen } from "./ziehen";
import "./notizen.css";

/** Delay before filtering the note tree while typing; clearing resets immediately. */
export const BAUM_SUCH_DEBOUNCE_MS = 160;

const ZU_KEY = "lern.notizen.zu";
const ZIEL = "ziel:";
/** The key of the thoughts in the set of closed folders; no path can contain `\0`. */
export const GEDANKEN_ZU = "\0gedanken";

/** The folders closed last time; anything unreadable leaves all of them open. */
export function gemerktZu(): Set<string> {
  try {
    const l: unknown = JSON.parse(lies(ZU_KEY) ?? "[]");
    return new Set(Array.isArray(l) ? l.filter((x) => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}

/** Opens a closed folder and closes an open one, and remembers it. */
export function umgeschaltet(zu: ReadonlySet<string>, pfad: string): Set<string> {
  const neu = new Set(zu);
  if (!neu.delete(pfad)) neu.add(pfad);
  schreib(ZU_KEY, JSON.stringify([...neu]));
  return neu;
}

/** Single O(N) bottom-up pass collecting every folder path matching `suchText` (already trimmed and through `normalisiere`). */
export function sammleTrefferOrdner(wurzel: BaumOrdner, suchText: string): ReadonlySet<string> {
  const treffer = new Set<string>();
  const besuche = (o: BaumOrdner): boolean => {
    let passt = enthaelt(normalisiere(o.titel), suchText);
    if (!passt) {
      for (const n of o.notizen) {
        if (notizPasst(n, suchText)) {
          passt = true;
          break;
        }
      }
    }
    for (const u of o.unter) {
      if (besuche(u)) passt = true;
    }
    if (passt) treffer.add(o.pfad);
    return passt;
  };
  besuche(wurzel);
  return treffer;
}

/** The one small form of the tree: a name for a note or a folder. */
export function NameFeld(props: {
  bezeichnung: string;
  anfang?: string;
  onFertig: (name: string) => void;
  onAbbruch: () => void;
}) {
  const { bezeichnung, anfang = "", onFertig, onAbbruch } = props;
  const [name, setName] = useState(anfang);

  function absenden(e: FormEvent) {
    e.preventDefault();
    onFertig(name.trim());
  }

  function onTaste(e: KeyboardEvent<HTMLFormElement>) {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    onAbbruch();
  }

  return (
    <form className="baum-feld" onSubmit={absenden} onKeyDown={onTaste}>
      <input
        autoFocus
        aria-label={bezeichnung}
        data-testid="baum-name"
        placeholder={bezeichnung}
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
    </form>
  );
}

interface Props {
  wurzel: BaumOrdner;
  gedanken: readonly NotizZeile[];
  faecher: readonly FachZeile[];
  /** The note on screen. */
  offen: string | null;
  /** `neu`: in a tab of its own (middle click, Ctrl+click), else in the tab on screen. */
  onOeffne: (id: string, neu: boolean) => void;
  /** `ablage` may name a subject's folder still to make (`fachZiel`). */
  onVerschieben: (n: NotizZeile, ablage: string) => void;
  /** Makes a note in `ablage` at once, as Obsidian does: its title is written on the page. */
  onNeueNotiz: (ablage: string) => void;
  onNeuerOrdner: (pfad: string) => void;
  onUmbenennen: (pfad: string, name: string) => void;
  onOrdnerFach: (pfad: string, fach: string | null) => void;
  /** Makes a field of this folder: the way fields are made, then the folder names it. */
  onAlsBereich: (pfad: string, titel: string) => void;
  onFachSeite: (fach: string) => void;
  onSuche?: () => void;
  /** Messages of the tree: what was just moved, what failed. */
  children?: ReactNode;
}

/** What the row of a folder or note has open below it. */
type Offen = { art: "menue" | "ordner" | "name"; pfad: string } | null;

/** Middle click and Ctrl+click open a tab of their own, as in Obsidian and every browser. */
function neuerTab(e: MouseEvent): boolean {
  return e.button === 1 || e.ctrlKey || e.metaKey;
}

type GriffFn = ReturnType<typeof useNotizZiehen>["griff"];
type ZielEintrag = ReturnType<typeof ziele>[number];

/** Top-level memoized note row: stable component type keeps pointer drag intact and skips unaffected rows. */
const NotizZeileReihe = memo(function NotizZeileReihe({
  n,
  schluessel,
  istOffen,
  ziehtDies,
  menueAuf,
  moegliche,
  griff,
  onOeffne,
  onKontext,
  onMenue,
  onSchliesseMenue,
  onVerschieben,
}: {
  n: NotizZeile;
  schluessel: string;
  istOffen: boolean;
  ziehtDies: boolean;
  menueAuf: boolean;
  moegliche: readonly ZielEintrag[];
  griff: GriffFn;
  onOeffne: (id: string, neu: boolean) => void;
  onKontext: (pfad: string, e: MouseEvent) => void;
  onMenue: (pfad: string) => void;
  onSchliesseMenue: () => void;
  onVerschieben: (n: NotizZeile, ablage: string) => void;
}) {
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  const titel = n.titel || tr("Ohne Titel", "Untitled");
  return (
    <li>
      <div className={`baum-zeile${ziehtDies ? " zieht" : ""}`} onContextMenu={(e) => onKontext(schluessel, e)}>
        <button
          className="baum-notiz"
          data-testid="baum-notiz"
          aria-current={istOffen ? "page" : undefined}
          title={titel}
          onClick={(e) => onOeffne(n.id, neuerTab(e))}
          // The middle button would start scrolling instead.
          onMouseDown={(e) => {
            if (e.button === 1) e.preventDefault();
          }}
          onAuxClick={(e) => {
            if (e.button === 1) onOeffne(n.id, true);
          }}
        >
          {titel}
        </button>
        <button
          className="baum-griff"
          aria-label={tr(`${titel} verschieben`, `Move ${titel}`)}
          title={tr("In einen Ordner ziehen", "Drag into a folder")}
          data-testid="baum-griff"
          {...griff(n.id)}
        >
          <SymbolBild name="griff" groesse={14} />
        </button>
        <button
          className="baum-mehr"
          aria-label={tr(`Mehr zu ${titel}`, `More for ${titel}`)}
          aria-expanded={menueAuf}
          data-testid="baum-mehr"
          onClick={() => onMenue(schluessel)}
        >
          …
        </button>
      </div>
      {menueAuf && (
        <div className="baum-menue klein">
          <button
            className="verweis"
            onClick={() => {
              onSchliesseMenue();
              onOeffne(n.id, true);
            }}
          >
            {tr("In neuem Tab öffnen", "Open in new tab")}
          </button>
          <label>
            <span className="etikett">{tr("Verschieben nach", "Move to")}</span>
            <select
              aria-label={tr("Verschieben nach", "Move to")}
              data-testid="baum-verschieben"
              value=""
              onChange={(e) => {
                // `notizen/` itself is the empty path, the value of the empty choice.
                if (!e.target.value) return;
                onSchliesseMenue();
                onVerschieben(n, e.target.value.slice(ZIEL.length));
              }}
            >
              <option value="">{tr("Ordner wählen", "Choose folder")}</option>
              {moegliche.map((o) => (
                <option key={o.pfad} value={ZIEL + o.pfad}>
                  {o.titel}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
    </li>
  );
});

/**
 * The folders below `notizen/` with their notes, as in Obsidian, and among them the folders of
 * the subjects and fields: one tree. Matches docs/design/lichtbank/A-Notizen.dc.html.
 */
export function NotizBaum(props: Props) {
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  const { wurzel, gedanken, faecher, offen, onOeffne, onVerschieben, onNeueNotiz, onNeuerOrdner, onUmbenennen } = props;
  const { onOrdnerFach, onAlsBereich, onFachSeite, onSuche, children } = props;
  const [zu, setZu] = useState(gemerktZu);
  const [filterZu, setFilterZu] = useState<Set<string>>(() => new Set());
  const [auf, setAuf] = useState<Offen>(null);
  const [suche, setSuche] = useState("");
  const [suchText, setSuchText] = useState("");
  const filterRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const trim = normalisiere(suche.trim());
    if (!trim) {
      setSuchText("");
      setFilterZu(new Set());
      return;
    }
    const timer = setTimeout(() => {
      setSuchText(trim);
      setFilterZu(new Set());
    }, BAUM_SUCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [suche]);
  const vaultCtx = useContext(VaultContext);
  const root = vaultCtx?.vault.root;
  const vaultName = root ? (root.split(/[/\\]+/).filter(Boolean).pop() ?? "Vault") : "Vault";

  const moegliche = useMemo(() => ziele(wurzel), [wurzel]);
  const geordnet = useMemo(() => uniZuerst(faecher), [faecher]);
  const fachInfo = useMemo(() => {
    const m = new Map<string, { index: number; fach: FachZeile }>();
    faecher.forEach((fach, index) => m.set(fach.id, { index, fach }));
    return m;
  }, [faecher]);
  const notizVon = useMemo(() => {
    const m = notizenIm(wurzel);
    for (const n of gedanken) m.set(n.id, n);
    return m;
  }, [wurzel, gedanken]);
  const ziehen = useNotizZiehen((id, ablage) => {
    const n = notizVon.get(id);
    if (n) onVerschieben(n, ablage);
  });

  const gefilterterBaum = useMemo(
    () => (suchText ? filtereBaum(wurzel, suchText) : null),
    [wurzel, suchText],
  );
  const anzeigeWurzel = gefilterterBaum ? gefilterterBaum.wurzel : wurzel;
  const gedankenPasst = suchText !== "" && "gedanken".includes(suchText);
  const gefilterteGedanken = useMemo(
    () => (!suchText || gedankenPasst ? gedanken : gedanken.filter((n) => notizPasst(n, suchText))),
    [gedanken, suchText, gedankenPasst],
  );
  const gesamtNotizen = (gefilterterBaum?.notizenTreffer ?? 0) + gefilterteGedanken.length;
  const gesamtOrdner = (gefilterterBaum?.ordnerTreffer ?? 0) + (gedankenPasst && gedanken.length > 0 ? 1 : 0);
  const gesamtTreffer = gesamtNotizen > 0 ? gesamtNotizen : gesamtOrdner;

  function leereFilter() {
    setSuche("");
    setSuchText("");
    setFilterZu(new Set());
    filterRef.current?.focus();
  }

  function umschalten(pfad: string) {
    if (suchText) {
      setFilterZu((alt) => {
        const neu = new Set(alt);
        if (!neu.delete(pfad)) neu.add(pfad);
        return neu;
      });
      return;
    }
    setZu((alt) => umgeschaltet(alt, pfad));
  }

  const menue = useCallback((pfad: string) => {
    setAuf((a) => (a?.art === "menue" && a.pfad === pfad ? null : { art: "menue", pfad }));
  }, []);

  const schliesseMenue = useCallback(() => setAuf(null), []);

  /** The right mouse button opens the same menu as `…`. */
  const kontextBei = useCallback((pfad: string, e: MouseEvent) => {
    e.preventDefault();
    setAuf({ art: "menue", pfad });
  }, []);

  function kontext(pfad: string) {
    return (e: MouseEvent) => kontextBei(pfad, e);
  }

  function notizReihe(n: NotizZeile, gruppe: string) {
    const schluessel = `${gruppe}:${n.id}:${n.pfad}`;
    const menueAuf = auf?.art === "menue" && auf.pfad === schluessel;
    return (
      <NotizZeileReihe
        key={schluessel}
        n={n}
        schluessel={schluessel}
        istOffen={n.id === offen}
        ziehtDies={ziehen.zieht === n.id}
        menueAuf={menueAuf}
        moegliche={moegliche}
        griff={ziehen.griff}
        onOeffne={onOeffne}
        onKontext={kontextBei}
        onMenue={menue}
        onSchliesseMenue={schliesseMenue}
        onVerschieben={onVerschieben}
      />
    );
  }

  function ordnerReihe(o: BaumOrdner) {
    const geschlossen = suchText ? filterZu.has(o.pfad) : zu.has(o.pfad);
    const eintrag = o.fach ? fachInfo.get(o.fach) : undefined;
    const fachIndex = eintrag ? eintrag.index : -1;
    const fach = eintrag?.fach;
    const fachName = fach ? (fach.kurz ?? fach.titel) : null;
    const reihe = auf?.pfad === o.pfad ? auf.art : null;
    const name = o.pfad.slice(o.pfad.lastIndexOf("/") + 1);
    const echt = !o.virtuell;
    return (
      <li key={o.pfad} data-ablage={o.pfad} data-testid="baum-ordner" data-fach={o.fach ?? undefined}>
        <div
          className={`baum-zeile${ziehen.zieht && ziehen.abwurf === o.pfad ? " abwurf" : ""}`}
          onContextMenu={kontext(o.pfad)}
        >
          <button
            className="baum-ordner"
            aria-expanded={!geschlossen}
            // An empty folder shows its arrow at rest: nothing below it must look like its content.
            data-leer={o.unter.length === 0 && o.notizen.length === 0 ? "" : undefined}
            title={
              o.virtuell
                ? tr(
                    `${o.titel}: Der Ordner entsteht, sobald etwas hineinkommt.`,
                    `${o.titel}: This folder is created as soon as something is added to it.`,
                  )
                : undefined
            }
            onClick={() => umschalten(o.pfad)}
          >
            <span className="baum-pfeil" aria-hidden="true">
              <Zeichen name="pfeil" />
            </span>
            <span
              className="baum-ordner-symbol"
              aria-hidden="true"
              data-farbe={fachIndex >= 0 ? `x${(fachIndex % 5) + 1}` : undefined}
            >
              <Zeichen name="ordner" />
            </span>
            <span className="baum-titel">{o.titel}</span>
            <span className="anzahl">{o.notizen.length}</span>
            {fachName && fachName !== o.titel && <span className="klein gedaempft">{fachName}</span>}
          </button>
          {fach && (
            <button
              className="baum-fach"
              aria-label={tr(`Fachseite von ${fachName}`, `Subject page for ${fachName}`)}
              title={tr(`Fachseite von ${fachName}`, `Subject page for ${fachName}`)}
              data-testid="baum-fachseite"
              onClick={() => onFachSeite(fach.id)}
            >
              <SymbolBild name="faecher" groesse={14} />
            </button>
          )}
          <button
            className="baum-mehr"
            aria-label={tr(`Mehr zu ${o.titel}`, `More for ${o.titel}`)}
            aria-expanded={reihe === "menue"}
            data-testid="baum-mehr"
            onClick={() => menue(o.pfad)}
          >
            …
          </button>
        </div>
        {reihe === "menue" && (
          <div className="baum-menue klein">
            <button
              className="verweis"
              onClick={() => {
                setAuf(null);
                // The new note has to show where it was made.
                if (geschlossen) umschalten(o.pfad);
                onNeueNotiz(o.pfad);
              }}
            >
              {tr("Neue Notiz hier", "New note here")}
            </button>
            {echt && ebene(o.pfad) < MAX_EBENEN && (
              <button className="verweis" onClick={() => setAuf({ art: "ordner", pfad: o.pfad })}>
                {tr("Neuer Ordner hier", "New folder here")}
              </button>
            )}
            {echt && (
              <button className="verweis" onClick={() => setAuf({ art: "name", pfad: o.pfad })}>
                {tr("Umbenennen", "Rename")}
              </button>
            )}
            {echt && !o.fach && (
              <button
                className="verweis"
                data-testid="als-bereich"
                onClick={() => {
                  setAuf(null);
                  onAlsBereich(o.pfad, o.titel);
                }}
              >
                {tr("Als Bereich führen", "Track as area")}
              </button>
            )}
            {echt && (
              <label>
                <span className="etikett">{tr("Fach oder Bereich", "Subject or area")}</span>
                <select
                  aria-label={tr(`Fach oder Bereich von ${o.titel}`, `Subject or area for ${o.titel}`)}
                  value={o.fach ?? ""}
                  onChange={(e) => {
                    setAuf(null);
                    onOrdnerFach(o.pfad, e.target.value || null);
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
            )}
          </div>
        )}
        {reihe === "ordner" && (
          <NameFeld
            bezeichnung={tr("Name des Ordners", "Folder name")}
            onAbbruch={() => setAuf(null)}
            onFertig={(t) => {
              setAuf(null);
              if (t) onNeuerOrdner(`${o.pfad}/${t}`);
            }}
          />
        )}
        {reihe === "name" && (
          <NameFeld
            bezeichnung={tr("Neuer Name", "New name")}
            anfang={name}
            onAbbruch={() => setAuf(null)}
            onFertig={(t) => {
              setAuf(null);
              if (t && t !== name) onUmbenennen(o.pfad, t);
            }}
          />
        )}
        {!geschlossen && (o.unter.length > 0 || o.notizen.length > 0) && inhalt(o)}
      </li>
    );
  }

  function inhalt(o: BaumOrdner) {
    return (
      <ul className="baum-liste">
        {o.unter.map(ordnerReihe)}
        {o.notizen.map((n) => notizReihe(n, o.pfad))}
      </ul>
    );
  }

  const gedankenZu = suchText ? filterZu.has(GEDANKEN_ZU) : zu.has(GEDANKEN_ZU);
  const amAnfang = auf?.pfad === "" ? auf.art : null;

  function onBaumTaste(e: React.KeyboardEvent<HTMLElement>) {
    if (!["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
    const zielEl = e.target as HTMLElement;
    if (zielEl.tagName === "INPUT" || zielEl.tagName === "SELECT") return;

    const nav = e.currentTarget;
    const items = Array.from(nav.querySelectorAll<HTMLButtonElement>("button.baum-ordner, button.baum-notiz"));
    if (items.length === 0) return;

    const idx = items.indexOf(zielEl as HTMLButtonElement);
    if (idx < 0) return;

    if (e.key === "ArrowDown") {
      e.preventDefault();
      const next = items[Math.min(idx + 1, items.length - 1)];
      next?.focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      const prev = items[Math.max(idx - 1, 0)];
      prev?.focus();
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      if (zielEl.classList.contains("baum-ordner")) {
        const expanded = zielEl.getAttribute("aria-expanded") === "true";
        if (!expanded) {
          zielEl.click();
        } else {
          const next = items[idx + 1];
          next?.focus();
        }
      }
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      if (zielEl.classList.contains("baum-ordner") && zielEl.getAttribute("aria-expanded") === "true") {
        zielEl.click();
      } else {
        const li = zielEl.closest("li");
        const parentLi = li?.parentElement?.closest("li");
        const parentBtn = parentLi?.querySelector<HTMLButtonElement>("button.baum-ordner");
        if (parentBtn) {
          parentBtn.focus();
        }
      }
    } else if (e.key === "Home") {
      e.preventDefault();
      items[0]?.focus();
    } else if (e.key === "End") {
      e.preventDefault();
      items[items.length - 1]?.focus();
    }
  }

  return (
    <nav className="notiz-baum" aria-label={tr("Ordner", "Folders")} data-testid="notiz-baum" onKeyDown={onBaumTaste}>
      <div className="baum-kopf">
        <div className="baum-suche-feld" role="search">
          <Zeichen name="suche" />
          <input
            ref={filterRef}
            type="search"
            placeholder={tr("Suchen", "Search")}
            aria-label={tr("Notizen durchsuchen", "Search notes")}
            data-testid="baum-filter"
            value={suche}
            onChange={(e) => setSuche(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                if (suche) {
                  e.preventDefault();
                  e.stopPropagation();
                  e.nativeEvent.stopPropagation();
                  leereFilter();
                }
                return;
              }
              if (e.key === "Enter" && onSuche && !suche.trim()) onSuche();
            }}
          />
          {suche && (
            <button
              type="button"
              className="baum-suche-leeren"
              aria-label={tr("Filter leeren", "Clear filter")}
              data-testid="baum-filter-leeren"
              onClick={leereFilter}
            >
              <Zeichen name="zu" groesse={14} />
            </button>
          )}
        </div>
        <div className="baum-kopf-aktionen">
          <button
            className="baum-knopf akzent"
            aria-label={tr("Neue Notiz", "New note")}
            title={tr("Neue Notiz", "New note")}
            data-testid="baum-notiz-neu"
            // Beside the note on screen, as when Obsidian makes new notes in the folder of the current file.
            onClick={() => onNeueNotiz((offen && ordnerVon(wurzel, offen)) ?? "")}
          >
            <Zeichen name="notiz-neu" />
          </button>
          <button
            className="baum-knopf"
            aria-label={tr("Neuer Ordner", "New folder")}
            title={tr("Neuer Ordner", "New folder")}
            data-testid="ordner-neu"
            onClick={() => setAuf({ art: "ordner", pfad: "" })}
          >
            <Zeichen name="ordner-neu" />
          </button>
          {onSuche && (
            <button
              className="baum-knopf"
              aria-label={tr("Notiz suchen", "Search notes")}
              aria-keyshortcuts="Control+O"
              title={tr("Notiz suchen (Strg+O)", "Search notes (Ctrl+O)")}
              data-testid="baum-suche"
              onClick={onSuche}
            >
              <Zeichen name="suche" />
            </button>
          )}
        </div>
      </div>
      {suchText && gesamtTreffer > 0 && (
        <p className="baum-filter-treffer klein gedaempft" role="status" aria-live="polite" data-testid="baum-filter-treffer">
          {gesamtTreffer} {pl(sprache, gesamtTreffer, "Treffer", "Treffer", "match", "matches")}
        </p>
      )}
      {amAnfang === "ordner" && (
        <NameFeld
          bezeichnung={tr("Name des Ordners", "Folder name")}
          onAbbruch={() => setAuf(null)}
          onFertig={(t) => {
            setAuf(null);
            if (t) onNeuerOrdner(t);
          }}
        />
      )}
      {children}
      {suchText && gesamtTreffer === 0 ? (
        <div className="baum-filter-leer" role="status" data-testid="baum-filter-leer">
          <p className="klein gedaempft">
            {tr(`Keine Treffer für „${suche.trim()}“.`, `No matches for "${suche.trim()}".`)}
          </p>
          <button
            type="button"
            className="verweis klein"
            data-testid="baum-filter-zurueck"
            onClick={leereFilter}
          >
            {tr("Filter zurücksetzen", "Reset filter")}
          </button>
        </div>
      ) : (
        <>
          {gedanken.length > 0 && (!suchText || gefilterteGedanken.length > 0 || gedankenPasst) && (
            <section className="baum-gedanken" data-testid="baum-gedanken" aria-label={tr("Gedanken", "Thoughts")}>
              <div className="baum-zeile">
                <button className="baum-ordner" aria-expanded={!gedankenZu} onClick={() => umschalten(GEDANKEN_ZU)}>
                  <span className="baum-pfeil" aria-hidden="true">
                    <Zeichen name="pfeil" />
                  </span>
                  <span className="baum-titel">{tr("Gedanken", "Thoughts")}</span>
                  <span className="anzahl">{gefilterteGedanken.length}</span>
                </button>
              </div>
              {!gedankenZu && <ul className="baum-liste">{gefilterteGedanken.map((n) => notizReihe(n, "gedanken"))}</ul>}
            </section>
          )}
          {/* `notizen/` itself takes a note dropped anywhere outside a folder. */}
          <div className={`baum-wurzel${ziehen.zieht && ziehen.abwurf === "" ? " abwurf" : ""}`} data-ablage="">
            {inhalt(anzeigeWurzel)}
          </div>
        </>
      )}
      <div className="baum-vault" title={`Vault: ${vaultName}`}>
        <Zeichen name="ordner" />
        <span>{vaultName}</span>
      </div>
    </nav>
  );
}
