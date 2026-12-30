import { useCallback, useEffect, useRef, useState } from "react";
import { FilterLeerZustand, FilterLeiste } from "../design/FilterLeiste";
import { pl, uebersetze, useAppSprache, type AppSprache } from "../einstellungen/appSprache";
import { enthaelt, normalisiere } from "../lernen/liste";
import { istTextEingabeAktiv } from "../tastatur/kuerzelSchutz";
import { leseKontext } from "./kontext";
import {
  ladeDevBadge,
  standardThreadApi,
  type FeedbackNutzerAktion,
  type FeedbackQueueEintrag,
  type FeedbackThread,
  type FeedbackThreadApi,
  type FeedbackThreadEintrag,
} from "./threadBefehle";
import { istVarianteEmpfohlen, VorschauSandbox } from "./VorschauSandbox";

interface Props {
  api?: FeedbackThreadApi;
  /** Optional initial thread ID to focus. */
  startThreadId?: string;
}

const AKTION_TEXT: Record<FeedbackNutzerAktion, { de: string; en: string }> = {
  "so-bauen": { de: "So bauen", en: "Build this" },
  aendern: { de: "Ändern", en: "Request changes" },
  "erledigt-verwerfen": { de: "Erledigt / Verwerfen", en: "Done / Discard" },
  "abnahme-passt": { de: "Passt", en: "Looks good" },
  "abnahme-kaputt": { de: "Noch kaputt", en: "Still broken" },
  freitext: { de: "Antwort", en: "Reply" },
};

const ART_LABEL: Record<FeedbackThreadEintrag["art"], { de: string; en: string }> = {
  rueckfrage: { de: "Rückfrage", en: "Question" },
  vorschau: { de: "A/B/C-Vorschau", en: "A/B/C Preview" },
  abnahme: { de: "Abnahme", en: "Acceptance" },
  status: { de: "Status", en: "Status" },
  info: { de: "Hinweis", en: "Note" },
  "nutzer-antwort": { de: "Deine Antwort", en: "Your reply" },
  "legacy-antwort": { de: "Antwort", en: "Reply" },
};

function aktionText(aktion: FeedbackNutzerAktion, sprache: AppSprache): string {
  return AKTION_TEXT[aktion][sprache];
}

function artLabel(art: FeedbackThreadEintrag["art"], sprache: AppSprache): string {
  return ART_LABEL[art][sprache];
}

function istOffenerEintrag(
  eintrag: FeedbackThreadEintrag,
  alleEintraege: readonly FeedbackThreadEintrag[],
): boolean {
  if (eintrag.art !== "rueckfrage" && eintrag.art !== "vorschau" && eintrag.art !== "abnahme") {
    return false;
  }
  return !alleEintraege.some(
    (andere) => andere.art === "nutzer-antwort" && andere.antwort_auf === eintrag.id,
  );
}

type ThreadFilter = "braucht-mich" | "laeuft" | "erledigt";

const FILTER_IDS: readonly ThreadFilter[] = ["braucht-mich", "laeuft", "erledigt"];

const FILTER_NAME: Record<ThreadFilter, { de: string; en: string }> = {
  "braucht-mich": { de: "Braucht mich", en: "Needs me" },
  laeuft: { de: "Läuft", en: "In progress" },
  erledigt: { de: "Erledigt", en: "Done" },
};

function filterName(filter: ThreadFilter, sprache: AppSprache): string {
  return FILTER_NAME[filter][sprache];
}

