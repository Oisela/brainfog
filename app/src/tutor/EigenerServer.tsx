import { useState } from "react";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { adresseVon, EIGENER_SERVER_KONTO, type Verbindung, type VerbindungenApi } from "./verbindungen";

/**
 * Address, optional key and models of the learner's own server, for a new connection and for a
 * stored one. Nothing counts before "Verbindung prüfen" reached the server: only it names the models.
 */
export function EigenerServerFelder({
  idPrefix,
  v,
  gespeichert = false,
  offen = false,
  api,
  onGeprueft,
  onModelle,
  onUngeprueft,
  onKeyEntfernen,
}: {
  idPrefix: string;
  v: Verbindung;
  /** The connection is stored: an empty key field then means the key of the keychain. */
  gespeichert?: boolean;
  /** The stored address is plain `http` outside the home network. */
  offen?: boolean;
  api: VerbindungenApi;
  /** The connection with address and models, and a newly typed key; resolves to an error or null. */
  onGeprueft: (v: Verbindung, key: string) => Promise<string | null> | void;
  onModelle: (modelle: Verbindung["modelle"]) => void;
  /** Address or key changed since the last check. */
  onUngeprueft?: () => void;
  onKeyEntfernen?: () => void;
}) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const [adresse, setAdresse] = useState(adresseVon(v));
  const [key, setKey] = useState("");
  const [laeuft, setLaeuft] = useState(false);
  const [ergebnis, setErgebnis] = useState<{ text: string; gut: boolean } | null>(null);
  const [befundOffen, setBefundOffen] = useState(offen);

  async function pruefe() {
    if (laeuft || !adresse.trim()) return;
    setLaeuft(true);
    setErgebnis(null);
    try {
      const b = await api.serverPruefen(adresse.trim(), key.trim() || null, gespeichert ? v.id : null);
      const gleich = b.adresse === adresseVon(v);
      // On another server the old choice means nothing; on the same one a missing model stays
      // visible as missing instead of being swapped silently.
      const modell = (alt: string) => (alt && (gleich || b.modelle.includes(alt)) ? alt : b.modelle[0]);
      const schluessel = key.trim() ? `${EIGENER_SERVER_KONTO}-${v.id}` : gespeichert && gleich ? v.schluessel : undefined;
      const fehler = await onGeprueft(
        {
          ...v,
          adresse: b.adresse,
          schluessel,
          modelle: {
            ...v.modelle,
            normal: modell(v.modelle.normal),
            schnell: modell(v.modelle.schnell),
            auswahl: b.modelle,
          },
        },
        key.trim(),
      );
      if (fehler) {
        setErgebnis({ text: fehler, gut: false });
        return;
      }
      setAdresse(b.adresse);
      if (gespeichert) setKey("");
      setBefundOffen(b.offen);
      const n = b.modelle.length;
      setErgebnis({
        text: t(`Erreicht, ${n} ${n === 1 ? "Modell" : "Modelle"} gefunden`, `Reached, ${n} ${n === 1 ? "model" : "models"} found`),
        gut: true,
      });
    } catch (e) {
      setErgebnis({ text: String(e), gut: false });
    } finally {
      setLaeuft(false);
    }
  }

  const beiEnter = (e: React.KeyboardEvent) => {
    if (e.key !== "Enter") return;
    // Inside the form of a new connection Enter would create it unchecked.
    e.preventDefault();
    void pruefe();
  };
  const geaendert = () => {
    setErgebnis(null);
    onUngeprueft?.();
  };
  const auswahl = v.modelle.auswahl ?? [];

  return (
    <>
      <label htmlFor={`${idPrefix}-adresse`}>{t("Adresse", "Address")}</label>
      <input
        id={`${idPrefix}-adresse`}
        type="url"
        className="mono"
        autoComplete="off"
        spellCheck={false}
        placeholder="http://localhost:11434"
        value={adresse}
        disabled={laeuft}
        onChange={(e) => {
          setAdresse(e.target.value);
          geaendert();
        }}
        onKeyDown={beiEnter}
      />
      <label htmlFor={`${idPrefix}-key`}>{t("Schlüssel (optional)", "Key (optional)")}</label>
      <div className="vdetail-wert">
        <input
          id={`${idPrefix}-key`}
          className="key-feld"
          type="password"
          autoComplete="off"
          spellCheck={false}
          placeholder={
            gespeichert && v.schluessel
              ? t("liegt im Schlüsselbund, wird nie angezeigt", "stored in keychain, never shown")
              : t("nur wenn dein Server einen verlangt", "only if your server asks for one")
          }
          value={key}
          disabled={laeuft}
          onChange={(e) => {
            setKey(e.target.value);
            geaendert();
          }}
          onKeyDown={beiEnter}
        />
        {gespeichert && v.schluessel && onKeyEntfernen && (
          <button type="button" disabled={laeuft} onClick={onKeyEntfernen}>
            {t("Entfernen", "Remove")}
          </button>
        )}
      </div>
      <span className="vdetail-etikett">{t("Server", "Server")}</span>
      <span className="vdetail-wert">
        <button type="button" disabled={laeuft || !adresse.trim()} onClick={() => void pruefe()}>
          {t("Verbindung prüfen", "Check connection")}
        </button>
        {laeuft && <span className="gedaempft klein">{t("Wird geprüft …", "Checking …")}</span>}
        {ergebnis && (
          <span className={ergebnis.gut ? "status status-geloest" : "fehler klein"} role="status">
            {ergebnis.text}
          </span>
        )}
      </span>
      {befundOffen && (
        <p className="voll fehler klein" role="alert">
          {t(
            "Unverschlüsselt: Diese Adresse liegt außerhalb deines Heimnetzes und nutzt http. Alles, was du dem Tutor schreibst, lässt sich auf dem Weg dorthin mitlesen. Nimm besser https oder ein VPN.",
            "Unencrypted: this address is outside your home network and uses http. Everything you write to the tutor can be read on the way there. Better use https or a VPN.",
          )}
        </p>
      )}
      {v.modelle.normal &&
        (["normal", "schnell"] as const).map((zweck) => (
          <ServerModell
            key={zweck}
            id={`${idPrefix}-${zweck}`}
            label={zweck === "normal" ? t("Modell normal", "Standard model") : t("Modell schnell", "Fast model")}
            fehlt={t("nicht mehr auf dem Server", "no longer on the server")}
            auswahl={auswahl}
            wert={v.modelle[zweck]}
            onWahl={(m) => onModelle({ ...v.modelle, [zweck]: m })}
          />
        ))}
      <p className="voll gedaempft klein">
        {t(
          "Ollama, LM Studio, llama.cpp oder vLLM, auf diesem Rechner oder in deinem Netz. Nimm ein Modell, das Werkzeuge („tools“) unterstützt, und gib ihm viel Kontext, bei Ollama etwa mit OLLAMA_CONTEXT_LENGTH=32768. Die Denkstufe wirkt hier nicht. Fällt der Server aus, wechselt der Tutor nicht zu einem anderen Anbieter.",
          "Ollama, LM Studio, llama.cpp, or vLLM, on this computer or in your network. Pick a model that supports tools and give it a large context, in Ollama for example with OLLAMA_CONTEXT_LENGTH=32768. The reasoning level has no effect here. If the server is down, the tutor does not switch to another provider.",
        )}
      </p>
    </>
  );
}

function ServerModell({
  id,
  label,
  fehlt,
  auswahl,
  wert,
  onWahl,
}: {
  id: string;
  label: string;
  fehlt: string;
  auswahl: string[];
  wert: string;
  onWahl: (m: string) => void;
}) {
  return (
    <>
      <label htmlFor={id}>{label}</label>
      <select id={id} value={wert} onChange={(e) => onWahl(e.target.value)}>
        {!auswahl.includes(wert) && <option value={wert}>{`${wert} (${fehlt})`}</option>}
        {auswahl.map((m) => (
          <option key={m} value={m}>
            {m}
          </option>
        ))}
      </select>
    </>
  );
}
