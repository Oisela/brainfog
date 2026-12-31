import { createContext, useContext, useEffect, useState, type KeyboardEvent, type ReactNode } from "react";
import { SymbolBild } from "../design/SymbolBild";
import {
  APP_SPRACHE_KEY,
  formatiereZahl,
  leseAppSprache,
  uebersetze,
  wendeAppSpracheAn,
  type AppSprache,
} from "../einstellungen/appSprache";
import { ladeDarstellung, wendeDarstellungAn } from "../einstellungen/darstellung";
import { fehlerText } from "../einstellungen/meldungen";
import { ampelVon, nichtErfasst, schutzVon, ZEICHEN, type Stufe } from "./ampel";
import {
  blobLaden,
  feedbackAnfordern,
  verbinde,
  type AbschnittId,
  type Ablehnungsgrund,
  type CacheDiff,
  type Gedaechtnis,
  type GedaechtnisId,
  type Kandidat,
  type KandidatStatus,
  type Payload,
  type Stand,
  type Verdict,
  type Zug,
} from "./api";
import "./glassbox.css";
import "./pille.css";

type Paar = readonly [de: string, en: string];

const GEDAECHTNIS: Record<GedaechtnisId, Paar> = {
  G1: ["Gold-Kern", "Gold core"],
  G2: ["Vorlagen", "Templates"],
  G3: ["Stil", "Style"],
  G4: ["Fächer", "Subjects"],
  G5: ["Stand", "Progress"],
  G6: ["Pflege", "Upkeep"],
};
const ABSCHNITT: Record<AbschnittId, Paar> = {
  tools: ["Werkzeuge", "Tools"],
  system: ["System", "System"],
  skript: ["Skript", "Script"],
  verlauf: ["Verlauf", "History"],
  aktueller_zug: ["Aktueller Zug", "Current turn"],
};
const GRUND: Record<Ablehnungsgrund, Paar> = {
  budget: ["Budget", "budget"],
  score: ["Score", "score"],
  phase: ["Phase", "phase"],
  duplikat: ["Duplikat", "duplicate"],
};
const STATUS: Record<KandidatStatus, Paar> = {
  verworfen: ["verworfen", "rejected"],
  gekuerzt: ["gekürzt", "trimmed"],
  geladen: ["geladen", "loaded"],
};
const QUELLE: Record<Verdict["quelle"], Paar> = {
  router: ["Router", "Router"],
  didaktik_phasen_gate: ["Phasen-Gate", "Phase gate"],
  no_spoiler_guardrail: ["Kein-Spoiler-Schutz", "No-spoiler guard"],
};
/** ALLOW verdicts of `verdict_aus_no_spoiler` that say the check did not run. */
const NICHT_GEPRUEFT = ["no_spoiler:inaktiv", "no_spoiler:freigegeben"];
const REIHE: KandidatStatus[] = ["verworfen", "gekuerzt", "geladen"];
/** A request can hold megabytes of base64; the browser lays out this many characters at a time. */
const TEXT_SCHRITT = 200_000;
const ROH_OFFEN_KEY = "lern.glasbox.rohOffen";

function leseRohOffen(): boolean {
  try {
    return localStorage.getItem(ROH_OFFEN_KEY) !== "0";
  } catch {
    return true;
  }
}

const Sprache = createContext<AppSprache>("de");

function useText() {
  const sprache = useContext(Sprache);
  return {
    sprache,
    t: (de: string, en: string) => uebersetze(sprache, de, en),
    p: (paar: Paar) => uebersetze(sprache, paar[0], paar[1]),
    n: (zahl: number) => formatiereZahl(zahl, undefined, sprache),
  };
}

const uhr = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleTimeString("de-AT", { hour12: false });
};

function FeedbackKnopf({ schritt, name, onFeedback }: { schritt: string; name: string; onFeedback: (schritt: string) => void }) {
  const { t } = useText();
  const label = `${t("Feedback zu", "Feedback on")} ${name}`;
  return (
    <button type="button" className="gb-feedback" aria-label={label} title={label} onClick={() => onFeedback(schritt)}>
      <SymbolBild name="feedback" />
    </button>
  );
}

