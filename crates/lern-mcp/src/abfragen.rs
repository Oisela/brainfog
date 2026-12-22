//! Read-only tools over the core: subjects, objects, lessons, progress, sessions, inbox,
//! exams and applets. Nothing here writes to the vault (only the search index cache may be
//! refreshed through `with_index`). Every rule lives in `lern-core`; this file only selects
//! and shapes the data as JSON for the client.

use std::path::{Path, PathBuf};

use lern_core::altpruefung::{self, PruefungKurz};
use lern_core::gehirn::{self, GehirnKnoten, Koennen};
use lern_core::lektion::{self, Antwort, Befund, Schwere};
use lern_core::objekte::{self, Typ};
use lern_core::{
    abdeckung, ausblick, bruecke, frontmatter, lesen, log, steuerung, uebersicht, Id, Vault,
};
use serde_json::{json, Map, Value};

use crate::bauen::{applet_key, echte_datei, read_capped, vault_ordner};
use crate::werkzeuge::{fehler, pretty, ToolResult, Werkzeuge};

pub const STANDARD_SCHWAECHSTE: usize = 10;
pub const MAX_SCHWAECHSTE: usize = 100;
pub const STANDARD_LAGE: usize = 10;
pub const MAX_LAGE: usize = 50;
/// TE3: the bridge answered 50 events at 117 KB; a client that wants more asks with `anzahl`.
pub const STANDARD_EREIGNISSE: usize = 20;
/// TE3: topics per subject in `faecher` without `alle`.
pub const STANDARD_THEMEN: usize = 8;
pub const MAX_EREIGNISSE: usize = 500;
/// The inbox is walked file by file; this bounds the answer, not the folder.
const MAX_EINGANG: usize = 2000;

/// Path relative to the vault with `/`, the form every tool answers with.
pub(crate) fn relativ(vault: &Vault, pfad: &Path) -> String {
    let rel = pfad.strip_prefix(vault.root()).unwrap_or(pfad);
    rel.components()
        .map(|c| c.as_os_str().to_string_lossy().into_owned())
        .collect::<Vec<_>>()
        .join("/")
}

/// Frontmatter as JSON for the client. YAML keys that are not text are dropped.
pub(crate) fn kopf_json(doc: &frontmatter::Document) -> Value {
    serde_json::to_value(&doc.meta).unwrap_or(Value::Null)
}

/// One finding as the client sees it. `datei` lets the client jump to the file it wrote.
pub(crate) fn befund_json(datei: &str, b: &Befund) -> Value {
    json!({
        "datei": datei,
        "zeile": b.zeile,
        "schwere": match b.schwere {
            Schwere::Fehler => "fehler",
            Schwere::Warnung => "warnung",
        },
        "text": b.text,
    })
}

fn parse_id(id: &str) -> ToolResult<Id> {
    id.trim().parse().map_err(|_| {
        format!(
            "Fehler: `{}` ist keine gültige ID (ULID, 26 Zeichen).",
            id.trim()
        )
    })
}

/// A subject with its folder, found by ID or by its short name (`kurz`, e.g. `e4`).
pub(crate) struct Fach {
    pub id: String,
    pub titel: String,
    pub ordner: PathBuf,
}

/// The subject's examiner now (`prof` in its `fach.md`), if it names one.
fn aktueller_prof(f: &Fach) -> Option<String> {
    let doc = lern_core::frontmatter::read(&f.ordner.join("fach.md")).ok()?;
    lern_core::angaben::Massstab::aus_fach(&doc, chrono::Local::now().date_naive()).aktueller_prof
}

impl Werkzeuge {
    pub(crate) fn alle_faecher(&self) -> ToolResult<Vec<Fach>> {
        let (liste, _) = objekte::list(&self.vault, Typ::Fach).map_err(fehler("Fächer"))?;
        Ok(liste
            .into_iter()
            .filter_map(|o| {
                Some(Fach {
                    id: o.id()?.to_string(),
                    titel: o.titel().to_string(),
                    ordner: o.path.parent()?.to_path_buf(),
                })
            })
            .collect())
    }

    /// `eingabe` is an ID or the `kurz` of a subject, compared without case.
    pub(crate) fn fach(&self, eingabe: &str) -> ToolResult<Fach> {
        let gesucht = eingabe.trim().to_lowercase();
        let (liste, _) = objekte::list(&self.vault, Typ::Fach).map_err(fehler("Fächer"))?;
        for o in liste {
            let id = o.id().map(|i| i.to_string()).unwrap_or_default();
            let kurz = o
                .doc
                .get_str("kurz")
                .unwrap_or_default()
                .trim()
                .to_lowercase();
            if id.to_lowercase() == gesucht || (!kurz.is_empty() && kurz == gesucht) {
                let ordner = o.path.parent().map(Path::to_path_buf).unwrap_or_default();
                return Ok(Fach {
                    id,
                    titel: o.titel().to_string(),
                    ordner,
                });
            }
        }
        Err(format!(
            "Fehler: Kein Fach mit der ID oder dem Kürzel `{}`. Das Werkzeug `faecher` listet alle.",
            eingabe.trim()
        ))
    }

    pub fn faecher(&self) -> ToolResult {
        self.faecher_mit(None, true)
    }

    /// [`Self::faecher`] as the bridge offers it (TE3): without `alle` each subject lists only its
    /// first [`STANDARD_THEMEN`] topics and says how many more there are (`weitere_themen`), the
    /// whole answer was 40 KB in front of every chat. `fach` names one subject, which then always
    /// comes whole.
    pub fn faecher_mit(&self, fach: Option<&str>, alle: bool) -> ToolResult {
        let nur = fach.map(|f| self.fach(f)).transpose()?.map(|f| f.id);
        let jetzt = chrono::Local::now().fixed_offset();
        let heute = lern_core::heute::lerntag(jetzt);
        // Same call as the app: a topic learned at the whiteboard shows its stage here too.
        let u = uebersicht::faecher_mit_tafel(&self.vault, jetzt).map_err(fehler("Fächer"))?;
        let pausen = lern_core::pause::pausen(&self.vault).map_err(fehler("Pausen"))?;
        let ordner: std::collections::BTreeMap<String, String> = self
            .alle_faecher()?
            .into_iter()
            .map(|f| (f.id, relativ(&self.vault, &f.ordner)))
            .collect();
        let mut faecher = serde_json::to_value(&u.faecher).map_err(|e| format!("Fehler: {e}"))?;
        if let Some(liste) = faecher.as_array_mut() {
            if let Some(id) = &nur {
                liste.retain(|f| f["id"].as_str() == Some(id));
            }
            for f in liste {
                if !alle && nur.is_none() {
                    if let Some(themen) = f["themen"].as_array_mut() {
                        let mehr = themen.len().saturating_sub(STANDARD_THEMEN);
                        themen.truncate(STANDARD_THEMEN);
                        if mehr > 0 {
                            f["weitere_themen"] = json!(mehr);
                        }
                    }
                }
                let id_str = f["id"].as_str().map(str::to_string);
                let pfad = id_str.as_deref().and_then(|id| ordner.get(id)).cloned();
                let leseplan = pfad
                    .as_ref()
                    .map(|p| format!("{p}/{}", lern_core::leseplan::DATEI))
                    .filter(|p| self.vault.root().join(p).is_file());
                f["ordner"] = json!(pfad);
                if let Some(plan) = leseplan {
                    f["leseplan"] = json!(plan);
                }
                if id_str
                    .as_deref()
                    .and_then(|id| id.parse::<Id>().ok())
                    .is_some_and(|id| lern_core::pause::pausiert(&pausen, id, heute))
                {
                    f["pausiert"] = json!(true);
                }
            }
        }
        pretty(&json!({ "faecher": faecher, "kaputt": u.kaputt }))
    }

    pub fn objekte(&self, typ: &str, fach: Option<&str>) -> ToolResult {
        let typ = Typ::ALL
            .into_iter()
            .find(|t| t.as_str() == typ.trim())
            .ok_or_else(|| {
                let namen: Vec<&str> = Typ::ALL.iter().map(|t| t.as_str()).collect();
                format!(
                    "Fehler: Unbekannter Typ `{}`, erlaubt: {}.",
                    typ.trim(),
                    namen.join(", ")
                )
            })?;
        let fach = fach.map(|f| self.fach(f)).transpose()?;
        let (liste, warnungen) = objekte::list(&self.vault, typ).map_err(fehler("Objekte"))?;
        let zurueck = self.zurueckgehalten()?;
        // A source of an exam kept back would name it by its title.
        let pdfs = match typ {
            Typ::Quelle => {
                steuerung::zurueckgehaltene_pdfs(&self.vault).map_err(fehler("Zurückgehaltene"))?
            }
            _ => Default::default(),
        };
        let objekte: Vec<Value> = liste
            .iter()
            .filter(|o| !Self::gesperrt(&zurueck, o.doc.get_str("id")))
            .filter(|o| !steuerung::pdf_verdeckt(&pdfs, o.doc.get_str("datei").unwrap_or_default()))
            .filter(|o| match &fach {
                None => true,
                // Objects of a subject either live in its folder or name it in `fach`.
                Some(f) => o.path.starts_with(&f.ordner) || o.doc.get_str("fach") == Some(&f.id),
            })
            .map(|o| {
                let mut v = json!({
                    "id": o.id().map(|i| i.to_string()),
                    "titel": o.titel(),
                    "pfad": relativ(&self.vault, &o.path),
                });
                for key in [
                    "art", "aussage", "kurz", "fach", "thema", "kapitel", "nr", "rolle",
                ] {
                    if let Some(x) = o.doc.meta.get(key) {
                        v[key] = serde_json::to_value(x).unwrap_or(Value::Null);
                    }
                }
                v
            })
            .collect();
        let kaputt: Vec<Value> = warnungen
            .iter()
            .map(|w| json!({ "pfad": relativ(&self.vault, &w.path), "grund": w.message }))
            .collect();
        pretty(&json!({ "typ": typ.as_str(), "objekte": objekte, "kaputt": kaputt }))
    }

    pub fn lektionen(
        &self,
        fach: Option<&str>,
        thema: Option<&str>,
        rolle: Option<&str>,
    ) -> ToolResult {
        let fach = fach.map(|f| self.fach(f)).transpose()?;
        let thema = thema.map(parse_id).transpose()?.map(|i| i.to_string());
        let rolle = rolle.map(str::trim).filter(|r| !r.is_empty());
        if let Some(r) = rolle {
            if !["lernpfad", "aufgabe", "uebung", "altaufgabe"].contains(&r) {
                return Err(format!(
                    "Fehler: rolle `{r}` gibt es nicht, erlaubt: lernpfad, aufgabe, uebung, altaufgabe."
                ));
            }
        }
        let liste = lern_core::lernen::lektionen(&self.vault)
            .map_err(|e| format!("Fehler (Lektionen): {e}"))?;
        let (objekte, _) = objekte::list(&self.vault, Typ::Lektion).map_err(fehler("Lektionen"))?;
        let sitzungen_log =
            log::read_shared(&self.vault.path("sitzungen")).map_err(fehler("Sitzungen"))?;
        let sitzungen = &sitzungen_log.events;
        let pfade: std::collections::BTreeMap<String, String> = objekte
            .iter()
            .filter_map(|o| Some((o.id()?.to_string(), relativ(&self.vault, &o.path))))
            .collect();
        let zurueck = self.zurueckgehalten()?;
        let erreicht = uebersicht::stand(&self.vault).map_err(fehler("Fortschritt"))?;
        let lektionen: Vec<Value> = liste
            .into_iter()
            .filter(|l| !Self::gesperrt(&zurueck, Some(&l.id)))
            .filter(|l| {
                fach.as_ref()
                    .is_none_or(|f| l.fach.as_deref() == Some(&f.id))
            })
            .filter(|l| thema.as_ref().is_none_or(|t| l.thema.as_ref() == Some(t)))
            .filter(|l| match rolle {
                None => true,
                Some("lernpfad") => l.rolle.is_none(),
                Some("aufgabe") => l.rolle.is_some(),
                Some(r) => l.rolle.as_deref() == Some(r),
            })
            .map(|l| {
                let pfad = pfade.get(&l.id).cloned();
                let mut v = serde_json::to_value(&l).unwrap_or(Value::Null);
                // `stufe` of the core is the stage the lesson plays in (never opened: C), not
                // one reached; two names so a client cannot read "C reached" into it.
                if let Some(o) = v.as_object_mut() {
                    o.remove("stufe");
                }
                v["spielstufe"] = json!(l.stufe);
                v["stufe_erreicht"] = json!(erreicht.get(&l.id).map(|s| s.stufe.as_str()));
                v["pfad"] = json!(pfad);
                v["bearbeitung"] = json!(if l.abgeschlossen {
                    "abgeschlossen"
                } else if l.begonnen {
                    "begonnen"
                } else {
                    "offen"
                });
                // `bei_schritt` is `None` once the latest session finished, so a rerun shows its step.
                if let Some((n, m)) = lern_core::heute::bei_schritt(&self.vault, sitzungen, &l.id) {
                    v["schritt"] = json!(n);
                    v["schritte_gesamt"] = json!(m);
                }
                v
            })
            .collect();
        pretty(&json!({ "lektionen": lektionen }))
    }

