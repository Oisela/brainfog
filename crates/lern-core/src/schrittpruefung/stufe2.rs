//! Level-2 step checker (#2347): a local SymPy helper (BSD) in a Python 3 subprocess, used only
//! where Level 1 answers [`PruefUrteil::Unentscheidbar`] (integrals, limits, derivatives, `≈`).
//!
//! Input is plain SymPy syntax (`integrate(2*x, x) = x^2 + C`, `limit(sin(x)/x, x, 0) = 1`,
//! `sin(x) ≈ x`), never LaTeX. It is sanitised here before it leaves the process, parsed in
//! Python with `parse_expr` against a positive list, and the child is killed after [`FRIST`].
//! Without Python 3 or `sympy` the result is [`SympyUrteil::NichtVerfuegbar`], never a panic.

use std::io::{Read, Write};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use serde::Deserialize;

use super::{befund, pruefe_kette, Fehlerklasse, MatheKontext, PruefUrteil};

const SKRIPT: &str = include_str!("stufe2.py");
/// Hard wall-clock limit for one SymPy run (including the SymPy import).
const FRIST: Duration = Duration::from_secs(3);
/// Exit code of the Windows Microsoft Store `python.exe`/`python3.exe` app execution alias.
const STORE_STUB_EXIT_CODE: i32 = 9009;
const MAX_SCHRITT_LAENGE: usize = 500;
const MAX_SCHRITTE: usize = 32;
/// Names that never reach Python, even though the Python side has no builtins.
const VERBOTENE_NAMEN: &[&str] = &[
    "import",
    "open",
    "exec",
    "eval",
    "compile",
    "lambda",
    "globals",
    "locals",
    "getattr",
    "setattr",
    "vars",
    "input",
    "breakpoint",
    "file",
    "os",
    "sys",
    "subprocess",
];

/// Verdict of the SymPy helper alone.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(tag = "urteil", rename_all = "snake_case")]
pub enum SympyUrteil {
    Korrekt,
    Falsch { schritt_index: usize },
    Unbekannt { grund: String },
    NichtVerfuegbar { grund: String },
}

fn unbekannt(grund: impl Into<String>) -> SympyUrteil {
    SympyUrteil::Unbekannt {
        grund: grund.into(),
    }
}

/// Level 1 first; only an undecidable chain goes to SymPy. If SymPy cannot decide either (or is
/// missing), the Level-1 verdict stays, with the Level-2 reason appended.
pub fn pruefe_kette_stufe2(schritte: &[&str], kontext: Option<&MatheKontext>) -> PruefUrteil {
    let stufe1 = pruefe_kette(schritte, kontext);
    let PruefUrteil::Unentscheidbar {
        schritt_index,
        grund,
    } = stufe1
    else {
        return stufe1;
    };
    match pruefe_mit_sympy(schritte) {
        SympyUrteil::Korrekt => PruefUrteil::Korrekt,
        SympyUrteil::Falsch { schritt_index } => befund(schritt_index, Fehlerklasse::Aequivalenz),
        SympyUrteil::Unbekannt { grund: g2 } | SympyUrteil::NichtVerfuegbar { grund: g2 } => {
            PruefUrteil::Unentscheidbar {
                schritt_index,
                grund: format!("{grund} Stufe 2: {g2}"),
            }
        }
    }
}

fn python_kandidaten_fuer(windows: bool) -> &'static [(&'static str, &'static [&'static str])] {
    if windows {
        &[("py", &["-3"]), ("python", &[]), ("python3", &[])]
    } else {
        &[("python3", &[]), ("python", &[])]
    }
}

fn python_kandidaten() -> &'static [(&'static str, &'static [&'static str])] {
    #[cfg(windows)]
    {
        python_kandidaten_fuer(true)
    }
    #[cfg(not(windows))]
    {
        python_kandidaten_fuer(false)
    }
}

