import { useCallback, useEffect, useRef, useState } from "react";
import { FilterLeerZustand, FilterLeiste } from "../design/FilterLeiste";
import { uebersetze, useAppSprache, type AppSprache } from "../einstellungen/appSprache";
import { Denkfeld } from "../lernen/Denkfeld";
import { enthaelt, normalisiere } from "../lernen/liste";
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

const ARTEN: Record<string, { de: string; en: string }> = {
  aussage: { de: "Aussage", en: "Statement" },
  formel: { de: "Formel", en: "Formula" },
  begriff: { de: "Begriff", en: "Concept" },
  methode: { de: "Methode", en: "Method" },
  aufgabe: { de: "Aufgabe", en: "Problem" },
  groessenordnung: { de: "Größenordnung", en: "Order of magnitude" },
  skizze: { de: "Skizze", en: "Sketch" },
};

const ART_REIHENFOLGE = Object.keys(ARTEN);
const ART_SONSTIGE = "sonstige";

function artSchluessel(k: KnotenVorschlag): string {
  return k.art && k.art in ARTEN ? k.art : ART_SONSTIGE;
}

function artLabel(schluessel: string, sprache: AppSprache = "de"): string {
  if (schluessel === "alle") return uebersetze(sprache, "Alle", "All");
  const eintrag = ARTEN[schluessel];
  return eintrag ? (sprache === "en" ? eintrag.en : eintrag.de) : uebersetze(sprache, "Sonstige", "Other");
}

