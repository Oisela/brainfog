//! Checked MCP & tutor tools for deterministic physics plots (Karte 3565):
//! `plot_spec_schreiben` writes a validated declarative `.plot.json` spec and runs
//! `lern_core::latex::plots::plot_ausfuehren` when a Python runtime is available;
//! `plot_ergebnis_lesen` reads `plots/<name>.provenance.json` and the generated LaTeX macros
//! from `generiert/werte.tex`. No math or fitting happens here — MCP equals App.

use std::path::{Component, Path, PathBuf};

use lern_core::atomic::write_atomic;
use lern_core::latex::plots::{self, PlotSpec, PlotTemplate, PLOT_STANDARD_TIMEOUT};
use lern_core::Vault;
use serde_json::{json, Value};

use crate::werkzeuge::{fehler, pretty, ToolResult, Werkzeuge};

const MAX_FORMEL_LAENGE: usize = 512;

const ERLAUBTE_DAG_FUNKTIONEN: &[&str] =
    &["sin", "cos", "tan", "exp", "log", "log10", "sqrt", "abs"];

const VERBOTENE_DAG_BEZEICHNER: &[&str] = &[
    "eval",
    "exec",
    "compile",
    "import",
    "lambda",
    "open",
    "globals",
    "locals",
    "getattr",
    "setattr",
    "delattr",
    "builtins",
    "input",
    "breakpoint",
];

const WINDOWS_RESERVIERT: &[&str] = &[
    "con", "prn", "aux", "nul", "com0", "com1", "com2", "com3", "com4", "com5", "com6", "com7",
    "com8", "com9", "lpt0", "lpt1", "lpt2", "lpt3", "lpt4", "lpt5", "lpt6", "lpt7", "lpt8", "lpt9",
];

/// Validates `projekt_pfad` strictly as a relative path inside the active vault (no `..`, no
/// absolute paths, no hidden `.` segments, no symlinks along any segment).
fn pruefe_projekt_pfad(vault: &Vault, projekt_pfad: &str) -> ToolResult<(String, PathBuf)> {
    let roh = projekt_pfad.trim();
    if roh.is_empty() || roh.contains(['\0', '\n', '\r']) {
        return Err("Fehler: `projekt_pfad` darf nicht leer sein.".into());
    }
    if roh.contains('\\') || roh.starts_with('/') || Path::new(roh).is_absolute() {
        return Err(format!(
            "Fehler: `projekt_pfad` muss ein relativer Pfad mit `/` im Vault sein: {roh:?}"
        ));
    }
    let mut segmente = Vec::new();
    for seg in roh.split('/') {
        if seg.is_empty() || seg == "." || seg == ".." || seg.starts_with('.') || seg.contains(':')
        {
            return Err(format!(
                "Fehler: Unzulässiges Pfadsegment in `projekt_pfad`: {roh:?}"
            ));
        }
        segmente.push(seg);
    }
    for comp in Path::new(roh).components() {
        if !matches!(comp, Component::Normal(_)) {
            return Err(format!("Fehler: Unzulässiger `projekt_pfad`: {roh:?}"));
        }
    }

    let vault_canon = std::fs::canonicalize(vault.root())
        .map_err(|e| format!("Fehler: Vault-Pfad nicht lesbar: {e}"))?;

    // Reject symlinks on every intermediate segment before canonicalizing.
    let mut aktuell = vault_canon.clone();
    for seg in &segmente {
        aktuell.push(seg);
        let meta = std::fs::symlink_metadata(&aktuell)
            .map_err(|_| format!("Fehler: Projektordner {roh:?} wurde im Vault nicht gefunden."))?;
        if meta.file_type().is_symlink() {
            return Err(format!(
                "Fehler: Symlink-Schutz — `projekt_pfad` darf keine Symlinks enthalten: {roh:?}"
            ));
        }
    }

    let projekt_canon = std::fs::canonicalize(&aktuell)
        .map_err(|_| format!("Fehler: Projektordner {roh:?} wurde im Vault nicht gefunden."))?;
    if !projekt_canon.starts_with(&vault_canon) || !projekt_canon.is_dir() {
        return Err(format!(
            "Fehler: `projekt_pfad` liegt außerhalb des Vaults oder ist kein Ordner: {roh:?}"
        ));
    }

    Ok((segmente.join("/"), projekt_canon))
}