    pub fn lektion_lesen(&self, id: &str) -> ToolResult {
        let id = parse_id(id)?;
        let objekt = objekte::find(&self.vault, id)
            .map_err(fehler("Lektion"))?
            .filter(|o| o.doc.get_str("typ") == Some(Typ::Lektion.as_str()))
            .ok_or_else(|| format!("Fehler: Keine Lektion mit der ID {id}."))?;
        if self.zurueckgehalten()?.contains(&id) {
            return Err(crate::werkzeuge::ZURUECK.into());
        }
        let rel = relativ(&self.vault, &objekt.path);
        let gelesen = lesen::read(&self.vault, &rel).map_err(fehler("Lesen"))?;
        let (l, _) = lektion::parse(&gelesen.inhalt);
        let befunde: Vec<Value> = lektion::pruefe_lektion(Some(&self.vault), &objekt.path)
            .iter()
            .map(|b| befund_json(&gelesen.pfad, b))
            .collect();
        let schritte: Vec<Value> = l.schritte.iter().map(schritt_json).collect();
        // The same answer the app shows before the start.
        let unsicher = lern_core::lernen::unsichere_voraussetzungen(
            &self.vault,
            id,
            chrono::Local::now().fixed_offset(),
        )
        .map_err(fehler("Lernstand"))?;
        let ist_aufgabe = matches!(
            l.frontmatter.get_str("rolle"),
            Some("uebung" | "altaufgabe")
        );
        let ohne_text =
            altpruefung::aufgabe_der_lektion(&l).is_none_or(|(_, text)| text.is_empty());
        pretty(&json!({
            "id": id.to_string(),
            "pfad": gelesen.pfad,
            "hinweis": (ist_aufgabe && ohne_text).then_some(
                "Diese Aufgabe hat keinen Wortlaut: Frage und Erklärung des ersten Schritts sind leer. Nicht raten, sondern Blatt oder PDF erfragen (`quelle`, `link`)."
            ),
            "frontmatter": kopf_json(&l.frontmatter),
            "schritte": schritte,
            "befunde": befunde,
            "voraussetzungen_unsicher": unsicher,
            "inhalt": gelesen.inhalt,
        }))
    }

    pub fn fortschritt(&self, objekt: Option<&str>) -> ToolResult {
        let stand = uebersicht::stand(&self.vault).map_err(fehler("Fortschritt"))?;
        let zeile = |s: &lern_core::fortschritt::Stand| {
            json!({
                "stufe": s.stufe.as_str(),
                "erreicht": s.erreicht.to_rfc3339(),
                "a_vorlaeufig_seit": s.a_vorlaeufig_seit.map(|t| t.to_rfc3339()),
                "proben_bestanden": s.proben_bestanden,
                "proben_nicht_bestanden": s.proben_nicht_bestanden,
                "probe_faellig_ab": s.probe_faellig_ab.map(|t| t.to_rfc3339()),
            })
        };
        match objekt.map(str::trim).filter(|o| !o.is_empty()) {
            Some(o) => {
                let id = parse_id(o)?.to_string();
                let s = stand.get(&id).map(zeile);
                pretty(&json!({
                    "objekt": id,
                    // No stage event yet, which is not an error and not "never begun".
                    "stand": s,
                    "ohne_stufe": s.is_none(),
                }))
            }
            None => {
                let alle: Map<String, Value> =
                    stand.iter().map(|(k, s)| (k.clone(), zeile(s))).collect();
                pretty(&json!({ "objekte": alle }))
            }
        }
    }

    /// "Heute" of the app: where to continue, the last session and the check-out. The core
    /// leaves out parts that point at a lesson kept back for the mock exam. Beside it, like
    /// `naechstes_ziel` beside `lage`: the parts of sheets to work out again and the old tasks
    /// that come back for due topics.
    pub fn heute(&self) -> ToolResult {
        self.zwischen("heute", "", || self.heute_neu())
    }

    fn heute_neu(&self) -> ToolResult {
        let jetzt = chrono::Local::now().fixed_offset();
        let h = lern_core::heute::heute(&self.vault, jetzt).map_err(fehler("Heute"))?;
        let nochmal = lern_core::blatt::nochmal_rechnen(&self.vault, jetzt.date_naive())
            .map_err(fehler("Blätter"))?;
        // 0.8.5 "Übungen wiederholen": one old task per due topic, no chapter names.
        let wieder = lern_core::steuerung::aufgaben_wiederholen(&self.vault, jetzt, None)
            .map_err(fehler("Übungen"))?;
        let mut out = serde_json::to_value(&h).map_err(|e| format!("Fehler (JSON): {e}"))?;
        out["nochmal_rechnen"] = json!(nochmal);
        out["uebungen_wiederholen"] = json!(wieder);
        pretty(&out)
    }

    /// Today's review round as the app plays it, plus the counts of `lern karten`. Cards only by
    /// id, kind and topic: a rating over MCP is never logged, so answers here would bypass FSRS.
    pub fn wiederholen(&self) -> ToolResult {
        self.zwischen("wiederholen", "", || self.wiederholen_neu())
    }

    fn wiederholen_neu(&self) -> ToolResult {
        let jetzt = chrono::Local::now().fixed_offset();
        let runde =
            lern_core::karten::wiederholen_heute(&self.vault, jetzt).map_err(fehler("Karten"))?;
        let z = lern_core::karten::zaehlen(&self.vault, jetzt.date_naive())
            .map_err(fehler("Karten"))?;
        let karten: Vec<Value> = runde
            .karten
            .iter()
            .map(|k| json!({ "id": k.id, "art": k.art, "thema_titel": k.thema_titel }))
            .collect();
        pretty(&json!({
            "runde": {
                "karten": karten,
                "minuten": runde.minuten,
                "neue_pausiert": runde.neue_pausiert,
                "rueckstand": runde.rueckstand,
                "wartet_auf_stufe": runde.wartet_auf_stufe,
            },
            "gesperrt": z.gesperrt,
            "je_art": z.je_art,
        }))
    }

    /// Weaknesses, next steps and practice order of the app (`steuerung::lage`) and the next
    /// exam with its plan position (`zeitplan::naechstes_ziel`). Paused subjects are left out of
    /// overall `lage` and `naechstes_ziel`; lists are capped at `anzahl` (default 10) so a full
    /// vault stays compact.
    pub fn lage(&self, fach: Option<&str>, anzahl: Option<usize>) -> ToolResult {
        let fach = fach.map(|f| self.fach(f)).transpose()?;
        let grenze = anzahl.unwrap_or(STANDARD_LAGE).clamp(1, MAX_LAGE);
        let jetzt = chrono::Local::now().fixed_offset();
        let heute = lern_core::heute::lerntag(jetzt);
        let mut lage =
            lern_core::steuerung::lage(&self.vault, jetzt, fach.as_ref().map(|f| f.id.as_str()))
                .map_err(fehler("Lage"))?;
        let schwaechen_gesamt = lage.schwaechen.len();
        let uebungen_gesamt = lage.uebungen.len();
        lage.schwaechen.truncate(grenze);
        lage.uebungen.truncate(grenze);
        lage.ohne_thema.truncate(grenze);
        let (ziele, hinweis) =
            lern_core::zeitplan::alle_ziele_mit_hinweis(&self.vault, heute, Some(MAX_LAGE))
                .map_err(fehler("Zeitplan"))?;
        let ziel = ziele.first();
        let mut out = json!({
            "lage": lage,
            "schwaechen_gesamt": schwaechen_gesamt,
            "uebungen_gesamt": uebungen_gesamt,
            "naechstes_ziel": ziel,
            "ziele": ziele,
        });
        if let Some(hinweis) = hinweis {
            out["hinweis"] = json!(hinweis);
        }
        if let Some(id) = fach.as_ref().and_then(|f| f.id.parse::<Id>().ok()) {
            let pausen = lern_core::pause::pausen(&self.vault).map_err(fehler("Pausen"))?;
            if lern_core::pause::pausiert(&pausen, id, heute) {
                out["pausiert"] = json!(true);
            }
        }
        pretty(&out)
    }

    /// On-demand app help (views, shortcuts, release highlights) from bundled app sources.
    pub fn app_hilfe(&self, stichwort: Option<&str>, bereich: Option<&str>) -> ToolResult {
        pretty(&lern_core::app_hilfe::abfragen(stichwort, bereich)?)
    }

    /// Release novelties of a version (default: the newest bundled version), from the same data
    /// as "Was ist neu" in the app (`lern_core::neuigkeiten`), plus the section in `RELEASES.md`.
    pub fn neuerungen(&self, version: Option<&str>) -> ToolResult {
        let aktuell = lern_core::neuigkeiten::aktuell();
        let gesucht = version
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(aktuell);
        let ver = gesucht
            .strip_prefix('v')
            .or_else(|| gesucht.strip_prefix('V'))
            .unwrap_or(gesucht);
        let versionen = lern_core::neuigkeiten::versionen();
        let Some(liste) = lern_core::neuigkeiten::eintraege(ver) else {
            return Err(format!(
                "Fehler: Keine Neuerungen für Version `{ver}`. Bekannt: {}.",
                versionen.join(", ")
            ));
        };
        let abgehakt = lern_core::neuigkeiten::abgehakt(&self.vault);
        let eintraege: Vec<Value> = liste
            .into_iter()
            .map(|n| {
                let erledigt = abgehakt.contains(&n.id);
                let mut v = serde_json::to_value(&n).unwrap_or(Value::Null);
                v["abgehakt"] = json!(erledigt);
                v
            })
            .collect();
        pretty(&json!({
            "version": ver,
            "aktuell": aktuell,
            "eintraege": eintraege,
            "notizen": lern_core::neuigkeiten::release_text(ver),
            "versionen": versionen,
        }))
    }

    /// How firmly the learner holds nodes and topics, computed from the logs at every call
    /// (`lern_core::gehirn::lernstand`). Nothing here is stored or written.
    pub fn lernstand(
        &self,
        fach: Option<&str>,
        thema: Option<&str>,
        knoten: Option<&str>,
        anzahl: Option<usize>,
    ) -> ToolResult {
        let args = format!("{fach:?}|{thema:?}|{knoten:?}|{anzahl:?}");
        self.zwischen("lernstand", &args, || {
            self.lernstand_neu(fach, thema, knoten, anzahl)
        })
    }

