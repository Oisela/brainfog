import { useEffect, useRef, useState } from "react";
import { Hilfe } from "../design/Hilfe";
import { linkOeffnen } from "../link/oeffnen";
import { appLocale, leseAppSprache, uebersetze, useAppSprache, type AppSprache } from "../einstellungen/appSprache";
import { GespeichertMarke, useGespeichert } from "../einstellungen/gespeichert";
import { DecisionRouterEinstellung } from "../einstellungen/DecisionRouterEinstellung";
import { FallbackEinstellung } from "../einstellungen/FallbackEinstellung";
import { Zeile } from "../einstellungen/Zeile";
import { budgetAusEingabe } from "./BudgetEinstellung";
import { zeitraumText } from "./gefuehrt/BudgetLink";
import type { Budgetstand } from "./typen";
import { Modellwahl } from "./frei/modellwahl.platz";
import { freiSteuerung } from "./frei/steuerung";
import { EigenerServerFelder } from "./EigenerServer";
import { VerbindungTesten } from "./VerbindungTesten";
import {
  EMPFOHLEN_ABZEICHEN,
  EMPFOHLENE_PROFILE,
  passendesProfil,
  profilAnwenden,
  profilFuerArt,
  profilTextFuerArt,
  profilZiel,
  type EmpfohlenProfil,
} from "./empfohleneProfile";
import {
  ART_EIGENER_SERVER,
  istGehirn,
  istKostenpflichtig,
  neueVerbindung,
  nutzer,
  ohne,
  openrouterAuswahl,
  openrouterModellGueltig,
  standardVerbindung,
  STANDARD_KONTO,
  tauriVerbindungenApi,
  VERBINDUNGEN_GEAENDERT,
  type ArtWahl,
  type Verbindung,
  type Verbindungen,
  type VerbindungenApi,
  type VerbindungenStand,
} from "./verbindungen";

const STANDARD_HILFE_DE =
  "Korrektur, KI-Probeprüfung, Blatt-Lesen und das Tutor-Panel in der Lektion nutzen diese Verbindung (z. B. deinen OpenRouter-Schlüssel oder die Standard-API-Verbindung).";
const STANDARD_HILFE_EN =
  "Grading, AI mock exams, sheet reading, and the tutor panel in lessons use this connection (e.g. your OpenRouter key or the default API connection).";
const standardHilfe = (sprache: AppSprache) => uebersetze(sprache, STANDARD_HILFE_DE, STANDARD_HILFE_EN);

/** "Opus 5.5" for "claude-opus-5-5"; an id this build does not know stays as it is. */
function modellName(art: ArtWahl | null, id: string): string {
  const m = art?.modelle.find((m) => m.id === id) ?? art?.live?.find((m) => m.id === id);
  return m?.name.replace(/^Claude /, "") ?? id;
}