const DIAGNOSE_TRENNER =
  /(?:^|\n)(## (?:Konsolenfehler|Debug|Kontext|Technische Diagnose|Absturz-Diagnose)\b[\s\S]*)$/;

/** Splits the user's own feedback text from appended technical diagnostic sections. */
function teileFeedbackText(
  text: string | undefined,
  titel: string,
): { haupttext: string; diagnose: string | null } {
  const roh = text?.trim() ?? "";
  if (!roh) return { haupttext: titel, diagnose: null };
  const treffer = roh.match(DIAGNOSE_TRENNER);
  if (!treffer || treffer.index === undefined) {
    return { haupttext: roh, diagnose: null };
  }
  const haupttext = roh.slice(0, treffer.index).trim();
  const diagnose = treffer[1].trim();
  return {
    haupttext: haupttext || titel,
    diagnose: diagnose || null,
  };
}

function istErledigterThread(t: FeedbackThread): boolean {
  return t.status === "erledigt" || t.status === "verworfen";
}

/** Open acceptance checks count too; the core leaves them out of `benoetigt_aufmerksamkeit` (anti-nag badge). */
function brauchtMichThread(t: FeedbackThread): boolean {
  if (istErledigterThread(t)) return false;
  if (t.benoetigt_aufmerksamkeit) return true;
  return t.eintraege.some((e) => e.art === "abnahme" && istOffenerEintrag(e, t.eintraege));
}

function passtZumFilter(t: FeedbackThread, filter: ThreadFilter): boolean {
  if (filter === "braucht-mich") return brauchtMichThread(t);
  if (filter === "erledigt") return istErledigterThread(t);
  return !istErledigterThread(t) && !brauchtMichThread(t);
}

function passtZurSuche(t: FeedbackThread, q: string): boolean {
  return [
    t.titel,
    t.text,
    t.status,
    t.ansicht,
    ...t.eintraege.flatMap((e) => [
      ART_LABEL[e.art].de,
      ART_LABEL[e.art].en,
      e.text,
      e.release_version && `v${e.release_version}`,
      ...(e.varianten ?? []).map((v) => v.titel),
    ]),
  ].some((feld) => Boolean(feld && enthaelt(normalisiere(feld), q)));
}

function aktuellerAutoKontext() {
  const ctx = leseKontext();
  const fenster =
    typeof window !== "undefined" ? `${window.innerWidth}x${window.innerHeight}` : undefined;
  return {
    ansicht: ctx.ansicht || "app",
    fenster,
    inspektor_traces: [] as string[],
  };
}

/**
 * 2-way developer feedback thread view: thread list, chronological entries,
 * sandboxed A/B/C preview cards, 1-click actions, and offline reply queue flush.
 */
export function FeedbackThreadAnsicht({ api = standardThreadApi, startThreadId }: Props) {
  const [sprache] = useAppSprache();
  const spracheRef = useRef(sprache);
  spracheRef.current = sprache;
  const [threads, setThreads] = useState<FeedbackThread[]>([]);
  const [aktivId, setAktivId] = useState<string | null>(startThreadId ?? null);
  const [queue, setQueue] = useState<FeedbackQueueEintrag[]>([]);
  const [laedt, setLaedt] = useState(true);
  const [fehler, setFehler] = useState<string | null>(null);
  const [meldung, setMeldung] = useState<string | null>(null);
  const [sendet, setSendet] = useState(false);
  const [flusht, setFlusht] = useState(false);
  const [notizen, setNotizen] = useState<Record<string, string>>({});
  const [varianteWahl, setVarianteWahl] = useState<Record<string, string>>({});
  const [screenshots, setScreenshots] = useState<Record<string, string | null>>({});

  const [filter, setFilter] = useState<ThreadFilter>("braucht-mich");
  const [suche, setSuche] = useState("");

  const sucheRef = useRef<HTMLInputElement>(null);
  const notizenRef = useRef<Record<string, string>>({});
  const lebtRef = useRef(true);
  const ladeRundeRef = useRef(0);
  const sendetRef = useRef(false);
  const flushtRef = useRef(false);
  const apiRef = useRef(api);
  apiRef.current = api;

  useEffect(() => {
    lebtRef.current = true;
    return () => {
      lebtRef.current = false;
    };
  }, []);

  const ladeAlles = useCallback(async (bevorzugtId?: string | null) => {
    const runde = ++ladeRundeRef.current;
    setLaedt(true);
    setFehler(null);
    try {
      const [liste, warteschlange] = await Promise.all([
        apiRef.current.threadsLaden(),
        apiRef.current.queueStand().catch(() => [] as FeedbackQueueEintrag[]),
      ]);
      if (!lebtRef.current || runde !== ladeRundeRef.current) return;
      // Sort threads needing attention first (questions & previews, then open acceptance checks).
      const sortiert = [...liste].sort(
        (a, b) =>
          Number(b.benoetigt_aufmerksamkeit) - Number(a.benoetigt_aufmerksamkeit) ||
          Number(brauchtMichThread(b)) - Number(brauchtMichThread(a)),
      );
      setThreads(sortiert);
      setQueue(warteschlange);
      setAktivId((aktuell) => {
        const ziel = bevorzugtId ?? aktuell;
        if (ziel && sortiert.some((t) => t.feedback_id === ziel)) return ziel;
        return sortiert[0]?.feedback_id ?? null;
      });
      void ladeDevBadge(() => apiRef.current.badgeStand());
    } catch (e) {
      if (!lebtRef.current || runde !== ladeRundeRef.current) return;
      setFehler(e instanceof Error ? e.message : String(e));
    } finally {
      if (lebtRef.current && runde === ladeRundeRef.current) {
        setLaedt(false);
      }
    }
  }, []);

  const flushWarteschlange = useCallback(
    async (leise = false) => {
      if (flushtRef.current) return;
      flushtRef.current = true;
      if (lebtRef.current) setFlusht(true);
      try {
        const res = await apiRef.current.queueFlushen();
        if (!lebtRef.current) return;
        if (!leise) {
          const s = spracheRef.current;
          if (res.synchronisiert > 0) {
            setMeldung(
              pl(
                s,
                res.synchronisiert,
                "1 ausstehende Antwort synchronisiert.",
                `${res.synchronisiert} ausstehende Antworten synchronisiert.`,
                "1 pending reply synced.",
                `${res.synchronisiert} pending replies synced.`,
              ),
            );
          } else if (res.fehlgeschlagen > 0) {
            setFehler(
              uebersetze(
                s,
                `${res.fehlgeschlagen} Antwort(en) konnten noch nicht synchronisiert werden.`,
                `${res.fehlgeschlagen} reply/replies could not be synced yet.`,
              ),
            );
          } else {
            setMeldung(uebersetze(s, "Warteschlange ist aktuell.", "Queue is up to date."));
          }
        }
        await ladeAlles();
      } catch (e) {
        if (lebtRef.current && !leise) {
          setFehler(e instanceof Error ? e.message : String(e));
        }
      } finally {
        flushtRef.current = false;
        if (lebtRef.current) setFlusht(false);
      }
    },
    [ladeAlles],
  );

  useEffect(() => {
    void ladeAlles(startThreadId);
  }, [ladeAlles, startThreadId]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const beiOnline = () => {
      void flushWarteschlange(true);
    };
    window.addEventListener("online", beiOnline);
    return () => window.removeEventListener("online", beiOnline);
  }, [flushWarteschlange]);

  const suchtext = suche.trim();
  const anfrage = normalisiere(suchtext);
  const gefunden = anfrage
    ? threads.filter((t) => passtZurSuche(t, anfrage))
    : threads;
  const sichtbar = gefunden.filter((t) => passtZumFilter(t, filter));
  const aktiverThread = sichtbar.find((t) => t.feedback_id === aktivId) ?? sichtbar[0] ?? null;

  const aktiverScreenshotPfad = aktiverThread?.screenshot;
  const aktiverThreadId = aktiverThread?.feedback_id;
  const hatGecachtenScreenshot =
    aktiverThreadId !== undefined && Object.prototype.hasOwnProperty.call(screenshots, aktiverThreadId);

  useEffect(() => {
    if (!aktiverThreadId || !aktiverScreenshotPfad) return;
    if (aktiverScreenshotPfad.startsWith("data:image/")) return;
    if (hatGecachtenScreenshot) return;
    const ladeBild = apiRef.current.screenshotLaden;
    if (!ladeBild) return;
    let abgebrochen = false;
    void ladeBild(aktiverThreadId)
      .then((url) => {
        if (!abgebrochen && lebtRef.current) {
          setScreenshots((prev) => ({ ...prev, [aktiverThreadId]: url }));
        }
      })
      .catch(() => {
        if (!abgebrochen && lebtRef.current) {
          setScreenshots((prev) => ({ ...prev, [aktiverThreadId]: null }));
        }
      });
    return () => {
      abgebrochen = true;
    };
  }, [aktiverThreadId, aktiverScreenshotPfad, hatGecachtenScreenshot]);

  const aktiverScreenshot =
    aktiverThread && aktiverScreenshotPfad
      ? aktiverScreenshotPfad.startsWith("data:image/")
        ? aktiverScreenshotPfad
        : (screenshots[aktiverThread.feedback_id] ?? null)
      : null;

  function setzeNotiz(eintragId: string, wert: string) {
    notizenRef.current[eintragId] = wert;
    setNotizen((prev) => ({ ...prev, [eintragId]: wert }));
  }

  async function sendeAktion(
    thread: FeedbackThread,
    eintrag: FeedbackThreadEintrag,
    aktion: FeedbackNutzerAktion,
    ausgewaehlteOption?: string,
  ) {
    if (sendetRef.current) return;
    sendetRef.current = true;
    setSendet(true);
    setFehler(null);
    setMeldung(null);

    const notiz = (notizenRef.current[eintrag.id] ?? notizen[eintrag.id] ?? "").trim() || undefined;
    const offline = typeof navigator !== "undefined" && navigator.onLine === false;

    try {
      const autoKontext = aktuellerAutoKontext();
      const erg = await apiRef.current.antworten(
        {
          feedback_id: thread.feedback_id,
          antwort_auf: eintrag.id,
          aktion,
          ausgewaehlte_option: ausgewaehlteOption,
          freitext: notiz,
          auto_kontext: autoKontext,
        },
        offline,
      );
      if (!lebtRef.current) return;
      delete notizenRef.current[eintrag.id];
      setNotizen((prev) => {
        if (!(eintrag.id in prev)) return prev;
        const kopie = { ...prev };
        delete kopie[eintrag.id];
        return kopie;
      });
      const s = spracheRef.current;
      const zusatz = [
        ausgewaehlteOption,
        notiz ? uebersetze(s, "mit Kurznotiz", "with note") : undefined,
      ].filter(Boolean);
      const detail = zusatz.length > 0 ? ` (${zusatz.join(", ")})` : "";
      const label = aktionText(aktion, s);
      setMeldung(
        erg.in_warteschlange
          ? uebersetze(
              s,
              `„${label}“${detail} in Offline-Warteschlange gespeichert.`,
              `"${label}"${detail} saved to offline queue.`,
            )
          : uebersetze(s, `„${label}“${detail} gespeichert.`, `"${label}"${detail} saved.`),
      );
      await ladeAlles(thread.feedback_id);
    } catch (e) {
      if (lebtRef.current) {
        setFehler(e instanceof Error ? e.message : String(e));
      }
    } finally {
      sendetRef.current = false;
      if (lebtRef.current) setSendet(false);
    }
  }

  return (
    <div
      className="feedback-dev-ansicht"
      data-testid="feedback-dev-threads"
      onKeyDown={(e) => {
        if (istTextEingabeAktiv(e)) e.stopPropagation();
      }}
    >
      <div className="feedback-dev-leiste">
        <span className="feedback-dev-meta">
          {threads.length === 0
            ? uebersetze(sprache, "Keine 2-Wege-Threads", "No 2-way threads")
            : pl(sprache, threads.length, "1 Thread", `${threads.length} Threads`, "1 thread", `${threads.length} threads`)}
        </span>
        <div className="feedback-dev-leiste-aktionen">
          {queue.length > 0 && (
            <button
              type="button"
              className="feedback-dev-queue-knopf"
              data-testid="feedback-queue-flush"
              disabled={flusht || sendet}
              aria-label={uebersetze(
                sprache,
                `Offline-Warteschlange senden (${queue.length} ausstehend)`,
                `Send offline queue (${queue.length} pending)`,
              )}
              title={uebersetze(
                sprache,
                "Ausstehende Offline-Antworten jetzt in die Threads schreiben",
                "Write pending offline replies to threads now",
              )}
              onClick={() => void flushWarteschlange(false)}
            >
              {flusht
                ? uebersetze(sprache, "Sendet …", "Sending …")
                : uebersetze(sprache, `Warteschlange (${queue.length}) senden`, `Send queue (${queue.length})`)}
            </button>
          )}
          <button
            type="button"
            className="feedback-dev-neu-laden"
            data-testid="feedback-threads-refresh"
            disabled={laedt || sendet || flusht}
            aria-label={uebersetze(sprache, "Threads aktualisieren", "Refresh threads")}
            title={uebersetze(
              sprache,
              "Threads und Anti-Nerv-Badge neu laden",
              "Reload threads and notification badge",
            )}
            onClick={() => void ladeAlles(aktivId)}
          >
            {uebersetze(sprache, "Aktualisieren", "Refresh")}
          </button>
        </div>
      </div>

      {threads.length > 0 && (
        <FilterLeiste
          name="feedback"
          optionen={FILTER_IDS.map((id) => ({
            wert: id,
            label: filterName(id, sprache),
            anzahl: gefunden.filter((t) => passtZumFilter(t, id)).length,
          }))}
          wahl={filter}
          onWahl={setFilter}
          wahlLabel={uebersetze(sprache, "Threads nach Status filtern", "Filter threads by status")}
          suche={suche}
          onSuche={setSuche}
          sucheLabel={uebersetze(sprache, "Threads durchsuchen", "Search threads")}
          platzhalter={uebersetze(sprache, "Threads suchen …", "Search threads …")}
          sucheRef={sucheRef}
        />
      )}

      {fehler && (
        <p className="feedback-dev-fehler" role="alert" data-testid="feedback-dev-fehler">
          {fehler}
        </p>
      )}
      {meldung && !fehler && (
        <p className="feedback-dev-meldung" role="status" data-testid="feedback-dev-meldung">
          {meldung}
        </p>
      )}

      {laedt && threads.length === 0 ? (
        <p className="feedback-dev-leer">
          {uebersetze(sprache, "Threads werden geladen …", "Loading threads …")}
        </p>
      ) : threads.length === 0 ? (
        <p className="feedback-dev-leer" data-testid="feedback-dev-leer">
          {uebersetze(sprache, "Noch keine 2-Wege-Feedback-Threads vorhanden.", "No 2-way feedback threads yet.")}
        </p>
      ) : sichtbar.length === 0 ? (
        <FilterLeerZustand
          name="feedback"
          was={uebersetze(sprache, "Threads", "threads")}
          suche={suche}
          filter={filterName(filter, sprache)}
          onZuruecksetzen={() => {
            if (suche) setSuche("");
            if (!threads.some((t) => passtZumFilter(t, filter))) {
              const naechster = FILTER_IDS.find((id) =>
                threads.some((t) => passtZumFilter(t, id)),
              );
              if (naechster) setFilter(naechster);
            }
            sucheRef.current?.focus();
          }}
        />
      ) : (
        <div className="feedback-dev-layout">
          <ul
            className="feedback-dev-liste"
            role="listbox"
            aria-label={uebersetze(sprache, "Feedback-Threads", "Feedback threads")}
          >
            {sichtbar.map((t) => {
              const gewaehlt = t.feedback_id === aktiverThread?.feedback_id;
              const offen = t.offene_rueckfragen + t.offene_vorschauen;
              return (
                <li key={t.feedback_id}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={gewaehlt}
                    className="feedback-dev-thread-knopf"
                    data-aktiv={gewaehlt ? "" : undefined}
                    data-aufmerksamkeit={t.benoetigt_aufmerksamkeit ? "" : undefined}
                    aria-label={uebersetze(sprache, `Thread öffnen: ${t.titel}`, `Open thread: ${t.titel}`)}
                    title={`${t.titel} (${t.status})`}
                    onClick={() => {
                      setAktivId(t.feedback_id);
                      setMeldung(null);
                      setFehler(null);
                    }}
                  >
                    <span className="feedback-dev-thread-titel">{t.titel}</span>
                    <span className="feedback-dev-thread-meta">
                      <span className="feedback-dev-status">{t.status}</span>
                      {t.benoetigt_aufmerksamkeit && offen > 0 && (
                        <span className="feedback-dev-offen-pill">
                          {uebersetze(sprache, `${offen} offen`, `${offen} open`)}
                        </span>
                      )}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>

          {aktiverThread && (() => {
            const ursprung = teileFeedbackText(aktiverThread.text, aktiverThread.titel);
            return (
            <section
              className="feedback-dev-detail"
              aria-label={`Thread: ${aktiverThread.titel}`}
              data-testid="feedback-dev-detail"
            >
              <header className="feedback-dev-detail-kopf">
                <h3 className="feedback-dev-detail-titel">{aktiverThread.titel}</h3>
                <span className="feedback-dev-status">{aktiverThread.status}</span>
              </header>

              <div className="feedback-dev-ursprung" data-testid="feedback-dev-ursprung">
                <p className="feedback-dev-ursprung-text" data-testid="feedback-dev-ursprung-text">
                  {ursprung.haupttext}
                </p>
                {aktiverScreenshot && (
                  <figure className="feedback-dev-screenshot" data-testid="feedback-dev-screenshot">
                    <img
                      src={aktiverScreenshot}
                      alt={uebersetze(
                        sprache,
                        `Screenshot zu ${aktiverThread.titel}`,
                        `Screenshot for ${aktiverThread.titel}`,
                      )}
                    />
                  </figure>
                )}
                {ursprung.diagnose && (
                  <details className="feedback-dev-diagnose" data-testid="feedback-dev-diagnose">
                    <summary>{uebersetze(sprache, "Technische Details", "Technical details")}</summary>
                    <pre className="feedback-dev-diagnose-text">{ursprung.diagnose}</pre>
                  </details>
                )}
              </div>

              {aktiverThread.eintraege.length === 0 ? (
                <p className="feedback-dev-verlauf-leer" data-testid="feedback-dev-verlauf-leer">
                  {uebersetze(sprache, "Noch keine Antworten.", "No replies yet.")}
                </p>
              ) : (
              <ol
                className="feedback-dev-eintraege"
                aria-label={uebersetze(sprache, "Verlauf", "History")}
              >
                {aktiverThread.eintraege.map((eintrag) => {
                  const offen = istOffenerEintrag(eintrag, aktiverThread.eintraege);
                  const varianten = eintrag.varianten ?? [];
                  const gewaehlteVarId =
                    varianteWahl[eintrag.id] ?? varianten[0]?.id ?? undefined;
                  const aktiveVariante =
                    varianten.find((v) => v.id === gewaehlteVarId) ?? varianten[0] ?? null;
                  const notizWert = notizen[eintrag.id] ?? "";

                  return (
                    <li
                      key={eintrag.id}
                      className="feedback-dev-eintrag"
                      data-art={eintrag.art}
                      data-testid={`thread-eintrag-${eintrag.id}`}
                    >
                      <div className="feedback-dev-eintrag-kopf">
                        <span className="feedback-dev-art">{artLabel(eintrag.art, sprache)}</span>
                        {eintrag.release_version && (
                          <span className="feedback-dev-release">v{eintrag.release_version}</span>
                        )}
                        {eintrag.aktion && (
                          <span className="feedback-dev-aktion-badge">
                            {aktionText(eintrag.aktion, sprache)}
                            {eintrag.ausgewaehlte_option
                              ? `: ${eintrag.ausgewaehlte_option}`
                              : ""}
                          </span>
                        )}
                        {eintrag.ausstehend && (
                          <span className="feedback-dev-ausstehend">
                            {uebersetze(sprache, "In Warteschlange", "Queued")}
                          </span>
                        )}
                      </div>

                      {eintrag.text && (
                        <p
                          className="feedback-dev-eintrag-text"
                          data-testid={eintrag.art === "vorschau" ? "vorschau-problembeschreibung" : undefined}
                        >
                          {eintrag.text}
                        </p>
                      )}

                      {eintrag.art === "vorschau" && varianten.length > 0 && (
                        <div className="feedback-dev-vorschauen">
                          <div
                            className="feedback-dev-varianten-tabs"
                            role="tablist"
                            aria-label={uebersetze(sprache, "A/B/C-Vorschau-Varianten", "A/B/C preview variants")}
                          >
                            {varianten.map((v) => {
                              const istAktiv = v.id === aktiveVariante?.id;
                              const istEmpfohlen = istVarianteEmpfohlen(v);
                              return (
                                <button
                                  key={v.id}
                                  type="button"
                                  role="tab"
                                  aria-selected={istAktiv}
                                  className="feedback-dev-variante-tab"
                                  data-empfohlen={istEmpfohlen ? "" : undefined}
                                  data-testid={`variante-tab-${v.id}`}
                                  aria-label={
                                    istEmpfohlen
                                      ? uebersetze(
                                          sprache,
                                          `Variante ${v.id}: ${v.titel} (Empfohlen)`,
                                          `Variant ${v.id}: ${v.titel} (Recommended)`,
                                        )
                                      : uebersetze(sprache, `Variante ${v.id}: ${v.titel}`, `Variant ${v.id}: ${v.titel}`)
                                  }
                                  title={uebersetze(sprache, `Variante ${v.id}: ${v.titel}`, `Variant ${v.id}: ${v.titel}`)}
                                  onClick={() =>
                                    setVarianteWahl((prev) => ({ ...prev, [eintrag.id]: v.id }))
                                  }
                                >
                                  <span className="feedback-dev-variante-kopf">
                                    <span className="feedback-dev-variante-titel">
                                      <strong>{v.id}</strong>: {v.titel}
                                    </span>
                                    {istEmpfohlen && (
                                      <span
                                        className="feedback-empfohlen-badge"
                                        data-testid={`variante-empfohlen-${v.id}`}
                                      >
                                        {uebersetze(sprache, "Empfohlen", "Recommended")}
                                      </span>
                                    )}
                                  </span>
                                  {v.beschreibung && (
                                    <span className="feedback-dev-variante-beschreibung">
                                      {v.beschreibung}
                                    </span>
                                  )}
                                </button>
                              );
                            })}
                          </div>
                          {aktiveVariante && (
                            <VorschauSandbox
                              variante={aktiveVariante}
                              varianten={varianten}
                              onWechselVariante={(id) =>
                                setVarianteWahl((prev) => ({ ...prev, [eintrag.id]: id }))
                              }
                            />
                          )}
                        </div>
                      )}

                      {offen && (eintrag.art === "rueckfrage" || eintrag.art === "vorschau") && (() => {
                        const hatOptionen =
                          eintrag.art === "rueckfrage" &&
                          Boolean(eintrag.optionen && eintrag.optionen.length > 0);
                        const hatNotiz = notizWert.trim().length > 0;
                        const platzhalter = aktiveVariante
                          ? uebersetze(
                              sprache,
                              `Optionale Kurznotiz (geht mit Variante ${aktiveVariante.id} mit) …`,
                              `Optional note (sent with variant ${aktiveVariante.id}) …`,
                            )
                          : hatOptionen
                            ? uebersetze(
                                sprache,
                                "Optionale Kurznotiz (geht beim Klick auf eine Option mit) …",
                                "Optional note (sent when clicking an option) …",
                              )
                            : uebersetze(sprache, "Optionale Kurznotiz …", "Optional note …");
                        const hinweisText = aktiveVariante
                          ? hatNotiz
                            ? uebersetze(
                                sprache,
                                `Kurznotiz wird zusammen mit Variante ${aktiveVariante.id} gesendet.`,
                                `Note will be sent together with variant ${aktiveVariante.id}.`,
                              )
                            : uebersetze(
                                sprache,
                                `Variante ${aktiveVariante.id} und optionale Kurznotiz werden zusammen gesendet.`,
                                `Variant ${aktiveVariante.id} and optional note will be sent together.`,
                              )
                          : hatOptionen
                            ? hatNotiz
                              ? uebersetze(
                                  sprache,
                                  "Kurznotiz wird beim Klick auf eine Option direkt mitgesendet.",
                                  "Note will be sent directly when clicking an option.",
                                )
                              : uebersetze(
                                  sprache,
                                  "Option und optionale Kurznotiz werden zusammen gesendet.",
                                  "Option and optional note will be sent together.",
                                )
                            : null;

                        return (
                        <div className="feedback-dev-antwort-box">
                          <input
                            type="text"
                            className="feedback-dev-notiz"
                            data-testid={`notiz-${eintrag.id}`}
                            aria-label={uebersetze(sprache, "Optionale Kurznotiz", "Optional note")}
                            placeholder={platzhalter}
                            value={notizWert}
                            disabled={sendet}
                            onChange={(e) => setzeNotiz(eintrag.id, e.target.value)}
                          />

                          {hinweisText && (
                            <p
                              className="feedback-dev-notiz-hinweis"
                              data-testid={`notiz-hinweis-${eintrag.id}`}
                              data-aktiv={hatNotiz ? "" : undefined}
                            >
                              {hinweisText}
                            </p>
                          )}

                          {hatOptionen && eintrag.optionen && (
                            <div
                              className="feedback-dev-optionen"
                              role="group"
                              aria-label={uebersetze(sprache, "1-Klick-Optionen", "1-click options")}
                            >
                              {eintrag.optionen.map((opt) => (
                                <button
                                  key={opt}
                                  type="button"
                                  className="feedback-dev-option-knopf"
                                  data-testid={`option-${opt}`}
                                  disabled={sendet}
                                  aria-label={uebersetze(sprache, `Option wählen: ${opt}`, `Choose option: ${opt}`)}
                                  title={
                                    hatNotiz
                                      ? uebersetze(
                                          sprache,
                                          `„${opt}“ zusammen mit deiner Kurznotiz senden`,
                                          `Send "${opt}" together with your note`,
                                        )
                                      : uebersetze(
                                          sprache,
                                          `Direkt mit „${opt}“ antworten (inkl. optionaler Kurznotiz)`,
                                          `Reply directly with "${opt}" (including optional note)`,
                                        )
                                  }
                                  onClick={() =>
                                    void sendeAktion(aktiverThread, eintrag, "so-bauen", opt)
                                  }
                                >
                                  {opt}
                                </button>
                              ))}
                            </div>
                          )}

                          <div className="feedback-dev-aktionen">
                            <button
                              type="button"
                              className="primaer"
                              data-testid={`aktion-so-bauen-${eintrag.id}`}
                              disabled={sendet}
                              aria-label={
                                aktiveVariante
                                  ? uebersetze(
                                      sprache,
                                      `So bauen (Variante ${aktiveVariante.id})`,
                                      `Build this (Variant ${aktiveVariante.id})`,
                                    )
                                  : aktionText("so-bauen", sprache)
                              }
                              title={
                                aktiveVariante
                                  ? hatNotiz
                                    ? uebersetze(
                                        sprache,
                                        `Variante ${aktiveVariante.id} zusammen mit deiner Kurznotiz freigeben`,
                                        `Approve variant ${aktiveVariante.id} together with your note`,
                                      )
                                    : uebersetze(
                                        sprache,
                                        `Variante ${aktiveVariante.id} freigeben (inkl. optionaler Kurznotiz)`,
                                        `Approve variant ${aktiveVariante.id} (including optional note)`,
                                      )
                                  : uebersetze(sprache, "Vorschlag freigeben (So bauen)", "Approve proposal (Build this)")
                              }
                              onClick={() =>
                                void sendeAktion(
                                  aktiverThread,
                                  eintrag,
                                  "so-bauen",
                                  aktiveVariante?.id,
                                )
                              }
                            >
                              {aktiveVariante
                                ? `${aktionText("so-bauen", sprache)} (${aktiveVariante.id})`
                                : aktionText("so-bauen", sprache)}
                            </button>
                            <button
                              type="button"
                              data-testid={`aktion-aendern-${eintrag.id}`}
                              disabled={sendet}
                              aria-label={aktionText("aendern", sprache)}
                              title={
                                aktiveVariante
                                  ? hatNotiz
                                    ? uebersetze(
                                        sprache,
                                        `Änderung an Variante ${aktiveVariante.id} zusammen mit deiner Kurznotiz anfordern`,
                                        `Request changes to variant ${aktiveVariante.id} together with your note`,
                                      )
                                    : uebersetze(
                                        sprache,
                                        `Änderung an Variante ${aktiveVariante.id} anfordern (inkl. optionaler Kurznotiz)`,
                                        `Request changes to variant ${aktiveVariante.id} (including optional note)`,
                                      )
                                  : uebersetze(
                                      sprache,
                                      "Änderung anfordern (mit optionaler Kurznotiz)",
                                      "Request changes (with optional note)",
                                    )
                              }
                              onClick={() =>
                                void sendeAktion(
                                  aktiverThread,
                                  eintrag,
                                  "aendern",
                                  aktiveVariante?.id,
                                )
                              }
                            >
                              {aktionText("aendern", sprache)}
                            </button>
                            <button
                              type="button"
                              data-testid={`aktion-verwerfen-${eintrag.id}`}
                              disabled={sendet}
                              aria-label={uebersetze(sprache, "Erledigt oder Verwerfen", "Done or discard")}
                              title={
                                hatNotiz
                                  ? uebersetze(
                                      sprache,
                                      "Thread als erledigt oder verworfen markieren (mit Kurznotiz)",
                                      "Mark thread as done or discarded (with note)",
                                    )
                                  : uebersetze(
                                      sprache,
                                      "Thread als erledigt oder verworfen markieren (inkl. optionaler Kurznotiz)",
                                      "Mark thread as done or discarded (including optional note)",
                                    )
                              }
                              onClick={() =>
                                void sendeAktion(
                                  aktiverThread,
                                  eintrag,
                                  "erledigt-verwerfen",
                                  aktiveVariante?.id,
                                )
                              }
                            >
                              {aktionText("erledigt-verwerfen", sprache)}
                            </button>
                          </div>
                        </div>
                        );
                      })()}

                      {offen && eintrag.art === "abnahme" && (
                        <div className="feedback-dev-antwort-box">
                          <input
                            type="text"
                            className="feedback-dev-notiz"
                            data-testid={`notiz-${eintrag.id}`}
                            aria-label={uebersetze(sprache, "Optionale Kurznotiz zur Abnahme", "Optional acceptance note")}
                            placeholder={uebersetze(
                              sprache,
                              "Optionaler Hinweis (z. B. was noch fehlt) …",
                              "Optional note (e.g. what's still missing) …",
                            )}
                            value={notizWert}
                            disabled={sendet}
                            onChange={(e) => setzeNotiz(eintrag.id, e.target.value)}
                          />
                          <div className="feedback-dev-aktionen">
                            <button
                              type="button"
                              className="primaer"
                              data-testid={`aktion-passt-${eintrag.id}`}
                              disabled={sendet}
                              aria-label={uebersetze(sprache, "Abnahme: Passt", "Acceptance: Looks good")}
                              title={uebersetze(sprache, "Release-Stand bestätigen (Passt)", "Confirm release state (Looks good)")}
                              onClick={() =>
                                void sendeAktion(aktiverThread, eintrag, "abnahme-passt")
                              }
                            >
                              {aktionText("abnahme-passt", sprache)}
                            </button>
                            <button
                              type="button"
                              data-testid={`aktion-kaputt-${eintrag.id}`}
                              disabled={sendet}
                              aria-label={uebersetze(sprache, "Abnahme: Noch kaputt", "Acceptance: Still broken")}
                              title={uebersetze(sprache, "Problem nach Release melden (Noch kaputt)", "Report issue after release (Still broken)")}
                              onClick={() =>
                                void sendeAktion(aktiverThread, eintrag, "abnahme-kaputt")
                              }
                            >
                              {aktionText("abnahme-kaputt", sprache)}
                            </button>
                          </div>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ol>
              )}
            </section>
            );
          })()}
        </div>
      )}
    </div>
  );
}
