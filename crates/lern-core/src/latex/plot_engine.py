#!/usr/bin/env python3
"""Deterministic physics plotting engine for Brainfog (Karte 3566 & 3564).

Strictly declarative: processes a validated `.plot.json` specification without any
dynamic code execution (`eval`/`exec`/`compile` are never used), imports tolerant
lab CSV/TSV/TXT/XLSX exports, evaluates declarative formula DAGs via a strict AST
whitelist with Pint dimensional checking and covariance / Type-A/B propagation,
runs physical fits (ODR when dx is present, curve_fit with absolute_sigma=True
for dy), formats values per DIN 1333 for siunitx, and verifies plotted Matplotlib
arrays against raw data before saving.
"""

from __future__ import annotations

import argparse
import ast
import csv
import hashlib
import json
import math
import os
import re
import sys
import tempfile
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path
from typing import Any

ERLAUBTE_TEMPLATES = {
    "xy_fit",
    "histogramm",
    "spektrum_peaks",
    "mehrfach_vergleich",
    "log_bode",
}

ERLAUBTE_FIT_MODELLE = {
    "linear",
    "quadratisch",
    "exponentiell",
    "potenz",
    "gauss",
    "lorentz",
}

ERLAUBTE_FUNKTIONEN = {
    "sin",
    "cos",
    "tan",
    "exp",
    "log",
    "log10",
    "sqrt",
    "abs",
}

ERLAUBTE_KONSTANTEN = {
    "pi": math.pi,
    "e": math.e,
}

OFFSET_EINHEITEN = {"degC", "degF", "celsius", "fahrenheit", "°C", "°F"}
WINKEL_EINHEITEN = {"deg", "rad", "degree", "radian", "degrees", "radians", "°"}
MAKRO_RE = re.compile(r"^[A-Za-z]+$")
PLOT_NAME_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$")
EINHEIT_RE = re.compile(r"^[A-Za-z0-9^*/._\- ()]*$")
IDENT_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")
REF_RE = re.compile(r"@([A-Za-z_][A-Za-z0-9_]*)\.([A-Za-z_][A-Za-z0-9_]*)")
CELL_REF_RE = re.compile(r"^([A-Za-z]+)")

MAX_METADATEN_ZEILEN = 30
MAX_XLSX_XML_BYTES = 32 * 1024 * 1024
MAX_XLSX_GESAMT_BYTES = 50 * 1024 * 1024
MAX_XLSX_EINTRAEGE = 256
MAX_XLSX_SPALTEN = 1024
VORSCHAU_ZEILEN = 8
MAX_FORMEL_LAENGE = 512
MAX_AST_TIEFE = 32
MAX_AST_KNOTEN = 128
MAX_EXPONENT = 100.0

DEFEKT_TOKENS = {
    "nan",
    "inf",
    "-inf",
    "+inf",
    "ovl",
    "overload",
    "---",
    "--",
    "#n/a",
    "#value!",
    "#div/0!",
    "#ref!",
    "#name?",
    "err",
    "error",
    "null",
    "none",
}

BEKANNTE_EINHEIT_TOKENS = {
    "s", "ms", "us", "µs", "μs", "ns", "min", "h",
    "m", "cm", "mm", "um", "µm", "μm", "nm", "km",
    "g", "kg", "mg", "ug", "µg",
    "v", "mv", "uv", "µv", "μv", "kv",
    "a", "ma", "ua", "µa", "μa", "ka",
    "hz", "khz", "mhz", "ghz",
    "ohm", "kohm", "mohm", "ω", "kω", "mω",
    "k", "degc", "°c", "c", "f", "mf", "uf", "µf", "μf", "nf", "pf",
    "w", "mw", "kw", "j", "kj", "ev", "kev", "mev",
    "n", "kn", "pa", "hpa", "kpa", "bar", "mbar",
    "t", "mt", "ut", "µt", "rad", "deg", "°", "1", "-", "%", "db", "a.u.",
}


class PlotFehler(ValueError):
    """Structured validation or anti-cheat error."""


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def pruefe_ausgabe_pfad_sicher(projekt_root: Path, ziel: Path) -> None:
    """Rejects symlinks on output directories/files and verifies canonical containment."""
    root_canon = projekt_root.resolve()
    try:
        rel = ziel.relative_to(projekt_root)
    except ValueError:
        try:
            rel = ziel.relative_to(root_canon)
        except ValueError as exc:
            raise PlotFehler(f"Ausgabepfad liegt außerhalb des Projekts: {ziel}") from exc

    aktuell = root_canon
    for teil in rel.parts:
        aktuell = aktuell / teil
        if aktuell.is_symlink():
            raise PlotFehler(f"Symlink-Schutz: Ausgabepfad darf keinen Symlink enthalten: {aktuell}")
        if aktuell.exists():
            kanon = aktuell.resolve()
            if not kanon.is_relative_to(root_canon):
                raise PlotFehler(f"Ausgabepfad liegt außerhalb des Projekts: {aktuell}")


def schreibe_atomar(ziel: Path, data: bytes, projekt_root: Path | None = None) -> None:
    if projekt_root is not None:
        pruefe_ausgabe_pfad_sicher(projekt_root, ziel)
    if ziel.parent.is_symlink() or ziel.is_symlink():
        raise PlotFehler(f"Symlink-Schutz: Zielpfad darf kein Symlink sein: {ziel}")
    ziel.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=".tmp-plot-", dir=str(ziel.parent))
    try:
        with os.fdopen(fd, "wb") as handle:
            handle.write(data)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(tmp_name, ziel)
    except Exception:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass
        raise


def formatiere_din1333_kern(wert: float, unsicherheit: float) -> str:
    """Formats value + uncertainty per DIN 1333 / PDG for siunitx (without \\num{})."""
    if not (math.isfinite(wert) and math.isfinite(unsicherheit)):
        raise PlotFehler("Wert und Unsicherheit müssen endlich sein.")
    if unsicherheit <= 0.0:
        raise PlotFehler("Unsicherheit muss strikt positiv sein.")

    exp_u = math.floor(math.log10(unsicherheit))
    scale_u = 10.0**exp_u
    if not math.isfinite(scale_u) or scale_u == 0.0:
        raise PlotFehler("Unsicherheit liegt außerhalb des darstellbaren Gleitkommabereichs.")
    mant_u = unsicherheit / scale_u
    # DIN 1333: 2 significant digits when leading digit is 1 or 2, else 1.
    sig = 2 if mant_u < 3.0 - 1e-12 else 1
    step_exp = exp_u - (sig - 1)
    scale = 10.0**step_exp
    if not math.isfinite(scale) or scale == 0.0:
        raise PlotFehler("Unsicherheit liegt außerhalb des darstellbaren Gleitkommabereichs.")
    # Round uncertainty UP per DIN 1333, with tiny epsilon against binary FP overshoot.
    u_int = math.ceil(unsicherheit / scale - 1e-12)
    if sig == 1 and u_int >= 10:
        exp_u += 1
        sig = 2
        step_exp = exp_u - 1
        scale = 10.0**step_exp
        if not math.isfinite(scale) or scale == 0.0:
            raise PlotFehler("Unsicherheit liegt außerhalb des darstellbaren Gleitkommabereichs.")
        u_int = math.ceil(unsicherheit / scale - 1e-12)
    elif sig == 2 and u_int >= 100:
        step_exp += 1
        scale = 10.0**step_exp
        if not math.isfinite(scale) or scale == 0.0:
            raise PlotFehler("Unsicherheit liegt außerhalb des darstellbaren Gleitkommabereichs.")
        u_int = math.ceil(unsicherheit / scale - 1e-12)

    # Half-away-from-zero rounding for deterministic agreement with Rust `f64::round`.
    scaled_v = wert / scale
    if not math.isfinite(scaled_v) or abs(scaled_v) > 1e15:
        raise PlotFehler(
            "Verhältnis von Wert zu Unsicherheit überschreitet die 15-stellige Präzisionsgrenze."
        )
    if scaled_v >= 0.0:
        v_int = int(math.floor(scaled_v + 0.5))
    else:
        v_int = -int(math.floor(-scaled_v + 0.5))

    neg = v_int < 0
    v_abs = abs(v_int)
    if v_abs == 0:
        neg = False
        exp_v = exp_u
    else:
        exp_v = math.floor(math.log10(v_abs * scale))

    nutze_sci = exp_v <= -3 or exp_v >= 4 or step_exp >= 2
    vorzeichen = "-" if neg else ""

    if nutze_sci:
        dec = exp_v - step_exp
        if dec < 0:
            # Uncertainty larger than value magnitude: align exponent to step_exp.
            exp_v = step_exp
            dec = 0
        if dec == 0:
            v_str = str(v_abs)
        else:
            s = str(v_abs).rjust(dec + 1, "0")
            v_str = f"{s[:-dec]}.{s[-dec:]}"
        return f"{vorzeichen}{v_str}({u_int})e{exp_v}"

    if step_exp < 0:
        dec = -step_exp
        s = str(v_abs).rjust(dec + 1, "0")
        v_str = f"{s[:-dec]}.{s[-dec:]}"
        return f"{vorzeichen}{v_str}({u_int})"

    faktor = 10**step_exp
    return f"{vorzeichen}{v_abs * faktor}({u_int * faktor})"


def formatiere_din1333_siunitx(wert: float, unsicherheit: float) -> str:
    return f"\\num{{{formatiere_din1333_kern(wert, unsicherheit)}}}"


def pruefe_plot_name(name: str) -> str:
    if not isinstance(name, str) or any(c in name for c in ("\n", "\r", "\0")):
        raise PlotFehler(f"Ungültiger Plot-Name: {name!r}")
    sauber = name.strip()
    if ".." in sauber or not PLOT_NAME_RE.match(sauber):
        raise PlotFehler(f"Ungültiger Plot-Name: {name!r}")
    return sauber


def pruefe_einheit_sicher(einheit: str, feld: str = "einheit") -> str:
    if not isinstance(einheit, str) or any(c in einheit for c in ("\n", "\r", "\0")):
        raise PlotFehler(f"`{feld}` enthält unzulässige Steuerzeichen: {einheit!r}")
    sauber = einheit.strip()
    if len(sauber) > 80 or not EINHEIT_RE.match(sauber):
        raise PlotFehler(f"`{feld}` enthält unzulässige Zeichen für `siunitx`: {einheit!r}")
    return sauber


def generiere_werte_tex(spec_name: str, werte: list[dict[str, Any]], sha256_hex: str) -> str:
    name = pruefe_plot_name(spec_name)
    if not isinstance(sha256_hex, str) or not sha256_hex.strip() or any(ord(c) < 32 for c in sha256_hex):
        raise PlotFehler("Ungültiger SHA-256-Fingerabdruck.")
    zeilen = [
        "% AUTOGENERATED — NICHT VON KI BEARBEITEN",
        f"% Plot: {name}",
        f"% SHA256: {sha256_hex.strip()}",
    ]
    for eintrag in werte:
        makro = str(eintrag["makro"]).strip()
        if not MAKRO_RE.match(makro):
            raise PlotFehler(f"Ungültiger LaTeX-Makroname: {makro!r}")
        kern = formatiere_din1333_kern(float(eintrag["wert"]), float(eintrag["unsicherheit"]))
        einheit = pruefe_einheit_sicher(str(eintrag.get("einheit", "")), "einheit")
        u_a = eintrag.get("u_a")
        u_b = eintrag.get("u_b")
        if u_a is not None and u_b is not None:
            ua_f = float(u_a)
            ub_f = float(u_b)
            uc_f = float(eintrag["unsicherheit"])
            if not (math.isfinite(ua_f) and math.isfinite(ub_f) and math.isfinite(uc_f)):
                raise PlotFehler(f"Nicht-endliche Typ-A/B-Unsicherheit für `{makro}`.")
            zeilen.append(f"% {makro}: u_A={ua_f:.4g}, u_B={ub_f:.4g}, u_c={uc_f:.4g}")
        if einheit:
            zeilen.append(f"\\newcommand{{\\{makro}}}{{\\SI{{{kern}}}{{{einheit}}}}}")
        else:
            zeilen.append(f"\\newcommand{{\\{makro}}}{{\\num{{{kern}}}}}")
    return "\n".join(zeilen) + "\n"


def pruefe_rohdatei_pfad(rohdatei: str) -> str:
    if not isinstance(rohdatei, str) or not rohdatei.strip():
        raise PlotFehler("`rohdatei` darf nicht leer sein.")
    if "\0" in rohdatei or "\\" in rohdatei:
        raise PlotFehler(f"Ungültiger Rohdatei-Pfad: {rohdatei!r}")
    norm = rohdatei.strip()
    if norm.startswith("/"):
        raise PlotFehler(f"Absolute Rohdatei-Pfade sind verboten: {rohdatei!r}")
    segmente = norm.split("/")
    if any(s in ("", ".", "..") or s.startswith(".") for s in segmente):
        raise PlotFehler(f"Unzulässiges Pfadsegment in `rohdatei`: {rohdatei!r}")
    if len(segmente) < 2 or segmente[0].lower() != "daten":
        raise PlotFehler(f"`rohdatei` muss unter `daten/` liegen: {rohdatei!r}")
    return "/".join(segmente)


def _validiere_import_optionen(opt: Any) -> None:
    if opt is None:
        return
    if not isinstance(opt, dict):
        raise PlotFehler("`import` muss ein JSON-Objekt sein.")
    dez = opt.get("dezimal")
    if dez is not None and dez not in (".", ","):
        raise PlotFehler(f"`import.dezimal` muss `.` oder `,` sein (bekam {dez!r}).")
    skip = opt.get("ueberspringe_zeilen")
    if skip is not None and (not isinstance(skip, int) or isinstance(skip, bool) or skip < 0 or skip > 200):
        raise PlotFehler(f"`import.ueberspringe_zeilen` ungültig: {skip!r}")
    blatt = opt.get("blatt")
    if blatt is not None and (not isinstance(blatt, str) or not blatt.strip() or any(c in blatt for c in ("\n", "\r", "\0"))):
        raise PlotFehler(f"`import.blatt` ungültig: {blatt!r}")