/** `q` is already normalised, see `normalisiere`. */
function passtZurSuche(k: KnotenVorschlag, q: string, sprache: AppSprache): boolean {
  const artKey = artSchluessel(k);
  return [
    k.titel,
    k.aussage,
    k.text,
    k.quelle,
    k.hinweis,
    k.art,
    artLabel(artKey, sprache),
    artLabel(artKey, "de"),
    ...k.themen.map((t) => t.titel),
    ...k.aliase,
  ].some((feld) => enthaelt(normalisiere(feld ?? ""), q));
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
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const [aussage, setAussage] = useState(k.aussage);
  const [text, setText] = useState(k.text);
  const offen = k.offen.length > 0;
  const kannBestaetigen = !offen && !beschaeftigt && aussage.trim().length > 0;
  const artText = k.art ? (ARTEN[k.art] ? (sprache === "en" ? ARTEN[k.art].en : ARTEN[k.art].de) : k.art) : null;
  const kopf = [
    artText,
    ...k.themen.map((th) => th.titel),
    k.quelle && t(`von ${k.quelle}`, `from ${k.quelle}`),
  ];

  return (
    <div className="eingang-vorschlag" data-testid="vorschlag">
      <p className="etikett">{kopf.filter(Boolean).join(" · ")}</p>
      {k.hinweis && (
        <div className="gedaempft klein eingang-hinweis">
          <Markdown text={k.hinweis} />
        </div>
      )}
      <Denkfeld
        titel={t("Kernaussage, in deinen Worten", "Core statement, in your own words")}
        wert={aussage}
        onWert={setAussage}
        onAbschicken={() => kannBestaetigen && onBestaetigen(aussage, text, false)}
        deaktiviert={beschaeftigt}
      />
      <Denkfeld
        titel={t("Formel und Text, darf leer sein", "Formula and text, may be empty")}
        wert={text}
        onWert={setText}
        onAbschicken={() => kannBestaetigen && onBestaetigen(aussage, text, false)}
        deaktiviert={beschaeftigt}
      />
      {k.gueltig_wenn && (
        <div className="eingang-zusatz">
          <span className="etikett">{t("Gilt, wenn", "Valid when")}</span>
          <Markdown text={k.gueltig_wenn} />
        </div>
      )}
      <Zusatz titel={t("Auch genannt", "Also called")} eintraege={k.aliase} />
      <Zusatz titel={t("Grenzfälle", "Limiting cases")} eintraege={k.grenzfaelle} />
      <Zusatz titel={t("Fallen", "Pitfalls")} eintraege={k.fallen} />
      {offen && (
        <p className="klein" data-testid="offene-verweise">
          {t(
            `Baut auf etwas, das noch kein Knoten ist: ${k.offen.map((o) => o.titel).join(", ")}. Bestätige das zuerst, oder übernimm diesen Vorschlag ohne diese Verweise.`,
            `Builds on something that is not a node yet: ${k.offen.map((o) => o.titel).join(", ")}. Confirm that first, or accept this proposal without those links.`,
          )}
        </p>
      )}
      <div className="wiederholen-knoepfe">
        {!offen && (
          <button className="primaer" disabled={!kannBestaetigen} onClick={() => onBestaetigen(aussage, text, false)}>
            {t("Bestätigen", "Confirm")} <kbd>{t("Strg+Enter", "Ctrl+Enter")}</kbd>
          </button>
        )}
        {offen && (
          <button disabled={beschaeftigt || !aussage.trim()} onClick={() => onBestaetigen(aussage, text, true)}>
            {t("Ohne diese Verweise bestätigen", "Confirm without these links")}
          </button>
        )}
        <button disabled={beschaeftigt} onClick={onAblehnen}>
          {t("Ablehnen", "Reject")}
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
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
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
      return {
        satz: t(`„${u.titel}“ ist jetzt ein Knoten.`, `"${u.titel}" is now a node.`),
        zurueck: () => api.zuruecknehmen(u.id, u.stand),
      };
    });
  }

  function lehneAb(k: KnotenVorschlag) {
    void tu(async () => {
      await api.ablehnen(k.id, k.stand);
      return {
        satz: t(`„${k.titel}“ ist abgelehnt.`, `"${k.titel}" was rejected.`),
        zurueck: () => api.zurueckholen(k.id),
      };
    });
  }

  if (!stand) {
    return (
      <section className="ansicht">
        <h1>{t("Eingang", "Inbox")}</h1>
        {fehler ? (
          <p className="fehler" role="alert">
            {fehler}
          </p>
        ) : (
          <p className="gedaempft">{t("Der Eingang wird gelesen …", "Reading inbox …")}</p>
        )}
      </section>
    );
  }

  const vorschlaege = stand.vorschlaege;
  const q = normalisiere(suche.trim());
  const suchTreffer = q ? vorschlaege.filter((k) => passtZurSuche(k, q, sprache)) : vorschlaege;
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

  return (
    <section className="ansicht eingang">
      <h1>{t("Eingang", "Inbox")}</h1>
      {schritt && (
        <p className="eingang-schritt klein" role="status" data-testid="eingang-schritt">
          <span>{schritt.satz}</span>
          <button
            className="verweis"
            disabled={beschaeftigt}
            onClick={() => void tu(async () => (await schritt.zurueck(), null))}
          >
            {t("Rückgängig", "Undo")}
          </button>
        </p>
      )}
      {fehler && (
        <p className="fehler klein" role="alert">
          {fehler}
        </p>
      )}

      {vorschlaege.length === 0 ? (
        <p className="gedaempft">{t("Noch nichts im Eingang.", "Nothing in the inbox yet.")}</p>
      ) : (
        <>
          <FilterLeiste
            name="eingang"
            optionen={filterOptionen.map((wert) => ({
              wert,
              label: artLabel(wert, sprache),
              anzahl: zaehler[wert] ?? 0,
            }))}
            wahl={artFilter}
            onWahl={setArtFilter}
            wahlLabel={t("Vorschläge nach Art filtern", "Filter proposals by type")}
            suche={suche}
            onSuche={setSuche}
            sucheLabel={t("Eingang durchsuchen", "Search inbox")}
            platzhalter={t("Suchen …", "Search …")}
            sucheRef={sucheRef}
          />

          {gefiltert.length === 0 ? (
            <FilterLeerZustand
              name="eingang"
              was={t("Einträge", "entries")}
              suche={suche}
              filter={artFilter === "alle" ? undefined : artLabel(artFilter, sprache)}
              onZuruecksetzen={() => {
                setArtFilter("alle");
                setSuche("");
                // The button that was clicked disappears.
                sucheRef.current?.focus();
              }}
            />
          ) : (
            <ul className="eingang-liste" aria-label={t("Knoten-Vorschläge", "Node proposals")}>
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
                        onBestaetigen={(a, tx, o) => bestaetige(k, a, tx, o)}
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
          {t(
            `Dazu liegen hier ${stand.weitere === 1 ? "ein weiterer Entwurf" : `${stand.weitere} weitere Entwürfe`}: Lektionen, Prüfungen oder Applets. Die übernimmt die App noch nicht.`,
            `There ${stand.weitere === 1 ? "is 1 more draft" : `are ${stand.weitere} more drafts`} here: lessons, exams, or applets. The app does not import those yet.`,
          )}
        </p>
      )}
      {stand.kaputt.length > 0 && (
        <div className="eingang-zusatz">
          <span className="etikett">{t("Nicht lesbar", "Unreadable")}</span>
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
          <summary className="etikett">
            {t(`Abgelehnt (${stand.abgelehnt.length})`, `Rejected (${stand.abgelehnt.length})`)}
          </summary>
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
                  {t("Zurückholen", "Restore")}
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
