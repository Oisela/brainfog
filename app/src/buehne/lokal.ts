import type { BuehnenBefehl } from "./api";

// "Im Tutor öffnen" from the Ablage (UI-G-7): the learner himself asks for a thing, so it goes
// into the tutor window at once, past the rule that holds back the tutor's own commands while he
// is busy (`vorrang.ts`). It is handed over here and taken by `Buehne` when the view switches to
// the tutor, because a switch of view closes the window and would otherwise close it again.

let wartend: BuehnenBefehl | null = null;

/** Keeps the command for the next switch of view; the caller switches to the tutor right after. */
export function zeigeImTutor(befehl: BuehnenBefehl): void {
  wartend = befehl;
}

/** The command handed over, once. */
export function nimmLokal(): BuehnenBefehl | null {
  const b = wartend;
  wartend = null;
  return b;
}