/** "28.12., 16:40" (DE) or "12/28, 04:40 PM" (EN) for the time a model list was fetched. */
const abrufZeit = (s: number, sprache: AppSprache = leseAppSprache()) =>
  new Date(s * 1000).toLocaleString(appLocale(sprache), { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

const ART_NAMEN: Record<string, string> = {
  "anthropic-api": "Anthropic-API",
  "openai-api": "ChatGPT-API",
  "openai-abo": "ChatGPT-Abo",
  "google-api": "Gemini-API",
  openrouter: "OpenRouter",
  "claude-abo": "Claude-Abo",
  [ART_EIGENER_SERVER]: "Eigener Server",
  elevenlabs: "ElevenLabs",
};
const ART_NAMEN_EN: Record<string, string> = {
  "anthropic-api": "Anthropic API",
  "openai-api": "ChatGPT API",
  "openai-abo": "ChatGPT Subscription",
  "google-api": "Gemini API",
  openrouter: "OpenRouter",
  "claude-abo": "Claude Subscription",
  [ART_EIGENER_SERVER]: "Own server",
  elevenlabs: "ElevenLabs",
};
const artName = (art: string, sprache: AppSprache = leseAppSprache()) =>
  (sprache === "en" ? ART_NAMEN_EN[art] : ART_NAMEN[art]) ?? art;

/** Where each kind that needs a key hands one out, so nobody has to search for it (#1327). */
export const SCHLUESSEL_SEITEN: Record<string, string> = {
  "anthropic-api": "https://console.anthropic.com/settings/keys",
  "openai-api": "https://platform.openai.com/api-keys",
  "google-api": "https://aistudio.google.com/apikey",
  openrouter: "https://openrouter.ai/keys",
  elevenlabs: "https://elevenlabs.io/app/settings/api-keys",
};
const keyPlatzhalter = (art: string, sprache: AppSprache = leseAppSprache()) =>
  art === "anthropic-api"
    ? "sk-ant-…"
    : art === "openai-api"
      ? "sk-…"
      : art === "openrouter"
        ? "sk-or-v1-…"
        : uebersetze(sprache, "API-Schlüssel", "API key");

/**
 * Settings › Verbindungen: the ways to a model on this device as a list, and which tutor takes
 * which. Every change is stored at once and says so at its row; keys go straight to the keychain
 * and never come back.
 */
/** The panel turns grey or ready with its connection, and the hint at the top checks again. */
function geaendert() {
  void freiSteuerung.lade();
  window.dispatchEvent(new Event(VERBINDUNGEN_GEAENDERT));
}

export function VerbindungenEinstellung({ api = tauriVerbindungenApi }: { api?: VerbindungenApi }) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const [stand, setStand] = useState<VerbindungenStand | null>(null);
  const [zeile, setZeile] = useState<{ text: string; fehler: boolean } | null>(null);
  const [neuFehler, setNeuFehler] = useState<string | null>(null);
  const [offen, setOffen] = useState<string | null>(null);
  const [budget, setBudget] = useState<Budgetstand | null>(null);
  const { melde } = useGespeichert();
  const aktivRef = useRef(true);

  useEffect(() => {
    aktivRef.current = true;
    return () => {
      aktivRef.current = false;
    };
  }, []);

  useEffect(() => {
    let aktiv = true;
    api.lesen().then(
      (s) => {
        if (!aktiv) return;
        setStand(s);
        // Old or missing model lists are fetched in the background; the page never waits for it.
        // A refresh already running at start may have written the cache meanwhile (`geaendert`
        // false, but a newer stand than the one read): reload then too.
        const anfangs = s.modelle_abgerufen ?? null;
        api.modelleAktualisieren?.(false).then(
          (r) => {
            if (aktiv && (r.geaendert || r.abgerufen !== anfangs)) {
              api.lesen().then(
                (s) => {
                  if (!aktiv) return;
                  setStand(s);
                  window.dispatchEvent(new Event(VERBINDUNGEN_GEAENDERT));
                },
                () => {},
              );
            }
          },
          () => {},
        );
      },
      (e) => aktiv && setZeile({ text: String(e), fehler: true }),
    );
    // Without a vault there is no budget; the rows then simply show none.
    api.budget().then(
      (b) => aktiv && setBudget(b),
      () => {},
    );
    return () => {
      aktiv = false;
    };
  }, [api]);

  if (!stand) {
    return zeile ? (
      <p className="fehler klein">{zeile.text}</p>
    ) : (
      <p className="gedaempft klein">{t("Verbindungen werden gelesen …", "Loading connections …")}</p>
    );
  }
  if (stand.kaputt) {
    return (
      <Kaputt
        grund={stand.kaputt}
        onNeu={async () => {
          const name = await api.neuAnlegen();
          setStand(await api.lesen());
          melde("v-liste");
          setZeile({
            text: t(
              `Neu angelegt. Die alte Datei liegt daneben als ${name}.`,
              `Created anew. The old file stays alongside as ${name}.`,
            ),
            fehler: false,
          });
          geaendert();
        }}
      />
    );
  }
  const { daten, arten } = stand;
  const standard = standardVerbindung(daten, stand.schluessel_da);

  async function speichereOderFehler(neu: Verbindungen, wo: string): Promise<string | null> {
    try {
      await api.speichern(neu);
      setStand((s) => s && { ...s, daten: neu });
      setZeile(null);
      melde(wo);
      geaendert();
      return null;
    } catch (e) {
      return String(e);
    }
  }

  async function speichere(neu: Verbindungen, wo: string): Promise<boolean> {
    const fehler = await speichereOderFehler(neu, wo);
    if (fehler) setZeile({ text: fehler, fehler: true });
    return fehler === null;
  }

  const aendere = (v: Verbindung) =>
    void speichere({ ...daten, verbindungen: daten.verbindungen.map((x) => (x.id === v.id ? v : x)) }, `v-${v.id}`);

  // The error goes back to the row, next to the key field: under the list it is out of sight.
  async function schluessel(id: string, key: string | null): Promise<string | null> {
    try {
      await (key === null ? api.keyEntfernen(id) : api.keySetzen(id, key));
      setStand((s) => s && { ...s, schluessel_da: { ...s.schluessel_da, [id]: key !== null } });
      setZeile(null);
      melde(`v-${id}`);
      geaendert();
      return null;
    } catch (e) {
      return String(e);
    }
  }

  /** An own server with a checked address; the shell drops the key of the address before. */
  async function speichereServer(v: Verbindung, key: string): Promise<string | null> {
    const fehler =
      (await speichereOderFehler(
        { ...daten, verbindungen: daten.verbindungen.map((x) => (x.id === v.id ? v : x)) },
        `v-${v.id}`,
      )) ?? (key ? await schluessel(v.id, key) : null);
    await api.lesen().then((s) => aktivRef.current && setStand(s), () => {});
    return fehler;
  }

  async function grenze(id: string, usd: number | null) {
    try {
      setBudget(await api.grenzeSetzen(id, usd));
      setZeile(null);
      melde(`v-${id}`);
    } catch (e) {
      setZeile({ text: String(e), fehler: true });
    }
  }

  // `verbindung_testen` reads the OS keychain and updates `known_key` (and CLI sign-in); reload
  // the status slice immediately so rows like ElevenLabs never stay on "Schlüssel ungeprüft".
  function nachTest(v: Verbindung, gut: boolean) {
    if (gut && v.schluessel) {
      setStand((s) => s && { ...s, schluessel_da: { ...s.schluessel_da, [v.id]: true } });
    }
    api.lesen().then(
      (s) => {
        if (!aktivRef.current) return;
        setStand((alt) => {
          const schluessel_da =
            gut && v.schluessel && s.schluessel_da[v.id] === undefined
              ? { ...s.schluessel_da, [v.id]: true }
              : s.schluessel_da;
          return alt ? { ...alt, schluessel_da, abo_angemeldet: s.abo_angemeldet } : { ...s, schluessel_da };
        });
        geaendert();
      },
      () => {
        if (aktivRef.current && gut && v.schluessel) geaendert();
      },
    );
  }

  const tutor = (welcher: "frei" | "gefuehrt", wert: string) =>
    void speichere({ ...daten, tutoren: { ...daten.tutoren, [welcher]: wert || undefined } }, `z-${welcher}`);

  const artVon = (v: Verbindung) => arten.find((a) => a.art === v.art) ?? null;
  const gehirne = daten.verbindungen.filter((v) => {
    const a = artVon(v);
    return !a || istGehirn(a);
  });
  const eigeneOptionen = gehirne.filter((v) => v.art === ART_EIGENER_SERVER);
  const aboOptionen = gehirne.filter((v) => !istKostenpflichtig(v) && v.art !== ART_EIGENER_SERVER);
  const apiOptionen = gehirne.filter((v) => istKostenpflichtig(v));
  const verbindungsOption = (v: Verbindung) => (
    <option key={v.id} value={v.id} disabled={!artVon(v)}>
      {`${v.name} (${modellName(artVon(v), v.modelle.normal)})`}
    </option>
  );
  const optionen = (
    <>
      {aboOptionen.length > 0 && <optgroup label={t("Abo", "Subscription")}>{aboOptionen.map(verbindungsOption)}</optgroup>}
      {apiOptionen.length > 0 && <optgroup label="API">{apiOptionen.map(verbindungsOption)}</optgroup>}
      {eigeneOptionen.length > 0 && (
        <optgroup label={t("Eigener Server", "Own server")}>{eigeneOptionen.map(verbindungsOption)}</optgroup>
      )}
    </>
  );
  const liveSignatur = arten
    .map((a) => `${a.art}:${(a.live ?? []).map((m) => `${m.id}=${m.name}`).join(",")}`)
    .join("|");
  const modellSignatur = [
    stand.modelle_abgerufen ?? "",
    liveSignatur,
    ...daten.verbindungen.map(
      (v) => `${v.id}:${v.name}:${v.modelle.normal}:${v.modelle.schnell}:${(v.modelle.auswahl ?? []).join(",")}`,
    ),
  ].join("|");

  return (
    <>
      <section className="breit" aria-labelledby="h-verbindungen" data-testid="verbindungen">
        <h2 id="h-verbindungen">
          <Hilfe
            name={t("Deine Verbindungen", "Your connections")}
            text={t(
              "Je Zeile ein Weg zu einem Modell, etwa ein API-Schlüssel oder ein Abo. Ein Klick öffnet Name, Modelle und Schlüssel. Gilt nur auf diesem Gerät.",
              "Each row is a way to reach a model, such as an API key or a subscription. Click to edit name, models, and key. Applies to this device only.",
            )}
          >
            {t("Deine Verbindungen", "Your connections")}
          </Hilfe>
        </h2>
        {daten.verbindungen.length === 0 ? (
          <p className="gedaempft">
            {t(
              "Noch keine Verbindung. Leg eine an, dann kann der Tutor antworten.",
              "No connection yet. Add one so the tutor can reply.",
            )}
          </p>
        ) : (
          <ul className="vliste">
            {daten.verbindungen.map((v) => (
              <VerbindungZeile
                key={v.id}
                v={v}
                art={artVon(v)}
                istStandard={v === standard}
                nutzung={nutzer(daten, v.id)}
                schluesselDa={stand.schluessel_da[v.id]}
                aboAngemeldet={stand.abo_angemeldet === true}
                api={api}
                offen={offen === v.id}
                onOffen={() => setOffen(offen === v.id ? null : v.id)}
                onAendere={aendere}
                serverOffen={stand.server_offen?.includes(v.id) === true}
                onServer={speichereServer}
                onLoesche={() => {
                  setOffen(null);
                  void speichere(ohne(daten, v.id), "v-liste");
                }}
                onSchluessel={(k) => schluessel(v.id, k)}
                onGetestet={(gut) => nachTest(v, gut)}
                budget={budget}
                onGrenze={(usd) => void grenze(v.id, usd)}
              />
            ))}
          </ul>
        )}
        <NeueVerbindung
          api={api}
          arten={arten}
          vorhanden={daten.verbindungen}
          fehler={neuFehler}
          onFehlerWeg={() => setNeuFehler(null)}
          onAnlegen={async (v, key) => {
            const freiId = daten.tutoren.frei;
            const freiFehlt =
              !freiId ||
              (Boolean(key?.trim()) &&
                v.art === "openrouter" &&
                stand.schluessel_da[freiId] === false);
            const tutoren = freiFehlt ? { ...daten.tutoren, frei: v.id } : daten.tutoren;
            const fehler = await speichereOderFehler(
              { ...daten, verbindungen: [...daten.verbindungen, v], tutoren },
              "v-liste",
            );
            if (fehler) {
              setNeuFehler(fehler);
              return false;
            }
            setNeuFehler(null);
            if (key?.trim()) {
              const keyFehler = await schluessel(v.id, key.trim());
              if (keyFehler) setZeile({ text: keyFehler, fehler: true });
            }
            if (v.art === ART_EIGENER_SERVER) await api.lesen().then(setStand, () => {});
            setOffen(v.id);
            return true;
          }}
        />
        <ModelleAktualisieren api={api} abgerufen={stand.modelle_abgerufen} onStand={setStand} />
        {zeile && (
          <p className={zeile.fehler ? "fehler klein" : "gedaempft klein"} role="status">
            {zeile.text}
          </p>
        )}
      </section>

      <EmpfohleneProfile
        daten={daten}
        arten={arten}
        onUebernehmen={(v, profil) => aendere(profilAnwenden(v, profil))}
        onNeu={async (art, profil) => {
          const neu = profilAnwenden(neueVerbindung(art, daten.verbindungen), profil);
          if (await speichere({ ...daten, verbindungen: [...daten.verbindungen, neu] }, "v-liste")) setOffen(neu.id);
        }}
      />

      <section aria-labelledby="h-zuordnung" data-testid="zuordnung">
        <h2 id="h-zuordnung">{t("Wer nutzt welche Verbindung", "Who uses which connection")}</h2>
        <Zeile
          name={t("Freier Tutor", "Free tutor")}
          hilfe={t("Das Gespräch neben dem Stoff.", "Conversation alongside your material.")}
        >
          <span className="zeile-knoepfe">
            <GespeichertMarke zeile="z-frei" />
            <select
              aria-label={t("Verbindung des freien Tutors", "Free tutor connection")}
              value={daten.tutoren.frei ?? ""}
              onChange={(e) => tutor("frei", e.target.value)}
            >
              {!daten.tutoren.frei && <option value="">{t("Keine", "None")}</option>}
              {optionen}
            </select>
          </span>
        </Zeile>
        <Zeile
          name={t("Geführter Tutor", "Guided tutor")}
          hilfe={t(
            "Sitzungen mit Plan. In einer neuen Sitzung kannst du jedes Modell jeder Verbindung wählen.",
            "Structured sessions. For a new session you can pick any model from any connection.",
          )}
        >
          <span className="zeile-knoepfe">
            <GespeichertMarke zeile="z-gefuehrt" />
            <select
              aria-label={t("Verbindung des geführten Tutors", "Guided tutor connection")}
              value={daten.tutoren.gefuehrt ?? ""}
              onChange={(e) => tutor("gefuehrt", e.target.value)}
            >
              <option value="">{t("Wie der freie Tutor", "Same as free tutor")}</option>
              {optionen}
            </select>
          </span>
        </Zeile>
        <Zeile
          name={t("Modell und Denkstufe", "Model and reasoning effort")}
          hilfe={t(
            "Für das Gespräch und für die Vorbereitung von Lektionen und Übungen, auf jeder Verbindung. Stärker ist gründlicher und langsamer. Den geführten Tutor wählst du je Sitzung.",
            "For conversation and preparing lessons and exercises, on any connection. Higher is more thorough and slower. Guided tutor models are picked per session.",
          )}
        >
          {/* Read again when a connection changed above; the choice itself saves at once. */}
          <Modellwahl
            key={`${daten.tutoren.frei}|${daten.tutoren.vorbereiten}|${modellSignatur}`}
            onGeaendert={() => {
              api.lesen().then((s) => setStand(s), () => {});
              melde("z-modell");
              window.dispatchEvent(new Event(VERBINDUNGEN_GEAENDERT));
            }}
          />
          <GespeichertMarke zeile="z-modell" />
        </Zeile>
        <Zeile name={t("Korrektur, Probeprüfung, Blatt, Lektion", "Grading, mock exam, sheet, lesson")} hilfe={standardHilfe(sprache)}>
          <span className={standard ? undefined : "gedaempft"} data-testid="standard-verbindung">
            {standard ? standard.name : t("Keine Standard-API-Verbindung", "No default API connection")}
          </span>
        </Zeile>
      </section>

      <FallbackEinstellung daten={daten} arten={arten} onSpeichere={(neu, wo) => void speichere(neu, wo)} />
      <DecisionRouterEinstellung
        daten={daten}
        schluesselDa={stand.schluessel_da}
        onSpeichere={(neu, wo) => void speichere(neu, wo)}
      />
    </>
  );
}

/** FB3010: when the model lists are from, and a refresh at once. A failure keeps the last list. */
function ModelleAktualisieren({
  api,
  abgerufen,
  onStand,
}: {
  api: VerbindungenApi;
  abgerufen?: number | null;
  onStand: (s: VerbindungenStand) => void;
}) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const [laeuft, setLaeuft] = useState(false);
  const [meldung, setMeldung] = useState<{ text: string; fehler: boolean } | null>(null);
  if (!api.modelleAktualisieren) return null;

  async function jetzt() {
    if (laeuft || !api.modelleAktualisieren) return;
    setLaeuft(true);
    try {
      const r = await api.modelleAktualisieren(true);
      const aktuell = await api.lesen();
      onStand(aktuell);
      if (r.geaendert || r.abgerufen !== (abgerufen ?? null)) {
        window.dispatchEvent(new Event(VERBINDUNGEN_GEAENDERT));
      }
      if (r.fehler.length > 0) {
        const text = r.fehler.map((f) => f.trim()).filter(Boolean).join(" · ");
        const bleibt = t("Die letzte Liste bleibt.", "Keeping the previous list.");
        const mitPunkt = !text ? bleibt : `${/[.!?]$/.test(text) ? text : `${text}.`} ${bleibt}`;
        setMeldung({ text: mitPunkt, fehler: true });
      } else if (!r.geaendert) {
        const hatAbo = aktuell.daten.verbindungen.some((v) => !istKostenpflichtig(v) && v.art !== ART_EIGENER_SERVER);
        setMeldung({
          text:
            hatAbo && r.abgerufen === null
              ? t(
                  "Für Abo-Verbindungen gilt die eingebaute Modellliste.",
                  "Subscription connections use the built-in model list.",
                )
              : t("Keine API-Verbindung zum Aktualisieren.", "No API connection to refresh."),
          fehler: false,
        });
      } else {
        setMeldung({ text: t("Modelllisten aktualisiert.", "Model lists updated."), fehler: false });
      }
    } catch (e) {
      setMeldung({ text: String(e), fehler: true });
    } finally {
      setLaeuft(false);
    }
  }

  return (
    <div className="zeile-knoepfe modelle-aktualisieren" data-testid="modelle-aktualisieren">
      <span className="gedaempft klein">
        {abgerufen
          ? t(`Modelllisten: Stand ${abrufZeit(abgerufen, sprache)}`, `Model lists: updated ${abrufZeit(abgerufen, sprache)}`)
          : t("Modelllisten: eingebaute Liste", "Model lists: built-in list")}
      </span>
      <button type="button" onClick={() => void jetzt()} disabled={laeuft}>
        {laeuft ? t("Aktualisiere …", "Refreshing …") : t("Modelle aktualisieren", "Refresh models")}
      </button>
      {meldung && (
        <span className={meldung.fehler ? "fehler klein" : "gedaempft klein"} role="status">
          {meldung.text}
        </span>
      )}
    </div>
  );
}

