import { lies, schreib } from "../einstellungen/speicher";

const A4_STANDARD_KEY = "lern.notizen.a4Standard";

/** Whether Markdown files and notes open in centered A4 page layout by default (#2442). */
export function a4StandardLesen(): boolean {
  return lies(A4_STANDARD_KEY) === "1";
}

export function a4StandardSetzen(an: boolean): void {
  schreib(A4_STANDARD_KEY, an ? "1" : "0");
}
