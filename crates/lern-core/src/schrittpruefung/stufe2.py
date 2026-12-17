# Level-2 step checker (#2347): reads {"schritte": [...]} on stdin, writes one JSON verdict on stdout.
# Run by schrittpruefung/stufe2.rs as `python3 -I -c <this>`; the Rust side already sanitised the input.
import json
import keyword
import re
import sys

try:
    import resource

    resource.setrlimit(resource.RLIMIT_AS, (2 << 30, 2 << 30))
    resource.setrlimit(resource.RLIMIT_CPU, (5, 5))
except Exception:  # no `resource` on Windows; the Rust timeout still applies
    pass


def antwort(**d):
    sys.stdout.write(json.dumps(d))
    sys.exit(0)


try:
    import sympy as sp
    from sympy.parsing.sympy_parser import (
        convert_xor,
        implicit_multiplication,
        parse_expr,
        standard_transformations,
    )
except ImportError:
    antwort(urteil="nicht_verfuegbar", grund="SymPy ist nicht installiert.")

TRANSFORMATIONEN = standard_transformations + (implicit_multiplication, convert_xor)
# Positive list; every other name becomes a plain Symbol. `E`/`I` stay symbols (energy, current).
ERLAUBT = {
    "__builtins__": {},
    **{n: getattr(sp, n) for n in ("Symbol", "Integer", "Float", "Rational", "Function", "pi", "oo")},
    **{n: getattr(sp, n) for n in ("sin", "cos", "tan", "asin", "acos", "atan", "sinh", "cosh", "tanh")},
    **{n: getattr(sp, n) for n in ("exp", "log", "sqrt", "Abs", "factorial")},
    # Unevaluated, so an indefinite integral stays recognisable until the comparison.
    "diff": sp.Derivative,
    "integrate": sp.Integral,
    "limit": sp.Limit,
    "series": lambda e, x, x0=0, n=6: sp.series(e, x, x0, n).removeO(),
}
KALKUEL = re.compile(r"\b(diff|integrate|limit|series)\s*\(")
NAME = re.compile(r"[A-Za-z_][A-Za-z0-9_]*")


def lies(text):
    if "__" in text or re.search(r"\.\s*[A-Za-z_]", text):
        raise ValueError(text)
    if any(keyword.iskeyword(n) for n in NAME.findall(text)):
        raise ValueError(text)
    return parse_expr(text, global_dict=dict(ERLAUBT), local_dict={}, transformations=TRANSFORMATIONEN)


def ungleich_an_testpunkten(d):
    """True if `d` is clearly nonzero at some deterministic rational point."""
    sym = sorted(d.free_symbols, key=str)
    for k in range(5):
        punkt = {s: sp.Rational(3 + 2 * k + j, 7 + j) for j, s in enumerate(sym)}
        try:
            w = complex(d.subs(punkt).evalf())
        except (TypeError, ValueError):
            continue
        if w == w and abs(w) != float("inf") and abs(w) > 1e-9:
            return True
    return False


def gleich(a, b):
    """True / False / None (undecided). Indefinite integrals are equal up to a constant."""
    unbestimmt = [g[0] for e in (a, b) for i in e.atoms(sp.Integral) for g in i.limits if len(g) == 1]
    d = (a - b).doit()
    ziele = [sp.diff(d, v) for v in unbestimmt] or [d]
    if all(sp.simplify(z) == 0 for z in ziele):
        return True
    return False if any(ungleich_an_testpunkten(z) for z in ziele) else None


def naeherung(a, b):
    """`a ≈ b`: all symbols are small; a - b must vanish up to the highest order kept in b."""
    sym = a.free_symbols | b.free_symbols
    if not sym:
        return gleich(a, b)
    # shortcut: expands around 0 in every symbol at once, extend once a step names its small quantity.
    t = sp.Dummy("t")
    at, bt = (sp.expand(e.doit().subs({s: t * s for s in sym}, simultaneous=True)) for e in (a, b))
    if not bt.is_polynomial(t):
        return None
    n = max(sp.degree(bt, t), 0) + 1 if bt != 0 else 1
    return sp.simplify(sp.series(at - bt, t, 0, n).removeO()) == 0


def pruefe(schritte):
    vorher = None  # (lhs or None, value) of the last step
    for i, roh in enumerate(schritte):
        roh = roh.strip()
        if not roh:
            continue
        try:
            if roh[0] in "=≈":
                links, op, rechts = None, roh[0], lies(roh[1:])
            else:
                teile = re.split("(=|≈)", roh)
                if len(teile) == 1:
                    links, op, rechts = None, "=", lies(roh)
                elif len(teile) == 3:
                    links, op, rechts = lies(teile[0]), teile[1], lies(teile[2])
                else:
                    return dict(urteil="unbekannt", grund=f"Schritt {i}: mehr als ein Gleichheitszeichen.")
            vergleiche = naeherung if op == "≈" else gleich
            gleiche_seite = (
                vorher is not None and links is not None and vorher[0] is not None
                and sp.simplify(links - vorher[0]) == 0
            )
            # A step is a claim on its own (diff, limit, ≈, numbers) unless its lhs is just the target variable.
            eigen = links is not None and (
                KALKUEL.search(teile[0])
                or ((op == "≈" or not (links - rechts).free_symbols)
                    and (not links.is_Symbol or links in rechts.free_symbols))
            )
            if gleiche_seite:
                u = vergleiche(vorher[1], rechts)
            elif eigen:
                u = vergleiche(links, rechts)
            elif vorher is None:
                u = True
            elif links is None or vorher[0] is None:
                u = vergleiche(vorher[1], rechts)
            else:
                u = None
        except Exception:
            return dict(urteil="unbekannt", grund=f"Schritt {i} ist für Stufe 2 nicht lesbar.")
        if u is False:
            return dict(urteil="falsch", schritt_index=i)
        if u is None:
            return dict(urteil="unbekannt", grund=f"Schritt {i} ließ sich nicht entscheiden.")
        vorher = (links if links is not None else (vorher[0] if vorher else None), rechts)
    return dict(urteil="korrekt")


antwort(**pruefe(json.load(sys.stdin)["schritte"]))
