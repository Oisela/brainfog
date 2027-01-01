#!/usr/bin/env python3
"""Deterministic physics plotting engine for Brainfog (Karte 3566).

Strictly declarative: processes a validated `.plot.json` specification without any
dynamic code execution, runs physical fits (ODR when dx is present, curve_fit with
absolute_sigma=True for dy), validates units via Pint, formats values per DIN 1333
for siunitx, and verifies plotted Matplotlib arrays against raw data before saving.
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import math
import os
import re
import sys
import tempfile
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

OFFSET_EINHEITEN = {"degC", "degF", "celsius", "fahrenheit"}
WINKEL_EINHEITEN = {"deg", "rad", "degree", "radian", "degrees", "radians"}
MAKRO_RE = re.compile(r"^[A-Za-z]+$")
PLOT_NAME_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$")
EINHEIT_RE = re.compile(r"^[A-Za-z0-9^*/._\- ()]*$")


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


def pruefe_einheit_ausdruck(einheit: str, ureg: Any = None) -> None:
    """Validates a single unit string with Pint (rejects incompatible sums like `m + s`)."""
    e = (einheit or "").strip()
    if not e or e in ("1", "dimensionless", "-"):
        return
    if "+" in e:
        # Pint cannot add incompatible dimensions; split terms and verify pairwise compatibility.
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
    a = (einheit_a or "").strip()
    b = (einheit_b or "").strip()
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


def lade_tabelle(
    pfad: Path,
    trennzeichen: str | None = None,
    kommentar: str = "#",
) -> tuple[list[str], list[list[float]]]:
    """Loads numeric columns from CSV/TSV/whitespace text (or .xlsx via openpyxl)."""
    if pfad.suffix.lower() == ".xlsx":
        try:
            import openpyxl  # type: ignore
        except ImportError as exc:
            raise PlotFehler("Für `.xlsx`-Rohdaten wird das Paket `openpyxl` benötigt.") from exc
        wb = openpyxl.load_workbook(pfad, read_only=True, data_only=True)
        ws = wb.active
        zeilen_roh = list(ws.iter_rows(values_only=True))
        if not zeilen_roh:
            raise PlotFehler("Excel-Datei enthält keine Zeilen.")
        kopf = [str(c).strip() if c is not None else f"col_{i}" for i, c in enumerate(zeilen_roh[0])]
        daten: list[list[float]] = []
        for zeile in zeilen_roh[1:]:
            if all(v is None or str(v).strip() == "" for v in zeile):
                continue
            daten.append([float(v) for v in zeile[: len(kopf)]])
        return kopf, daten

    text = pfad.read_text(encoding="utf-8-sig")
    rohzeilen = [
        z.strip()
        for z in text.splitlines()
        if z.strip() and (not kommentar or not z.lstrip().startswith(kommentar))
    ]
    if not rohzeilen:
        raise PlotFehler(f"Rohdatei {pfad.name!r} enthält keine Datenzeilen.")

    if trennzeichen:
        reader = csv.reader(rohzeilen, delimiter=trennzeichen)
        gesplittet = [row for row in reader if any(c.strip() for c in row)]
    else:
        erste = rohzeilen[0]
        if ";" in erste:
            gesplittet = list(csv.reader(rohzeilen, delimiter=";"))
        elif "," in erste:
            gesplittet = list(csv.reader(rohzeilen, delimiter=","))
        elif "\t" in erste:
            gesplittet = list(csv.reader(rohzeilen, delimiter="\t"))
        else:
            gesplittet = [z.split() for z in rohzeilen]

    def _ist_zahl(s: str) -> bool:
        try:
            float(s.strip())
            return True
        except ValueError:
            return False

    if all(_ist_zahl(c) for c in gesplittet[0]):
        kopf = [str(i) for i in range(len(gesplittet[0]))]
        start_idx = 0
    else:
        kopf = [c.strip() for c in gesplittet[0]]
        start_idx = 1

    daten = []
    for row in gesplittet[start_idx:]:
        if len(row) < len(kopf):
            raise PlotFehler(f"Unvollständige Datenzeile in {pfad.name!r}: {row!r}")
        daten.append([float(row[i].strip()) for i in range(len(kopf))])
    if not daten:
        raise PlotFehler(f"Rohdatei {pfad.name!r} enthält keine numerischen Zeilen.")
    return kopf, daten


def spalte_extrahieren(kopf: list[str], daten: list[list[float]], name: str) -> list[float]:
    if name in kopf:
        idx = kopf.index(name)
    elif name.isdigit() and int(name) < len(kopf):
        idx = int(name)
    else:
        raise PlotFehler(f"Spalte {name!r} nicht in Rohdaten gefunden (vorhanden: {kopf}).")
    return [row[idx] for row in daten]


def _fit_ausfuehren(
    modell: str,
    x: Any,
    y: Any,
    dx: Any | None,
    dy: Any | None,
) -> tuple[Any, list[tuple[str, float, float]], float | None, int]:
    """Runs declarative physics fit: scipy.odr if dx present, else curve_fit(absolute_sigma=True)."""
    import numpy as np
    from scipy import odr as scipy_odr
    from scipy.optimize import curve_fit

    # Each model is defined once in `(params, x)` form for ODR and `(x, *params)` for curve_fit.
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

    ergebnis = list(zip(namen, params, errs))
    return (lambda xv: f_odr(params, xv)), ergebnis, chi2_red, dof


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

        kopf, daten = lade_tabelle(
            roh_pfad,
            trennzeichen=spec.get("trennzeichen"),
            kommentar=spec.get("kommentarzeichen", "#"),
        )
        spalten = spec["spalten"]
        x_alle = spalte_extrahieren(kopf, daten, spalten["x"])
        y_alle = spalte_extrahieren(kopf, daten, spalten["y"]) if spalten.get("y") else None
        dx_alle = spalte_extrahieren(kopf, daten, spalten["dx"]) if spalten.get("dx") else None
        dy_alle = spalte_extrahieren(kopf, daten, spalten["dy"]) if spalten.get("dy") else None

        ausgeschlossen_idx = {int(e["index"]) for e in (spec.get("excluded_points") or [])}
        for idx in ausgeschlossen_idx:
            if idx >= len(x_alle):
                raise PlotFehler(f"Ausschluss-Index {idx} außerhalb der Datenlänge {len(x_alle)}.")

        ein_idx = [i for i in range(len(x_alle)) if i not in ausgeschlossen_idx]
        aus_idx = sorted(ausgeschlossen_idx)
        if not ein_idx:
            raise PlotFehler("Alle Datenpunkte wurden ausgeschlossen; mindestens ein Punkt nötig.")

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
                f_fit, ergebnis, chi2_red, dof = _fit_ausfuehren(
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
            mittel = float(np.mean(x_arr))
            std = float(np.std(x_arr, ddof=1)) if len(x_arr) > 1 else 1e-12
            werte_liste.append(
                {
                    "makro": f"{praefix}Mittelwert",
                    "wert": mittel,
                    "unsicherheit": max(std / math.sqrt(len(x_arr)), 1e-12),
                    "einheit": x_einheit,
                }
            )
            if fit_modell == "gauss" and histogramm_gauss_fit_moeglich(len(counts)):
                zentren = 0.5 * (edges[:-1] + edges[1:])
                f_fit, _, chi2_red, dof = _fit_ausfuehren("gauss", zentren, counts, None, None)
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
                f_fit, ergebnis, chi2_red, dof = _fit_ausfuehren(fit_modell, x_arr, y_arr, dx_in, dy_in)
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
    parser.add_argument("--projekt", required=True)
    parser.add_argument("--spec", required=True)
    parser.add_argument("--pdf", required=True)
    parser.add_argument("--werte", required=True)
    parser.add_argument("--provenance", required=True)
    parser.add_argument("--runner-version", default="1.0.0")
    args = parser.parse_args(argv)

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
