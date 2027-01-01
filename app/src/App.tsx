import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { vaultInfo, vaultOpen, type VaultSummary } from "./api";
import { arbeitsort, schuetzeArbeitsort } from "./arbeitsort/arbeitsort";
import { setzeSchreibblattVaultScope } from "./brett/stift/seiten";
import { Heute } from "./ansichten/Heute";
import { VaultWahl } from "./ansichten/VaultWahl";
import { ErsterStart } from "./ansichten/ErsterStart";
import {
  CLAUDE_OFFEN_KEY,
  claudeBereit,
  dateienApi,
  liesAlleEin,
  ONBOARDING_NEU_KEY,
  type EinleseStand,
} from "./ansichten/ersterStartLogik";
import { tauriVerbindungenApi, VERBINDUNGEN_GEAENDERT } from "./tutor/verbindungen";
import { DATEIEN_GEAENDERT } from "./explorer/api";
import { abgleichen } from "./explorer/abgleich";
import { explorerApi } from "./explorer/api";
import { Start } from "./design/Start";
import { AbsturzHinweis } from "./feedback/AbsturzHinweis";
import { pl, t, uebersetze, useAppSprache } from "./einstellungen/appSprache";
import { wenigerBewegung } from "./einstellungen/darstellung";
import { hashFuer } from "./einstellungen/seiten";
import { lies, loesche, schreib } from "./einstellungen/speicher";
import type { AnsichtId } from "./layout/ansichten";
import { FehlerGrenze } from "./layout/FehlerGrenze";
import { useNavigation } from "./layout/navigation";
import { Shell } from "./layout/Shell";
import { TestvaultRahmen } from "./layout/TestvaultRahmen";
import { TABS_KEY } from "./notizen/tabs";
import { ZULETZT_KEY } from "./brett/pdf-leiste";
import { allesSpeichern } from "./ansichten/notiz-offen";
import { syncV2Store } from "./sync/store";
import { VaultContext } from "./vault";
import { fehlerText, starteVault } from "./vaultStart";

// Every view but Home loads on first use: the main bundle holds the shell and Home only (TE7).
const Einstellungen = lazy(() => import("./ansichten/Einstellungen").then((m) => ({ default: m.Einstellungen })));
const Ablage = lazy(() => import("./ablage/Ablage").then((m) => ({ default: m.Ablage })));
const Bau = lazy(() => import("./bau/Bau").then((m) => ({ default: m.Bau })));
const TafelSeite = lazy(() => import("./buehne/TafelSeite").then((m) => ({ default: m.TafelSeite })));
const Faecher = lazy(() => import("./ansichten/Faecher").then((m) => ({ default: m.Faecher })));
const Eingang = lazy(() => import("./eingang/Eingang").then((m) => ({ default: m.Eingang })));
const Explorer = lazy(() => import("./explorer/Explorer").then((m) => ({ default: m.Explorer })));
const Feeds = lazy(() => import("./rss/Feeds").then((m) => ({ default: m.Feeds })));
const Gehirn = lazy(() => import("./gehirn/Gehirn").then((m) => ({ default: m.Gehirn })));
const Lernen = lazy(() => import("./lernen/Lernen").then((m) => ({ default: m.Lernen })));
const Notizen = lazy(() => import("./notizen/Notizen").then((m) => ({ default: m.Notizen })));
const MitTutor = lazy(() => import("./tutor/gefuehrt/MitTutor").then((m) => ({ default: m.MitTutor })));
const Wiederholen = lazy(() => import("./wiederholen/Wiederholen").then((m) => ({ default: m.Wiederholen })));

const LAST_VAULT_KEY = "lern.letzterVault";

// The applet playground is a developer tool, not something to learn with. Loaded lazily and
// marked pure so that release builds (DEV is false) drop it completely.
const Spielwiese = /* @__PURE__ */ lazy(() =>
  import("./applet/Spielwiese").then((m) => ({ default: m.Spielwiese })),
);

function AnsichtGrenze({ id, children }: { id: AnsichtId; children: ReactNode }) {
  const { geheZu } = useNavigation();
  return (
    <FehlerGrenze resetKey={id} onHome={() => geheZu("heute")}>
      {children}
    </FehlerGrenze>
  );
}

function LadeHinweis() {
  const [sprache] = useAppSprache();
  return (
    <p className="gedaempft" role="status">
      {t("laedt", undefined, sprache)}
    </p>
  );
}

function ansichtInhalt(id: AnsichtId) {
  // A small quiet line in the style of the app while the view's chunk loads from disk.
  return (
    <AnsichtGrenze id={id}>
      <Suspense fallback={<LadeHinweis />}>
        {ansicht(id)}
      </Suspense>
    </AnsichtGrenze>
  );
}

function ansicht(id: AnsichtId) {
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
    case "gehirn":
      return <Gehirn />;
    case "rss":
      return <Feeds />;
    case "bau":
      return <Bau />;
    case "einstellungen":
      return <Einstellungen />;
  }
}

