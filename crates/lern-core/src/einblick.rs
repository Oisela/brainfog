//! "Einblick" in the settings: what ran and what stands. Pure display from what is there, so a
//! look never changes anything (`docs/format/verlauf.md`).
//!
//! What does not belong here on purpose: keys, the address of the remote, the calendar address.
//! `.lern/` is read only for the switch of the bridge, like the page of the bridge does.

use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;

use serde::Serialize;
use serde_json::Value;

use crate::error::Result;
use crate::gehirn::Gehirn;
use crate::log;
use crate::objekte::{self, Typ};
use crate::{bruecke, ki, sync, Vault};

/// The flat folders with event logs, in the order of the page.
const LOGS: [&str; 11] = [
    "sitzungen",
    "reviews",
    "fortschritt",
    "journal",
    "bruecke",
    "ausgaben",
    "notizen-vorschlaege",
    "handschrift",
    "erfahrungen",
    "schreiben",
    "lernregeln",
];
const LETZTE_AKTIONEN: usize = 5;
const LETZTE_AUFRUFE: usize = 8;
/// A vault with a hundred warnings does not need a hundred lines to say so.
const MAX_FEHLER: usize = 20;
/// The end of the app log the page shows; the whole file is on the device.
const APPLOG_ZEILEN: usize = 40;
/// Measured tutor turns in the table (as `lern tutor-zeiten`).
const ZEITEN_ZUEGE: usize = 50;

/// Measurements and quiet failures of this device (`applog`), and the tutor's times (TW1), to
/// copy and send from a release build.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "EinblickAppLog.ts"))]
pub struct EinblickAppLog {
    /// The file, absolute: to attach it whole.
    pub datei: String,
    /// The newest lines, oldest first.
    pub zeilen: Vec<String>,
    /// Median and p90 of the last measured tutor turns; `None` before the first.
    pub tutor_zeiten: Option<String>,
}

/// How many objects of one type the vault holds; `typ` as in the frontmatter.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "EinblickZahl.ts"))]
pub struct EinblickZahl {
    pub typ: String,
    pub anzahl: u32,
}

/// One folder of logs.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "EinblickLog.ts"))]
pub struct EinblickLog {
    pub ordner: String,
    pub ereignisse: u32,
    pub unlesbar: u32,
    /// The newest event, ISO.
    pub zuletzt: Option<String>,
}

/// A write of the bridge, without what only a program needs.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "EinblickSchreibaktion.ts"))]
pub struct EinblickSchreibaktion {
    pub t: String,
    pub werkzeug: String,
    pub aktion: String,
    pub pfad: String,
    pub client: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "EinblickBruecke.ts"))]
pub struct EinblickBruecke {
    /// The learner allowed writing on this device.
    pub schreiben: bool,
    /// Writes of all devices.
    pub aktionen: u32,
    pub letzte: Vec<EinblickSchreibaktion>,
}

/// Paid calls of one purpose and model.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "EinblickKiPosten.ts"))]
pub struct EinblickKiPosten {
    pub zweck: String,
    pub modell: String,
    pub aufrufe: u32,
    pub kosten_usd: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "EinblickKiAufruf.ts"))]
pub struct EinblickKiAufruf {
    pub t: String,
    pub zweck: String,
    pub modell: String,
    pub kosten_usd: f64,
    /// No closing line: the call counts with what was reserved for it.
    pub offen: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "EinblickKi.ts"))]
pub struct EinblickKi {
    /// `None` if `ki.json` cannot be read.
    pub budget_usd: Option<f64>,
    /// What `budget_usd` applies to (`None`: the whole history); `ausgegeben_usd` is always
    /// the whole history.
    pub zeitraum: Option<ki::Zeitraum>,
    pub ausgegeben_usd: f64,
    pub aufrufe: u32,
    pub offen: u32,
    /// The most expensive first.
    pub posten: Vec<EinblickKiPosten>,
    /// The newest first.
    pub letzte: Vec<EinblickKiAufruf>,
}