/** The one way back from a file this version cannot read. */
function Kaputt({ grund, onNeu }: { grund: string; onNeu: () => Promise<void> }) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const [fehler, setFehler] = useState<string | null>(null);
  return (
    <section className="breit" aria-labelledby="h-verbindungen" data-testid="verbindungen-kaputt">
      <h2 id="h-verbindungen">{t("Deine Verbindungen", "Your connections")}</h2>
      <p>
        <Hilfe name={t("Was genau", "Details")} text={grund}>
          {t(
            "Die Datei mit deinen Verbindungen lässt sich nicht lesen. Bis sie neu angelegt ist, bleiben die Tutoren still.",
            "The file with your connections cannot be read. Until it is recreated, the tutors stay silent.",
          )}
        </Hilfe>
      </p>
      <p className="zeile-knoepfe">
        <button type="button" className="primaer" onClick={() => onNeu().catch((e) => setFehler(String(e)))}>
          {t("Verbindungen neu anlegen", "Recreate connections")}
        </button>
      </p>
      <p className="gedaempft klein">
        {t(
          "Die alte Datei bleibt als verbindungen.kaputt-‹Datum›.json daneben liegen, deine Schlüssel bleiben im Schlüsselbund.",
          "The old file stays alongside as verbindungen.kaputt-<date>.json; your keys remain in the keychain.",
        )}
      </p>
      {fehler && (
        <p className="fehler klein" role="alert">
          {fehler}
        </p>
      )}
    </section>
  );
}

