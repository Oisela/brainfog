import { useEffect, useRef, useState } from "react";
import { Hilfe } from "../design/Hilfe";
import { appLocale, leseAppSprache, uebersetze, useAppSprache, type AppSprache } from "../einstellungen/appSprache";
import { GespeichertMarke, useGespeichert } from "../einstellungen/gespeichert";
import { lies, loesche } from "../einstellungen/speicher";
import { stimmeGrenzeSetzen, stimmeKosten, type StimmeKosten } from "../sprache/api";
import type { BudgetZeitraum } from "../../../typen/BudgetZeitraum";
import { BUDGET_ZIEL_KEY, zeitraumText } from "./gefuehrt/BudgetLink";
import { tutorBudget, tutorBudgetSetzen, tutorZeitraumStartSetzen } from "./api";
import type { Budgetstand } from "./typen";

/** Reads "12,50" and "12.50"; `null` for anything that is no amount. */
export function budgetAusEingabe(text: string): number | null {
  const t = text.trim().replace(",", ".");
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  return Number(t);
}

const WOCHENTAGE = ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"];
const WOCHENTAGE_EN = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const TAGE_IM_MONAT = Array.from({ length: 28 }, (_, i) => i + 1);

/** " Erneuert am Mi., 11.11." (DE) or " Renews on Wed, 11/11" (EN); nothing without a period. */
export function erneuertText(iso: string | null, sprache: AppSprache = leseAppSprache()): string {
  if (!iso) return "";
  const [j, m, t] = iso.split("-").map(Number);
  const tag = new Date(j, m - 1, t, 12).toLocaleDateString(appLocale(sprache), {
    weekday: "short",
    day: "numeric",
    month: "numeric",
  });
  if (sprache === "en") return ` Renews on ${tag}`;
  return ` Erneuert am ${tag.endsWith(".") ? tag : `${tag}.`}`;
}

const STIMME_ANBIETER = [
  { id: "elevenlabs", nameDe: "ElevenLabs (Stimme & Hören)", nameEn: "ElevenLabs (Voice & Audio)" },
  { id: "gemini_live", nameDe: "Gemini Live (Stimme)", nameEn: "Gemini Live (Voice)" },
] as const;