/// Validates a plot name (`[A-Za-z0-9._-]`, non-empty, <= 80 chars, no leading `.`, no `..`,
/// no Windows reserved device names).
fn pruefe_plot_name(name: &str) -> ToolResult<String> {
    if name.contains(['\n', '\r', '\0']) {
        return Err(format!("Fehler: Ungültiger Plot-Name: {name:?}"));
    }
    let sauber = name.trim();
    if sauber.is_empty()
        || sauber.len() > 80
        || sauber.starts_with('.')
        || sauber.contains("..")
        || !sauber
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.'))
    {
        return Err(format!(
            "Fehler: Ungültiger Plot-Name {name:?} (erlaubt: `[A-Za-z0-9._-]`, ohne `..` und ohne führenden Punkt)."
        ));
    }
    let stamm = sauber
        .split('.')
        .next()
        .unwrap_or(sauber)
        .to_ascii_lowercase();
    if WINDOWS_RESERVIERT.contains(&stamm.as_str()) {
        return Err(format!(
            "Fehler: Reservierter Dateiname als Plot-Name unzulässig: {name:?}"
        ));
    }
    Ok(sauber.to_string())
}

/// Strict Rust pre-check for `derived[].ausdruck` matching the AST whitelist of `plot_engine.py`,
/// so `eval(...)`, `exec(...)`, quotes, brackets, and non-whitelisted calls are rejected even
/// when `ausfuehren: false` or no Python runtime is installed.
fn pruefe_dag_ausdruck(spalte: &str, ausdruck: &str) -> ToolResult<()> {
    let text = ausdruck.trim();
    if text.is_empty() || text.len() > MAX_FORMEL_LAENGE {
        return Err(format!(
            "Fehler: Formelausdruck in `derived[{spalte}]` ist leer oder zu lang (max. {MAX_FORMEL_LAENGE} Zeichen)."
        ));
    }
    if text.contains("__") {
        return Err(format!(
            "Fehler: Doppelte Unterstriche (`__`) sind in `derived[{spalte}]` verboten."
        ));
    }
    if !text.bytes().all(|b| {
        b.is_ascii_alphanumeric()
            || matches!(
                b,
                b' ' | b'+' | b'-' | b'*' | b'/' | b'.' | b'(' | b')' | b'_' | b'@'
            )
    }) {
        return Err(format!(
            "Fehler: Unzulässige Zeichen im Formelausdruck `derived[{spalte}]`: {ausdruck:?}"
        ));
    }

    let bytes = text.as_bytes();
    let mut tiefe: i32 = 0;
    let mut i = 0;
    while i < bytes.len() {
        let b = bytes[i];
        match b {
            b'(' => {
                tiefe += 1;
                i += 1;
            }
            b')' => {
                tiefe -= 1;
                if tiefe < 0 {
                    return Err(format!(
                        "Fehler: Unausgeglichene Klammern in `derived[{spalte}]`: {ausdruck:?}"
                    ));
                }
                i += 1;
            }
            b'@' => {
                // Must be `@<ident>.<ident>` referencing a precursor fit parameter.
                i += 1;
                let fit_start = i;
                while i < bytes.len() && (bytes[i].is_ascii_alphanumeric() || bytes[i] == b'_') {
                    i += 1;
                }
                if i == fit_start || i >= bytes.len() || bytes[i] != b'.' {
                    return Err(format!(
                        "Fehler: Ungültige `@`-Referenz in `derived[{spalte}]`: {ausdruck:?}"
                    ));
                }
                i += 1;
                let param_start = i;
                while i < bytes.len() && (bytes[i].is_ascii_alphanumeric() || bytes[i] == b'_') {
                    i += 1;
                }
                if i == param_start {
                    return Err(format!(
                        "Fehler: Ungültige `@`-Referenz in `derived[{spalte}]`: {ausdruck:?}"
                    ));
                }
            }
            c if c.is_ascii_alphabetic() || c == b'_' => {
                let start = i;
                while i < bytes.len() && (bytes[i].is_ascii_alphanumeric() || bytes[i] == b'_') {
                    i += 1;
                }
                let ident = &text[start..i];
                let mut peek = i;
                while peek < bytes.len() && bytes[peek] == b' ' {
                    peek += 1;
                }
                if peek < bytes.len() && bytes[peek] == b'(' {
                    if !ERLAUBTE_DAG_FUNKTIONEN.contains(&ident) {
                        return Err(format!(
                            "Fehler: Funktionsaufruf `{ident}` in `derived[{spalte}]` ist außerhalb der Whitelist und verboten."
                        ));
                    }
                } else if VERBOTENE_DAG_BEZEICHNER.contains(&ident) {
                    return Err(format!(
                        "Fehler: Bezeichner `{ident}` ist in `derived[{spalte}]` verboten."
                    ));
                }
            }
            _ => {
                i += 1;
            }
        }
    }

    if tiefe != 0 {
        return Err(format!(
            "Fehler: Unausgeglichene Klammern in `derived[{spalte}]`: {ausdruck:?}"
        ));
    }
    Ok(())
}

