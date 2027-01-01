import { useRef, useState, useSyncExternalStore } from "react";
import { protokolliere, tauriBrettApi, useVerlauf, type BrettEreignis } from "../../brett/api";
import { falscheAntworten, offeneFrage, type OffeneFrage } from "../../brett/block";
import { chat, type ChatFrageDaten } from "../../brett/chat";
import { Text } from "../../brett/karten";
import { abonniereDran, planDran, usePlanStand } from "../../brett/lektion";
import { uebersetze, useAppSprache } from "../../einstellungen/appSprache";
import { sendeAnTutor } from "../anfrage";

/**
 * NO8: a thinking question before a fixed tile also takes „Weiß ich nicht“ (the tutor then resolves
 * briefly in 1–2 sentences and moves straight to the tile) and, from the second tile on, „Das
 * Vorherige ist mir noch nicht klar“ (the tutor goes back with a tafel beside the tile before).
 * Both leave the question, logged with their mark, so the core counts them per tile (`plan::gang`).
 * No „Verstanden“ button: the next question is the way on.
 */
export const WEISS_NICHT = "Weiß ich nicht";
export const VORHER_UNKLAR = "Das Vorherige ist mir noch nicht klar";

/** The letter of each answer, as in the design (`rahmen.js::MC`); a question has 2–5 answers. */
const BUCHSTABEN = "ABCDE";
const spielt = () => chat.zustand().spielt !== null;

type ChatFrageProps = {
  frage: ChatFrageDaten & Pick<OffeneFrage, "form">;
  onBeantwortet: (antwortText: string, richtig: boolean, erklaerung?: string) => void;
  onFehler: (meldung: string) => void;
};

/**
 * Multiple-choice question from the whiteboard log, shown inline inside the tutor bar. A wrong answer
 * to a check question (0.7, A4) keeps it here without telling anything: the board rings where to look
 * (`nachsehen.platz.tsx`), and only the right answer (in a plan: not for a check question) or "Weiter" goes to the tutor. "Weiter" is the
 * one beside the field (`BrettAbspielen`), the question has none of its own (design). The wrong tries
 * come from the log, so they hold after a board switch or a restart. A check or thinking question waits
 * until the block before it is played, as in the design; a plan he proposes since takes its place.
 */