/**
 * OpenRouter model manager: users maintain their own allow-list of `provider/model` IDs,
 * toggle recommended presets optionally, and pick active `normal`/`schnell` strictly from it.
 */
function OpenRouterModelle({
  idPrefix,
  art,
  modelle,
  onAendere,
}: {
  idPrefix: string;
  art: ArtWahl;
  modelle: Verbindung["modelle"];
  onAendere: (neu: Verbindung["modelle"]) => void;
}) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const [eingabe, setEingabe] = useState("");
  const [fehler, setFehler] = useState<string | null>(null);
  const liste = openrouterAuswahl({ modelle });

  const setzeListe = (neuListe: string[], wunschNormal = modelle.normal, wunschSchnell = modelle.schnell) => {
    const normal = neuListe.includes(wunschNormal) ? wunschNormal : neuListe[0];
    const schnell = neuListe.includes(wunschSchnell) ? wunschSchnell : neuListe[0];
    onAendere({ ...modelle, normal, schnell, auswahl: neuListe });
  };

  const hinzufuegen = () => {
    const id = eingabe.trim();
    if (!openrouterModellGueltig(id)) {
      setFehler(
        t(
          "Ungültige OpenRouter-Modell-ID. Bitte im Format provider/model angeben (z. B. anthropic/claude-sonnet-4).",
          "Invalid OpenRouter model ID. Please use the format provider/model (e.g. anthropic/claude-sonnet-4).",
        ),
      );
      return;
    }
    if (liste.includes(id)) {
      setFehler(t("Dieses Modell steht schon in der Liste.", "This model is already in the list."));
      return;
    }
    setFehler(null);
    setEingabe("");
    setzeListe([...liste, id]);
  };

  const entfernen = (id: string) => {
    if (liste.length <= 1) return;
    setFehler(null);
    setzeListe(liste.filter((x) => x !== id));
  };

  const umschaltenPreset = (id: string) => {
    if (liste.includes(id)) {
      entfernen(id);
    } else {
      setFehler(null);
      setzeListe([...liste, id]);
    }
  };

  const presetLabel = (id: string) => {
    const name = art.modelle.find((m) => m.id === id)?.name ?? art.live?.find((m) => m.id === id)?.name;
    return name ? `${name} (${id})` : id;
  };
  const katalog = art.live ?? [];

  return (
    <>
      <label htmlFor={`${idPrefix}-add`} className="or-etikett">
        {t("Eigene Modelle", "Custom models")}
      </label>
      <div className="or-verwaltung">
        <div className="or-zeile">
          <input
            id={`${idPrefix}-add`}
            type="text"
            className="mono"
            autoComplete="off"
            spellCheck={false}
            placeholder={t("z. B. anthropic/claude-sonnet-4", "e.g. anthropic/claude-sonnet-4")}
            aria-label={t("OpenRouter-Modell-ID hinzufügen", "Add OpenRouter model ID")}
            list={katalog.length > 0 ? `${idPrefix}-katalog` : undefined}
            value={eingabe}
            onChange={(e) => {
              setEingabe(e.target.value);
              if (fehler) setFehler(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                hinzufuegen();
              }
            }}
          />
          <button type="button" onClick={hinzufuegen}>
            {t("Hinzufügen", "Add")}
          </button>
          {katalog.length > 0 && (
            <datalist id={`${idPrefix}-katalog`} data-testid="or-katalog">
              {katalog.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </datalist>
          )}
        </div>
        {fehler && (
          <p className="fehler klein" role="alert">
            {fehler}
          </p>
        )}
        <ul className="or-liste" aria-label={t("Eingetragene OpenRouter-Modelle", "Configured OpenRouter models")}>
          {liste.map((id) => (
            <li key={id} className="or-chip">
              <span className="or-chip-id mono">{id}</span>
              <button
                type="button"
                className="or-chip-x"
                aria-label={t(`${id} entfernen`, `Remove ${id}`)}
                title={t(`${id} entfernen`, `Remove ${id}`)}
                disabled={liste.length <= 1}
                onClick={() => entfernen(id)}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
        {art.modelle.length > 0 && (
          <div className="or-empfohlen">
            <span className="gedaempft klein">{t("Empfohlen", "Recommended")}</span>
            <div className="or-presets" role="group" aria-label={t("Empfohlene OpenRouter-Modelle", "Recommended OpenRouter models")}>
              {art.modelle.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  className="or-preset"
                  aria-pressed={liste.includes(m.id)}
                  disabled={liste.includes(m.id) && liste.length <= 1}
                  onClick={() => umschaltenPreset(m.id)}
                >
                  {m.name}
                </button>
              ))}
            </div>
          </div>
        )}
        <p className="gedaempft klein">
          {t("Nur deine eingetragenen Modelle erscheinen in der Auswahl.", "Only your configured models appear in the selector.")}
        </p>
      </div>
      <label htmlFor={`${idPrefix}-normal`}>{t("Modell normal", "Standard model")}</label>
      <select
        id={`${idPrefix}-normal`}
        className="or-modell-select"
        value={liste.includes(modelle.normal) ? modelle.normal : liste[0]}
        onChange={(e) => setzeListe(liste, e.target.value, modelle.schnell)}
      >
        {liste.map((id) => (
          <option key={id} value={id}>
            {presetLabel(id)}
          </option>
        ))}
      </select>
      <label htmlFor={`${idPrefix}-schnell`}>{t("Modell schnell", "Fast model")}</label>
      <select
        id={`${idPrefix}-schnell`}
        className="or-modell-select"
        value={liste.includes(modelle.schnell) ? modelle.schnell : liste[0]}
        onChange={(e) => setzeListe(liste, modelle.normal, e.target.value)}
      >
        {liste.map((id) => (
          <option key={id} value={id}>
            {presetLabel(id)}
          </option>
        ))}
      </select>
    </>
  );
}

function ModellWahl({
  id,
  art,
  wert,
  onWahl,
}: {
  id: string;
  art: ArtWahl;
  wert: string;
  onWahl: (m: string) => void;
}) {
  const [sprache] = useAppSprache();
  return (
    <select id={id} value={wert} onChange={(e) => onWahl(e.target.value)}>
      {![...art.modelle, ...(art.live ?? [])].some((m) => m.id === wert) && <option value={wert}>{wert}</option>}
      {art.modelle.map((m) => (
        <option key={m.id} value={m.id}>{`${m.name} (${m.hinweis})`}</option>
      ))}
      {art.live?.map((m) => (
        <option key={m.id} value={m.id}>
          {`${m.name} (${uebersetze(sprache, "vom Anbieter", "from provider")})`}
        </option>
      ))}
    </select>
  );
}

function VerbindungZeile({
  v,
  art,
  istStandard,
  nutzung,
  schluesselDa,
  aboAngemeldet,
  api,
  offen,
  onOffen,
  onAendere,
  serverOffen,
  onServer,
  onLoesche,
  onSchluessel,
  onGetestet,
  budget,
  onGrenze,
}: {
  v: Verbindung;
  art: ArtWahl | null;
  istStandard: boolean;
  nutzung: string;
  schluesselDa: boolean | undefined;
  aboAngemeldet: boolean;
  api: VerbindungenApi;
  offen: boolean;
  onOffen: () => void;
  onAendere: (v: Verbindung) => void;
  serverOffen: boolean;
  onServer: (v: Verbindung, key: string) => Promise<string | null>;
  onLoesche: () => void;
  onSchluessel: (key: string | null) => Promise<string | null>;
  onGetestet: (gut: boolean) => void;
  budget: Budgetstand | null;
  onGrenze: (usd: number | null) => void;
}) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const [name, setName] = useState(v.name);
  const [key, setKey] = useState("");
  const [keyFehler, setKeyFehler] = useState<string | null>(null);
  const [keyLaeuft, setKeyLaeuft] = useState(false);
  const [frage, setFrage] = useState(false);
  const keyFeld = useRef<HTMLInputElement>(null);
  const loeschen = useRef<HTMLButtonElement>(null);
  const fokusTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const p = `v-${v.id}`;

  useEffect(() => () => {
    if (fokusTimer.current !== null) clearTimeout(fokusTimer.current);
  }, []);

  async function keyAktion(wert: string | null) {
    if (keyLaeuft) return;
    setKeyLaeuft(true);
    try {
      const fehler = await onSchluessel(wert);
      setKeyFehler(fehler);
      if (!fehler) {
        if (wert !== null) setKey("");
        // Removing unmounts the focused "Entfernen" button; keep focus in the field so Ctrl+V works at once.
        else keyFeld.current?.focus();
      }
    } finally {
      setKeyLaeuft(false);
    }
  }

  function umbenennen() {
    const n = name.trim();
    if (n && n !== v.name) onAendere({ ...v, name: n });
    else setName(v.name);
  }

  const eigene = budget?.budget_je_verbindung[v.id];
  // Costs per call: an LLM connection with a key. Subscriptions and ElevenLabs (voice budget under Sprache) have no LLM budget here.
  const istServer = v.art === ART_EIGENER_SERVER;
  const mitKiBudget = Boolean(v.schluessel) && v.art !== "elevenlabs" && !istServer;
  const ausgegeben = (budget?.ausgegeben_je_verbindung[v.id] ?? 0).toFixed(2);
  const verbrauch = !v.schluessel || istServer
    ? art && t("kein Budget nötig", "no budget needed")
    : !mitKiBudget
      ? undefined
      : budget &&
        (sprache === "en"
          ? `$${ausgegeben}${eigene === undefined ? "" : ` of $${eigene.toFixed(2)}`}${zeitraumText(budget.zeitraum, sprache)}`
          : `${ausgegeben} $${eigene === undefined ? "" : ` von ${eigene.toFixed(2)} $`}${zeitraumText(budget.zeitraum, sprache)}`);

  const zustand = !art
    ? { klasse: "status-fehler", wort: t("nicht in diesem Build", "not in this build") }
    : v.schluessel && schluesselDa !== true
      ? {
          klasse: "status-offen",
          wort:
            schluesselDa === undefined
              ? t("Schlüssel ungeprüft", "key not checked")
              : t("Schlüssel fehlt", "key missing"),
        }
      : art.art === "claude-abo" && !aboAngemeldet
        ? { klasse: "status-offen", wort: t("nicht angemeldet", "not signed in") }
        : istServer
          ? serverOffen
            ? { klasse: "status-offen", wort: t("unverschlüsselt", "unencrypted") }
            : { klasse: "status-geloest", wort: t("eingerichtet", "set up") }
          : { klasse: "status-geloest", wort: t("bereit", "ready") };

  const hatModelle = art ? istGehirn(art) : Boolean(v.modelle.normal || v.modelle.schnell);
  const empfohlen = art ? profilFuerArt(art) : undefined;
  const istEmpfohlen = empfohlen !== undefined && passendesProfil(v)?.id === empfohlen.id;

  return (
    <li data-testid={`verbindung-${v.id}`}>
      <button type="button" className="vzeile" aria-expanded={offen} aria-controls={`${p}-detail`} onClick={onOffen}>
        <b>{v.name}</b>
        <span className="gedaempft">{artName(v.art, sprache)}</span>
        {hatModelle && (
          <span className="gedaempft">
            {`${modellName(art, v.modelle.normal)} · ${t("schnell", "fast")} ${modellName(art, v.modelle.schnell)}`}
          </span>
        )}
        <span className="gedaempft">{nutzung}</span>
        {verbrauch && <span className="gedaempft">{verbrauch}</span>}
        <span className="vzeile-marken">
          {istStandard && <span className="vmarke">{t("Standard", "Default")}</span>}
          <span className={`status ${zustand.klasse}`}>{zustand.wort}</span>
        </span>
      </button>
      {offen && (
        <div className="vdetail" id={`${p}-detail`}>
          <label htmlFor={`${p}-name`}>{t("Name", "Name")}</label>
          <span className="vdetail-wert">
            <input
              id={`${p}-name`}
              value={name}
              onChange={(e) => setName(e.target.value)}
              onBlur={umbenennen}
              onKeyDown={(e) => e.key === "Enter" && umbenennen()}
            />
            <GespeichertMarke zeile={p} />
          </span>
          {!art && (
            <p className="voll gedaempft klein">
              {t(
                "Diese Fassung der App kann diese Art nicht nutzen: nicht eingebaut oder neuer als die App. Die Verbindung bleibt stehen, ist aber nicht wählbar.",
                "This build of the app cannot use this kind: not included or newer than the app. The connection stays in place but cannot be selected.",
              )}
            </p>
          )}
          {art && art.art === "openrouter" ? (
            <OpenRouterModelle
              idPrefix={p}
              art={art}
              modelle={v.modelle}
              onAendere={(modelle) => onAendere({ ...v, modelle })}
            />
          ) : art && istServer ? (
            <EigenerServerFelder
              idPrefix={p}
              v={v}
              gespeichert
              offen={serverOffen}
              api={api}
              onGeprueft={onServer}
              onModelle={(modelle) => onAendere({ ...v, modelle })}
              onKeyEntfernen={() => void onServer({ ...v, schluessel: undefined }, "")}
            />
          ) : art && art.modelle.length > 0 ? (
            <>
              <label htmlFor={`${p}-normal`}>{t("Modell normal", "Standard model")}</label>
              <ModellWahl id={`${p}-normal`} art={art} wert={v.modelle.normal} onWahl={(m) => onAendere({ ...v, modelle: { ...v.modelle, normal: m } })} />
              <label htmlFor={`${p}-schnell`}>{t("Modell schnell", "Fast model")}</label>
              <ModellWahl id={`${p}-schnell`} art={art} wert={v.modelle.schnell} onWahl={(m) => onAendere({ ...v, modelle: { ...v.modelle, schnell: m } })} />
              {empfohlen && (
                <>
                  <span className="vdetail-etikett">{t("Profil", "Profile")}</span>
                  <div className="vdetail-wert">
                    {istEmpfohlen ? (
                      <span className="chip" data-testid={`empfohlen-${v.id}`}>
                        {t(EMPFOHLEN_ABZEICHEN, "Recommended · optimized for Brainfog")}
                      </span>
                    ) : (
                      <>
                        <span className="gedaempft klein">{profilTextFuerArt(empfohlen, v.art).name}</span>
                        <button type="button" onClick={() => onAendere(profilAnwenden(v, empfohlen))}>
                          {t("Profil übernehmen", "Apply profile")}
                        </button>
                      </>
                    )}
                  </div>
                </>
              )}
            </>
          ) : null}
          {v.schluessel && !istServer && (
            <>
              <label htmlFor={`${p}-key`}>{t("Schlüssel", "Key")}</label>
              <form
                className="vdetail-wert"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!key.trim()) return;
                  void keyAktion(key);
                }}
              >
                <input
                  ref={keyFeld}
                  id={`${p}-key`}
                  className="key-feld"
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder={
                    schluesselDa
                      ? t("liegt im Schlüsselbund, wird nie angezeigt", "stored in keychain, never shown")
                      : keyPlatzhalter(v.art, sprache)
                  }
                  value={key}
                  onChange={(e) => setKey(e.target.value)}
                />
                <button type="submit" disabled={keyLaeuft || !key.trim()}>
                  {schluesselDa ? t("Ersetzen", "Replace") : t("Hinterlegen", "Save key")}
                </button>
                {schluesselDa !== false && (
                  <button type="button" disabled={keyLaeuft} onClick={() => void keyAktion(null)}>
                    {t("Entfernen", "Remove")}
                  </button>
                )}
              </form>
              {keyFehler && (
                <p className="voll fehler klein" role="alert">
                  {keyFehler}
                </p>
              )}
              {SCHLUESSEL_SEITEN[v.art] && (
                <p className="voll klein">
                  <button
                    type="button"
                    className="verweis"
                    onClick={() => {
                      setKeyFehler(null);
                      linkOeffnen(SCHLUESSEL_SEITEN[v.art]).catch((e: Error) => setKeyFehler(e.message));
                    }}
                  >
                    {t(
                      `Schlüssel holen bei ${artName(v.art, "de").replace(/-API$/, "")} ↗`,
                      `Get key from ${artName(v.art, "en").replace(/ API$/, "")} ↗`,
                    )}
                  </button>
                </p>
              )}
            </>
          )}
          {mitKiBudget && budget && <GrenzeFeld id={`${p}-grenze`} wert={eigene} onGrenze={onGrenze} />}
          {art?.art === "claude-abo" && (
            <>
              <span className="vdetail-etikett">{t("Anmeldung", "Sign-in")}</span>
              <span className="gedaempft klein">
                {t(
                  "Über Claude Code auf diesem Rechner, ohne Schlüssel und ohne Kosten je Aufruf.",
                  "Via Claude Code on this computer, without a key and with no per-call cost.",
                )}
              </span>
            </>
          )}
          {art?.art === "openai-abo" && (
            <>
              <span className="vdetail-etikett">{t("Anmeldung", "Sign-in")}</span>
              <span className="gedaempft klein">
                {t(
                  "Über Codex auf diesem Rechner, ohne Schlüssel und ohne Kosten je Aufruf.",
                  "Via Codex on this computer, without a key and with no per-call cost.",
                )}
              </span>
            </>
          )}
          {art && !istServer && (
            <>
              <span className="vdetail-etikett">{t("Test", "Test")}</span>
              <VerbindungTesten api={api} id={v.id} onGeprueft={onGetestet} />
            </>
          )}
          <p className="voll vdetail-fuss">
            {istStandard && !istServer ? (
              <Hilfe
                name={t("Standard-API-Verbindung", "Default API connection")}
                text={t(
                  `${STANDARD_HILFE_DE} Deshalb lässt sie sich nicht löschen.`,
                  `${STANDARD_HILFE_EN} That is why it cannot be deleted.`,
                )}
              >
                <span className="gedaempft klein">{t("Standard-API-Verbindung", "Default API connection")}</span>
              </Hilfe>
            ) : frage ? (
              <span className="zeile-knoepfe" role="group" aria-label={t(`„${v.name}“ löschen?`, `Delete "${v.name}"?`)}>
                <span className="klein">
                  {v.schluessel && v.schluessel !== STANDARD_KONTO
                    ? t("Mit ihrem Schlüssel löschen?", "Delete along with its key?")
                    : t("Wirklich löschen?", "Really delete?")}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    // The shell may refuse; the row then stays and must ask again next time.
                    setFrage(false);
                    onLoesche();
                  }}
                >
                  {t("Löschen", "Delete")}
                </button>
                <button
                  type="button"
                  autoFocus
                  onClick={() => {
                    setFrage(false);
                    if (fokusTimer.current !== null) clearTimeout(fokusTimer.current);
                    fokusTimer.current = setTimeout(() => {
                      fokusTimer.current = null;
                      loeschen.current?.focus();
                    }, 0);
                  }}
                >
                  {t("Behalten", "Keep")}
                </button>
              </span>
            ) : (
              <button
                ref={loeschen}
                type="button"
                className="verweis klein"
                aria-label={t(`Verbindung „${v.name}“ löschen`, `Delete connection "${v.name}"`)}
                title={t(`Verbindung „${v.name}“ löschen`, `Delete connection "${v.name}"`)}
                onClick={() => setFrage(true)}
              >
                {t("Löschen …", "Delete …")}
              </button>
            )}
          </p>
        </div>
      )}
    </li>
  );
}

