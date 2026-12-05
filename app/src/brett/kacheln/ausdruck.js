const KONSTANTEN = new Map([
    ["pi", Math.PI],
    ["e", Math.E],
]);
const FUNKTIONEN = new Map([
    ["sin", Math.sin],
    ["cos", Math.cos],
    ["tan", Math.tan],
    ["asin", Math.asin],
    ["acos", Math.acos],
    ["atan", Math.atan],
    ["sinh", Math.sinh],
    ["cosh", Math.cosh],
    ["tanh", Math.tanh],
    ["exp", Math.exp],
    ["ln", Math.log],
    ["log", Math.log10],
    ["sqrt", Math.sqrt],
    ["abs", Math.abs],
]);
// `istName` keeps a declared name like `e3` from being read as an exponent, as `is_symbol` does in the core.
function zerlege(quelle, istName = () => false) {
    const tokens = [];
    let i = 0;
    while (i < quelle.length) {
        const ch = quelle[i];
        if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r") {
            i++;
            continue;
        }
        if (ch === ",")
            throw "Dezimalpunkt statt Komma.";
        if ((ch >= "0" && ch <= "9") || ch === ".") {
            const start = i;
            while (i < quelle.length && quelle[i] >= "0" && quelle[i] <= "9")
                i++;
            if (quelle[i] === ".") {
                i++;
                if (i >= quelle.length || quelle[i] < "0" || quelle[i] > "9") {
                    throw "Nachkommastellen nach dem Punkt erwartet.";
                }
                while (i < quelle.length && quelle[i] >= "0" && quelle[i] <= "9")
                    i++;
            }
            if (quelle[i] === ".")
                throw "Zwei Punkte in einer Zahl.";
            // Exponent notation as in the core (`pruefen::ausdruck`): `1e-3` is 0.001, not 1·e − 3.
            const e = quelle[i];
            if (e === "e" || e === "E") {
                const k = quelle[i + 1] === "+" || quelle[i + 1] === "-" ? i + 2 : i + 1;
                const ziffern = /^[0-9]*/.exec(quelle.slice(i + 1))[0];
                if (/[0-9]/.test(quelle[k] ?? "") && !istName(e) && !istName(e + ziffern)) {
                    i = k;
                    while (i < quelle.length && quelle[i] >= "0" && quelle[i] <= "9")
                        i++;
                }
            }
            const wert = Number(quelle.slice(start, i));
            if (!Number.isFinite(wert))
                throw "Ungültige Zahl.";
            tokens.push({ art: "zahl", wert });
            continue;
        }
        if ((ch >= "a" && ch <= "z") || (ch >= "A" && ch <= "Z") || ch === "_") {
            const start = i;
            while (i < quelle.length && /[a-zA-Z0-9_]/.test(quelle[i]))
                i++;
            tokens.push({ art: "name", wert: quelle.slice(start, i) });
            continue;
        }
        if ("+-*/^()".includes(ch)) {
            tokens.push({ art: "op", wert: ch });
            i++;
            continue;
        }
        throw `Unerwartetes Zeichen „${ch}“.`;
    }
    return tokens;
}
// How the functions of the calculator read in KaTeX.
const TEX = {
    sin: "\\sin",
    cos: "\\cos",
    tan: "\\tan",
    asin: "\\arcsin",
    acos: "\\arccos",
    atan: "\\arctan",
    sinh: "\\sinh",
    cosh: "\\cosh",
    tanh: "\\tanh",
    exp: "\\exp",
    ln: "\\ln",
    log: "\\log",
    abs: "\\operatorname{abs}",
};
/**
 * The expression as KaTeX source, so a legend reads like a formula (test Z1: it showed
 * `-exp(-(x - vg*t)^2/4)`); `null` when it does not parse.
 */
export function alsTex(quelle, namen = []) {
    const erlaubt = new Set(namen);
    let t;
    try {
        t = zerlege(quelle, (n) => erlaubt.has(n));
    }
    catch {
        return null;
    }
    let i = 0;
    // One operand; after `^` and in `sqrt` its bracket becomes braces.
    const operand = (ohneKlammer) => {
        const k = t[i++];
        if (!k)
            throw 0;
        if (k.art === "zahl") {
            // `String` writes 6.6e-34; KaTeX would set that as 6.6 e − 34.
            const [m, hoch] = String(k.wert).split("e");
            return hoch ? `${m}\\cdot 10^{${Number(hoch)}}` : m;
        }
        if (k.art === "op") {
            if (k.wert === "-" || k.wert === "+")
                return k.wert + operand(ohneKlammer);
            if (k.wert !== "(")
                throw 0;
            const innen = folge();
            if (t[i++]?.wert !== ")")
                throw 0;
            return ohneKlammer ? innen : `(${innen})`;
        }
        if (k.wert === "sqrt")
            return `\\sqrt{${operand(true)}}`;
        if (Object.hasOwn(TEX, k.wert))
            return TEX[k.wert] + operand(false);
        if (k.wert === "pi")
            return "\\pi ";
        return k.wert.length === 1 ? k.wert : `\\mathit{${k.wert.replace(/_/g, "\\_")}}`;
    };
    const folge = () => {
        let s = "";
        while (i < t.length && t[i].wert !== ")") {
            const k = t[i];
            if (k.art === "op" && "+-*/^".includes(k.wert)) {
                // An operator wants something after it.
                if (++i >= t.length || t[i].wert === ")")
                    throw 0;
                s += k.wert === "*" ? "\\cdot " : k.wert === "^" ? `^{${operand(true)}}` : k.wert;
            }
            else
                s += operand(false);
        }
        return s;
    };
    try {
        const s = folge();
        return i === t.length ? s : null;
    }
    catch {
        return null;
    }
}
/**
 * Parses a plain arithmetic expression once into an evaluator, or returns a German error message.
 * Never uses `eval`; names are only resolved via `Map` / `Set` and `Object.hasOwn`.
 */
