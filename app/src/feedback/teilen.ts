import { lies, schreib } from "../einstellungen/speicher";

/** Device-local opt-in key for public feedback sharing. Default is always off (false). */
export const FEEDBACK_TEILEN_KEY = "lern.feedbackTeilen";

/** Whether the learner opted in to sharing feedback publicly with the developers. Defaults to `false`. */
export function feedbackTeilenAn(): boolean {
  return lies(FEEDBACK_TEILEN_KEY) === "1";
}

/** Persists the device-local opt-in choice (`false` keeps everything local). */
export function setzeFeedbackTeilen(an: boolean): void {
  schreib(FEEDBACK_TEILEN_KEY, an ? "1" : "0");
}
