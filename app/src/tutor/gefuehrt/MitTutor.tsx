import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode } from "react";
import { lektionFenster } from "../../brett/lektion";
import { appLocale, uebersetze, useAppSprache, type AppSprache } from "../../einstellungen/appSprache";
import { lies, loesche, schreib } from "../../einstellungen/speicher";
import { useNavigation } from "../../layout/navigation";
import { useLernt } from "../../pomodoro/lernt";
import { tauriGefuehrtApi, type GefuehrtApi, type GefuehrtStand, type TutorModus, type TutorSitzungZeile, type TutorTreffer, type Wunsch } from "./api";
import { artVon, sitzungsarten } from "./arten";
import { aufwandText } from "./aufwand";
import { BudgetLink, zeitraumText } from "./BudgetLink";
import { InfoKnopf } from "./InfoKnopf";
import { sitzungswahl } from "../sitzungswahl";
import { FreiPanel } from "../frei/FreiPanel";
import { modellwahlApi, type FreiWahl } from "../frei/modellwahl.platz";
import { freiSteuerung } from "../frei/steuerung";
import { istKartenVerbessern, istVerdeckteRunde } from "../frei/verdeckt";
import { ModellAuswahl, modellSchluessel, type FreiModell } from "../ModellAuswahl";
import { TutorSeite } from "../TutorSeite";
import { Sitzung } from "./Sitzung";
import { filtereSitzungen, GefuehrtSteuerung, kosten, lernpfade, type GefuehrtZustand } from "./steuerung";
import { gemerkteWahl, merkeWahl } from "./wahl";
import { NEUESTE, quellenAngebot } from "./quellen-angebot";
import "../../lernen/lernen.css";
import "./gefuehrt.css";

/** The open session on this device, so a look at another view does not close it. */
const OFFEN_KEY = "lern.tutorSitzung";
/** The start stays calm: the rest is one search away. */
const MAX_ZEILEN = 5;

function datum(t: string, sprache: AppSprache): string {
  const [j, m, d] = t.slice(0, 10).split("-");
  if (!d || !m || !j) return "";
  if (sprache === "en") {
    return new Date(Date.UTC(Number(j), Number(m) - 1, Number(d))).toLocaleDateString(appLocale(sprache), {
      timeZone: "UTC",
      month: "short",
      day: "numeric",
      year: "numeric",
    });
  }
  return `${d}.${m}.${j}`;
}