def validiere_spec_dict(spec: dict[str, Any]) -> None:
    if not isinstance(spec, dict):
        raise PlotFehler("Plot-Spec muss ein JSON-Objekt sein.")
    if spec.get("name") is not None:
        pruefe_plot_name(spec["name"])
    template = spec.get("template")
    if template not in ERLAUBTE_TEMPLATES:
        raise PlotFehler(f"Unbekanntes Plot-Template: {template!r}")
    pruefe_rohdatei_pfad(spec.get("rohdatei", ""))
    pruefe_einheit_sicher(str(spec.get("x_einheit", "")), "x_einheit")
    pruefe_einheit_sicher(str(spec.get("y_einheit", "")), "y_einheit")
    _validiere_import_optionen(spec.get("import"))

    spalten = spec.get("spalten")
    if not isinstance(spalten, dict) or not str(spalten.get("x", "")).strip():
        raise PlotFehler("`spalten.x` darf nicht leer sein.")
    if template != "histogramm" and not str(spalten.get("y") or "").strip():
        raise PlotFehler(f"`spalten.y` ist für Template `{template}` erforderlich.")

    fit = spec.get("fit")
    if fit is not None and fit not in ERLAUBTE_FIT_MODELLE:
        raise PlotFehler(f"Unzulässiges Fit-Modell (nur deklarative Modelle erlaubt): {fit!r}")

    excluded = spec.get("excluded_points") or []
    if not isinstance(excluded, list):
        raise PlotFehler("`excluded_points` muss eine Liste sein.")
    gesehen: set[int] = set()
    for eintrag in excluded:
        if not isinstance(eintrag, dict):
            raise PlotFehler("Eintrag in `excluded_points` muss ein Objekt sein.")
        idx = eintrag.get("index")
        grund = eintrag.get("grund")
        if not isinstance(idx, int) or isinstance(idx, bool) or idx < 0:
            raise PlotFehler(f"Ungültiger Ausschluss-Index: {idx!r}")
        if not isinstance(grund, str) or not grund.strip():
            raise PlotFehler(
                f"Ausgeschlossener Datenpunkt {idx} erfordert eine nicht-leere Begründung (`grund`)."
            )
        if idx in gesehen:
            raise PlotFehler(f"Doppelter Ausschluss-Index: {idx}")
        gesehen.add(idx)

    for feld in ("xlim", "ylim"):
        grenze = spec.get(feld)
        if grenze is not None:
            if (
                not isinstance(grenze, list)
                or len(grenze) != 2
                or not all(isinstance(v, (int, float)) and math.isfinite(v) for v in grenze)
                or grenze[0] >= grenze[1]
            ):
                raise PlotFehler(f"Ungültige Achsengrenze `{feld}`: {grenze!r}")

    praefix = spec.get("makro_praefix")
    if praefix is not None and not MAKRO_RE.match(str(praefix)):
        raise PlotFehler(f"`makro_praefix` darf nur ASCII-Buchstaben enthalten: {praefix!r}")

    for serie in spec.get("weitere_serien") or []:
        if not isinstance(serie, dict):
            raise PlotFehler("Eintrag in `weitere_serien` muss ein Objekt sein.")
        pruefe_rohdatei_pfad(serie.get("rohdatei", ""))
        if serie.get("x_einheit") is not None:
            pruefe_einheit_sicher(str(serie["x_einheit"]), "weitere_serien.x_einheit")
        if serie.get("y_einheit") is not None:
            pruefe_einheit_sicher(str(serie["y_einheit"]), "weitere_serien.y_einheit")

    # Declarative DAG fields (Karte 3564)
    derived = spec.get("derived") or []
    if not isinstance(derived, list):
        raise PlotFehler("`derived` muss eine Liste sein.")
    derived_namen: set[str] = set()
    for eintrag in derived:
        if not isinstance(eintrag, dict):
            raise PlotFehler("Eintrag in `derived` muss ein Objekt sein.")
        dname = str(eintrag.get("name", "")).strip()
        if not IDENT_RE.match(dname) or dname in ERLAUBTE_FUNKTIONEN or dname in ERLAUBTE_KONSTANTEN:
            raise PlotFehler(f"Ungültiger Name in `derived`: {dname!r}")
        if dname in derived_namen:
            raise PlotFehler(f"Doppelter Spaltenname in `derived`: {dname!r}")
        derived_namen.add(dname)
        ausdruck = eintrag.get("ausdruck")
        if not isinstance(ausdruck, str) or not ausdruck.strip():
            raise PlotFehler(f"`derived[{dname}].ausdruck` darf nicht leer sein.")
        if eintrag.get("einheit") is not None:
            pruefe_einheit_sicher(str(eintrag["einheit"]), f"derived.{dname}.einheit")

    type_b = spec.get("type_b") or []
    if not isinstance(type_b, list):
        raise PlotFehler("`type_b` muss eine Liste sein.")
    for eintrag in type_b:
        if not isinstance(eintrag, dict):
            raise PlotFehler("Eintrag in `type_b` muss ein Objekt sein.")
        sp = str(eintrag.get("spalte", "")).strip()
        gr = str(eintrag.get("grund", "")).strip()
        if not sp:
            raise PlotFehler("`type_b.spalte` darf nicht leer sein.")
        if not gr:
            raise PlotFehler(f"`type_b` für Spalte `{sp}` erfordert eine nicht-leere Begründung (`grund`).")
        rel = eintrag.get("relativ")
        abs_v = eintrag.get("absolut")
        hat_pos = False
        for key, val in (("relativ", rel), ("absolut", abs_v)):
            if val is not None:
                if not isinstance(val, (int, float)) or isinstance(val, bool) or not math.isfinite(val) or val < 0:
                    raise PlotFehler(f"`type_b.{key}` für `{sp}` muss endlich und >= 0 sein: {val!r}")
                if val > 0:
                    hat_pos = True
        if not hat_pos:
            raise PlotFehler(f"`type_b` für `{sp}` benötigt mindestens ein positives `relativ` oder `absolut`.")
        if eintrag.get("einheit") is not None:
            pruefe_einheit_sicher(str(eintrag["einheit"]), f"type_b.{sp}.einheit")

    vorlaeufer = spec.get("vorlaeufer_fits") or []
    if not isinstance(vorlaeufer, list):
        raise PlotFehler("`vorlaeufer_fits` muss eine Liste sein.")
    vf_namen: set[str] = set()
    for vf in vorlaeufer:
        if not isinstance(vf, dict):
            raise PlotFehler("Eintrag in `vorlaeufer_fits` muss ein Objekt sein.")
        vname = str(vf.get("name", "")).strip()
        if not IDENT_RE.match(vname):
            raise PlotFehler(f"Ungültiger Name in `vorlaeufer_fits`: {vname!r}")
        if vname in vf_namen:
            raise PlotFehler(f"Doppelter Name in `vorlaeufer_fits`: {vname!r}")
        vf_namen.add(vname)
        pruefe_rohdatei_pfad(vf.get("rohdatei", ""))
        _validiere_import_optionen(vf.get("import"))
        vsp = vf.get("spalten")
        if not isinstance(vsp, dict) or not str(vsp.get("x", "")).strip() or not str(vsp.get("y") or "").strip():
            raise PlotFehler(f"`vorlaeufer_fits[{vname}]` benötigt `spalten.x` und `spalten.y`.")
        vmod = vf.get("modell")
        if vmod not in ERLAUBTE_FIT_MODELLE:
            raise PlotFehler(f"Unzulässiges Fit-Modell in `vorlaeufer_fits[{vname}]`: {vmod!r}")
        if vf.get("x_einheit") is not None:
            pruefe_einheit_sicher(str(vf["x_einheit"]), f"vorlaeufer_fits.{vname}.x_einheit")
        if vf.get("y_einheit") is not None:
            pruefe_einheit_sicher(str(vf["y_einheit"]), f"vorlaeufer_fits.{vname}.y_einheit")


# ---------------------------------------------------------------------------
# Units & Dimensionality Gate (Pint + pure-Python fallback)
# ---------------------------------------------------------------------------

def _normiere_einheit_token(einheit: str) -> str:
    s = (einheit or "").strip()
    if s.startswith("[") and s.endswith("]"):
        s = s[1:-1].strip()
    elif s.startswith("(") and s.endswith(")"):
        s = s[1:-1].strip()
    s = s.replace("°C", "degC").replace("°F", "degF").replace("µ", "u").replace("μ", "u")
    if s == "°":
        s = "deg"
    return s


def pruefe_einheit_ausdruck(einheit: str, ureg: Any = None) -> None:
    """Validates a single unit string with Pint (rejects incompatible sums like `m + s`)."""
    e = _normiere_einheit_token(einheit)
    if not e or e in ("1", "dimensionless", "-"):
        return
    if "+" in e:
        teile = [t.strip() for t in e.split("+")]
        if any(not t for t in teile):
            raise PlotFehler(f"Ungültiger Einheiten-Ausdruck: {e!r}")
        basis = teile[0]
        for t in teile[1:]:
            pruefe_einheiten_kompatibel(basis, t, ureg=ureg)
        return
    if ureg is not None:
        try:
            ureg.parse_units(e)
        except Exception as exc:
            raise PlotFehler(f"Unbekannte oder ungültige Einheit {e!r}: {exc}") from exc


def pruefe_einheiten_kompatibel(einheit_a: str, einheit_b: str, ureg: Any = None) -> None:
    """Checks dimensional compatibility via Pint, handling degC/delta_degC and deg/rad."""
    a = _normiere_einheit_token(einheit_a)
    b = _normiere_einheit_token(einheit_b)
    if not a and not b:
        return
    if a in ("1", "dimensionless", "-"):
        a = ""
    if b in ("1", "dimensionless", "-"):
        b = ""
    if bool(a) != bool(b):
        raise PlotFehler(f"Inkompatible Einheiten: {einheit_a!r} vs. {einheit_b!r}")
    if a == b:
        if ureg is not None:
            pruefe_einheit_ausdruck(a, ureg=ureg)
        return

    # Explicit offset-temperature guard: degC (absolute) != delta_degC (difference).
    if (a in OFFSET_EINHEITEN and b.startswith("delta_")) or (
        b in OFFSET_EINHEITEN and a.startswith("delta_")
    ):
        raise PlotFehler(
            f"Temperaturskala und Temperaturdifferenz dürfen nicht vermischt werden: {a!r} vs. {b!r}"
        )

    if ureg is None:
        # Minimal fallback for pure-Python unit tests without Pint installed.
        if a in WINKEL_EINHEITEN and b in WINKEL_EINHEITEN:
            return
        if {a, b} == {"delta_degC", "K"}:
            return
        da = _parse_dim_fallback(a)
        db = _parse_dim_fallback(b)
        if da.offset == db.offset and da.exp == db.exp:
            return
        raise PlotFehler(f"Inkompatible Einheiten: {einheit_a!r} vs. {einheit_b!r}")

    try:
        qa = ureg.Quantity(1.0, a)
        qb = ureg.Quantity(1.0, b)
        if not qa.is_compatible_with(qb):
            raise PlotFehler(f"Inkompatible Einheiten: {einheit_a!r} vs. {einheit_b!r}")
    except PlotFehler:
        raise
    except Exception as exc:
        raise PlotFehler(f"Einheitenprüfung fehlgeschlagen ({einheit_a!r} vs. {einheit_b!r}): {exc}") from exc


class _Dim:
    """Compact dimensional algebra fallback used when Pint is not installed."""

    _BASIS_MAP: dict[str, tuple[dict[str, float], float]] = {
        "m": ({"L": 1.0}, 1.0), "cm": ({"L": 1.0}, 1e-2), "mm": ({"L": 1.0}, 1e-3),
        "um": ({"L": 1.0}, 1e-6), "nm": ({"L": 1.0}, 1e-9), "km": ({"L": 1.0}, 1e3),
        "s": ({"T": 1.0}, 1.0), "ms": ({"T": 1.0}, 1e-3), "us": ({"T": 1.0}, 1e-6),
        "ns": ({"T": 1.0}, 1e-9), "min": ({"T": 1.0}, 60.0), "h": ({"T": 1.0}, 3600.0),
        "kg": ({"M": 1.0}, 1.0), "g": ({"M": 1.0}, 1e-3), "mg": ({"M": 1.0}, 1e-6),
        "K": ({"Th": 1.0}, 1.0), "delta_degC": ({"Th": 1.0}, 1.0), "delta_degF": ({"Th": 1.0}, 5.0 / 9.0),
        "A": ({"I": 1.0}, 1.0), "mA": ({"I": 1.0}, 1e-3), "uA": ({"I": 1.0}, 1e-6),
        "V": ({"M": 1.0, "L": 2.0, "T": -3.0, "I": -1.0}, 1.0),
        "mV": ({"M": 1.0, "L": 2.0, "T": -3.0, "I": -1.0}, 1e-3),
        "kV": ({"M": 1.0, "L": 2.0, "T": -3.0, "I": -1.0}, 1e3),
        "Hz": ({"T": -1.0}, 1.0), "kHz": ({"T": -1.0}, 1e3), "MHz": ({"T": -1.0}, 1e6), "GHz": ({"T": -1.0}, 1e9),
        "N": ({"M": 1.0, "L": 1.0, "T": -2.0}, 1.0),
        "J": ({"M": 1.0, "L": 2.0, "T": -2.0}, 1.0),
        "W": ({"M": 1.0, "L": 2.0, "T": -3.0}, 1.0),
        "Ohm": ({"M": 1.0, "L": 2.0, "T": -3.0, "I": -2.0}, 1.0),
        "rad": ({"Ang": 1.0}, 1.0), "radian": ({"Ang": 1.0}, 1.0), "radians": ({"Ang": 1.0}, 1.0),
        "deg": ({"Ang": 1.0}, math.pi / 180.0), "degree": ({"Ang": 1.0}, math.pi / 180.0),
        "degrees": ({"Ang": 1.0}, math.pi / 180.0),
    }

    def __init__(
        self,
        exp: dict[str, float],
        offset: str | None = None,
        name: str = "",
        faktor: float = 1.0,
        bekannt: bool = True,
    ) -> None:
        self.exp = {k: v for k, v in exp.items() if abs(v) > 1e-12}
        self.offset = offset
        self.name = name
        self.faktor = faktor
        self.bekannt = bekannt

    def ist_dimensionslos(self) -> bool:
        return self.offset is None and not self.exp

    def ist_winkel(self) -> bool:
        return self.offset is None and self.exp == {"Ang": 1.0}

    def als_einheit_str(self) -> str:
        if self.offset:
            return self.offset
        if self.name:
            return self.name
        if not self.exp:
            return ""
        if self.exp == {"Th": 1.0}:
            return "K"
        if self.exp == {"Th": -1.0}:
            return "1/K"
        sym = {"L": "m", "T": "s", "M": "kg", "Th": "K", "I": "A", "Ang": "rad"}
        teile = []
        for k, v in sorted(self.exp.items()):
            s = sym.get(k, k)
            if abs(v - 1.0) < 1e-12:
                teile.append(s)
            elif abs(v - round(v)) < 1e-12:
                teile.append(f"{s}^{int(round(v))}")
            else:
                teile.append(f"{s}^{v:g}")
        return "*".join(teile)


def _parse_dim_fallback(einheit: str) -> _Dim:
    s = _normiere_einheit_token(einheit)
    if not s or s in ("1", "dimensionless", "-"):
        return _Dim({})
    if s in ("degC", "celsius"):
        return _Dim({"Th": 1.0}, offset="degC", name="degC")
    if s in ("degF", "fahrenheit"):
        return _Dim({"Th": 1.0}, offset="degF", name="degF")
    if s in _Dim._BASIS_MAP:
        b_exp, b_fak = _Dim._BASIS_MAP[s]
        return _Dim(dict(b_exp), name=s, faktor=b_fak, bekannt=True)

    # Parse simple products/quotients/powers like `m/s^2` or `1/K`.
    exp: dict[str, float] = {}
    faktor = 1.0
    bekannt = True
    sign = 1.0
    tokens = re.split(r"([*/])", s)
    for tok in tokens:
        tok = tok.strip()
        if not tok:
            continue
        if tok == "*":
            sign = 1.0
            continue
        if tok == "/":
            sign = -1.0
            continue
        if tok == "1":
            continue
        if "^" in tok:
            base, p_str = tok.split("^", 1)
            power = float(p_str)
        else:
            base, power = tok, 1.0
        base = base.strip()
        if base in _Dim._BASIS_MAP:
            b_exp, b_fak = _Dim._BASIS_MAP[base]
            for k, v in b_exp.items():
                exp[k] = exp.get(k, 0.0) + sign * power * v
            faktor *= b_fak ** (sign * power)
        else:
            exp[base] = exp.get(base, 0.0) + sign * power
            bekannt = False
    return _Dim(exp, name=s, faktor=faktor, bekannt=bekannt)


# ---------------------------------------------------------------------------
# Tolerant Lab Importer (CSV, TSV, TXT, XLSX) & 8-Row Preview
# ---------------------------------------------------------------------------

def _dekodiere_text(raw: bytes) -> tuple[str, str]:
    if raw.startswith(b"\xef\xbb\xbf"):
        try:
            return raw[3:].decode("utf-8"), "utf-8"
        except UnicodeDecodeError:
            return raw[3:].decode("latin-1"), "latin-1"
    try:
        return raw.decode("utf-8"), "utf-8"
    except UnicodeDecodeError:
        return raw.decode("latin-1"), "latin-1"


