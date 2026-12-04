import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { vaultInfo, vaultOpen, type VaultSummary } from "./api";
import { Einstellungen } from "./ansichten/Einstellungen";
import { Ablage } from "./ablage/Ablage";
import { Bau } from "./bau/Bau";
import { TafelSeite } from "./buehne/TafelSeite";
import { Faecher } from "./ansichten/Faecher";
import { Heute } from "./ansichten/Heute";
import { VaultWahl } from "./ansichten/VaultWahl";
import { ErsterStart } from "./ansichten/ErsterStart";
import { CLAUDE_OFFEN_KEY, claudeBereit, dateienApi, liesAlleEin, type EinleseStand } from "./ansichten/ersterStartLogik";
import { tauriVerbindungenApi, VERBINDUNGEN_GEAENDERT } from "./tutor/verbindungen";
import { Eingang } from "./eingang/Eingang";
import { DATEIEN_GEAENDERT } from "./explorer/api";
import { Explorer } from "./explorer/Explorer";
import { abgleichen } from "./explorer/abgleich";
import { explorerApi } from "./explorer/api";
import { Start } from "./design/Start";
import { wenigerBewegung } from "./einstellungen/darstellung";
import { lies, loesche, schreib } from "./einstellungen/speicher";
import { Gehirn } from "./gehirn/Gehirn";
import { Lernen } from "./lernen/Lernen";
import type { AnsichtId } from "./layout/ansichten";
import { Shell } from "./layout/Shell";
import { TestvaultRahmen } from "./layout/TestvaultRahmen";
import { Notizen } from "./notizen/Notizen";
import { Schreiben } from "./schreiben/Schreiben";
import { TABS_KEY } from "./notizen/tabs";
import { ZULETZT_KEY } from "./brett/pdf-leiste";
import { MitTutor } from "./tutor/gefuehrt/MitTutor";
import { VaultContext } from "./vault";
import { Wiederholen } from "./wiederholen/Wiederholen";
import { fehlerText, starteVault } from "./vaultStart";

const LAST_VAULT_KEY = "lern.letzterVault";

// The applet playground is a developer tool, not something to learn with. Loaded lazily and
// marked pure so that release builds (DEV is false) drop it completely.
const Spielwiese = /* @__PURE__ */ lazy(() =>
  import("./applet/Spielwiese").then((m) => ({ default: m.Spielwiese })),
);

function ansichtInhalt(id: AnsichtId) {
  switch (id) {
    case "dateien":
      return <Explorer />;
    case "tafel":
      return <TafelSeite />;
    case "ablage":
      return <Ablage />;
    case "heute":
      return <Heute />;
    case "faecher":
      return <Faecher />;
    case "lernen":
      // The playground is a bench for applet authors: dev builds only, and only when asked for with #spielwiese,
      // so the live mode looks exactly like the installed app (below the player it slid into the lesson).
      if (import.meta.env.DEV && location.hash === "#spielwiese") {
        return (
          <Suspense fallback={null}>
            <Spielwiese />
          </Suspense>
        );
      }
      return <Lernen />;
    case "wiederholen":
      return <Wiederholen />;
    case "eingang":
      return <Eingang />;
    case "tutor":
      return <MitTutor />;
    case "notizen":
      return <Notizen />;
    case "schreiben":
      return <Schreiben />;
    case "gehirn":
      return <Gehirn />;
    case "bau":
      return <Bau />;
    case "einstellungen":
      return <Einstellungen />;
  }
}