/** "Tutor": one centred column. A free chat, with the guided sessions a click away before it starts. */
export function MitTutor({ api = tauriGefuehrtApi }: { api?: GefuehrtApi }) {
  const steuerung = useMemo(() => new GefuehrtSteuerung(api), [api]);
  const einstiegsWahl = useRef<{ verbindung: string; modell: string } | undefined>(undefined);
  const z = useSyncExternalStore(steuerung.abonniere, steuerung.zustand, steuerung.zustand);
  const frei = useSyncExternalStore(freiSteuerung.abonniere, freiSteuerung.zustand, freiSteuerung.zustand);
  const wahl = useSyncExternalStore(sitzungswahl.abonniere, sitzungswahl.zustand, sitzungswahl.zustand);
  const { lernpfad, leistenKlick } = useNavigation();
  useLernt(!!z.ansicht, z.ansicht);

  useEffect(() => {
    const gemerkt = lies(OFFEN_KEY);
    if (!wahl && !gemerkt) return;
    // Opening calls no model, even if a turn is due; it loads the session's own connection stand.
    if (gemerkt) {
      void steuerung.oeffneGemerkte(gemerkt).then((ok) => {
        if (!ok) {
          loesche(OFFEN_KEY);
          void steuerung.lade(einstiegsWahl.current);
        }
      });
    } else {
      void steuerung.lade(einstiegsWahl.current);
    }
  }, [steuerung, wahl]);

  const offen = z.ansicht?.id ?? null;
  useEffect(() => {
    if (offen) schreib(OFFEN_KEY, offen);
  }, [offen]);

  function zurStartseite() {
    einstiegsWahl.current = undefined;
    loesche(OFFEN_KEY);
    sitzungswahl.setze(null);
    void steuerung.schliesse();
  }

  // The lesson window lives on the whiteboard (0.7, A5): "Lektion daraus" from a file leaves an open
  // session or the choice of sessions, else the window would open unseen and only show up later.
  const lektion = useSyncExternalStore(lektionFenster.abonniere, lektionFenster.gezeigt);
  useEffect(() => {
    if (lektion && (offen || wahl)) zurStartseite();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lektion, offen, wahl]);

  // A click on the sidebar entry of the current view returns it to its start.
  const klick = useRef(leistenKlick);
  useEffect(() => {
    if (klick.current !== leistenKlick) {
      klick.current = leistenKlick;
      zurStartseite();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leistenKlick]);

  if (z.ansicht) return <Sitzung steuerung={steuerung} z={z} ansicht={z.ansicht} onZurueck={zurStartseite} />;
  // The page is the whiteboard (0.6); `/sitzung…` still opens the kinds of session and the earlier chats.
  if (!wahl) return <TutorSeite />;
  return (
    <Einstieg
      z={z}
      onWunsch={(w) => void steuerung.pruefe(w)}
      onVerbindungWahl={(w) => {
        einstiegsWahl.current = w;
        return steuerung.lade(w);
      }}
      onStart={(w, inhalte) => void steuerung.starte(w, inhalte)}
      onAngebotZu={() => steuerung.angebotZu()}
      onLernpfad={(t) =>
        lernpfad(t.thema ? { thema: t.thema, titel: t.thema_titel ?? t.titel } : { thema: "", titel: t.titel, lektion: t.lektion })
      }
      onOeffne={(id) => void steuerung.oeffne(id)}
      onChat={(id) => void freiSteuerung.oeffnen(id)}
      onChatLoeschen={(id) => void freiSteuerung.loeschen(id).then(() => steuerung.lade(einstiegsWahl.current))}
      imGespraech={(frei.stand?.verlauf.some((e) => !istVerdeckteRunde(e.frage)) ?? false) || frei.frage !== null}
      onNeu={() => void freiSteuerung.leeren().then(() => steuerung.lade(einstiegsWahl.current))}
      frei={<FreiPanel steuerung={freiSteuerung} />}
      onZu={() => sitzungswahl.setze(null)}
      modusStart={wahl && wahl !== "alle" ? wahl : null}
      startVerbindung={einstiegsWahl.current}
    />
  );
}

interface EinstiegProps {
  z: GefuehrtZustand;
  onWunsch: (w: Wunsch) => void;
  /** Reloads readiness and budget for the connection/model picked for this session (without saving globally). */
  onVerbindungWahl?: (w: { verbindung: string; modell: string }) => Promise<void>;
  onStart: (w: Wunsch, inhalte: readonly TutorTreffer[]) => void;
  onAngebotZu: () => void;
  onLernpfad: (t: TutorTreffer) => void;
  onOeffne: (id: string) => void;
  /** An earlier free chat: it goes back into the field above, not into a session. */
  onChat?: (id: string) => void;
  onChatLoeschen?: (id: string) => void;
  /** The free chat, above the sessions. */
  frei?: ReactNode;
  /** A chat is under way: it gets the page, everything else waits for a new one. */
  imGespraech?: boolean;
  onNeu?: () => void;
  /** The kind of session already open. */
  modusStart?: TutorModus | null;
  /** Remembered connection/model choice so reopening keeps field and stand in sync. */
  startVerbindung?: { verbindung: string; modell: string };
  onZu?: () => void;
}

/** The start, drawn from a state; separate so it renders in tests without a shell. */
export function Einstieg({
  z,
  onWunsch,
  onVerbindungWahl,
  onStart,
  onAngebotZu,
  onLernpfad,
  onOeffne,
  onChat,
  onChatLoeschen,
  frei,
  imGespraech = false,
  onNeu,
  modusStart = null,
  startVerbindung,
  onZu,
}: EinstiegProps) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const stand = z.stand;
  return (
    <section className={imGespraech ? "ansicht gefuehrt tutor-start im-gespraech" : "ansicht gefuehrt tutor-start"} aria-labelledby="gefuehrt-titel">
      <div className="tutor-start-kopf">
        <h1 id="gefuehrt-titel">Tutor</h1>
        {(imGespraech || onZu) && (
          <div className="tutor-start-knoepfe">
            {imGespraech && <button onClick={onNeu}>{t("+ Neuer Chat", "+ New chat")}</button>}
            {onZu && <button onClick={onZu}>{t("Schließen", "Close")}</button>}
          </div>
        )}
      </div>
      {frei}
      {!stand && !z.zeile && <p className="gedaempft">{t("Tutor lädt …", "Loading tutor …")}</p>}
      {/* Errors and the connection stand once, in the status line of Hans' bar (UI-G-3b). */}
      {stand && (
        <Wunschfeld
          key={modusStart ?? ""}
          stand={stand}
          start={modusStart}
          onWunsch={onWunsch}
          onVerbindungWahl={onVerbindungWahl}
          startVerbindung={startVerbindung}
        />
      )}
      {z.liest && (
        <p className="gedaempft klein" role="status">
          {t(
            "Die PDF wird gelesen, das passiert nur beim ersten Mal und kostet nichts.",
            "Reading the PDF — this only happens the first time and costs nothing.",
          )}
        </p>
      )}
      {z.zeile && (
        <p className="fehler klein" role="alert">
          {z.zeile}
        </p>
      )}
      {z.angebot && <Angebot {...z.angebot} onStart={onStart} onZu={onAngebotZu} onLernpfad={onLernpfad} />}
      {stand && !imGespraech && <Fruehere stand={stand} onOeffne={onOeffne} onChat={onChat} onChatLoeschen={onChatLoeschen} />}
    </section>
  );
}