    fn lernstand_neu(
        &self,
        fach: Option<&str>,
        thema: Option<&str>,
        knoten: Option<&str>,
        anzahl: Option<usize>,
    ) -> ToolResult {
        let jetzt = chrono::Local::now().fixed_offset();
        let a = gehirn::ansicht(&self.vault, jetzt).map_err(fehler("Lernstand"))?;
        let handlungen = |fach: Option<&str>| {
            gehirn::nachpruefen(&self.vault, jetzt, fach).map_err(fehler("Lernstand"))
        };
        if let Some(id) = knoten.map(parse_id).transpose()? {
            let k = a
                .knoten
                .iter()
                .find(|k| k.id == id)
                .ok_or_else(|| format!("Fehler: Kein Knoten mit der ID {id}."))?;
            let titel = |o: Id| {
                a.knoten
                    .iter()
                    .find(|k| k.id == o)
                    .map(|k| k.titel.as_str())
            };
            let kanten: Vec<Value> = a
                .kanten
                .iter()
                .filter(|l| l.von == id || l.nach == id)
                .map(|l| {
                    let andere = if l.von == id { l.nach } else { l.von };
                    json!({
                        "von": l.von,
                        "nach": l.nach,
                        "art": l.art,
                        "staerke": l.staerke,
                        "gemeinsam": l.gemeinsam,
                        "andere_titel": titel(andere),
                    })
                })
                .collect();
            let ketten: Vec<_> = a
                .ketten
                .iter()
                .filter(|c| c.schluss == id || c.praemissen.contains(&id))
                .collect();
            let h = handlungen(None)?;
            return pretty(&json!({
                "knoten": {
                    "id": k.id,
                    "titel": k.titel,
                    "aussage": k.aussage,
                    "art": k.art,
                    "fach": k.fach,
                    "thema": k.thema,
                    "stand": k.stand,
                    "handlung": h.handlung.get(&k.id),
                },
                "kanten": kanten,
                "ketten": ketten,
            }));
        }
        if let Some(eingabe) = thema.map(str::trim).filter(|s| !s.is_empty()) {
            let (id, thema_titel) = if let Ok(id) = eingabe.parse::<Id>() {
                let titel = a
                    .faecher
                    .iter()
                    .flat_map(|f| &f.themen)
                    .find(|t| t.id == id.to_string())
                    .map(|t| t.titel.clone());
                let hat_stand = a.themen.iter().any(|t| t.thema == id);
                if !hat_stand && titel.is_none() {
                    return Err(format!(
                        "Fehler: Zum Thema {id} gibt es keine Aussagen (Knoten mit diesem Thema)."
                    ));
                }
                (id, titel)
            } else {
                use lern_core::bretter::protokoll::{thema_aufloesen, CortexThema, ThemaTreffer};
                let fach = fach.map(|f| self.fach(f)).transpose()?;
                let alle_themen: Vec<CortexThema> = a
                    .faecher
                    .iter()
                    .filter(|f| fach.as_ref().is_none_or(|g| f.id == g.id))
                    .flat_map(|f| &f.themen)
                    .map(|t| CortexThema {
                        id: t.id.clone(),
                        titel: t.titel.clone(),
                    })
                    .collect();
                match thema_aufloesen(&alle_themen, eingabe) {
                    ThemaTreffer::Eindeutig(t) => (parse_id(&t.id)?, Some(t.titel)),
                    ThemaTreffer::NichtGefunden => {
                        return Err(format!(
                            "Fehler: Kein Thema mit der ID oder dem Titel `{eingabe}`. Das Werkzeug `faecher` listet alle."
                        ))
                    }
                    ThemaTreffer::Mehrdeutig(mehrere) => {
                        let namen: Vec<String> = mehrere
                            .iter()
                            .take(5)
                            .map(|t| format!("{} ({})", t.titel, t.id))
                            .collect();
                        return Err(format!(
                            "Fehler: Mehrere Themen passen zu `{eingabe}`: {}. Nenn die ID oder den vollen Titel.",
                            namen.join(", ")
                        ));
                    }
                }
            };
            let tab = gehirn::tabelle(&self.vault, jetzt, id, thema_titel)
                .map_err(fehler("Lernstand"))?;
            let t = a.themen.iter().find(|t| t.thema == id);
            let h = handlungen(None)?;
            let knoten: Vec<Value> = t
                .map(|t| {
                    t.schwaechste
                        .iter()
                        .filter_map(|id| a.knoten.iter().find(|k| k.id == *id))
                        .map(|k| knoten_zeile(k, &h))
                        .collect()
                })
                .unwrap_or_default();
            return pretty(&json!({
                "thema": t,
                "thema_id": id,
                "thema_titel": tab.thema_titel,
                "ausblend_stufe": h
                    .ausblend_stufe
                    .get(&id)
                    .copied()
                    .unwrap_or_else(|| gehirn::thema_ausblend_stufe(t)),
                "knoten": knoten,
                "tabelle": tab.zeilen,
                "gesamt_knoten": tab.gesamt_knoten,
                "anfang_allein": tab.anfang_text,
                "was_wirkt": tab.was_wirkt,
                "hakte": tab.hakte,
                "wirkt_kacheln": tab.wirkt_kacheln,
                "kacheln_zum_holen": tab.holen,
                "hinweis": "Vorwissen-Tabelle (höchstens 8 Zeilen): `kann_er` überspringen, `nachfragen` kurz prüfen, `weiss_er_nicht` erklären. `was_wirkt` ist ein Hinweis aus bisherigen Fragen und Daumen, kein Beweis. `hakte`: wo es bei diesem Thema schon einmal hakte (seine Fragen an Kacheln, neu gezeichnete Kacheln), nimm diese Stellen langsam.",
            }));
        }
        let anzahl = anzahl
            .unwrap_or(STANDARD_SCHWAECHSTE)
            .clamp(1, MAX_SCHWAECHSTE);
        let fach = fach.map(|f| self.fach(f)).transpose()?;
        let h = handlungen(fach.as_ref().map(|f| f.id.as_str()))?;
        let im_fach = |f: Option<&String>| fach.as_ref().is_none_or(|g| f == Some(&g.id));
        let themen: Vec<Value> = a
            .faecher
            .iter()
            .filter(|f| im_fach(Some(&f.id)))
            .flat_map(|f| &f.themen)
            .filter_map(|t| {
                let stand = a.themen.iter().find(|s| s.thema.to_string() == t.id)?;
                Some(json!({
                    "thema": t.id,
                    "titel": t.titel,
                    "staerke": stand.staerke,
                    "vertrauen": stand.vertrauen,
                    "knoten": stand.knoten,
                    "kaum": stand.kaum,
                    "wackelig": stand.wackelig,
                    "sitzt": stand.sitzt,
                    "anfang": stand.anfang,
                    "durchgerechnet": stand.durchgerechnet,
                    "ausblend_stufe": h
                        .ausblend_stufe
                        .get(&stand.thema)
                        .copied()
                        .unwrap_or_else(|| gehirn::thema_ausblend_stufe(Some(stand))),
                    "wirkt": stand.wirkt,
                }))
            })
            .collect();
        let mut liste: Vec<&GehirnKnoten> = a
            .knoten
            .iter()
            .filter(|k| k.wissen && im_fach(k.fach.as_ref()))
            .collect();
        let zahl = |w: Koennen| liste.iter().filter(|k| k.stand.koennen == w).count();
        let verteilung = json!({
            "kaum": zahl(Koennen::Kaum),
            "wackelig": zahl(Koennen::Wackelig),
            "sitzt": zahl(Koennen::Sitzt),
        });
        liste.sort_by(|x, y| {
            x.stand
                .staerke
                .total_cmp(&y.stand.staerke)
                .then(x.id.cmp(&y.id))
        });
        let schwaechste: Vec<Value> = liste
            .iter()
            .take(anzahl)
            .map(|k| knoten_zeile(k, &h))
            .collect();
        pretty(&json!({
            "verteilung": verteilung,
            "themen": themen,
            "schwaechste": schwaechste,
            "nachpruefen": h.nachpruefen,
            "hinweis": h.hinweis,
        }))
    }

    pub fn sitzungen(
        &self,
        lektion: Option<&str>,
        sitzung: Option<&str>,
        anzahl: Option<usize>,
    ) -> ToolResult {
        let anzahl = anzahl
            .unwrap_or(STANDARD_EREIGNISSE)
            .clamp(1, MAX_EREIGNISSE);
        let lektion = lektion.map(parse_id).transpose()?.map(|i| i.to_string());
        let sitzung = sitzung.map(parse_id).transpose()?.map(|i| i.to_string());
        let gelesen =
            log::read_shared(&self.vault.path("sitzungen")).map_err(fehler("Sitzungen"))?;
        let feld = |e: &log::Event, k: &str| e.get(k).and_then(Value::as_str).map(str::to_string);
        let passend: Vec<&log::Event> = gelesen
            .events
            .iter()
            .filter(|e| lektion.is_none() || feld(e, "lektion") == lektion)
            .filter(|e| sitzung.is_none() || feld(e, "sitzung") == sitzung)
            .collect();
        let gesamt = passend.len();
        let ereignisse: Vec<&log::Event> = passend
            .into_iter()
            .skip(gesamt.saturating_sub(anzahl))
            .collect();
        pretty(&json!({
            "gesamt": gesamt,
            "ereignisse": ereignisse,
            "unlesbare_zeilen": gelesen.skipped.len(),
        }))
    }

    pub fn eingang_liste(&self, ordner: Option<&str>) -> ToolResult {
        let basis = self.vault.path(lern_core::eingang::FOLDER);
        if std::fs::symlink_metadata(&basis).is_ok_and(|m| m.file_type().is_symlink()) {
            return Err("Fehler (Eingang): Symlinks im Eingang sind nicht erlaubt.".into());
        }
        let start = match ordner.map(str::trim).filter(|o| !o.is_empty() && *o != ".") {
            None => basis.clone(),
            Some(o) => {
                let gueltig = o
                    .chars()
                    .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-');
                if !gueltig {
                    return Err(format!(
                        "Fehler: ordner `{o}` muss ein Unterordner von eingang/ sein (a-z, 0-9, -)."
                    ));
                }
                let unter = basis.join(o);
                if std::fs::symlink_metadata(&unter).is_ok_and(|m| m.file_type().is_symlink()) {
                    return Err(format!(
                        "Fehler (Eingang): Symlink `{o}` im Eingang ist nicht erlaubt."
                    ));
                }
                unter
            }
        };
        let mut eintraege = Vec::new();
        let mut abgeschnitten = false;
        sammle_eingang(&self.vault, &start, &mut eintraege, &mut abgeschnitten)
            .map_err(|e| format!("Fehler (Eingang): {e}"))?;
        let anzahl = lern_core::eingang::counts(&self.vault).map_err(fehler("Eingang"))?;
        pretty(&json!({
            "eintraege": eintraege,
            "abgeschnitten": abgeschnitten,
            "anzahl_je_ordner": anzahl,
        }))
    }

