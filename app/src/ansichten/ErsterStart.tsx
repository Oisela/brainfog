import { useEffect, useState, type ReactNode } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { VerbindungTesten } from "../tutor/VerbindungTesten";
import { neueVerbindung, tauriVerbindungenApi, type VerbindungenApi, type VerbindungenStand } from "../tutor/verbindungen";
import { claudeBereit, dateienApi, nurClaude, type DateiVault, type Eingerichtet } from "./ersterStartLogik";
import "./erster-start.css";

type Gewaehlt = Eingerichtet & { pfad: string };

interface Props {
  /** 3 when only "Claude verbinden" is left (the hint at the top). */
  seite?: 1 | 3;
  /** `einlesen`: the vaults to read in now; `claude`: a connection is ready. */
  onFertig: (einlesen: string[], claude: boolean) => void;
  api?: typeof dateienApi;
  verbindungen?: VerbindungenApi;
}

const name = (pfad: string) => pfad.split(/[\\/]/).filter(Boolean).at(-1) ?? pfad;

/**
 * The first start in three pages: the folders that are vaults, which top-level folders are Cortex,
 * then Claude. Everything is stored as it is chosen (the core writes the log); only the Cortex
 * ticks wait for "Weiter", so "Keine" can undo "Alle".
 */
export function ErsterStart({ seite: start = 1, onFertig, api = dateienApi, verbindungen = tauriVerbindungenApi }: Props) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const [seite, setSeite] = useState<1 | 2 | 3>(start);
  const [gewaehlt, setGewaehlt] = useState<Gewaehlt[]>([]);
  const [anderswo, setAnderswo] = useState<DateiVault[]>([]);
  const [ordner, setOrdner] = useState<Record<string, string[]>>({});
  const [cortex, setCortex] = useState<Set<string>>(new Set());
  const [fehler, setFehler] = useState<string | null>(null);
  const [laeuft, setLaeuft] = useState(false);
  // A folder set up elsewhere goes from the shared log, so on every device: that takes a second click.
  const [frage, setFrage] = useState<string | null>(null);

  useEffect(() => {
    if (start !== 1) return;
    api.vaults().then(
      (v) => {
        setAnderswo(v.filter((d) => !d.pfad));
        // Run once more from the settings: what is set up here stands there already, so "Weiter" works at once.
        const hier = v.flatMap((d) => (d.pfad ? [{ id: d.id, pfad: d.pfad, schon_bekannt: true }] : []));
        setGewaehlt((g) => [...hier.filter((h) => !g.some((x) => x.id === h.id)), ...g]);
      },
      () => {},
    );
  }, [api, start]);

  async function hinzufuegen() {
    const pfad = await open({ directory: true, title: t("Ordner als Vault wählen", "Choose folder as vault") });
    if (typeof pfad !== "string") return;
    try {
      const e = await api.einrichten(pfad);
      setGewaehlt((g) => [...g.filter((x) => x.id !== e.id), { ...e, pfad }]);
      setAnderswo((a) => a.filter((d) => d.id !== e.id));
      setFehler(null);
    } catch (e) {
      setFehler(
        t(`Ordner konnte nicht hinzugefügt werden: ${String(e)}`, `Could not add folder: ${String(e)}`),
      );
    }
  }

  async function entfernen(id: string) {
    try {
      await api.entfernen(id);
      setGewaehlt((g) => g.filter((x) => x.id !== id));
      setFehler(null);
    } catch (e) {
      setFehler(String(e));
    }
  }

  async function weiterZuCortex() {
    if (nurClaude(gewaehlt)) return setSeite(3);
    setLaeuft(true);
    try {
      const neu = gewaehlt.filter((g) => !g.schon_bekannt);
      const listen = await Promise.all(neu.map((g) => api.ordner(g.id)));
      setOrdner(Object.fromEntries(neu.map((g, i) => [g.id, listen[i]])));
      setFehler(null);
      setSeite(2);
    } catch (e) {
      setFehler(String(e));
    } finally {
      setLaeuft(false);
    }
  }

  async function cortexSetzen() {
    setLaeuft(true);
    try {
      // Only folders still on the page: a vault removed after going back takes its ticks along.
      for (const k of alle.filter((x) => cortex.has(x))) {
        const [id, o] = JSON.parse(k) as [string, string];
        await api.cortex(id, o);
      }
      setFehler(null);
      setSeite(3);
    } catch (e) {
      setFehler(
        t(`Cortex konnte nicht gesetzt werden: ${String(e)}`, `Could not set Cortex: ${String(e)}`),
      );
    } finally {
      setLaeuft(false);
    }
  }

  const alle = Object.entries(ordner).flatMap(([id, liste]) => liste.map((o) => JSON.stringify([id, o])));
  const umschalten = (k: string) =>
    setCortex((c) => {
      const n = new Set(c);
      if (!n.delete(k)) n.add(k);
      return n;
    });

  return (
    <main className="start erster-start" data-testid={`erster-start-${seite}`}>
      {start === 1 && <p className="etikett">{t(`Schritt ${seite} von 3`, `Step ${seite} of 3`)}</p>}
      {seite === 1 && (
        <>
          <h1>{t("Wo sind deine Vaults?", "Where are your vaults?")}</h1>
          {gewaehlt.length > 0 && (
            <ul className="es-liste">
              {gewaehlt.map((g) => (
                <li key={g.id}>
                  <span className="mono">{g.pfad}</span>
                  {g.schon_bekannt && (
                    <span className="gedaempft klein">{t("schon eingerichtet", "already set up")}</span>
                  )}
                  {frage === g.id ? (
                    <>
                      <button type="button" onClick={() => void entfernen(g.id)}>
                        {t("Auf allen Geräten entfernen", "Remove on all devices")}
                      </button>
                      <button type="button" onClick={() => setFrage(null)}>
                        {t("Behalten", "Keep")}
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => (g.schon_bekannt ? setFrage(g.id) : void entfernen(g.id))}
                      aria-label={t(`${name(g.pfad)} entfernen`, `Remove ${name(g.pfad)}`)}
                    >
                      {t("Entfernen", "Remove")}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {anderswo.length > 0 && (
            <p className="gedaempft klein">
              {t(
                `Auf einem anderen Gerät eingerichtet: ${anderswo.map((d) => d.name).join(", ")}. Wähle hier seinen Ordner.`,
                `Set up on another device: ${anderswo.map((d) => d.name).join(", ")}. Choose its folder here.`,
              )}
            </p>
          )}
          <p>
            <button type="button" onClick={() => void hinzufuegen()} autoFocus>
              {t("Ordner hinzufügen", "Add folder")}
            </button>
          </p>
          <Fuss fehler={fehler}>
            <button type="button" className="primaer" disabled={gewaehlt.length === 0 || laeuft} onClick={() => void weiterZuCortex()}>
              {t("Weiter", "Next")}
            </button>
          </Fuss>
        </>
      )}
      {seite === 2 && (
        <>
          <h1>{t("Welche Ordner sind Cortex?", "Which folders are Cortex?")}</h1>
          <p className="gedaempft klein">
            {t(
              "Ein Cortex ist ein Lernordner, für den die App Themen, Lektionen und Karten anlegt; andere Ordner bleiben nur sichtbar.",
              "A Cortex is a learning folder where the app creates topics, lessons, and cards; other folders remain visible only.",
            )}
          </p>
          <p className="zeile-knoepfe">
            <button type="button" onClick={() => setCortex(new Set(alle))}>
              {t("Alle", "All")}
            </button>
            <button type="button" onClick={() => setCortex(new Set())}>
              {t("Keine", "None")}
            </button>
          </p>
          {gewaehlt
            .filter((g) => ordner[g.id])
            .map((g) => (
              <section key={g.id} aria-labelledby={`es-${g.id}`}>
                <h2 id={`es-${g.id}`}>{name(g.pfad)}</h2>
                {ordner[g.id].length === 0 ? (
                  <p className="gedaempft">
                    {t("Keine Ordner auf der obersten Ebene.", "No folders at the top level.")}
                  </p>
                ) : (
                  <ul className="es-liste">
                    {ordner[g.id].map((o) => {
                      const k = JSON.stringify([g.id, o]);
                      return (
                        <li key={o}>
                          <label>
                            <input type="checkbox" checked={cortex.has(k)} onChange={() => umschalten(k)} />
                            {o}
                          </label>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            ))}
          <Fuss fehler={fehler}>
            <button type="button" onClick={() => setSeite(1)}>
              {t("Zurück", "Back")}
            </button>
            <button type="button" className="primaer" disabled={laeuft} onClick={() => void cortexSetzen()}>
              {t("Weiter", "Next")}
            </button>
          </Fuss>
        </>
      )}
      {seite === 3 && (
        <ClaudeVerbinden
          api={verbindungen}
          onFertig={(ok) => onFertig(gewaehlt.map((g) => g.id), ok)}
        />
      )}
    </main>
  );
}

function Fuss({ fehler, children }: { fehler: string | null; children: ReactNode }) {
  return (
    <>
      {fehler && (
        <p className="fehler" role="alert">
          {fehler}
        </p>
      )}
      <p className="zeile-knoepfe es-fuss">{children}</p>
    </>
  );
}

/** Subscription, Anthropic API key, and OpenRouter (1-Key all-in-one) side by side. Skippable: "Fertig" always works. */
function ClaudeVerbinden({ api, onFertig }: { api: VerbindungenApi; onFertig: (ok: boolean) => void }) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const [stand, setStand] = useState<VerbindungenStand | null>(null);
  const [key, setKey] = useState("");
  const [orKey, setOrKey] = useState("");
  const [orNormal, setOrNormal] = useState("");
  const [orSchnell, setOrSchnell] = useState("");
  const [fehler, setFehler] = useState<string | null>(null);

  useEffect(() => {
    api.lesen().then(
      (s) => {
        setStand(s);
        const orArt = s.arten.find((a) => a.art === "openrouter");
        const orDa = s.daten.verbindungen.find((v) => v.art === "openrouter");
        if (orArt) {
          setOrNormal(orDa?.modelle.normal ?? orArt.modelle[0]?.id ?? "");
          setOrSchnell(orDa?.modelle.schnell ?? (orArt.modelle[1] ?? orArt.modelle[0])?.id ?? "");
        }
      },
      (e) => setFehler(String(e)),
    );
  }, [api]);

  /** Whether the currently assigned `frei` connection is already usable. */
  function freiBereit(s: VerbindungenStand): boolean {
    const id = s.daten.tutoren.frei;
    if (!id) return false;
    const v = s.daten.verbindungen.find((x) => x.id === id);
    if (!v) return false;
    if (v.art === "claude-abo") return s.abo_angemeldet === true;
    return !v.schluessel || s.schluessel_da[v.id] === true;
  }

  /** The connection of `art`, created first if there is none; the free tutor takes it if it has no ready one. */
  async function verbindung(s: VerbindungenStand, art: string, modelle?: { normal: string; schnell: string }) {
    const da = s.daten.verbindungen.find((v) => v.art === art);
    const d = s.daten;
    if (da) {
      const aktualisiert = modelle ? { ...da, modelle: { ...da.modelle, ...modelle } } : da;
      const tutoren = freiBereit(s) ? d.tutoren : { ...d.tutoren, frei: da.id };
      if (modelle || tutoren !== d.tutoren) {
        await api.speichern({
          ...d,
          verbindungen: d.verbindungen.map((x) => (x.id === da.id ? aktualisiert : x)),
          tutoren,
        });
      }
      return aktualisiert;
    }
    const wahl = s.arten.find((a) => a.art === art);
    if (!wahl) {
      throw new Error(
        t(
          "Diese Art ist in dieser Fassung der App nicht eingebaut.",
          "This connection type is not included in this build of the app.",
        ),
      );
    }
    const basis = neueVerbindung(wahl, s.daten.verbindungen);
    const v = modelle ? { ...basis, modelle: { ...basis.modelle, ...modelle } } : basis;
    const tutoren = freiBereit(s) ? d.tutoren : { ...d.tutoren, frei: v.id };
    await api.speichern({ ...d, verbindungen: [...d.verbindungen, v], tutoren });
    return v;
  }

  async function verbinde(art: string, schluessel?: string, modelle?: { normal: string; schnell: string }) {
    if (!stand) return;
    try {
      const v = await verbindung(stand, art, modelle);
      if (schluessel) await api.keySetzen(v.id, schluessel);
      setStand(await api.lesen());
      if (art === "openrouter") setOrKey("");
      else setKey("");
      setFehler(null);
    } catch (e) {
      setFehler(String(e));
    }
  }

  const zustand = (art: string) =>
    stand && claudeBereit(stand, art) ? (
      <span className="status status-geloest">{t("Verbunden", "Connected")}</span>
    ) : (
      <span className="status status-offen">{t("Nicht verbunden", "Not connected")}</span>
    );
  const abo = stand?.arten.some((a) => a.art === "claude-abo") ?? false;
  const aboDa = stand?.daten.verbindungen.some((v) => v.art === "claude-abo") ?? false;
  const openrouterArt = stand?.arten.find((a) => a.art === "openrouter") ?? null;
  const orNormalTrim = orNormal.trim();
  const orSchnellTrim = orSchnell.trim();
  const orGueltig = Boolean(orKey.trim() && orNormalTrim && orSchnellTrim);

  return (
    <>
      <h1>{t("Claude verbinden", "Connect Claude")}</h1>
      {stand?.kaputt ? (
        <p className="fehler">
          {t(
            `Die Verbindungen lassen sich nicht lesen (${stand.kaputt}). Lege sie unter Einstellungen › Verbindungen neu an.`,
            `Connections could not be read (${stand.kaputt}). Recreate them under Settings › Connections.`,
          )}
        </p>
      ) : (
        <div className="es-wahl">
          <section className="karte stapel" aria-labelledby="es-abo">
            <h2 id="es-abo">{t("Abo", "Subscription")}</h2>
            {zustand("claude-abo")}
            {aboDa && <Testen api={api} stand={stand} art="claude-abo" />}
            {!stand || aboDa ? null : abo ? (
              <button type="button" onClick={() => void verbinde("claude-abo")}>
                {t("Abo verbinden", "Connect subscription")}
              </button>
            ) : (
              <p className="gedaempft klein">
                {t("In dieser Fassung der App nicht eingebaut.", "Not included in this build of the app.")}
              </p>
            )}
          </section>
          <section className="karte stapel" aria-labelledby="es-api">
            <h2 id="es-api">{t("API-Schlüssel", "API key")}</h2>
            {zustand("anthropic-api")}
            {stand && claudeBereit(stand, "anthropic-api") && <Testen api={api} stand={stand} art="anthropic-api" />}
            {stand && !claudeBereit(stand, "anthropic-api") && (
              <form
                className="zeile-knoepfe"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (key.trim()) void verbinde("anthropic-api", key.trim());
                }}
              >
                <input
                  className="key-feld"
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="sk-ant-…"
                  aria-label={t("API-Schlüssel", "API key")}
                  value={key}
                  onChange={(e) => setKey(e.target.value)}
                />
                <button type="submit" disabled={!key.trim()}>
                  {t("Hinterlegen", "Save key")}
                </button>
              </form>
            )}
          </section>
          {openrouterArt && (
            <section className="karte stapel es-openrouter" aria-labelledby="es-openrouter">
              <h2 id="es-openrouter">
                {t("OpenRouter (1-Schlüssel-Komplettlösung)", "OpenRouter (1-key all-in-one)")}
              </h2>
              <p className="gedaempft klein">
                {t(
                  "Ein einziger API-Schlüssel für Tutor, Vorbereitung, Korrektur und Einstufung.",
                  "One API key for tutor, preparation, grading, and placement.",
                )}
              </p>
              {zustand("openrouter")}
              {stand && claudeBereit(stand, "openrouter") && <Testen api={api} stand={stand} art="openrouter" />}
              {stand && !claudeBereit(stand, "openrouter") && (
                <form
                  className="stapel"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (orGueltig) {
                      void verbinde("openrouter", orKey.trim(), { normal: orNormalTrim, schnell: orSchnellTrim });
                    }
                  }}
                >
                  <div className="es-or-raster">
                    <label htmlFor="es-or-normal">{t("Modell normal", "Standard model")}</label>
                    <div className="or-modell-feld">
                      <input
                        id="es-or-normal"
                        type="text"
                        className="mono"
                        autoComplete="off"
                        spellCheck={false}
                        placeholder={t("z. B. anthropic/claude-sonnet-4", "e.g. anthropic/claude-sonnet-4")}
                        value={orNormal}
                        onChange={(e) => setOrNormal(e.target.value)}
                      />
                      <div
                        className="or-presets"
                        role="group"
                        aria-label={t("Vorlagen für Modell normal", "Presets for standard model")}
                      >
                        {openrouterArt.modelle.map((m) => (
                          <button
                            key={m.id}
                            type="button"
                            className="or-preset"
                            aria-pressed={orNormalTrim === m.id}
                            onClick={() => setOrNormal(m.id)}
                          >
                            {m.name}
                          </button>
                        ))}
                      </div>
                    </div>
                    <label htmlFor="es-or-schnell">{t("Modell schnell", "Fast model")}</label>
                    <div className="or-modell-feld">
                      <input
                        id="es-or-schnell"
                        type="text"
                        className="mono"
                        autoComplete="off"
                        spellCheck={false}
                        placeholder={t("z. B. google/gemini-2.5-flash", "e.g. google/gemini-2.5-flash")}
                        value={orSchnell}
                        onChange={(e) => setOrSchnell(e.target.value)}
                      />
                      <div
                        className="or-presets"
                        role="group"
                        aria-label={t("Vorlagen für Modell schnell", "Presets for fast model")}
                      >
                        {openrouterArt.modelle.map((m) => (
                          <button
                            key={m.id}
                            type="button"
                            className="or-preset"
                            aria-pressed={orSchnellTrim === m.id}
                            onClick={() => setOrSchnell(m.id)}
                          >
                            {m.name}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                  <div className="zeile-knoepfe">
                    <input
                      className="key-feld"
                      type="password"
                      autoComplete="off"
                      spellCheck={false}
                      placeholder="sk-or-v1-…"
                      aria-label={t("OpenRouter API-Schlüssel", "OpenRouter API key")}
                      value={orKey}
                      onChange={(e) => setOrKey(e.target.value)}
                    />
                    <button type="submit" disabled={!orGueltig}>
                      {t("OpenRouter verbinden", "Connect OpenRouter")}
                    </button>
                  </div>
                </form>
              )}
            </section>
          )}
        </div>
      )}
      <Fuss fehler={fehler}>
        <button type="button" className="primaer" onClick={() => onFertig(stand !== null && claudeBereit(stand))}>
          {t("Fertig", "Done")}
        </button>
      </Fuss>
      {stand && !claudeBereit(stand) && (
        <p className="gedaempft klein">
          {t(
            "Geht auch später, dann erinnert dich oben ein Hinweis.",
            "You can also do this later; a banner at the top will remind you.",
          )}
        </p>
      )}
    </>
  );
}

/** "Verbindung testen" for the first connection of a kind. */
function Testen({ api, stand, art }: { api: VerbindungenApi; stand: VerbindungenStand | null; art: string }) {
  const v = stand?.daten.verbindungen.find((v) => v.art === art);
  return v ? <VerbindungTesten api={api} id={v.id} /> : null;
}