function Wunschfeld({
  stand,
  start,
  onWunsch,
  onVerbindungWahl,
  startVerbindung,
}: {
  stand: GefuehrtStand;
  start: TutorModus | null;
  onWunsch: (w: Wunsch) => void;
  onVerbindungWahl?: (w: { verbindung: string; modell: string }) => Promise<void>;
  startVerbindung?: { verbindung: string; modell: string };
}) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const startVerbindungRef = useRef(startVerbindung);
  const [thema, setThema] = useState("");
  const [modus, setModus] = useState<TutorModus | null>(start);
  const [wahl, setWahl] = useState(() => gemerkteWahl(stand));
  const [freiWahl, setFreiWahl] = useState<FreiWahl | null>(null);
  const [gewaehltesFreiModell, setGewaehltesFreiModell] = useState<FreiModell | null>(null);
  const [wechselLaeuft, setWechselLaeuft] = useState(false);
  const wechselRef = useRef(0);
  const [quelleDatei, setQuelleDatei] = useState("");
  const [quellSuche, setQuellSuche] = useState("");
  const { modell, aufwand } = wahl;
  const angebot = quellenAngebot(stand.quellen, quellSuche);
  const quelle = angebot.find((q) => q.datei === quelleDatei) ?? angebot[0] ?? null;

  useEffect(() => {
    let aktiv = true;
    void modellwahlApi.lies().then(
      (w) => {
        if (!aktiv || !w?.modelle?.length) return;
        setFreiWahl(w);
        const gemerkt = startVerbindungRef.current;
        const treffer = gemerkt
          ? w.modelle.find((m) => m.verbindung === gemerkt.verbindung && m.modell === gemerkt.modell)
          : undefined;
        if (treffer) setGewaehltesFreiModell(treffer);
        else if (!gemerkt && w.gefuehrt) setGewaehltesFreiModell(w.gefuehrt);
      },
      () => {},
    );
    return () => {
      aktiv = false;
    };
  }, []);

  const standModelle: FreiModell[] = stand.modelle.map((m) => ({
    verbindung: stand.verbindung_id ?? stand.verbindung ?? "",
    modell: m.id,
    name: `${m.name} (${m.hinweis})`,
    veraltet: m.veraltet,
  }));
  const nutzeFreiListe = Boolean(freiWahl && freiWahl.modelle.length > 0);
  const aktFreiModell =
    gewaehltesFreiModell ??
    freiWahl?.gefuehrt ??
    freiWahl?.modelle.find((m) => m.modell === modell && (!stand.verbindung || m.verbindung_name === stand.verbindung)) ??
    freiWahl?.modelle.find((m) => m.modell === modell) ??
    null;

  // The last choice stays the default on this device.
  function waehle(neu: typeof wahl) {
    setWahl(neu);
    merkeWahl(neu);
  }

  function abschicken(e: FormEvent) {
    e.preventDefault();
    if (!modus) return;
    onWunsch({
      thema,
      modus,
      verbindung: nutzeFreiListe && aktFreiModell ? aktFreiModell.verbindung : undefined,
      modell: nutzeFreiListe && aktFreiModell ? aktFreiModell.modell : modell,
      aufwand,
      quelle: modus === "quelle" ? quelle : null,
    });
  }

  const startbar =
    stand.bereit &&
    !wechselLaeuft &&
    !(nutzeFreiListe && aktFreiModell?.veraltet) &&
    !!thema.trim() &&
    (modus !== "quelle" || quelle !== null);

  return (
    <form className="stapel gefuehrt-wunsch" onSubmit={abschicken}>
      <div className="gefuehrt-arten" role="group" aria-label={t("Sitzungsart", "Session type")}>
        {sitzungsarten(sprache).map((a) => (
          <span key={a.modus} className="gefuehrt-art">
            <button type="button" className={modus === a.modus ? "primaer" : undefined} aria-pressed={modus === a.modus} onClick={() => setModus(modus === a.modus ? null : a.modus)}>
              {a.name}
            </button>
            <InfoKnopf name={a.name} text={a.info} />
          </span>
        ))}
      </div>
      {modus && (
        <div className="karte stapel">
          {modus === "quelle" && (
            <label className="klein gedaempft stapel">
              <span>{t("Quelle", "Source")}</span>
              {stand.quellen.length > NEUESTE && (
                <input
                  type="search"
                  aria-label={t("Quelle suchen", "Search source")}
                  placeholder={t("Quelle suchen (Name oder Ordner)", "Search source (name or folder)")}
                  value={quellSuche}
                  onChange={(e) => setQuellSuche(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape" && quellSuche) {
                      e.preventDefault();
                      e.stopPropagation();
                      e.nativeEvent.stopPropagation();
                      setQuellSuche("");
                    }
                  }}
                />
              )}
              {quellSuche.trim() && angebot.length === 0 ? (
                <span role="status">
                  {t(`Keine PDF passt zu „${quellSuche.trim()}“.`, `No PDF matches "${quellSuche.trim()}".`)}
                </span>
              ) : stand.quellen.length > 0 ? (
                <select aria-label={t("Quelle", "Source")} value={quelle?.datei ?? ""} onChange={(e) => setQuelleDatei(e.target.value)}>
                  {angebot.map((q) => (
                    <option key={q.datei} value={q.datei}>
                      {q.mit_text || !q.seiten
                        ? q.titel
                        : t(`${q.titel} (${q.seiten} Seiten)`, `${q.titel} (${q.seiten} pages)`)}
                    </option>
                  ))}
                </select>
              ) : (
                <span>
                  {t(
                    "Noch keine PDF gefunden. Wähle unter Einstellungen › Dateien einen Vault oder lege sie nach quellen/dateien/ im Vault.",
                    "No PDF found yet. Choose a vault under Settings › Files or place files in quellen/dateien/ in the vault.",
                  )}
                </span>
              )}
            </label>
          )}
          <label className="etikett" htmlFor="gefuehrt-thema">
            {artVon(modus, sprache).frage}
          </label>
          <input
            id="gefuehrt-thema"
            type="text"
            value={thema}
            placeholder={artVon(modus, sprache).platzhalter}
            onChange={(e) => setThema(e.target.value)}
          />
          <div className="gefuehrt-wahl">
            <label className="klein gedaempft">
              {t("Modell", "Model")}{" "}
              {nutzeFreiListe && freiWahl ? (
                <ModellAuswahl
                  ariaLabel={t("Modell für die geführte Sitzung", "Model for the guided session")}
                  modelle={freiWahl.modelle}
                  wert={aktFreiModell ? modellSchluessel(aktFreiModell) : ""}
                  onWahl={(m) => {
                    if (!m) return;
                    setGewaehltesFreiModell(m);
                    waehle({ ...wahl, modell: m.modell });
                    if (onVerbindungWahl) {
                      const nr = ++wechselRef.current;
                      setWechselLaeuft(true);
                      void onVerbindungWahl({ verbindung: m.verbindung, modell: m.modell }).finally(() => {
                        if (nr === wechselRef.current) setWechselLaeuft(false);
                      });
                    }
                  }}
                />
              ) : (
                <ModellAuswahl
                  ariaLabel={t("Modell für die geführte Sitzung", "Model for the guided session")}
                  modelle={standModelle}
                  wert={modell}
                  wertSchluessel={(m) => m.modell}
                  eintragText={(m) => m.name}
                  onWahl={(m) => m && waehle({ ...wahl, modell: m.modell })}
                />
              )}
            </label>
            <label className="klein gedaempft">
              {t("Aufwand", "Effort")}{" "}
              <select value={aufwand} onChange={(e) => waehle({ ...wahl, aufwand: e.target.value })}>
                {stand.aufwaende.map((a) => (
                  <option key={a} value={a}>
                    {aufwandText(a, sprache)}
                  </option>
                ))}
              </select>
            </label>
            <button type="submit" className="primaer" disabled={!startbar}>
              {t("Los", "Start")}
            </button>
          </div>
        </div>
      )}
      {stand.budget && (
        <p className="gefuehrt-budget klein gedaempft">
          <span>
            {t(
              `${kosten(stand.budget.ausgegeben_usd, sprache)} von ${kosten(stand.budget.budget_usd, sprache)} Budget${zeitraumText(stand.budget.zeitraum, sprache)} ausgegeben`,
              `${kosten(stand.budget.ausgegeben_usd, sprache)} of ${kosten(stand.budget.budget_usd, sprache)} budget${zeitraumText(stand.budget.zeitraum, sprache)} spent`,
            )}
          </span>
          <BudgetLink />
        </p>
      )}
    </form>
  );
}

