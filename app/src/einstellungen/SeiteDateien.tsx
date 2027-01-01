import { useCallback, useEffect, useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import type { DateiVault } from "../../../typen/DateiVault";
import { Hilfe } from "../design/Hilfe";
import { Schalter } from "../design/Schalter";
import { DATEIEN_GEAENDERT, type Baum } from "../explorer/api";
import { artenFuer } from "../explorer/abgleich";
import { textAbgleich } from "../pdfquellen/abgleich";
import { PdfOrdner } from "../pdfquellen/PdfOrdner";
import { detectPlatform, type Platform } from "../update/release";
import { uebersetze, useAppSprache } from "./appSprache";
import {
  einstellungenDateienApi,
  schalterFuer,
  type EinordnenVorschlag,
  type EinstellungenDateienApi,
  type OrdnerSchalter,
} from "./dateien";
import { GespeichertMarke, useGespeichert } from "./gespeichert";
import { fehlerText, ohneVerbatim } from "./meldungen";
import { Zeile } from "./Zeile";

const geaendert = () => window.dispatchEvent(new Event(DATEIEN_GEAENDERT));
const LINUX_DRIVE_STANDARD = ["systemctl", "--user", "start", "rclone-gdrive-bisync.service"];
const istLinuxDriveStandard = (b: readonly string[]) =>
  b.length === LINUX_DRIVE_STANDARD.length && b.every((t, i) => t === LINUX_DRIVE_STANDARD[i]);

/**
 * Settings › Dateien: the Datei-Vaults, the four switches of each folder and "Ordner einordnen
 * lassen". The PDF folders went into the vaults; their text reading is shown below.
 */
export function SeiteDateien({
  api = einstellungenDateienApi,
  os = detectPlatform(typeof navigator !== "undefined" ? navigator.userAgent : ""),
}: {
  api?: EinstellungenDateienApi;
  os?: Platform;
}) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const [vaults, setVaults] = useState<DateiVault[] | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [laeuft, setLaeuft] = useState(false);
  // Removing goes from the shared log, so on every device: that takes a second click, as in the first start.
  const [frage, setFrage] = useState<string | null>(null);
  const ladeSeqRef = useRef(0);
  const laeuftRef = useRef(false);
  const lebtRef = useRef(true);
  useEffect(() => {
    lebtRef.current = true;
    return () => {
      lebtRef.current = false;
    };
  }, []);
  const laden = useCallback(() => {
    const seq = ++ladeSeqRef.current;
    return api.vaults().then(
      (v) => {
        if (lebtRef.current && seq === ladeSeqRef.current) setVaults(v);
      },
      (e) => {
        if (lebtRef.current && seq === ladeSeqRef.current) setFehler(fehlerText(e));
      },
    );
  }, [api]);
  useEffect(() => void laden(), [laden]);

  async function machen(f: () => Promise<unknown>) {
    if (laeuftRef.current) return;
    laeuftRef.current = true;
    setLaeuft(true);
    setFehler(null);
    try {
      await f();
      geaendert();
    } catch (e) {
      if (lebtRef.current) setFehler(fehlerText(e, sprache));
    } finally {
      laeuftRef.current = false;
      if (lebtRef.current) {
        setLaeuft(false);
        await laden();
      }
    }
  }

  async function hinzufuegen() {
    if (laeuftRef.current) return;
    laeuftRef.current = true;
    setLaeuft(true);
    setFehler(null);
    try {
      const pfad = await open({ directory: true, title: t("Ordner als Vault wählen", "Choose folder as vault") });
      if (typeof pfad === "string") {
        const e = await api.einrichten(pfad);
        await api.einlesen(e.id);
        void textAbgleich.starte();
        geaendert();
        if (lebtRef.current) await laden();
      }
    } catch (e) {
      if (lebtRef.current) setFehler(fehlerText(e, sprache));
    } finally {
      laeuftRef.current = false;
      if (lebtRef.current) setLaeuft(false);
    }
  }

  return (
    <>
      <section id="e-vaults" aria-labelledby="h-vaults">
        <h2 id="h-vaults">
          <Hilfe
            name={t("Vaults", "Vaults")}
            text={t(
              "Ordner, in denen die App arbeitet, z. B. dein Uni-Ordner in Google Drive. Die Dateien bleiben, wo sie sind. Entfernen löscht nichts, weder Dateien noch was die App über sie weiß.",
              "Folders the app works in, e.g. your university folder in Google Drive. Files stay where they are. Removing deletes nothing — neither files nor what the app knows about them.",
            )}
          >
            {t("Vaults", "Vaults")}
          </Hilfe>
        </h2>
        <Zeile
          name={t("Ordner", "Folders")}
          hilfe={t("Jeder gewählte Ordner mit allen Unterordnern.", "Every chosen folder with all subfolders.")}
        >
          <button type="button" disabled={laeuft} onClick={() => void hinzufuegen()}>
            {t("Ordner hinzufügen", "Add folder")}
          </button>
        </Zeile>
        {vaults?.length === 0 && <p className="gedaempft klein">{t("Noch kein Vault gewählt.", "No vault chosen yet.")}</p>}
        {vaults && vaults.length > 0 && (
          <ul className="pdf-ordner-liste">
            {vaults.map((v) => (
              <li key={v.id}>
                <b>{v.name}</b>{" "}
                <span className="mono pfad">
                  {v.pfad ? ohneVerbatim(v.pfad) : t("auf diesem Gerät nicht eingerichtet", "not set up on this device")}
                </span>{" "}
                {frage === v.id ? (
                  <>
                    <span className="klein">
                      {t(
                        "Es wird nichts gelöscht, weder Dateien noch was die App über sie weiß.",
                        "Nothing is deleted — neither files nor what the app knows about them.",
                      )}
                    </span>{" "}
                    <button
                      type="button"
                      disabled={laeuft}
                      onClick={() => {
                        setFrage(null);
                        void machen(() => api.entfernen(v.id));
                      }}
                    >
                      {t("Auf allen Geräten entfernen", "Remove on all devices")}
                    </button>{" "}
                    <button type="button" disabled={laeuft} onClick={() => setFrage(null)}>
                      {t("Behalten", "Keep")}
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    disabled={laeuft}
                    aria-label={t(`${v.name} entfernen`, `Remove ${v.name}`)}
                    title={t(`${v.name} entfernen`, `Remove ${v.name}`)}
                    onClick={() => setFrage(v.id)}
                  >
                    {t("Entfernen", "Remove")}
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
        {fehler && (
          <p className="fehler klein" role="alert">
            {fehler}
          </p>
        )}
        <DriveBefehl api={api} os={os} />
      </section>
      {vaults
        ?.filter((v) => v.pfad)
        .map((v) => (
          <VaultOrdner key={v.id} vault={v} api={api} />
        ))}
      <PdfOrdner />
    </>
  );
}

/** The command that syncs Google Drive before the memory; stored when the field is left. */
function DriveBefehl({ api, os }: { api: EinstellungenDateienApi; os: Platform }) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const istWindows = os === "windows";
  const [text, setText] = useState<string | null>(null);
  // Track the last loaded/saved emptiness separately so clearing an explicit command does not lock the field mid-edit.
  const [gespeichertLeer, setGespeichertLeer] = useState(true);
  const [fehler, setFehler] = useState<string | null>(null);
  const { melde } = useGespeichert();
  const speicherSeqRef = useRef(0);
  const lebtRef = useRef(true);
  useEffect(() => {
    lebtRef.current = true;
    let aktiv = true;
    api.driveBefehl().then(
      (b) => {
        if (!aktiv) return;
        const bereinigt = istWindows && istLinuxDriveStandard(b) ? [] : b;
        setGespeichertLeer(bereinigt.length === 0);
        setText(bereinigt.join(" "));
      },
      (e) => aktiv && setFehler(fehlerText(e)),
    );
    return () => {
      aktiv = false;
      lebtRef.current = false;
    };
  }, [api, istWindows]);

  const deaktiviert = text === null || (istWindows && gespeichertLeer);

  async function speichere() {
    if (deaktiviert || text === null) return;
    const seq = ++speicherSeqRef.current;
    setFehler(null);
    try {
      // shortcut: split at spaces, so an argument cannot contain one; upgrade if a real command needs it.
      const teile = text.split(/\s+/).filter(Boolean);
      await api.driveBefehlSetzen(teile);
      if (!lebtRef.current || seq !== speicherSeqRef.current) return;
      setGespeichertLeer(teile.length === 0);
      melde("drive-befehl");
    } catch (e) {
      if (lebtRef.current && seq === speicherSeqRef.current) setFehler(fehlerText(e, sprache));
    }
  }

  return (
    <div className="einstellung">
      <div className="einstellung-text">
        <span className="einstellung-name">
          <Hilfe
            name={t("Abgleich mit Google Drive", "Sync with Google Drive")}
            text={
              istWindows
                ? t(
                    "Unter Windows übernimmt Google Drive für Desktop den Abgleich selbst. Ein Klick auf das Abgleich-Symbol liest deine Vaults nur neu ein; ein eigener Drive-Befehl ist nicht nötig.",
                    "On Windows, Google Drive for Desktop handles syncing itself. Clicking the sync icon simply rescans your vaults; no custom Drive command is needed.",
                  )
                : t(
                    "Ein Klick auf das Abgleich-Symbol startet zuerst diesen Befehl, damit z. B. Google Drive neue Dateien auf den Rechner holt, z. B. systemctl --user start rclone-gdrive-bisync.service. Danach liest die App deine Vaults neu ein; ist das Feld leer, liest sie nur ein.",
                    "Clicking the sync icon runs this command first so e.g. Google Drive fetches new files onto your computer, e.g. systemctl --user start rclone-gdrive-bisync.service. Afterwards the app rescans your vaults; if left empty, it only rescans.",
                  )
            }
          >
            <label htmlFor="drive-befehl">{t("Abgleich mit Google Drive", "Sync with Google Drive")}</label>
          </Hilfe>
        </span>
        <span className="einstellung-beschreibung">
          {istWindows
            ? t(
                "Unter Windows übernimmt Google Drive für Desktop den Abgleich selbst. Leer: kein zusätzlicher Drive-Schritt.",
                "On Windows, Google Drive for Desktop handles syncing itself. Empty: no extra Drive step.",
              )
            : t(
                "Der Befehl, den das Abgleich-Symbol zuerst startet: Programm und Argumente, ohne Shell. Leer: kein Drive-Schritt.",
                "Command started first by the sync icon: program and arguments, no shell. Empty: no Drive step.",
              )}
        </span>
        {fehler && (
          <span className="fehler klein" role="alert">
            {fehler}
          </span>
        )}
      </div>
      <div className="einstellung-wert drive-befehl-wert">
        <input
          id="drive-befehl"
          className="mono"
          autoComplete="off"
          spellCheck={false}
          value={text ?? ""}
          disabled={deaktiviert}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => void speichere()}
        />
        <GespeichertMarke zeile="drive-befehl" />
      </div>
    </div>
  );
}

/** The folders of one vault on the left, what holds for the chosen one on the right. */
function VaultOrdner({ vault, api }: { vault: DateiVault; api: EinstellungenDateienApi }) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const [baum, setBaum] = useState<Baum | null>(null);
  const [gewaehlt, setGewaehlt] = useState<string | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const ladeSeqRef = useRef(0);
  const lebtRef = useRef(true);
  useEffect(() => {
    lebtRef.current = true;
    return () => {
      lebtRef.current = false;
    };
  }, []);
  const laden = useCallback(() => {
    const seq = ++ladeSeqRef.current;
    return api.baum(vault.id).then(
      (b) => {
        if (lebtRef.current && seq === ladeSeqRef.current) setBaum(b);
      },
      (e) => {
        if (lebtRef.current && seq === ladeSeqRef.current) setFehler(fehlerText(e));
      },
    );
  }, [api, vault.id]);
  useEffect(() => void laden(), [laden]);
  const h = `h-ordner-${vault.id}`;
  // Without a chosen folder the page showed bare names, and the switches seemed gone (Befund 3/17).
  const wahl = gewaehlt ?? baum?.ordner[0] ?? null;
  return (
    <section aria-labelledby={h}>
      <h2 id={h}>{t(`Ordner in ${vault.name}`, `Folders in ${vault.name}`)}</h2>
      {baum && baum.ordner.length > 0 && (
        <p className="klein gedaempft">
          {t("Klick auf einen Ordner: rechts steht, was dort gilt.", "Click a folder: its rules appear on the right.")}
        </p>
      )}
      {fehler && (
        <p className="fehler klein" role="alert">
          {fehler}
        </p>
      )}
      {baum && (
        <div className="dateien-ordner">
          <ul className="dateien-ordner-liste" aria-label={t(`Ordner in ${vault.name}`, `Folders in ${vault.name}`)}>
            {baum.ordner.map((o) => (
              <li key={o} style={{ paddingLeft: `${o.split("/").length - 1}em` }}>
                <button
                  type="button"
                  className={o === wahl ? "verweis gewaehlt" : "verweis"}
                  aria-current={o === wahl}
                  onClick={() => setGewaehlt(o)}
                >
                  {o.split("/").pop()}
                </button>
                {baum.cortex.includes(o) && <span className="gedaempft klein"> Cortex</span>}
              </li>
            ))}
          </ul>
          {wahl !== null && <OrdnerFeld key={wahl} vault={vault.id} ordner={wahl} api={api} danach={() => void laden()} />}
        </div>
      )}
    </section>
  );
}

function OrdnerFeld({
  vault,
  ordner,
  api,
  danach,
}: {
  vault: string;
  ordner: string;
  api: EinstellungenDateienApi;
  danach: () => void;
}) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const [s, setS] = useState<OrdnerSchalter | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [laeuft, setLaeuft] = useState(false);
  const ladeSeqRef = useRef(0);
  const laeuftRef = useRef(false);
  const lebtRef = useRef(true);
  useEffect(() => {
    lebtRef.current = true;
    return () => {
      lebtRef.current = false;
    };
  }, []);
  const laden = useCallback(() => {
    const seq = ++ladeSeqRef.current;
    return api.schalter(vault, ordner).then(
      (w) => {
        if (lebtRef.current && seq === ladeSeqRef.current) setS(w);
      },
      (e) => {
        if (lebtRef.current && seq === ladeSeqRef.current) setFehler(fehlerText(e));
      },
    );
  }, [api, vault, ordner]);
  useEffect(() => void laden(), [laden]);
  const oben = !ordner.includes("/");

  async function wechsel(schalter: keyof OrdnerSchalter, an: boolean) {
    if (laeuftRef.current) return;
    laeuftRef.current = true;
    setLaeuft(true);
    setFehler(null);
    try {
      await api.schalterSetzen(vault, ordner, schalter, an);
      geaendert();
      if (lebtRef.current) danach();
    } catch (e) {
      if (lebtRef.current) setFehler(fehlerText(e, sprache));
    } finally {
      laeuftRef.current = false;
      if (lebtRef.current) {
        setLaeuft(false);
        await laden();
      }
    }
  }

  return (
    <div className="dateien-ordner-feld">
      <h3>{ordner}</h3>
      <p className="klein gedaempft">
        {t(
          "Was hier gilt. Alles lässt sich jederzeit zurückstellen, es geht nichts verloren.",
          "What applies here. Everything can be changed back anytime; nothing is lost.",
        )}
      </p>
      {s &&
        schalterFuer(sprache)
          .filter((x) => oben || x.schalter !== "cortex")
          .map((x) => (
            <div key={x.schalter} className="einstellung">
              <div className="einstellung-text">
                <span className="einstellung-name">{x.titel}</span>
                <span className="einstellung-beschreibung">{x.text}</span>
              </div>
              <div className="einstellung-wert">
                <Schalter an={s[x.schalter]} disabled={laeuft} onWechsel={(an) => void wechsel(x.schalter, an)}>
                  {/* The name stands on the left already; here only for screen readers. */}
                  <span className="visuell-verborgen">{x.titel}</span>
                </Schalter>
              </div>
            </div>
          ))}
      {fehler && (
        <p className="fehler klein" role="alert">
          {fehler}
        </p>
      )}
      <Einordnen vault={vault} ordner={ordner} api={api} />
    </div>
  );
}

interface VorschlagZeile extends EinordnenVorschlag {
  /** As Claude proposed it, to tell a change from a yes. */
  vorher: { art: string; herkunft: string };
}

/** "Ordner einordnen lassen": Claude proposes, nothing is filed before the user's yes per file. */
export function Einordnen({ vault, ordner, api }: { vault: string; ordner: string; api: EinstellungenDateienApi }) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const arten = artenFuer(sprache);
  const [zeilen, setZeilen] = useState<VorschlagZeile[] | null>(null);
  const [mehr, setMehr] = useState(0);
  const [laeuft, setLaeuft] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const [erledigt, setErledigt] = useState(0);
  const laeuftRef = useRef(false);
  const lebtRef = useRef(true);
  useEffect(() => {
    lebtRef.current = true;
    return () => {
      lebtRef.current = false;
    };
  }, []);

  async function vorschlagen() {
    if (laeuftRef.current) return;
    laeuftRef.current = true;
    setLaeuft(true);
    setFehler(null);
    try {
      const e = await api.einordnenVorschlagen(vault, ordner);
      if (!lebtRef.current) return;
      setZeilen(e.vorschlaege.map((v) => ({ ...v, vorher: { art: v.art, herkunft: v.herkunft ?? "" } })));
      setMehr(e.mehr);
      setErledigt(0);
    } catch (e) {
      if (lebtRef.current) setFehler(fehlerText(e, sprache));
    } finally {
      laeuftRef.current = false;
      if (lebtRef.current) setLaeuft(false);
    }
  }

  function aendere(kennung: string, teil: Partial<VorschlagZeile>) {
    setZeilen((z) => z?.map((x) => (x.kennung === kennung ? { ...x, ...teil } : x)) ?? null);
  }

  async function ja(liste: VorschlagZeile[]) {
    if (laeuftRef.current) return;
    laeuftRef.current = true;
    setLaeuft(true);
    setFehler(null);
    try {
      for (const z of liste) {
        if (!lebtRef.current) return;
        const herkunft = (z.herkunft ?? "").trim();
        try {
          await api.einordnenBestaetigen(vault, z.kennung, z.art, herkunft || null, z.art !== z.vorher.art || herkunft !== z.vorher.herkunft);
          if (!lebtRef.current) return;
          setZeilen((alt) => alt?.filter((x) => x.kennung !== z.kennung) ?? null);
          setErledigt((n) => n + 1);
        } catch (e) {
          if (lebtRef.current) setFehler(`${z.pfad}: ${fehlerText(e, sprache)}`);
          break;
        }
      }
      geaendert();
    } finally {
      laeuftRef.current = false;
      if (lebtRef.current) setLaeuft(false);
    }
  }

  return (
    <div className="einordnen">
      <Zeile
        name={t("Ordner einordnen lassen", "Classify folder")}
        hilfe={t(
          "Claude sieht nur die Namen der Dateien dieses Ordners und schlägt vor, was jede ist und von wem. Eingetragen wird erst, was du bestätigst.",
          "Claude only sees the filenames in this folder and suggests what each file is and where it comes from. Nothing is saved until you confirm.",
        )}
      >
        <button type="button" disabled={laeuft} onClick={() => void vorschlagen()}>
          {laeuft ? t("Claude ordnet ein …", "Claude is classifying …") : t("Ordner einordnen lassen", "Classify folder")}
        </button>
      </Zeile>
      {fehler && (
        <p className="fehler klein" role="alert">
          {fehler}
        </p>
      )}
      {erledigt > 0 && (
        <p className="klein erfolg" role="status">
          {t(`${erledigt} eingetragen.`, `${erledigt} saved.`)}
        </p>
      )}
      {zeilen && zeilen.length > 0 && (
        <>
          <table className="einordnen-liste">
            <thead>
              <tr>
                <th>{t("Datei", "File")}</th>
                <th>{t("Art", "Type")}</th>
                <th>{t("Herkunft", "Source")}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {zeilen.map((z) => (
                <tr key={z.kennung}>
                  <td className="mono">{z.pfad.slice(ordner.length + 1)}</td>
                  <td>
                    <select
                      aria-label={t(`Art von ${z.pfad}`, `Type of ${z.pfad}`)}
                      value={z.art}
                      disabled={laeuft}
                      onChange={(e) => aendere(z.kennung, { art: e.target.value })}
                    >
                      {Object.entries(arten).map(([id, name]) => (
                        <option key={id} value={id}>
                          {name}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <input
                      aria-label={t(`Herkunft von ${z.pfad}`, `Source of ${z.pfad}`)}
                      value={z.herkunft ?? ""}
                      maxLength={120}
                      disabled={laeuft}
                      onChange={(e) => aendere(z.kennung, { herkunft: e.target.value })}
                    />
                  </td>
                  <td>
                    <button
                      type="button"
                      disabled={laeuft}
                      aria-label={t(`${z.pfad} bestätigen`, `Confirm ${z.pfad}`)}
                      title={t(`${z.pfad} bestätigen`, `Confirm ${z.pfad}`)}
                      onClick={() => void ja([z])}
                    >
                      {t("Ja", "Yes")}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <button type="button" disabled={laeuft} onClick={() => void ja(zeilen)}>
            {t("Alle bestätigen", "Confirm all")}
          </button>
        </>
      )}
      {zeilen?.length === 0 && erledigt === 0 && <p className="klein gedaempft">{t("Keine Vorschläge.", "No suggestions.")}</p>}
      {mehr > 0 && (
        <p className="klein gedaempft">
          {t(`${mehr} weitere Dateien kommen beim nächsten Mal dran.`, `${mehr} more files will be handled next time.`)}
        </p>
      )}
    </div>
  );
}