export default function App() {
  const [vault, setVault] = useState<VaultSummary | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [bereit, setBereit] = useState(false);
  // null while checking; "start" without a Datei-Vault on this device; "claude" from the hint at the top.
  const [ersterStart, setErsterStart] = useState<"start" | "claude" | "nein" | null>(null);
  const [claudeOffen, setClaudeOffen] = useState(() => lies(CLAUDE_OFFEN_KEY) !== null);
  const [einlesen, setEinlesen] = useState<EinleseStand | null>(null);
  // Right after the first start the Explorer opens, not Home (v0.5, Erster Start, step 4).
  const [start, setStart] = useState<AnsichtId>("heute");
  // Set once the user picks a vault, so a late start result cannot replace that choice.
  const gewaehlt = useRef(false);
  // The start animation plays over the loading app, once per start, unless "Weniger Bewegung" is on.
  const [startLaeuft, setStartLaeuft] = useState(() => !wenigerBewegung());

  async function oeffne(path: string) {
    try {
      const neu = await vaultOpen(path);
      schreib(LAST_VAULT_KEY, path);
      if (vault && neu.root !== vault.root) {
        // Tabs, board, PDF sidebar and tutor keep their state in stores outside React. A reload starts them
        // empty; the Rust side already holds the new vault (`vault_info`). The two kept over a restart go too.
        loesche(TABS_KEY);
        loesche(ZULETZT_KEY);
        location.reload();
        return;
      }
      setVault(neu);
      setFehler(null);
    } catch (e) {
      setFehler(fehlerText(e));
    }
  }

  async function waehleOrdner() {
    gewaehlt.current = true;
    const path = await open({ directory: true, title: "Vault-Ordner wählen" });
    if (typeof path === "string") await oeffne(path);
  }

  useEffect(() => {
    void starteVault({
      info: vaultInfo,
      open: vaultOpen,
      letzterPfad: () => lies(LAST_VAULT_KEY),
      vergiss: () => loesche(LAST_VAULT_KEY),
      ueberholt: () => gewaehlt.current,
    }).then((ergebnis) => {
      if (ergebnis) {
        setVault(ergebnis.vault);
        setFehler(ergebnis.hinweis);
      }
      setBereit(true);
    });
  }, []);

  const root = vault?.root;
  useEffect(() => {
    if (!root) return;
    setErsterStart(null);
    // An unreadable memory must not lock the app; the old pages still work.
    dateienApi.vaults().then(
      (v) => {
        const eingerichtet = v.some((d) => d.pfad);
        setErsterStart(eingerichtet ? "nein" : "start");
        // Sync on start; the core leaves the memory out where `sync::auto_sperre` says so.
        if (eingerichtet) void abgleichen(explorerApi, true);
      },
      () => setErsterStart("nein"),
    );
  }, [root]);

  useEffect(() => {
    if (!claudeOffen) return;
    // Connected meanwhile (e.g. in the settings): the hint goes.
    const pruefe = () =>
      tauriVerbindungenApi.lesen().then(
        (s) => claudeBereit(s) && fertigClaude(true),
        () => {},
      );
    void pruefe();
    window.addEventListener(VERBINDUNGEN_GEAENDERT, pruefe);
    return () => window.removeEventListener(VERBINDUNGEN_GEAENDERT, pruefe);
  }, [claudeOffen]);

  function fertigClaude(ok: boolean) {
    if (ok) loesche(CLAUDE_OFFEN_KEY);
    else schreib(CLAUDE_OFFEN_KEY, "1");
    setClaudeOffen(!ok);
  }

  function fertig(ids: string[], ok: boolean) {
    fertigClaude(ok);
    setStart("dateien");
    setErsterStart("nein");
    // In the background: the app is usable at once, the band counts up.
    if (ids.length)
      void liesAlleEin(
        ids,
        // The tree reloads per vault read, not per message of the band.
        (id, stand) =>
          dateienApi.einlesen(id, stand).finally(() => window.dispatchEvent(new Event(DATEIEN_GEAENDERT))),
        setEinlesen,
      );
  }

  // The app loads beneath the start animation; the ring opens once there is something to show.
  const mitStart = (inhalt: ReactNode) => (
    <>
      {inhalt}
      {startLaeuft && <Start bereit={inhalt !== null} onFertig={() => setStartLaeuft(false)} />}
    </>
  );

  // Avoid flashing the picker while the last vault is being reopened.
  if (!bereit) return mitStart(null);
  if (!vault) return mitStart(<VaultWahl fehler={fehler} onWaehle={waehleOrdner} />);

  if (ersterStart === null) return mitStart(null);

  return mitStart(
    <VaultContext.Provider value={{ vault, wechsle: waehleOrdner, fehler, setVault }}>
      <TestvaultRahmen test={vault.test}>
        {ersterStart !== "nein" ? (
          <ErsterStart key={ersterStart} seite={ersterStart === "claude" ? 3 : 1} onFertig={fertig} />
        ) : (
          // shortcut: the bands stand above every page until D5 gives the Explorer its own place for them.
          <div className="mit-baendern">
            {einlesen?.laeuft && (
              <div className="start-band" role="status" data-testid="einlesen-band">
                {/* Without a total yet the bar has no value and shows that it is busy. */}
                <progress
                  max={einlesen.gesamt || undefined}
                  value={einlesen.gesamt ? einlesen.fertig : undefined}
                  aria-label="Fortschritt des Einlesens"
                />
                {einlesen.gesamt
                  ? `Dateien werden eingelesen: ${einlesen.fertig} von ${einlesen.gesamt} Dateien`
                  : "Dateien werden eingelesen …"}
              </div>
            )}
            {einlesen && !einlesen.laeuft && einlesen.fehler.length > 0 && (
              <div className="start-band fehler" role="alert">
                Einlesen fehlgeschlagen: {einlesen.fehler.join("; ")}
              </div>
            )}
            {claudeOffen && (
              <div className="start-band" data-testid="claude-hinweis">
                Claude ist noch nicht verbunden, der Tutor kann nicht antworten.
                <button type="button" onClick={() => setErsterStart("claude")}>
                  Claude verbinden
                </button>
              </div>
            )}
            <Shell inhalt={ansichtInhalt} start={start} />
          </div>
        )}
      </TestvaultRahmen>
    </VaultContext.Provider>,
  );
}