def _spalten_buchstaben_zu_index(ref: str) -> int:
    m = CELL_REF_RE.match(ref)
    if not m:
        return 0
    idx = 0
    for ch in m.group(1).upper():
        idx = idx * 26 + (ord(ch) - ord("A") + 1)
        if idx > MAX_XLSX_SPALTEN:
            raise PlotFehler(
                f"XLSX-Spaltenreferenz `{ref}` überschreitet das Limit ({MAX_XLSX_SPALTEN} Spalten)."
            )
    return idx - 1


def _pruefe_xlsx_zip_grenzen(pfad: Path) -> None:
    """Enforces ZIP bomb & structure limits before openpyxl or stdlib XML parsing."""
    try:
        zf = zipfile.ZipFile(pfad, "r")
    except zipfile.BadZipFile as exc:
        raise PlotFehler(f"Ungültige XLSX-Datei {pfad.name!r}: {exc}") from exc
    with zf:
        infos = zf.infolist()
        if len(infos) > MAX_XLSX_EINTRAEGE:
            raise PlotFehler(
                f"XLSX-Archiv enthält zu viele Einträge ({len(infos)} > {MAX_XLSX_EINTRAEGE})."
            )
        gesamt = 0
        namen: set[str] = set()
        for info in infos:
            namen.add(info.filename)
            if info.file_size > MAX_XLSX_XML_BYTES:
                raise PlotFehler(
                    f"XLSX-Eintrag `{info.filename}` überschreitet das Größenlimit ({MAX_XLSX_XML_BYTES} Bytes)."
                )
            gesamt += info.file_size
            if gesamt > MAX_XLSX_GESAMT_BYTES:
                raise PlotFehler(
                    f"XLSX-Archiv überschreitet die zulässige Gesamtgröße ({MAX_XLSX_GESAMT_BYTES} Bytes)."
                )
        if "xl/workbook.xml" not in namen:
            raise PlotFehler(f"Ungültige XLSX-Datei {pfad.name!r}: `xl/workbook.xml` fehlt.")


def _lese_zip_xml_begrenzt(zf: zipfile.ZipFile, name: str) -> bytes:
    try:
        info = zf.getinfo(name)
    except KeyError as exc:
        raise PlotFehler(f"XLSX-Eintrag `{name}` fehlt im Archiv.") from exc
    if info.file_size > MAX_XLSX_XML_BYTES:
        raise PlotFehler(f"XLSX-Eintrag `{name}` überschreitet das Größenlimit ({MAX_XLSX_XML_BYTES} Bytes).")
    with zf.open(info, "r") as stream:
        data = stream.read(MAX_XLSX_XML_BYTES + 1)
    if len(data) > MAX_XLSX_XML_BYTES:
        raise PlotFehler(f"XLSX-Eintrag `{name}` überschreitet das Größenlimit.")
    upper = data[:4096].upper()
    if b"<!DOCTYPE" in upper or b"<!ENTITY" in upper:
        raise PlotFehler(f"XML-DTD/ENTITY in XLSX-Eintrag `{name}` ist aus Sicherheitsgründen verboten.")
    return data


def _lese_xlsx_matrix_stdlib(pfad: Path, blatt: str | None = None) -> tuple[list[str], str, list[list[str]]]:
    try:
        zf = zipfile.ZipFile(pfad, "r")
    except zipfile.BadZipFile as exc:
        raise PlotFehler(f"Ungültige XLSX-Datei {pfad.name!r}: {exc}") from exc

    with zf:
        wb_xml = _lese_zip_xml_begrenzt(zf, "xl/workbook.xml")
        wb_root = ET.fromstring(wb_xml)
        rels_map: dict[str, str] = {}
        if "xl/_rels/workbook.xml.rels" in zf.namelist():
            rels_root = ET.fromstring(_lese_zip_xml_begrenzt(zf, "xl/_rels/workbook.xml.rels"))
            for rel in rels_root:
                rid = rel.attrib.get("Id")
                target = rel.attrib.get("Target")
                if rid and target:
                    clean = target.lstrip("/")
                    if not clean.startswith("xl/"):
                        clean = f"xl/{clean}"
                    rels_map[rid] = clean

        sheets: list[tuple[str, str]] = []
        for elem in wb_root.iter():
            if elem.tag.endswith("}sheet") or elem.tag == "sheet":
                sname = elem.attrib.get("name", "")
                rid = None
                for k, v in elem.attrib.items():
                    if k.endswith("}id") or k == "r:id":
                        rid = v
                        break
                target = rels_map.get(rid or "", "")
                if sname and target:
                    sheets.append((sname, target))

        if not sheets:
            raise PlotFehler(f"XLSX-Datei {pfad.name!r} enthält keine Tabellenblätter.")

        blaetter = [s[0] for s in sheets]
        if blatt is not None:
            treffer = [s for s in sheets if s[0] == blatt]
            if not treffer:
                raise PlotFehler(f"Tabellenblatt {blatt!r} nicht gefunden (vorhanden: {blaetter}).")
            gewaehlt, target_path = treffer[0]
        else:
            gewaehlt, target_path = sheets[0]

        shared_strings: list[str] = []
        if "xl/sharedStrings.xml" in zf.namelist():
            ss_root = ET.fromstring(_lese_zip_xml_begrenzt(zf, "xl/sharedStrings.xml"))
            for si in ss_root:
                if si.tag.endswith("}si") or si.tag == "si":
                    teile = [t.text or "" for t in si.iter() if t.tag.endswith("}t") or t.tag == "t"]
                    shared_strings.append("".join(teile))

        if target_path not in zf.namelist():
            raise PlotFehler(f"Worksheet-XML `{target_path}` in {pfad.name!r} nicht gefunden.")

        ws_root = ET.fromstring(_lese_zip_xml_begrenzt(zf, target_path))
        zeilen: list[list[str]] = []
        for row_el in ws_root.iter():
            if not (row_el.tag.endswith("}row") or row_el.tag == "row"):
                continue
            row_cells: dict[int, str] = {}
            max_col = -1
            next_col = 0
            for c_el in row_el:
                if not (c_el.tag.endswith("}c") or c_el.tag == "c"):
                    continue
                ref = c_el.attrib.get("r", "")
                col_idx = _spalten_buchstaben_zu_index(ref) if ref else next_col
                if col_idx >= MAX_XLSX_SPALTEN:
                    raise PlotFehler(f"XLSX-Zeile überschreitet das Spaltenlimit ({MAX_XLSX_SPALTEN}).")
                next_col = col_idx + 1
                max_col = max(max_col, col_idx)
                ctype = c_el.attrib.get("t", "")
                val = ""
                if ctype == "inlineStr":
                    teile = [t.text or "" for t in c_el.iter() if t.tag.endswith("}t") or t.tag == "t"]
                    val = "".join(teile)
                else:
                    v_el = next((ch for ch in c_el if ch.tag.endswith("}v") or ch.tag == "v"), None)
                    if v_el is not None and v_el.text is not None:
                        if ctype == "s":
                            s_idx = int(v_el.text.strip())
                            val = shared_strings[s_idx] if 0 <= s_idx < len(shared_strings) else ""
                        else:
                            val = v_el.text
                row_cells[col_idx] = val.strip()
            if max_col >= 0:
                zeilen.append([row_cells.get(i, "") for i in range(max_col + 1)])
        return blaetter, gewaehlt, zeilen


def _lese_xlsx_matrix(pfad: Path, blatt: str | None = None) -> tuple[list[str], str, list[list[str]]]:
    _pruefe_xlsx_zip_grenzen(pfad)
    try:
        import openpyxl  # type: ignore
    except ImportError:
        return _lese_xlsx_matrix_stdlib(pfad, blatt=blatt)

    wb = openpyxl.load_workbook(pfad, read_only=True, data_only=True)
    try:
        blaetter = list(wb.sheetnames)
        if not blaetter:
            raise PlotFehler(f"XLSX-Datei {pfad.name!r} enthält keine Tabellenblätter.")
        if blatt is not None:
            if blatt not in blaetter:
                raise PlotFehler(f"Tabellenblatt {blatt!r} nicht gefunden (vorhanden: {blaetter}).")
            gewaehlt = blatt
        else:
            gewaehlt = blaetter[0]
        ws = wb[gewaehlt]
        zeilen: list[list[str]] = []
        for row in ws.iter_rows(values_only=True):
            zeile = ["" if v is None else str(v).strip() for v in row]
            if any(zeile):
                zeilen.append(zeile)
        return blaetter, gewaehlt, zeilen
    finally:
        wb.close()


def _parse_zahl(text: str, dezimal: str) -> tuple[float | None, str | None]:
    roh = text.strip()
    if not roh:
        return None, "leer"
    low = roh.lower()
    if low in DEFEKT_TOKENS:
        return None, f"defekt ({roh})"
    norm = roh
    if dezimal == ",":
        if "." in norm and "," in norm:
            return None, f"mehrdeutiges Zahlenformat ({roh})"
        norm = norm.replace(",", ".")
    try:
        val = float(norm)
    except ValueError:
        return None, f"nicht-numerisch ({roh})"
    if not math.isfinite(val):
        return None, f"nicht-endlich ({roh})"
    return val, None


def _split_zeile(zeile: str, trenner: str) -> list[str]:
    if trenner == " ":
        return zeile.split()
    return [c.strip() for c in next(csv.reader([zeile], delimiter=trenner))]


def _ist_numerische_zeile(zellen: list[str], dezimal: str) -> bool:
    nicht_leer = [c for c in zellen if c.strip()]
    if not nicht_leer:
        return False
    ok = 0
    for c in nicht_leer:
        val, _ = _parse_zahl(c, dezimal)
        if val is not None:
            ok += 1
    return ok > 0 and ok >= (len(nicht_leer) + 1) // 2


def _ist_einheiten_zeile(kandidat: list[str], kopf: list[str], dezimal: str) -> bool:
    if len(kandidat) != len(kopf) or not kandidat:
        return False
    if _ist_numerische_zeile(kandidat, dezimal):
        return False
    if kandidat == kopf:
        return False
    treffer = 0
    nicht_leer = 0
    for cell in kandidat:
        c = cell.strip()
        if not c:
            continue
        nicht_leer += 1
        if len(c) > 24:
            return False
        if (c.startswith("[") and c.endswith("]")) or (c.startswith("(") and c.endswith(")")):
            treffer += 1
            continue
        if any(ch in c for ch in ("/", "^", "°", "µ", "μ", "Ω")):
            treffer += 1
            continue
        if c.lower() in BEKANNTE_EINHEIT_TOKENS:
            treffer += 1
    return nicht_leer > 0 and treffer >= (nicht_leer + 1) // 2


def _extrahiere_einheit_aus_kopf(name: str) -> str | None:
    m = re.search(r"[\[(]([^\]()]{1,24})[\])]\s*$", name.strip())
    if m:
        return m.group(1).strip() or None
    return None


def _erkenne_text_layout(
    zeilen_mit_nr: list[tuple[int, str]],
    trenner_override: str | None,
    dezimal_override: str | None,
    skip_override: int | None,
) -> tuple[str, str, int, list[list[str]]]:
    kandidaten_trenner = [trenner_override] if trenner_override else [";", "\t", ",", " "]
    sample = zeilen_mit_nr[: min(len(zeilen_mit_nr), MAX_METADATEN_ZEILEN + 25)]

    bester_score: tuple[int, int, int] = (-1, -1, -1)
    beste_wahl: tuple[str, str, int] | None = None

    for tr in kandidaten_trenner:
        dez_liste = [dezimal_override] if dezimal_override else (["."] if tr == "," else [".", ","])
        gesplittet = [_split_zeile(z, tr) for _, z in sample]
        for dez in dez_liste:
            start_min = skip_override if skip_override is not None else 0
            start_max = min(len(gesplittet), (skip_override + 3) if skip_override is not None else (MAX_METADATEN_ZEILEN + 3))
            for r in range(start_min, start_max):
                row = gesplittet[r]
                ncols = len(row)
                if ncols == 0 or not _ist_numerische_zeile(row, dez):
                    continue
                # Count consecutive/near-consecutive numeric rows with the same column count.
                passend = 0
                komma_hits = 0
                for j in range(r, len(gesplittet)):
                    if len(gesplittet[j]) == ncols and _ist_numerische_zeile(gesplittet[j], dez):
                        passend += 1
                        if dez == ",":
                            komma_hits += sum(1 for c in gesplittet[j] if "," in c)
                if passend == 0:
                    continue
                # Prefer >=2 columns, more matching numeric rows, and explicit decimal commas when `,` is chosen.
                multi_col = 1 if ncols >= 2 else 0
                score = (multi_col, passend * ncols + (2 if komma_hits > 0 else 0), -r)
                if score > bester_score:
                    bester_score = score
                    beste_wahl = (tr, dez, r)

    if beste_wahl is None:
        tr = trenner_override or (";" if any(";" in z for _, z in sample) else ",")
        dez = dezimal_override or "."
        r = skip_override or 0
        alle = [_split_zeile(z, tr) for _, z in zeilen_mit_nr]
        return tr, dez, r, alle

    tr, dez, first_data_idx = beste_wahl
    alle = [_split_zeile(z, tr) for _, z in zeilen_mit_nr]
    return tr, dez, first_data_idx, alle