/// Ensures `projekt_canon/<ordner>/<datei>` is never a symlink and never escapes `projekt_canon`.
fn pruefe_ziel_sicher(
    projekt_canon: &Path,
    ordner_name: &str,
    datei_name: &str,
) -> ToolResult<PathBuf> {
    let ordner = projekt_canon.join(ordner_name);
    match std::fs::symlink_metadata(&ordner) {
        Ok(meta) => {
            if meta.file_type().is_symlink() {
                return Err(format!(
                    "Fehler: Symlink-Schutz — Ordner `{ordner_name}/` darf kein Symlink sein."
                ));
            }
            if !meta.is_dir() {
                return Err(format!(
                    "Fehler: `{ordner_name}/` im Projekt ist kein Ordner."
                ));
            }
            let ordner_canon = std::fs::canonicalize(&ordner)
                .map_err(|e| format!("Fehler: `{ordner_name}/` nicht prüfbar: {e}"))?;
            if !ordner_canon.starts_with(projekt_canon) {
                return Err(format!(
                    "Fehler: Ordner `{ordner_name}/` liegt außerhalb des Projekts."
                ));
            }
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(e) => return Err(format!("Fehler: `{ordner_name}/` nicht prüfbar: {e}")),
    }

    let datei = ordner.join(datei_name);
    match std::fs::symlink_metadata(&datei) {
        Ok(meta) => {
            if meta.file_type().is_symlink() {
                return Err(format!(
                    "Fehler: Symlink-Schutz — `{ordner_name}/{datei_name}` darf kein Symlink sein."
                ));
            }
            if !meta.is_file() {
                return Err(format!(
                    "Fehler: `{ordner_name}/{datei_name}` ist keine reguläre Datei."
                ));
            }
            let datei_canon = std::fs::canonicalize(&datei)
                .map_err(|e| format!("Fehler: `{ordner_name}/{datei_name}` nicht prüfbar: {e}"))?;
            if !datei_canon.starts_with(projekt_canon) {
                return Err(format!(
                    "Fehler: `{ordner_name}/{datei_name}` liegt außerhalb des Projekts."
                ));
            }
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(e) => {
            return Err(format!(
                "Fehler: `{ordner_name}/{datei_name}` nicht prüfbar: {e}"
            ))
        }
    }
    Ok(datei)
}

/// Extracts `\newcommand{\MakroName}{<def>}` entries from `generiert/werte.tex`.
fn parse_werte_tex_makros(inhalt: &str) -> Vec<(String, String)> {
    let mut out = Vec::new();
    for zeile in inhalt.lines() {
        let z = zeile.trim();
        let Some(rest) = z.strip_prefix("\\newcommand{\\") else {
            continue;
        };
        let Some(ende_name) = rest.find("}{") else {
            continue;
        };
        let name = &rest[..ende_name];
        if name.is_empty() || !name.bytes().all(|b| b.is_ascii_alphabetic()) {
            continue;
        }
        let def_rest = &rest[ende_name + 2..];
        let Some(def) = def_rest.strip_suffix('}') else {
            continue;
        };
        out.push((format!("\\{name}"), def.to_string()));
    }
    out
}

struct WerteTexGelesen {
    bytes: Vec<u8>,
    makros: Vec<(String, String)>,
}

/// Safely reads `generiert/werte.tex` inside `projekt_canon` (rejecting symlinks/escapes) and
/// returns its raw bytes and parsed macros if the file exists.
fn lies_werte_tex_sicher(projekt_canon: &Path) -> ToolResult<Option<WerteTexGelesen>> {
    let pfad = pruefe_ziel_sicher(projekt_canon, "generiert", "werte.tex")?;
    if !pfad.exists() {
        return Ok(None);
    }
    let bytes = std::fs::read(&pfad)
        .map_err(|e| format!("Fehler: `generiert/werte.tex` nicht lesbar: {e}"))?;
    let text = std::str::from_utf8(&bytes)
        .map_err(|_| "Fehler: `generiert/werte.tex` ist kein gültiges UTF-8.".to_string())?;
    let makros = parse_werte_tex_makros(text);
    Ok(Some(WerteTexGelesen { bytes, makros }))
}

fn makros_zu_json(makros: &[(String, String)]) -> (Vec<String>, Vec<Value>) {
    let namen = makros.iter().map(|(m, _)| m.clone()).collect();
    let details = makros
        .iter()
        .map(|(m, d)| json!({ "makro": m, "definition": d }))
        .collect();
    (namen, details)
}

impl Werkzeuge {
    /// Validates a declarative [`PlotSpec`], atomically writes `plots/<name>.plot.json` inside the
    /// vault project, optionally executes the deterministic Python plot engine via
    /// `lern_core::latex::plots::plot_ausfuehren`, and returns the structured provenance and
    /// generated LaTeX macros from `generiert/werte.tex`.
    pub fn plot_spec_schreiben(
        &self,
        projekt_pfad: &str,
        name: &str,
        spec_val: &Value,
        ausfuehren: bool,
    ) -> ToolResult {
        if let Some(grund) = self.schreibsperre_grund() {
            return Err(format!("Fehler: {grund}"));
        }

        let (projekt_norm, projekt_canon) = pruefe_projekt_pfad(&self.vault, projekt_pfad)?;
        let plot_name = pruefe_plot_name(name)?;

        // Accept `spec` either as a JSON object or as JSON-encoded string (some MCP clients
        // serialize nested objects as strings).
        let mut spec: PlotSpec = match spec_val {
            Value::String(s) => {
                serde_json::from_str(s).map_err(|e| format!("Fehler: Ungültige `PlotSpec`: {e}"))?
            }
            other => serde_json::from_value(other.clone())
                .map_err(|e| format!("Fehler: Ungültige `PlotSpec`: {e}"))?,
        };

        match spec.name.as_deref().map(str::trim) {
            None => spec.name = Some(plot_name.clone()),
            Some(n) if n == plot_name => {}
            Some(andere) => {
                return Err(format!(
                    "Fehler: `spec.name` ({andere:?}) stimmt nicht mit Parameter `name` ({plot_name:?}) überein."
                ));
            }
        }

        // Strict unit requirement: AI must never omit physical units (use `"1"` if dimensionless).
        if spec.x_einheit.trim().is_empty() {
            return Err(
                "Fehler: `spec.x_einheit` darf nicht leer sein (für dimensionslose Größen `\"1\"` angeben)."
                    .into(),
            );
        }
        if spec.template != PlotTemplate::Histogramm && spec.y_einheit.trim().is_empty() {
            return Err(
                "Fehler: `spec.y_einheit` darf für dieses Plot-Template nicht leer sein (für dimensionslose Größen `\"1\"` angeben)."
                    .into(),
            );
        }

        // Validate full spec against `lern_core::latex::plots::validiere_plot_spec`.
        plots::validiere_plot_spec(&projekt_canon, &spec).map_err(fehler("Plot-Spec"))?;

        // Pre-validate derived DAG expressions in Rust so `eval`/invalid syntax is rejected even
        // when `ausfuehren: false` or Python is unavailable.
        for d in &spec.derived {
            pruefe_dag_ausdruck(&d.name, &d.ausdruck)?;
        }

        let spec_datei = format!("{plot_name}.plot.json");
        let spec_ziel = pruefe_ziel_sicher(&projekt_canon, "plots", &spec_datei)?;
        let spec_json = serde_json::to_string_pretty(&spec)
            .map_err(|e| format!("Fehler: Plot-Spec konnte nicht serialisiert werden: {e}"))?;
        write_atomic(&spec_ziel, format!("{spec_json}\n").as_bytes())
            .map_err(fehler("Plot-Spec speichern"))?;

        let spec_rel_projekt = format!("plots/{spec_datei}");
        let spec_pfad_vault = format!("{projekt_norm}/{spec_rel_projekt}");

        if !ausfuehren {
            return pretty(&json!({
                "gespeichert": true,
                "ausgefuehrt": false,
                "runtime_fehlt": false,
                "spec_pfad": spec_pfad_vault,
                "pruefsiegel": Value::Null,
                "provenance": Value::Null,
                "makros": [],
                "makro_details": [],
                "hinweis": "Plot-Spec geprüft und gespeichert (nicht ausgeführt). Für verifizierte LaTeX-Makros mit `ausfuehren: true` ausführen.",
            }));
        }

        let rt = plots::python_runtime_status(self.app_daten.as_deref());
        if !rt.bereit {
            let hinweis = rt.hinweis.clone().unwrap_or_else(|| {
                "Python-Plot-Laufzeit nicht bereit; Plot-Spec wurde gespeichert, aber nicht ausgeführt."
                    .into()
            });
            return pretty(&json!({
                "gespeichert": true,
                "ausgefuehrt": false,
                "runtime_fehlt": true,
                "runtime_status": rt,
                "spec_pfad": spec_pfad_vault,
                "pruefsiegel": Value::Null,
                "provenance": Value::Null,
                "makros": [],
                "makro_details": [],
                "hinweis": hinweis,
            }));
        }

        let erg = plots::plot_ausfuehren(
            &projekt_canon,
            &spec_rel_projekt,
            rt.python_pfad.as_deref(),
            PLOT_STANDARD_TIMEOUT,
        )
        .map_err(fehler("Plot ausführen"))?;

        let werte_text = std::fs::read_to_string(&erg.werte_tex_pfad)
            .map_err(|e| format!("Fehler: `generiert/werte.tex` nicht lesbar: {e}"))?;
        let (makros, makro_details) = makros_zu_json(&parse_werte_tex_makros(&werte_text));

        pretty(&json!({
            "gespeichert": true,
            "ausgefuehrt": true,
            "runtime_fehlt": false,
            "spec_pfad": spec_pfad_vault,
            "pdf_pfad": format!("{projekt_norm}/plots/{plot_name}.pdf"),
            "werte_tex_pfad": format!("{projekt_norm}/generiert/werte.tex"),
            "pruefsiegel": erg.provenance.pruefsiegel,
            "provenance": erg.provenance,
            "makros": makros,
            "makro_details": makro_details,
            "dauer_ms": erg.dauer_ms,
            "hinweis": "Plot-Spec geprüft und deterministisch ausgeführt. Verwende im LaTeX-Text ausschließlich die gelisteten Makros aus `generiert/werte.tex` — tippe niemals Messwerte, Fit-Parameter oder Unsicherheiten manuell ab.",
        }))
    }

    /// Read-only tool: reads `plots/<name>.provenance.json` and the generated LaTeX macros from
    /// `generiert/werte.tex` strictly inside the vault so the tutor can discuss verified results.
    pub fn plot_ergebnis_lesen(&self, projekt_pfad: &str, name: &str) -> ToolResult {
        let (projekt_norm, projekt_canon) = pruefe_projekt_pfad(&self.vault, projekt_pfad)?;
        let plot_name = pruefe_plot_name(name)?;

        // Reject symlinks on provenance before delegating to `lern_core::latex::plots::provenance_lesen`.
        let _ = pruefe_ziel_sicher(
            &projekt_canon,
            "plots",
            &format!("{plot_name}.provenance.json"),
        )?;
        let provenance =
            plots::provenance_lesen(&projekt_canon, &plot_name).map_err(fehler("Plot-Ergebnis"))?;

        let (werte_vorhanden, werte_sha256_aktuell, makros, makro_details) =
            match lies_werte_tex_sicher(&projekt_canon)? {
                Some(gelesen) => {
                    let aktuell = plots::sha256_hex(&gelesen.bytes) == provenance.werte_sha256;
                    let (namen, details) = makros_zu_json(&gelesen.makros);
                    (true, Some(aktuell), namen, details)
                }
                None => (false, None, Vec::new(), Vec::new()),
            };

        pretty(&json!({
            "projekt_pfad": projekt_norm,
            "name": plot_name,
            "provenance_pfad": format!("{projekt_norm}/plots/{plot_name}.provenance.json"),
            "werte_tex_pfad": format!("{projekt_norm}/generiert/werte.tex"),
            "pruefsiegel": provenance.pruefsiegel,
            "provenance": provenance,
            "makros": makros,
            "makro_details": makro_details,
            "werte_tex_vorhanden": werte_vorhanden,
            "werte_sha256_aktuell": werte_sha256_aktuell,
            "hinweis": "Geprüfte Plot-Resultate aus Provenance und `generiert/werte.tex`. Im LaTeX-Text ausschließlich die gelisteten Makros referenzieren, keine Zahlen frei abtippen.",
        }))
    }
}

#[cfg(test)]
mod tests {
    use std::fs;

    use lern_core::latex::plots::{GenerierterWert, PlotProvenance, PruefSiegel};
    use serde_json::{json, Value};

    use super::*;

    fn parse(t: &str) -> Value {
        serde_json::from_str(t).unwrap()
    }

    fn projekt_setup() -> (tempfile::TempDir, Werkzeuge) {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        let daten = vault.root().join("protokoll").join("daten");
        fs::create_dir_all(&daten).unwrap();
        fs::write(
            daten.join("messung.csv"),
            "t,s,ds\n1.0,2.1,0.1\n2.0,4.0,0.1\n3.0,6.2,0.1\n4.0,7.9,0.1\n",
        )
        .unwrap();
        let mut w = Werkzeuge::new(vault);
        w.klick = true;
        (dir, w)
    }

    fn gueltige_spec() -> Value {
        json!({
            "template": "xy_fit",
            "rohdatei": "daten/messung.csv",
            "spalten": { "x": "t", "y": "s", "dy": "ds" },
            "x_einheit": "s",
            "y_einheit": "m",
            "fit": "linear",
            "makro_praefix": "Fock",
            "derived": [
                { "name": "v_calc", "ausdruck": "s / t", "einheit": "m/s" }
            ]
        })
    }

    #[test]
    fn plot_spec_schreiben_writes_valid_spec_and_handles_execution_cleanly() {
        let (_dir, w) = projekt_setup();

        // 1. Write without running Python (`ausfuehren: false`).
        let antwort = parse(
            &w.plot_spec_schreiben("protokoll", "pendel", &gueltige_spec(), false)
                .unwrap(),
        );
        assert_eq!(antwort["gespeichert"], true);
        assert_eq!(antwort["ausgefuehrt"], false);
        assert_eq!(antwort["runtime_fehlt"], false);
        assert_eq!(antwort["spec_pfad"], "protokoll/plots/pendel.plot.json");
        let spec_pfad = w.vault().root().join("protokoll/plots/pendel.plot.json");
        assert!(spec_pfad.is_file());
        let gelesen: PlotSpec =
            serde_json::from_str(&fs::read_to_string(&spec_pfad).unwrap()).unwrap();
        assert_eq!(gelesen.name.as_deref(), Some("pendel"));
        assert_eq!(gelesen.x_einheit, "s");
        assert_eq!(gelesen.y_einheit, "m");

        // 2. Write with `ausfuehren: true`: either runs deterministically (when Python+packages
        //    are present) OR cleanly reports `runtime_fehlt: true` without crashing.
        let lauf = parse(
            &w.plot_spec_schreiben("protokoll", "pendel", &gueltige_spec(), true)
                .unwrap(),
        );
        assert_eq!(lauf["gespeichert"], true);
        if lauf["runtime_fehlt"] == true {
            assert_eq!(lauf["ausgefuehrt"], false);
            assert!(lauf["runtime_status"].is_object());
        } else {
            assert_eq!(lauf["ausgefuehrt"], true);
            assert_eq!(lauf["pruefsiegel"], "ok");
            assert!(lauf["provenance"]["n_punkte"].as_u64().unwrap() >= 4);
            assert!(!lauf["makros"].as_array().unwrap().is_empty());
        }
    }

    #[test]
    fn plot_spec_schreiben_rejects_missing_units_escapes_eval_and_empty_exclusion_reason() {
        let (_dir, w) = projekt_setup();

        // Missing x_einheit
        let mut s = gueltige_spec();
        s["x_einheit"] = json!("");
        let err = w
            .plot_spec_schreiben("protokoll", "p1", &s, false)
            .unwrap_err();
        assert!(err.contains("x_einheit"), "{err}");

        // Missing y_einheit for xy_fit
        let mut s = gueltige_spec();
        s["y_einheit"] = json!("   ");
        let err = w
            .plot_spec_schreiben("protokoll", "p1", &s, false)
            .unwrap_err();
        assert!(err.contains("y_einheit"), "{err}");

        // Histogramm allows empty y_einheit
        let hist = json!({
            "template": "histogramm",
            "rohdatei": "daten/messung.csv",
            "spalten": { "x": "t" },
            "x_einheit": "s"
        });
        assert!(w
            .plot_spec_schreiben("protokoll", "hist", &hist, false)
            .is_ok());

        // Path outside daten/
        let mut s = gueltige_spec();
        s["rohdatei"] = json!("../geheim.csv");
        let err = w
            .plot_spec_schreiben("protokoll", "p1", &s, false)
            .unwrap_err();
        assert!(err.contains("rohdatei"), "{err}");

        // Vault escape via projekt_pfad
        for bad_proj in ["../draussen", "/etc", ".git", "protokoll/../protokoll", ""] {
            assert!(
                w.plot_spec_schreiben(bad_proj, "p1", &gueltige_spec(), false)
                    .is_err(),
                "projekt_pfad should fail: {bad_proj:?}"
            );
        }

        // Invalid plot name
        for bad_name in ["../evil", "a/b", ".hidden", "con", "mit leerzeichen", ""] {
            assert!(
                w.plot_spec_schreiben("protokoll", bad_name, &gueltige_spec(), false)
                    .is_err(),
                "name should fail: {bad_name:?}"
            );
        }

        // `eval(...)` / forbidden DAG expression
        for bad_expr in [
            "eval('1+1')",
            "__import__('os').system('id')",
            "open('daten/messung.csv')",
            "unknown_fn(t)",
            "t + (s",
        ] {
            let mut s = gueltige_spec();
            s["derived"] = json!([{ "name": "evil", "ausdruck": bad_expr }]);
            assert!(
                w.plot_spec_schreiben("protokoll", "p1", &s, false).is_err(),
                "derived expression should fail: {bad_expr:?}"
            );
        }

        // Missing excluded_points rationale
        let mut s = gueltige_spec();
        s["excluded_points"] = json!([{ "index": 0, "grund": "   " }]);
        let err = w
            .plot_spec_schreiben("protokoll", "p1", &s, false)
            .unwrap_err();
        assert!(err.contains("Begründung") || err.contains("grund"), "{err}");

        // Write permission enforced when klick == false and bridge toggle is off
        let mut w_ro = Werkzeuge::new(w.vault().clone());
        w_ro.klick = false;
        assert!(w_ro
            .plot_spec_schreiben("protokoll", "p1", &gueltige_spec(), false)
            .is_err());
    }

    #[test]
    fn plot_ergebnis_lesen_returns_provenance_and_generated_macros() {
        let (_dir, w) = projekt_setup();
        let proj = w.vault().root().join("protokoll");
        let plots_dir = proj.join("plots");
        let gen_dir = proj.join("generiert");
        fs::create_dir_all(&plots_dir).unwrap();
        fs::create_dir_all(&gen_dir).unwrap();

        let werte = vec![
            GenerierterWert {
                makro: "FockGNull".into(),
                wert: 9.81,
                unsicherheit: 0.05,
                einheit: "m/s^2".into(),
            },
            GenerierterWert {
                makro: "FockChiRed".into(),
                wert: 1.12,
                unsicherheit: 0.10,
                einheit: "".into(),
            },
        ];
        let werte_sha = plots::schreibe_werte_tex(
            &gen_dir.join("werte.tex"),
            "pendel",
            &werte,
            "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        )
        .unwrap();

        let prov = PlotProvenance {
            runner_version: plots::PLOT_RUNNER_VERSION.into(),
            rohdatei_sha256: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
                .into(),
            spec_sha256: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb".into(),
            werte_sha256: werte_sha,
            n_punkte: 12,
            n_ausgeschlossen: 1,
            x_min: Some(1.0),
            x_max: Some(12.0),
            y_min: Some(2.0),
            y_max: Some(24.0),
            chi2_red: Some(1.12),
            freiheitsgrade: Some(10),
            pruefsiegel: PruefSiegel::Ok,
            fehler: vec![],
            import_bericht: None,
            dag_knoten: vec![],
            unsicherheiten: vec![],
        };
        fs::write(
            plots_dir.join("pendel.provenance.json"),
            serde_json::to_string_pretty(&prov).unwrap(),
        )
        .unwrap();

        // Works even in read-only mode (klick == false).
        let w_ro = Werkzeuge::new(w.vault().clone());
        let erg = parse(&w_ro.plot_ergebnis_lesen("protokoll", "pendel").unwrap());
        assert_eq!(erg["pruefsiegel"], "ok");
        assert_eq!(erg["provenance"]["n_punkte"], 12);
        assert_eq!(erg["provenance"]["freiheitsgrade"], 10);
        assert_eq!(erg["provenance"]["fehler"], json!([]));
        assert_eq!(erg["werte_tex_vorhanden"], true);
        assert_eq!(erg["werte_sha256_aktuell"], true);
        let makros: Vec<&str> = erg["makros"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(Value::as_str)
            .collect();
        assert_eq!(makros, vec!["\\FockGNull", "\\FockChiRed"]);
        assert_eq!(erg["makro_details"][0]["makro"], "\\FockGNull");
        assert!(erg["makro_details"][0]["definition"]
            .as_str()
            .unwrap()
            .contains("\\SI{"));

        // Rejects path traversal and missing provenance.
        assert!(w_ro.plot_ergebnis_lesen("../draussen", "pendel").is_err());
        assert!(w_ro
            .plot_ergebnis_lesen("protokoll", "gibt_es_nicht")
            .is_err());
    }
}
