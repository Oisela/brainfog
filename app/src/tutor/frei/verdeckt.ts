/** Internal card-improvement prompt (`lern_core::karten::verbessern::auftrag`). */
export function istKartenVerbessern(frage: string): boolean {
  return (
    frage.startsWith("Diese Karten hat er beim Lernen als schlecht markiert") ||
    (frage.includes("Antworte nur mit einem JSON-Array") && frage.includes('"karte"'))
  );
}

/**
 * Internal tutor prompts and preparations whose prompt text and raw output (e.g. JSON with ULIDs)
 * must not appear in the visible Tutor chat history.
 */
export function istVerdeckteRunde(frage: string): boolean {
  return (
    frage.startsWith("Bereite eine Übung vor") ||
    frage.startsWith("Bereite eine Lektion vor") ||
    istKartenVerbessern(frage)
  );
}