def analysiere_tabelle(
    pfad: Path,
    import_opt: dict[str, Any] | None = None,
    trennzeichen: str | None = None,
    kommentar: str = "#",
) -> dict[str, Any]:
    """Tolerant lab table importer (CSV/TSV/TXT/XLSX) with auto-detection and defective-cell reporting."""
    opt = import_opt or {}
    tr_override = opt.get("trenner") or trennzeichen
    dez_override = opt.get("dezimal")
    skip_override = opt.get("ueberspringe_zeilen")
    blatt_opt = opt.get("blatt")

    blaetter: list[str] = []
    gewaehltes_blatt: str | None = None

    if pfad.suffix.lower() == ".xlsx":
        blaetter, gewaehltes_blatt, matrix = _lese_xlsx_matrix(pfad, blatt=blatt_opt)
        if not matrix:
            raise PlotFehler(f"Excel-Datei {pfad.name!r} enthält keine Zeilen.")
        encoding = "xlsx"
        trenner = "xlsx"
        zeilen_nr = list(range(1, len(matrix) + 1))
        # Detect decimal separator and first numeric row in XLSX matrix.
        dez_liste = [dez_override] if dez_override else [".", ","]
        best_dez = dez_liste[0]
        first_data_idx = 0
        bester = (-1, -1)
        start_min = skip_override or 0
        start_max = min(len(matrix), (skip_override + 3) if skip_override is not None else (MAX_METADATEN_ZEILEN + 3))
        for dez in dez_liste:
            for r in range(start_min, start_max):
                if _ist_numerische_zeile(matrix[r], dez):
                    ncols = len(matrix[r])
                    passend = sum(
                        1 for j in range(r, min(len(matrix), r + 25))
                        if len(matrix[j]) == ncols and _ist_numerische_zeile(matrix[j], dez)
                    )
                    komma_bonus = 1 if (dez == "," and any("," in c for c in matrix[r])) else 0
                    score = (passend * ncols + komma_bonus, -r)
                    if score > bester:
                        bester = score
                        best_dez = dez
                        first_data_idx = r
        dezimal = best_dez
        alle_zeilen = matrix
    else:
        raw = pfad.read_bytes()
        text, encoding = _dekodiere_text(raw)
        zeilen_mit_nr: list[tuple[int, str]] = []
        for idx_1, zeile in enumerate(text.splitlines(), start=1):
            s = zeile.strip()
            if not s:
                continue
            if kommentar and s.startswith(kommentar):
                continue
            zeilen_mit_nr.append((idx_1, s))
        if not zeilen_mit_nr:
            raise PlotFehler(f"Rohdatei {pfad.name!r} enthält keine Datenzeilen.")
        trenner, dezimal, first_data_idx, alle_zeilen = _erkenne_text_layout(
            zeilen_mit_nr, tr_override, dez_override, skip_override
        )
        zeilen_nr = [nr for nr, _ in zeilen_mit_nr]

    ncols = len(alle_zeilen[first_data_idx]) if first_data_idx < len(alle_zeilen) else len(alle_zeilen[0])
    einheiten: list[str | None] = [None] * ncols
    uebersprungen = first_data_idx

    if first_data_idx >= 2 and len(alle_zeilen[first_data_idx - 1]) == ncols and len(alle_zeilen[first_data_idx - 2]) == ncols and _ist_einheiten_zeile(alle_zeilen[first_data_idx - 1], alle_zeilen[first_data_idx - 2], dezimal):
        kopf = [c.strip() or f"col_{i}" for i, c in enumerate(alle_zeilen[first_data_idx - 2])]
        einheiten = [c.strip() or None for c in alle_zeilen[first_data_idx - 1]]
        uebersprungen = first_data_idx - 2
    elif first_data_idx >= 1 and len(alle_zeilen[first_data_idx - 1]) == ncols and not _ist_numerische_zeile(alle_zeilen[first_data_idx - 1], dezimal):
        kopf = [c.strip() or f"col_{i}" for i, c in enumerate(alle_zeilen[first_data_idx - 1])]
        einheiten = [_extrahiere_einheit_aus_kopf(c) for c in kopf]
        uebersprungen = first_data_idx - 1
    else:
        kopf = [str(i) for i in range(ncols)]
        uebersprungen = first_data_idx

    daten: list[list[float]] = []
    roh_vorschau: list[list[str]] = []
    problem_zellen: list[dict[str, Any]] = []
    stats_n = [0] * ncols
    stats_defekt = [0] * ncols
    stats_min: list[float | None] = [None] * ncols
    stats_max: list[float | None] = [None] * ncols

    for rel_i in range(first_data_idx, len(alle_zeilen)):
        row = alle_zeilen[rel_i]
        orig_zeile = zeilen_nr[rel_i]
        # Pad short rows so missing trailing cells are counted as defective instead of crashing.
        padded = list(row[:ncols]) + [""] * max(0, ncols - len(row))
        if len(roh_vorschau) < VORSCHAU_ZEILEN:
            roh_vorschau.append(padded)
        num_row: list[float] = []
        for col_i in range(ncols):
            val, grund = _parse_zahl(padded[col_i], dezimal)
            if val is None:
                num_row.append(float("nan"))
                stats_defekt[col_i] += 1
                problem_zellen.append(
                    {
                        "zeile": orig_zeile,
                        "spalte": kopf[col_i],
                        "wert": padded[col_i],
                        "grund": grund or "defekt",
                    }
                )
            else:
                num_row.append(val)
                stats_n[col_i] += 1
                if stats_min[col_i] is None or val < stats_min[col_i]:
                    stats_min[col_i] = val
                if stats_max[col_i] is None or val > stats_max[col_i]:
                    stats_max[col_i] = val
        daten.append(num_row)

    if not daten or all(n == 0 for n in stats_n):
        raise PlotFehler(f"Rohdatei {pfad.name!r} enthält keine numerischen Zeilen.")

    statistik = [
        {
            "spalte": kopf[i],
            "n": stats_n[i],
            "min": stats_min[i],
            "max": stats_max[i],
            "defekt": stats_defekt[i],
        }
        for i in range(ncols)
    ]

    return {
        "trenner": trenner,
        "dezimalzeichen": dezimal,
        "encoding": encoding,
        "uebersprungene_zeilen": uebersprungen,
        "spalten": kopf,
        "einheiten": einheiten,
        "blaetter": blaetter,
        "gewaehltes_blatt": gewaehltes_blatt,
        "zeilen": roh_vorschau,
        "problem_zellen": problem_zellen,
        "statistik": statistik,
        "gesamt_zeilen": len(daten),
        "daten": daten,
    }


def daten_vorschau(pfad: Path, blatt: str | None = None) -> dict[str, Any]:
    """Returns the 8-row preview structure without the full numeric matrix."""
    info = analysiere_tabelle(pfad, import_opt={"blatt": blatt} if blatt else None)
    info.pop("daten", None)
    return info


def lade_tabelle(
    pfad: Path,
    trennzeichen: str | None = None,
    kommentar: str = "#",
    import_opt: dict[str, Any] | None = None,
) -> tuple[list[str], list[list[float]]]:
    """Backwards-compatible table loader delegating to `analysiere_tabelle`."""
    info = analysiere_tabelle(pfad, import_opt=import_opt, trennzeichen=trennzeichen, kommentar=kommentar)
    return info["spalten"], info["daten"]


def spalte_extrahieren(kopf: list[str], daten: list[list[float]], name: str) -> list[float]:
    if name in kopf:
        idx = kopf.index(name)
    elif name.isdigit() and int(name) < len(kopf):
        idx = int(name)
    else:
        raise PlotFehler(f"Spalte {name!r} nicht in Rohdaten gefunden (vorhanden: {kopf}).")
    return [row[idx] for row in daten]


# ---------------------------------------------------------------------------
# Strict AST-Whitelist Formula DAG, Dimensional Gate & Covariance / Type-A/B
# ---------------------------------------------------------------------------

def _ref_platzhalter(fit_name: str, param_name: str) -> str:
    return f"__ref__{fit_name}__{param_name.lower()}"


def parse_formel_ast(
    ausdruck: str,
    bekannte_variablen: set[str],
    bekannte_refs: set[tuple[str, str]],
) -> tuple[ast.Expression, set[str], set[tuple[str, str]]]:
    """Strictly parses a declarative formula without eval/exec/compile using an AST whitelist."""
    if not isinstance(ausdruck, str) or not ausdruck.strip():
        raise PlotFehler("Formelausdruck darf nicht leer sein.")
    if len(ausdruck) > MAX_FORMEL_LAENGE:
        raise PlotFehler(
            f"Formelausdruck überschreitet das Längenlimit ({len(ausdruck)} > {MAX_FORMEL_LAENGE} Zeichen)."
        )
    if any(c in ausdruck for c in ("\n", "\r", "\0", ";")):
        raise PlotFehler(f"Unzulässige Steuerzeichen im Formelausdruck: {ausdruck!r}")
    if "__" in ausdruck:
        raise PlotFehler(f"Doppelte Unterstriche (`__`) sind in Formelausdrücken verboten: {ausdruck!r}")

    refs_gefunden: set[tuple[str, str]] = set()
    ref_map: dict[str, tuple[str, str]] = {}

    def _ersetze_ref(m: re.Match[str]) -> str:
        fit_n, param_n = m.group(1), m.group(2).lower()
        key = (fit_n, param_n)
        if key not in bekannte_refs:
            raise PlotFehler(f"Unbekannte Fit-Referenz `@{fit_n}.{m.group(2)}` im Ausdruck.")
        ph = _ref_platzhalter(fit_n, param_n)
        refs_gefunden.add(key)
        ref_map[ph] = key
        return ph

    norm = REF_RE.sub(_ersetze_ref, ausdruck.strip())
    if "@" in norm:
        raise PlotFehler(f"Ungültige `@`-Referenz im Ausdruck: {ausdruck!r}")

    try:
        tree = ast.parse(norm, mode="eval")
    except (SyntaxError, RecursionError) as exc:
        raise PlotFehler(f"Ungültiger Formelausdruck {ausdruck!r}: {exc}") from exc

    abhaengigkeiten: set[str] = set()
    stack: list[tuple[ast.AST, int]] = [(tree, 0)]
    knoten = 0
    while stack:
        node, tiefe = stack.pop()
        knoten += 1
        if knoten > MAX_AST_KNOTEN:
            raise PlotFehler(f"Formelausdruck überschreitet das Knotenlimit ({MAX_AST_KNOTEN}).")
        if tiefe > MAX_AST_TIEFE:
            raise PlotFehler(f"Formelausdruck überschreitet die maximale Verschachtelungstiefe ({MAX_AST_TIEFE}).")
        if isinstance(node, ast.Expression):
            stack.append((node.body, tiefe + 1))
        elif isinstance(node, ast.BinOp):
            if not isinstance(node.op, (ast.Add, ast.Sub, ast.Mult, ast.Div, ast.Pow)):
                raise PlotFehler(f"Unzulässiger Operator im Ausdruck: {type(node.op).__name__}")
            stack.append((node.right, tiefe + 1))
            stack.append((node.left, tiefe + 1))
        elif isinstance(node, ast.UnaryOp):
            if not isinstance(node.op, (ast.UAdd, ast.USub)):
                raise PlotFehler(f"Unzulässiger unärer Operator: {type(node.op).__name__}")
            stack.append((node.operand, tiefe + 1))
        elif isinstance(node, ast.Constant):
            if isinstance(node.value, bool) or not isinstance(node.value, (int, float)) or not math.isfinite(node.value):
                raise PlotFehler(f"Nur endliche Zahlenkonstanten sind erlaubt (bekam {node.value!r}).")
        elif isinstance(node, ast.Name):
            if not isinstance(node.ctx, ast.Load):
                raise PlotFehler("Zuweisungen sind in Formeln verboten.")
            if node.id in ref_map or node.id in ERLAUBTE_KONSTANTEN:
                continue
            if node.id in bekannte_variablen:
                abhaengigkeiten.add(node.id)
                continue
            raise PlotFehler(f"Unbekannte Variable `{node.id}` im Ausdruck {ausdruck!r}.")
        elif isinstance(node, ast.Call):
            if not isinstance(node.func, ast.Name) or node.func.id not in ERLAUBTE_FUNKTIONEN:
                fname = getattr(node.func, "id", type(node.func).__name__)
                raise PlotFehler(f"Funktionsaufruf `{fname}` ist außerhalb der Whitelist und verboten.")
            if len(node.args) != 1 or node.keywords:
                raise PlotFehler(f"Funktion `{node.func.id}` erwartet genau ein Positionsargument.")
            stack.append((node.args[0], tiefe + 1))
        else:
            raise PlotFehler(f"Unzulässiges AST-Konstrukt im Formelausdruck: {type(node).__name__}")

    return tree, abhaengigkeiten, refs_gefunden


def sortiere_dag_topologisch(
    derived: list[dict[str, Any]],
    basis_spalten: set[str],
    bekannte_refs: set[tuple[str, str]],
) -> list[tuple[dict[str, Any], ast.Expression, set[str], set[tuple[str, str]]]]:
    """Topologically sorts `derived` nodes and rejects cycles deterministically."""
    derived_namen = [str(d["name"]).strip() for d in derived]
    alle_vars = set(basis_spalten) | set(derived_namen)
    derived_set = set(derived_namen)

    geparst: dict[str, tuple[dict[str, Any], ast.Expression, set[str], set[tuple[str, str]]]] = {}
    in_degree: dict[str, int] = {n: 0 for n in derived_namen}
    nachfolger: dict[str, list[str]] = {n: [] for n in derived_namen}

    for eintrag in derived:
        name = str(eintrag["name"]).strip()
        tree, deps, refs = parse_formel_ast(eintrag["ausdruck"], alle_vars, bekannte_refs)
        geparst[name] = (eintrag, tree, deps, refs)
        for dep in deps:
            if dep in derived_set:
                in_degree[name] += 1
                nachfolger[dep].append(name)

    warteschlange = [n for n in derived_namen if in_degree[n] == 0]
    sortiert: list[str] = []
    while warteschlange:
        aktuell = warteschlange.pop(0)
        sortiert.append(aktuell)
        for nf in nachfolger[aktuell]:
            in_degree[nf] -= 1
            if in_degree[nf] == 0:
                warteschlange.append(nf)

    if len(sortiert) != len(derived_namen):
        zyklus = [n for n in derived_namen if n not in sortiert]
        raise PlotFehler(f"Zyklus im Formel-DAG erkannt (betroffene Knoten: {', '.join(zyklus)}).")

    return [geparst[n] for n in sortiert]


def _extrahiere_konstante_zahl(node: ast.AST) -> float | None:
    """Extracts a numeric constant including unary +/- (e.g. `T ** -1`)."""
    if isinstance(node, ast.Constant) and not isinstance(node.value, bool) and isinstance(node.value, (int, float)):
        return float(node.value)
    if isinstance(node, ast.UnaryOp) and isinstance(node.op, (ast.UAdd, ast.USub)):
        inner = _extrahiere_konstante_zahl(node.operand)
        if inner is not None:
            return inner if isinstance(node.op, ast.UAdd) else -inner
    return None


def _eval_dim_ast_pint(node: ast.AST, env: dict[str, Any], ureg: Any, skalen: dict[int, float]) -> Any:
    if isinstance(node, ast.Expression):
        return _eval_dim_ast_pint(node.body, env, ureg, skalen)
    if isinstance(node, ast.Constant):
        return ureg.Quantity(float(node.value), "dimensionless")
    if isinstance(node, ast.Name):
        if node.id in ERLAUBTE_KONSTANTEN:
            return ureg.Quantity(ERLAUBTE_KONSTANTEN[node.id], "dimensionless")
        return env[node.id]
    if isinstance(node, ast.UnaryOp):
        v = _eval_dim_ast_pint(node.operand, env, ureg, skalen)
        return +v if isinstance(node.op, ast.UAdd) else -v
    if isinstance(node, ast.BinOp):
        l = _eval_dim_ast_pint(node.left, env, ureg, skalen)
        r = _eval_dim_ast_pint(node.right, env, ureg, skalen)
        try:
            if isinstance(node.op, (ast.Add, ast.Sub)):
                res = (l + r) if isinstance(node.op, ast.Add) else (l - r)
                if l.units != r.units:
                    fak = float(ureg.Quantity(1.0, r.units).to(l.units).magnitude)
                    if abs(fak - 1.0) > 1e-12:
                        skalen[id(node.right)] = fak
                return res
            if isinstance(node.op, ast.Mult):
                return l * r
            if isinstance(node.op, ast.Div):
                return l / r
            if isinstance(node.op, ast.Pow):
                if not r.dimensionless:
                    raise PlotFehler("Exponent muss dimensionslos sein.")
                p_val = float(r.magnitude)
                if abs(p_val) > MAX_EXPONENT:
                    raise PlotFehler(f"Exponent {p_val} überschreitet das Limit (±{MAX_EXPONENT}).")
                return l ** p_val
        except PlotFehler:
            raise
        except Exception as exc:
            raise PlotFehler(f"Dimensionsfehler im Formel-DAG: {exc}") from exc
    if isinstance(node, ast.Call):
        fn = node.func.id  # type: ignore[attr-defined]
        arg = _eval_dim_ast_pint(node.args[0], env, ureg, skalen)
        try:
            if fn in ("sin", "cos", "tan"):
                if not (arg.dimensionless or arg.is_compatible_with("rad")):
                    raise PlotFehler(f"Funktion `{fn}` erwartet Winkel (rad/deg) oder dimensionslose Größe.")
                if not arg.dimensionless:
                    fak = float(ureg.Quantity(1.0, arg.units).to("rad").magnitude)
                    if abs(fak - 1.0) > 1e-12:
                        skalen[id(node.args[0])] = fak
                return ureg.Quantity(1.0, "dimensionless")
            if fn in ("exp", "log", "log10"):
                if not arg.dimensionless:
                    raise PlotFehler(f"Funktion `{fn}` erwartet eine dimensionslose Größe.")
                return ureg.Quantity(1.0, "dimensionless")
            if fn == "sqrt":
                return arg ** 0.5
            if fn == "abs":
                return abs(arg)
        except PlotFehler:
            raise
        except Exception as exc:
            raise PlotFehler(f"Dimensionsfehler bei `{fn}`: {exc}") from exc
    raise PlotFehler("Unbekannter AST-Knoten bei der Dimensionsprüfung.")


