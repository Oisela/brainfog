import "katex/dist/katex.min.css";
import { formelTeile, renderFormel, type Vertrauen } from "./render";

/** One line with `$…$` as formulas, for titles and names. Everything else stays plain text. */
export function Formeltext({ text, vertrauen = "neu" }: { text: string; vertrauen?: Vertrauen }) {
  return (
    <>
      {formelTeile(text).map((t, i) =>
        t.formel ? (
          // renderFormel escapes what it does not understand, as in reading text.
          <span key={i} dangerouslySetInnerHTML={{ __html: renderFormel(t.wert, false, vertrauen) }} />
        ) : (
          t.wert
        ),
      )}
    </>
  );
}
