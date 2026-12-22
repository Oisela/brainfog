import { useEffect, useRef, useState, type FormEvent, type MouseEvent } from "react";
import type { Notiz as PdfNotiz } from "../../../typen/PdfNotiz";
import { pdfNotizBearbeiten, pdfNotizLoeschen, pdfNotizSetzen, pdfNotizen } from "../api";
import { protokolliere } from "../brett/api";
import { sendeAnTutor } from "../tutor/anfrage";
import { freiSteuerung } from "../tutor/frei/steuerung";

const in01 = (n: number) => Math.min(1, Math.max(0, n));

/**
 * The notes of one PDF, read once for all its pages (0.6, P2): real PDF notes in the file, which the
 * core reads and writes (`lern_core::pdf_notizen`). `neu` changes when they are to be read again
 * (the tutor showed a page). Returns the notes and helpers to add, update, or remove one locally.
 */
export function useNotizen(
  datei: string | null,
  neu?: number | string,
  lesen: (datei: string) => Promise<PdfNotiz[]> = pdfNotizen,
): [PdfNotiz[], (n: PdfNotiz) => void, (n: PdfNotiz) => void, (notiz: string) => void] {
  const [notizen, setNotizen] = useState<PdfNotiz[]>([]);
  const lesenRef = useRef(lesen);
  lesenRef.current = lesen;
  useEffect(() => {
    setNotizen([]);
    // A file read another way without a note loader has no notes.
    if (datei === null) return;
    let aktuell = true;
    // A PDF the core cannot read still opens; why it takes no note he learns when he sets one.
    const lade = () => lesenRef.current(datei).then((n) => aktuell && setNotizen(n), () => {});
    void lade();
    // The tutor writes into the file: after each of his rounds the notes are read again.
    let lief = freiSteuerung.laeuft();
    const ab = freiSteuerung.abonniere(() => {
      const jetzt = freiSteuerung.laeuft();
      if (lief && !jetzt) void lade();
      lief = jetzt;
    });
    return () => {
      aktuell = false;
      ab();
    };
  }, [datei, neu]);
  return [
    notizen,
    (n) => setNotizen((alt) => [...alt, n]),
    (n) => setNotizen((alt) => alt.map((x) => (x.notiz === n.notiz ? n : x))),
    (id) => setNotizen((alt) => alt.filter((x) => x.notiz !== id)),
  ];
}

/**
 * The notes of one PDF page, over its canvas (0.6, P2). With `setzen` a click on the page asks for
 * a new one. `@Tutor` in it sends the question to the tutor, who answers in the same note.
 */