export function ChatFrage({ frage, onBeantwortet, onFehler }: ChatFrageProps) {
  const [sprache] = useAppSprache();
  const [laeuft, setLaeuft] = useState(false);
  const gelesen = useVerlauf(frage.brett);
  // What the answer itself read is newer than the watch's last read, until the shell's "wb" comes.
  const [frisch, setFrisch] = useState<BrettEreignis[]>([]);
  const daneben = [...new Set([...falscheAntworten(gelesen, frage.frage), ...falscheAntworten(frisch, frage.frage)])];
  const wartet = useSyncExternalStore(chat.abonniere, spielt) && (frage.form === "kontrollfrage" || frage.form === "denkfrage");
  // One thing in the tutor window (test Z2, Z-E3): his proposal is newer than the question.
  const vorschlag = useSyncExternalStore(abonniereDran, () => planDran(frage.brett) === "vorschlag");
  const wurzel = useRef<HTMLDivElement>(null);
  const plan = usePlanStand(frage.form === "denkfrage" ? frage.brett : null);
  const aktuelleNummer = plan?.schritte.find((s) => s.weg?.zustand === "aktuell")?.weg?.nummer;
  const abZweiterKachel = Boolean(aktuelleNummer && aktuelleNummer !== "1" && aktuelleNummer !== "1.1");
  const ohneAntwort = frage.form !== "denkfrage" ? [] : abZweiterKachel ? [WEISS_NICHT, VORHER_UNKLAR] : [WEISS_NICHT];

  const uebergehe = async (text: string) => {
    if (laeuft) return;
    setLaeuft(true);
    try {
      const istVorherUnklar = text === VORHER_UNKLAR;
      const marke = istVorherUnklar ? { vorher_unklar: true } : { weiss_nicht: true };
      await protokolliere({ art: "wb_frage_uebergangen", brett: frage.brett, frage: frage.frage, ...marke });
      chat.setze({ frage: null });
      const nachricht = istVorherUnklar
        ? `Meine Antwort auf die Denkfrage: „${text}“.`
        : `Meine Antwort auf die Denkfrage: „${text}“. Bitte kurz in 1–2 Sätzen auflösen und direkt zur Kachel weitergehen.`;
      sendeAnTutor({ aktion: "weiter", text: nachricht });
    } catch (f) {
      onFehler(String(f));
    } finally {
      setLaeuft(false);
    }
  };

  const waehle = async (gewaehlt: number) => {
    if (laeuft || daneben.includes(gewaehlt)) return;
    setLaeuft(true);
    try {
      await protokolliere({ art: "wb_frage_beantwortet", brett: frage.brett, frage: frage.frage, gewaehlt });
      const verlauf = await tauriBrettApi.verlauf(frage.brett);
      const ereignis = [...verlauf]
        .reverse()
        .find((e) => e.art === "wb_frage_beantwortet" && e.frage === frage.frage && e.gewaehlt === gewaehlt);
      const richtig = ereignis?.richtig === true;
      if (!richtig && offeneFrage(verlauf)?.frage === frage.frage) {
        setFrisch(verlauf);
        return;
      }
      const option = frage.optionen[gewaehlt];
      chat.setze({ frage: null });
      onBeantwortet(option?.text ?? "", richtig, option?.erklaerung);
    } catch (f) {
      onFehler(String(f));
    } finally {
      setLaeuft(false);
    }
  };

  const beiTaste = (e: React.KeyboardEvent) => {
    if (laeuft) return;
    const idx = e.key.length === 1 ? BUCHSTABEN.indexOf(e.key.toUpperCase()) : -1;
    if (idx >= 0 && !e.metaKey && !e.ctrlKey && !e.altKey) {
      if (idx < frage.optionen.length) {
        e.preventDefault();
        void waehle(idx);
      }
      return;
    }
    const richtung = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : e.key === "ArrowUp" || e.key === "ArrowLeft" ? -1 : 0;
    if (!richtung) return;
    const knoepfe = [...(wurzel.current?.querySelectorAll<HTMLButtonElement>("button") ?? [])];
    if (!knoepfe.length) return;
    e.preventDefault();
    const jetzt = knoepfe.indexOf(document.activeElement as HTMLButtonElement);
    const naechster = jetzt < 0 ? (richtung > 0 ? 0 : knoepfe.length - 1) : (jetzt + richtung + knoepfe.length) % knoepfe.length;
    knoepfe[naechster]?.focus();
  };

  if (wartet || vorschlag) return null;
  return (
    <div
      ref={wurzel}
      className="chat-frage"
      data-testid="chat-frage"
      role="group"
      aria-label={frage.form === "kontrollfrage" ? "Kontrollfrage" : frage.form === "denkfrage" ? uebersetze(sprache, "Kurz vermuten", "Quick guess") : "Zwischenfrage"}
      tabIndex={-1}
      onKeyDown={beiTaste}
    >
      {frage.form === "kontrollfrage" && (
        <p className="chat-frage-kopf">
          <span>Kontrollfrage</span>
          {/* Tries made so far, as in the design. */}
          {daneben.length > 0 && <span>{daneben.length}. Versuch</span>}
        </p>
      )}
      {frage.form === "denkfrage" && (
        <p className="chat-frage-kopf">
          <span>{uebersetze(sprache, "Kurz vermuten", "Quick guess")}</span>
        </p>
      )}
      <p className="chat-frage-text">
        <Text text={frage.text} />
      </p>
      <div className="chat-frage-optionen">
        {frage.optionen.map((o, i) => (
          <button
            key={i}
            type="button"
            className={daneben.includes(i) ? "chat-frage-knopf falsch" : "chat-frage-knopf"}
            disabled={laeuft || daneben.includes(i)}
            onClick={() => void waehle(i)}
          >
            <span className="chat-frage-nr">{BUCHSTABEN[i]}</span>{" "}
            <span className="chat-frage-antwort">
              <Text text={o.text} />
            </span>
            {daneben.includes(i) && <span className="chat-frage-falsch">✗</span>}
          </button>
        ))}
        {ohneAntwort.map((text) => (
          <button key={text} type="button" className="chat-frage-knopf" disabled={laeuft} onClick={() => void uebergehe(text)}>
            <span className="chat-frage-antwort">{text}</span>
          </button>
        ))}
      </div>
      {daneben.length > 0 && (
        <p className="chat-frage-hinweis" aria-live="polite">
          Nicht ganz. Schau auf die markierte Stelle.
        </p>
      )}
    </div>
  );
}