    /// `art` and `titel` only narrow the list; heatmap and suggestion stay those of the subject.
    pub fn pruefungen(
        &self,
        fach: Option<&str>,
        art: Option<&str>,
        titel: Option<&str>,
    ) -> ToolResult {
        let art = art
            .map(|a| serde_json::from_value::<altpruefung::Art>(json!(a)))
            .transpose()
            .map_err(|_| {
                "Fehler: `art` ist pruefung, gedaechtnisprotokoll, altfragen, uebung oder ki_probe."
                    .to_string()
            })?;
        let titel = titel.map(str::to_lowercase);
        let faecher = match fach {
            Some(f) => vec![self.fach(f)?],
            None => self.alle_faecher()?,
        };
        // Without a subject the answer was some 430 000 characters for a full vault; the client
        // cut it off. So: one line per exam, parts only with `fach` or `pruefung_lesen`.
        let kurz = fach.is_none();
        let mut out = Vec::new();
        let mut luecken = false;
        for f in faecher {
            let (geladen, kaputt) =
                altpruefung::lade_fach_mit_pfaden(&f.ordner).map_err(fehler("Prüfungen"))?;
            let nur: Vec<_> = geladen.iter().map(|(p, _)| p.clone()).collect();
            if kurz {
                let zeilen: Vec<Value> = geladen
                    .iter()
                    .filter(|(p, _)| art.is_none_or(|a| p.art == a))
                    .filter(|(p, _)| {
                        titel
                            .as_ref()
                            .is_none_or(|t| p.titel.to_lowercase().contains(t))
                    })
                    .map(|(p, pfad)| {
                        let k = PruefungKurz::from(p);
                        json!({
                            "id": k.id,
                            "art": k.art,
                            "titel": k.titel,
                            "datum": k.datum,
                            "teilaufgaben": k.teilaufgaben.as_ref().map(Vec::len),
                            "unberuehrt": k.unberuehrt,
                            "pfad": relativ(&self.vault, pfad),
                        })
                    })
                    .collect();
                out.push(json!({
                    "fach": f.id,
                    "fach_titel": f.titel,
                    "pruefungen": zeilen,
                    "kaputt": kaputt.len(),
                }));
                continue;
            }
            let pruefungen: Vec<Value> = geladen
                .iter()
                .filter(|(p, _)| art.is_none_or(|a| p.art == a))
                .filter(|(p, _)| {
                    titel
                        .as_ref()
                        .is_none_or(|t| p.titel.to_lowercase().contains(t))
                })
                .map(|(p, pfad)| {
                    let mut v = serde_json::to_value(PruefungKurz::from(p)).unwrap_or(Value::Null);
                    v["pfad"] = json!(relativ(&self.vault, pfad));
                    let ohne = ohne_wortlaut(p, pfad);
                    if !ohne.is_empty() {
                        luecken = true;
                        v["ohne_wortlaut"] = json!(ohne);
                    }
                    v
                })
                .collect();
            out.push(json!({
                "fach": f.id,
                "fach_titel": f.titel,
                "ordner": relativ(&self.vault, &f.ordner.join("pruefungen")),
                "pruefungen": pruefungen,
                "heatmap": altpruefung::heatmap(&nur),
                // PP3: by examiner, and who sets the next exam when the subject says so.
                "je_prof": altpruefung::je_prof(&nur, aktueller_prof(&f).as_deref()),
                "unberuehrt_vorschlag": altpruefung::unberuehrt_vorschlag(&nur),
                "kaputt": kaputt
                    .iter()
                    .map(|(p, g)| json!({ "pfad": relativ(&self.vault, p), "grund": g }))
                    .collect::<Vec<_>>(),
            }));
        }
        let hinweis = if kurz {
            Some(KURZLISTE)
        } else {
            luecken.then_some(OHNE_WORTLAUT)
        };
        pretty(&json!({
            "faecher": out,
            "hinweis": hinweis,
        }))
    }

    /// What could come, topic by topic, and the plan of the next generated exam.
    pub fn ausblick(&self, fach: &str) -> ToolResult {
        let f = self.fach(fach)?;
        let heute = chrono::Local::now().date_naive();
        let lage = ausblick::lage(&self.vault, &f.id, heute, None).map_err(fehler("Ausblick"))?;
        pretty(&json!({
            "fach": f.id,
            "fach_titel": f.titel,
            "ausblick": lage.ausblick,
            "plan": lage.plan,
            "hinweis": "Ohne `ausblick` gibt es keine Prüfung im Fach, der Plan verteilt dann gleichmäßig. Zurückgehaltene und KI-Probeprüfungen zählen nie mit.",
        }))
    }

    /// Reads oral-exam protocols and stuck topics from `sitzungen/`, optionally filtered by `fach`.
    pub fn muendlich_protokolle(&self, fach: Option<&str>) -> ToolResult {
        let filter = fach
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|f| match self.fach(f) {
                Ok(gefunden) => gefunden.id,
                Err(_) => f.to_string(),
            });
        let protokolle =
            lern_core::pruefung_muendlich::protokolle_lesen(&self.vault, filter.as_deref())
                .map_err(fehler("Mündliche Prüfungen"))?;
        pretty(&json!({
            "anzahl": protokolle.len(),
            "protokolle": protokolle,
        }))
    }

    /// What the script and past exams ask that no learning path covers, and the reverse.
    pub fn abdeckung(&self, fach: &str) -> ToolResult {
        let f = self.fach(fach)?;
        let heute = chrono::Local::now().date_naive();
        let a = abdeckung::abdeckung(&self.vault, &f.id, heute).map_err(fehler("Abdeckung"))?;
        pretty(&json!({
            "fach_titel": f.titel,
            "abdeckung": a,
            "hinweis": "Leeres `lernpfade` heißt: fehlt in den Lernpfaden; `themen` sagt, für welches Thema. `nur_lernpfad` steht weder im Skript noch in einer Prüfung. `lernpfade` heißt nur: Es gibt einen Lernpfad zum selben Thema oder Knoten. Es heißt nicht, dass er diesen Abschnitt vollständig lehrt, und sagt nichts über den Lernstand. Zurückgehaltene und KI-Probeprüfungen zählen nicht.",
        }))
    }

    pub fn pruefung_lesen(&self, id: &str) -> ToolResult {
        let id = parse_id(id)?;
        let g = uebersicht::finde_pruefung(&self.vault, id)
            .map_err(fehler("Prüfung"))?
            .ok_or_else(|| format!("Fehler: Keine gültige Prüfung mit der ID {id}."))?;
        let pfad = relativ(&self.vault, &g.datei);
        // The parts and the text of an exam kept back for the mock exam stay hidden;
        // `PruefungKurz` already drops the parts, the text is withheld here.
        let ohne = ohne_wortlaut(&g.pruefung, &g.datei);
        let (inhalt, hinweis) = if g.pruefung.unberuehrt {
            (
                None,
                Some("Diese Prüfung ist `unberuehrt` (für die Probeprüfung zurückgehalten); Teilaufgaben und Text bleiben verdeckt."),
            )
        } else {
            let text = lesen::read(&self.vault, &pfad).map_err(fehler("Lesen"))?;
            (
                Some(text.inhalt),
                (!ohne.is_empty()).then_some(OHNE_WORTLAUT),
            )
        };
        pretty(&json!({
            "pfad": pfad,
            "fach": g.fach,
            "pruefung": PruefungKurz::from(&g.pruefung),
            // What `aendern` asks for, as `lies` gives it; withheld with the text.
            "stand": inhalt.as_deref().map(|t| bruecke::stand(t.as_bytes())),
            "inhalt": inhalt,
            "ohne_wortlaut": ohne,
            "hinweis": hinweis,
        }))
    }

    pub fn applets_liste(&self) -> ToolResult {
        let mut applets = Vec::new();
        if let Some(basis) = vault_ordner(&self.vault, &["applets"]) {
            for ordner in sortierte_ordner(&basis)? {
                applets.push(applet_json(&self.vault, &ordner));
            }
        }
        pretty(&json!({ "applets": applets }))
    }

    /// `meta.json` and `applet.js` of one applet of the vault, so a tutor can say what it really
    /// computes. Like `applet_pruefen`: only inside the vault, no symlink on the way, and no file
    /// over the limits a write would have.
    pub fn applet_lesen(&self, key: &str) -> ToolResult {
        let key = applet_key(key)?;
        let ordner = vault_ordner(&self.vault, &["applets", &key]).ok_or_else(|| {
            format!("Fehler: Kein Applet `{key}` unter applets/ (symbolische Links zählen nicht). `applets_liste` zeigt, was es gibt.")
        })?;
        let lies = |name: &str, max: usize| {
            let datei = ordner.join(name);
            let text = match echte_datei(&datei) {
                true => read_capped(&datei, max)?,
                false => None,
            };
            text.ok_or_else(|| {
                format!("Fehler: applets/{key}/{name} fehlt oder ist keine normale Datei.")
            })
        };
        let meta = lies("meta.json", bruecke::MAX_META)?;
        let code = lies("applet.js", bruecke::MAX_CODE)?;
        pretty(&json!({
            "key": key,
            // Parsed when it can be, so the model reads JSON and not one escaped string.
            "meta": serde_json::from_str::<Value>(&meta).unwrap_or(Value::String(meta)),
            "applet_js": code,
        }))
    }
}

/// Says that parts come without their task text, instead of handing out silence (#954).
const OHNE_WORTLAUT: &str = "Bei den Teilaufgaben in `ohne_wortlaut` fehlt der Wortlaut: Der Text der Datei ist leer (bis auf „Erlaubt: …“), und keine Lektion in `lektionen` gibt einen Text (keine verknüpft, nicht gefunden oder nicht lesbar, oder leer). Nicht raten, sondern Blatt oder PDF erfragen (`quelle`, `link`).";

/// Says that the list is a short one and where the rest is.
const KURZLISTE: &str = "Kurzliste ohne `fach`: eine Zeile je Prüfung. Teilaufgaben, Heatmap und Vorschlag für die zurückgehaltene Probeprüfung kommen mit `fach` (ID aus `faecher`), eine einzelne Prüfung mit `pruefung_lesen`.";

/// Numbers of the parts without a task text anywhere: no lesson gives one and the exam's own
/// text is empty too (else the wording stands there). Empty for an exam kept back, whose parts
/// stay hidden.
fn ohne_wortlaut<'a>(p: &'a altpruefung::Pruefung, datei: &Path) -> Vec<&'a str> {
    // An unreadable file counts as empty: then nothing gives the wording.
    let text_da = frontmatter::read(datei).is_ok_and(|d| !altpruefung::text_leer(&d.body));
    if p.unberuehrt || text_da {
        return Vec::new();
    }
    p.teilaufgaben
        .iter()
        .filter(|t| t.ohne_wortlaut())
        .map(|t| t.nr.as_str())
        .collect()
}

/// One node in a list of the learner's state.
fn knoten_zeile(k: &GehirnKnoten, h: &gehirn::Handlungen) -> Value {
    json!({
        "id": k.id,
        "titel": k.titel,
        "fach": k.fach,
        "thema": k.thema,
        "staerke": k.stand.staerke,
        "koennen": k.stand.koennen,
        "vertrauen": k.stand.vertrauen,
        "gewissheit": k.stand.gewissheit,
        "stand": k.stand.stand,
        "handlung": h.handlung.get(&k.id),
        "belege": k.stand.belege,
        "zuletzt": k.stand.zuletzt,
    })
}

/// Summary of one applet folder (vault or draft): meta data, code present, findings.
pub(crate) fn applet_json(vault: &Vault, ordner: &Path) -> Value {
    let key = ordner
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    let code_pfad = ordner.join("applet.js");
    let code = if echte_datei(&code_pfad) {
        read_capped(&code_pfad, bruecke::MAX_CODE).ok().flatten()
    } else {
        None
    };
    let hat_code = code.is_some();
    let rel = relativ(vault, ordner);
    let meta_datei = format!("{rel}/meta.json");
    let code_datei = format!("{rel}/applet.js");
    let meta_befunde = lektion::pruefe_applet(ordner);
    let code_befunde = code
        .as_deref()
        .map(lern_core::applets::pruefe_applet_code)
        .unwrap_or_default();
    let fehlerfrei = !meta_befunde
        .iter()
        .chain(&code_befunde)
        .any(|b| b.schwere == Schwere::Fehler);
    let befunde: Vec<Value> = meta_befunde
        .iter()
        .map(|b| befund_json(&meta_datei, b))
        .chain(code_befunde.iter().map(|b| befund_json(&code_datei, b)))
        .collect();
    let mut v = json!({
        "key": key,
        "ordner": rel,
        "hat_code": hat_code,
        "gueltig": fehlerfrei && hat_code,
        "befunde": befunde,
    });
    if let Ok(meta) = lektion::lade_applet(ordner) {
        v["titel"] = json!(meta.titel);
        v["version"] = json!(meta.version);
        v["parameter"] = json!(meta.parameter.keys().collect::<Vec<_>>());
        v["presets"] = json!(meta.presets.keys().collect::<Vec<_>>());
        v["messgroessen"] = json!(meta.messgroessen.keys().collect::<Vec<_>>());
        v["knoten"] = json!(meta.knoten);
    }
    v
}

fn sortierte_ordner(dir: &Path) -> ToolResult<Vec<PathBuf>> {
    let entries = match std::fs::read_dir(dir) {
        Ok(e) => e,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(format!("Fehler: {}: {e}", dir.display())),
    };
    let mut out: Vec<PathBuf> = entries
        .filter_map(|e| e.ok())
        .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
        .filter(|e| !e.file_name().to_string_lossy().starts_with('.'))
        .map(|e| e.path())
        .collect();
    out.sort();
    Ok(out)
}