/** Before anything is paid: what the vault already has on the topic. */
function Angebot({
  wunsch,
  treffer,
  onStart,
  onZu,
  onLernpfad,
}: {
  wunsch: Wunsch;
  treffer: TutorTreffer[];
  onStart: (w: Wunsch, inhalte: readonly TutorTreffer[]) => void;
  onZu: () => void;
  onLernpfad: (t: TutorTreffer) => void;
}) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const pfade = lernpfade(treffer);
  return (
    <div className="karte stapel" role="region" aria-label={t("Fertiger Lernpfad", "Ready learning path")}>
      <h2>{t("Dazu gibt es einen fertigen Lernpfad", "There is already a learning path for this")}</h2>
      <ul className="gefuehrt-pfade">
        {pfade.map((p) => (
          <li key={p.lektion}>
            <button className="verweis" onClick={() => onLernpfad(p)}>
              {p.titel}
            </button>
            {p.thema_titel && p.thema_titel !== p.titel && <span className="klein gedaempft"> {p.thema_titel}</span>}
          </li>
        ))}
      </ul>
      <div className="gefuehrt-knoepfe">
        <button className="primaer" onClick={() => onLernpfad(pfade[0])}>
          {t("Lernpfad öffnen", "Open learning path")}
        </button>
        <button onClick={() => onStart(wunsch, treffer)}>
          {t("Mit Tutor, auf diesen Inhalten", "With tutor, using this material")}
        </button>
        <button onClick={() => onStart(wunsch, [])}>{t("Mit Tutor, ohne sie", "With tutor, without it")}</button>
        <button className="verweis" onClick={onZu}>
          {t("Abbrechen", "Cancel")}
        </button>
      </div>
    </div>
  );
}