/// Checks a chain with the local SymPy helper only.
pub fn pruefe_mit_sympy(schritte: &[&str]) -> SympyUrteil {
    if let Err(grund) = pruefe_eingabe(schritte) {
        return unbekannt(grund);
    }
    let eingabe = serde_json::json!({ "schritte": schritte }).to_string();
    fuehre_mit_kandidaten(python_kandidaten(), &["-I", "-c", SKRIPT], &eingabe, FRIST)
}

fn fuehre_mit_kandidaten(
    kandidaten: &[(&str, &[&str])],
    skript_args: &[&str],
    eingabe: &str,
    frist: Duration,
) -> SympyUrteil {
    let mut letzter_fehler = None;
    for &(programm, vor_args) in kandidaten {
        let mut cmd = Command::new(programm);
        cmd.args(vor_args).args(skript_args);
        crate::sync::ohne_konsole(&mut cmd);
        match fuehre_aus(cmd, eingabe, frist) {
            Ok(ausgabe) => return lies_antwort(&ausgabe),
            Err(SympyUrteil::NichtVerfuegbar { grund }) => letzter_fehler = Some(grund),
            Err(urteil) => return urteil,
        }
    }
    SympyUrteil::NichtVerfuegbar {
        grund: letzter_fehler.unwrap_or_else(|| "Kein Python-Interpreter gefunden.".into()),
    }
}

fn ist_nicht_verfuegbar_exit(code: Option<i32>, ausgabe: &str) -> bool {
    matches!(code, Some(STORE_STUB_EXIT_CODE))
        || matches!(code, Some(c) if c != 0 && ausgabe.trim().is_empty())
}

/// Trust boundary: only short steps of plain math characters, no dunder, no attribute access,
/// no dangerous names.
fn pruefe_eingabe(schritte: &[&str]) -> Result<(), String> {
    if schritte.len() > MAX_SCHRITTE {
        return Err("Zu viele Schritte für Stufe 2.".into());
    }
    for (i, s) in schritte.iter().enumerate() {
        if s.len() > MAX_SCHRITT_LAENGE {
            return Err(format!("Schritt {i} ist für Stufe 2 zu lang."));
        }
        if let Some(c) = s
            .chars()
            .find(|c| !(c.is_ascii_alphanumeric() || " +-*/^().,=_≈".contains(*c)))
        {
            return Err(format!(
                "Schritt {i} enthält das unzulässige Zeichen `{c}`."
            ));
        }
        if s.contains("__") {
            return Err(format!("Schritt {i} enthält `__`."));
        }
        // Python also reads `x. func` as attribute access, so skip blanks after the dot.
        if s.split('.').skip(1).any(|t| {
            t.trim_start_matches(' ')
                .starts_with(|c: char| c.is_ascii_alphabetic() || c == '_')
        }) {
            return Err(format!("Schritt {i} greift auf ein Attribut zu."));
        }
        if let Some(n) = s
            .split(|c: char| !(c.is_ascii_alphanumeric() || c == '_'))
            .find(|n| VERBOTENE_NAMEN.contains(n))
        {
            return Err(format!("Schritt {i} enthält den unzulässigen Namen `{n}`."));
        }
    }
    Ok(())
}

/// Runs `cmd` with `eingabe` on stdin; kills it after `frist`. Spawn or stub failure = not available.
fn fuehre_aus(mut cmd: Command, eingabe: &str, frist: Duration) -> Result<String, SympyUrteil> {
    let programm = cmd.get_program().to_string_lossy().into_owned();
    let mut kind = cmd
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| SympyUrteil::NichtVerfuegbar {
            grund: format!("{programm} nicht startbar ({e})."),
        })?;
    // Input is at most a few KiB, below any pipe buffer; a child that exits early gives BrokenPipe.
    if let Some(mut stdin) = kind.stdin.take() {
        let _ = stdin.write_all(eingabe.as_bytes());
    }
    let start = Instant::now();
    let status = loop {
        match kind.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if start.elapsed() < frist => std::thread::sleep(Duration::from_millis(10)),
            _ => {
                let _ = kind.kill();
                let _ = kind.wait();
                return Err(unbekannt("Zeitlimit überschritten."));
            }
        }
    };
    let mut ausgabe = String::new();
    if let Some(stdout) = kind.stdout.take() {
        let _ = stdout.take(64 * 1024).read_to_string(&mut ausgabe);
    }
    if ist_nicht_verfuegbar_exit(status.code(), &ausgabe) {
        let code = status.code().unwrap_or_default();
        let grund = if code == STORE_STUB_EXIT_CODE {
            format!("{programm} ist ein Microsoft-Store-Stub (Exit-Code {code}).")
        } else {
            format!("{programm} nicht verfügbar (Exit-Code {code}).")
        };
        return Err(SympyUrteil::NichtVerfuegbar { grund });
    }
    Ok(ausgabe)
}