export default function App() {
  const [sprache] = useAppSprache();
  const [vault, setVault] = useState<VaultSummary | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [bereit, setBereit] = useState(false);
  // null while checking; "start" without a Datei-Vault on this device.
  const [ersterStart, setErsterStart] = useState<"start" | "nein" | null>(null);
  const [claudeOffen, setClaudeOffen] = useState(() => lies(CLAUDE_OFFEN_KEY) !== null);
  const [einlesen, setEinlesen] = useState<EinleseStand | null>(null);
  // Right after the first start the Explorer opens, not Home (v0.5, Erster Start, step 4).
  const [start, setStart] = useState<AnsichtId>("heute");
  const [istErststart, setIstErststart] = useState(false);
  // Set once the user picks a vault, so a late start result cannot replace that choice.
  const gewaehlt = useRef(false);
  // The start animation plays over the loading app, once per start, unless "Weniger Bewegung" is on.
  const [startLaeuft, setStartLaeuft] = useState(() => !wenigerBewegung());

  async function oeffne(path: string) {
    try {
      // Flush unsaved notes/PDFs into the current vault before switching the backend vault and reloading.
      if (vault) await allesSpeichern().catch(() => {});
      const neu = await vaultOpen(path);
      schreib(LAST_VAULT_KEY, path);
      if (vault && neu.root !== vault.root) {
        // Tabs, board, PDF sidebar and tutor keep their state in stores outside React. A reload starts them
        // empty; the Rust side already holds the new vault (`vault_info`). The two kept over a restart go too.
        loesche(TABS_KEY);
        loesche(ZULETZT_KEY);
        arbeitsort.loesche();
        location.reload();
        return;
      }
      setVault(neu);
      setFehler(null);
    } catch (e) {
      setFehler(fehlerText(e, sprache));
    }
  }

  async function waehleOrdner() {
    gewaehlt.current = true;
    const path = await open({
      directory: true,
      title: uebersetze(sprache, "Vault-Ordner wählen", "Choose vault folder"),
    });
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
  const vaultId = vault?.id;
  useEffect(() => {
    if (!root) return;
    setzeSchreibblattVaultScope(vaultId ?? root);
  }, [root, vaultId]);
  useEffect(() => {
    if (!root) return;
    arbeitsort.setzeVault(root);
    schuetzeArbeitsort();
    setErsterStart(null);
    // An unreadable memory must not lock the app; the old pages still work.
    dateienApi.vaults().then(
      (v) => {
        const eingerichtet = v.some((d) => d.pfad);
        if (eingerichtet) {
          setStart(arbeitsort.startAnsicht("heute"));
          setIstErststart(false);
        }
        setErsterStart(eingerichtet && lies(ONBOARDING_NEU_KEY) === null ? "nein" : "start");
        // Sync on start; the core leaves the memory out where `sync::auto_sperre` says so.
        if (eingerichtet) void abgleichen(explorerApi, true);
      },
      () => {
        setStart(arbeitsort.startAnsicht("heute"));
        setErsterStart("nein");
      },
    );
  }, [root]);

  useEffect(() => {
    if (!root) return;
    return syncV2Store.autoSyncStarten();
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
    loesche(ONBOARDING_NEU_KEY);
    fertigClaude(ok);
    setStart("dateien");
    setIstErststart(true);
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

  function oeffneVerbindungen() {
    const ziel = hashFuer("verbindungen");
    if (location.hash === ziel) window.dispatchEvent(new Event("hashchange"));
    else location.hash = ziel;
  }

  // The app loads beneath the start animation; the ring opens once there is something to show.
  const mitStart = (inhalt: ReactNode) => (
    <FehlerGrenze>
      {inhalt}
      {startLaeuft && <Start bereit={inhalt !== null} onFertig={() => setStartLaeuft(false)} />}
    </FehlerGrenze>
  );

  // Avoid flashing the picker while the last vault is being reopened.
  if (!bereit) return mitStart(null);
  if (!vault) return mitStart(<VaultWahl fehler={fehler} onWaehle={waehleOrdner} />);

  if (ersterStart === null) return mitStart(null);

  return mitStart(
    <VaultContext.Provider value={{ vault, wechsle: waehleOrdner, fehler, setVault }}>
      <TestvaultRahmen test={vault.test}>
        {ersterStart === "start" ? (
          <ErsterStart seite={1} onFertig={fertig} />
        ) : (
          // shortcut: the bands stand above every page until D5 gives the Explorer its own place for them.
          <div className="mit-baendern">
            <AbsturzHinweis key={vault.root} />
            {einlesen?.laeuft && (
              <div className="start-band" role="status" data-testid="einlesen-band">
                {/* Without a total yet the bar has no value and shows that it is busy. */}
                <progress
                  max={einlesen.gesamt || undefined}
                  value={einlesen.gesamt ? einlesen.fertig : undefined}
                  aria-label={uebersetze(sprache, "Fortschritt des Einlesens", "Import progress")}
                />
                {einlesen.gesamt
                  ? uebersetze(
                      sprache,
                      `Dateien werden eingelesen: ${einlesen.fertig} von ${einlesen.gesamt} Dateien`,
                      `Importing files: ${einlesen.fertig} of ${einlesen.gesamt} ${pl(sprache, einlesen.gesamt, "Datei", "Dateien", "file", "files")}`,
                    )
                  : uebersetze(sprache, "Dateien werden eingelesen …", "Importing files …")}
              </div>
            )}
            {einlesen && !einlesen.laeuft && einlesen.fehler.length > 0 && (
              <div className="start-band fehler" role="alert">
                {uebersetze(sprache, "Einlesen fehlgeschlagen", "Import failed")}: {einlesen.fehler.join("; ")}
              </div>
            )}
            {claudeOffen && (
              <div className="start-band" data-testid="claude-hinweis">
                {uebersetze(
                  sprache,
                  "Claude ist noch nicht verbunden, der Tutor kann nicht antworten.",
                  "Claude is not connected yet, so the tutor cannot reply.",
                )}
                <button type="button" onClick={oeffneVerbindungen}>
                  {uebersetze(sprache, "Claude verbinden", "Connect Claude")}
                </button>
              </div>
            )}
            <Shell inhalt={ansichtInhalt} start={start} erststart={istErststart} />
          </div>
        )}
      </TestvaultRahmen>
    </VaultContext.Provider>,
  );
}