/// Markdown files and applet drafts below `dir`. Hidden entries and symlinks are skipped,
/// the same as `eingang::counts` does, so nothing outside the inbox is listed.
fn sammle_eingang(
    vault: &Vault,
    dir: &Path,
    out: &mut Vec<Value>,
    abgeschnitten: &mut bool,
) -> std::io::Result<()> {
    let mut entries: Vec<_> = match std::fs::read_dir(dir) {
        Ok(e) => e.filter_map(|e| e.ok()).collect(),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(e) => return Err(e),
    };
    entries.sort_by_key(|e| e.file_name());
    if entries
        .iter()
        .any(|e| e.file_name() == "meta.json" && e.file_type().is_ok_and(|t| t.is_file()))
    {
        let mut v = applet_json(vault, dir);
        v["typ"] = json!("applet");
        v["pfad"] = json!(format!("{}/", relativ(vault, dir)));
        out.push(v);
    }
    for entry in entries {
        if out.len() >= MAX_EINGANG {
            *abgeschnitten = true;
            return Ok(());
        }
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with('.') {
            continue;
        }
        let typ = entry.file_type()?;
        if typ.is_dir() {
            sammle_eingang(vault, &entry.path(), out, abgeschnitten)?;
        } else if typ.is_file() && name.ends_with(".md") {
            let pfad = entry.path();
            let mut v = json!({ "pfad": relativ(vault, &pfad) });
            match frontmatter::read(&pfad) {
                Ok(doc) => {
                    for key in [
                        "id",
                        "typ",
                        "titel",
                        "erstellt",
                        "quelle",
                        "typ_vorschlag",
                        "fach",
                        "rolle",
                    ] {
                        if let Some(x) = doc.meta.get(key) {
                            v[key] = serde_json::to_value(x).unwrap_or(Value::Null);
                        }
                    }
                }
                Err(e) => v["fehler"] = json!(e.to_string()),
            }
            out.push(v);
        }
    }
    Ok(())
}

