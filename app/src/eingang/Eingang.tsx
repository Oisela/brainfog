import { useCallback, useEffect, useRef, useState } from "react";
import { Denkfeld } from "../lernen/Denkfeld";
import { Markdown } from "../markdown/Markdown";
import { useVault } from "../vault";
import { tauriEingangApi, type EingangApi, type EingangStand, type KnotenVorschlag } from "./api";
import "../lernen/lernen.css";
import "./eingang.css";

interface Props {
  api?: EingangApi;
}

/** The last step, with its way back: there is no question before it. */
interface Schritt {
  satz: string;
  zurueck: () => Promise<void>;
}

const ARTEN: Record<string, string> = {
  aussage: "Aussage",
  formel: "Formel",
  begriff: "Begriff",
  methode: "Methode",
  aufgabe: "Aufgabe",
  groessenordnung: "Größenordnung",
  skizze: "Skizze",
};

const ART_REIHENFOLGE = Object.keys(ARTEN);
const ART_SONSTIGE = "sonstige";

function artSchluessel(k: KnotenVorschlag): string {
  return k.art && k.art in ARTEN ? k.art : ART_SONSTIGE;
}

function artLabel(schluessel: string): string {
  if (schluessel === "alle") return "Alle";
  return ARTEN[schluessel] ?? "Sonstige";
}

function passtZurSuche(k: KnotenVorschlag, q: string): boolean {
  const art = artSchluessel(k);
  return (
    k.titel.toLowerCase().includes(q) ||
    k.aussage.toLowerCase().includes(q) ||
    k.text.toLowerCase().includes(q) ||
    (k.quelle?.toLowerCase().includes(q) ?? false) ||
    (k.hinweis?.toLowerCase().includes(q) ?? false) ||
    (k.art?.toLowerCase().includes(q) ?? false) ||
    artLabel(art).toLowerCase().includes(q) ||
    k.themen.some((t) => t.titel.toLowerCase().includes(q)) ||
    k.aliase.some((a) => a.toLowerCase().includes(q))
  );
}

function Zusatz({ titel, eintraege }: { titel: string; eintraege: string[] }) {
  if (eintraege.length === 0) return null;
  return (
    <div className="eingang-zusatz">
      <span className="etikett">{titel}</span>
      <Markdown text={eintraege.map((e) => `- ${e}`).join("\n")} />
    </div>
  );
}

/** One proposal, open: everything it says, and the two fields that become the learner's own. */
function Vorschlag({
  k,
  beschaeftigt,
  onBestaetigen,
  onAblehnen,
}: {
  k: KnotenVorschlag;
  beschaeftigt: boolean;
  onBestaetigen: (aussage: string, text: string, ohneOffene: boolean) => void;
  onAblehnen: () => void;
}) {
  const [aussage, setAussage] = useState(k.aussage);
  const [text, setText] = useState(k.text);
  const offen = k.offen.length > 0;
  const kannBestaetigen = !offen && !beschaeftigt && aussage.trim().length > 0;
  const kopf = [k.art ? ARTEN[k.art] ?? k.art : null, ...k.themen.map((t) => t.titel), k.quelle && `von ${k.quelle}`];

  return (
    <div className="eingang-vorschlag" data-testid="vorschlag">
      <p className="etikett">{kopf.filter(Boolean).join(" · ")}</p>
      {k.hinweis && (
        <div className="gedaempft klein eingang-hinweis">
          <Markdown text={k.hinweis} />
        </div>
      )}
      <Denkfeld
        titel="Kernaussage, in deinen Worten"
        wert={aussage}
        onWert={setAussage}
        onAbschicken={() => kannBestaetigen && onBestaetigen(aussage, text, false)}
        deaktiviert={beschaeftigt}
      />
      <Denkfeld
        titel="Formel und Text, darf leer sein"
        wert={text}
        onWert={setText}
        onAbschicken={() => kannBestaetigen && onBestaetigen(aussage, text, false)}
        deaktiviert={beschaeftigt}
      />
      {k.gueltig_wenn && (
        <div className="eingang-zusatz">
          <span className="etikett">Gilt, wenn</span>
          <Markdown text={k.gueltig_wenn} />
        </div>
      )}
      <Zusatz titel="Auch genannt" eintraege={k.aliase} />
      <Zusatz titel="Grenzfälle" eintraege={k.grenzfaelle} />
      <Zusatz titel="Fallen" eintraege={k.fallen} />
      {offen && (
        <p className="klein" data-testid="offene-verweise">
          Baut auf etwas, das noch kein Knoten ist: {k.offen.map((o) => o.titel).join(", ")}. Bestätige das zuerst, oder
          übernimm diesen Vorschlag ohne diese Verweise.
        </p>
      )}
      <div className="wiederholen-knoepfe">
        {!offen && (
          <button className="primaer" disabled={!kannBestaetigen} onClick={() => onBestaetigen(aussage, text, false)}>
            Bestätigen <kbd>Strg+Enter</kbd>
          </button>
        )}
        {offen && (
          <button disabled={beschaeftigt || !aussage.trim()} onClick={() => onBestaetigen(aussage, text, true)}>
            Ohne diese Verweise bestätigen
          </button>
        )}
        <button disabled={beschaeftigt} onClick={onAblehnen}>
          Ablehnen
        </button>
      </div>
    </div>
  );
}

