const laufend = new Set();
function nurAus(werte, erlaubt) {
    return Object.fromEntries(Object.entries(werte).filter(([n]) => Object.hasOwn(erlaubt, n)));
}
/** Registers a running frame and listens to its bridge; returns the function that removes it. */
export function anmelden(el, meta, bruecke, verdeckt, tafel = false) {
    const a = { el, meta, bruecke, verdeckt, tafel, werte: {}, messwerte: {}, t: null };
    laufend.add(a);
    // The bridge checked source and shape; only names of the applet's own meta.json count.
    const aus = bruecke.abonniere((n) => {
        if (n.typ === "stand")
            a.werte = nurAus(n.werte, meta.parameter);
        else if (n.typ === "wert" && Object.hasOwn(meta.messgroessen, n.name))
            a.messwerte = { ...a.messwerte, [n.name]: n.wert };
        else
            return;
        a.t = new Date().toISOString();
    });
    return () => {
        aus();
        laufend.delete(a);
    };
}
/** Whether an element is on the left side of the tutor window (BUEHNE-10) rather than elsewhere. */
export function aufLinkerSeite(el) {
    return !!el.closest(".buehne-links");
}
/** The applet the learner sees: the newest one in the document and not under a hidden view; with
 * `links` the one on the left side of the window, else one anywhere but there. */
export function sichtbaresApplet(links = false) {
    let treffer = null;
    for (const a of laufend)
        if (a.el.isConnected && !a.el.closest("[hidden]") && aufLinkerSeite(a.el) === links)
            treffer = a;
    return treffer;
}
/** The first preset whose values are all set right now. */
export function passendesPreset(meta, werte) {
    const treffer = Object.entries(meta.presets).find(([, p]) => {
        const namen = Object.keys(p.parameter);
        return namen.length > 0 && namen.every((n) => werte[n] === p.parameter[n]);
    });
    return treffer?.[0] ?? null;
}
export function appletStand(links = false) {
    const a = sichtbaresApplet(links);
    if (!a || a.tafel)
        return null;
    return {
        key: a.meta.key,
        preset: passendesPreset(a.meta, a.werte),
        werte: a.werte,
        messwerte: a.verdeckt() ? {} : a.messwerte,
        t: a.t,
    };
}
