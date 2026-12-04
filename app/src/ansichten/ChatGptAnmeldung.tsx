import { useEffect, useState } from "react";
import { chatgptAbmelden, chatgptAnmelden, chatgptStand, type ChatGptStand } from "../api";
import { Zeile } from "../einstellungen/Zeile";

const AB: ChatGptStand = { angemeldet: false, email: null };

/** Sign-in and sign-out for the ChatGPT subscription ("Sign in with ChatGPT"). */
export function ChatGptAnmeldung() {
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
      <h2 id="h-chatgpt-abo">ChatGPT-Abo</h2>
      <Zeile name="Anmeldung" hilfe="Über „Sign in with ChatGPT“ im Browser. Gilt für alle ChatGPT-Abo-Verbindungen auf diesem Gerät.">
        {stand === null ? (
          <span className="gedaempft klein">Stand wird geprüft …</span>
        ) : (
          <span className="zeile-knoepfe">
            {stand.angemeldet === true && (
              <span className="status status-geloest">
                {stand.email ? `Angemeldet als ${stand.email}` : "Angemeldet"}
              </span>
            )}
            {stand.angemeldet === null && <span className="gedaempft klein">Anmeldung ungeprüft</span>}
            {stand.angemeldet !== true && (
              <button type="button" disabled={laeuft} onClick={() => void anmelden()}>
                Mit ChatGPT anmelden
              </button>
            )}
            {stand.angemeldet !== false && (
              <button type="button" disabled={laeuft} onClick={() => void abmelden()}>
                Abmelden
              </button>
            )}
            {laeuft && stand.angemeldet === false && <span className="gedaempft klein">Anmeldung im Browser …</span>}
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
