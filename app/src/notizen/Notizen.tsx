import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { obersterDialog } from "../design/Dialog";
import { notizSeiteAnlegen, notizWiederherstellen } from "../api";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { lies, schreib } from "../einstellungen/speicher";
import { useNavigation } from "../layout/navigation";
import { istAltGr, istImeKomposition } from "../layout/tastatur";
import { gedanken } from "../sprache/gedanke";
import { istTextEingabeAktiv } from "../tastatur/kuerzelSchutz";
import { notizBestand, useNotizBestand } from "./bestand";
import { NotizenUebersicht, type NeuZiel, type Sicht } from "./NotizenUebersicht";
import { NotizLeiste } from "./NotizLeiste";
import { notizWechsler } from "./Schnellwechsler";
import { SCHMAL, Seite } from "./Seite";
import { TabLeiste } from "./TabLeiste";
import { notizTabs, useNotizTabs } from "./tabs";
import "./notizen.css";

const SICHT_KEY = "lern.notizen.sicht";
const ORDNER_KEY = "lern.notizen.ordner";
const GLIEDERUNG_KEY = "lern.notizen.gliederung";

/** A plain letter as a shortcut: not while typing, in CodeMirror, with IME/AltGr/modifiers, or held down. */
export function buchstabe(e: KeyboardEvent): string | null {
  if (e.defaultPrevented || e.repeat || istImeKomposition(e) || istAltGr(e) || e.ctrlKey || e.metaKey || e.altKey) return null;
  if (istTextEingabeAktiv(e)) return null;
  return e.key.length === 1 ? e.key.toLowerCase() : null;
}

/**
 * "Notizen": the open notes as tabs, one of them as a whole page, or the overview of all notes.
 * As in entwuerfe/gesamt (UI-G-8): one sheet with the tabs on top; the folders (U) from the left
 * and the outline (L) from the right only on request, so little stands on screen at once.
 */