/**
 * „Eingang“: what an AI proposed waits here for a decision. Nothing reaches the vault without it,
 * and the core statement is the learner's: he rewrites it before confirming. All rules are in
 * `lern_core::eingang::knoten`.
 */
export function Eingang({ api = tauriEingangApi }: Props) {
  const { vault } = useVault();
  const [stand, setStand] = useState<EingangStand | null>(null);
  const [offenId, setOffenId] = useState<string | null>(null);
  const [artFilter, setArtFilter] = useState<string>("alle");
  const [suche, setSuche] = useState("");
  const [fehler, setFehler] = useState<string | null>(null);
  const [schritt, setSchritt] = useState<Schritt | null>(null);
  const [beschaeftigt, setBeschaeftigt] = useState(false);
  const sucheRef = useRef<HTMLInputElement>(null);
  const montiertRef = useRef(true);
  const kontextRef = useRef(0);
  const ladeSeqRef = useRef(0);
  const tuLaeuftRef = useRef(false);

  useEffect(() => {
    montiertRef.current = true;
    return () => {
      montiertRef.current = false;
    };
  }, []);

  const laden = useCallback(
    async (erwarteterKontext?: number) => {
      const seq = ++ladeSeqRef.current;
      const s = await api.stand();
      if (!montiertRef.current || seq !== ladeSeqRef.current) return;
      if (erwarteterKontext !== undefined && erwarteterKontext !== kontextRef.current) return;
      setStand(s);
      // The next one stays open, so a pile of proposals goes one after the other.
      setOffenId((id) => (s.vorschlaege.some((k) => k.id === id) ? id : s.vorschlaege[0]?.id ?? null));
    },
    [api],
  );

  useEffect(() => {
    const kontext = ++kontextRef.current;
    const seq = ++ladeSeqRef.current;
    tuLaeuftRef.current = false;
    setBeschaeftigt(false);
    setStand(null);
    setArtFilter("alle");
    setSuche("");
    setSchritt(null);
    setFehler(null);
    api.stand().then(
      (s) => {
        if (!montiertRef.current || kontext !== kontextRef.current || seq !== ladeSeqRef.current) return;
        setStand(s);
        setOffenId((id) => (s.vorschlaege.some((k) => k.id === id) ? id : s.vorschlaege[0]?.id ?? null));
      },
      (e) => {
        if (!montiertRef.current || kontext !== kontextRef.current || seq !== ladeSeqRef.current) return;
        setFehler(String(e));
      },
    );
  }, [api, vault.root]);

  async function tu(schrittTun: () => Promise<Schritt | null>) {
    if (tuLaeuftRef.current) return;
    tuLaeuftRef.current = true;
    const kontext = kontextRef.current;
    setBeschaeftigt(true);
    try {
      const s = await schrittTun();
      if (!montiertRef.current || kontext !== kontextRef.current) return;
      setSchritt(s);
      setFehler(null);
      await laden(kontext);
    } catch (e) {
      if (!montiertRef.current || kontext !== kontextRef.current) return;
      setFehler(String(e));
    } finally {
      if (kontext === kontextRef.current) {
        tuLaeuftRef.current = false;
        if (montiertRef.current) setBeschaeftigt(false);
      }
    }
  }

  function bestaetige(k: KnotenVorschlag, aussage: string, text: string, ohneOffene: boolean) {
    void tu(async () => {
      const u = await api.bestaetigen(k.id, k.stand, aussage, text, ohneOffene);
      return { satz: `„${u.titel}“ ist jetzt ein Knoten.`, zurueck: () => api.zuruecknehmen(u.id, u.stand) };
    });
  }

  function lehneAb(k: KnotenVorschlag) {
    void tu(async () => {
      await api.ablehnen(k.id, k.stand);
      return { satz: `„${k.titel}“ ist abgelehnt.`, zurueck: () => api.zurueckholen(k.id) };
    });
  }

  if (!stand) {
    return (
      <section className="ansicht">
        <h1>Eingang</h1>
        {fehler ? (
          <p className="fehler" role="alert">
            {fehler}
          </p>
        ) : (
          <p className="gedaempft">Der Eingang wird gelesen …</p>
        )}
      </section>
    );
  }

  const vorschlaege = stand.vorschlaege;
  const q = suche.trim().toLowerCase();
  const suchTreffer = q ? vorschlaege.filter((k) => passtZurSuche(k, q)) : vorschlaege;
  const vorhandeneArten = new Set(vorschlaege.map(artSchluessel));
  const filterOptionen = [
    "alle",
    ...ART_REIHENFOLGE.filter((a) => vorhandeneArten.has(a) || artFilter === a),
    ...(vorhandeneArten.has(ART_SONSTIGE) || artFilter === ART_SONSTIGE ? [ART_SONSTIGE] : []),
  ];
  const zaehler: Record<string, number> = { alle: suchTreffer.length };
  for (const k of suchTreffer) {
    const a = artSchluessel(k);
    zaehler[a] = (zaehler[a] ?? 0) + 1;
  }
  const gefiltert = artFilter === "alle" ? suchTreffer : suchTreffer.filter((k) => artSchluessel(k) === artFilter);
  const sucheTrim = suche.trim();
  const leerMeldung = sucheTrim
    ? artFilter === "alle"
      ? `Keine Einträge für „${sucheTrim}“.`
      : `Keine Einträge für „${sucheTrim}“ in ${artLabel(artFilter)}.`
    : `Keine Einträge für „${artLabel(artFilter)}“.`;

  return (
    <section className="ansicht eingang">
      <h1>Eingang</h1>
      {schritt && (
        <p className="eingang-schritt klein" role="status" data-testid="eingang-schritt">
          <span>{schritt.satz}</span>
          <button
            className="verweis"
            disabled={beschaeftigt}
            onClick={() => void tu(async () => (await schritt.zurueck(), null))}
          >
            Rückgängig
          </button>
        </p>
      )}
      {fehler && (
        <p className="fehler klein" role="alert">
          {fehler}
        </p>
      )}

      {vorschlaege.length === 0 ? (
        <p className="gedaempft">Noch nichts im Eingang.</p>
      ) : (
        <>
          <div className="eingang-filter" data-testid="eingang-filter">
            <div className="auswahl eingang-filter-wahl" role="group" aria-label="Vorschläge nach Art filtern">
              {filterOptionen.map((wert) => (
                <button
                  key={wert}
                  type="button"
                  aria-pressed={artFilter === wert}
                  data-testid={`eingang-filter-${wert}`}
                  onClick={() => setArtFilter(wert)}
                >
                  <span>{artLabel(wert)}</span>
                  <span className="eingang-filter-zahl">{zaehler[wert] ?? 0}</span>
                </button>
              ))}
            </div>
            <div className="eingang-suche-feld">
              <input
                ref={sucheRef}
                type="search"
                className="eingang-suche"
                data-testid="eingang-suche"
                aria-label="Eingang durchsuchen"
                placeholder="Suchen …"
                value={suche}
                onChange={(ev) => setSuche(ev.target.value)}
                onKeyDown={(ev) => {
                  if (ev.key === "Escape" && suche) {
                    ev.preventDefault();
                    ev.stopPropagation();
                    ev.nativeEvent.stopPropagation();
                    setSuche("");
                  }
                }}
              />
              {suche && (
                <button
                  type="button"
                  className="eingang-suche-leeren"
                  data-testid="eingang-suche-leeren"
                  aria-label="Suche leeren"
                  onClick={() => {
                    setSuche("");
                    sucheRef.current?.focus();
                  }}
                >
                  ×
                </button>
              )}
            </div>
          </div>

          {gefiltert.length === 0 ? (
            <div className="eingang-leer" data-testid="eingang-leer" role="status">
              <p>{leerMeldung}</p>
              <button
                type="button"
                data-testid="eingang-filter-reset"
                onClick={() => {
                  setArtFilter("alle");
                  setSuche("");
                }}
              >
                Filter zurücksetzen
              </button>
            </div>
          ) : (
            <ul className="eingang-liste" aria-label="Knoten-Vorschläge">
              {gefiltert.map((k) => {
                const auf = k.id === offenId;
                return (
                  <li key={k.id}>
                    <button
                      className="eingang-zeile"
                      aria-expanded={auf}
                      onClick={() => setOffenId(auf ? null : k.id)}
                    >
                      <span className="eingang-titel">
                        <Markdown text={k.titel} />
                      </span>
                      {!auf && (
                        <span className="klein gedaempft">
                          <Markdown text={k.aussage} />
                        </span>
                      )}
                    </button>
                    {auf && (
                      <Vorschlag
                        key={k.stand}
                        k={k}
                        beschaeftigt={beschaeftigt}
                        onBestaetigen={(a, t, o) => bestaetige(k, a, t, o)}
                        onAblehnen={() => lehneAb(k)}
                      />
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}

      {stand.weitere > 0 && (
        <p className="gedaempft klein" data-testid="eingang-weitere">
          Dazu liegen hier {stand.weitere === 1 ? "ein weiterer Entwurf" : `${stand.weitere} weitere Entwürfe`}: Lektionen,
          Prüfungen oder Applets. Die übernimmt die App noch nicht.
        </p>
      )}
      {stand.kaputt.length > 0 && (
        <div className="eingang-zusatz">
          <span className="etikett">Nicht lesbar</span>
          <ul className="klein gedaempft">
            {stand.kaputt.map((k) => (
              <li key={k} className="mono">
                {k}
              </li>
            ))}
          </ul>
        </div>
      )}

      {stand.abgelehnt.length > 0 && (
        <details className="eingang-abgelehnt">
          <summary className="etikett">Abgelehnt ({stand.abgelehnt.length})</summary>
          <ul className="eingang-liste">
            {stand.abgelehnt.map((k) => (
              <li key={k.id} className="eingang-abgelehnt-zeile">
                <span>
                  <Markdown text={k.titel} />
                </span>
                <button
                  className="verweis klein"
                  disabled={beschaeftigt}
                  onClick={() => void tu(async () => (await api.zurueckholen(k.id), null))}
                >
                  Zurückholen
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