/** A chat has no state to continue and its cost is not kept per chat, so it only says what and when. */
function zeilenInfo(s: TutorSitzungZeile, sprache: AppSprache): string {
  const teile =
    s.modus === "frei"
      ? ["Chat", datum(s.zuletzt, sprache)]
      : [
          artVon(s.modus, sprache).name,
          datum(s.zuletzt, sprache),
          s.beendet ? uebersetze(sprache, "beendet", "finished") : uebersetze(sprache, "fortsetzen", "continue"),
          kosten(s.kosten_usd, sprache),
        ];
  return teile.filter(Boolean).join(" · ");
}

/** Second click to confirm: the app has no way back from here. */
function ChatLoeschen({ thema, onLoeschen }: { thema: string; onLoeschen: () => void }) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const [frage, setFrage] = useState(false);
  if (!frage) {
    return (
      <button
        className="verweis klein"
        aria-label={t(`Chat „${thema}“ löschen`, `Delete chat "${thema}"`)}
        onClick={() => setFrage(true)}
      >
        {t("Löschen", "Delete")}
      </button>
    );
  }
  return (
    <span className="gefuehrt-chat-frage klein">
      <button className="verweis" onClick={onLoeschen}>
        {t("Wirklich löschen", "Confirm delete")}
      </button>
      <button className="verweis" onClick={() => setFrage(false)}>
        {t("Behalten", "Keep")}
      </button>
    </span>
  );
}