fn lies_antwort(ausgabe: &str) -> SympyUrteil {
    serde_json::from_str(ausgabe.trim())
        .unwrap_or_else(|_| unbekannt("Antwort von Stufe 2 nicht lesbar."))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sympy_da() -> bool {
        let laeuft = |programm: &str, vor_args: &[&str], code: &str| {
            let mut cmd = Command::new(programm);
            cmd.args(vor_args)
                .args(["-I", "-c", code])
                .stdout(Stdio::null())
                .stderr(Stdio::null());
            crate::sync::ohne_konsole(&mut cmd);
            cmd.status().is_ok_and(|s| s.success())
        };
        let da = python_kandidaten()
            .iter()
            .find(|&&(p, args)| laeuft(p, args, ""))
            .is_some_and(|&(p, args)| laeuft(p, args, "import sympy"));
        if !da {
            eprintln!("SymPy fehlt, End-to-End-Test übersprungen.");
        }
        da
    }

    #[test]
    fn antwort_json_wird_gelesen() {
        assert_eq!(
            lies_antwort(r#"{"urteil":"korrekt"}"#),
            SympyUrteil::Korrekt
        );
        assert_eq!(
            lies_antwort("{\"urteil\":\"falsch\",\"schritt_index\":2}\n"),
            SympyUrteil::Falsch { schritt_index: 2 }
        );
        assert!(matches!(
            lies_antwort(r#"{"urteil":"nicht_verfuegbar","grund":"x"}"#),
            SympyUrteil::NichtVerfuegbar { .. }
        ));
        assert!(matches!(lies_antwort(""), SympyUrteil::Unbekannt { .. }));
        assert!(matches!(
            lies_antwort("Traceback"),
            SympyUrteil::Unbekannt { .. }
        ));
    }

    #[test]
    fn sanitizer_blockt_gefaehrliches() {
        for boese in [
            "__import__('os')",
            "x.__class__",
            "open(x)",
            "x + eval(y)",
            "lambda x: x",
            "x.func",
            "x. func",
            "x; y",
            "\\int x dx",
            "x # y",
            "x[0]",
            "'x'",
        ] {
            assert!(pruefe_eingabe(&[boese]).is_err(), "{boese} nicht geblockt");
            assert!(matches!(
                pruefe_mit_sympy(&[boese]),
                SympyUrteil::Unbekannt { .. }
            ));
        }
        assert!(pruefe_eingabe(&[&"x+".repeat(300)]).is_err());
        assert!(pruefe_eingabe(&["x"; MAX_SCHRITTE + 1]).is_err());
        assert!(pruefe_eingabe(&[
            "integrate(2*x, x) = x^2 + C",
            "limit(sin(x)/x, x, 0) = 1",
            "sin(phi) ≈ phi",
            "= 0.5 * m_1 * v^2",
        ])
        .is_ok());
    }

    #[test]
    fn fehlendes_programm_ist_nicht_verfuegbar() {
        let cmd = Command::new("gibt-es-nicht-stufe2-python");
        assert!(matches!(
            fuehre_aus(cmd, "{}", FRIST),
            Err(SympyUrteil::NichtVerfuegbar { .. })
        ));
    }

    #[test]
    fn kandidaten_reihenfolge_windows_und_unix() {
        assert_eq!(
            python_kandidaten_fuer(true),
            &[
                ("py", &["-3"][..]),
                ("python", &[][..]),
                ("python3", &[][..])
            ]
        );
        assert_eq!(
            python_kandidaten_fuer(false),
            &[("python3", &[][..]), ("python", &[][..])]
        );
        assert_eq!(python_kandidaten(), python_kandidaten_fuer(cfg!(windows)));
    }

    #[test]
    fn store_stub_und_leer_fehler_exit_erkannt() {
        assert!(ist_nicht_verfuegbar_exit(Some(STORE_STUB_EXIT_CODE), ""));
        assert!(ist_nicht_verfuegbar_exit(
            Some(STORE_STUB_EXIT_CODE),
            "Python was not found"
        ));
        assert!(ist_nicht_verfuegbar_exit(Some(103), ""));
        assert!(ist_nicht_verfuegbar_exit(Some(1), " \n "));
        assert!(!ist_nicht_verfuegbar_exit(Some(1), "Traceback"));
        assert!(!ist_nicht_verfuegbar_exit(Some(0), ""));
        assert!(!ist_nicht_verfuegbar_exit(
            Some(0),
            r#"{"urteil":"korrekt"}"#
        ));
        assert!(!ist_nicht_verfuegbar_exit(None, ""));
    }

    #[test]
    fn kandidaten_alle_nicht_verfuegbar() {
        assert!(matches!(
            fuehre_mit_kandidaten(
                &[
                    ("gibt-es-nicht-stufe2-a", &[]),
                    ("gibt-es-nicht-stufe2-b", &["-3"]),
                ],
                &["-I", "-c", "pass"],
                "{}",
                FRIST,
            ),
            SympyUrteil::NichtVerfuegbar { .. }
        ));
        assert!(matches!(
            fuehre_mit_kandidaten(&[], &[], "{}", FRIST),
            SympyUrteil::NichtVerfuegbar { .. }
        ));
    }

    #[cfg(unix)]
    #[test]
    fn kandidaten_fallback_bei_not_found_und_fehler_exit() {
        let kandidaten: &[(&str, &[&str])] = &[
            ("gibt-es-nicht-stufe2-python", &[]),
            ("sh", &["-c", "exit 1", "sh"]),
            (
                "sh",
                &[
                    "-c",
                    r#"test "$1" = "-3" && test "$2" = "-I" && printf '{"urteil":"korrekt"}'"#,
                    "sh",
                    "-3",
                ],
            ),
        ];
        assert_eq!(
            fuehre_mit_kandidaten(kandidaten, &["-I"], "{}", FRIST),
            SympyUrteil::Korrekt
        );
    }

    #[cfg(unix)]
    #[test]
    fn kandidaten_stoppt_bei_echter_antwort_und_zeitlimit() {
        let ohne_sympy: &[(&str, &[&str])] = &[
            (
                "sh",
                &[
                    "-c",
                    r#"printf '{"urteil":"nicht_verfuegbar","grund":"SymPy ist nicht installiert."}'"#,
                    "sh",
                ],
            ),
            ("sh", &["-c", r#"printf '{"urteil":"korrekt"}'"#, "sh"]),
        ];
        assert_eq!(
            fuehre_mit_kandidaten(ohne_sympy, &[], "{}", FRIST),
            SympyUrteil::NichtVerfuegbar {
                grund: "SymPy ist nicht installiert.".into(),
            }
        );

        let leere_antwort: &[(&str, &[&str])] = &[
            ("sh", &["-c", "exit 0", "sh"]),
            ("sh", &["-c", r#"printf '{"urteil":"korrekt"}'"#, "sh"]),
        ];
        assert!(matches!(
            fuehre_mit_kandidaten(leere_antwort, &[], "{}", FRIST),
            SympyUrteil::Unbekannt { .. }
        ));

        let zeitlimit: &[(&str, &[&str])] = &[
            ("sleep", &["10"]),
            ("sh", &["-c", r#"printf '{"urteil":"korrekt"}'"#, "sh"]),
        ];
        assert_eq!(
            fuehre_mit_kandidaten(zeitlimit, &[], "{}", Duration::from_millis(150)),
            unbekannt("Zeitlimit überschritten.")
        );
    }

    #[cfg(unix)]
    #[test]
    fn zeitlimit_beendet_den_prozess() {
        let mut cmd = Command::new("sleep");
        cmd.arg("10");
        let start = Instant::now();
        assert_eq!(
            fuehre_aus(cmd, "{}", Duration::from_millis(200)),
            Err(unbekannt("Zeitlimit überschritten."))
        );
        assert!(start.elapsed() < Duration::from_secs(5));
    }

    #[test]
    fn stufe1_entscheidbares_geht_nicht_an_stufe2() {
        // Level 1 decides these itself, with or without SymPy.
        assert_eq!(
            pruefe_kette_stufe2(&["(a + b)^2", "a^2 + 2 a b + b^2"], None),
            PruefUrteil::Korrekt
        );
        assert!(matches!(
            pruefe_kette_stufe2(&["(a + b)^2", "a^2 + b^2"], None),
            PruefUrteil::Fehler(_)
        ));
    }

    #[test]
    fn ohne_entscheidung_bleibt_stufe1_unentscheidbar() {
        // LaTeX never passes the sanitizer, so this works with and without SymPy.
        match pruefe_kette_stufe2(&[r"\int_0^1 2x \, dx = 1"], None) {
            PruefUrteil::Unentscheidbar {
                schritt_index,
                grund,
            } => {
                assert_eq!(schritt_index, 0);
                assert!(grund.contains("Stufe 2:"), "{grund}");
            }
            other => panic!("erwartet Unentscheidbar, war {other:?}"),
        }
    }

    #[test]
    fn e2e_integral_grenzwert_ableitung_naeherung() {
        if !sympy_da() {
            return;
        }
        for kette in [
            &["diff(x^3, x) = 3*x^2"][..],
            &["integrate(2*x, x) = x^2 + C"],
            &["integrate(2*x, (x, 0, 1))", "= 1"],
            &["limit(sin(x)/x, x, 0) = 1"],
            &["sin(x) ≈ x"],
            &["cos(x) ≈ 1 - x^2/2"],
            &["F = -m*g*sin(phi)", "≈ -m*g*phi"],
            &["F = -m*g*sin(phi)", "F ≈ -m*g*phi"],
            &["v = diff(t^2, t)", "v = 2*t"],
            &["W = integrate(2*x, x)", "W = x^2 + C"],
        ] {
            assert_eq!(
                pruefe_kette_stufe2(kette, None),
                PruefUrteil::Korrekt,
                "{kette:?}"
            );
        }
    }

    #[test]
    fn e2e_falscher_schritt_ist_falsch() {
        if !sympy_da() {
            return;
        }
        for (kette, index) in [
            (&["diff(x^3, x) = x^2"][..], 0),
            (&["integrate(2*x, x) = x^2/2"], 0),
            (&["integrate(2*x, (x, 0, 1))", "= 2"], 1),
            (&["limit(sin(x)/x, x, 0) = 0"], 0),
            (&["sin(x) ≈ 2*x"], 0),
            (&["cos(x) ≈ 1 - x^2"], 0),
            (&["v = diff(t^2, t)", "v = t"], 1),
        ] {
            match pruefe_kette_stufe2(kette, None) {
                PruefUrteil::Fehler(b) => {
                    assert_eq!(b.schritt_index, index, "{kette:?}");
                    assert_eq!(b.fehlerklasse, Fehlerklasse::Aequivalenz);
                }
                other => panic!("{kette:?}: erwartet Fehler, war {other:?}"),
            }
        }
    }
}
