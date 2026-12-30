import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import type { FachZeile } from "../api";
import { dazugekommenEintraege } from "../ansichten/heute-karten";
import { Haken, Skizze } from "../design/Tinte";
import { pl, uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { FeldDiktat } from "../sprache/DiktatKnopf";
import { tauriTagApi, type CheckoutVorschau, type TagApi, type WocheStand } from "./api";
import { Blatt, PunktText, umschalten, Wahl, WocheBalken } from "./teile";

/**
 * Evening check-out "Schluss für heute" (0.8.20, S1): mental offloading / shutdown ritual.
 * Step 0: only what was accomplished today + week progress.
 * Step 1: empty the head ("vormerken") so unfinished thoughts rest until tomorrow.
 * Step 2: tomorrow's plan (chosen on top, sorted by Cortex) so the brain can switch off.
 * Step 3 (BisMorgen): full-page dark calm.
 */
export function Checkout({
  datum,
  faecher,
  onFertig,
  onAbbrechen,
  api = tauriTagApi,
}: {
  datum: string;
  faecher: readonly FachZeile[];
  onFertig: () => void;
  onAbbrechen: () => void;
  api?: TagApi;
}) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const schritte = [
    t("Geschafft", "Done"),
    t("Kopf leeren", "Clear head"),
    t("Morgen", "Tomorrow"),
    t("Ruhe", "Rest"),
  ] as const;
  const impulse = [
    t("Morgen zuerst: ", "First tomorrow: "),
    t("Noch unklar: ", "Still unclear: "),
    t("Frage für den Tutor: ", "Question for tutor: "),
  ] as const;
  const [vorschau, setVorschau] = useState<CheckoutVorschau | null>(null);
  const [woche, setWoche] = useState<WocheStand | null>(null);
  const [gewaehlt, setGewaehlt] = useState<string[]>([]);
  const [notiz, setNotiz] = useState("");
  const [schritt, setSchritt] = useState(0);
  const [speichert, setSpeichert] = useState(false);
  const [erledigend, setErledigend] = useState<string[]>([]);
  const [fehler, setFehler] = useState<string | null>(null);
  const [versuch, setVersuch] = useState(0);
  const feld = useRef<HTMLInputElement>(null);
  const aktivRef = useRef(true);
  const wocheSeqRef = useRef(0);

  useEffect(() => {
    aktivRef.current = true;
    return () => {
      aktivRef.current = false;
    };
  }, []);

  useEffect(() => {
    let aktuell = true;
    setFehler(null);
    const wocheSeq = ++wocheSeqRef.current;
    api.checkoutVorschau().then(
      (v) => {
        if (!aktuell) return;
        setVorschau(v);
        setGewaehlt(v.morgen_vorschlag.filter((id) => v.morgen_auswahl.some((p) => p.id === id)));
        setFehler(null);
      },
      (e) => aktuell && setFehler(String(e)),
    );
    api.woche().then(
      (w) => aktuell && wocheSeq === wocheSeqRef.current && setWoche(w),
      () => {},
    );
    return () => {
      aktuell = false;
    };
  }, [api, datum, versuch]);

  const geschafft = useMemo(() => {
    if (!vorschau) return [];
    return [
      ...vorschau.geschafft.map((p) => ({ key: p.id, inhalt: <PunktText punkt={p} faecher={faecher} /> })),
      ...dazugekommenEintraege(vorschau.dazugekommen).map((e) => ({ key: e.text, inhalt: `${e.anzahl} ${e.text}` })),
    ];
  }, [vorschau, faecher]);

  async function fertig() {
    if (speichert || erledigend.length > 0) return;
    setSpeichert(true);
    setFehler(null);
    try {
      await api.checkoutAbschliessen(notiz.trim() || null, gewaehlt);
      if (!aktivRef.current) return;
      onFertig();
    } catch (e) {
      if (!aktivRef.current) return;
      setFehler(String(e));
      setSpeichert(false);
    }
  }

  async function abhaken(id: string) {
    if (speichert || erledigend.includes(id)) return;
    setErledigend((alt) => [...alt, id]);
    setFehler(null);
    try {
      await api.punktAbhaken(id);
      if (!aktivRef.current) return;
      const wocheSeq = ++wocheSeqRef.current;
      void api.woche().then(
        (w) => {
          if (aktivRef.current && wocheSeq === wocheSeqRef.current) setWoche(w);
        },
        () => {},
      );
      setGewaehlt((g) => g.filter((x) => x !== id));
      setVorschau((alt) => {
        if (!alt) return alt;
        const punkt = alt.morgen_auswahl.find((p) => p.id === id);
        return {
          ...alt,
          morgen_auswahl: alt.morgen_auswahl.filter((p) => p.id !== id),
          morgen_vorschlag: alt.morgen_vorschlag.filter((x) => x !== id),
          geschafft:
            punkt && !alt.geschafft.some((g) => g.id === id)
              ? [...alt.geschafft, { ...punkt, erledigt: true }]
              : alt.geschafft,
        };
      });
    } catch (e) {
      if (!aktivRef.current) return;
      setFehler(String(e));
    } finally {
      if (aktivRef.current) setErledigend((alt) => alt.filter((x) => x !== id));
    }
  }

  function impulsEinfuegen(text: string) {
    setNotiz((alt) => (alt.trim() ? `${alt.trimEnd()} · ${text}` : text));
    feld.current?.focus();
  }

  const fehlerZeile = fehler && (
    <p className="klein fehler" role="alert">
      {fehler}
    </p>
  );
  if (!vorschau) {
    const fehlerAktionen = fehler ? (
      <>
        <button type="button" onClick={onAbbrechen}>
          {t("Zurück", "Back")}
        </button>
        <button type="button" className="primaer" onClick={() => setVersuch((n) => n + 1)}>
          {t("Erneut versuchen", "Try again")}
        </button>
      </>
    ) : undefined;
    return (
      <div className="tag-seite" data-testid="checkout">
        <Blatt schritt={0} von={4} schritte={schritte} aktionen={fehlerAktionen}>
          {fehlerZeile ?? <p className="gedaempft">{t("Dein Tag wird zusammengezählt …", "Wrapping up your day …")}</p>}
        </Blatt>
      </div>
    );
  }

  const aktionen =
    schritt === 0 ? (
      <>
        <button type="button" onClick={onAbbrechen}>
          {t("Zurück", "Back")}
        </button>
        <button type="button" className="primaer" onClick={() => setSchritt(1)}>
          {t("Weiter", "Next")}
        </button>
      </>
    ) : schritt === 1 ? (
      <>
        <button type="button" onClick={() => setSchritt(0)}>
          {t("Zurück", "Back")}
        </button>
        <button type="button" className="primaer" onClick={() => setSchritt(2)}>
          {t("Weiter", "Next")}
        </button>
      </>
    ) : (
      <>
        <button type="button" disabled={speichert || erledigend.length > 0} onClick={() => setSchritt(1)}>
          {t("Zurück", "Back")}
        </button>
        <button type="button" disabled={speichert || erledigend.length > 0} onClick={() => void fertig()}>
          {t("Tag abschließen", "Finish day")}
        </button>
      </>
    );

  return (
    <div className="tag-seite" data-testid="checkout">
      <Blatt
        schritt={schritt}
        von={4}
        schritte={schritte}
        aktionen={aktionen}
        onSchritt={(i) => !speichert && erledigend.length === 0 && setSchritt(i)}
      >
        {schritt === 0 && (
          <div className="tag-fluss">
            <div className="tag-spalte">
              <div className="tag-kopf">
                <div>
                  <p className="klein gedaempft">{t(`${datum}, abends`, `${datum}, evening`)}</p>
                  <h1>
                    {sprache === "en" ? (
                      <>
                        Look what you <em className="titelwort">accomplished</em>
                        <span className="titelpunkt">.</span>
                      </>
                    ) : (
                      <>
                        Schau, was du <em className="titelwort">geschafft</em> hast<span className="titelpunkt">.</span>
                      </>
                    )}
                  </h1>
                </div>
                <Skizze name="mond" />
              </div>
              {geschafft.length > 0 ? (
                <>
                  <div className="tag-ruhe-banner">
                    <Haken zieht />
                    <div>
                      <strong>{t("Gut gemacht.", "Well done.")}</strong>
                      <p className="klein gedaempft">
                        {t(
                          `${geschafft.length} ${pl("de", geschafft.length, "Punkt", "Punkte", "", "")} heute geschafft – der Rest darf liegen bleiben.`,
                          `${geschafft.length} ${pl("en", geschafft.length, "", "", "item", "items")} done today — the rest can wait.`,
                        )}
                      </p>
                    </div>
                  </div>
                  <ul className="tag-geschafft tag-reihum" data-testid="checkout-geschafft">
                    {geschafft.map((g, i) => (
                      <li key={g.key} style={{ "--i": Math.min(i, 8) } as CSSProperties}>
                        <Haken zieht />
                        {g.inhalt}
                      </li>
                    ))}
                  </ul>
                </>
              ) : (
                <div className="tag-leer-karte">
                  <strong>{t("Heute war ruhig.", "Today was quiet.")}</strong>
                  <p className="klein gedaempft">
                    {t(
                      "Morgen geht es in Ruhe weiter – auch Pausen gehören dazu.",
                      "Tomorrow continues calmly — breaks are part of it too.",
                    )}
                  </p>
                </div>
              )}
            </div>
            {woche && woche.faecher.length > 0 && (
              <div className="tag-spalte">
                <div className="tag-karte">
                  <h2>{t("Diese Woche", "This week")}</h2>
                  <WocheBalken woche={woche} faecher={faecher} />
                </div>
              </div>
            )}
          </div>
        )}

        {schritt === 1 && (
          <div className="tag-fluss tag-offload">
            <div className="tag-kopf-kompakt">
              <p className="klein gedaempft">
                {t("Kopf leeren · raus aus dem Arbeitsgedächtnis", "Clear your head · out of working memory")}
              </p>
              <h1>
                {sprache === "en" ? (
                  <>
                    Want to <em className="titelwort">jot</em> something down?
                  </>
                ) : (
                  <>
                    Willst du dir etwas <em className="titelwort">vormerken</em>?
                  </>
                )}
              </h1>
              <p className="klein gedaempft">
                {t(
                  "Parke hier alles, was noch im Kopf kreist – morgen früh wartet es im Check-in. Du kannst es auch leer lassen.",
                  "Park anything still circling in your head here — it will wait in tomorrow morning's check-in. You can also leave it empty.",
                )}
              </p>
            </div>
            <div className="tag-eingabe">
              <input
                ref={feld}
                type="text"
                data-testid="checkout-notiz"
                aria-label={t("Für morgen vormerken", "Note for tomorrow")}
                placeholder={t("Tippen oder diktieren …", "Type or dictate …")}
                value={notiz}
                onChange={(e) => setNotiz(e.target.value)}
              />
              <FeldDiktat feld={feld} wert={notiz} onWert={setNotiz} />
            </div>
            <div className="tag-impulse" role="group" aria-label={t("Gedanken-Starter", "Thought starters")}>
              {impulse.map((imp) => (
                <button key={imp} type="button" className="tag-impuls" onClick={() => impulsEinfuegen(imp)}>
                  + {imp.trim()}
                </button>
              ))}
            </div>
            {notiz.trim() && (
              <p className="klein gedaempft">
                {t(
                  "Wird morgen früh direkt im Check-in gezeigt – raus aus dem Kopf.",
                  "Will show right in tomorrow morning's check-in — out of your head.",
                )}
              </p>
            )}
          </div>
        )}

        {schritt === 2 && (
          <div className="tag-fluss">
            <div className="tag-kopf-kompakt">
              <p className="klein gedaempft">
                {t(
                  "Morgen ist versorgt – danach ist wirklich Feierabend",
                  "Tomorrow is taken care of — after this you're truly done",
                )}
              </p>
              <h1>
                <em className="titelwort">{t("Morgen", "Tomorrow")}</em>
                <span className="titelpunkt">.</span>
              </h1>
            </div>
            {vorschau.morgen_auswahl.length > 0 ? (
              <Wahl
                auswahl={vorschau.morgen_auswahl}
                gewaehlt={gewaehlt}
                faecher={faecher}
                onWechsel={(id) => setGewaehlt((g) => umschalten(g, id))}
                onAbhaken={(id) => void abhaken(id)}
                abhakenGesperrt={speichert ? vorschau.morgen_auswahl.map((p) => p.id) : erledigend}
                gewaehltTitel={t("Für morgen geplant", "Planned for tomorrow")}
                poolTitel={t("Weitere Punkte dieser Woche", "More items this week")}
              />
            ) : (
              <p className="gedaempft">{t("Für morgen ist nichts offen.", "Nothing open for tomorrow.")}</p>
            )}
            <div className="tag-start-anker">
              <button
                type="button"
                className="primaer tag-los-knopf"
                disabled={speichert || erledigend.length > 0}
                onClick={() => void fertig()}
              >
                {t("Tag abschließen", "Finish day")}
              </button>
              <span className="klein gedaempft">
                {t(
                  "Morgen steht – danach zeigt die App bis morgen Ruhe.",
                  "Tomorrow is set — the app will stay quiet until tomorrow.",
                )}
              </span>
            </div>
          </div>
        )}
        {fehlerZeile}
      </Blatt>
    </div>
  );
}

/** After the check-out: the page goes dark and still, with a quiet way back in if needed. */
export function BisMorgen({ onWeiter }: { onWeiter?: () => void }) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  return (
    <div className="tag-seite" data-testid="bis-morgen">
      <Blatt schritt={3} von={4} nacht>
        <div className="tag-ruhe">
          <Skizze name="mond" />
          <h1>
            {sprache === "en" ? (
              <>
                See you <em className="titelwort">tomorrow</em>
                <span className="titelpunkt">.</span>
              </>
            ) : (
              <>
                Bis <em className="titelwort">morgen</em>
                <span className="titelpunkt">.</span>
              </>
            )}
          </h1>
          <p className="randnotiz">{t("morgen ist geplant", "tomorrow is planned")}</p>
          <p className="klein gedaempft">
            {t(
              "Kopf aus. Bis dahin zeigt die App nichts Fälliges mehr.",
              "Switch off. Until then, the app won't show anything due.",
            )}
          </p>
          {onWeiter && (
            <button type="button" className="verweis tag-ruhe-weiter" onClick={onWeiter}>
              {t("Doch noch kurz rein", "Pop back in briefly")}
            </button>
          )}
        </div>
      </Blatt>
    </div>
  );
}
