import { useState, type FormEvent, type KeyboardEvent, type Ref, type SyntheticEvent } from "react";
import { Text } from "../brett/karten";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { istImeKomposition } from "../layout/tastatur";
import type { BrettLiegend } from "../../../typen/BrettLiegend";
import { liesZeit, youtubeVideo, zeitText } from "./adresse";
import type { VideoNotiz } from "./tutor";
import "./youtube.css";

const halt = (e: SyntheticEvent) => e.stopPropagation();

/** His notes to this video: the web cut-outs on the board whose address leads into it, in its order. */
export function videoNotizen(elemente: readonly BrettLiegend[], id: string): VideoNotiz[] {
  return elemente
    .flatMap((el) => {
      const v = el.art === "web" && el.auszug ? youtubeVideo(el.url) : null;
      return v?.id === id ? [{ id: el.id, sekunde: v.sekunde, text: (el as { auszug: string }).auszug }] : [];
    })
    .sort((a, b) => a.sekunde - b.sekunde);
}

/** In place of the player until he asks for it: before that nothing goes to YouTube. */
export function VideoStart({ ref, sekunde, onLaden, onBrowser }: { ref: Ref<HTMLButtonElement>; sekunde: number; onLaden?: () => void; onBrowser: () => void }) {
  const [sprache] = useAppSprache();
  const ab = sekunde > 0 ? zeitText(sekunde) : null;
  return (
    <div className="youtube-start" onPointerDown={halt}>
      {onLaden ? (
        <button ref={ref} type="button" className="brett-web-knopf youtube-laden" onClick={onLaden}>
          {ab ? uebersetze(sprache, `Video ab ${ab} laden`, `Load video from ${ab}`) : uebersetze(sprache, "Video laden", "Load video")}
        </button>
      ) : (
        <button ref={ref} type="button" className="brett-web-knopf youtube-laden" onClick={onBrowser}>
          {ab ? uebersetze(sprache, `Im Browser ab ${ab} öffnen`, `Open in browser from ${ab}`) : uebersetze(sprache, "Im Browser öffnen", "Open in browser")}
        </button>
      )}
      <p className="brett-web-status">
        {uebersetze(sprache, "Erst mit diesem Klick geht eine Anfrage an YouTube.", "Nothing is requested from YouTube until you click.")}
      </p>
    </div>
  );
}

/** Below the video: a note at the second it stands at, the question to the tutor, and the notes so far. */
export function VideoLeiste({
  sekunde,
  hilfe,
  notizen,
  onSprung,
  onNotiz,
  onFrage,
}: {
  sekunde: number;
  /** The video is loaded but does not run yet: say what else there is. */
  hilfe: boolean;
  notizen: readonly VideoNotiz[];
  onSprung: (sekunde: number) => void;
  /** `false`: the board is read-only, so what he wrote stays in the field. */
  onNotiz: (sekunde: number, text: string) => boolean;
  onFrage: (sekunde: number, entwurf: string) => void;
}) {
  const [sprache] = useAppSprache();
  const [text, setText] = useState("");
  // What he typed, or the second at which he began to write; `null` follows the video.
  const [zeit, setZeit] = useState<string | null>(null);
  const bei = zeit === null ? sekunde : liesZeit(zeit);
  const leer = !text.trim();
  const merken = (e: FormEvent) => {
    e.preventDefault();
    if (bei === null || (leer && zeit === null)) return;
    // Enter on a typed time without a note goes there.
    if (leer) onSprung(bei);
    else if (!onNotiz(bei, text.trim())) return;
    setText("");
    setZeit(null);
  };
  const taste = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing || istImeKomposition(e)) return;
    if (e.key !== "Tab") e.stopPropagation();
  };
  return (
    <div className="youtube-leiste" onPointerDown={halt} onClick={halt} onDoubleClick={halt} onWheel={halt}>
      <form className="youtube-eingabe" onSubmit={merken}>
        <input
          type="text"
          className="brett-web-adresse youtube-zeit"
          aria-label={uebersetze(sprache, "Zeit im Video", "Time in the video")}
          aria-invalid={bei === null}
          value={zeit ?? zeitText(sekunde)}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => setZeit(e.currentTarget.value)}
          onBlur={() => {
            if (bei === null) setZeit(null);
          }}
          onKeyDown={taste}
        />
        <input
          type="text"
          className="brett-web-adresse"
          aria-label={uebersetze(sprache, "Notiz zu dieser Stelle", "Note for this place")}
          placeholder={uebersetze(sprache, "Notiz oder Frage zu dieser Stelle …", "Note or question for this place …")}
          maxLength={2000}
          value={text}
          onChange={(e) => {
            const neu = e.currentTarget.value;
            if (zeit === null && neu) setZeit(zeitText(sekunde));
            if (!neu) setZeit(null);
            setText(neu);
          }}
          onKeyDown={taste}
        />
        <button type="submit" className="brett-web-knopf brett-web-ziehen" disabled={leer || bei === null}>
          {uebersetze(sprache, "Notiz ablegen", "Add note")}
        </button>
        <button type="button" className="brett-web-knopf" disabled={bei === null} onClick={() => bei !== null && onFrage(bei, text.trim())}>
          {uebersetze(sprache, "Tutor fragen", "Ask tutor")}
        </button>
      </form>
      {/* Always as tall: a growing list would push the player about, and it hides while it moves. */}
      <ul className="youtube-notizen" aria-label={uebersetze(sprache, "Notizen zum Video", "Notes on the video")}>
        {hilfe && (
          <li className="brett-web-status">
            {uebersetze(sprache, "Startet es nicht? „Echte Seite“ und „Original öffnen“ führen zur selben Stelle.", 'Not starting? "Real page" and "Open original" lead to the same place.')}
          </li>
        )}
        {!hilfe && notizen.length === 0 && (
          <li className="brett-web-status">
            {uebersetze(sprache, "Noch keine Notizen. Jede wird eine Kachel neben dem Video.", "No notes yet. Each becomes a tile beside the video.")}
          </li>
        )}
        {notizen.map((n) => (
          <li key={n.id}>
            <button
              type="button"
              className="brett-web-knopf"
              aria-label={uebersetze(sprache, `Zu ${zeitText(n.sekunde)} springen: ${n.text}`, `Jump to ${zeitText(n.sekunde)}: ${n.text}`)}
              onClick={() => onSprung(n.sekunde)}
            >
              {zeitText(n.sekunde)}
            </button>
            <span>
              <Text text={n.text} />
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