/** The hard limit of the tutor, for all devices (`ki.json`), plus monthly voice limits (ElevenLabs / Gemini Live). */
export function BudgetEinstellung() {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const { melde } = useGespeichert();
  const [stand, setStand] = useState<Budgetstand | null>(null);
  const [eingabe, setEingabe] = useState("");
  const [zeitraum, setZeitraum] = useState<BudgetZeitraum | null>(null);
  const [meldung, setMeldung] = useState<{ text: string; fehler: boolean } | null>(null);
  const [stimmeStand, setStimmeStand] = useState<StimmeKosten | null>(null);
  const [stimmeEingaben, setStimmeEingaben] = useState<Record<string, string>>({});
  const [stimmeFehler, setStimmeFehler] = useState<Record<string, string | null>>({});
  const feld = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let aktiv = true;
    let fokusTimer: number | undefined;
    tutorBudget().then(
      (s) => {
        if (!aktiv) return;
        setStand(s);
        setEingabe(s.budget_usd.toFixed(2));
        setZeitraum(s.zeitraum);
        // Came here through "Budget einstellen": the field is what was looked for.
        if (lies(BUDGET_ZIEL_KEY)) {
          loesche(BUDGET_ZIEL_KEY);
          fokusTimer = window.setTimeout(() => {
            if (!aktiv) return;
            feld.current?.scrollIntoView?.({ block: "center" });
            feld.current?.focus();
          }, 0);
        }
      },
      () => {},
    );
    stimmeKosten().then(
      (k) => {
        if (!aktiv || !k) return;
        setStimmeStand(k);
        const felder: Record<string, string> = {};
        for (const { id } of STIMME_ANBIETER) {
          if (k[id]) felder[id] = k[id].grenze_usd.toFixed(2);
        }
        setStimmeEingaben(felder);
      },
      () => {},
    );
    return () => {
      aktiv = false;
      window.clearTimeout(fokusTimer);
    };
  }, []);

  if (!stand) return null;

  const vorher = stand;
  async function speichereStart(wert: string) {
    try {
      const neu = await tutorZeitraumStartSetzen(wert === "" || wert === "1" ? null : Number(wert));
      setStand(neu);
      setMeldung(null);
      melde("budget");
    } catch (err) {
      setMeldung({ text: String(err), fehler: true });
    }
  }
  async function speichere(betrag: string, zr: BudgetZeitraum | null) {
    const usd = budgetAusEingabe(betrag);
    if (usd === null) {
      setZeitraum(vorher.zeitraum);
      setMeldung({
        text: t(
          "Bitte einen Betrag in Dollar eintragen, z. B. 10 oder 12,50.",
          "Please enter an amount in dollars, e.g. 10 or 12.50.",
        ),
        fehler: true,
      });
      return;
    }
    if (usd === vorher.budget_usd && zr === vorher.zeitraum) {
      setZeitraum(vorher.zeitraum);
      return;
    }
    try {
      const neu = await tutorBudgetSetzen(usd, zr);
      setStand(neu);
      setEingabe(neu.budget_usd.toFixed(2));
      setZeitraum(neu.zeitraum);
      setMeldung(null);
      melde("budget");
    } catch (err) {
      setZeitraum(vorher.zeitraum);
      setMeldung({ text: String(err), fehler: true });
    }
  }

  async function speichereStimme(id: string) {
    const usd = budgetAusEingabe(stimmeEingaben[id] ?? "");
    if (usd === null) {
      setStimmeFehler((f) => ({
        ...f,
        [id]: t(
          "Bitte einen Betrag in Dollar eintragen, z. B. 10 oder 12,50.",
          "Please enter an amount in dollars, e.g. 10 or 12.50.",
        ),
      }));
      return;
    }
    if (stimmeStand?.[id] && usd === stimmeStand[id].grenze_usd) return;
    try {
      const neu = await stimmeGrenzeSetzen(id, usd);
      setStimmeStand(neu);
      if (neu[id]) setStimmeEingaben((g) => ({ ...g, [id]: neu[id].grenze_usd.toFixed(2) }));
      setStimmeFehler((f) => ({ ...f, [id]: null }));
      melde(`stimme-${id}`);
    } catch (err) {
      setStimmeFehler((f) => ({ ...f, [id]: String(err) }));
    }
  }

  const wochentage = sprache === "en" ? WOCHENTAGE_EN : WOCHENTAGE;

  return (
    <>
      <div className="einstellung" data-testid="tutor-budget">
        <div className="einstellung-text">
          <Hilfe
            name={t("Budget des Tutors", "Tutor budget")}
            text={t(
              "Harte Grenze für alle Geräte, in Dollar, pro Woche, pro Monat oder insgesamt. Den Beginn wählst du selbst, sonst Montag oder der 1. Mit Woche oder Monat gilt sie zu Beginn jedes Zeitraums von vorn. Ein Aufruf, der nicht mehr hineinpasst, läuft nicht.",
              "Hard limit across all devices, in dollars, per week, per month, or total. Choose when the period starts, otherwise Monday or the 1st. Weekly or monthly limits reset at the start of each period. A call that would exceed it will not run.",
            )}
          >
            <label className="einstellung-name" htmlFor="tutor-budget">
              {t("Budget des Tutors", "Tutor budget")}
            </label>
          </Hilfe>
          <span className="klein gedaempft">
            {t(
              `Noch ${stand.rest_usd.toFixed(2)} $${zeitraumText(stand.zeitraum, sprache)}, ausgegeben ${stand.ausgegeben_usd.toFixed(2)} $.${erneuertText(stand.erneuert_am, sprache)}`,
              `$${stand.rest_usd.toFixed(2)} left${zeitraumText(stand.zeitraum, sprache)}, $${stand.ausgegeben_usd.toFixed(2)} spent.${erneuertText(stand.erneuert_am, sprache)}`,
            )}
          </span>
          {meldung && (
            <span className={meldung.fehler ? "klein fehler" : "klein gedaempft"} role="status">
              {meldung.text}
            </span>
          )}
        </div>
        <div className="einstellung-wert zeile-knoepfe">
          <GespeichertMarke zeile="budget" />
          <span className="minuten-feld">
            <input
              id="tutor-budget"
              ref={feld}
              inputMode="decimal"
              autoComplete="off"
              value={eingabe}
              onChange={(e) => {
                setEingabe(e.target.value);
                setMeldung(null);
              }}
              onBlur={() => void speichere(eingabe, zeitraum)}
              onKeyDown={(e) => e.key === "Enter" && void speichere(eingabe, zeitraum)}
            />
            <span className="gedaempft">$</span>
          </span>
          <select
            aria-label={t("Zeitraum des Budgets", "Budget period")}
            value={zeitraum ?? ""}
            onChange={(e) => {
              const zr = (e.target.value || null) as BudgetZeitraum | null;
              setMeldung(null);
              void speichere(eingabe, zr);
            }}
          >
            <option value="woche">{t("pro Woche", "per week")}</option>
            <option value="monat">{t("pro Monat", "per month")}</option>
            <option value="">{t("insgesamt", "total")}</option>
          </select>
          {zeitraum && zeitraum === stand.zeitraum && (
            <select
              aria-label={t("Beginn des Zeitraums", "Period start")}
              value={String(stand.zeitraum_start)}
              onChange={(e) => void speichereStart(e.target.value)}
            >
              {zeitraum === "woche"
                ? wochentage.map((n, i) => (
                    <option key={n} value={i + 1}>
                      {t(`ab ${n}`, `from ${n}`)}
                    </option>
                  ))
                : TAGE_IM_MONAT.map((tag) => (
                    <option key={tag} value={tag}>
                      {t(`ab dem ${tag}.`, `from day ${tag}`)}
                    </option>
                  ))}
            </select>
          )}
        </div>
      </div>
      {stimmeStand &&
        STIMME_ANBIETER.map(({ id, nameDe, nameEn }) => {
          const s = stimmeStand[id];
          if (!s) return null;
          return (
            <div className="einstellung" key={id} data-testid={`verbindung-stimme-budget-${id}`}>
              <div className="einstellung-text">
                <label className="einstellung-name" htmlFor={`verbindung-stimme-${id}`}>
                  {t(nameDe, nameEn)}
                </label>
                <span className="klein gedaempft">
                  {t(
                    `diesen Monat ausgegeben ${s.ausgegeben_usd.toFixed(2)} $ (Monatsgrenze)`,
                    `spent $${s.ausgegeben_usd.toFixed(2)} this month (monthly limit)`,
                  )}
                </span>
                {stimmeFehler[id] && (
                  <span className="klein fehler" role="alert">
                    {stimmeFehler[id]}
                  </span>
                )}
              </div>
              <div className="einstellung-wert zeile-knoepfe">
                <GespeichertMarke zeile={`stimme-${id}`} />
                <span className="minuten-feld">
                  <input
                    id={`verbindung-stimme-${id}`}
                    inputMode="decimal"
                    autoComplete="off"
                    value={stimmeEingaben[id] ?? ""}
                    onChange={(e) => {
                      setStimmeEingaben((g) => ({ ...g, [id]: e.target.value }));
                      setStimmeFehler((f) => ({ ...f, [id]: null }));
                    }}
                    onBlur={() => void speichereStimme(id)}
                    onKeyDown={(e) => e.key === "Enter" && void speichereStimme(id)}
                  />
                  <span className="gedaempft">{t("$ / Monat", "$ / month")}</span>
                </span>
              </div>
            </div>
          );
        })}
    </>
  );
}
