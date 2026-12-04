import type { Extension } from "@codemirror/state";
import { ViewPlugin } from "@codemirror/view";

/**
 * Tells the coach the text when the editor starts and after every change. Goes through the
 * editor's `erweiterungen`, so neither the editor nor the note page needs to know the coach.
 */
export function textMelder(melde: (text: string) => void): Extension {
  return ViewPlugin.define((view) => {
    melde(view.state.doc.toString());
    return {
      update(u) {
        if (u.docChanged) melde(u.state.doc.toString());
      },
    };
  });
}
