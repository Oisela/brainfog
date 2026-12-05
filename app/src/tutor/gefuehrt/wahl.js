import { lies, schreib } from "../../einstellungen/speicher";
const AUFWAND_KEY = "lern.tutorAufwand";
/**
 * The start of a new session. The model is one place only, `modelle.normal` of the connection
 * (`stand.modell`); the old default of this device (`lern.tutorModell`) went into the connection
 * on the first start and is not read here. The effort stays a default of this device.
 */
export function gemerkteWahl(stand) {
    const aufwand = lies(AUFWAND_KEY);
    return {
        modell: stand.modell,
        aufwand: aufwand && stand.aufwaende.includes(aufwand) ? aufwand : stand.aufwand,
    };
}
export function merkeWahl(wahl) {
    schreib(AUFWAND_KEY, wahl.aufwand);
}
