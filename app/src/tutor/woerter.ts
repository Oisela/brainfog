/** Words in a streamed text so far: runs of non-space characters. */
export function zaehleWoerter(text: string): number {
  const t = text.trim();
  return t ? t.split(/\s+/).length : 0;
}

/**
 * The progress line while the tutor writes (SW1): the count grows with the stream, also where the
 * text itself is not shown (tool calls, building a board or a lesson). `null` before a word came.
 */
export function schreibtZeile(live: string | null | undefined, wer = ""): string | null {
  const n = zaehleWoerter(live ?? "");
  if (!n) return null;
  return `${wer ? `${wer} ` : ""}schreibt … ${n} ${n === 1 ? "Wort" : "Wörter"}`;
}