function Block({ titel, schritt, onFeedback, children }: { titel: string; schritt: string; onFeedback: (s: string) => void; children: ReactNode }) {
  return (
    <section className="gb-block" aria-label={titel}>
      <div className="gb-block-kopf">
        <h2>{titel}</h2>
        <FeedbackKnopf schritt={schritt} name={titel} onFeedback={onFeedback} />
      </div>
      {children}
    </section>
  );
}

function Marke({ stufe, name, children }: { stufe: Stufe; name: string; children: ReactNode }) {
  return (
    <span className="gb-marke" data-stufe={stufe}>
      <span className="glassbox-zeichen" aria-hidden="true">
        {ZEICHEN[stufe]}
      </span>
      <span className="gedaempft">{name}</span> {children}
    </span>
  );
}

/** Light, boundary, cache, gate and losses of the chosen turn. */
function Kopf({
  zug,
  dropped,
  rohOffen,
  onRohToggle,
  onFeedback,
}: {
  zug: Zug;
  dropped: number;
  rohOffen: boolean;
  onRohToggle: () => void;
  onFeedback: (s: string) => void;
}) {
  const { sprache, t, n } = useText();
  const offen = t("nicht gemessen", "not measured");
  const ampel = ampelVon(zug, 0, sprache);
  // A guard that was off has checked nothing.
  const schutz = schutzVon(zug);
  const gate = schutz.filter((v) => !NICHT_GEPRUEFT.includes(v.regel));
  const gebremst = gate.find((v) => v.aktion === "BLOCK") ?? gate.find((v) => v.aktion === "REWRITE");
  const grenze = zug.wahrheits_grenze === "cli_subprocess_stdio" ? "CLI Stdio-Verified" : "HTTP Wire-Verified";
  return (
    <header className="gb-kopf">
      <h1>
        {t("Zug", "Turn")} {zug.seq}
        <span className="gedaempft klein">
          {" "}
          {zug.modell} · {uhr(zug.zeit)}
        </span>
      </h1>
      <FeedbackKnopf schritt="zug" name={t("diesem Zug", "this turn")} onFeedback={onFeedback} />
      <button type="button" className="gb-roh-schalter" aria-expanded={rohOffen} aria-controls="gb-roh" onClick={onRohToggle}>
        <SymbolBild name={rohOffen ? "einklappen" : "ausklappen"} />
        <span>{rohOffen ? t("Roh-Beweis einklappen", "Collapse raw evidence") : t("Roh-Beweis anzeigen", "Show raw evidence")}</span>
      </button>
      <div className="gb-marken">
        <Marke stufe={ampel.stufe} name={t("Zug", "Turn")}>
          {ampel.wort}
          {zug.fehlercode && ` (${zug.fehlercode})`}
        </Marke>
        {/* Without captured bytes the boundary is only what the shell expected, not what it saw. */}
        <Marke stufe={zug.eingabe ? "gut" : "unbekannt"} name={t("Grenze", "Boundary")}>
          {zug.eingabe ? grenze : offen}
        </Marke>
        <Marke stufe={!zug.cache ? "unbekannt" : zug.cache.treffer > 0 ? "gut" : "achtung"} name={t("Cache-Hit", "Cache hit")}>
          {zug.cache ? `${Math.round((zug.cache.treffer / zug.cache.eingabe) * 100)} %` : offen}
        </Marke>
        <Marke stufe={gebremst ? "achtung" : gate.length ? "gut" : "unbekannt"} name="Gate">
          {gebremst ? gebremst.aktion : gate.length ? "OK" : schutz.length ? t("nicht geprüft", "not checked") : offen}
        </Marke>
        <Marke stufe={dropped > 0 ? "achtung" : "gut"} name="Drops">
          {n(dropped)}
        </Marke>
      </div>
    </header>
  );
}

