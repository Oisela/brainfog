import { useEffect, useRef, useState, type FormEvent } from "react";
import { geraetSetzen, type VaultSummary } from "../api";
import { Hilfe } from "../design/Hilfe";
import { useVault } from "../vault";
import { uebersetze, useAppSprache } from "./appSprache";

export interface GeraetApi {
  geraetSetzen: (name: string) => Promise<VaultSummary>;
}

const standardApi: GeraetApi = {
  geraetSetzen,
};

export function GeraetEinstellung({ api = standardApi }: { api?: GeraetApi }) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const { vault, setVault } = useVault();
  const [eingabe, setEingabe] = useState(vault.device ?? "");
  const [meldung, setMeldung] = useState<{ text: string; art: "fehler" | "erfolg" } | null>(null);
  const [laeuft, setLaeuft] = useState(false);
  const laeuftRef = useRef(false);
  const lebtRef = useRef(true);

  useEffect(() => {
    lebtRef.current = true;
    return () => {
      lebtRef.current = false;
    };
  }, []);

  useEffect(() => {
    setEingabe(vault.device ?? "");
  }, [vault.device]);

  const getrimmt = eingabe.trim();
  const aktuell = vault.device ?? "";
  const geaendert = getrimmt !== "" && getrimmt !== aktuell;
  const warnung =
    geaendert && vault.devices.includes(getrimmt)
      ? t(
          "Name kommt schon in Logs vor; nur übernehmen, wenn das dieses Gerät war",
          "Name already appears in logs; only use it if that was this device",
        )
      : null;

  async function speichere(e: FormEvent) {
    e.preventDefault();
    if (!geaendert || laeuftRef.current) return;
    laeuftRef.current = true;
    setLaeuft(true);
    setMeldung(null);
    try {
      const neu = await api.geraetSetzen(getrimmt);
      if (!lebtRef.current) return;
      setVault?.(neu);
      setMeldung({ text: t("Gerätename gespeichert.", "Device name saved."), art: "erfolg" });
    } catch (err) {
      if (lebtRef.current) {
        setMeldung({
          text:
            typeof err === "string"
              ? err
              : t("Fehler beim Speichern des Gerätenamens.", "Failed to save device name."),
          art: "fehler",
        });
      }
    } finally {
      laeuftRef.current = false;
      if (lebtRef.current) setLaeuft(false);
    }
  }

  const fehler = meldung?.art === "fehler";

  return (
    <>
      <form className="einstellung" onSubmit={(e) => void speichere(e)}>
        <div className="einstellung-text">
          <Hilfe
            name={t("Gerät", "Device")}
            text={t(
              "Name dieses Rechners in den Logs. Wird in Dateinamen verwendet (z. B. sitzungen/pc-2026-11.jsonl).",
              "Name of this computer in logs. Used in file names (e.g. sitzungen/pc-2026-11.jsonl).",
            )}
          >
            <label className="einstellung-name" htmlFor="geraetename-feld">
              {t("Gerät", "Device")}
            </label>
          </Hilfe>
        </div>
        <div className="einstellung-wert zeile-knoepfe">
          <input
            id="geraetename-feld"
            type="text"
            className="geraet-feld"
            value={eingabe}
            placeholder={t("z. B. pc, laptop", "e.g. pc, laptop")}
            autoComplete="off"
            spellCheck={false}
            disabled={laeuft}
            aria-invalid={fehler}
            aria-describedby="geraetename-meldung"
            onChange={(e) => {
              setEingabe(e.target.value);
              setMeldung(null);
            }}
          />
          <button type="submit" disabled={!geaendert || laeuft}>
            {t("Speichern", "Save")}
          </button>
        </div>
      </form>
      {meldung && (
        <p
          id="geraetename-meldung"
          className={`geraet-meldung ${meldung.art === "fehler" ? "fehler klein" : "gedaempft klein"}`}
          role={meldung.art === "fehler" ? "alert" : "status"}
        >
          {meldung.text}
        </p>
      )}
      {!meldung && warnung && (
        <p
          id="geraetename-meldung"
          className="geraet-meldung warnung klein"
          role="status"
        >
          {warnung}
        </p>
      )}
    </>
  );
}