def _skala_fallback(von: _Dim, zu: _Dim) -> float:
    if von.exp != zu.exp or von.offset != zu.offset:
        raise PlotFehler(f"Inkompatible Einheiten: {von.als_einheit_str()!r} vs. {zu.als_einheit_str()!r}")
    if von.name == zu.name or abs(von.faktor - zu.faktor) <= 1e-12 * max(abs(zu.faktor), 1.0):
        return 1.0
    if not (von.bekannt and zu.bekannt):
        raise PlotFehler(
            f"Einheitenumrechnung von {von.als_einheit_str()!r} nach {zu.als_einheit_str()!r} "
            "erfordert `pint`."
        )
    return von.faktor / zu.faktor


def _eval_dim_ast_fallback(node: ast.AST, env: dict[str, _Dim], skalen: dict[int, float]) -> _Dim:
    if isinstance(node, ast.Expression):
        return _eval_dim_ast_fallback(node.body, env, skalen)
    if isinstance(node, ast.Constant):
        return _Dim({})
    if isinstance(node, ast.Name):
        if node.id in ERLAUBTE_KONSTANTEN:
            return _Dim({})
        return env[node.id]
    if isinstance(node, ast.UnaryOp):
        v = _eval_dim_ast_fallback(node.operand, env, skalen)
        if v.offset is not None and isinstance(node.op, ast.USub):
            raise PlotFehler(f"Negation einer Offset-Temperatur ({v.offset}) ist unzulässig.")
        return v
    if isinstance(node, ast.BinOp):
        l = _eval_dim_ast_fallback(node.left, env, skalen)
        r = _eval_dim_ast_fallback(node.right, env, skalen)
        if isinstance(node.op, ast.Add):
            if l.offset and r.offset:
                raise PlotFehler(f"Addition zweier Offset-Temperaturen ({l.offset} + {r.offset}) ist unzulässig.")
            if l.exp != r.exp:
                raise PlotFehler(f"Inkompatible Einheiten bei Addition: {l.als_einheit_str()!r} + {r.als_einheit_str()!r}")
            if not l.offset and not r.offset:
                fak = _skala_fallback(r, l)
                if abs(fak - 1.0) > 1e-12:
                    skalen[id(node.right)] = fak
            return _Dim(dict(l.exp), offset=l.offset or r.offset, name=l.name, faktor=l.faktor, bekannt=l.bekannt)
        if isinstance(node.op, ast.Sub):
            if l.offset and r.offset:
                if l.offset != r.offset:
                    raise PlotFehler(f"Unterschiedliche Offset-Temperaturen: {l.offset} - {r.offset}")
                return _Dim({"Th": 1.0}, offset=None, name=f"delta_{l.offset}", faktor=1.0, bekannt=True)
            if l.exp != r.exp:
                raise PlotFehler(f"Inkompatible Einheiten bei Subtraktion: {l.als_einheit_str()!r} - {r.als_einheit_str()!r}")
            if not l.offset and not r.offset:
                fak = _skala_fallback(r, l)
                if abs(fak - 1.0) > 1e-12:
                    skalen[id(node.right)] = fak
            return _Dim(dict(l.exp), offset=l.offset, name=l.name, faktor=l.faktor, bekannt=l.bekannt)
        if isinstance(node.op, ast.Mult):
            if l.offset or r.offset:
                raise PlotFehler("Multiplikation mit Offset-Temperatur (degC/degF) ist unzulässig; bitte zuerst in K umrechnen.")
            out = dict(l.exp)
            for k, v in r.exp.items():
                out[k] = out.get(k, 0.0) + v
            return _Dim(out, faktor=l.faktor * r.faktor, bekannt=l.bekannt and r.bekannt)
        if isinstance(node.op, ast.Div):
            if l.offset or r.offset:
                raise PlotFehler("Division mit Offset-Temperatur (degC/degF) ist unzulässig; bitte zuerst in K umrechnen.")
            out = dict(l.exp)
            for k, v in r.exp.items():
                out[k] = out.get(k, 0.0) - v
            return _Dim(out, faktor=l.faktor / r.faktor, bekannt=l.bekannt and r.bekannt)
        if isinstance(node.op, ast.Pow):
            if not r.ist_dimensionslos():
                raise PlotFehler("Exponent muss dimensionslos sein.")
            if l.offset:
                raise PlotFehler("Potenzierung einer Offset-Temperatur (degC/degF) ist unzulässig.")
            p = _extrahiere_konstante_zahl(node.right)
            if p is None:
                if not l.ist_dimensionslos():
                    raise PlotFehler("Exponent mit Einheit muss eine Konstante sein.")
                return _Dim({})
            if abs(p) > MAX_EXPONENT:
                raise PlotFehler(f"Exponent {p} überschreitet das Limit (±{MAX_EXPONENT}).")
            return _Dim({k: v * p for k, v in l.exp.items()}, faktor=l.faktor ** p, bekannt=l.bekannt)
    if isinstance(node, ast.Call):
        fn = node.func.id  # type: ignore[attr-defined]
        arg = _eval_dim_ast_fallback(node.args[0], env, skalen)
        if fn in ("sin", "cos", "tan"):
            if not (arg.ist_dimensionslos() or arg.ist_winkel()):
                raise PlotFehler(f"Funktion `{fn}` erwartet Winkel (rad/deg) oder dimensionslose Größe.")
            if arg.ist_winkel() and abs(arg.faktor - 1.0) > 1e-12:
                skalen[id(node.args[0])] = arg.faktor
            return _Dim({})
        if fn in ("exp", "log", "log10"):
            if not arg.ist_dimensionslos():
                raise PlotFehler(f"Funktion `{fn}` erwartet eine dimensionslose Größe.")
            return _Dim({})
        if fn == "sqrt":
            if arg.offset:
                raise PlotFehler("`sqrt` auf Offset-Temperatur ist unzulässig.")
            return _Dim({k: v * 0.5 for k, v in arg.exp.items()}, faktor=arg.faktor ** 0.5, bekannt=arg.bekannt)
        if fn == "abs":
            return arg
    raise PlotFehler("Unbekannter AST-Knoten bei der Dimensionsprüfung.")


def pruefe_dag_dimensionen(
    sortiert: list[tuple[dict[str, Any], ast.Expression, set[str], set[tuple[str, str]]]],
    spalten_einheiten: dict[str, str],
    ref_einheiten: dict[tuple[str, str], str] | None = None,
    ureg: Any = None,
    skalen_out: dict[int, float] | None = None,
) -> dict[str, str]:
    """Validates dimensional consistency across the entire DAG and populates scale conversions."""
    ref_einh = ref_einheiten or {}
    skalen = skalen_out if skalen_out is not None else {}
    ergebnis_einheiten = dict(spalten_einheiten)

    if ureg is not None:
        env: dict[str, Any] = {}
        for idx, (col, einh) in enumerate(spalten_einheiten.items(), start=1):
            norm = _normiere_einheit_token(einh)
            env[col] = ureg.Quantity(10.0 + idx * 3.0, norm if norm else "dimensionless")
        for idx, ((fn, pn), einh) in enumerate(ref_einh.items(), start=1):
            norm = _normiere_einheit_token(einh)
            env[_ref_platzhalter(fn, pn)] = ureg.Quantity(2.0 + idx, norm if norm else "dimensionless")

        for eintrag, tree, _, _ in sortiert:
            name = str(eintrag["name"]).strip()
            q = _eval_dim_ast_pint(tree, env, ureg, skalen)
            berechnet = "" if q.dimensionless else f"{q.units:~P}".replace(" ", "")
            berechnet_str = "" if q.dimensionless else str(q.units)
            if berechnet_str == "delta_degree_Celsius":
                berechnet_str = "delta_degC"
            elif berechnet_str == "degree_Celsius":
                berechnet_str = "degC"
            elif berechnet_str == "1 / kelvin":
                berechnet_str = "1/K"
            deklariert = str(eintrag.get("einheit") or "").strip()
            if deklariert:
                pruefe_einheiten_kompatibel(berechnet_str, deklariert, ureg=ureg)
                ziel_norm = _normiere_einheit_token(deklariert)
                if not q.dimensionless and ziel_norm:
                    fak = float(ureg.Quantity(1.0, q.units).to(ziel_norm).magnitude)
                    if abs(fak - 1.0) > 1e-12:
                        skalen[id(tree)] = fak
                ergebnis_einheiten[name] = deklariert
                env[name] = ureg.Quantity(10.0, ziel_norm if ziel_norm else "dimensionless")
            else:
                ergebnis_einheiten[name] = berechnet_str or berechnet
                env[name] = q
        return ergebnis_einheiten

    env_fb: dict[str, _Dim] = {col: _parse_dim_fallback(einh) for col, einh in spalten_einheiten.items()}
    for (fn, pn), einh in ref_einh.items():
        env_fb[_ref_platzhalter(fn, pn)] = _parse_dim_fallback(einh)

    for eintrag, tree, _, _ in sortiert:
        name = str(eintrag["name"]).strip()
        dim = _eval_dim_ast_fallback(tree, env_fb, skalen)
        berechnet_str = dim.als_einheit_str()
        deklariert = str(eintrag.get("einheit") or "").strip()
        if deklariert:
            pruefe_einheiten_kompatibel(berechnet_str, deklariert, ureg=None)
            ziel_dim = _parse_dim_fallback(deklariert)
            fak = _skala_fallback(dim, ziel_dim)
            if abs(fak - 1.0) > 1e-12:
                skalen[id(tree)] = fak
            ergebnis_einheiten[name] = deklariert
            env_fb[name] = ziel_dim
        else:
            ergebnis_einheiten[name] = berechnet_str
            env_fb[name] = dim
    return ergebnis_einheiten


class _Dual:
    """Exact forward-mode automatic differentiation for Gaussian covariance propagation."""

    __slots__ = ("val", "grad")

    def __init__(self, val: float, grad: dict[str, float] | None = None) -> None:
        self.val = float(val)
        self.grad = dict(grad) if grad else {}

    def __pos__(self) -> _Dual:
        return self

    def __neg__(self) -> _Dual:
        return _Dual(-self.val, {k: -v for k, v in self.grad.items()})

    def __add__(self, other: _Dual) -> _Dual:
        g = dict(self.grad)
        for k, v in other.grad.items():
            g[k] = g.get(k, 0.0) + v
        return _Dual(self.val + other.val, g)

    def __sub__(self, other: _Dual) -> _Dual:
        g = dict(self.grad)
        for k, v in other.grad.items():
            g[k] = g.get(k, 0.0) - v
        return _Dual(self.val - other.val, g)

    def __mul__(self, other: _Dual) -> _Dual:
        g: dict[str, float] = {}
        for k in set(self.grad) | set(other.grad):
            g[k] = self.grad.get(k, 0.0) * other.val + self.val * other.grad.get(k, 0.0)
        return _Dual(self.val * other.val, g)

    def __truediv__(self, other: _Dual) -> _Dual:
        if other.val == 0.0:
            raise PlotFehler("Division durch Null im Formel-DAG.")
        inv = 1.0 / other.val
        inv2 = inv * inv
        g: dict[str, float] = {}
        for k in set(self.grad) | set(other.grad):
            g[k] = (self.grad.get(k, 0.0) * other.val - self.val * other.grad.get(k, 0.0)) * inv2
        return _Dual(self.val * inv, g)

    def __pow__(self, other: _Dual) -> _Dual:
        if abs(other.val) > MAX_EXPONENT:
            raise PlotFehler(f"Exponent {other.val} überschreitet das Limit (±{MAX_EXPONENT}).")
        if self.val < 0.0 and other.val != int(other.val):
            raise PlotFehler("Negative Basis mit nicht-ganzzahligem Exponenten ist im Formel-DAG unzulässig.")
        if self.val == 0.0 and other.val <= 0.0:
            raise PlotFehler("Null mit nicht-positivem Exponenten ist im Formel-DAG unzulässig.")
        try:
            val = self.val ** other.val
        except (OverflowError, ZeroDivisionError, ValueError) as exc:
            raise PlotFehler(f"Rechenfehler bei Potenzierung im Formel-DAG: {exc}") from exc
        if isinstance(val, complex) or not math.isfinite(val):
            raise PlotFehler("Nicht-endliches oder komplexes Ergebnis bei Potenzierung im Formel-DAG.")
        g: dict[str, float] = {}
        for k in set(self.grad) | set(other.grad):
            da = self.grad.get(k, 0.0)
            db = other.grad.get(k, 0.0)
            term = 0.0
            if da != 0.0:
                if self.val == 0.0 and other.val < 1.0:
                    raise PlotFehler("Ableitung von 0^p mit p < 1 ist nicht endlich.")
                try:
                    d_pow = self.val ** (other.val - 1.0)
                except (OverflowError, ZeroDivisionError, ValueError) as exc:
                    raise PlotFehler(f"Rechenfehler bei Ableitung der Potenz: {exc}") from exc
                if isinstance(d_pow, complex) or not math.isfinite(d_pow):
                    raise PlotFehler("Nicht-endliche Ableitung bei Potenzierung im Formel-DAG.")
                term += other.val * d_pow * da
            if db != 0.0:
                if self.val <= 0.0:
                    raise PlotFehler("Basis <= 0 bei variablem Exponenten im Formel-DAG.")
                term += val * math.log(self.val) * db
            if not math.isfinite(term):
                raise PlotFehler("Überlauf bei Fehlerfortpflanzung der Potenzierung.")
            g[k] = term
        return _Dual(val, g)


def _dual_funktion(fn: str, arg: _Dual) -> _Dual:
    x = arg.val
    try:
        if fn == "sin":
            val, deriv = math.sin(x), math.cos(x)
        elif fn == "cos":
            val, deriv = math.cos(x), -math.sin(x)
        elif fn == "tan":
            c = math.cos(x)
            if abs(c) < 1e-15:
                raise PlotFehler("Polstelle bei `tan` im Formel-DAG.")
            val, deriv = math.tan(x), 1.0 / (c * c)
        elif fn == "exp":
            val = math.exp(x)
            deriv = val
        elif fn == "log":
            if x <= 0.0:
                raise PlotFehler("`log` erfordert strikt positive Argumente.")
            val, deriv = math.log(x), 1.0 / x
        elif fn == "log10":
            if x <= 0.0:
                raise PlotFehler("`log10` erfordert strikt positive Argumente.")
            val, deriv = math.log10(x), 1.0 / (x * math.log(10.0))
        elif fn == "sqrt":
            if x < 0.0:
                raise PlotFehler("`sqrt` erfordert nicht-negative Argumente.")
            val = math.sqrt(x)
            deriv = 0.5 / val if val > 0.0 else 0.0
        elif fn == "abs":
            val = abs(x)
            deriv = 1.0 if x > 0.0 else (-1.0 if x < 0.0 else 0.0)
        else:
            raise PlotFehler(f"Unbekannte Funktion `{fn}`.")
    except PlotFehler:
        raise
    except (OverflowError, ZeroDivisionError, ValueError) as exc:
        raise PlotFehler(f"Rechenfehler bei `{fn}({x})`: {exc}") from exc
    if not (math.isfinite(val) and math.isfinite(deriv)):
        raise PlotFehler(f"Nicht-endliches Ergebnis bei `{fn}({x})`.")
    return _Dual(val, {k: deriv * v for k, v in arg.grad.items()})