function Zugliste({ zuege, seq, onWahl }: { zuege: Zug[]; seq: number; onWahl: (seq: number) => void }) {
  const { t, n } = useText();
  const laengster = Math.max(1, ...zuege.map((z) => z.dauer_ms));
  return (
    <ul className="gb-zuege">
      {[...zuege].reverse().map((z) => {
        const breite = (ms: number) => `${(Math.min(ms, z.dauer_ms) / laengster) * 100}%`;
        return (
          <li key={z.seq}>
            <button type="button" aria-pressed={z.seq === seq} onClick={() => onWahl(z.seq)}>
              <span>{z.seq}</span>
              <span className="gb-kurz">{z.modell}</span>
              <span className="gb-balken" aria-hidden="true">
                {z.eingabe && <span data-fehler={z.status === "fehler" || undefined} style={{ width: breite(z.dauer_ms) }} />}
                {z.erstes_wort_ms !== undefined && <i style={{ left: breite(z.erstes_wort_ms) }} />}
              </span>
              <span className="gb-rechts">
                {z.eingabe ? `${n(z.dauer_ms)} ms` : t("nicht gemessen", "not measured")}
                {z.status === "fehler" && ` · ${t("Fehler", "error")}`}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function Praefix({ zug }: { zug: Zug }) {
  const { t, p, n } = useText();
  const teile = zug.assembler?.praefix_balken ?? [];
  const summe = teile.reduce((s, a) => s + a.tokens, 0);
  if (summe === 0) return <KeinBericht />;
  return (
    <>
      <div className="gb-praefix" aria-hidden="true">
        {teile.map((a) => a.tokens > 0 && <span key={a.id} data-teil={a.id} style={{ flexGrow: a.tokens }} />)}
      </div>
      <ul className="gb-legende">
        {teile.map((a) => (
          <li key={a.id}>
            <span className="gb-farbe" data-teil={a.id} aria-hidden="true" />
            {p(ABSCHNITT[a.id])} <span className="gedaempft">≈ {n(a.tokens)}</span>
          </li>
        ))}
      </ul>
      <p className="gedaempft klein">
        {t(
          `In Sendereihenfolge, zusammen ≈ ${n(summe)} Tokens (geschätzt: Bytes durch 4).`,
          `In sending order, ≈ ${n(summe)} tokens in total (estimated: bytes divided by 4).`,
        )}
      </p>
    </>
  );
}

function KeinBericht() {
  const { t } = useText();
  return (
    <p className="gedaempft klein">
      {t(
        "Nicht gemessen: Zu diesem Aufruf gibt es keinen Assembler-Bericht.",
        "Not measured: there is no assembler report for this call.",
      )}
    </p>
  );
}

function Kandidaten({ g }: { g: Gedaechtnis }) {
  const { t, p, n } = useText();
  const liste = REIHE.flatMap((s) => g.kandidaten.filter((k) => k.status === s));
  if (liste.length === 0)
    return <p className="gedaempft klein">{t("Für diesen Zug wurden keine Kandidaten gemeldet.", "No candidates were reported for this turn.")}</p>;
  return (
    <ul className="gb-kandidaten">
      {liste.map((k: Kandidat, i) => (
        <li key={i} data-status={k.status}>
          <span className="gb-umbruch">
            {k.titel} <span className="gedaempft">{k.quelle}</span>
          </span>
          <span className="gb-rechts">
            {p(STATUS[k.status])}
            {k.grund && ` (${p(GRUND[k.grund])})`} ·{" "}
            <span className="gb-tokens">{`≈\u00A0${n(k.tokens)}\u00A0${t("Tokens", "tokens")}`}</span>
          </span>
          {k.detail && <span className="gb-detail gedaempft">{k.detail}</span>}
        </li>
      ))}
    </ul>
  );
}

function Gedaechtnisse({ zug, onFeedback }: { zug: Zug; onFeedback: (s: string) => void }) {
  const { t, p, n } = useText();
  const [offen, setOffen] = useState<GedaechtnisId | null>(null);
  const da = zug.assembler?.gedaechtnisse ?? [];
  const gewaehlt = da.find((g) => g.id === offen);
  return (
    <section className="gb-block" aria-label={t("Gedächtnisse", "Memories")}>
      <h2>{t("Gedächtnisse", "Memories")}</h2>
      {da.length === 0 ? (
        <KeinBericht />
      ) : (
        <div className="gb-karten">
          {da.map((g) => (
            <div key={g.id} className="gb-karte">
              <button
                type="button"
                aria-expanded={offen === g.id}
                aria-controls="gb-kandidaten"
                onClick={() => setOffen(offen === g.id ? null : g.id)}
              >
                <strong>
                  {g.id} {p(GEDAECHTNIS[g.id])}
                </strong>
                <span>
                  {n(g.geladen)} {p(STATUS.geladen)} · {n(g.gekuerzt)} {p(STATUS.gekuerzt)}
                </span>
                <span data-status={g.verworfen > 0 ? "verworfen" : undefined}>
                  {n(g.verworfen)} {p(STATUS.verworfen)}
                </span>
                <span className="gedaempft">≈ {n(g.tokens_geladen)} Tokens</span>
              </button>
              <FeedbackKnopf schritt={g.id} name={`${g.id} ${p(GEDAECHTNIS[g.id])}`} onFeedback={onFeedback} />
            </div>
          ))}
        </div>
      )}
      <div id="gb-kandidaten">{gewaehlt && <Kandidaten g={gewaehlt} />}</div>
    </section>
  );
}

function Steuerung({ verdicts }: { verdicts: Verdict[] }) {
  const { t, p } = useText();
  if (verdicts.length === 0) return <p className="gedaempft klein">{t("Für diesen Zug nicht gemessen.", "Not measured for this turn.")}</p>;
  return (
    <ul className="gb-kandidaten">
      {verdicts.map((v, i) => (
        <li key={i}>
          <span className="gb-umbruch">
            {p(QUELLE[v.quelle])} <span className="gedaempft">{v.regel}</span>
          </span>
          <strong className="gb-rechts" data-status={v.aktion === "BLOCK" || v.aktion === "REWRITE" ? "verworfen" : undefined}>
            {v.aktion}
          </strong>
          <span className="gb-detail gedaempft">
            {v.begruendung}
            {v.ziel && ` → ${v.ziel}`}
          </span>
          {v.vorher && <span className="gb-detail">{`${t("Vorher", "Before")}: ${v.vorher}`}</span>}
          {v.nachher && <span className="gb-detail">{`${t("Nachher", "After")}: ${v.nachher}`}</span>}
        </li>
      ))}
    </ul>
  );
}

/** Compares hashes of what was sent; whether the provider hit its cache is said by "Cache-Hit". */
function CacheUrteil({ diff }: { diff?: CacheDiff }) {
  const { t, p, n } = useText();
  if (!diff)
    return <p className="gedaempft klein">{t("Nicht gemessen: Es fehlt ein früherer Zug zum Vergleichen.", "Not measured: there is no earlier turn to compare with.")}</p>;
  const s = (ms: number) => `${n(Math.round(ms / 1000))} s`;
  const text = diff.erster_bruch
    ? t(`Bruch ab „${ABSCHNITT[diff.erster_bruch][0]}“`, `Broken from “${p(ABSCHNITT[diff.erster_bruch])}” on`)
    : !diff.modell_gleich
      ? t("Anderes Modell als im Zug davor", "Different model than in the turn before")
      : diff.diagnose === "gelb"
        ? t(`Präfix gleich, aber älter als ${s(diff.ttl_ms)}`, `Same prefix, but older than ${s(diff.ttl_ms)}`)
        : t("Präfix gleich", "Same prefix");
  const stufe: Stufe = diff.diagnose === "gruen" ? "gut" : diff.diagnose === "gelb" ? "achtung" : "fehler";
  return (
    <p>
      <Marke stufe={stufe} name={t(`gegen Zug ${diff.vorher_seq}`, `against turn ${diff.vorher_seq}`)}>
        {text} · {t("Abstand", "gap")} {s(diff.abstand_ms)}
      </Marke>
    </p>
  );
}

function DiffTabelle({ diff }: { diff: CacheDiff }) {
  const { t, p, n } = useText();
  return (
    <table className="gb-tabelle">
      <thead>
        <tr>
          <th scope="col">{t("Abschnitt", "Section")}</th>
          <th scope="col">{t("Zug", "Turn")} {diff.vorher_seq}</th>
          <th scope="col">{t("Dieser Zug", "This turn")}</th>
          <th scope="col">{t("Vergleich", "Comparison")}</th>
        </tr>
      </thead>
      <tbody>
        {diff.bloecke.map((b) => (
          <tr key={b.id}>
            <td>{p(ABSCHNITT[b.id])}</td>
            <td>
              <span className="mono">{b.vorher_sha256.slice(0, 8)}</span> ≈ {n(b.vorher_tokens)}
            </td>
            <td>
              <span className="mono">{b.nachher_sha256.slice(0, 8)}</span> ≈ {n(b.nachher_tokens)}
            </td>
            <td>
              {b.identisch
                ? b.vorher_sha256 === b.nachher_sha256
                  ? t("gleich", "same")
                  : t("nur angehängt", "only appended")
                : t("geändert", "changed")}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Top-level fields of a complete JSON object with kind and size; null if the text is none. */
export function strukturVon(text: string): { name: string; art: string; groesse: number }[] | null {
  try {
    const v: unknown = JSON.parse(text);
    if (v === null || typeof v !== "object" || Array.isArray(v)) return null;
    return Object.entries(v).map(([name, w]) => ({
      name,
      art: Array.isArray(w) ? `Array(${w.length})` : w === null ? "null" : typeof w,
      groesse: JSON.stringify(w).length,
    }));
  } catch {
    return null;
  }
}

type Voll = { id: string; art: "laedt" | "weg" } | { id: string; art: "da"; text: string; hashGleich: boolean | null };

async function sha256(buffer: ArrayBuffer): Promise<string | null> {
  try {
    const hash = await crypto.subtle.digest("SHA-256", buffer);
    return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("");
  } catch {
    return null;
  }
}

type Teil = "eingabe" | "ausgabe" | "cli_flags";
type Reiter = "struktur" | "roh" | "diff";

/** Level 2: the recorded bytes of one turn. Mounted anew per turn, so a big text never lingers. */
function RohBeweis({ zug, onFeedback }: { zug: Zug; onFeedback: (s: string) => void }) {
  const { t, n } = useText();
  const [teil, setTeil] = useState<Teil>("eingabe");
  const [reiter, setReiter] = useState<Reiter>("struktur");
  const [voll, setVoll] = useState<Voll | null>(null);
  const [bis, setBis] = useState(TEXT_SCHRITT);
  const teile = (
    [
      ["eingabe", t("Anfrage", "Request")],
      ["ausgabe", t("Antwort", "Response")],
      ["cli_flags", t("CLI-Aufruf", "CLI call")],
    ] as const
  ).filter(([id]) => id !== "cli_flags" || zug.cli_flags);
  const payload: Payload | undefined = zug[teil];
  const geladen = voll?.id === payload?.blob_id ? voll : null;
  const text = geladen?.art === "da" ? geladen.text : (payload?.vorschau_utf8 ?? "");

  async function laden(p: Payload) {
    setBis(TEXT_SCHRITT);
    setVoll({ id: p.blob_id, art: "laedt" });
    let neu: Voll;
    try {
      const bytes = await blobLaden(p.blob_id);
      const hash = await sha256(bytes);
      neu = {
        id: p.blob_id,
        art: "da",
        text: new TextDecoder().decode(bytes),
        hashGleich: hash === null ? null : hash === p.sha256_hex,
      };
    } catch {
      neu = { id: p.blob_id, art: "weg" };
    }
    // Another part was opened meanwhile: its state stays.
    setVoll((alt) => (alt?.id === p.blob_id ? neu : alt));
  }

  const reiterListe: [Reiter, string][] = [
    ["struktur", t("Struktur", "Structure")],
    ["roh", t("Roh", "Raw")],
    ["diff", "Diff"],
  ];
  function aufTaste(e: KeyboardEvent<HTMLDivElement>) {
    const schritt = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!schritt) return;
    e.preventDefault();
    const i = reiterListe.findIndex(([id]) => id === reiter);
    const ziel = reiterListe[(i + schritt + reiterListe.length) % reiterListe.length][0];
    setReiter(ziel);
    document.getElementById(`gb-reiter-${ziel}`)?.focus();
  }

  const felder = strukturVon(text);
  const vorschauBytes = payload ? new TextEncoder().encode(payload.vorschau_utf8).length : 0;
  return (
    <aside id="gb-roh" className="gb-roh" aria-label={t("Roh-Beweis", "Raw evidence")}>
      <div className="gb-block-kopf">
        <h2>{t("Roh-Beweis", "Raw evidence")}</h2>
        <FeedbackKnopf schritt={reiter === "diff" ? "cache" : teil} name={t("diesem Ausschnitt", "this excerpt")} onFeedback={onFeedback} />
      </div>
      <div className="reiter" role="tablist" aria-label={t("Darstellung", "View")} onKeyDown={aufTaste}>
        {reiterListe.map(([id, name]) => (
          <button
            key={id}
            type="button"
            role="tab"
            id={`gb-reiter-${id}`}
            aria-selected={reiter === id}
            aria-controls="gb-reiter-inhalt"
            tabIndex={reiter === id ? 0 : -1}
            onClick={() => setReiter(id)}
          >
            {name}
          </button>
        ))}
      </div>
      <div id="gb-reiter-inhalt" role="tabpanel" aria-labelledby={`gb-reiter-${reiter}`} className="gb-inhalt">
        {reiter === "diff" ? (
          <>
            <CacheUrteil diff={zug.assembler?.cache_diff} />
            {zug.assembler?.cache_diff && <DiffTabelle diff={zug.assembler.cache_diff} />}
          </>
        ) : (
          <>
            <div className="auswahl" role="group" aria-label={t("Teil des Aufrufs", "Part of the call")}>
              {teile.map(([id, name]) => (
                <button key={id} type="button" aria-pressed={teil === id} onClick={() => setTeil(id)}>
                  {name}
                </button>
              ))}
            </div>
            {!payload ? (
              <p className="gedaempft klein">{t("Nicht gemessen: Hier wurden keine Bytes aufgezeichnet.", "Not measured: no bytes were recorded here.")}</p>
            ) : (
              <>
                {geladen?.art !== "da" && (
                  <div className="gb-banner" data-testid="gb-banner">
                    <span>
                      {payload.gekuerzt
                        ? t(
                            `${n(vorschauBytes)} B Vorschau · ${n(payload.raw_bytes)} B ausgelagert`,
                            `${n(vorschauBytes)} B preview · ${n(payload.raw_bytes)} B kept aside`,
                          )
                        : t(`Bereinigte Vorschau · ${n(payload.raw_bytes)} B`, `Redacted preview · ${n(payload.raw_bytes)} B`)}
                    </span>
                    <button type="button" disabled={geladen?.art === "laedt"} onClick={() => void laden(payload)}>
                      {t("Vollansicht laden", "Load full view")}
                    </button>
                  </div>
                )}
                {geladen?.art === "weg" && (
                  <p className="fehler" role="alert">
                    {t("Nicht mehr da: Dieser Zug ist aus dem RAM-Puffer gefallen.", "Gone: this turn has left the RAM buffer.")}
                  </p>
                )}
                {geladen?.art === "da" && (
                  <p className="gb-banner" data-testid="gb-hash">
                    {geladen.hashGleich === null
                      ? t("Prüfsumme nicht gemessen", "Checksum not measured")
                      : geladen.hashGleich
                        ? t("Vollständig, SHA-256 stimmt", "Complete, SHA-256 matches")
                        : t("SHA-256 stimmt nicht", "SHA-256 does not match")}
                    {" · "}
                    {t("ungekürzt und nicht bereinigt", "uncut and not redacted")}
                  </p>
                )}
                {teil === "ausgabe" && zug.ausgabe_gekappt && (
                  <p className="warnung klein">
                    {t("Die Aufnahme der Antwort wurde an der Obergrenze abgeschnitten.", "The recording of the response was cut at its limit.")}
                  </p>
                )}
                {reiter === "roh" ? (
                  <>
                    <pre className="gb-text" tabIndex={0} aria-label={t("Text", "Text")}>
                      {text.slice(0, bis)}
                    </pre>
                    {text.length > bis && (
                      <button type="button" onClick={() => setBis(bis + TEXT_SCHRITT)}>
                        {t(`Mehr zeigen (noch ${n(text.length - bis)} Zeichen)`, `Show more (${n(text.length - bis)} characters left)`)}
                      </button>
                    )}
                  </>
                ) : (
                  <>
                    <dl className="gb-felder">
                      <dt>Bytes</dt>
                      <dd>{n(payload.raw_bytes)}</dd>
                      <dt>SHA-256</dt>
                      <dd className="mono">{payload.sha256_hex}</dd>
                      <dt>{t("Anbieter", "Provider")}</dt>
                      <dd>{zug.anbieter}</dd>
                      {zug.endpunkt && (
                        <>
                          <dt>{t("Endpunkt", "Endpoint")}</dt>
                          <dd className="gb-umbruch">{zug.endpunkt}</dd>
                        </>
                      )}
                      <dt>{zug.wahrheits_grenze === "cli_subprocess_stdio" ? "Exit-Code" : "HTTP-Status"}</dt>
                      <dd>{zug.http_status ?? zug.exit_code ?? t("nicht gemessen", "not measured")}</dd>
                      <dt>{t("Erstes Wort", "First word")}</dt>
                      <dd>{zug.erstes_wort_ms === undefined ? t("nicht gemessen", "not measured") : `${n(zug.erstes_wort_ms)} ms`}</dd>
                    </dl>
                    {felder ? (
                      <table className="gb-tabelle">
                        <thead>
                          <tr>
                            <th scope="col">{t("Feld", "Field")}</th>
                            <th scope="col">{t("Art", "Kind")}</th>
                            <th scope="col">{t("Zeichen", "Characters")}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {felder.map((f) => (
                            <tr key={f.name}>
                              <td className="mono">{f.name}</td>
                              <td>{f.art}</td>
                              <td>{n(f.groesse)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    ) : (
                      <p className="gedaempft klein">
                        {payload.gekuerzt && geladen?.art !== "da"
                          ? t("Die Felder zeigt erst die Vollansicht.", "The fields appear with the full view.")
                          : t("Kein einzelnes JSON-Objekt, siehe „Roh“.", "Not a single JSON object, see “Raw”.")}
                      </p>
                    )}
                  </>
                )}
              </>
            )}
          </>
        )}
      </div>
    </aside>
  );
}

/** Detached, read-only `"glassbox"` window (`index.html#glassbox`, GB-03). */
export function GlassboxFenster() {
  const [sprache, setSprache] = useState(leseAppSprache);
  const [stand, setStand] = useState<Stand | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [meldung, setMeldung] = useState<{ gut: boolean; text: string } | null>(null);
  /** null follows the newest turn. */
  const [gewaehlt, setGewaehlt] = useState<number | null>(null);
  const [rohOffen, setRohOffen] = useState(leseRohOffen);
  const t = (de: string, en: string) => uebersetze(sprache, de, en);

  function toggleRoh() {
    setRohOffen((alt) => {
      const neu = !alt;
      try {
        localStorage.setItem(ROH_OFFEN_KEY, neu ? "1" : "0");
      } catch {
        // Storage may be unavailable in restricted contexts; in-memory toggle still works.
      }
      return neu;
    });
  }

  useEffect(() => verbinde(setStand, (e) => setFehler(fehlerText(e))), []);
  // Look and language are changed in the main window; both windows share localStorage.
  useEffect(() => {
    const beiStorage = (e: StorageEvent) => {
      wendeDarstellungAn(ladeDarstellung());
      if (e.key !== null && e.key !== APP_SPRACHE_KEY) return;
      wendeAppSpracheAn();
      setSprache(leseAppSprache());
    };
    window.addEventListener("storage", beiStorage);
    return () => window.removeEventListener("storage", beiStorage);
  }, []);

  const zuege = stand?.zuege ?? [];
  const zug = zuege.find((z) => z.seq === gewaehlt) ?? zuege.at(-1);

  function feedback(schritt: string) {
    if (!zug) return;
    setMeldung(null);
    feedbackAnfordern(zug.seq, schritt)
      .then(() => setMeldung({ gut: true, text: t("Das Feedback ist im Hauptfenster geöffnet.", "The feedback is open in the main window.") }))
      .catch((e) => setMeldung({ gut: false, text: fehlerText(e, sprache) }));
  }

  return (
    <Sprache.Provider value={sprache}>
      <main className="gb-fenster" aria-label={t("Glasbox", "Glass box")}>
        {fehler ? (
          <p className="fehler" role="alert">
            {t("Die Glasbox bekommt keine Daten. Schließ das Fenster und öffne es neu.", "The glass box gets no data. Close the window and open it again.")} {fehler}
          </p>
        ) : !stand ? (
          <p className="gedaempft gb-spaeter" role="status">
            {t("Lädt …", "Loading …")}
          </p>
        ) : !zug ? (
          <p role="status">
            {stand.dropped > 0
              ? t(`${stand.dropped} Aufrufe wurden nicht aufgezeichnet.`, `${stand.dropped} calls were not recorded.`)
              : t("Noch kein Aufruf aufgezeichnet. Stell dem Tutor eine Frage.", "No call recorded yet. Ask the tutor a question.")}
          </p>
        ) : (
          <>
            <Kopf zug={zug} dropped={stand.dropped} rohOffen={rohOffen} onRohToggle={toggleRoh} onFeedback={feedback} />
            <div className={rohOffen ? "gb-spalten" : "gb-spalten gb-roh-zu"}>
              <div className="gb-links">
                <section className="gb-block" aria-label={t("Aufrufe", "Calls")}>
                  <div className="gb-block-kopf">
                    <h2>{t("Aufrufe und Dauer", "Calls and duration")}</h2>
                    {gewaehlt !== null && (
                      <button type="button" className="verweis" onClick={() => setGewaehlt(null)}>
                        {t("Neuestem folgen", "Follow newest")}
                      </button>
                    )}
                  </div>
                  <Zugliste zuege={zuege} seq={zug.seq} onWahl={setGewaehlt} />
                </section>
                <Block titel={t("Präfix", "Prefix")} schritt="praefix" onFeedback={feedback}>
                  <Praefix zug={zug} />
                </Block>
                <Gedaechtnisse zug={zug} onFeedback={feedback} />
                <Block titel={t("Präfix-Vergleich", "Prefix comparison")} schritt="cache" onFeedback={feedback}>
                  <CacheUrteil diff={zug.assembler?.cache_diff} />
                </Block>
                <Block titel={t("Steuerung", "Steering")} schritt="steuerung" onFeedback={feedback}>
                  <Steuerung verdicts={zug.assembler?.verdicts ?? []} />
                </Block>
              </div>
              {rohOffen && <RohBeweis key={zug.seq} zug={zug} onFeedback={feedback} />}
            </div>
          </>
        )}
        <footer className="gedaempft klein">
          {meldung && (
            <p className={meldung.gut ? "erfolg" : "fehler"} role={meldung.gut ? "status" : "alert"}>
              {meldung.text}
            </p>
          )}
          <p>{nichtErfasst(sprache)}</p>
        </footer>
      </main>
    </Sprache.Provider>
  );
}