/** Compact list of data-driven fast/thinker pairs optimized for Brainfog. */
function EmpfohleneProfile({
  daten,
  arten,
  onUebernehmen,
  onNeu,
}: {
  daten: Verbindungen;
  arten: ArtWahl[];
  onUebernehmen: (v: Verbindung, profil: EmpfohlenProfil) => void;
  onNeu: (art: ArtWahl, profil: EmpfohlenProfil) => Promise<void>;
}) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const eintraege = EMPFOHLENE_PROFILE.flatMap((profil) => {
    const ziel = profilZiel(profil, arten, daten.verbindungen, daten.tutoren.frei);
    return ziel ? [{ profil, ziel }] : [];
  });
  if (eintraege.length === 0) return null;
  const alleAbo = eintraege.every(({ ziel }) => (ziel.kind === "neu" ? ziel.art.art : ziel.verbindung.art) === "claude-abo");
  const hilfeText = alleAbo
    ? t(
        "Kombiniert ein schnelles Arbeitsmodell für Gespräch und Werkzeuge mit einem starken Modell für die Vorbereitung.",
        "Combines a fast working model for conversation and tools with a strong model for lesson preparation.",
      )
    : t(
        "Kombiniert ein schnelles Arbeitsmodell für Gespräch und Werkzeuge mit einem starken Modell für die Vorbereitung; auf API-Verbindungen zusätzlich als Denker auf Abruf (denker_fragen, höchstens einmal pro Zug).",
        "Combines a fast working model for conversation and tools with a strong model for lesson preparation; on API connections also available as an on-demand thinker (denker_fragen, at most once per turn).",
      );
  return (
    <section className="breit" aria-labelledby="h-empfohlene-profile" data-testid="empfohlene-profile">
      <h2 id="h-empfohlene-profile">
        <Hilfe name={t("Empfohlene Modell-Paare", "Recommended model pairs")} text={hilfeText}>
          {t("Empfohlene Modell-Paare", "Recommended model pairs")}
        </Hilfe>
      </h2>
      <ul className="vliste">
        {eintraege.map(({ profil, ziel }) => {
          const text = profilTextFuerArt(profil, ziel.kind === "neu" ? ziel.art.art : ziel.verbindung.art);
          return (
            <li key={profil.id} className="vprofil" data-testid={`profil-${profil.id}`}>
              <div className="stapel">
                <div className="zeile">
                  <b>{text.name}</b>
                  <span className="chip">{t(EMPFOHLEN_ABZEICHEN, "Recommended · optimized for Brainfog")}</span>
                </div>
                <p className="gedaempft klein">{text.hinweis}</p>
                <p className="gedaempft klein">{text.leitplanken.join(" ")}</p>
              </div>
              <div className="vzeile-marken">
                {ziel.kind === "aktiv" ? (
                  <span className="status status-geloest">{`${t("aktiv", "active")} · ${ziel.verbindung.name}`}</span>
                ) : ziel.kind === "uebernehmen" ? (
                  <button type="button" onClick={() => onUebernehmen(ziel.verbindung, profil)}>
                    {t("Profil übernehmen", "Apply profile")}
                  </button>
                ) : (
                  <button type="button" onClick={() => void onNeu(ziel.art, profil)}>
                    {t("Mit Profil anlegen", "Create with profile")}
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** The limit of one connection; empty means none of its own. Stored when the field is left. */
function GrenzeFeld({ id, wert, onGrenze }: { id: string; wert: number | undefined; onGrenze: (usd: number | null) => void }) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const [eingabe, setEingabe] = useState(wert === undefined ? "" : wert.toFixed(2));
  const [falsch, setFalsch] = useState(false);
  function speichere() {
    const leer = eingabe.trim() === "";
    const usd = leer ? null : budgetAusEingabe(eingabe);
    setFalsch(!leer && usd === null);
    if ((leer || usd !== null) && usd !== (wert ?? null)) onGrenze(usd);
  }
  return (
    <>
      <label htmlFor={id}>{t("Obergrenze", "Limit")}</label>
      <span className="minuten-feld">
        <input
          id={id}
          inputMode="decimal"
          autoComplete="off"
          placeholder={t("keine", "none")}
          value={eingabe}
          onChange={(e) => setEingabe(e.target.value)}
          onBlur={speichere}
          onKeyDown={(e) => e.key === "Enter" && speichere()}
        />
        <span className="gedaempft">$</span>
      </span>
      <p className={falsch ? "voll fehler klein" : "voll gedaempft klein"}>
        {falsch
          ? t(
              "Bitte einen Betrag in Dollar eintragen, z. B. 5 oder 2,50, oder leer lassen.",
              "Please enter an amount in dollars, e.g. 5 or 2.50, or leave empty.",
            )
          : t(
              "Kostet je Aufruf. Diese Grenze gilt zusätzlich zum Budget unten, im selben Zeitraum, auf allen Geräten. Leer: nur das Budget unten.",
              "Billed per call. This limit applies in addition to the budget below, for the same period, across all devices. Empty: only the budget below.",
            )}
      </p>
    </>
  );
}

/** "Verbindung anlegen", then a small form: kind, name, the two models. The key follows in the row. */
function NeueVerbindung({
  api,
  arten,
  vorhanden,
  fehler,
  onFehlerWeg,
  onAnlegen,
}: {
  api: VerbindungenApi;
  arten: ArtWahl[];
  vorhanden: Verbindung[];
  fehler?: string | null;
  onFehlerWeg?: () => void;
  onAnlegen: (v: Verbindung, key?: string) => Promise<boolean>;
}) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const [art, setArt] = useState<ArtWahl | null>(null);
  const [entwurf, setEntwurf] = useState<Verbindung | null>(null);
  const [key, setKey] = useState("");
  const knopf = useRef<HTMLButtonElement>(null);
  const fokusTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (fokusTimer.current !== null) clearTimeout(fokusTimer.current);
  }, []);

  function beginne(a: ArtWahl) {
    onFehlerWeg?.();
    setArt(a);
    setEntwurf(neueVerbindung(a, vorhanden));
    setKey("");
  }

  if (!art || !entwurf) {
    return (
      <p className="zeile-knoepfe vneu-knopf">
        <button ref={knopf} type="button" onClick={() => beginne(arten[0])} disabled={arten.length === 0}>
          {t("Verbindung anlegen", "Add connection")}
        </button>
        <GespeichertMarke zeile="v-liste" />
      </p>
    );
  }
  const schliesse = () => {
    onFehlerWeg?.();
    setArt(null);
    setEntwurf(null);
    setKey("");
    if (fokusTimer.current !== null) clearTimeout(fokusTimer.current);
    fokusTimer.current = setTimeout(() => {
      fokusTimer.current = null;
      knopf.current?.focus();
    }, 0);
  };
  const istOpenRouter = art.art === "openrouter";
  const istServer = art.art === ART_EIGENER_SERVER;
  const modelleGueltig = !(istOpenRouter || istServer) || (Boolean(entwurf.modelle.normal.trim()) && Boolean(entwurf.modelle.schnell.trim()));
  return (
    <form
      className="vdetail vneu"
      aria-labelledby="h-vneu"
      onSubmit={(e) => {
        e.preventDefault();
        const name = entwurf.name.trim();
        const normal = entwurf.modelle.normal.trim();
        const schnell = entwurf.modelle.schnell.trim();
        if (name && (!istOpenRouter || (normal && schnell))) {
          const fertig: Verbindung = istOpenRouter
            ? { ...entwurf, name, modelle: { ...entwurf.modelle, normal, schnell } }
            : { ...entwurf, name };
          void onAnlegen(fertig, key).then((ok) => {
            if (ok) schliesse();
          });
        }
      }}
      onKeyDown={(e) => e.key === "Escape" && schliesse()}
    >
      <h3 className="voll" id="h-vneu">
        {t("Neue Verbindung", "New connection")}
      </h3>
      <span className="vdetail-etikett">{t("Art", "Kind")}</span>
      <span className="auswahl" role="group" aria-label={t("Art", "Kind")}>
        {arten.map((a) => (
          <button key={a.art} type="button" aria-pressed={a.art === art.art} onClick={() => beginne(a)}>
            {artName(a.art, sprache)}
          </button>
        ))}
      </span>
      <label htmlFor="vneu-name">{t("Name", "Name")}</label>
      <input id="vneu-name" autoFocus value={entwurf.name} onChange={(e) => setEntwurf({ ...entwurf, name: e.target.value })} />
      {istOpenRouter ? (
        <OpenRouterModelle
          idPrefix="vneu"
          art={art}
          modelle={entwurf.modelle}
          onAendere={(modelle) => setEntwurf({ ...entwurf, modelle })}
        />
      ) : istServer ? (
        <EigenerServerFelder
          idPrefix="vneu"
          v={entwurf}
          api={api}
          onGeprueft={(v, k) => {
            setEntwurf((e) => ({ ...v, name: e?.name ?? v.name }));
            setKey(k);
          }}
          onModelle={(modelle) => setEntwurf({ ...entwurf, modelle })}
          onUngeprueft={() => setEntwurf({ ...entwurf, modelle: { normal: "", schnell: "" } })}
        />
      ) : art.modelle.length > 0 ? (
        <>
          <label htmlFor="vneu-normal">{t("Modell normal", "Standard model")}</label>
          <ModellWahl
            id="vneu-normal"
            art={art}
            wert={entwurf.modelle.normal}
            onWahl={(m) => setEntwurf({ ...entwurf, modelle: { ...entwurf.modelle, normal: m } })}
          />
          <label htmlFor="vneu-schnell">{t("Modell schnell", "Fast model")}</label>
          <ModellWahl
            id="vneu-schnell"
            art={art}
            wert={entwurf.modelle.schnell}
            onWahl={(m) => setEntwurf({ ...entwurf, modelle: { ...entwurf.modelle, schnell: m } })}
          />
        </>
      ) : null}
      {istOpenRouter && (
        <>
          <label htmlFor="vneu-key">{t("Schlüssel", "Key")}</label>
          <div className="vdetail-wert">
            <input
              id="vneu-key"
              className="key-feld"
              type="password"
              autoComplete="off"
              spellCheck={false}
              placeholder={keyPlatzhalter(art.art, sprache)}
              value={key}
              onChange={(e) => setKey(e.target.value)}
            />
            <VerbindungTesten
              testen={() =>
                api.keyTesten(art.art, key.trim(), {
                  normal: entwurf.modelle.normal.trim(),
                  schnell: entwurf.modelle.schnell.trim(),
                })
              }
              disabled={!key.trim() || !modelleGueltig}
              resetKey={`${art.art}|${key}|${entwurf.modelle.normal}|${entwurf.modelle.schnell}`}
            />
          </div>
        </>
      )}
      {entwurf.schluessel && !istOpenRouter && !istServer && (
        <p className="voll gedaempft klein">
          {t(
            "Den Schlüssel hinterlegst du danach in der Zeile der Verbindung.",
            "You can enter the key in the connection row afterwards.",
          )}
        </p>
      )}
      {fehler && (
        <p className="voll fehler klein" role="alert">
          {fehler}
        </p>
      )}
      <p className="voll zeile-knoepfe">
        <button type="submit" className="primaer" disabled={!entwurf.name.trim() || !modelleGueltig}>
          {t("Anlegen", "Create")}
        </button>
        <button type="button" onClick={schliesse}>
          {t("Abbrechen", "Cancel")}
        </button>
      </p>
    </form>
  );
}
