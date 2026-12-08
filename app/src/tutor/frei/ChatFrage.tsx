import { useRef, useState, useSyncExternalStore } from "react";
import { protokolliere, tauriBrettApi, useVerlauf, type BrettEreignis } from "../../brett/api";
import { falscheAntworten, offeneFrage, type OffeneFrage } from "../../brett/block";
import { chat, type ChatFrageDaten } from "../../brett/chat";
import { Text } from "../../brett/karten";
import { abonniereDran, planDran } from "../../brett/lektion";
import { SPIEL_BRETT, spiel } from "../../dev/spiel/spiel";
import { useVariante } from "../../dev/Variante";

/** The letter of each answer, as in the design (`rahmen.js::MC`); a question has 2–5 answers. */
const BUCHSTABEN = "ABCDE";
const spielt = () => chat.zustand().spielt !== null;
const SICHER = ["geraten", "halb sicher", "sicher"];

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
 * come from the log, so they hold after a board switch or a restart. A check question waits until
 * the block before it is played, as in the design; a plan he proposes since takes its place.
 */
export function ChatFrage({ frage, onBeantwortet, onFehler }: ChatFrageProps) {
  const [laeuft, setLaeuft] = useState(false);
  const gelesen = useVerlauf(frage.brett);
  // What the answer itself read is newer than the watch's last read, until the shell's "wb" comes.
  const [frisch, setFrisch] = useState<BrettEreignis[]>([]);
  const daneben = [...new Set([...falscheAntworten(gelesen, frage.frage), ...falscheAntworten(frisch, frage.frage)])];
  const wartet = useSyncExternalStore(chat.abonniere, spielt) && frage.form === "kontrollfrage";
  // One thing in the tutor window (test Z2, Z-E3): his proposal is newer than the question.
  const vorschlag = useSyncExternalStore(abonniereDran, () => planDran(frage.brett) === "vorschlag");
  const wurzel = useRef<HTMLDivElement>(null);
  // Proposal (8. 12.): he commits first (pick, how sure, his thinking), then hands in.
  const gefuehrt = useVariante("frage", 2, ["wie bisher", "geführt"]) === 1;
  const [wahl, setWahl] = useState<number | "weiss-nicht" | null>(null);
  const [sicher, setSicher] = useState(1);
  const [denken, setDenken] = useState("");

  const abgeben = async () => {
    if (wahl === null || laeuft) return;
    if (frage.brett === SPIEL_BRETT) return spiel.weiter(wahl === "weiss-nicht" ? "Weiß ich nicht" : frage.optionen[wahl].text);
    if (wahl !== "weiss-nicht") {
      await waehle(wahl);
      setWahl(null);
      return;
    }
    setLaeuft(true);
    try {
      await protokolliere({ art: "wb_frage_uebergangen", brett: frage.brett, frage: frage.frage });
      chat.setze({ frage: null });
      onBeantwortet("Weiß ich nicht", false);
    } catch (f) {
      onFehler(String(f));
    } finally {
      setLaeuft(false);
    }
  };

  const waehle = async (gewaehlt: number) => {
    if (laeuft || daneben.includes(gewaehlt)) return;
    // Dev walk-through: nothing is logged, his pick only says which way it goes on.
    if (frage.brett === SPIEL_BRETT) return spiel.weiter(frage.optionen[gewaehlt].text);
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
      // shortcut: how sure and his thinking ride in the answer text; they need their own log fields once the proposal is taken.
      const dazu = gefuehrt ? ` (${SICHER[sicher]}${denken.trim() ? `; mein Denken: ${denken.trim()}` : ""})` : "";
      onBeantwortet((option?.text ?? "") + dazu, richtig, option?.erklaerung);
    } catch (f) {
      onFehler(String(f));
    } finally {
      setLaeuft(false);
    }
  };

  const beiTaste = (e: React.KeyboardEvent) => {
    // In the thinking field letters are text, not answers.
    if (laeuft || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement) return;
    const idx = e.key.length === 1 ? BUCHSTABEN.indexOf(e.key.toUpperCase()) : -1;
    if (idx >= 0 && !e.metaKey && !e.ctrlKey && !e.altKey) {
      if (idx < frage.optionen.length) {
        e.preventDefault();
        if (gefuehrt) setWahl(idx);
        else void waehle(idx);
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
      aria-label={frage.form === "kontrollfrage" ? "Kontrollfrage" : "Zwischenfrage"}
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
            aria-pressed={gefuehrt ? wahl === i : undefined}
            onClick={() => (gefuehrt ? setWahl(i) : void waehle(i))}
          >
            <span className="chat-frage-nr">{BUCHSTABEN[i]}</span>{" "}
            <span className="chat-frage-antwort">
              <Text text={o.text} />
            </span>
            {daneben.includes(i) && <span className="chat-frage-falsch">✗</span>}
          </button>
        ))}
        {gefuehrt && (
          <button type="button" className="chat-frage-knopf chat-frage-weiss-nicht" disabled={laeuft} aria-pressed={wahl === "weiss-nicht"} onClick={() => setWahl("weiss-nicht")}>
            Weiß ich nicht
          </button>
        )}
      </div>
      {gefuehrt && (
        <>
          <label className="chat-frage-sicher">
            <span>Wie sicher?</span>
            <input type="range" min={0} max={2} step={1} value={sicher} onChange={(e) => setSicher(Number(e.target.value))} aria-valuetext={SICHER[sicher]} />
            <span>{SICHER[sicher]}</span>
          </label>
          <textarea className="chat-frage-denken" rows={2} placeholder="Dein Denken (diktieren oder tippen)" aria-label="Dein Denken" value={denken} onChange={(e) => setDenken(e.target.value)} />
          <button type="button" className="primaer chat-frage-abgeben" disabled={laeuft || wahl === null} onClick={() => void abgeben()}>
            Abgeben
          </button>
        </>
      )}
      {daneben.length > 0 && (
        <p className="chat-frage-hinweis" aria-live="polite">
          Nicht ganz. Schau auf die markierte Stelle.
        </p>
      )}
    </div>
  );
}
