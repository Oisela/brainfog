import { useCallback, useEffect, useRef, useState } from "react";
import { FilterLeerZustand, FilterLeiste } from "../design/FilterLeiste";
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

const AKTION_TEXT: Record<FeedbackNutzerAktion, string> = {
  "so-bauen": "So bauen",
  aendern: "Ändern",
  "erledigt-verwerfen": "Erledigt / Verwerfen",
  "abnahme-passt": "Passt",
  "abnahme-kaputt": "Noch kaputt",
  freitext: "Antwort",
};

const ART_LABEL: Record<FeedbackThreadEintrag["art"], string> = {
  rueckfrage: "Rückfrage",
  vorschau: "A/B/C-Vorschau",
  abnahme: "Abnahme",
  status: "Status",
  info: "Hinweis",
  "nutzer-antwort": "Deine Antwort",
  "legacy-antwort": "Antwort",
};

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

const FILTER_NAME: Record<ThreadFilter, string> = {
  "braucht-mich": "Braucht mich",
  laeuft: "Läuft",
  erledigt: "Erledigt",
};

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
      ART_LABEL[e.art],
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
          if (res.synchronisiert > 0) {
            setMeldung(
              res.synchronisiert === 1
                ? "1 ausstehende Antwort synchronisiert."
                : `${res.synchronisiert} ausstehende Antworten synchronisiert.`,
            );
          } else if (res.fehlgeschlagen > 0) {
            setFehler(
              `${res.fehlgeschlagen} Antwort(en) konnten noch nicht synchronisiert werden.`,
            );
          } else {
            setMeldung("Warteschlange ist aktuell.");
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
      const zusatz = [ausgewaehlteOption, notiz ? "mit Kurznotiz" : undefined].filter(Boolean);
      const detail = zusatz.length > 0 ? ` (${zusatz.join(", ")})` : "";
      setMeldung(
        erg.in_warteschlange
          ? `„${AKTION_TEXT[aktion]}“${detail} in Offline-Warteschlange gespeichert.`
          : `„${AKTION_TEXT[aktion]}“${detail} gespeichert.`,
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
            ? "Keine 2-Wege-Threads"
            : threads.length === 1
              ? "1 Thread"
              : `${threads.length} Threads`}
        </span>
        <div className="feedback-dev-leiste-aktionen">
          {queue.length > 0 && (
            <button
              type="button"
              className="feedback-dev-queue-knopf"
              data-testid="feedback-queue-flush"
              disabled={flusht || sendet}
              aria-label={`Offline-Warteschlange senden (${queue.length} ausstehend)`}
              title="Ausstehende Offline-Antworten jetzt in die Threads schreiben"
              onClick={() => void flushWarteschlange(false)}
            >
              {flusht ? "Sendet …" : `Warteschlange (${queue.length}) senden`}
            </button>
          )}
          <button
            type="button"
            className="feedback-dev-neu-laden"
            data-testid="feedback-threads-refresh"
            disabled={laedt || sendet || flusht}
            aria-label="Threads aktualisieren"
            title="Threads und Anti-Nerv-Badge neu laden"
            onClick={() => void ladeAlles(aktivId)}
          >
            Aktualisieren
          </button>
        </div>
      </div>

      {threads.length > 0 && (
        <FilterLeiste
          name="feedback"
          optionen={(Object.keys(FILTER_NAME) as ThreadFilter[]).map((id) => ({
            wert: id,
            label: FILTER_NAME[id],
            anzahl: gefunden.filter((t) => passtZumFilter(t, id)).length,
          }))}
          wahl={filter}
          onWahl={setFilter}
          wahlLabel="Threads nach Status filtern"
          suche={suche}
          onSuche={setSuche}
          sucheLabel="Threads durchsuchen"
          platzhalter="Threads suchen …"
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
        <p className="feedback-dev-leer">Threads werden geladen …</p>
      ) : threads.length === 0 ? (
        <p className="feedback-dev-leer" data-testid="feedback-dev-leer">
          Noch keine 2-Wege-Feedback-Threads vorhanden.
        </p>
      ) : sichtbar.length === 0 ? (
        <FilterLeerZustand
          name="feedback"
          was="Threads"
          suche={suche}
          filter={FILTER_NAME[filter]}
          onZuruecksetzen={() => {
            if (suche) setSuche("");
            if (!threads.some((t) => passtZumFilter(t, filter))) {
              const naechster = (Object.keys(FILTER_NAME) as ThreadFilter[]).find((id) =>
                threads.some((t) => passtZumFilter(t, id)),
              );
              if (naechster) setFilter(naechster);
            }
            sucheRef.current?.focus();
          }}
        />
      ) : (
        <div className="feedback-dev-layout">
          <ul className="feedback-dev-liste" role="listbox" aria-label="Feedback-Threads">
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
                    aria-label={`Thread öffnen: ${t.titel}`}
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
                        <span className="feedback-dev-offen-pill">{offen} offen</span>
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
                    <img src={aktiverScreenshot} alt={`Screenshot zu ${aktiverThread.titel}`} />
                  </figure>
                )}
                {ursprung.diagnose && (
                  <details className="feedback-dev-diagnose" data-testid="feedback-dev-diagnose">
                    <summary>Technische Details</summary>
                    <pre className="feedback-dev-diagnose-text">{ursprung.diagnose}</pre>
                  </details>
                )}
              </div>

              {aktiverThread.eintraege.length === 0 ? (
                <p className="feedback-dev-verlauf-leer" data-testid="feedback-dev-verlauf-leer">
                  Noch keine Antworten.
                </p>
              ) : (
              <ol className="feedback-dev-eintraege" aria-label="Verlauf">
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
                        <span className="feedback-dev-art">{ART_LABEL[eintrag.art]}</span>
                        {eintrag.release_version && (
                          <span className="feedback-dev-release">v{eintrag.release_version}</span>
                        )}
                        {eintrag.aktion && (
                          <span className="feedback-dev-aktion-badge">
                            {AKTION_TEXT[eintrag.aktion]}
                            {eintrag.ausgewaehlte_option
                              ? `: ${eintrag.ausgewaehlte_option}`
                              : ""}
                          </span>
                        )}
                        {eintrag.ausstehend && (
                          <span className="feedback-dev-ausstehend">In Warteschlange</span>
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
                            aria-label="A/B/C-Vorschau-Varianten"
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
                                      ? `Variante ${v.id}: ${v.titel} (Empfohlen)`
                                      : `Variante ${v.id}: ${v.titel}`
                                  }
                                  title={`Variante ${v.id}: ${v.titel}`}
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
                                        Empfohlen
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
                          ? `Optionale Kurznotiz (geht mit Variante ${aktiveVariante.id} mit) …`
                          : hatOptionen
                            ? "Optionale Kurznotiz (geht beim Klick auf eine Option mit) …"
                            : "Optionale Kurznotiz …";
                        const hinweisText = aktiveVariante
                          ? hatNotiz
                            ? `Kurznotiz wird zusammen mit Variante ${aktiveVariante.id} gesendet.`
                            : `Variante ${aktiveVariante.id} und optionale Kurznotiz werden zusammen gesendet.`
                          : hatOptionen
                            ? hatNotiz
                              ? "Kurznotiz wird beim Klick auf eine Option direkt mitgesendet."
                              : "Option und optionale Kurznotiz werden zusammen gesendet."
                            : null;

                        return (
                        <div className="feedback-dev-antwort-box">
                          <input
                            type="text"
                            className="feedback-dev-notiz"
                            data-testid={`notiz-${eintrag.id}`}
                            aria-label="Optionale Kurznotiz"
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
                              aria-label="1-Klick-Optionen"
                            >
                              {eintrag.optionen.map((opt) => (
                                <button
                                  key={opt}
                                  type="button"
                                  className="feedback-dev-option-knopf"
                                  data-testid={`option-${opt}`}
                                  disabled={sendet}
                                  aria-label={`Option wählen: ${opt}`}
                                  title={
                                    hatNotiz
                                      ? `„${opt}“ zusammen mit deiner Kurznotiz senden`
                                      : `Direkt mit „${opt}“ antworten (inkl. optionaler Kurznotiz)`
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
                                  ? `So bauen (Variante ${aktiveVariante.id})`
                                  : "So bauen"
                              }
                              title={
                                aktiveVariante
                                  ? hatNotiz
                                    ? `Variante ${aktiveVariante.id} zusammen mit deiner Kurznotiz freigeben`
                                    : `Variante ${aktiveVariante.id} freigeben (inkl. optionaler Kurznotiz)`
                                  : "Vorschlag freigeben (So bauen)"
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
                              {aktiveVariante ? `So bauen (${aktiveVariante.id})` : "So bauen"}
                            </button>
                            <button
                              type="button"
                              data-testid={`aktion-aendern-${eintrag.id}`}
                              disabled={sendet}
                              aria-label="Ändern"
                              title={
                                aktiveVariante
                                  ? hatNotiz
                                    ? `Änderung an Variante ${aktiveVariante.id} zusammen mit deiner Kurznotiz anfordern`
                                    : `Änderung an Variante ${aktiveVariante.id} anfordern (inkl. optionaler Kurznotiz)`
                                  : "Änderung anfordern (mit optionaler Kurznotiz)"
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
                              Ändern
                            </button>
                            <button
                              type="button"
                              data-testid={`aktion-verwerfen-${eintrag.id}`}
                              disabled={sendet}
                              aria-label="Erledigt oder Verwerfen"
                              title={
                                hatNotiz
                                  ? "Thread als erledigt oder verworfen markieren (mit Kurznotiz)"
                                  : "Thread als erledigt oder verworfen markieren (inkl. optionaler Kurznotiz)"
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
                              Erledigt / Verwerfen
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
                            aria-label="Optionale Kurznotiz zur Abnahme"
                            placeholder="Optionaler Hinweis (z. B. was noch fehlt) …"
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
                              aria-label="Abnahme: Passt"
                              title="Release-Stand bestätigen (Passt)"
                              onClick={() =>
                                void sendeAktion(aktiverThread, eintrag, "abnahme-passt")
                              }
                            >
                              Passt
                            </button>
                            <button
                              type="button"
                              data-testid={`aktion-kaputt-${eintrag.id}`}
                              disabled={sendet}
                              aria-label="Abnahme: Noch kaputt"
                              title="Problem nach Release melden (Noch kaputt)"
                              onClick={() =>
                                void sendeAktion(aktiverThread, eintrag, "abnahme-kaputt")
                              }
                            >
                              Noch kaputt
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