export function Notizen() {
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  const { leistenKlick, oeffneFach } = useNavigation();
  const { liste, faecher, fehler } = useNotizBestand();
  const { tabs, aktiv } = useNotizTabs();
  // The note just deleted: undo stands right there, without any question before it.
  const [weg, setWeg] = useState<{ id: string; titel: string } | null>(null);
  const [zurueckFehler, setZurueckFehler] = useState<string | null>(null);
  const [sicht, setSicht] = useState<Sicht>(() => (lies(SICHT_KEY) === "faecher" ? "faecher" : "ordner"));
  const [ordner, setOrdner] = useState(() => lies(ORDNER_KEY) === "1");
  const [gliederung, setGliederung] = useState(() => lies(GLIEDERUNG_KEY) === "1");

  function zeigeOrdner(an: boolean) {
    setOrdner(an);
    schreib(ORDNER_KEY, an ? "1" : "0");
  }
  function zeigeGliederung(an: boolean) {
    setGliederung(an);
    schreib(GLIEDERUNG_KEY, an ? "1" : "0");
  }
  const umschalten = useRef({ ordner: () => {}, gliederung: () => {} });
  umschalten.current = { ordner: () => zeigeOrdner(!ordner), gliederung: () => zeigeGliederung(!gliederung) };

  useEffect(() => {
    function onTaste(e: KeyboardEvent) {
      if (obersterDialog()) return;
      const k = buchstabe(e);
      if (k === "u") umschalten.current.ordner();
      else if (k === "l") umschalten.current.gliederung();
      else return;
      e.preventDefault();
    }
    window.addEventListener("keydown", onTaste);
    return () => window.removeEventListener("keydown", onTaste);
  }, []);
  const ersterKlick = useRef(leistenKlick);
  useEffect(() => {
    if (leistenKlick !== ersterKlick.current) notizTabs.uebersicht();
  }, [leistenKlick]);

  // A thought can land while the list is open; the bar that stored it sits outside this view.
  const gesammelt = useSyncExternalStore(gedanken.abonniere, () => gedanken.zustand().gesammelt);
  useEffect(() => {
    void notizBestand.laden();
  }, [gesammelt]);
  useEffect(() => {
    void notizBestand.ladeFaecher();
  }, []);

  // A tab of last time whose note the list knows is an ordinary tab: its way back is the overview.
  useEffect(() => {
    if (!liste) return;
    const da = new Set(liste.notizen.map((n) => n.id));
    notizTabs.bestaetige((id) => da.has(id));
  }, [liste]);

  function titelVon(id: string): string {
    const n = liste?.notizen.find((x) => x.id === id);
    return n ? n.titel || tr("Ohne Titel", "Untitled") : "…";
  }

  function waehleSicht(s: Sicht) {
    setSicht(s);
    schreib(SICHT_KEY, s);
  }

  async function anlegen(titel: string, ziel: NeuZiel) {
    const n = await notizSeiteAnlegen(titel, ziel.fach, ziel.thema ? [ziel.thema] : [], []);
    setWeg(null);
    notizTabs.oeffne(n.id);
    void notizBestand.laden();
  }

  async function wiederherstellen(id: string) {
    setWeg(null);
    setZurueckFehler(null);
    try {
      await notizWiederherstellen(id);
    } catch (e) {
      setZurueckFehler(String(e));
    }
    void notizBestand.laden();
  }

  function reiter(rechts: ReactNode) {
    return (
      <TabLeiste
        tabs={tabs}
        aktiv={aktiv}
        titelVon={titelVon}
        onWaehle={(id) => notizTabs.aktiviere(id)}
        onSchliesse={(id) => notizTabs.schliesse(id)}
        links={
          <button
            type="button"
            className="klein"
            aria-pressed={ordner}
            data-testid="notizen-ordner-knopf"
            onClick={() => zeigeOrdner(!ordner)}
          >
            {tr("Ordner", "Folders")} <kbd>U</kbd>
          </button>
        }
        aktionen={rechts}
      />
    );
  }

  const inhalt = aktiv ? (
    <Seite
      key={aktiv}
      id={aktiv}
      faecher={faecher}
      stillBeiFehlen={notizTabs.ausDemLetztenMal(aktiv)}
      // A tab of last time that cannot be shown closes; any other returns to the overview.
      onZurueck={() => (notizTabs.ausDemLetztenMal(aktiv) ? notizTabs.schliesse(aktiv) : notizTabs.uebersicht())}
      onOeffne={(id) => notizTabs.oeffne(id)}
      onGeloescht={(titel) => {
        setWeg({ id: aktiv, titel });
        notizTabs.schliesse(aktiv);
        notizTabs.uebersicht();
        void notizBestand.laden();
      }}
      onTitelGeaendert={() => void notizBestand.laden()}
      kopf={(rechts) => reiter(rechts)}
      gliederung={gliederung}
      onGliederung={() => zeigeGliederung(!gliederung)}
      onSuche={notizWechsler.oeffne}
    />
  ) : (
    <NotizenUebersicht
      liste={liste}
      faecher={faecher}
      sicht={sicht}
      onSicht={waehleSicht}
      onOeffne={(id) => notizTabs.oeffne(id)}
      onAnlegen={anlegen}
      onWiederherstellen={(id) => void wiederherstellen(id)}
    >
      {weg && (
        <p className="notiz-rueckgaengig klein" role="status" data-testid="notiz-rueckgaengig">
          <span>{tr(`„${weg.titel}“ liegt im Papierkorb.`, `"${weg.titel}" moved to Trash.`)}</span>
          <button className="verweis" onClick={() => void wiederherstellen(weg.id)}>
            {tr("Rückgängig", "Undo")}
          </button>
        </p>
      )}
      {(zurueckFehler ?? fehler) && (
        <p className="klein fehler" role="alert">
          {zurueckFehler ?? fehler}
        </p>
      )}
    </NotizenUebersicht>
  );

  return (
    <div className="notizen-flaeche" data-seite={aktiv ? "offen" : undefined} data-ordner={ordner ? "" : undefined}>
      {ordner && (
        <aside className="notizen-baum-spalte" aria-label={tr("Ordner", "Folders")} data-testid="notizen-ordner">
          <button type="button" className="notizen-zu klein" onClick={() => zeigeOrdner(false)}>
            {tr("Zurück zur Seite", "Back to page")} <kbd>U</kbd>
          </button>
          <NotizLeiste
            // Narrow, the folders lie over the page: an opened note should be seen.
            onZeige={() => window.matchMedia?.(SCHMAL).matches && zeigeOrdner(false)}
            onFachSeite={(fach) => oeffneFach({ fach })}
            onSuche={notizWechsler.oeffne}
          />
        </aside>
      )}
      <div className="notizen-inhalt">
        {aktiv ? (
          inhalt
        ) : (
          <div className="notiz-bogen">
            {reiter(null)}
            {inhalt}
          </div>
        )}
      </div>
    </div>
  );
}
