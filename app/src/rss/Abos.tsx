import { useState, type FormEvent, type ReactNode } from "react";
import type { RssStand } from "../../../typen/RssStand";
import { Dialog } from "../design/Dialog";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { rssAbbestellen, rssAbonnieren } from "./befehle";

interface Props {
  stand: RssStand;
  onStand: (stand: RssStand) => void;
}

/** Address field and the offered feeds, `children` between them; on the empty page and in the window. */
export function Abonnieren({ stand, onStand, children }: Props & { children?: ReactNode }) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const [adresse, setAdresse] = useState("");
  const [laeuft, setLaeuft] = useState<string | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);

  async function abonniere(ziel: string, eigene: boolean) {
    if (laeuft !== null) return;
    setLaeuft(ziel);
    setFehler(null);
    try {
      onStand(await rssAbonnieren(ziel));
      if (eigene) setAdresse("");
    } catch (e) {
      setFehler(String(e));
    } finally {
      setLaeuft(null);
    }
  }
  function absenden(e: FormEvent) {
    e.preventDefault();
    if (adresse.trim()) void abonniere(adresse.trim(), true);
  }

  return (
    <div className="rss-abonnieren">
      <form onSubmit={absenden}>
        <label htmlFor="rss-adresse">{t("Adresse des Feeds", "Feed address")}</label>
        <div className="rss-adresse">
          <input
            id="rss-adresse"
            type="text"
            inputMode="url"
            autoComplete="off"
            spellCheck={false}
            placeholder="https://…/feed.xml"
            value={adresse}
            onChange={(e) => setAdresse(e.target.value)}
          />
          <button type="submit" className="primaer" disabled={!adresse.trim() || laeuft !== null}>
            {t("Abonnieren", "Subscribe")}
          </button>
        </div>
      </form>
      {laeuft !== null && (
        <p className="klein gedaempft" role="status">
          {t("Feed wird abgerufen …", "Fetching feed …")}
        </p>
      )}
      {fehler && (
        <p className="fehler" role="alert">
          {fehler}
        </p>
      )}
      {children}
      {stand.vorschlaege.length > 0 && (
        <>
          <h3>{t("Aus deinen Nachrichten-Quellen", "From your news sources")}</h3>
          <ul className="rss-abos">
            {stand.vorschlaege.map((v) => (
              <li key={v.adresse}>
                <span className="rss-abo">
                  <b>{v.titel}</b>
                  <span className="klein gedaempft">{v.adresse}</span>
                </span>
                <button
                  type="button"
                  aria-label={t(`${v.titel} abonnieren`, `Subscribe to ${v.titel}`)}
                  disabled={laeuft !== null}
                  onClick={() => void abonniere(v.adresse, false)}
                >
                  {t("Abonnieren", "Subscribe")}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

/** Add and remove subscriptions. */
export function AbosVerwalten({ stand, onStand, onZu }: Props & { onZu: () => void }) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const [fehler, setFehler] = useState<string | null>(null);
  return (
    <Dialog className="rss-verwalten" aria-labelledby="rss-verwalten-titel" onSchliessen={onZu} portal>
      <header className="ansicht-kopf">
        <h2 id="rss-verwalten-titel">{t("Feeds verwalten", "Manage feeds")}</h2>
        <button type="button" onClick={onZu}>
          {t("Schließen", "Close")}
        </button>
      </header>
      <Abonnieren stand={stand} onStand={onStand}>
        {fehler && (
          <p className="fehler" role="alert">
            {fehler}
          </p>
        )}
        {stand.feeds.length > 0 && (
          <>
            <h3>{t("Abonniert", "Subscribed")}</h3>
            <ul className="rss-abos">
              {stand.feeds.map((f) => (
                <li key={f.id}>
                  <span className="rss-abo">
                    <b>{f.titel}</b>
                    <span className="klein gedaempft">{f.adresse}</span>
                    {f.fehler && (
                      <span className="klein fehler">
                        {t("Letzter Abruf:", "Last fetch:")} {f.fehler}
                      </span>
                    )}
                  </span>
                  <button
                    type="button"
                    aria-label={t(`${f.titel} abbestellen`, `Unsubscribe from ${f.titel}`)}
                    onClick={() => {
                      setFehler(null);
                      rssAbbestellen(f.id).then(onStand, (e) => setFehler(String(e)));
                    }}
                  >
                    {t("Abbestellen", "Unsubscribe")}
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </Abonnieren>
    </Dialog>
  );
}