export function parseAusdruck(quelle, namen = ["x"]) {
    if (!quelle.trim())
        return "Ausdruck ist leer.";
    const erlaubt = new Set(namen);
    let tokens;
    try {
        tokens = zerlege(quelle, (n) => erlaubt.has(n));
    }
    catch (e) {
        return typeof e === "string" ? e : "Ungültiger Ausdruck.";
    }
    let pos = 0;
    const blick = () => tokens[pos];
    const istOp = (op) => {
        const t = tokens[pos];
        return t?.art === "op" && t.wert === op;
    };
    function ausdruck() {
        let [links] = term();
        while (istOp("+") || istOp("-")) {
            const op = tokens[pos++].wert;
            const [rechts] = term();
            const l = links;
            links = op === "+" ? (w) => l(w) + rechts(w) : (w) => l(w) - rechts(w);
        }
        return links;
    }
    function term() {
        let [links, warZahl] = unaer();
        while (true) {
            if (istOp("*") || istOp("/")) {
                const op = tokens[pos++].wert;
                const [rechts] = unaer();
                const l = links;
                links = op === "*" ? (w) => l(w) * rechts(w) : (w) => l(w) / rechts(w);
                warZahl = false;
            }
            else if (warZahl && (blick()?.art === "name" || istOp("("))) {
                // Implicit multiplication only directly after a number literal before a name or `(`.
                const [rechts] = unaer();
                const l = links;
                links = (w) => l(w) * rechts(w);
                warZahl = false;
            }
            else {
                break;
            }
        }
        return [links, warZahl];
    }
    function unaer() {
        if (istOp("+")) {
            pos++;
            return unaer();
        }
        if (istOp("-")) {
            pos++;
            const [innen, warZahl] = unaer();
            return [(w) => -innen(w), warZahl];
        }
        return potenz();
    }
    function potenz() {
        const [basis, warZahl] = primaer();
        if (istOp("^")) {
            pos++;
            const [exp] = unaer();
            return [(w) => Math.pow(basis(w), exp(w)), false];
        }
        return [basis, warZahl];
    }
    function primaer() {
        const t = blick();
        if (!t)
            throw "Ausdruck unvollständig.";
        if (t.art === "zahl") {
            pos++;
            const v = t.wert;
            return [() => v, true];
        }
        if (istOp("(")) {
            pos++;
            const innen = ausdruck();
            if (!istOp(")"))
                throw "Schließende Klammer „)“ fehlt.";
            pos++;
            return [innen, false];
        }
        if (t.art === "name") {
            pos++;
            const name = t.wert;
            const fn = FUNKTIONEN.get(name);
            if (fn) {
                if (!istOp("("))
                    throw `Nach „${name}“ fehlt „(“.`;
                pos++;
                const arg = ausdruck();
                if (!istOp(")"))
                    throw "Schließende Klammer „)“ fehlt.";
                pos++;
                return [(w) => fn(arg(w)), false];
            }
            if (istOp("(")) {
                throw erlaubt.has(name) || KONSTANTEN.has(name)
                    ? `„${name}“ ist keine Funktion.`
                    : `Unbekannter Name „${name}“.`;
            }
            if (erlaubt.has(name)) {
                return [(w) => (Object.hasOwn(w, name) ? w[name] : Number.NaN), false];
            }
            const konst = KONSTANTEN.get(name);
            if (konst !== undefined)
                return [() => konst, false];
            throw `Unbekannter Name „${name}“.`;
        }
        if (istOp(")"))
            throw "Unerwartete schließende Klammer „)“.";
        throw `Unerwartetes Zeichen „${t.wert}“.`;
    }
    try {
        const ergebnis = ausdruck();
        const rest = blick();
        if (rest) {
            return `Unerwartetes „${rest.wert}“.`;
        }
        return ergebnis;
    }
    catch (e) {
        return typeof e === "string" ? e : "Ungültiger Ausdruck.";
    }
}