export function PdfNotizen({
  datei,
  seite,
  notizen,
  onNeu,
  onAktualisiert,
  onGeloescht,
  setzen,
  start,
  notizSetzen = pdfNotizSetzen,
  notizBearbeiten = pdfNotizBearbeiten,
  notizLoeschen = pdfNotizLoeschen,
  wo,
  onEntwurf,
  onGesetzt,
  onFehler,
}: {
  datei: string;
  seite: number;
  /** All notes of the file (`useNotizen`); this page shows its own. */
  notizen: PdfNotiz[];
  onNeu: (n: PdfNotiz) => void;
  onAktualisiert?: (n: PdfNotiz) => void;
  onGeloescht?: (notiz: string) => void;
  setzen: boolean;
  /** Opens a note draft immediately at this place (from the text selection menu). */
  start?: { x: number; y: number; nr: number } | null;
  notizSetzen?: (datei: string, seite: number, x: number, y: number, text: string) => Promise<[PdfNotiz, string | null]>;
  notizBearbeiten?: ((datei: string, notiz: string, text: string) => Promise<[PdfNotiz, string | null]>) | null;
  notizLoeschen?: ((datei: string, notiz: string) => Promise<void>) | null;
  /** How the log names this PDF, and the whiteboard beside it. */
  wo: object;
  /** A note is begun on this page. */
  onEntwurf?: () => void;
  onGesetzt: () => void;
  onFehler: (meldung: string) => void;
}) {
  const [offen, setOffen] = useState<string | null>(null);
  const [entwurf, setEntwurf] = useState<{ x: number; y: number } | null>(null);
  const [text, setText] = useState("");
  const [bearbeiten, setBearbeiten] = useState<string | null>(null);
  const [editText, setEditText] = useState("");
  // The note whose question found no tutor listening.
  const [ungehoert, setUngehoert] = useState<string | null>(null);
  // One PDF note mutation at a time so rapid double-clicks cannot start parallel writes.
  const laufendRef = useRef(false);
  const [laeuft, setLaeuft] = useState(false);

  useEffect(() => {
    if (!setzen && !start) setEntwurf(null);
  }, [setzen, start]);

  useEffect(() => {
    if (start) setEntwurf({ x: start.x, y: start.y });
  }, [start?.nr]);

  function waehle(e: MouseEvent<HTMLButtonElement>) {
    const r = e.currentTarget.getBoundingClientRect();
    // By keyboard there is no place: the middle of the page.
    onEntwurf?.();
    setEntwurf(e.detail === 0 ? { x: 0.5, y: 0.5 } : { x: in01((e.clientX - r.left) / (r.width || 1)), y: in01((e.clientY - r.top) / (r.height || 1)) });
  }

  function schliesse() {
    setEntwurf(null);
    setText("");
    onGesetzt();
  }

  async function frageTutorNach(n: PdfNotiz, frage: string | null) {
    if (frage === null) return;
    await protokolliere({ art: "wb_pdf_frage", seite, notiz: n.notiz, ...wo });
    if (!sendeAnTutor({ aktion: "weiter", text: frage })) setUngehoert(n.notiz);
  }

  async function speichere(e: FormEvent) {
    e.preventDefault();
    if (!entwurf || !text.trim() || laufendRef.current) return;
    laufendRef.current = true;
    setLaeuft(true);
    try {
      const [n, frage] = await notizSetzen(datei, seite, entwurf.x, entwurf.y, text);
      onNeu(n);
      setOffen(n.notiz);
      setBearbeiten(null);
      schliesse();
      await protokolliere({ art: "wb_pdf_notiz", seite, wer: "ich", notiz: n.notiz, ...wo });
      await frageTutorNach(n, frage);
    } catch (f) {
      onFehler(String(f));
    } finally {
      laufendRef.current = false;
      setLaeuft(false);
    }
  }

  async function speichereBearbeitung(e: FormEvent, notizId: string) {
    e.preventDefault();
    if (!notizBearbeiten || !editText.trim() || laufendRef.current) return;
    laufendRef.current = true;
    setLaeuft(true);
    try {
      const [aktualisiert, frage] = await notizBearbeiten(datei, notizId, editText);
      onAktualisiert?.(aktualisiert);
      setBearbeiten(null);
      setUngehoert(null);
      await frageTutorNach(aktualisiert, frage);
    } catch (f) {
      onFehler(String(f));
    } finally {
      laufendRef.current = false;
      setLaeuft(false);
    }
  }

  async function loesche(notizId: string) {
    if (!notizLoeschen || laufendRef.current) return;
    laufendRef.current = true;
    setLaeuft(true);
    try {
      await notizLoeschen(datei, notizId);
      onGeloescht?.(notizId);
      setBearbeiten(null);
      setOffen((alt) => (alt === notizId ? null : alt));
    } catch (f) {
      onFehler(String(f));
    } finally {
      laufendRef.current = false;
      setLaeuft(false);
    }
  }

  const lage = (n: { x: number; y: number }) => ({ left: `${n.x * 100}%`, top: `${n.y * 100}%` });
  // Both marker (above the spot) and note box slide left as the note goes right, staying on the page.
  const schub = (n: { x: number }, y = 0) => ({ transform: `translate(${-n.x * 100}%, ${y}%)` });

  return (
    <>
      {setzen && !entwurf && <button type="button" className="pdf-notiz-flaeche" aria-label="Stelle für die Notiz wählen" onClick={waehle} />}
      {notizen
        .filter((n) => n.seite === seite)
        .map((n) => (
          <div key={n.notiz} className="pdf-notiz" style={lage(n)}>
            <button
              type="button"
              className="pdf-notiz-marke"
              style={schub(n, -100)}
              aria-expanded={offen === n.notiz}
              onClick={() => {
                setBearbeiten(null);
                setOffen(offen === n.notiz ? null : n.notiz);
              }}
            >
              {n.wer === "tutor" ? "Notiz vom Tutor" : "Notiz"}
            </button>
            {offen === n.notiz && (
              bearbeiten === n.notiz ? (
                <form
                  onSubmit={(e) => void speichereBearbeitung(e, n.notiz)}
                  onKeyDown={(e) => {
                    if (e.key !== "Escape") return;
                    e.stopPropagation();
                    if (laufendRef.current) return;
                    setBearbeiten(null);
                  }}
                >
                  <div className="pdf-notiz-kasten" style={schub(n)}>
                    <textarea
                      aria-label="Notiz bearbeiten"
                      autoFocus
                      rows={3}
                      maxLength={2000}
                      value={editText}
                      placeholder="Notiz. Mit @Tutor fragst du den Tutor."
                      onChange={(e) => setEditText(e.target.value)}
                    />
                    <button type="submit" disabled={laeuft || !editText.trim()}>
                      Speichern
                    </button>
                    <button type="button" disabled={laeuft} onClick={() => setBearbeiten(null)}>
                      Abbrechen
                    </button>
                  </div>
                </form>
              ) : (
                <div className="pdf-notiz-kasten" style={schub(n)}>
                  <div className="pdf-notiz-text" role="note">
                    {n.text}
                    {ungehoert === n.notiz && <p className="gedaempft klein">Der Tutor hört hier gerade nicht zu. Frag ihn auf der Seite „Tutor“.</p>}
                  </div>
                  {(notizBearbeiten || notizLoeschen) && (
                    <div className="pdf-notiz-aktionen">
                      {notizBearbeiten && (
                        <button
                          type="button"
                          className="verweis klein"
                          disabled={laeuft}
                          onClick={() => {
                            setBearbeiten(n.notiz);
                            setEditText(n.text);
                          }}
                        >
                          Bearbeiten
                        </button>
                      )}
                      {notizLoeschen && (
                        <button type="button" className="verweis klein" disabled={laeuft} onClick={() => void loesche(n.notiz)}>
                          Löschen
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )
            )}
          </div>
        ))}
      {entwurf && (
        <form
          className="pdf-notiz"
          style={lage(entwurf)}
          onSubmit={speichere}
          onKeyDown={(e) => {
            if (e.key !== "Escape") return;
            e.stopPropagation();
            if (laufendRef.current) return;
            schliesse();
          }}
        >
          <div className="pdf-notiz-kasten" style={schub(entwurf)}>
            <textarea aria-label="Notiz" autoFocus rows={3} maxLength={2000} value={text} placeholder="Notiz. Mit @Tutor fragst du den Tutor." onChange={(e) => setText(e.target.value)} />
            <button type="submit" disabled={laeuft || !text.trim()}>
              Speichern
            </button>
            <button type="button" disabled={laeuft} onClick={schliesse}>
              Abbrechen
            </button>
          </div>
        </form>
      )}
    </>
  );
}
