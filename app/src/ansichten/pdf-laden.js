// pdf.js behind a small interface. It is loaded on first use, because it is large and most
// sessions never open a PDF. The legacy build also runs on the older WebKitGTK of Linux.
import "pdfjs-dist/web/pdf_viewer.css";
import { enden, stueckeAus } from "./pdf-markierung";
async function zielSeite(dok, dest) {
    if (!dest)
        return null;
    const ziel = typeof dest === "string" ? await dok.getDestination(dest) : dest;
    const ref = ziel?.[0];
    if (ref === undefined || ref === null)
        return null;
    // A destination names its page by reference, rarely by index.
    return (typeof ref === "number" ? ref : await dok.getPageIndex(ref)) + 1;
}
/** The outline of a document with the page of each entry (0.6, T2, F45). */
export async function gliederungAus(dok) {
    const baue = (eintraege) => Promise.all(eintraege.map(async (e) => ({ titel: e.title, seite: await zielSeite(dok, e.dest).catch(() => null), unter: await baue(e.items) })));
    return baue((await dok.getOutline()) ?? []);
}
/** Internal link annotations of a page, skipping external URLs and broken destinations (0.8.9, A3). */
export async function linksAus(dok, page) {
    const annots = await page.getAnnotations();
    const basis = page.getViewport({ scale: 1 });
    if (!(basis.width > 0 && basis.height > 0))
        return [];
    const in01 = (n) => Math.min(1, Math.max(0, n));
    const out = [];
    for (const a of annots) {
        if (a.subtype !== "Link" || !a.dest || !a.rect || a.rect.length < 4)
            continue;
        const seite = await zielSeite(dok, a.dest).catch(() => null);
        if (seite === null || seite < 1 || seite > dok.numPages)
            continue;
        const [x1, y1, x2, y2] = basis.convertToViewportRectangle(a.rect);
        const x = in01(Math.min(x1, x2) / basis.width);
        const y = in01(Math.min(y1, y2) / basis.height);
        const b = Math.min(1 - x, Math.abs(x2 - x1) / basis.width);
        const h = Math.min(1 - y, Math.abs(y2 - y1) / basis.height);
        if (b > 0 && h > 0)
            out.push({ seite, bereich: { x, y, b, h } });
    }
    return out;
}
/** Sharper on HiDPI screens, but no huge canvases for a page that fills the window. */
const MAX_DICHTE = 2;
function ladePdfJs() {
    return import("pdfjs-dist/legacy/build/pdf.mjs");
}
function ereignisBus() {
    const hoerer = new Map();
    return {
        on(name, fn, opts) {
            let menge = hoerer.get(name);
            if (!menge)
                hoerer.set(name, (menge = new Set()));
            menge.add(fn);
            opts?.signal?.addEventListener("abort", () => menge.delete(fn), { once: true });
        },
        off(name, fn) {
            hoerer.get(name)?.delete(fn);
        },
        dispatch(name, daten) {
            for (const fn of [...(hoerer.get(name) ?? [])])
                fn(daten);
        },
    };
}
async function oeffne(daten) {
    const [pdfjs, worker] = await Promise.all([
        ladePdfJs(),
        import("pdfjs-dist/legacy/build/pdf.worker.min.mjs?url"),
    ]);
    pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
    const pfad = import.meta.env.DEV ? "/node_modules/pdfjs-dist/wasm/" : "/pdfjs-wasm/";
    const aufgabe = pdfjs.getDocument({
        data: new Uint8Array(daten),
        // The worker fetches the image decoders itself; see `pdfWasm` in vite.config.ts.
        useWorkerFetch: true,
        wasmUrl: new URL(pfad, window.location.href).href,
    });
    return { pdfjs, aufgabe };
}
/** The text of every page. A scan has none: its pages come back empty. `label`: the printed page (`/PageLabels`, LZ1). */
export async function pdfTexte(daten) {
    const { aufgabe } = await oeffne(daten);
    try {
        const dokument = await aufgabe.promise;
        const labels = await dokument.getPageLabels().catch(() => null);
        const seiten = [];
        for (let seite = 1; seite <= dokument.numPages; seite++) {
            const page = await dokument.getPage(seite);
            const inhalt = await page.getTextContent();
            const text = inhalt.items.map((t) => ("str" in t ? t.str + (t.hasEOL ? "\n" : " ") : "")).join("");
            const label = labels?.[seite - 1];
            seiten.push(label ? { seite, text, label } : { seite, text });
        }
        return seiten;
    }
    finally {
        void aufgabe.destroy();
    }
}
export async function ladePdf(daten) {
    const { pdfjs, aufgabe } = await oeffne(daten);
    const dokument = await aufgabe.promise;
    // A canvas takes one render at a time: the running one is cancelled and awaited first.
    let laufend = null;
    let aktuellesWerkzeug = "aus";
    let geaendert = false;
    // "seite:werkzeug" already reported: each is logged once per opening, not with every save.
    const gemeldet = new Set();
    // pdf.js types initialize these hooks as `null` instead of `(() => void) | null`.
    const ablage = dokument.annotationStorage;
    ablage.onSetModified = () => {
        geaendert = true;
    };
    ablage.onResetModified = () => {
        geaendert = false;
    };
    const bus = ereignisBus();
    const ebenen = new Map();
    let manager = null;
    let letzterMassstab = 0;
    function editorModus(w) {
        return w === "marker"
            ? pdfjs.AnnotationEditorType.HIGHLIGHT
            : w === "stift"
                ? pdfjs.AnnotationEditorType.INK
                : pdfjs.AnnotationEditorType.NONE;
    }
    function seiteEntfernen(seite) {
        const ebene = ebenen.get(seite);
        if (!ebene)
            return;
        ebenen.delete(seite);
        manager?.commitOrRemove();
        ebene.textLayer.cancel();
        ebene.editorLayer.destroy();
        ebene.drawLayer.destroy();
        ebene.textDiv.remove();
        ebene.malDiv.remove();
        ebene.editorDiv.remove();
        const rest = ebenen.keys().next().value;
        if (rest !== undefined)
            bus.dispatch("pagechanging", { pageNumber: rest });
    }
    async function baueEbenen(seite, blatt, page, viewport, istAbgebrochen) {
        for (const [s, eb] of [...ebenen]) {
            if (s === seite || eb.blatt === blatt)
                seiteEntfernen(s);
        }
        blatt.style.setProperty("--user-unit", "1");
        blatt.style.setProperty("--total-scale-factor", "calc(var(--scale-factor, 1) * var(--user-unit))");
        blatt.style.setProperty("--scale-round-x", "1px");
        blatt.style.setProperty("--scale-round-y", "1px");
        blatt.style.setProperty("--scale-factor", String(viewport.scale));
        if (!manager) {
            const behaelter = blatt.closest(".pdf-flaeche") ?? blatt;
            manager = new pdfjs.AnnotationEditorUIManager(behaelter, behaelter, null, null, null, null, bus, dokument, null, 
            // pdf.js throws in getNonHCMColorName when creating a highlight unless highlightColors is set.
            "yellow=#FFFF98,green=#53FFBC,blue=#80EBFF,pink=#FFCBE6,red=#FF4F5F,yellow_HCM=#FFFFCC,green_HCM=#53FFBC,blue_HCM=#80EBFF,pink_HCM=#F6B8FF,red_HCM=#C50043", false, false, false, null, null, false);
            if (aktuellesWerkzeug !== "aus") {
                void manager.updateMode(editorModus(aktuellesWerkzeug), null, true);
            }
        }
        const massstab = viewport.scale / pdfjs.PixelsPerInch.PDF_TO_CSS_UNITS;
        if (massstab !== letzterMassstab) {
            letzterMassstab = massstab;
            bus.dispatch("scalechanging", { scale: massstab });
        }
        const textDiv = document.createElement("div");
        textDiv.className = "textLayer";
        const textLayer = new pdfjs.TextLayer({
            // As a stream the text comes in small pieces: all of a dense page (1300 runs) at once blocks the app for half a second (0.8, F8).
            textContentSource: page.streamTextContent(),
            container: textDiv,
            viewport,
        });
        await textLayer.render();
        if (istAbgebrochen()) {
            textLayer.cancel();
            return;
        }
        const ende = document.createElement("div");
        ende.className = "endOfContent";
        textDiv.append(ende);
        // Only the finished layer goes onto the page: while it grows there, every piece lays out and paints all of it again (F8).
        blatt.append(textDiv);
        // The strokes and highlights lie under text and editor layer, as in pdf.js's viewer: on top they
        // would catch the pointer, and the pen gets no move after the first point (0.6, T2, F32).
        // pdf_viewer.css positions DrawLayer SVGs (.highlight, .draw) only inside .canvasWrapper.
        const malDiv = document.createElement("div");
        malDiv.className = "canvasWrapper pdf-mal";
        textDiv.before(malDiv);
        const drawLayer = new pdfjs.DrawLayer({ pageIndex: seite - 1, textLayer: textDiv });
        drawLayer.setParent(malDiv);
        const editorDiv = document.createElement("div");
        editorDiv.className = "annotationEditorLayer";
        // pdf.js focuses a stroke it has just made; WebKitGTK then scrolls the pages by a screen
        // although it is in view (0.6, T2, F44). Once pdf.js is done, the view goes back.
        editorDiv.addEventListener("focusin", () => {
            const f = blatt.closest(".pdf-flaeche");
            if (!f)
                return;
            const { scrollTop, scrollLeft } = f;
            queueMicrotask(() => f.scrollTo({ top: scrollTop, left: scrollLeft }));
        });
        blatt.append(editorDiv);
        const editorLayer = new pdfjs.AnnotationEditorLayer({
            uiManager: manager,
            div: editorDiv,
            pageIndex: seite - 1,
            structTreeLayer: null,
            accessibilityManager: undefined,
            annotationLayer: undefined,
            drawLayer,
            // AnnotationEditorLayer expects `{ div }`; DrawLayer above expects the element directly.
            textLayer: { div: textDiv },
            viewport: viewport.clone({ dontFlip: true }),
            l10n: { get: async (id) => id, translate: async () => { }, pause() { }, resume() { } },
            mode: { value: editorModus(aktuellesWerkzeug) },
            enabled: aktuellesWerkzeug !== "aus",
        });
        await editorLayer.render({ viewport });
        if (istAbgebrochen()) {
            editorLayer.destroy();
            drawLayer.destroy();
            textLayer.cancel();
            textDiv.remove();
            malDiv.remove();
            editorDiv.remove();
            return;
        }
        ebenen.set(seite, { blatt, textDiv, malDiv, editorDiv, textLayer, drawLayer, editorLayer });
        bus.dispatch("pagechanging", { pageNumber: seite });
    }
    return {
        seiten: dokument.numPages,
        werkzeug(w) {
            aktuellesWerkzeug = w;
            if (manager)
                void manager.updateMode(editorModus(w), null, true);
        },
        async markiereAuswahl(farbe) {
            if (!manager)
                return;
            const vorher = aktuellesWerkzeug;
            if (vorher !== "marker") {
                await manager.updateMode(pdfjs.AnnotationEditorType.HIGHLIGHT, null, true);
            }
            manager.updateParams(pdfjs.AnnotationEditorParamsType.HIGHLIGHT_COLOR, farbe);
            manager.highlightSelection("floating_button");
            if (vorher !== "marker") {
                await manager.updateMode(editorModus(vorher), null, true);
            }
        },
        async speichere() {
            manager?.endCurrentEditing();
            if (!geaendert)
                return null;
            const werte = (dokument.annotationStorage.serializable.map?.values() ?? []);
            const neu = new Map();
            for (const { annotationType: typ, pageIndex } of werte) {
                const werkzeug = typ === pdfjs.AnnotationEditorType.HIGHLIGHT ? "marker" : typ === pdfjs.AnnotationEditorType.INK ? "stift" : null;
                const schluessel = `${pageIndex}:${werkzeug}`;
                if (werkzeug && pageIndex !== undefined && !gemeldet.has(schluessel)) {
                    neu.set(schluessel, { seite: pageIndex + 1, werkzeug });
                }
            }
            const daten = await dokument.saveDocument();
            geaendert = false;
            for (const k of neu.keys())
                gemeldet.add(k);
            return {
                daten,
                gezeichnet: [...neu.values()],
                gescheitert() {
                    geaendert = true;
                    for (const k of neu.keys())
                        gemeldet.delete(k);
                },
            };
        },
        seiteEntfernen,
        gliederung: () => gliederungAus(dokument),
        links: async (seite) => linksAus(dokument, (await dokument.getPage(seite))),
        schliesse() {
            for (const s of [...ebenen.keys()])
                seiteEntfernen(s);
            manager?.destroy();
            manager = null;
            void aufgabe.destroy();
        },
        async legeAuf(daten) {
            manager?.endCurrentEditing();
            const { aufgabe: andere } = await oeffne(daten);
            try {
                const frisch = await andere.promise;
                // Serialized editors are plain values: the other document saves them as its own new annotations.
                for (const [k, v] of dokument.annotationStorage.serializable.map ?? [])
                    frisch.annotationStorage.setValue(k, v);
                return await frisch.saveDocument();
            }
            finally {
                void andere.destroy();
            }
        },
        async stuecke(seite) {
            const page = await dokument.getPage(seite);
            const inhalt = await page.getTextContent();
            const items = inhalt.items.flatMap((t) => ("str" in t ? [t] : []));
            // shortcut: measured in the generic family pdf.js names, not the PDF's own font; close enough to cut a word out of a run.
            const g = document.createElement("canvas").getContext("2d");
            return stueckeAus(items, page.getViewport({ scale: 1 })).map((s, i) => ({
                ...s,
                enden: g ? enden(g, s.str, inhalt.styles[items[i].fontName]?.fontFamily ?? "sans-serif") : undefined,
            }));
        },
        zeichne(seite, canvas, breite, bereich) {
            laufend?.abbrechen();
            const vorher = laufend?.fertig ?? Promise.resolve();
            let abgebrochen = false;
            let render = null;
            const fertig = vorher
                .catch(() => { })
                .then(async () => {
                if (abgebrochen)
                    return;
                const page = await dokument.getPage(seite);
                if (abgebrochen)
                    return;
                const basis = page.getViewport({ scale: 1 });
                const cssSkala = breite / basis.width;
                const dichte = Math.min(window.devicePixelRatio || 1, MAX_DICHTE);
                const viewport = page.getViewport({ scale: cssSkala * dichte });
                const { x, y, b, h } = bereich ?? { x: 0, y: 0, b: 1, h: 1 };
                // Only the cut-out gets pixels: a narrow one would otherwise hold a whole page at its zoom (audit 0.6, finding 11).
                canvas.width = Math.floor(viewport.width * b);
                canvas.height = Math.floor(viewport.height * h);
                canvas.style.width = `${Math.floor((viewport.width * b) / dichte)}px`;
                const task = page.render({
                    canvas,
                    viewport,
                    transform: bereich ? [1, 0, 0, 1, -x * viewport.width, -y * viewport.height] : undefined,
                });
                render = task;
                await task.promise;
                if (abgebrochen)
                    return;
                const blatt = canvas.parentElement;
                if (blatt?.classList.contains("pdf-blatt")) {
                    await baueEbenen(seite, blatt, page, page.getViewport({ scale: cssSkala }), () => abgebrochen);
                }
            })
                .catch((e) => {
                if (e?.name !== "RenderingCancelledException")
                    throw e;
            });
            laufend = {
                fertig,
                abbrechen: () => {
                    abgebrochen = true;
                    render?.cancel();
                },
            };
            return fertig;
        },
    };
}