/// Something that went wrong and stays visible. `ort`: a file or a part of the app.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "EinblickFehler.ts"))]
pub struct EinblickFehler {
    pub ort: String,
    pub text: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Einblick.ts"))]
pub struct Einblick {
    pub vault: String,
    pub geraet: Option<String>,
    pub objekte: Vec<EinblickZahl>,
    pub logs: Vec<EinblickLog>,
    /// The last time this device talked to the remote, ISO.
    pub sync_zuletzt: Option<String>,
    pub bruecke: EinblickBruecke,
    pub ki: EinblickKi,
    pub fehler: Vec<EinblickFehler>,
    /// So many more, past the first [`MAX_FEHLER`].
    pub fehler_weitere: u32,
    pub app_log: EinblickAppLog,
}

fn zahl(n: usize) -> u32 {
    u32::try_from(n).unwrap_or(u32::MAX)
}

/// A path as the learner knows it: from the vault on.
fn relativ(root: &Path, pfad: &Path) -> String {
    let p = pfad.strip_prefix(root).unwrap_or(pfad);
    p.to_string_lossy().replace('\\', "/")
}

fn logs(vault: &Vault, fehler: &mut BTreeSet<EinblickFehler>) -> Result<Vec<EinblickLog>> {
    let mut out = Vec::new();
    for ordner in LOGS {
        let gelesen = log::read_shared(&vault.path(ordner))?;
        for (datei, zeile) in &gelesen.skipped {
            fehler.insert(EinblickFehler {
                ort: relativ(vault.root(), datei),
                text: format!("Zeile {zeile} ist unlesbar."),
            });
        }
        let zuletzt = gelesen
            .events
            .iter()
            .rev()
            .find_map(|e| e.get("t").and_then(Value::as_str))
            .filter(|t| chrono::DateTime::parse_from_rfc3339(t).is_ok())
            .map(str::to_string);
        out.push(EinblickLog {
            ordner: ordner.to_string(),
            ereignisse: zahl(gelesen.events.len()),
            unlesbar: zahl(gelesen.skipped.len()),
            zuletzt,
        });
    }
    Ok(out)
}

fn objekte_zaehlen(
    vault: &Vault,
    fehler: &mut BTreeSet<EinblickFehler>,
) -> Result<Vec<EinblickZahl>> {
    let mut out = Vec::new();
    for typ in Typ::ALL {
        let (liste, warnungen) = objekte::list(vault, typ)?;
        // One broken file is reported for every type: the set keeps it once.
        for w in warnungen {
            fehler.insert(EinblickFehler {
                ort: relativ(vault.root(), &w.path),
                text: w.message,
            });
        }
        out.push(EinblickZahl {
            typ: typ.as_str().to_string(),
            anzahl: zahl(liste.len()),
        });
    }
    Ok(out)
}

#[derive(Default)]
struct KiAufruf {
    t: Option<String>,
    zweck: String,
    modell: String,
    fertig: Option<f64>,
    reserviert: f64,
}

fn ki_stand(vault: &Vault, fehler: &mut BTreeSet<EinblickFehler>) -> Result<EinblickKi> {
    let events_log = log::read_shared(&vault.path(ki::ORDNER_AUSGABEN))?;
    let events = &events_log.events;
    let mut aufrufe: BTreeMap<String, KiAufruf> = BTreeMap::new();
    for e in events {
        if e.get("art").and_then(Value::as_str) != Some("ki") {
            continue;
        }
        let feld = |k: &str| e.get(k).and_then(Value::as_str);
        let Some(id) = feld("aufruf") else {
            continue;
        };
        let a = aufrufe.entry(id.to_string()).or_default();
        let kosten = ki::kosten_aus_ereignis(e);
        a.zweck = feld("zweck").unwrap_or_default().to_string();
        a.modell = feld("modell").unwrap_or_default().to_string();
        // Events come ordered by time: the end of a call is its last line.
        a.t = feld("t").map(str::to_string);
        if feld("zustand") == Some("fertig") {
            a.fertig = Some(kosten);
        } else {
            a.reserviert = a.reserviert.max(kosten);
        }
    }

    let mut posten: BTreeMap<(String, String), (u32, f64)> = BTreeMap::new();
    let mut liste: Vec<EinblickKiAufruf> = aufrufe
        .into_values()
        .map(|a| {
            let kosten_usd = a.fertig.unwrap_or(a.reserviert);
            let p = posten
                .entry((a.zweck.clone(), a.modell.clone()))
                .or_default();
            p.0 += 1;
            p.1 += kosten_usd;
            EinblickKiAufruf {
                t: a.t.unwrap_or_default(),
                zweck: a.zweck,
                modell: a.modell,
                kosten_usd,
                offen: a.fertig.is_none(),
            }
        })
        .collect();
    let aufrufe = zahl(liste.len());
    let offen = zahl(liste.iter().filter(|a| a.offen).count());
    if offen > 0 {
        fehler.insert(EinblickFehler {
            ort: "KI-Aufrufe".into(),
            text: format!("{offen} ohne Abschluss, gezählt mit dem, was für sie reserviert war."),
        });
    }
    liste.sort_by(|a, b| b.t.cmp(&a.t));
    liste.truncate(LETZTE_AUFRUFE);

    let mut posten: Vec<EinblickKiPosten> = posten
        .into_iter()
        .map(
            |((zweck, modell), (aufrufe, kosten_usd))| EinblickKiPosten {
                zweck,
                modell,
                aufrufe,
                kosten_usd,
            },
        )
        .collect();
    posten.sort_by(|a, b| b.kosten_usd.total_cmp(&a.kosten_usd));

    let (budget_usd, zeitraum) = match ki::einstellungen(vault) {
        Ok(e) => (Some(e.budget_usd), e.zeitraum),
        Err(e) => {
            fehler.insert(EinblickFehler {
                ort: ki::DATEI_EINSTELLUNGEN.into(),
                text: e.to_string(),
            });
            (None, None)
        }
    };
    let ausgegeben_usd = match ki::ausgegeben_usd(vault) {
        Ok(a) => a,
        Err(e) => {
            fehler.insert(EinblickFehler {
                ort: ki::ORDNER_AUSGABEN.into(),
                text: e.to_string(),
            });
            0.0
        }
    };
    Ok(EinblickKi {
        budget_usd,
        zeitraum,
        ausgegeben_usd,
        aufrufe,
        offen,
        posten,
        letzte: liste,
    })
}

fn bruecke_stand(vault: &Vault) -> Result<EinblickBruecke> {
    let spur = bruecke::spur_lesen(vault, usize::MAX)?;
    Ok(EinblickBruecke {
        schreiben: bruecke::schreiben_erlaubt(vault),
        aktionen: zahl(spur.len()),
        letzte: spur
            .into_iter()
            .take(LETZTE_AKTIONEN)
            .map(|s| EinblickSchreibaktion {
                t: s.t,
                werkzeug: s.werkzeug,
                aktion: s.aktion,
                pfad: s.pfad,
                client: s.client,
            })
            .collect(),
    })
}

/// What the page shows. Only reads.
pub fn einblick(vault: &Vault) -> Result<Einblick> {
    let mut fehler = BTreeSet::new();
    let objekte = objekte_zaehlen(vault, &mut fehler)?;
    let logs = logs(vault, &mut fehler)?;
    let ki = ki_stand(vault, &mut fehler)?;
    let g = Gehirn::laden(vault)?;
    for w in &g.warnungen {
        fehler.insert(EinblickFehler {
            ort: "Gehirn".into(),
            text: w.to_string(),
        });
    }
    if !g.zyklen.is_empty() {
        fehler.insert(EinblickFehler {
            ort: "Gehirn".into(),
            text: format!("{} Zirkel in den Begründungen.", g.zyklen.len()),
        });
    }
    let mut fehler: Vec<EinblickFehler> = fehler.into_iter().collect();
    let fehler_weitere = zahl(fehler.len().saturating_sub(MAX_FEHLER));
    fehler.truncate(MAX_FEHLER);
    Ok(Einblick {
        vault: vault.root().display().to_string(),
        geraet: vault.device().ok().flatten(),
        objekte,
        logs,
        sync_zuletzt: sync::letzter_abgleich(vault.root()).map(|t| t.to_rfc3339()),
        bruecke: bruecke_stand(vault)?,
        ki,
        fehler,
        fehler_weitere,
        app_log: app_log(vault),
    })
}

fn app_log(vault: &Vault) -> EinblickAppLog {
    let z = crate::gefuehrt::zeiten::auswerten(vault, ZEITEN_ZUEGE).ok();
    EinblickAppLog {
        datei: crate::applog::pfad(vault).display().to_string(),
        zeilen: crate::applog::letzte(vault, APPLOG_ZEILEN),
        tutor_zeiten: z
            .filter(|z| z.zuege > 0)
            .map(|z| crate::gefuehrt::zeiten::tabelle(&z)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::bruecke::SpurNeu;
    use serde_json::json;
    use std::fs;
    use tempfile::TempDir;

    const KNOTEN: &str = "01M61H2D000000000000000K01";

    fn vault() -> (TempDir, Vault) {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("test").unwrap();
        (dir, v)
    }

    fn logge(v: &Vault, ordner: &str, wert: Value) {
        log::append(&v.path(ordner), "test", wert.as_object().unwrap().clone()).unwrap();
    }

    fn ki_zeile(aufruf: &str, zustand: &str, t: &str, ein: u64, aus: u64) -> Value {
        json!({
            "art": "ki", "aufruf": aufruf, "zustand": zustand, "zweck": "tutor",
            "modell": "claude-opus-5-5", "tokens_ein": ein, "tokens_aus": aus, "t": t,
        })
    }

    #[test]
    fn an_empty_vault_shows_nothing_wrong() {
        let (_d, v) = vault();
        let e = einblick(&v).unwrap();
        assert_eq!(e.geraet.as_deref(), Some("test"));
        assert!(e.fehler.is_empty());
        assert_eq!(e.fehler_weitere, 0);
        assert_eq!(e.ki.aufrufe, 0);
        assert_eq!(e.ki.budget_usd, Some(ki::STANDARD_BUDGET_USD));
        assert_eq!(e.ki.zeitraum, None);
        assert!(!e.bruecke.schreiben);
        assert!(e.objekte.iter().all(|o| o.anzahl == 0));
        assert_eq!(e.objekte.len(), Typ::ALL.len());
        assert_eq!(e.logs.len(), LOGS.len());
        assert_eq!(e.sync_zuletzt, None);
        assert!(e.app_log.zeilen.is_empty());
        assert_eq!(e.app_log.tutor_zeiten, None);
        assert!(e.app_log.datei.ends_with("app.log"));
    }

    #[test]
    fn the_page_shows_the_end_of_the_app_log_and_the_tutor_times() {
        let (_d, v) = vault();
        crate::applog::schreibe(&v, "Abgleich", "drive 40 ms");
        logge(
            &v,
            "sitzungen",
            json!({"art": "tutor_nachricht", "rolle": "tutor", "text": "A", "dauer_ms": 4_000,
                   "werkzeug_runden": 0, "erstes_wort_ms": 900, "t": "2026-12-05T10:00:00+01:00"}),
        );
        let a = einblick(&v).unwrap().app_log;
        assert_eq!(a.zeilen.len(), 1);
        assert!(a.zeilen[0].ends_with("Abgleich: drive 40 ms"));
        let t = a.tutor_zeiten.unwrap();
        assert!(t.contains("Tutor-Züge mit Messung: 1"), "{t}");
    }

    #[test]
    fn objects_and_logs_are_counted() {
        let (_d, v) = vault();
        let p = v.path(&format!("knoten/{KNOTEN}-k.md"));
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(
            p,
            format!("---\nid: {KNOTEN}\ntyp: knoten\nschema: 1\ntitel: K\n---\n"),
        )
        .unwrap();
        logge(
            &v,
            "reviews",
            json!({"art": "review", "t": "2026-11-20T10:00:00+01:00"}),
        );
        logge(
            &v,
            "reviews",
            json!({"art": "review", "t": "2026-11-21T10:00:00+01:00"}),
        );
        let e = einblick(&v).unwrap();
        let knoten = e.objekte.iter().find(|o| o.typ == "knoten").unwrap();
        assert_eq!(knoten.anzahl, 1);
        let reviews = e.logs.iter().find(|l| l.ordner == "reviews").unwrap();
        assert_eq!(reviews.ereignisse, 2);
        assert_eq!(
            reviews.zuletzt.as_deref(),
            Some("2026-11-21T10:00:00+01:00")
        );
    }

    #[test]
    fn calls_count_once_with_their_real_cost_and_an_open_one_is_named() {
        let (_d, v) = vault();
        logge(
            &v,
            "ausgaben",
            ki_zeile("A", "offen", "2026-11-20T10:00:00+01:00", 1000, 4000),
        );
        logge(
            &v,
            "ausgaben",
            ki_zeile("A", "fertig", "2026-11-20T10:00:05+01:00", 1000, 1000),
        );
        logge(
            &v,
            "ausgaben",
            ki_zeile("B", "offen", "2026-11-21T10:00:00+01:00", 1000, 1000),
        );
        let e = einblick(&v).unwrap();
        assert_eq!(e.ki.aufrufe, 2);
        assert_eq!(e.ki.offen, 1);
        assert_eq!(e.ki.letzte[0].t, "2026-11-21T10:00:00+01:00");
        assert!(e.ki.letzte[0].offen);
        assert!(!e.ki.letzte[1].offen);
        // 1000 in at 4 $, 1000 out at 20 $ per million.
        assert!((e.ki.letzte[1].kosten_usd - 0.024).abs() < 1e-9);
        assert!((e.ki.posten[0].kosten_usd - 0.048).abs() < 1e-9);
        assert_eq!(e.ki.posten[0].aufrufe, 2);
        assert!((e.ki.ausgegeben_usd - 0.048).abs() < 1e-9);
        assert!(e.fehler.iter().any(|f| f.ort == "KI-Aufrufe"));
    }

    #[test]
    fn broken_lines_and_files_are_named_without_the_path_of_the_vault() {
        let (d, v) = vault();
        let p = v.path("reviews/test-2026-11.jsonl");
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(p, "kaputt\n").unwrap();
        let k = v.path("knoten/x.md");
        fs::create_dir_all(k.parent().unwrap()).unwrap();
        fs::write(k, "---\nnicht: [zu\n---\n").unwrap();

        let e = einblick(&v).unwrap();
        let log = e.fehler.iter().find(|f| f.ort.ends_with(".jsonl")).unwrap();
        assert_eq!(log.ort, "reviews/test-2026-11.jsonl");
        assert_eq!(log.text, "Zeile 1 ist unlesbar.");
        assert_eq!(
            e.fehler.iter().filter(|f| f.ort == "knoten/x.md").count(),
            1,
            "one broken file is one line, not one per type"
        );
        let wurzel = d.path().to_string_lossy().into_owned();
        assert!(e.fehler.iter().all(|f| !f.ort.contains(&wurzel)));
    }

    #[test]
    fn a_long_list_of_errors_keeps_its_length() {
        let (_d, v) = vault();
        let p = v.path("reviews/test-2026-11.jsonl");
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(p, "kaputt\n".repeat(MAX_FEHLER + 3)).unwrap();
        let e = einblick(&v).unwrap();
        assert_eq!(e.fehler.len(), MAX_FEHLER);
        assert_eq!(e.fehler_weitere, 3);
    }

    #[test]
    fn writes_of_the_bridge_show_and_nothing_secret_travels() {
        let (d, v) = vault();
        bruecke::spur_anhaengen(
            &v,
            &SpurNeu {
                werkzeug: "notiz_schreiben".into(),
                aktion: "neu".into(),
                pfad: "notizen/a.md".into(),
                client: Some("Claude".into()),
                ..SpurNeu::default()
            },
        )
        .unwrap();
        // What the app keeps local must not come along, whatever it holds.
        let lern = d.path().join(".lern");
        fs::create_dir_all(&lern).unwrap();
        fs::write(
            lern.join("kalender.json"),
            "{\"quelle\":\"https://geheim.example/ics\"}",
        )
        .unwrap();
        let e = einblick(&v).unwrap();
        assert_eq!(e.bruecke.aktionen, 1);
        assert_eq!(e.bruecke.letzte[0].pfad, "notizen/a.md");
        let json = serde_json::to_string(&e).unwrap();
        assert!(!json.contains("geheim"));
    }

    #[test]
    fn a_look_changes_nothing() {
        let (d, v) = vault();
        logge(
            &v,
            "reviews",
            json!({"art": "review", "t": "2026-11-20T10:00:00+01:00"}),
        );
        let liste = || {
            let mut out: Vec<_> = fs::read_dir(d.path())
                .unwrap()
                .flatten()
                .map(|e| e.file_name())
                .collect();
            out.sort();
            out
        };
        let vorher = liste();
        einblick(&v).unwrap();
        assert_eq!(liste(), vorher);
    }
}
