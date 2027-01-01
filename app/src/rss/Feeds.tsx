import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { RssArtikel } from "../../../typen/RssArtikel";
import type { RssStand } from "../../../typen/RssStand";
import type { RssZeile } from "../../../typen/RssZeile";
import { FilterLeerZustand, FilterLeiste } from "../design/FilterLeiste";
import { formatiereDatum, uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { useNavigation } from "../layout/navigation";
import { enthaelt, normalisiere } from "../lernen/liste";
import { Abonnieren, AbosVerwalten } from "./Abos";
import { Artikel, Fremdtext } from "./Artikel";
import { rssAktualisieren, rssArtikel, rssGelesenSetzen, rssStand } from "./befehle";
import "./rss.css";

type Filter = "alle" | "ungelesen";

/** "Feeds": the subscribed RSS and Atom feeds. Shows what is there, then fetches what is due. */
export function Feeds() {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const { geheZu } = useNavigation();
  const [stand, setStand] = useState<RssStand | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [holt, setHolt] = useState(false);
  const [feed, setFeed] = useState("");
  const [filter, setFilter] = useState<Filter>("alle");
  const [suche, setSuche] = useState("");
  const [offen, setOffen] = useState<RssArtikel | null>(null);
  const [verwalten, setVerwalten] = useState(false);
  const sucheRef = useRef<HTMLInputElement>(null);
  // Only the last click counts, and nothing after the view is gone.
  const klick = useRef(0);

  function zeigeFehler(e: unknown) {
    setFehler(String(e));
  }
  function hole(sofort: boolean) {
    setHolt(true);
    setFehler(null);
    return rssAktualisieren(sofort)
      .then(setStand, zeigeFehler)
      .finally(() => setHolt(false));
  }

  useEffect(() => {
    let aktiv = true;
    rssStand().then(
      (s) => {
        if (!aktiv) return;
        setStand(s);
        if (s.feeds.length > 0) void hole(false);
      },
      (e) => aktiv && zeigeFehler(e),
    );
    return () => {
      aktiv = false;
      klick.current = -1;
    };
  }, []);

  function oeffne(z: RssZeile) {
    const nr = ++klick.current;
    setFehler(null);
    rssArtikel(z.feed, z.id).then(
      (a) => {
        if (klick.current !== nr) return;
        setOffen(a);
        if (!z.gelesen) rssGelesenSetzen(z.feed, z.id, true).then(setStand, zeigeFehler);
      },
      (e) => klick.current === nr && zeigeFehler(e),
    );
  }

  const kopf = (rechts?: ReactNode) => (
    <header className="rss-kopf">
      <div className="rss-kopf-links">
        <button type="button" className="verweis" onClick={() => geheZu("gehirn")}>
          {t("Gehirn", "Brain")}
        </button>
        <span aria-hidden="true">/</span>
        <h1>Feeds</h1>
      </div>
      {rechts && <div className="rss-kopf-rechts">{rechts}</div>}
    </header>
  );
  const alarm = fehler && (
    <p className="fehler" role="alert">
      {fehler}
    </p>
  );

  if (!stand) {
    return (
      <section className="rss">
        {kopf()}
        <div className="rss-leer">
          {alarm ?? (
            <p className="gedaempft" role="status">
              {t("Feeds werden geladen …", "Loading feeds …")}
            </p>
          )}
        </div>
      </section>
    );
  }
  if (stand.feeds.length === 0) {
    return (
      <section className="rss">
        {kopf()}
        <div className="rss-leer">
          <p>
            {t(
              "Abonniere die Feeds von Blogs, Zeitschriften oder arXiv und lies sie hier in Ruhe. Was du behalten willst, übernimmst du als Notiz in dein Fach.",
              "Subscribe to feeds from blogs, journals or arXiv and read them here in peace. Save what you want to keep as a note in your subject.",
            )}
          </p>
          <Abonnieren stand={stand} onStand={setStand} />
        </div>
      </section>
    );
  }

  const gewaehlt = stand.feeds.find((f) => f.id === feed);
  const q = normalisiere(suche.trim());
  const imFeed = gewaehlt ? stand.artikel.filter((a) => a.feed === gewaehlt.id) : stand.artikel;
  const treffer = q ? imFeed.filter((a) => enthaelt(normalisiere(a.titel), q) || enthaelt(normalisiere(a.anriss), q)) : imFeed;
  const istOffen = (a: RssZeile) => a.id === offen?.id && a.feed === offen.feed;
  // The open article stays in the list although opening it made it read.
  const liste = filter === "ungelesen" ? treffer.filter((a) => !a.gelesen || istOffen(a)) : treffer;
  const ungelesen = treffer.filter((a) => !a.gelesen).length;
  const gestoert = stand.feeds.filter((f) => f.fehler);
  const name = new Map(stand.feeds.map((f) => [f.id, f.titel]));

  function pfeil(e: KeyboardEvent<HTMLUListElement>) {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const knoepfe = [...e.currentTarget.querySelectorAll("button")];
    const i = knoepfe.indexOf(document.activeElement as HTMLButtonElement);
    if (i < 0) return;
    e.preventDefault();
    knoepfe[i + (e.key === "ArrowDown" ? 1 : -1)]?.focus();
  }

  return (
    <section className="rss">
      {kopf(
        <>
          {holt && (
            <span className="klein gedaempft" role="status">
              {t("Wird abgerufen …", "Fetching …")}
            </span>
          )}
          <button type="button" disabled={holt} onClick={() => void hole(true)}>
            {t("Aktualisieren", "Refresh")}
          </button>
          <button type="button" onClick={() => setVerwalten(true)}>
            {t("Feeds verwalten", "Manage feeds")}
          </button>
        </>,
      )}
      <div className="rss-koerper">
        <div className="rss-spalte">
          <div className="rss-wahl">
            <select aria-label={t("Feed", "Feed")} value={gewaehlt?.id ?? ""} onChange={(e) => setFeed(e.target.value)}>
              <option value="">{t("Alle Feeds", "All feeds")}</option>
              {stand.feeds.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.ungelesen > 0 ? `${f.titel} (${f.ungelesen})` : f.titel}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={!imFeed.some((a) => !a.gelesen)}
              onClick={() => rssGelesenSetzen(gewaehlt?.id ?? null, null, true).then(setStand, zeigeFehler)}
            >
              {t("Alle gelesen", "Mark all read")}
            </button>
          </div>
          <FilterLeiste
            name="rss"
            optionen={[
              { wert: "alle", label: t("Alle", "All"), anzahl: treffer.length },
              { wert: "ungelesen", label: t("Ungelesen", "Unread"), anzahl: ungelesen },
            ]}
            wahl={filter}
            onWahl={setFilter}
            wahlLabel={t("Artikel filtern", "Filter articles")}
            suche={suche}
            onSuche={setSuche}
            sucheLabel={t("Artikel durchsuchen", "Search articles")}
            platzhalter={t("Suchen …", "Search …")}
            sucheRef={sucheRef}
          />
          {alarm}
          {gewaehlt?.fehler ? (
            <p className="klein fehler" role="status">
              {t("Letzter Abruf:", "Last fetch:")} {gewaehlt.fehler}
            </p>
          ) : (
            !gewaehlt &&
            gestoert.length > 0 && (
              <p className="klein gedaempft">
                {t("Nicht erreicht:", "Not reached:")} {gestoert.map((f) => f.titel).join(", ")}
              </p>
            )
          )}
          {liste.length > 0 ? (
            <ul className="rss-liste" aria-label={t("Artikel", "Articles")} onKeyDown={pfeil}>
              {liste.map((a) => (
                <li key={`${a.feed}/${a.id}`}>
                  <button type="button" aria-current={istOffen(a) || undefined} data-gelesen={a.gelesen} onClick={() => oeffne(a)}>
                    <span className="rss-titel">
                      {!a.gelesen && (
                        <>
                          <i className="rss-punkt" aria-hidden="true" />
                          <span className="unsichtbar">{t("Ungelesen:", "Unread:")} </span>
                        </>
                      )}
                      <Fremdtext text={a.titel} />
                    </span>
                    <small>
                      {[!gewaehlt && name.get(a.feed), a.datum && formatiereDatum(a.datum, { day: "numeric", month: "short", year: "numeric" }, sprache)]
                        .filter(Boolean)
                        .join(" · ")}
                    </small>
                  </button>
                </li>
              ))}
            </ul>
          ) : suche || filter !== "alle" ? (
            <FilterLeerZustand
              name="rss"
              was={t("Artikel", "articles")}
              suche={suche}
              filter={filter === "ungelesen" ? t("Ungelesen", "Unread") : undefined}
              onZuruecksetzen={() => {
                setFilter("alle");
                setSuche("");
                sucheRef.current?.focus();
              }}
            />
          ) : (
            <p className="gedaempft">{t("Hier ist noch kein Artikel.", "No articles here yet.")}</p>
          )}
        </div>
        {offen ? (
          <Artikel
            key={`${offen.feed}/${offen.id}`}
            artikel={offen}
            onArtikel={(a) => setOffen((alt) => (alt?.id === a.id ? a : alt))}
            onUngelesen={() => {
              rssGelesenSetzen(offen.feed, offen.id, false).then(setStand, zeigeFehler);
              setOffen(null);
            }}
          />
        ) : (
          <p className="rss-nichts gedaempft">{t("Wähl links einen Artikel.", "Choose an article on the left.")}</p>
        )}
      </div>
      {verwalten && <AbosVerwalten stand={stand} onStand={setStand} onZu={() => setVerwalten(false)} />}
    </section>
  );
}