function Fruehere({
  stand,
  onOeffne,
  onChat,
  onChatLoeschen,
}: {
  stand: GefuehrtStand;
  onOeffne: (id: string) => void;
  onChat?: (id: string) => void;
  onChatLoeschen?: (id: string) => void;
}) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const [suche, setSuche] = useState("");
  const sichtbareSitzungen = stand.sitzungen.filter((s) => !istKartenVerbessern(s.thema));
  const gefunden = filtereSitzungen(sichtbareSitzungen, suche);
  const zeilen = suche.trim() ? gefunden : gefunden.slice(0, MAX_ZEILEN);
  return (
    <div className="stapel">
      <h2>{t("Frühere Sitzungen", "Earlier sessions")}</h2>
      {sichtbareSitzungen.length === 0 ? (
        <p className="klein gedaempft">{t("Noch keine Sitzung.", "No sessions yet.")}</p>
      ) : (
        <>
          <input
            type="search"
            aria-label={t("Sitzungen durchsuchen", "Search sessions")}
            placeholder={t("Suchen", "Search")}
            value={suche}
            onChange={(e) => setSuche(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape" && suche) {
                e.preventDefault();
                e.stopPropagation();
                e.nativeEvent.stopPropagation();
                setSuche("");
              }
            }}
          />
          <ul className="gefuehrt-liste">
            {zeilen.map((s) => (
              <li key={s.id} className="gefuehrt-eintrag">
                <button className="gefuehrt-zeile" onClick={() => (s.modus === "frei" ? onChat?.(s.id) : onOeffne(s.id))}>
                  <span className="gefuehrt-zeile-text">{s.thema}</span>
                  {s.kernaussage && <span className="gefuehrt-zeile-text klein gedaempft">{s.kernaussage}</span>}
                  <span className="klein gedaempft">{zeilenInfo(s, sprache)}</span>
                </button>
                {s.modus === "frei" && onChatLoeschen && <ChatLoeschen thema={s.thema} onLoeschen={() => onChatLoeschen(s.id)} />}
              </li>
            ))}
          </ul>
          {zeilen.length === 0 && <p className="klein gedaempft">{t("Keine Sitzung passt zur Suche.", "No session matches the search.")}</p>}
        </>
      )}
    </div>
  );
}
