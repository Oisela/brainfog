import { invoke } from "@tauri-apps/api/core";
export function cortexThemen(fach) {
    return invoke("cortex_themen", { fach });
}
export function wichtigkeitSetzen(thema, wert) {
    return invoke("wichtigkeit_setzen", { thema, wert });
}
export function behaltensratenLesen() {
    return invoke("behaltensraten_lesen");
}
export function behaltensratenSetzen(raten) {
    return invoke("behaltensraten_setzen", { raten });
}
/** The own limit of each weekday, Monday first; `null` falls back to the daily limit. */
export function grenzeJeTagLesen() {
    return invoke("grenze_je_tag_lesen");
}
/** `tag` 0 is Monday; `minuten: null` removes the day's own limit, 0 is a free day. */
export function grenzeTagSetzen(tag, minuten) {
    return invoke("grenze_tag_setzen", { tag, minuten });
}
