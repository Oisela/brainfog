import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import {
  notizSeiteAnlegen,
  notizVerschieben,
  notizVerschiebenZurueck,
  ordnerAlsBereich,
  ordnerAnlegen,
  ordnerBereichZurueck,
  ordnerFachSetzen,
  ordnerFuerFach,
  ordnerUmbenennen,
  type NotizVerschoben,
  type NotizZeile,
} from "../api";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { gedanken } from "../sprache/gedanke";
import { ablageVon, baue, fachVonZiel, ziele } from "./baum";
import { notizBestand, useNotizBestand } from "./bestand";
import { gliedere } from "./liste";
import { NotizBaum } from "./NotizBaum";
import { notizTabs, useNotizTabs } from "./tabs";

/** A move that can still be taken back. */
interface Gezogen extends NotizVerschoben {
  titel: string;
  /** Where it went, in words. */
  wohin: string;
}

/** A folder just made a field; undo takes both steps back. */
interface Bereich {
  pfad: string;
  fach: string;
  titel: string;
}

interface Props {
  /** Shows the view "Notizen", where an opened note appears. */
  onZeige: () => void;
  onFachSeite: (fach: string) => void;
  onSuche?: () => void;
}

/** The folder on disk for `ablage`: the folder of a subject that is only shown is made now. */
export async function echteAblage(ablage: string): Promise<string> {
  const fach = fachVonZiel(ablage);
  if (fach === null) return ablage;
  return (await ordnerFuerFach(fach)).pfad;
}

/**
 * The tree of notes with everything it does: under "Notizen" in the sidebar, or in the view when
 * the sidebar shows only symbols. Whatever the tree does, the file system answers, the list
 * follows, and a refusal is said.
 */
export function NotizLeiste({ onZeige, onFachSeite, onSuche }: Props) {
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  const { liste, faecher, fehler } = useNotizBestand();
  const { aktiv } = useNotizTabs();
  const [gezogen, setGezogen] = useState<Gezogen | null>(null);
  const [bereich, setBereich] = useState<Bereich | null>(null);
  const [baumFehler, setBaumFehler] = useState<string | null>(null);
  // A thought can land at any time; the bar that stored it sits elsewhere.
  const gesammelt = useSyncExternalStore(gedanken.abonniere, () => gedanken.zustand().gesammelt);
  useEffect(() => {
    void notizBestand.laden();
  }, [gesammelt]);
  useEffect(() => {
    void notizBestand.ladeFaecher();
  }, []);

  const wurzel = useMemo(() => (liste ? baue(liste, faecher) : null), [liste, faecher]);
  const gedankenListe = useMemo(() => (liste ? gliedere(liste.notizen, []).gedanken : []), [liste]);

  async function imBaum(tue: () => Promise<unknown>) {
    setBaumFehler(null);
    try {
      await tue();
    } catch (e) {
      setBaumFehler(String(e));
    }
    await notizBestand.laden();
  }

  function ordnerName(ablage: string): string {
    if (ablage === "") return tr("Notizen", "Notes");
    return (wurzel ? ziele(wurzel) : []).find((o) => o.pfad === ablage)?.titel ?? ablage;
  }

  function oeffne(id: string, neu: boolean) {
    notizTabs.oeffne(id, neu);
    onZeige();
  }

  function verschieben(n: NotizZeile, ablage: string) {
    if (ablageVon(n.pfad) === ablage) return;
    setBereich(null);
    void imBaum(async () => {
      const wohin = ordnerName(ablage);
      const ziel = await echteAblage(ablage);
      if (ablageVon(n.pfad) === ziel) return;
      const m = await notizVerschieben(n.id, ziel);
      setGezogen({ ...m, titel: n.titel || tr("Ohne Titel", "Untitled"), wohin });
    });
  }

  function zurueck(g: Gezogen) {
    setGezogen(null);
    void imBaum(() => notizVerschiebenZurueck(g.id, g.von, g.fach));
  }

  function neueNotiz(ablage: string) {
    void imBaum(async () => {
      const ziel = await echteAblage(ablage);
      const n = await notizSeiteAnlegen("Ohne Titel", null, [], [], ziel);
      oeffne(n.id, false);
    });
  }

  /** Turns an existing folder into a field (Bereich, subject without an exam) in one step. */
  function alsBereich(pfad: string) {
    setGezogen(null);
    void imBaum(async () => {
      const o = await ordnerAlsBereich(pfad);
      if (o.fach) {
        setBereich({ pfad: o.pfad, fach: o.fach, titel: o.titel });
        await notizBestand.ladeFaecher();
      }
    });
  }

  function bereichZurueck(b: Bereich) {
    setBereich(null);
    void imBaum(async () => {
      await ordnerBereichZurueck(b.pfad, b.fach);
      await notizBestand.ladeFaecher();
    });
  }

  const fachName = (id: string) => {
    const f = faecher.find((x) => x.id === id);
    return f ? (f.kurz ?? f.titel) : tr("dem Fach", "the subject");
  };

  if (!wurzel) {
    return (
      <p className="klein gedaempft notiz-baum-leer" role={fehler ? "alert" : undefined}>
        {fehler ?? tr("Notizen werden gelesen …", "Loading notes …")}
      </p>
    );
  }

  return (
    <NotizBaum
      wurzel={wurzel}
      gedanken={gedankenListe}
      faecher={faecher}
      offen={aktiv}
      onOeffne={oeffne}
      onVerschieben={verschieben}
      onNeueNotiz={neueNotiz}
      onNeuerOrdner={(pfad) => void imBaum(() => ordnerAnlegen(pfad))}
      onUmbenennen={(pfad, name) => void imBaum(() => ordnerUmbenennen(pfad, name))}
      onOrdnerFach={(pfad, fach) => void imBaum(() => ordnerFachSetzen(pfad, fach))}
      onAlsBereich={alsBereich}
      onFachSeite={onFachSeite}
      onSuche={onSuche}
    >
      {gezogen && (
        <p className="notiz-rueckgaengig klein" role="status" data-testid="notiz-gezogen">
          <span>
            {sprache === "en"
              ? `"${gezogen.titel}" is now in ${gezogen.wohin}${gezogen.fach ? ` and belongs to ${fachName(gezogen.fach)}` : ""}.`
              : `„${gezogen.titel}“ liegt jetzt in ${gezogen.wohin}${gezogen.fach ? ` und gehört zu ${fachName(gezogen.fach)}` : ""}.`}
          </span>
          <button className="verweis" onClick={() => zurueck(gezogen)}>
            {tr("Rückgängig", "Undo")}
          </button>
        </p>
      )}
      {bereich && (
        <p className="notiz-rueckgaengig klein" role="status" data-testid="notiz-bereich">
          <span>{tr(`„${bereich.titel}“ ist jetzt ein Bereich.`, `"${bereich.titel}" is now an area.`)}</span>
          <button className="verweis" onClick={() => bereichZurueck(bereich)}>
            {tr("Rückgängig", "Undo")}
          </button>
        </p>
      )}
      {baumFehler && (
        <p className="klein fehler" role="alert">
          {baumFehler}
        </p>
      )}
    </NotizBaum>
  );
}
