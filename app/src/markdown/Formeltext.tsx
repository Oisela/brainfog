import "katex/dist/katex.min.css";
import { formelTeile, renderFormel } from "./render";

/** One line with `$…$` as formulas, for titles and names. Everything else stays plain text. */
export function Formeltext({ text }: { text: string }) {
  return (
    <>
      {formelTeile(text).map((t, i) =>
        t.formel ? (
          // renderFormel escapes what it does not understand, as in reading text.
          <span key={i} dangerouslySetInnerHTML={{ __html: renderFormel(t.wert, false) }} />
        ) : (
          t.wert
        ),
      )}
    </>
  );
}