def _eval_dual_ast(node: ast.AST, env: dict[str, _Dual], skalen: dict[int, float] | None = None) -> _Dual:
    if isinstance(node, ast.Expression):
        res = _eval_dual_ast(node.body, env, skalen)
    elif isinstance(node, ast.Constant):
        res = _Dual(float(node.value))  # type: ignore[arg-type]
    elif isinstance(node, ast.Name):
        if node.id in ERLAUBTE_KONSTANTEN:
            res = _Dual(ERLAUBTE_KONSTANTEN[node.id])
        else:
            res = env[node.id]
    elif isinstance(node, ast.UnaryOp):
        v = _eval_dual_ast(node.operand, env, skalen)
        res = +v if isinstance(node.op, ast.UAdd) else -v
    elif isinstance(node, ast.BinOp):
        l = _eval_dual_ast(node.left, env, skalen)
        r = _eval_dual_ast(node.right, env, skalen)
        if isinstance(node.op, ast.Add):
            res = l + r
        elif isinstance(node.op, ast.Sub):
            res = l - r
        elif isinstance(node.op, ast.Mult):
            res = l * r
        elif isinstance(node.op, ast.Div):
            res = l / r
        elif isinstance(node.op, ast.Pow):
            res = l ** r
        else:
            raise PlotFehler("Unzulässiger binärer Operator.")
    elif isinstance(node, ast.Call):
        res = _dual_funktion(node.func.id, _eval_dual_ast(node.args[0], env, skalen))  # type: ignore[attr-defined]
    else:
        raise PlotFehler("Unzulässiger AST-Knoten bei der Formelauswertung.")

    if skalen and id(node) in skalen:
        res = res * _Dual(skalen[id(node)])
    return res


def _eval_uncertainties_ast(
    node: ast.AST,
    env: dict[str, Any],
    umath: Any,
    skalen: dict[int, float] | None = None,
) -> Any:
    try:
        if isinstance(node, ast.Expression):
            res = _eval_uncertainties_ast(node.body, env, umath, skalen)
        elif isinstance(node, ast.Constant):
            res = float(node.value)  # type: ignore[arg-type]
        elif isinstance(node, ast.Name):
            if node.id in ERLAUBTE_KONSTANTEN:
                res = ERLAUBTE_KONSTANTEN[node.id]
            else:
                res = env[node.id]
        elif isinstance(node, ast.UnaryOp):
            v = _eval_uncertainties_ast(node.operand, env, umath, skalen)
            res = +v if isinstance(node.op, ast.UAdd) else -v
        elif isinstance(node, ast.BinOp):
            l = _eval_uncertainties_ast(node.left, env, umath, skalen)
            r = _eval_uncertainties_ast(node.right, env, umath, skalen)
            if isinstance(node.op, ast.Add):
                res = l + r
            elif isinstance(node.op, ast.Sub):
                res = l - r
            elif isinstance(node.op, ast.Mult):
                res = l * r
            elif isinstance(node.op, ast.Div):
                res = l / r
            elif isinstance(node.op, ast.Pow):
                r_nom = float(getattr(r, "nominal_value", r))
                if abs(r_nom) > MAX_EXPONENT:
                    raise PlotFehler(f"Exponent {r_nom} überschreitet das Limit (±{MAX_EXPONENT}).")
                res = l ** r
            else:
                raise PlotFehler("Unzulässiger binärer Operator.")
        elif isinstance(node, ast.Call):
            fn = node.func.id  # type: ignore[attr-defined]
            arg = _eval_uncertainties_ast(node.args[0], env, umath, skalen)
            res = abs(arg) if fn == "abs" else getattr(umath, fn)(arg)
        else:
            raise PlotFehler("Unzulässiger AST-Knoten.")
    except PlotFehler:
        raise
    except (OverflowError, ZeroDivisionError, ValueError, TypeError) as exc:
        raise PlotFehler(f"Rechenfehler bei Unsicherheitsfortpflanzung: {exc}") from exc

    if skalen and id(node) in skalen:
        res = res * skalen[id(node)]
    return res


def berechne_typ_b_unsicherheit(werte: list[float], eintraege: list[dict[str, Any]]) -> list[float]:
    """Computes per-point Type-B systematic uncertainty from relative/absolute tolerances."""
    out = [0.0] * len(werte)
    for e in eintraege:
        rel = float(e.get("relativ") or 0.0)
        abs_v = float(e.get("absolut") or 0.0)
        for i, w in enumerate(werte):
            if not math.isfinite(w):
                out[i] = float("nan")
            else:
                contrib2 = (rel * abs(w)) ** 2 + abs_v**2
                out[i] = math.hypot(out[i], math.sqrt(contrib2))
    return out


def mittelwert_mit_typ_ab(
    werte: list[float],
    u_a_liste: list[float] | None = None,
    u_b_liste: list[float] | None = None,
) -> dict[str, float]:
    """Averages N measurements: Type A shrinks with 1/sqrt(N), Type B does NOT shrink."""
    n = len(werte)
    if n == 0:
        raise PlotFehler("Mittelwert erfordert mindestens einen Datenpunkt.")
    mittel = sum(werte) / n
    if u_a_liste is not None and any(u > 0.0 for u in u_a_liste):
        u_a = math.sqrt(sum(u * u for u in u_a_liste)) / n
    elif n > 1:
        var = sum((x - mittel) ** 2 for x in werte) / (n - 1)
        u_a = math.sqrt(var) / math.sqrt(n)
    else:
        u_a = 0.0

    if u_b_liste is not None and any(u > 0.0 for u in u_b_liste):
        # Systematic Type-B uncertainty is fully correlated across repeated measurements -> no 1/sqrt(N).
        u_b = sum(u_b_liste) / n
    else:
        u_b = 0.0

    u_c = math.hypot(u_a, u_b)
    return {"wert": mittel, "u_a": u_a, "u_b": u_b, "u_c": u_c}


def dag_auswerten(
    basis_daten: dict[str, list[float]],
    derived: list[dict[str, Any]],
    basis_einheiten: dict[str, str] | None = None,
    basis_u_a: dict[str, list[float]] | None = None,
    type_b: list[dict[str, Any]] | None = None,
    vorlaeufer_fits: dict[str, dict[str, Any]] | None = None,
    ureg: Any = None,
) -> dict[str, Any]:
    """Evaluates the declarative DAG with dimensional checking, covariance & Type-A/B propagation."""
    vf = vorlaeufer_fits or {}
    bekannte_refs: set[tuple[str, str]] = set()
    ref_einheiten: dict[tuple[str, str], str] = {}
    for fit_name, fit_info in vf.items():
        for pname in fit_info["namen"]:
            key = (fit_name, pname.lower())
            bekannte_refs.add(key)
            ref_einheiten[key] = str(fit_info.get("einheiten", {}).get(pname.lower(), ""))

    basis_spalten = set(basis_daten.keys())
    sortiert = sortiere_dag_topologisch(derived, basis_spalten, bekannte_refs)

    spalten_einheiten = {k: str((basis_einheiten or {}).get(k, "")) for k in basis_spalten}
    skalen: dict[int, float] = {}
    alle_einheiten = pruefe_dag_dimensionen(
        sortiert, spalten_einheiten, ref_einheiten=ref_einheiten, ureg=ureg, skalen_out=skalen
    )

    n_rows = len(next(iter(basis_daten.values()))) if basis_daten else 0
    u_a_map: dict[str, list[float]] = {
        k: list((basis_u_a or {}).get(k, [0.0] * n_rows)) for k in basis_spalten
    }
    type_b_je_spalte: dict[str, list[dict[str, Any]]] = {}
    for tb in type_b or []:
        sp = str(tb["spalte"]).strip()
        type_b_je_spalte.setdefault(sp, []).append(tb)

    u_b_map: dict[str, list[float]] = {
        k: berechne_typ_b_unsicherheit(basis_daten[k], type_b_je_spalte.get(k, []))
        for k in basis_spalten
    }
    u_c_map: dict[str, list[float]] = {
        k: [math.hypot(u_a_map[k][i], u_b_map[k][i]) for i in range(n_rows)]
        for k in basis_spalten
    }
    werte_map: dict[str, list[float]] = {k: list(v) for k, v in basis_daten.items()}

    # Optional `uncertainties` integration for correlated precursor fit parameters.
    hat_unc = False
    unc_refs: dict[str, Any] = {}
    umath_mod = None
    try:
        import uncertainties  # type: ignore
        from uncertainties import umath as umath_mod  # type: ignore

        for fit_name, fit_info in vf.items():
            uvals = uncertainties.correlated_values(fit_info["werte"], fit_info["cov"])
            for pname, uval in zip(fit_info["namen"], uvals):
                unc_refs[_ref_platzhalter(fit_name, pname)] = uval
        hat_unc = True
    except ImportError:
        hat_unc = False

    # Pre-build placeholder -> value map for precursor fits.
    fit_ph_werte: dict[str, float] = {}
    for fit_name, fit_info in vf.items():
        for pname, pval in zip(fit_info["namen"], fit_info["werte"]):
            fit_ph_werte[_ref_platzhalter(fit_name, pname)] = float(pval)

    # Evaluate each row through the topologically sorted DAG with exact forward-mode AD.
    for i in range(n_rows):
        dual_env: dict[str, _Dual] = {}
        for col in basis_spalten:
            dual_env[col] = _Dual(basis_daten[col][i], {col: 1.0})
        for ph, pval in fit_ph_werte.items():
            dual_env[ph] = _Dual(pval, {ph: 1.0})

        unc_env: dict[str, Any] | None = None
        if hat_unc:
            unc_env = dict(unc_refs)
            for col in basis_spalten:
                unc_env[col] = basis_daten[col][i]

        for eintrag, tree, deps, _ in sortiert:
            name = str(eintrag["name"]).strip()
            if name not in werte_map:
                werte_map[name] = []
                u_a_map[name] = []
                u_b_map[name] = []
                u_c_map[name] = []

            # Only propagate NaN when an actually referenced dependency of this node is non-finite.
            if any(d in dual_env and not math.isfinite(dual_env[d].val) for d in deps):
                werte_map[name].append(float("nan"))
                u_a_map[name].append(float("nan"))
                u_b_map[name].append(float("nan"))
                u_c_map[name].append(float("nan"))
                dual_env[name] = _Dual(float("nan"))
                continue
            res = _eval_dual_ast(tree, dual_env, skalen=skalen)

            if not math.isfinite(res.val):
                werte_map[name].append(float("nan"))
                u_a_map[name].append(float("nan"))
                u_b_map[name].append(float("nan"))
                u_c_map[name].append(float("nan"))
                dual_env[name] = _Dual(float("nan"))
                continue

            dual_env[name] = res
            var_a = sum((res.grad.get(col, 0.0) * u_a_map[col][i]) ** 2 for col in basis_spalten)
            var_b_in = sum((res.grad.get(col, 0.0) * u_b_map[col][i]) ** 2 for col in basis_spalten)

            # Correlated precursor fit propagation: J * Sigma * J^T (or uncertainties.correlated_values).
            var_fit = 0.0
            if hat_unc and unc_env is not None and umath_mod is not None and vf:
                u_res = _eval_uncertainties_ast(tree, unc_env, umath_mod, skalen=skalen)
                unc_env[name] = u_res
                std_fit = float(getattr(u_res, "std_dev", 0.0))
                var_fit = std_fit * std_fit
            else:
                for fit_name, fit_info in vf.items():
                    phs = [_ref_platzhalter(fit_name, p) for p in fit_info["namen"]]
                    cov = fit_info["cov"]
                    gvec = [res.grad.get(ph, 0.0) for ph in phs]
                    q = 0.0
                    for a_idx in range(len(phs)):
                        if gvec[a_idx] == 0.0:
                            continue
                        for b_idx in range(len(phs)):
                            if gvec[b_idx] == 0.0:
                                continue
                            q += gvec[a_idx] * float(cov[a_idx][b_idx]) * gvec[b_idx]
                    var_fit += max(q, 0.0)

            ua = math.sqrt(max(var_a, 0.0))
            ub = math.sqrt(max(var_b_in + var_fit, 0.0))
            # Add any Type-B explicitly attached to the derived column itself.
            if name in type_b_je_spalte:
                ub_extra = berechne_typ_b_unsicherheit([res.val], type_b_je_spalte[name])[0]
                ub = math.hypot(ub, ub_extra)
            uc = math.hypot(ua, ub)

            werte_map[name].append(res.val)
            u_a_map[name].append(ua)
            u_b_map[name].append(ub)
            u_c_map[name].append(uc)

    return {
        "werte": werte_map,
        "u_a": u_a_map,
        "u_b": u_b_map,
        "u_c": u_c_map,
        "einheiten": alle_einheiten,
        "dag_knoten": [str(e["name"]).strip() for e, _, _, _ in sortiert],
    }


# ---------------------------------------------------------------------------
# Anti-Cheat Checks & Physical Fits
# ---------------------------------------------------------------------------

def pruefe_grenzen_schneiden_nicht_ab(
    x_werte: list[float],
    y_werte: list[float] | None,
    xlim: list[float] | None,
    ylim: list[float] | None,
) -> None:
    """Anti-cheat check: xlim/ylim must never clip any included data point."""
    if xlim is not None:
        xmin, xmax = float(xlim[0]), float(xlim[1])
        for idx, x in enumerate(x_werte):
            if x < xmin or x > xmax:
                raise PlotFehler(
                    f"Anti-Schummel-Prüfung: `xlim` [{xmin}, {xmax}] schneidet eingeschlossenen Datenpunkt #{idx} (x={x}) ab."
                )
    if ylim is not None and y_werte is not None:
        ymin, ymax = float(ylim[0]), float(ylim[1])
        for idx, y in enumerate(y_werte):
            if y < ymin or y > ymax:
                raise PlotFehler(
                    f"Anti-Schummel-Prüfung: `ylim` [{ymin}, {ymax}] schneidet eingeschlossenen Datenpunkt #{idx} (y={y}) ab."
                )


def pruefe_gezeichnete_daten(
    erwartet_x: list[float],
    erwartet_y: list[float],
    gezeichnet_x: list[float],
    gezeichnet_y: list[float],
) -> None:
    """Bit-exact comparison between raw data arrays and plotted Matplotlib Line2D arrays."""
    if len(erwartet_x) != len(gezeichnet_x) or len(erwartet_y) != len(gezeichnet_y):
        raise PlotFehler(
            "Anti-Schummel-Prüfung: Anzahl der gezeichneten Punkte weicht von den Rohdaten ab."
        )
    for i, (ex, gx, ey, gy) in enumerate(zip(erwartet_x, gezeichnet_x, erwartet_y, gezeichnet_y)):
        if (
            not (math.isfinite(ex) and math.isfinite(gx) and math.isfinite(ey) and math.isfinite(gy))
            or float(ex) != float(gx)
            or float(ey) != float(gy)
        ):
            raise PlotFehler(
                f"Anti-Schummel-Prüfung: Gezeichneter Punkt #{i} ({gx}, {gy}) stimmt nicht exakt mit Rohdaten ({ex}, {ey}) überein."
            )