/// The structure of one step: what the client needs to talk about a lesson without
/// re-parsing it.
fn schritt_json(s: &lektion::Schritt) -> Value {
    let mut bloecke = Vec::new();
    for (name, da) in [
        ("szene", s.szene.is_some()),
        ("wette", s.wette.is_some()),
        ("frage", s.frage.is_some()),
        (
            "fehlbilder",
            s.frage.as_ref().is_some_and(|f| !f.fehlbilder.is_empty()),
        ),
        ("hinweise", s.hinweise.is_some()),
        ("loesung", s.loesung.is_some()),
        ("kontrolle", s.kontrolle.is_some()),
        ("kernaussage", s.kernaussage.is_some()),
    ] {
        if da {
            bloecke.push(name);
        }
    }
    let antwort = s.frage.as_ref().map(|f| match f.antwort {
        Antwort::Zahl { .. } => "zahl",
        Antwort::Ausdruck { .. } => "ausdruck",
        Antwort::Auswahl(_) => "auswahl",
        Antwort::Selbstvergleich => "selbstvergleich",
    });
    json!({
        "id": s.id,
        "titel": s.titel,
        "zeile": s.zeile,
        "verdeckt_ab": s.verdeckt_ab.map(|x| x.as_str()),
        "lehrt": s.lehrt.iter().map(|i| i.to_string()).collect::<Vec<_>>(),
        "bloecke": bloecke,
        "antwort": antwort,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testhilfe::{beispiel, json, schreibe, FACH, FACH_ORDNER, KNOTEN, LEKTION, THEMA};

    const PRUEFUNG: &str = "01M61H2E0000000000000000P1";
    const VERDECKT: &str = "01M61H2E0000000000000000P2";

    fn pruefungen_anlegen(dir: &Path) {
        schreibe(
            dir,
            &format!("{FACH_ORDNER}/pruefungen/{PRUEFUNG}-sose-2024.md"),
            &format!(
                "---\nid: {PRUEFUNG}\ntyp: pruefung\nschema: 1\ntitel: SoSe 2024\nfach: {FACH}\ndatum: 2024-07-01\nart: pruefung\ndauer: 90\nteilaufgaben:\n- nr: '1a'\n  punkte: 4\n  familie: Schwingung\n  themen: [{THEMA}]\n---\nAufgabe 1a: Federpendel.\n"
            ),
        );
        schreibe(
            dir,
            &format!("{FACH_ORDNER}/pruefungen/{VERDECKT}-wise-2025.md"),
            &format!(
                "---\nid: {VERDECKT}\ntyp: pruefung\nschema: 1\ntitel: WiSe 2025\nfach: {FACH}\ndatum: 2025-02-01\nart: pruefung\nunberuehrt: true\nlink: geheim-wise.pdf\nteilaufgaben:\n- nr: '1'\n  punkte: 10\n  familie: Geheim\n---\nGeheime Aufgabe.\n"
            ),
        );
    }

    #[test]
    fn lernstand_reads_nodes_and_topics_from_the_logs() {
        let (d, w) = beispiel();
        // No log yet: every statement exists with strength 0.
        let leer = json(&w.lernstand(None, None, None, None).unwrap());
        assert_eq!(leer["verteilung"]["kaum"], 3);
        assert_eq!(leer["verteilung"]["sitzt"], 0);
        assert_eq!(leer["schwaechste"].as_array().unwrap().len(), 3);
        assert_eq!(leer["schwaechste"][0]["gewissheit"], "unbekannt");
        assert_eq!(leer["themen"][0]["vertrauen"], 0.0);
        assert_eq!(leer["themen"][0]["ausblend_stufe"], "voll_beispiel");
        // No exam in the example: R = 0.5, nothing relevant, nothing to check, no error.
        assert_eq!(leer["schwaechste"][0]["handlung"], "in_ruhe");
        assert_eq!(leer["nachpruefen"], json!([]));

        let heute = chrono::Local::now().fixed_offset().to_rfc3339();
        schreibe(
            d.path(),
            "reviews/test-2026-10.jsonl",
            &format!(
                "{{\"art\":\"review\",\"karte\":\"{KNOTEN}\",\"note\":4,\"t\":\"{heute}\"}}\n"
            ),
        );
        let k = json(&w.lernstand(None, None, Some(KNOTEN), None).unwrap());
        assert_eq!(k["knoten"]["stand"]["staerke"], 0.5);
        assert_eq!(k["knoten"]["stand"]["koennen"], "wackelig");
        assert_eq!(k["knoten"]["stand"]["vertrauen"], 0.5);
        assert_eq!(k["knoten"]["stand"]["gewissheit"], "unsicher");
        assert_eq!(k["knoten"]["stand"]["stand"], 1.0);
        assert!(k["knoten"]["handlung"].is_string());
        assert_eq!(k["knoten"]["stand"]["herkunft"][0]["art"], "karte");
        assert!(k["kanten"].is_array() && k["ketten"].is_array());

        let t = json(&w.lernstand(None, Some(THEMA), None, None).unwrap());
        assert_eq!(t["thema"]["thema"], THEMA);
        assert_eq!(t["ausblend_stufe"], "voll_beispiel");
        assert_eq!(t["knoten"].as_array().unwrap().len(), 3);
        assert_eq!(t["tabelle"].as_array().unwrap().len(), 3);
        assert_eq!(t["anfang_allein"], "Anfang allein 0 von 0");
        assert!(t["was_wirkt"].is_null());

        // Also works by topic title, with wb_ansatz and wb_block/wb_feedback signals.
        schreibe(
            d.path(),
            "sitzungen/test-2026-10.jsonl",
            &format!(
                "{{\"art\":\"wb_ansatz\",\"brett\":\"B1\",\"plan\":\"P1\",\"schritt\":0,\"urteil\":\"allein\",\"hilfe\":0,\"thema\":\"{THEMA}\",\"t\":\"{heute}\"}}\n\
                 {{\"art\":\"wb_ansatz\",\"brett\":\"B1\",\"plan\":\"P1\",\"schritt\":1,\"urteil\":\"nach_hilfe\",\"hilfe\":1,\"thema\":\"{THEMA}\",\"t\":\"{heute}\"}}\n\
                 {{\"art\":\"wb_teilaufgabe\",\"brett\":\"B1\",\"plan\":\"P1\",\"schritt\":0,\"teil\":0,\"hilfe\":1,\"thema\":\"{THEMA}\",\"t\":\"{heute}\"}}\n\
                 {{\"art\":\"wb_block\",\"brett\":\"B1\",\"block\":\"BL1\",\"kacheln\":[\"K1\"],\"erklaerart\":\"rechnen\",\"thema\":\"{THEMA}\",\"t\":\"{heute}\"}}\n\
                 {{\"art\":\"wb_feedback\",\"brett\":\"B1\",\"block\":\"BL1\",\"gut\":true,\"betrifft\":\"erklaerung\",\"t\":\"{heute}\"}}\n"
            ),
        );
        let nach_titel = json(&w.lernstand(None, Some("Federpendel"), None, None).unwrap());
        assert_eq!(nach_titel["thema_id"], THEMA);
        assert_eq!(nach_titel["thema_titel"], "Federpendel");
        assert_eq!(nach_titel["ausblend_stufe"], "letzter_schritt_fehlt");
        assert_eq!(nach_titel["anfang_allein"], "Anfang allein 1 von 2");
        assert!(nach_titel["was_wirkt"]
            .as_str()
            .unwrap()
            .contains("Rechnen (1 Daumen hoch)"));

        let f = json(&w.lernstand(Some("tm"), None, None, Some(1)).unwrap());
        assert_eq!(f["schwaechste"].as_array().unwrap().len(), 1);
        assert_eq!(f["themen"][0]["thema"], THEMA);
        assert_eq!(f["themen"][0]["ausblend_stufe"], "letzter_schritt_fehlt");
        assert_eq!(f["verteilung"]["wackelig"], 1);
    }

    #[test]
    fn lernstand_errors_are_messages() {
        let (_d, w) = beispiel();
        assert!(w.lernstand(None, None, Some("x"), None).is_err());
        assert!(w
            .lernstand(None, None, Some(LEKTION), None)
            .unwrap_err()
            .contains("Kein Knoten"));
        assert!(w
            .lernstand(None, Some(LEKTION), None, None)
            .unwrap_err()
            .contains("keine Aussagen"));
        assert!(w.lernstand(Some("xy"), None, None, None).is_err());
    }

    /// TE3: a second call of the same tool with the vault unchanged is answered from memory, and
    /// a changed file brings a new calculation.
    #[test]
    fn a_second_call_without_a_change_comes_from_memory_and_a_change_ends_it() {
        let d = tempfile::tempdir().unwrap();
        let w = Werkzeuge::new(Vault::init(d.path()).unwrap());
        let spaeter = std::time::SystemTime::now() + std::time::Duration::from_secs(60);
        let mut berechnet = 0;
        let mut rufe = |w: &Werkzeuge, t: std::time::SystemTime| {
            w.zwischen_um("test", "a", t, || {
                berechnet += 1;
                Ok(format!("antwort {berechnet}"))
            })
            .unwrap()
        };
        assert_eq!(rufe(&w, spaeter), "antwort 1");
        assert_eq!(rufe(&w, spaeter), "antwort 1");
        // Another call (other arguments) is its own answer.
        assert_eq!(
            w.zwischen_um("test", "b", spaeter, || Ok("anders".into()))
                .unwrap(),
            "anders"
        );
        let log = d.path().join("sitzungen");
        std::fs::create_dir_all(&log).unwrap();
        std::fs::write(log.join("pc-2026-12.jsonl"), "{}\n").unwrap();
        // A freshly written file is younger than UNSICHER and never cached at SystemTime::now().
        assert_eq!(rufe(&w, std::time::SystemTime::now()), "antwort 2");
        assert_eq!(rufe(&w, std::time::SystemTime::now()), "antwort 3");
        // Past the coarse-clock window, the new stand is cached again.
        assert_eq!(rufe(&w, spaeter), "antwort 4");
        assert_eq!(rufe(&w, spaeter), "antwort 4");
        // A failed answer is never kept.
        assert!(w
            .zwischen_um("fehler", "", spaeter, || Err("Fehler: x".into()))
            .is_err());
        assert_eq!(
            w.zwischen_um("fehler", "", spaeter, || Ok("jetzt gut".into()))
                .unwrap(),
            "jetzt gut"
        );
    }

    /// TE3: without `alle` a subject lists its first topics and counts the rest; `fach` and `alle`
    /// bring everything.
    #[test]
    fn faecher_caps_the_topics_and_gives_them_all_on_request() {
        let (d, w) = beispiel();
        for n in 0..10 {
            let id = lern_core::Id::new();
            crate::testhilfe::schreibe(
                d.path(),
                &format!("{FACH_ORDNER}/themen/{id}-extra-{n}.md"),
                &format!(
                    "---\nid: {id}\ntyp: thema\nschema: 1\ntitel: Extra {n}\nfach: {FACH}\n---\nText.\n"
                ),
            );
        }
        let kurz = json(&w.faecher_mit(None, false).unwrap());
        let f = &kurz["faecher"][0];
        assert_eq!(f["themen"].as_array().unwrap().len(), STANDARD_THEMEN);
        assert_eq!(f["weitere_themen"], 11 - STANDARD_THEMEN);
        for ganz in [w.faecher_mit(None, true), w.faecher_mit(Some(FACH), false)] {
            let ganz = json(&ganz.unwrap());
            assert_eq!(ganz["faecher"][0]["themen"].as_array().unwrap().len(), 11);
            assert!(ganz["faecher"][0].get("weitere_themen").is_none());
        }
    }

    #[test]
    fn faecher_name_folder_and_topics() {
        let (_d, w) = beispiel();
        let out = json(&w.faecher().unwrap());
        let f = &out["faecher"][0];
        assert_eq!(f["id"], FACH);
        assert_eq!(f["ordner"], FACH_ORDNER);
        assert_eq!(f["themen"][0]["id"], THEMA);
    }

    #[test]
    fn faecher_shows_the_stage_of_a_topic_learned_at_the_whiteboard() {
        let (_d, w) = beispiel();
        let stufe =
            |w: &Werkzeuge| json(&w.faecher().unwrap())["faecher"][0]["themen"][0]["stufe"].clone();
        assert!(stufe(&w).is_null());
        let e = json!({"art": "wb_teilaufgabe", "brett": "B", "plan": "P1", "schritt": 0,
            "teil": 0, "hilfe": 2, "thema": THEMA});
        lern_core::log::append(
            &w.vault.path("sitzungen"),
            "pc",
            e.as_object().unwrap().clone(),
        )
        .unwrap();
        assert_eq!(stufe(&w), "H");
    }

    #[test]
    fn objekte_by_type_and_subject() {
        let (_d, w) = beispiel();
        let out = json(&w.objekte("knoten", None).unwrap());
        assert_eq!(out["objekte"].as_array().unwrap().len(), 3);
        assert!(out["objekte"][0]["aussage"].is_string());
        // `kurz` works like the ID and ignores case.
        let out = json(&w.objekte("thema", Some("tm")).unwrap());
        assert_eq!(out["objekte"][0]["id"], THEMA);
        assert!(w.objekte("ding", None).unwrap_err().contains("erlaubt"));
        assert!(w
            .objekte("knoten", Some("xy"))
            .unwrap_err()
            .contains("faecher"));
    }

    #[test]
    fn lektionen_filter_by_role() {
        let (_d, w) = beispiel();
        let alle = json(&w.lektionen(Some(FACH), Some(THEMA), None).unwrap());
        assert_eq!(alle["lektionen"][0]["id"], LEKTION);
        assert!(alle["lektionen"][0]["pfad"]
            .as_str()
            .unwrap()
            .starts_with(&format!("{FACH_ORDNER}/lektionen/")));
        let pfade = json(&w.lektionen(None, None, Some("lernpfad")).unwrap());
        assert_eq!(pfade["lektionen"].as_array().unwrap().len(), 1);
        let aufgaben = json(&w.lektionen(None, None, Some("aufgabe")).unwrap());
        assert!(aufgaben["lektionen"].as_array().unwrap().is_empty());
        assert!(w.lektionen(None, None, Some("quiz")).is_err());
        assert!(w.lektionen(None, Some("kein-thema"), None).is_err());
    }

    /// Claude.ai called two begun paths "done today" (6. 11.): `bearbeitung` says it plainly.
    #[test]
    fn lektionen_say_begun_with_its_step_and_finished() {
        let (_d, w) = beispiel();
        let stand = |w: &Werkzeuge| {
            json(&w.lektionen(None, None, Some("lernpfad")).unwrap())["lektionen"][0].clone()
        };
        assert_eq!(stand(&w)["bearbeitung"], "offen");
        let dir = w.vault.path("sitzungen");
        let logge = |e: Value| log::append(&dir, "pc", e.as_object().unwrap().clone()).unwrap();
        logge(
            json!({"art": "start", "lektion": LEKTION, "modus": "lern", "sitzung": "S1", "t": "2026-11-06T10:00:00+01:00"}),
        );
        for (s, t) in [("s-wette", "10:01"), ("s-ansatz", "10:02")] {
            logge(
                json!({"art": "schritt", "lektion": LEKTION, "schritt": s, "sitzung": "S1", "t": format!("2026-11-06T{t}:00+01:00")}),
            );
        }
        let l = stand(&w);
        assert_eq!(
            (l["bearbeitung"].as_str(), l["schritt"].as_u64()),
            (Some("begonnen"), Some(2))
        );
        assert!(l["schritte_gesamt"].as_u64().unwrap() >= 2);
        logge(
            json!({"art": "ende", "grund": "fertig", "lektion": LEKTION, "sitzung": "S1", "t": "2026-11-06T10:09:00+01:00"}),
        );
        let l = stand(&w);
        assert_eq!(l["bearbeitung"], "abgeschlossen");
        assert!(l.get("schritt").is_none());
        // A new run of a finished path shows its step like "Heute" does.
        logge(
            json!({"art": "start", "lektion": LEKTION, "modus": "lern", "sitzung": "S2", "t": "2026-11-06T11:00:00+01:00"}),
        );
        logge(
            json!({"art": "schritt", "lektion": LEKTION, "schritt": "s-wette", "sitzung": "S2", "t": "2026-11-06T11:01:00+01:00"}),
        );
        let l = stand(&w);
        assert_eq!(
            (l["bearbeitung"].as_str(), l["schritt"].as_u64()),
            (Some("abgeschlossen"), Some(1))
        );
    }

    /// A never opened lesson plays in C but has reached nothing (MCP audit 6. 11., finding 4).
    #[test]
    fn lektionen_split_play_stage_from_reached_stage() {
        let (_d, w) = beispiel();
        let l = |w: &Werkzeuge| {
            json(&w.lektionen(None, None, Some("lernpfad")).unwrap())["lektionen"][0].clone()
        };
        let neu = l(&w);
        assert_eq!(
            (&neu["spielstufe"], &neu["stufe_erreicht"]),
            (&json!("C"), &Value::Null)
        );
        assert!(neu.get("stufe").is_none());
        lern_core::heute::ensure_device(&w.vault).unwrap();
        lern_core::fortschritt::melde_stufe(
            &w.vault,
            LEKTION,
            lern_core::fortschritt::Stufe::AVorlaeufig,
            "test",
        )
        .unwrap();
        let a = l(&w);
        assert_eq!(
            (&a["spielstufe"], &a["stufe_erreicht"]),
            (&json!("A"), &json!("A?"))
        );
    }

    #[test]
    fn heute_says_where_to_go_on_like_the_app() {
        let (_d, w) = beispiel();
        assert_eq!(json(&w.heute().unwrap())["weiter"], Value::Null);
        assert!(json(&w.heute().unwrap())["uebungen_wiederholen"].is_array());
        let dir = w.vault.path("sitzungen");
        let logge = |e: Value| log::append(&dir, "pc", e.as_object().unwrap().clone()).unwrap();
        logge(
            json!({"art": "start", "lektion": LEKTION, "modus": "lern", "sitzung": "S1", "t": "2026-11-06T10:00:00+01:00"}),
        );
        logge(
            json!({"art": "schritt", "lektion": LEKTION, "schritt": "s-ansatz", "sitzung": "S1", "t": "2026-11-06T10:01:00+01:00"}),
        );
        let h = json(&w.heute().unwrap());
        assert_eq!(h["weiter"]["lektion"], LEKTION);
        assert_eq!(h["letzte_sitzung"]["fertig"], false);
        assert_eq!((&h["whiteboard"], &h["todos"]), (&Value::Null, &json!([])));
        assert!(h["lerntag"].is_string());

        // A whiteboard used after the lesson is where the app goes on; the tool shows it too.
        let jetzt = chrono::Local::now().fixed_offset();
        w.vault.set_device("pc").unwrap();
        lern_core::bretter::whiteboards::anlegen_frei(&w.vault, "Gauß", None, jetzt).unwrap();
        lern_core::todo::anlegen(&w.vault, "Blatt 6 abgeben", None, false).unwrap();
        let h = json(&w.heute().unwrap());
        assert_eq!(h["whiteboard"]["titel"], "Gauß");
        assert_eq!(h["weiter"]["lektion"], LEKTION);
        assert_eq!(h["todos"][0]["text"], "Blatt 6 abgeben");
    }

    #[test]
    fn in_doubt_an_untouched_exam_stays_hidden_in_suche_lies_and_heute() {
        for (wert, zu) in [("ja", true), ("true", true), ("false", false)] {
            let (d, w) = beispiel();
            schreibe(
                d.path(),
                &format!("{FACH_ORDNER}/pruefungen/{VERDECKT}-wise-2025.md"),
                &format!(
                    "---\nid: {VERDECKT}\ntyp: pruefung\nschema: 1\ntitel: WiSe 2025\nfach: {FACH}\ndatum: 2025-02-01\nart: pruefung\nunberuehrt: {wert}\nteilaufgaben:\n- nr: '1'\n  punkte: 10\n  lektionen: [{LEKTION}]\n---\nGeheime Aufgabe.\n"
                ),
            );
            log::append(
                &w.vault.path("sitzungen"),
                "pc",
                json!({"art": "start", "lektion": LEKTION, "modus": "lern", "sitzung": "S1", "t": "2026-11-06T10:00:00+01:00"})
                    .as_object()
                    .unwrap()
                    .clone(),
            )
            .unwrap();
            let treffer = json(&w.suche("Geheime Aufgabe", None).unwrap()).to_string();
            assert_eq!(!treffer.contains(VERDECKT), zu, "{wert}: {treffer}");
            assert_eq!(w.lies(Some(VERDECKT), None).is_err(), zu, "{wert}");
            let h = json(&w.heute().unwrap());
            assert_eq!(h["weiter"].is_null(), zu, "{wert}: {h}");
            assert_eq!(h["letzte_sitzung"].is_null(), zu, "{wert}: {h}");
        }
    }

    #[test]
    fn wiederholen_and_lage_answer_from_the_core() {
        let (d, w) = beispiel();
        // A topic opens its cards only once a stage-bearing object (here a method) reached A.
        let methode = "01M61H2E0000000000000000M1";
        schreibe(
            d.path(),
            &format!("knoten/{methode}-m.md"),
            &format!("---\nid: {methode}\ntyp: knoten\nschema: 1\ntitel: M\nart: methode\nfach: {FACH}\nthemen:\n- {THEMA}\n---\n"),
        );
        lern_core::heute::ensure_device(&w.vault).unwrap();
        lern_core::fortschritt::melde_stufe(
            &w.vault,
            methode,
            lern_core::fortschritt::Stufe::A,
            "test",
        )
        .unwrap();
        let roh = w.wiederholen().unwrap();
        let r = json(&roh);
        let karten = r["runde"]["karten"].as_array().unwrap();
        assert!(!karten.is_empty(), "{r}");
        assert!(karten[0]["id"].is_string() && karten[0]["art"].is_string());
        assert!(r["gesperrt"].is_u64() && r["je_art"].is_object());
        assert!(r.get("faellig").is_none() && r.get("neu").is_none());
        assert!(
            !roh.contains("\"antwort\"") && !roh.contains("\"richtig\""),
            "{roh}"
        );
        let l = json(&w.lage(Some(FACH), None).unwrap());
        assert!(l["lage"]["schwaechen"].is_array(), "{l}");
        assert!(l.get("naechstes_ziel").is_some());
        assert!(l["ziele"].is_array());
        assert!(l["uebungen_gesamt"].is_u64());
        assert!(w.lage(Some("xy"), None).unwrap_err().contains("faecher"));
    }

    /// 0.8.20, T2 (Testpunkt 18): `lage` caps `uebungen` and omits paused subjects; `faecher`
    /// marks paused subjects with `pausiert: true`.
    #[test]
    fn lage_is_capped_and_hides_paused_subjects_while_faecher_marks_them() {
        let (d, w) = beispiel();
        w.vault.set_device("pc").unwrap();
        for i in 0..15 {
            let id = Id::new();
            schreibe(
                d.path(),
                &format!("{FACH_ORDNER}/lektionen/{id}-a{i}.md"),
                &format!(
                    "---\nid: {id}\ntyp: lektion\nschema: 1\ntitel: Aufgabe {i}\nfach: {FACH}\nthema: {THEMA}\nrolle: uebung\n---\n## A {{#s-1}}\n\n:::frage\n?\n:::\n"
                ),
            );
        }
        let kurz = json(&w.lage(None, None).unwrap());
        assert_eq!(
            kurz["lage"]["uebungen"].as_array().unwrap().len(),
            STANDARD_LAGE
        );
        assert_eq!(kurz["uebungen_gesamt"], 15);
        let drei = json(&w.lage(None, Some(3)).unwrap());
        assert_eq!(drei["lage"]["uebungen"].as_array().unwrap().len(), 3);

        // Pause the subject: disappears from `lage` and is marked in `faecher`.
        let heute = lern_core::heute::lerntag(chrono::Local::now().fixed_offset());
        let fid: Id = FACH.parse().unwrap();
        lern_core::pause::pausieren(&w.vault, fid, heute, Some("bruecke")).unwrap();
        let pausiert = json(&w.lage(None, None).unwrap());
        assert!(pausiert["lage"]["uebungen"].as_array().unwrap().is_empty());
        assert_eq!(pausiert["uebungen_gesamt"], 0);
        assert!(pausiert["naechstes_ziel"].is_null());
        assert!(pausiert["ziele"].as_array().unwrap().is_empty());
        assert!(!pausiert.to_string().contains(FACH));

        let direkt = json(&w.lage(Some(FACH), Some(2)).unwrap());
        assert_eq!(direkt["pausiert"], true);
        assert_eq!(direkt["lage"]["uebungen"].as_array().unwrap().len(), 2);

        let faecher = json(&w.faecher().unwrap());
        assert_eq!(faecher["faecher"][0]["pausiert"], true);
    }

    /// 0.8.20, T2 (Testpunkt 29): Claude reads the novelties of the current or a named version,
    /// including which entries the learner already ticked off.
    #[test]
    fn neuerungen_reads_current_and_named_version_with_ticks() {
        let (_d, w) = beispiel();
        let aktuell = json(&w.neuerungen(None).unwrap());
        assert_eq!(aktuell["version"], lern_core::neuigkeiten::aktuell());
        let eintraege = aktuell["eintraege"].as_array().unwrap();
        assert!(!eintraege.is_empty());
        let erste_id = eintraege[0]["id"].as_str().unwrap().to_string();
        assert_eq!(eintraege[0]["abgehakt"], false);
        assert!(aktuell["versionen"].as_array().unwrap().len() >= 10);

        lern_core::neuigkeiten::hake_ab(&w.vault, &erste_id).unwrap();
        let nach = json(
            &w.neuerungen(Some(&format!("v{}", lern_core::neuigkeiten::aktuell())))
                .unwrap(),
        );
        assert_eq!(nach["eintraege"][0]["abgehakt"], true);

        let alt = json(&w.neuerungen(Some("0.8.11")).unwrap());
        assert_eq!(alt["version"], "0.8.11");
        assert!(alt["notizen"]
            .as_str()
            .unwrap()
            .contains("Tafel als eigener Reiter"));
        assert!(w
            .neuerungen(Some("99.99.99"))
            .unwrap_err()
            .contains("Bekannt:"));
    }

    #[test]
    fn lektion_lesen_gives_structure_and_findings() {
        let (_d, w) = beispiel();
        let out = json(&w.lektion_lesen(LEKTION).unwrap());
        let schritte = out["schritte"].as_array().unwrap();
        let ids: Vec<&str> = schritte.iter().map(|s| s["id"].as_str().unwrap()).collect();
        assert_eq!(
            ids,
            [
                "s-wette",
                "s-ansatz",
                "s-periode",
                "s-auswahl",
                "s-abschluss"
            ]
        );
        assert_eq!(schritte[1]["antwort"], "ausdruck");
        assert_eq!(schritte[1]["verdeckt_ab"], "H");
        assert_eq!(schritte[1]["lehrt"][0], KNOTEN);
        assert!(schritte[1]["bloecke"]
            .as_array()
            .unwrap()
            .contains(&json!("fehlbilder")));
        assert_eq!(schritte[3]["antwort"], "auswahl");
        assert_eq!(out["frontmatter"]["applet"], "test-feder");
        assert!(out["inhalt"].as_str().unwrap().contains("## Erst raten"));
        assert!(
            !out["befunde"]
                .as_array()
                .unwrap()
                .iter()
                .any(|b| b["schwere"] == "fehler"),
            "{}",
            out["befunde"]
        );
        assert_eq!(out["voraussetzungen_unsicher"], json!([]));
        assert!(w
            .lektion_lesen(KNOTEN)
            .unwrap_err()
            .contains("Keine Lektion"));
    }

    #[test]
    fn fortschritt_from_logs() {
        let (_d, w) = beispiel();
        lern_core::heute::ensure_device(&w.vault).unwrap();
        let offen = json(&w.fortschritt(Some(LEKTION)).unwrap());
        assert_eq!(offen["ohne_stufe"], true);
        assert!(offen.get("offen").is_none());
        lern_core::fortschritt::melde_stufe(
            &w.vault,
            LEKTION,
            lern_core::fortschritt::Stufe::H,
            "test",
        )
        .unwrap();
        let eins = json(&w.fortschritt(Some(LEKTION)).unwrap());
        assert_eq!(eins["stand"]["stufe"], "H");
        let alle = json(&w.fortschritt(None).unwrap());
        assert_eq!(alle["objekte"][LEKTION]["stufe"], "H");
    }

    #[test]
    fn sitzungen_filter_and_limit() {
        let (_d, w) = beispiel();
        let dir = w.vault.path("sitzungen");
        for i in 0..5 {
            let mut e = log::Event::new();
            e.insert("art".into(), json!("schritt"));
            e.insert("lektion".into(), json!(LEKTION));
            e.insert("sitzung".into(), json!("01M61J0000000000000000000A"));
            e.insert("t".into(), json!(format!("2026-11-02T18:0{i}:00+01:00")));
            log::append(&dir, "pc", e).unwrap();
        }
        let mut fremd = log::Event::new();
        fremd.insert("art".into(), json!("start"));
        fremd.insert("lektion".into(), json!(KNOTEN));
        log::append(&dir, "pc", fremd).unwrap();

        let out = json(&w.sitzungen(Some(LEKTION), None, Some(2)).unwrap());
        assert_eq!(out["gesamt"], 5);
        let e = out["ereignisse"].as_array().unwrap();
        assert_eq!(e.len(), 2);
        // the newest ones, in time order
        assert_eq!(e[1]["t"], "2026-11-02T18:04:00+01:00");
        assert_eq!(json(&w.sitzungen(None, None, None).unwrap())["gesamt"], 6);
    }

    #[test]
    fn eingang_lists_proposals_and_applet_drafts() {
        let (d, w) = beispiel();
        let v = lern_core::eingang::write(
            &w.vault,
            &lern_core::eingang::Vorschlag {
                titel: "Idee".into(),
                text: "Text".into(),
                ..Default::default()
            },
            "mcp",
        )
        .unwrap();
        schreibe(
            d.path(),
            "eingang/applets/test-feder/meta.json",
            &std::fs::read_to_string(d.path().join("applets/test-feder/meta.json")).unwrap(),
        );
        let out = json(&w.eingang_liste(None).unwrap());
        let e = out["eintraege"].as_array().unwrap();
        assert!(e
            .iter()
            .any(|x| x["pfad"] == v.pfad && x["typ"] == "vorschlag"));
        let applet = e.iter().find(|x| x["typ"] == "applet").unwrap();
        assert_eq!(applet["pfad"], "eingang/applets/test-feder/");
        assert_eq!(applet["hat_code"], false);
        let nur = json(&w.eingang_liste(Some("applets")).unwrap());
        assert_eq!(nur["eintraege"].as_array().unwrap().len(), 1);
        assert!(w.eingang_liste(Some("../faecher")).is_err());
    }

    #[test]
    fn pruefungen_filter_by_kind_and_title() {
        let (d, w) = beispiel();
        pruefungen_anlegen(d.path());
        schreibe(
            d.path(),
            &format!("{FACH_ORDNER}/pruefungen/01M61H2E0000000000000000P3-blatt-8.md"),
            &format!("---\nid: 01M61H2E0000000000000000P3\ntyp: pruefung\nschema: 1\ntitel: Übungsblatt 8 Optik\nfach: {FACH}\nart: uebung\nteilaufgaben:\n- nr: '1'\n  punkte: 5\n---\nAufgabe 1.\n"),
        );
        let ids = |art: Option<&str>, titel: Option<&str>| -> Vec<String> {
            let out = json(&w.pruefungen(Some(FACH), art, titel).unwrap());
            out["faecher"][0]["pruefungen"]
                .as_array()
                .unwrap()
                .iter()
                .map(|p| p["id"].as_str().unwrap().to_string())
                .collect()
        };
        assert_eq!(ids(None, None).len(), 3);
        assert_eq!(ids(Some("uebung"), None), ["01M61H2E0000000000000000P3"]);
        assert_eq!(ids(None, Some("OPTIK")), ["01M61H2E0000000000000000P3"]);
        assert_eq!(ids(Some("pruefung"), Some("sose")), [PRUEFUNG]);
        assert!(ids(Some("uebung"), Some("sose")).is_empty());
        let e = w.pruefungen(Some(FACH), Some("blatt"), None).unwrap_err();
        assert!(e.contains("uebung"), "{e}");
    }

    /// Without `fach` one line per exam: no parts, heatmap or suggestion, and no text of an exam
    /// kept back.
    #[test]
    fn pruefungen_without_a_subject_is_a_short_list() {
        let (d, w) = beispiel();
        pruefungen_anlegen(d.path());
        let out = json(&w.pruefungen(None, None, None).unwrap());
        assert!(out["hinweis"].as_str().unwrap().contains("`fach`"));
        let f = out["faecher"]
            .as_array()
            .unwrap()
            .iter()
            .find(|f| f["fach"] == "TM")
            .or_else(|| out["faecher"].as_array().unwrap().first())
            .unwrap();
        assert!(f.get("heatmap").is_none() && f.get("unberuehrt_vorschlag").is_none());
        let liste = f["pruefungen"].as_array().unwrap();
        let offen = liste.iter().find(|p| p["id"] == PRUEFUNG).unwrap();
        assert!(offen["teilaufgaben"].as_u64().unwrap() >= 1);
        assert!(offen.get("max").is_none());
        let verdeckt = liste.iter().find(|p| p["id"] == VERDECKT).unwrap();
        assert!(verdeckt["teilaufgaben"].is_null());
        assert_eq!(verdeckt["unberuehrt"], true);
        let roh = out.to_string();
        assert!(
            !roh.contains("Geheim") && !roh.contains("geheim-wise"),
            "{roh}"
        );
        // With a subject the full answer is still there.
        let voll = json(&w.pruefungen(Some("TM"), None, None).unwrap());
        assert!(voll["faecher"][0]["heatmap"].is_object());
    }

    #[test]
    fn pruefungen_hide_untouched_exam() {
        let (d, w) = beispiel();
        // Its text was read before the exam was kept back.
        let seite = lern_core::quelltext::SeitenText {
            seite: 1,
            text: "Aufgabe 1".into(),
        };
        let q = lern_core::quelltext::ablegen(&w.vault, "geheim-wise.pdf", &[seite], None)
            .unwrap()
            .id
            .unwrap();
        pruefungen_anlegen(d.path());
        // Neither the list, nor the exam, nor its source may name the sheet.
        for aus in [
            w.pruefungen(Some("TM"), None, None).unwrap(),
            w.pruefung_lesen(VERDECKT).unwrap(),
            w.objekte("quelle", None).unwrap(),
            w.suche("geheim wise", None).unwrap(),
        ] {
            assert!(!aus.contains("geheim-wise"), "{aus}");
        }
        assert!(w.lies(Some(&q), None).is_err());
        let out = json(&w.pruefungen(Some("TM"), None, None).unwrap());
        let f = &out["faecher"][0];
        let liste = f["pruefungen"].as_array().unwrap();
        assert_eq!(liste.len(), 2);
        let offen = liste.iter().find(|p| p["id"] == PRUEFUNG).unwrap();
        assert_eq!(offen["teilaufgaben"][0]["nr"], "1a");
        let verdeckt = liste.iter().find(|p| p["id"] == VERDECKT).unwrap();
        assert!(verdeckt["teilaufgaben"].is_null());
        assert_eq!(f["heatmap"]["familien"][0]["familie"], "Schwingung");
        // PP3: by examiner too, and nothing of the exam kept back there either (checked below).
        assert!(f["je_prof"]["profs"].is_array());
        assert!(!out.to_string().contains("Geheim"));

        let p = json(&w.pruefung_lesen(PRUEFUNG).unwrap());
        assert!(p["inhalt"].as_str().unwrap().contains("Aufgabe 1a"));
        // The same `stand` as `lies`, so a change needs no second call.
        let gelesen = json(&w.lies(Some(PRUEFUNG), None).unwrap());
        assert_eq!(p["stand"], gelesen["stand"]);
        assert!(p["stand"].is_string());
        let v = json(&w.pruefung_lesen(VERDECKT).unwrap());
        assert!(v["inhalt"].is_null());
        assert!(v["stand"].is_null());
        assert!(!v.to_string().contains("Geheim"));
        // `lies` must not open the back door.
        let pfad = format!("{FACH_ORDNER}/pruefungen/{VERDECKT}-wise-2025.md");
        assert!(w
            .lies(None, Some(&pfad))
            .unwrap_err()
            .contains("unberuehrt"));
        assert!(w.lies(Some(VERDECKT), None).is_err());
        let treffer = json(&w.suche("Geheime Aufgabe", None).unwrap());
        assert!(!treffer.to_string().contains(VERDECKT), "{treffer}");
        let treffer = json(&w.suche("Aufgabe 1a", None).unwrap());
        assert!(treffer.to_string().contains(PRUEFUNG), "{treffer}");
    }

    #[test]
    fn missing_task_text_is_named_not_left_out() {
        let (d, w) = beispiel();
        pruefungen_anlegen(d.path());
        const BLATT: &str = "01M61H2E0000000000000000B1";
        const MIT: &str = "01M61H2E0000000000000000A1";
        const LEER: &str = "01M61H2E0000000000000000A2";
        let aufgabe = |id: &str, frage: &str| {
            format!(
                "---\nid: {id}\ntyp: lektion\nschema: 1\ntitel: Aufgabe {id}\nfach: {FACH}\nrolle: uebung\n---\n## Aufgabe {{#s-aufgabe}}\n\n:::frage\n{frage}\n:::\n\n:::loesung\nT = 2 s\n:::\n"
            )
        };
        schreibe(
            d.path(),
            &format!("{FACH_ORDNER}/lektionen/{MIT}-mit.md"),
            &aufgabe(MIT, "Berechne die Periode."),
        );
        schreibe(
            d.path(),
            &format!("{FACH_ORDNER}/lektionen/{LEER}-leer.md"),
            &aufgabe(LEER, ""),
        );
        schreibe(
            d.path(),
            &format!("{FACH_ORDNER}/pruefungen/{BLATT}-blatt-3.md"),
            &format!(
                "---\nid: {BLATT}\ntyp: pruefung\nschema: 1\ntitel: Blatt 3\nfach: {FACH}\nart: uebung\nteilaufgaben:\n- {{nr: '1', punkte: 1, lektionen: [{MIT}]}}\n- {{nr: '2', punkte: 1}}\n- {{nr: '3', punkte: 1, lektionen: [{LEER}]}}\n---\n"
            ),
        );
        let p = json(&w.pruefung_lesen(BLATT).unwrap());
        assert_eq!(p["ohne_wortlaut"], json!(["2", "3"]));
        assert!(p["hinweis"].as_str().unwrap().contains("Wortlaut"), "{p}");
        let liste = json(&w.pruefungen(Some(FACH), None, None).unwrap());
        let blatt = liste["faecher"][0]["pruefungen"]
            .as_array()
            .unwrap()
            .iter()
            .find(|p| p["id"] == BLATT)
            .unwrap();
        assert_eq!(blatt["ohne_wortlaut"], json!(["2", "3"]));
        assert!(liste["hinweis"].as_str().unwrap().contains("Wortlaut"));

        let leer = json(&w.lektion_lesen(LEER).unwrap());
        assert!(
            leer["hinweis"].as_str().unwrap().contains("Wortlaut"),
            "{leer}"
        );
        let mit = json(&w.lektion_lesen(MIT).unwrap());
        assert!(mit["hinweis"].is_null(), "{mit}");

        // The wording stands in the exam's own text: no lesson needed, nothing to report.
        let p = json(&w.pruefung_lesen(PRUEFUNG).unwrap());
        assert_eq!(p["ohne_wortlaut"], json!([]), "{p}");
        assert!(p["hinweis"].is_null(), "{p}");
        let eigene = liste["faecher"][0]["pruefungen"]
            .as_array()
            .unwrap()
            .iter()
            .find(|p| p["id"] == PRUEFUNG)
            .unwrap();
        assert!(eigene.get("ohne_wortlaut").is_none(), "{eigene}");
    }

    #[test]
    fn applets_report_code_and_findings() {
        let (d, w) = beispiel();
        let out = json(&w.applets_liste().unwrap());
        let a = &out["applets"][0];
        assert_eq!(a["key"], "test-feder");
        assert_eq!(a["hat_code"], false);
        assert_eq!(a["gueltig"], false);
        assert_eq!(a["presets"], json!(["grundzustand", "masse-x4"]));
        schreibe(d.path(), "applets/test-feder/applet.js", "Kit.start({});\n");
        assert_eq!(
            json(&w.applets_liste().unwrap())["applets"][0]["gueltig"],
            true
        );
    }

    #[test]
    fn applet_lesen_gives_meta_and_code_inside_the_vault_only() {
        let (d, w) = beispiel();
        assert!(w
            .applet_lesen("test-feder")
            .unwrap_err()
            .contains("applet.js fehlt"));
        schreibe(d.path(), "applets/test-feder/applet.js", "Kit.start({});\n");
        let a = json(&w.applet_lesen(" test-feder ").unwrap());
        assert_eq!(a["key"], "test-feder");
        assert_eq!(a["meta"]["presets"]["masse-x4"]["parameter"]["m"], 4);
        assert_eq!(a["applet_js"], "Kit.start({});\n");
        assert!(w
            .applet_lesen("../notizen")
            .unwrap_err()
            .contains("ungültig"));
        assert!(w
            .applet_lesen("gibtsnicht")
            .unwrap_err()
            .contains("applets_liste"));
        let gross = "x".repeat(bruecke::MAX_CODE + 1);
        schreibe(d.path(), "applets/test-feder/applet.js", &gross);
        assert!(w.applet_lesen("test-feder").unwrap_err().contains("KiB"));
        #[cfg(unix)]
        {
            let aussen = tempfile::tempdir().unwrap();
            std::fs::write(aussen.path().join("meta.json"), "{}").unwrap();
            std::fs::write(aussen.path().join("applet.js"), "geheim").unwrap();
            std::os::unix::fs::symlink(aussen.path(), d.path().join("applets/weg")).unwrap();
            assert!(w.applet_lesen("weg").is_err());
        }
    }

    #[test]
    fn muendlich_protokolle_matches_core_empty_and_filtered() {
        use lern_core::pruefung_muendlich::{
            ergebnis_eintragen, frage_eintragen, protokolle_lesen, sitzung_starten,
            MuendlichEingabe, MuendlichFrage, MuendlichKonfig, MuendlichStand, PrueferStil,
            ThemaBewertung,
        };

        let (_d, w) = beispiel();
        w.vault().set_device("pc").unwrap();

        // Empty state
        let leer = json(&w.muendlich_protokolle(None).unwrap());
        assert_eq!(leer["anzahl"], 0);
        assert_eq!(leer["protokolle"], json!([]));

        let id1 = sitzung_starten(
            w.vault(),
            &MuendlichKonfig {
                fach: FACH.into(),
                themen: vec!["Wellenpaket".into(), "Tunneleffekt".into()],
                dauer_min: Some(30),
                stil: PrueferStil::Nachbohrend,
                eingabe: MuendlichEingabe::Stimme,
                mit_whiteboard: true,
                blindes_los: false,
            },
        )
        .unwrap();
        frage_eintragen(
            w.vault(),
            id1,
            &MuendlichFrage {
                nr: 1,
                thema: "Tunneleffekt".into(),
                frage: "Erklär den Tunneleffekt am Potentialwall.".into(),
                nachfragen: vec!["Wie skaliert die Breite?".into()],
                abgebrochen: true,
            },
        )
        .unwrap();
        ergebnis_eintragen(
            w.vault(),
            id1,
            FACH,
            600,
            &[ThemaBewertung {
                thema: "Tunneleffekt".into(),
                stand: MuendlichStand::Nicht,
                grund: "Bei der exponentiellen Dämpfung abgebrochen.".into(),
                muster_antwort: Some("T ~ exp(-2 kappa a)".into()),
            }],
            Some("Tunneleffekt wiederholen."),
        )
        .unwrap();

        let _id2 = sitzung_starten(
            w.vault(),
            &MuendlichKonfig {
                fach: "t2".into(),
                themen: vec!["Maxwell".into()],
                dauer_min: None,
                stil: PrueferStil::Streng,
                eingabe: MuendlichEingabe::Tippen,
                mit_whiteboard: false,
                blindes_los: true,
            },
        )
        .unwrap();

        // All protocols must match lern-core exactly
        let kern_alle = protokolle_lesen(w.vault(), None).unwrap();
        let mcp_alle = json(&w.muendlich_protokolle(None).unwrap());
        assert_eq!(mcp_alle["anzahl"], 2);
        assert_eq!(
            mcp_alle["protokolle"],
            serde_json::to_value(&kern_alle).unwrap()
        );

        // Filter by subject ID and by subject kurz ("e4" -> FACH)
        let kern_fach = protokolle_lesen(w.vault(), Some(FACH)).unwrap();
        let mcp_id = json(&w.muendlich_protokolle(Some(FACH)).unwrap());
        assert_eq!(mcp_id["anzahl"], 1);
        assert_eq!(
            mcp_id["protokolle"],
            serde_json::to_value(&kern_fach).unwrap()
        );

        let mcp_t2 = json(&w.muendlich_protokolle(Some("t2")).unwrap());
        assert_eq!(mcp_t2["anzahl"], 1);
        assert_eq!(mcp_t2["protokolle"][0]["fach"], "t2");

        let mcp_none = json(&w.muendlich_protokolle(Some("unbekannt")).unwrap());
        assert_eq!(mcp_none["anzahl"], 0);
        assert_eq!(mcp_none["protokolle"], json!([]));
    }
}
