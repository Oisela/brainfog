import { useEffect, useState } from "react";
import { chatgptAbmelden, chatgptAnmelden, chatgptStand, type ChatGptStand } from "../api";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { Zeile } from "../einstellungen/Zeile";

const AB: ChatGptStand = { angemeldet: false, email: null };

/** Sign-in and sign-out for the ChatGPT subscription ("Sign in with ChatGPT"). */
export function ChatGptAnmeldung() {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const [stand, setStand] = useState<ChatGptStand | null>(null);
  const [laeuft, setLaeuft] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);

  useEffect(() => {
    let aktiv = true;
    chatgptStand().then(
      (s) => aktiv && setStand(s),
      (e) => {
        if (aktiv) {
          setStand(AB);
          setFehler(String(e));
        }
      },
    );
    return () => {
      aktiv = false;
    };
  }, []);

  async function anmelden() {
    setLaeuft(true);
    setFehler(null);
    try {
      setStand(await chatgptAnmelden());
    } catch (e) {
      setFehler(String(e));
    } finally {
      setLaeuft(false);
    }
  }

  async function abmelden() {
    setLaeuft(true);
    setFehler(null);
    try {
      await chatgptAbmelden();
      setStand(AB);
    } catch (e) {
      setFehler(String(e));
    } finally {
      setLaeuft(false);
    }
  }

  return (
    <section id="e-chatgpt-abo" aria-labelledby="h-chatgpt-abo">
      <h2 id="h-chatgpt-abo">{t("ChatGPT-Abo", "ChatGPT Subscription")}</h2>
      <Zeile
        name={t("Anmeldung", "Sign-in")}
        hilfe={t(
          "Über „Sign in with ChatGPT“ im Browser. Gilt für alle ChatGPT-Abo-Verbindungen auf diesem Gerät.",
          'Via "Sign in with ChatGPT" in the browser. Applies to all ChatGPT subscription connections on this device.',
        )}
      >
        {stand === null ? (
          <span className="gedaempft klein">{t("Stand wird geprüft …", "Checking status …")}</span>
        ) : (
          <span className="zeile-knoepfe">
            {stand.angemeldet === true && (
              <span className="status status-geloest">
                {stand.email
                  ? t(`Angemeldet als ${stand.email}`, `Signed in as ${stand.email}`)
                  : t("Angemeldet", "Signed in")}
              </span>
            )}
            {stand.angemeldet === null && (
              <span className="gedaempft klein">{t("Anmeldung ungeprüft", "Sign-in not checked")}</span>
            )}
            {stand.angemeldet !== true && (
              <button type="button" disabled={laeuft} onClick={() => void anmelden()}>
                {t("Mit ChatGPT anmelden", "Sign in with ChatGPT")}
              </button>
            )}
            {stand.angemeldet !== false && (
              <button type="button" disabled={laeuft} onClick={() => void abmelden()}>
                {t("Abmelden", "Sign out")}
              </button>
            )}
            {laeuft && stand.angemeldet === false && (
              <span className="gedaempft klein">{t("Anmeldung im Browser …", "Signing in via browser …")}</span>
            )}
          </span>
        )}
      </Zeile>
      {fehler && (
        <p className="fehler klein" role="alert">
          {fehler}
        </p>
      )}
    </section>
  );
}