def _fit_ausfuehren(
    modell: str,
    x: Any,
    y: Any,
    dx: Any | None,
    dy: Any | None,
) -> tuple[Any, list[tuple[str, float, float]], float | None, int, list[list[float]]]:
    """Runs declarative physics fit: scipy.odr if dx present, else curve_fit(absolute_sigma=True)."""
    import numpy as np
    from scipy import odr as scipy_odr
    from scipy.optimize import curve_fit

    if modell == "linear":
        namen = ["Steigung", "Achsenabschnitt"]
        f_odr = lambda b, xv: b[0] * xv + b[1]
        p0 = [float((y[-1] - y[0]) / (x[-1] - x[0])) if x[-1] != x[0] else 1.0, float(y[0])]
    elif modell == "quadratisch":
        namen = ["Quad", "Linear", "Konst"]
        f_odr = lambda b, xv: b[0] * xv**2 + b[1] * xv + b[2]
        p0 = [0.1, 1.0, float(np.mean(y))]
    elif modell == "exponentiell":
        namen = ["Amplitude", "Rate", "Offset"]
        f_odr = lambda b, xv: b[0] * np.exp(b[1] * xv) + b[2]
        p0 = [float(np.max(y) - np.min(y) or 1.0), -0.1, float(np.min(y))]
    elif modell == "potenz":
        namen = ["Faktor", "Exponent"]
        f_odr = lambda b, xv: b[0] * np.power(np.maximum(xv, 1e-30), b[1])
        p0 = [1.0, 1.0]
    elif modell == "gauss":
        namen = ["Amplitude", "Zentrum", "Sigma", "Offset"]
        f_odr = lambda b, xv: b[0] * np.exp(-0.5 * ((xv - b[1]) / b[2]) ** 2) + b[3]
        p0 = [
            float(np.max(y) - np.min(y) or 1.0),
            float(x[int(np.argmax(y))]),
            float(max(np.std(x) * 0.25, 1e-6)),
            float(np.min(y)),
        ]
    elif modell == "lorentz":
        namen = ["Amplitude", "Zentrum", "Gamma", "Offset"]
        f_odr = lambda b, xv: b[0] / (1.0 + ((xv - b[1]) / b[2]) ** 2) + b[3]
        p0 = [
            float(np.max(y) - np.min(y) or 1.0),
            float(x[int(np.argmax(y))]),
            float(max(np.std(x) * 0.25, 1e-6)),
            float(np.min(y)),
        ]
    else:
        raise PlotFehler(f"Unbekanntes Fit-Modell: {modell!r}")

    dof = len(x) - len(namen)
    if dof <= 0:
        raise PlotFehler(
            f"Zu wenige Datenpunkte ({len(x)}) für Fit-Modell `{modell}` ({len(namen)} Parameter)."
        )

    if dx is not None:
        if np.any(dx <= 0):
            raise PlotFehler("Alle x-Unsicherheiten (`dx`) müssen strikt positiv sein.")
        sy = dy if dy is not None else np.ones_like(y)
        if np.any(sy <= 0):
            raise PlotFehler("Alle y-Unsicherheiten (`dy`) müssen strikt positiv sein.")
        data = scipy_odr.RealData(x, y, sx=dx, sy=sy)
        out = scipy_odr.ODR(data, scipy_odr.Model(f_odr), beta0=p0).run()
        params = [float(v) for v in out.beta]
        errs = [max(float(e), 1e-15) for e in out.sd_beta]
        chi2_red = float(out.res_var) if math.isfinite(out.res_var) else None
        scale = float(out.res_var) if (math.isfinite(out.res_var) and out.res_var > 0) else 1.0
        cov_mat = [[float(out.cov_beta[i, j] * scale) for j in range(len(params))] for i in range(len(params))]
    else:
        f_cf = lambda xv, *b: f_odr(b, xv)
        if dy is not None:
            if np.any(dy <= 0):
                raise PlotFehler("Alle y-Unsicherheiten (`dy`) müssen strikt positiv sein.")
            popt, pcov = curve_fit(f_cf, x, y, p0=p0, sigma=dy, absolute_sigma=True, maxfev=10000)
            res = (y - f_odr(popt, x)) / dy
            chi2_red = float(np.sum(res**2) / dof)
        else:
            popt, pcov = curve_fit(f_cf, x, y, p0=p0, maxfev=10000)
            chi2_red = None
        params = [float(v) for v in popt]
        errs = [max(float(np.sqrt(abs(pcov[i, i]))), 1e-15) for i in range(len(popt))]
        cov_mat = [[float(pcov[i, j]) for j in range(len(params))] for i in range(len(params))]

    ergebnis = list(zip(namen, params, errs))
    return (lambda xv: f_odr(params, xv)), ergebnis, chi2_red, dof, cov_mat


def histogramm_gauss_fit_moeglich(n_bins: int) -> bool:
    """4-parameter Gaussian fit requires strictly positive degrees of freedom (n_bins > 4)."""
    return n_bins > 4


def _figure_hook_pruefen(
    ax: Any,
    erwartet_x: list[float],
    erwartet_y: list[float],
    ausgeschlossen_x: list[float],
    ausgeschlossen_y: list[float],
    xlim: list[float] | None,
    ylim: list[float] | None,
    zusatz_serien: list[tuple[str, list[float], list[float]]] | None = None,
) -> None:
    """Verifies plotted Matplotlib Line2D arrays against raw data (anti-cheat hook)."""
    pruefe_grenzen_schneiden_nicht_ab(erwartet_x, erwartet_y, xlim, ylim)

    roh_linien = [l for l in ax.get_lines() if l.get_gid() == "brainfog-rohdaten"]
    if not roh_linien:
        raise PlotFehler("Anti-Schummel-Prüfung: Keine Rohdaten-Kurve in der Abbildung gefunden.")
    linie = roh_linien[0]
    gx = [float(v) for v in linie.get_xdata()]
    gy = [float(v) for v in linie.get_ydata()]
    pruefe_gezeichnete_daten(erwartet_x, erwartet_y, gx, gy)

    for gid, sx, sy in zusatz_serien or []:
        pruefe_grenzen_schneiden_nicht_ab(sx, sy, xlim, ylim)
        s_linien = [l for l in ax.get_lines() if l.get_gid() == gid]
        if not s_linien:
            raise PlotFehler(
                f"Anti-Schummel-Prüfung: Zusatzserie `{gid}` wurde nicht in der Abbildung gefunden."
            )
        sl = s_linien[0]
        pruefe_gezeichnete_daten(
            sx,
            sy,
            [float(v) for v in sl.get_xdata()],
            [float(v) for v in sl.get_ydata()],
        )

    if ausgeschlossen_x:
        ex_linien = [l for l in ax.get_lines() if l.get_gid() == "brainfog-ausgeschlossen"]
        if not ex_linien:
            raise PlotFehler(
                "Anti-Schummel-Prüfung: Ausgeschlossene Punkte müssen im Plot ausgekreuzt eingezeichnet sein."
            )
        ex_linie = ex_linien[0]
        pruefe_gezeichnete_daten(
            ausgeschlossen_x,
            ausgeschlossen_y,
            [float(v) for v in ex_linie.get_xdata()],
            [float(v) for v in ex_linie.get_ydata()],
        )


def waehle_unsicherheit_spalte(
    spalten: dict[str, Any],
    dag_u_c: dict[str, list[float]],
    kopf: list[str],
    daten: list[list[float]],
    wert_key: str,
    err_key: str,
) -> list[float] | None:
    """Prefers combined Type-A+B `dag_u_c` for `spalten[wert_key]` so `type_b` is never dropped when `dx`/`dy` is set."""
    ziel = spalten.get(wert_key)
    if ziel and ziel in dag_u_c and any(math.isfinite(u) and u > 0.0 for u in dag_u_c[ziel]):
        return dag_u_c[ziel]
    if spalten.get(err_key):
        return spalte_extrahieren(kopf, daten, spalten[err_key])
    return None


