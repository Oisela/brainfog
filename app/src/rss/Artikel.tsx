import { useEffect, useRef, useState } from "react";
import type { RssArtikel } from "../../../typen/RssArtikel";
import { faecherUebersicht } from "../api";
import { formatiereDatum, uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { lies, schreib } from "../einstellungen/speicher";
import { useNotizNavigation } from "../layout/navigation";
import { linkOeffnen } from "../link/oeffnen";
import { Formeltext } from "../markdown/Formeltext";
import { rssUebernehmen, rssVolltext } from "./befehle";

const FACH_KEY = "lern.rss.fach";

/** Foreign text: only React text, and formulas through KaTeX, which trusts nothing here. */
export function Fremdtext({ text }: { text: string }) {
  return <Formeltext text={text.replace(/\\[()]/g, "$")} vertrauen="keins" />;
}

/** One article to read, with the ways out of it: whole text, original, note. */
export function Artikel({
  artikel,
  onArtikel,
  onUngelesen,
}: {
  artikel: RssArtikel;
  onArtikel: (artikel: RssArtikel) => void;
  onUngelesen: () => void;
}) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const { oeffneNotiz } = useNotizNavigation();
  const [faecher, setFaecher] = useState<{ id: string; titel: string }[]>([]);
  const [fach, setFach] = useState(() => lies(FACH_KEY) ?? "");
  const [laeuft, setLaeuft] = useState<"volltext" | "notiz" | null>(null);
  const [meldung, setMeldung] = useState<string | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const titel = useRef<HTMLHeadingElement>(null);
  const flaeche = useRef<HTMLElement>(null);

  useEffect(() => {
    faecherUebersicht().then(
      (u) => setFaecher(u.faecher.map((f) => ({ id: f.id, titel: f.kurz ?? f.titel }))),
      () => undefined,
    );
  }, []);
  // A subject that is gone must not take the note.
  const ziel = faecher.some((f) => f.id === fach) ? fach : "";

  async function tu(was: "volltext" | "notiz", arbeit: () => Promise<void>) {
    setLaeuft(was);
    setFehler(null);
    setMeldung(null);
    try {
      await arbeit();
    } catch (e) {
      setFehler(String(e));
    } finally {
      setLaeuft(null);
    }
  }
  const uebernimm = () =>
    tu("notiz", async () => {
      const { notiz, neu } = await rssUebernehmen(artikel.feed, artikel.id, ziel || null);
      onArtikel({ ...artikel, notiz });
      setMeldung(
        neu
          ? t("Als Notiz übernommen.", "Saved as a note.")
          : t("Diesen Artikel hattest du schon übernommen.", "You had already saved this article."),
      );
      // The button that was clicked disappears.
      titel.current?.focus();
    });
  const ladeGanz = () =>
    tu("volltext", async () => {
      onArtikel(await rssVolltext(artikel.feed, artikel.id));
      titel.current?.focus();
      if (flaeche.current) flaeche.current.scrollTop = 0;
    });

  const link = artikel.link;
  return (
    <article className="rss-artikel" ref={flaeche} aria-labelledby="rss-artikel-titel" aria-busy={laeuft !== null}>
      <h2 id="rss-artikel-titel" ref={titel} tabIndex={-1}>
        <Fremdtext text={artikel.titel} />
      </h2>
      <p className="klein gedaempft">
        {[
          artikel.feed_titel,
          artikel.autor,
          artikel.datum && formatiereDatum(artikel.datum, { day: "numeric", month: "long", year: "numeric" }, sprache),
        ]
          .filter(Boolean)
          .join(" · ")}
      </p>
      <div className="rss-aktionen">
        {artikel.notiz ? (
          <button type="button" className="primaer" onClick={() => oeffneNotiz(artikel.notiz!)}>
            {t("Notiz öffnen", "Open note")}
          </button>
        ) : (
          <>
            <select
              aria-label={t("Fach der Notiz", "Subject of the note")}
              value={ziel}
              onChange={(e) => {
                setFach(e.target.value);
                schreib(FACH_KEY, e.target.value);
              }}
            >
              <option value="">{t("Ohne Fach", "No subject")}</option>
              {faecher.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.titel}
                </option>
              ))}
            </select>
            <button type="button" className="primaer" disabled={laeuft !== null} onClick={() => void uebernimm()}>
              {t("Als Notiz übernehmen", "Save as note")}
            </button>
          </>
        )}
        {link && !artikel.volltext && (
          <button type="button" disabled={laeuft !== null} onClick={() => void ladeGanz()}>
            {t("Ganzen Artikel laden", "Load full article")}
          </button>
        )}
        {link && (
          <button type="button" onClick={() => void linkOeffnen(link).catch((e: Error) => setFehler(e.message))}>
            {t("Original öffnen", "Open original")}
          </button>
        )}
        <button type="button" onClick={onUngelesen}>
          {t("Als ungelesen markieren", "Mark as unread")}
        </button>
      </div>
      {laeuft === "volltext" && (
        <p className="gedaempft" role="status">
          {t("Artikel wird geladen …", "Loading article …")}
        </p>
      )}
      {meldung && <p role="status">{meldung}</p>}
      {fehler && (
        <p className="fehler" role="alert">
          {fehler}
        </p>
      )}
      <div className="rss-text">
        {artikel.absaetze.length === 0 && (
          <p className="gedaempft">
            {link
              ? t("Der Feed schickt hier nur die Überschrift. Lade den ganzen Artikel oder öffne das Original.", "The feed only sends the headline here. Load the full article or open the original.")
              : t("Der Feed schickt hier nur die Überschrift.", "The feed only sends the headline here.")}
          </p>
        )}
        {artikel.absaetze.map((a, i) =>
          a.art === "ueberschrift" ? (
            <h3 key={i}>
              <Fremdtext text={a.text} />
            </h3>
          ) : (
            <p key={i}>
              <Fremdtext text={a.text} />
            </p>
          ),
        )}
      </div>
    </article>
  );
}