def plot_ausfuehren(
    projekt_root: Path,
    spec_rel: str,
    pdf_ziel: Path,
    werte_ziel: Path,
    provenance_ziel: Path,
    runner_version: str,
) -> dict[str, Any]:
    spec_pfad = (projekt_root / spec_rel).resolve()
    spec_bytes = spec_pfad.read_bytes()
    spec_sha = sha256_bytes(spec_bytes)
    spec = json.loads(spec_bytes.decode("utf-8"))
    validiere_spec_dict(spec)

    roh_rel = pruefe_rohdatei_pfad(spec["rohdatei"])
    roh_pfad = (projekt_root / roh_rel).resolve()
    roh_bytes = roh_pfad.read_bytes()
    roh_sha = sha256_bytes(roh_bytes)

    fehler: list[str] = []
    provenance: dict[str, Any] = {
        "runner_version": runner_version,
        "rohdatei_sha256": roh_sha,
        "spec_sha256": spec_sha,
        "werte_sha256": "",
        "n_punkte": 0,
        "n_ausgeschlossen": 0,
        "x_min": None,
        "x_max": None,
        "y_min": None,
        "y_max": None,
        "chi2_red": None,
        "freiheitsgrade": None,
        "pruefsiegel": "fehler",
        "fehler": fehler,
    }

    try:
        try:
            import matplotlib
            matplotlib.use("Agg")
            import matplotlib.pyplot as plt
            import numpy as np
            import pint
            from scipy import signal as scipy_signal
        except ImportError as exc:
            raise PlotFehler(
                f"Fehlendes Python-Paket für den Physik-Plot-Kern: {exc}. "
                "Bitte Python-Umgebung (numpy, scipy, matplotlib, pint) einrichten."
            ) from exc

        ureg = pint.UnitRegistry()
        x_einheit = str(spec.get("x_einheit", "")).strip()
        y_einheit = str(spec.get("y_einheit", "")).strip()
        pruefe_einheit_ausdruck(x_einheit, ureg=ureg)
        pruefe_einheit_ausdruck(y_einheit, ureg=ureg)

        # 1. Precursor fits (vorlaeufer_fits) -> parameters + covariance matrices for `@fit.param`
        vorlaeufer_erg: dict[str, dict[str, Any]] = {}
        for vf in spec.get("vorlaeufer_fits") or []:
            vf_pfad = (projekt_root / pruefe_rohdatei_pfad(vf["rohdatei"])).resolve()
            vf_tab = analysiere_tabelle(vf_pfad, import_opt=vf.get("import"))
            vsp = vf["spalten"]
            vx_raw = spalte_extrahieren(vf_tab["spalten"], vf_tab["daten"], vsp["x"])
            vy_raw = spalte_extrahieren(vf_tab["spalten"], vf_tab["daten"], vsp["y"])
            vdx_raw = spalte_extrahieren(vf_tab["spalten"], vf_tab["daten"], vsp["dx"]) if vsp.get("dx") else None
            vdy_raw = spalte_extrahieren(vf_tab["spalten"], vf_tab["daten"], vsp["dy"]) if vsp.get("dy") else None
            gueltig = [
                i for i in range(len(vx_raw))
                if math.isfinite(vx_raw[i]) and math.isfinite(vy_raw[i])
                and (vdx_raw is None or math.isfinite(vdx_raw[i]))
                and (vdy_raw is None or math.isfinite(vdy_raw[i]))
            ]
            vx = np.array([vx_raw[i] for i in gueltig], dtype=float)
            vy = np.array([vy_raw[i] for i in gueltig], dtype=float)
            vdx = np.array([vdx_raw[i] for i in gueltig], dtype=float) if vdx_raw is not None else None
            vdy = np.array([vdy_raw[i] for i in gueltig], dtype=float) if vdy_raw is not None else None
            _, v_erg, _, _, v_cov = _fit_ausfuehren(vf["modell"], vx, vy, vdx, vdy)
            vf_xe = str(vf.get("x_einheit") or "").strip()
            vf_ye = str(vf.get("y_einheit") or "").strip()
            vf_einh: dict[str, str] = {}
            if vf["modell"] == "linear":
                vf_einh["achsenabschnitt"] = vf_ye
                if vf_ye and vf_xe and vf_ye != vf_xe:
                    vf_einh["steigung"] = f"({vf_ye})/({vf_xe})"
                elif vf_ye and not vf_xe:
                    vf_einh["steigung"] = vf_ye
                else:
                    vf_einh["steigung"] = ""
            vorlaeufer_erg[vf["name"]] = {
                "namen": [n for n, _, _ in v_erg],
                "werte": [v for _, v, _ in v_erg],
                "cov": v_cov,
                "einheiten": vf_einh,
            }

        # 2. Tolerant primary table import
        tab = analysiere_tabelle(
            roh_pfad,
            import_opt=spec.get("import"),
            trennzeichen=spec.get("trennzeichen"),
            kommentar=spec.get("kommentarzeichen", "#"),
        )
        kopf = tab["spalten"]
        daten = tab["daten"]
        provenance["import_bericht"] = {
            "trenner": tab["trenner"],
            "dezimalzeichen": tab["dezimalzeichen"],
            "encoding": tab["encoding"],
            "uebersprungene_zeilen": tab["uebersprungene_zeilen"],
            "n_defekt": len(tab["problem_zellen"]),
            "problem_zellen": tab["problem_zellen"][:50],
        }

        spalten = spec["spalten"]
        basis_daten: dict[str, list[float]] = {
            name: [row[i] for row in daten] for i, name in enumerate(kopf)
        }
        basis_einheiten: dict[str, str] = {
            name: (tab["einheiten"][i] or "") for i, name in enumerate(kopf)
        }
        if spalten["x"] in basis_einheiten and x_einheit:
            basis_einheiten[spalten["x"]] = x_einheit
        if spalten.get("y") and spalten["y"] in basis_einheiten and y_einheit:
            basis_einheiten[spalten["y"]] = y_einheit

        basis_u_a: dict[str, list[float]] = {}
        if spalten.get("dx") and spalten["x"] in basis_daten:
            basis_u_a[spalten["x"]] = spalte_extrahieren(kopf, daten, spalten["dx"])
        if spalten.get("dy") and spalten.get("y") and spalten["y"] in basis_daten:
            basis_u_a[spalten["y"]] = spalte_extrahieren(kopf, daten, spalten["dy"])

        # 3. Declarative DAG & Type-A/B propagation
        derived_list = spec.get("derived") or []
        type_b_list = spec.get("type_b") or []
        dag_erg = dag_auswerten(
            basis_daten,
            derived_list,
            basis_einheiten=basis_einheiten,
            basis_u_a=basis_u_a,
            type_b=type_b_list,
            vorlaeufer_fits=vorlaeufer_erg,
            ureg=ureg,
        )
        if dag_erg["dag_knoten"]:
            provenance["dag_knoten"] = dag_erg["dag_knoten"]

        def _hole_spalte(name: str) -> list[float]:
            if name in dag_erg["werte"]:
                return dag_erg["werte"][name]
            return spalte_extrahieren(kopf, daten, name)

        x_alle = _hole_spalte(spalten["x"])
        y_alle = _hole_spalte(spalten["y"]) if spalten.get("y") else None
        dx_alle = waehle_unsicherheit_spalte(spalten, dag_erg["u_c"], kopf, daten, "x", "dx")
        dy_alle = waehle_unsicherheit_spalte(spalten, dag_erg["u_c"], kopf, daten, "y", "dy") if spalten.get("y") else None

        ausgeschlossen_idx = {int(e["index"]) for e in (spec.get("excluded_points") or [])}
        for idx in ausgeschlossen_idx:
            if idx >= len(x_alle):
                raise PlotFehler(f"Ausschluss-Index {idx} außerhalb der Datenlänge {len(x_alle)}.")

        def _zeile_gueltig(i: int) -> bool:
            if not math.isfinite(x_alle[i]):
                return False
            if y_alle is not None and not math.isfinite(y_alle[i]):
                return False
            if dx_alle is not None and not math.isfinite(dx_alle[i]):
                return False
            if dy_alle is not None and not math.isfinite(dy_alle[i]):
                return False
            return True

        ein_idx = [i for i in range(len(x_alle)) if i not in ausgeschlossen_idx and _zeile_gueltig(i)]
        aus_idx = [i for i in sorted(ausgeschlossen_idx) if _zeile_gueltig(i)]
        if not ein_idx:
            raise PlotFehler("Alle Datenpunkte wurden ausgeschlossen oder sind defekt; mindestens ein gültiger Punkt nötig.")

        x_in = [x_alle[i] for i in ein_idx]
        x_ex = [x_alle[i] for i in aus_idx]
        y_in = [y_alle[i] for i in ein_idx] if y_alle is not None else None
        y_ex = [y_alle[i] for i in aus_idx] if y_alle is not None else []
        dx_in = np.array([dx_alle[i] for i in ein_idx], dtype=float) if dx_alle is not None else None
        dy_in = np.array([dy_alle[i] for i in ein_idx], dtype=float) if dy_alle is not None else None

        provenance["n_punkte"] = len(x_in)
        provenance["n_ausgeschlossen"] = len(x_ex)
        provenance["x_min"] = float(min(x_in))
        provenance["x_max"] = float(max(x_in))
        if y_in is not None:
            provenance["y_min"] = float(min(y_in))
            provenance["y_max"] = float(max(y_in))

        plt.rcParams.update(
            {
                "font.family": "serif",
                "mathtext.fontset": "cm",
                "font.size": 10,
                "axes.labelsize": 10,
                "axes.titlesize": 11,
                "legend.fontsize": 9,
                "axes.grid": True,
                "grid.alpha": 0.3,
            }
        )

        template = spec["template"]
        xlim = spec.get("xlim")
        ylim = spec.get("ylim")
        praefix = spec.get("makro_praefix") or "Plot"
        werte_liste: list[dict[str, Any]] = []
        unsicherheiten_prov: list[dict[str, Any]] = []
        fit_modell = spec.get("fit")

        if template == "xy_fit":
            assert y_in is not None
            x_arr = np.array(x_in, dtype=float)
            y_arr = np.array(y_in, dtype=float)
            if fit_modell:
                fig, (ax, ax_res) = plt.subplots(
                    2, 1, sharex=True, figsize=(6.2, 5.2), gridspec_kw={"height_ratios": [3, 1]}
                )
            else:
                fig, ax = plt.subplots(1, 1, figsize=(6.2, 4.2))
                ax_res = None

            eb = ax.errorbar(
                x_arr,
                y_arr,
                xerr=dx_in,
                yerr=dy_in,
                fmt="o",
                ms=4,
                capsize=2,
                color="#1f4e79",
                label="Messdaten",
            )
            eb.lines[0].set_gid("brainfog-rohdaten")

            if x_ex:
                ex_line, = ax.plot(
                    x_ex,
                    y_ex,
                    linestyle="None",
                    marker="x",
                    ms=6,
                    mew=1.5,
                    color="#c0392b",
                    label="Ausgeschlossen",
                )
                ex_line.set_gid("brainfog-ausgeschlossen")

            if fit_modell:
                f_fit, ergebnis, chi2_red, dof, _ = _fit_ausfuehren(
                    fit_modell, x_arr, y_arr, dx_in, dy_in
                )
                provenance["chi2_red"] = chi2_red
                provenance["freiheitsgrade"] = dof
                x_gitter = np.linspace(float(np.min(x_arr)), float(np.max(x_arr)), 400)
                ax.plot(x_gitter, f_fit(x_gitter), color="#d35400", lw=1.4, label=f"Fit ({fit_modell})")
                residuen = y_arr - f_fit(x_arr)
                assert ax_res is not None
                ax_res.axhline(0.0, color="#666666", lw=0.8, ls="--")
                ax_res.errorbar(x_arr, residuen, yerr=dy_in, fmt="o", ms=3, capsize=2, color="#1f4e79")
                ax_res.set_ylabel("Residuen")
                if chi2_red is not None:
                    ax.text(
                        0.03,
                        0.95,
                        rf"$\chi^2_\mathrm{{red}} = {chi2_red:.2f}$ ($\mathrm{{dof}}={dof}$)",
                        transform=ax.transAxes,
                        va="top",
                        bbox={"boxstyle": "round,pad=0.3", "facecolor": "white", "alpha": 0.85},
                    )
                for pname, pval, perr in ergebnis:
                    werte_liste.append(
                        {"makro": f"{praefix}{pname}", "wert": pval, "unsicherheit": perr, "einheit": ""}
                    )
            if xlim:
                ax.set_xlim(xlim[0], xlim[1])
            if ylim:
                ax.set_ylim(ylim[0], ylim[1])
            _figure_hook_pruefen(ax, x_in, y_in, x_ex, y_ex, xlim, ylim)
            ziel_x_ax = ax_res if ax_res is not None else ax
            ziel_x_ax.set_xlabel(spec.get("x_label") or f"{spalten['x']} [{x_einheit}]".strip())
            ax.set_ylabel(spec.get("y_label") or f"{spalten['y']} [{y_einheit}]".strip())
            ax.legend(loc="best")

        elif template == "histogramm":
            fig, ax = plt.subplots(1, 1, figsize=(6.2, 4.2))
            x_arr = np.array(x_in, dtype=float)
            bins = int(spec.get("bins") or max(5, int(math.sqrt(len(x_arr)))))
            counts, edges, _ = ax.hist(x_arr, bins=bins, color="#1f4e79", alpha=0.75, edgecolor="white")
            pruefe_grenzen_schneiden_nicht_ab(x_in, None, xlim, None)
            if x_ex:
                ex_y_hist = [0.0] * len(x_ex)
                ex_l, = ax.plot(
                    x_ex,
                    ex_y_hist,
                    linestyle="None",
                    marker="x",
                    ms=6,
                    mew=1.5,
                    color="#c0392b",
                    clip_on=False,
                    label="Ausgeschlossen",
                )
                ex_l.set_gid("brainfog-ausgeschlossen")
                pruefe_gezeichnete_daten(
                    x_ex,
                    ex_y_hist,
                    [float(v) for v in ex_l.get_xdata()],
                    [float(v) for v in ex_l.get_ydata()],
                )
            x_ub_alle = dag_erg["u_b"].get(spalten["x"])
            x_ub_in = [x_ub_alle[i] for i in ein_idx] if x_ub_alle else None
            avg = mittelwert_mit_typ_ab(x_in, u_a_liste=None, u_b_liste=x_ub_in)
            eintrag_mw: dict[str, Any] = {
                "makro": f"{praefix}Mittelwert",
                "wert": avg["wert"],
                "unsicherheit": max(avg["u_c"], 1e-12),
                "einheit": x_einheit,
            }
            if avg["u_b"] > 0.0:
                eintrag_mw["u_a"] = avg["u_a"]
                eintrag_mw["u_b"] = avg["u_b"]
                unsicherheiten_prov.append(
                    {
                        "makro": f"{praefix}Mittelwert",
                        "wert": avg["wert"],
                        "u_a": avg["u_a"],
                        "u_b": avg["u_b"],
                        "u_c": avg["u_c"],
                        "einheit": x_einheit,
                        "type_b_gruende": [
                            str(tb["grund"]) for tb in type_b_list if tb.get("spalte") == spalten["x"]
                        ],
                    }
                )
            werte_liste.append(eintrag_mw)
            if fit_modell == "gauss" and histogramm_gauss_fit_moeglich(len(counts)):
                zentren = 0.5 * (edges[:-1] + edges[1:])
                f_fit, _, chi2_red, dof, _ = _fit_ausfuehren("gauss", zentren, counts, None, None)
                provenance["chi2_red"] = chi2_red
                provenance["freiheitsgrade"] = dof
                xg = np.linspace(float(edges[0]), float(edges[-1]), 300)
                ax.plot(xg, f_fit(xg), color="#d35400", lw=1.4, label="Gauß-Fit")
            if x_ex or (fit_modell == "gauss" and histogramm_gauss_fit_moeglich(len(counts))):
                ax.legend(loc="best")
            if xlim:
                ax.set_xlim(xlim[0], xlim[1])
            ax.set_xlabel(spec.get("x_label") or f"{spalten['x']} [{x_einheit}]".strip())
            ax.set_ylabel(spec.get("y_label") or "Häufigkeit")

        elif template == "spektrum_peaks":
            assert y_in is not None
            fig, ax = plt.subplots(1, 1, figsize=(6.2, 4.2))
            x_arr = np.array(x_in, dtype=float)
            y_arr = np.array(y_in, dtype=float)
            linie, = ax.plot(x_arr, y_arr, color="#1f4e79", lw=1.2, label="Spektrum")
            linie.set_gid("brainfog-rohdaten")
            if x_ex:
                ex_l, = ax.plot(x_ex, y_ex, "x", color="#c0392b", label="Ausgeschlossen")
                ex_l.set_gid("brainfog-ausgeschlossen")
            peaks, _ = scipy_signal.find_peaks(y_arr)
            if len(peaks) > 0:
                ax.plot(x_arr[peaks], y_arr[peaks], "v", color="#d35400", ms=5, label="Peaks")
                haupt = int(peaks[int(np.argmax(y_arr[peaks]))])
                step_x = abs(float(x_arr[1] - x_arr[0])) if len(x_arr) > 1 else 1e-6
                werte_liste.append(
                    {
                        "makro": f"{praefix}PeakX",
                        "wert": float(x_arr[haupt]),
                        "unsicherheit": max(step_x, 1e-12),
                        "einheit": x_einheit,
                    }
                )
            if xlim:
                ax.set_xlim(xlim[0], xlim[1])
            if ylim:
                ax.set_ylim(ylim[0], ylim[1])
            _figure_hook_pruefen(ax, x_in, y_in, x_ex, y_ex, xlim, ylim)
            ax.set_xlabel(spec.get("x_label") or f"{spalten['x']} [{x_einheit}]".strip())
            ax.set_ylabel(spec.get("y_label") or f"{spalten['y']} [{y_einheit}]".strip())
            ax.legend(loc="best")

        elif template == "mehrfach_vergleich":
            assert y_in is not None
            fig, ax = plt.subplots(1, 1, figsize=(6.2, 4.2))
            eb = ax.errorbar(
                x_in, y_in, xerr=dx_in, yerr=dy_in, fmt="o-", ms=4, capsize=2, label=spec.get("titel") or "Serie 1"
            )
            eb.lines[0].set_gid("brainfog-rohdaten")
            if x_ex:
                ex_l, = ax.plot(x_ex, y_ex, "x", color="#c0392b", label="Ausgeschlossen")
                ex_l.set_gid("brainfog-ausgeschlossen")
            zusatz_serien: list[tuple[str, list[float], list[float]]] = []
            for idx_s, serie in enumerate(spec.get("weitere_serien") or [], start=2):
                s_x_e = str(serie.get("x_einheit", x_einheit)).strip()
                s_y_e = str(serie.get("y_einheit", y_einheit)).strip()
                pruefe_einheiten_kompatibel(x_einheit, s_x_e, ureg=ureg)
                pruefe_einheiten_kompatibel(y_einheit, s_y_e, ureg=ureg)
                s_pfad = (projekt_root / pruefe_rohdatei_pfad(serie["rohdatei"])).resolve()
                s_kopf, s_daten = lade_tabelle(s_pfad)
                s_sp = serie["spalten"]
                sx = spalte_extrahieren(s_kopf, s_daten, s_sp["x"])
                sy = spalte_extrahieren(s_kopf, s_daten, s_sp["y"])
                gid = f"brainfog-serie-{idx_s}"
                s_linie, = ax.plot(sx, sy, "s--", ms=3.5, label=serie.get("label") or f"Serie {idx_s}")
                s_linie.set_gid(gid)
                zusatz_serien.append((gid, sx, sy))
            if xlim:
                ax.set_xlim(xlim[0], xlim[1])
            if ylim:
                ax.set_ylim(ylim[0], ylim[1])
            _figure_hook_pruefen(ax, x_in, y_in, x_ex, y_ex, xlim, ylim, zusatz_serien=zusatz_serien)
            ax.set_xlabel(spec.get("x_label") or f"{spalten['x']} [{x_einheit}]".strip())
            ax.set_ylabel(spec.get("y_label") or f"{spalten['y']} [{y_einheit}]".strip())
            ax.legend(loc="best")

        elif template == "log_bode":
            assert y_in is not None
            fig, ax = plt.subplots(1, 1, figsize=(6.2, 4.2))
            x_arr = np.array(x_in, dtype=float)
            y_arr = np.array(y_in, dtype=float)
            if np.any(x_arr <= 0):
                raise PlotFehler("Template `log_bode` erfordert strikt positive x-Werte.")
            eb = ax.errorbar(x_arr, y_arr, xerr=dx_in, yerr=dy_in, fmt="o-", ms=4, capsize=2, label="Messdaten")
            eb.lines[0].set_gid("brainfog-rohdaten")
            if x_ex:
                ex_l, = ax.plot(x_ex, y_ex, "x", color="#c0392b", label="Ausgeschlossen")
                ex_l.set_gid("brainfog-ausgeschlossen")
            ax.set_xscale("log")
            if np.all(y_arr > 0):
                ax.set_yscale("log")
            if fit_modell:
                f_fit, ergebnis, chi2_red, dof, _ = _fit_ausfuehren(fit_modell, x_arr, y_arr, dx_in, dy_in)
                provenance["chi2_red"] = chi2_red
                provenance["freiheitsgrade"] = dof
                xg = np.geomspace(float(np.min(x_arr)), float(np.max(x_arr)), 300)
                ax.plot(xg, f_fit(xg), color="#d35400", lw=1.4, label=f"Fit ({fit_modell})")
                for pname, pval, perr in ergebnis:
                    werte_liste.append(
                        {"makro": f"{praefix}{pname}", "wert": pval, "unsicherheit": perr, "einheit": ""}
                    )
            if xlim:
                ax.set_xlim(xlim[0], xlim[1])
            if ylim:
                ax.set_ylim(ylim[0], ylim[1])
            _figure_hook_pruefen(ax, x_in, y_in, x_ex, y_ex, xlim, ylim)
            ax.set_xlabel(spec.get("x_label") or f"{spalten['x']} [{x_einheit}]".strip())
            ax.set_ylabel(spec.get("y_label") or f"{spalten['y']} [{y_einheit}]".strip())
            ax.legend(loc="best")

        if unsicherheiten_prov:
            provenance["unsicherheiten"] = unsicherheiten_prov

        if spec.get("titel"):
            fig.suptitle(spec["titel"])
        fig.tight_layout()

        pruefe_ausgabe_pfad_sicher(projekt_root, pdf_ziel)
        pruefe_ausgabe_pfad_sicher(projekt_root, werte_ziel)
        pruefe_ausgabe_pfad_sicher(projekt_root, provenance_ziel)
        pdf_ziel.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(
            prefix=".tmp-pdf-", suffix=".pdf", dir=str(pdf_ziel.parent), delete=False
        ) as tmp_pdf:
            tmp_pdf_path = Path(tmp_pdf.name)
        try:
            fig.savefig(tmp_pdf_path, format="pdf", bbox_inches="tight")
            os.replace(tmp_pdf_path, pdf_ziel)
        finally:
            plt.close(fig)
            if tmp_pdf_path.exists():
                try:
                    tmp_pdf_path.unlink()
                except OSError:
                    pass

        spec_name = spec.get("name") or Path(spec_rel).name.removesuffix(".plot.json")
        werte_tex = generiere_werte_tex(spec_name, werte_liste, roh_sha)
        werte_bytes = werte_tex.encode("utf-8")
        schreibe_atomar(werte_ziel, werte_bytes, projekt_root=projekt_root)

        provenance["werte_sha256"] = sha256_bytes(werte_bytes)
        provenance["pruefsiegel"] = "ok"
    except Exception as exc:
        fehler.append(str(exc))
        provenance["pruefsiegel"] = "fehler"

    prov_bytes = (json.dumps(provenance, indent=2, sort_keys=True, ensure_ascii=False) + "\n").encode("utf-8")
    schreibe_atomar(provenance_ziel, prov_bytes, projekt_root=projekt_root)
    return provenance


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Brainfog deterministic physics plot engine")
    parser.add_argument("--preview", help="Return 8-row JSON preview for a raw data file")
    parser.add_argument("--blatt", help="Optional Excel worksheet name for --preview")
    parser.add_argument("--projekt")
    parser.add_argument("--spec")
    parser.add_argument("--pdf")
    parser.add_argument("--werte")
    parser.add_argument("--provenance")
    parser.add_argument("--runner-version", default="1.0.0")
    args = parser.parse_args(argv)

    if args.preview:
        try:
            vorschau = daten_vorschau(Path(args.preview), blatt=args.blatt)
            print(json.dumps(vorschau, ensure_ascii=False, indent=2))
            return 0
        except Exception as exc:
            print(str(exc), file=sys.stderr)
            return 1

    if not all([args.projekt, args.spec, args.pdf, args.werte, args.provenance]):
        parser.error("Für den Plot-Lauf sind --projekt, --spec, --pdf, --werte und --provenance erforderlich.")

    prov = plot_ausfuehren(
        Path(args.projekt),
        args.spec,
        Path(args.pdf),
        Path(args.werte),
        Path(args.provenance),
        args.runner_version,
    )
    if prov["pruefsiegel"] != "ok":
        for msg in prov.get("fehler", []):
            print(msg, file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
