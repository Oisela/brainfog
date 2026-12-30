//! What the tutor may see of a file of the vault. The bridge decides first (`lern-mcp`: only
//! Markdown in the vault, no exam kept back); this comes on top, because the bridge serves the
//! learner's own Claude for building, while the tutor sits next to someone who is still learning.
//!
//! An allow list by type: what is not named here is refused. Text of a lesson or an exam goes out
//! rebuilt from what may be shown, never as the file with something cut out, so a block the parser
//! does not know cannot slip through.

use std::collections::{BTreeSet, HashSet};

use chrono::NaiveDate;
use serde_json::Value;

use crate::altpruefung::{Art, Pruefung};
use crate::frontmatter::{self, Document};
use crate::lektion::{self, Schritt};
use crate::log::{self, Event};
use crate::zuruecksetzen::{self, Sicht};
use crate::{blatt, karten, probepruefung, steuerung, Id, Result, Vault};

/// What one read may bring. Every turn pays for it.
pub const MAX_ZEICHEN: usize = 20_000;

const NACH_VERSUCH: &str = "_Lösung und Hinweise öffnen sich nach deinem eigenen Versuch._";

/// Typ that goes out as it is: nothing in these waits for an attempt.
const OFFEN: &[&str] = &["fach", "thema", "notiz"];
/// What a part of an exam says before the first attempt.
const KOPF_PRUEFUNG: &[&str] = &[
    "id",
    "typ",
    "titel",
    "fach",
    "art",
    "datum",
    "dauer",
    "abgabe",
    "abgabe_ab",
];

fn text<'a>(e: &'a Event, key: &str) -> Option<&'a str> {
    e.get(key).and_then(Value::as_str)
}

/// What a turn has to know to decide, read once when it starts.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Lage {
    /// Steps with an own attempt, as `(lesson, step)`.
    versucht: BTreeSet<(String, String)>,
    /// Parts of a sheet with an answer, as `(sheet, nr)`.
    beantwortet: BTreeSet<(String, String)>,
    /// Exams whose mock exam was handed in.
    abgegeben: BTreeSet<Id>,
    /// Exams with a mock exam running: nothing of them while the clock runs.
    laufend: BTreeSet<Id>,
    /// Lessons of exams kept back.
    verborgen: BTreeSet<Id>,
    /// PDF file names (lower case) of exams kept back.
    verdeckte_pdfs: BTreeSet<String>,
    /// Cards that are not free yet, nodes among them.
    gesperrt: BTreeSet<String>,
}

fn versuche_lesen(sitzungen: &[Event]) -> BTreeSet<(String, String)> {
    let mut lektion_von = std::collections::BTreeMap::new();
    for e in sitzungen {
        if text(e, "art") == Some("start") && text(e, "modus") != Some("bau") {
            if let (Some(s), Some(l)) = (text(e, "sitzung"), text(e, "lektion")) {
                lektion_von.insert(s, l);
            }
        }
    }
    let mut aufgaben = std::collections::BTreeMap::new();
    let mut out = BTreeSet::new();
    for e in sitzungen {
        match text(e, "art") {
            Some("versuch") => {
                let lektion = text(e, "sitzung").and_then(|s| lektion_von.get(s));
                if let (Some(l), Some(s)) = (lektion, text(e, "schritt")) {
                    out.insert((l.to_string(), s.to_string()));
                }
            }
            // A task of the vault inside a guided session: its text is a copy of the step.
            Some("tutor_aufgabe") => {
                if let (Some(a), Some(l), Some(s)) =
                    (text(e, "aufgabe"), text(e, "lektion"), text(e, "schritt"))
                {
                    aufgaben.insert(a, (l, s));
                }
            }
            Some("tutor_versuch") => {
                if let Some((l, s)) = text(e, "aufgabe").and_then(|a| aufgaben.get(a)) {
                    out.insert((l.to_string(), s.to_string()));
                }
            }
            _ => {}
        }
    }
    out
}

impl Lage {
    pub fn laden(vault: &Vault, heute: NaiveDate) -> Result<Lage> {
        let sitzungen_log = zuruecksetzen::lesen(vault, "sitzungen", Sicht::Lernstand)?;
        let sitzungen = &sitzungen_log.events;
        let alle_sitzungen_log = zuruecksetzen::lesen(vault, "sitzungen", Sicht::Alles)?;
        let alle_sitzungen = &alle_sitzungen_log.events;
        let mut abgegeben = BTreeSet::new();
        for (probe, pruefung, _) in probepruefung::probe_ids(alle_sitzungen) {
            if matches!(
                probepruefung::stand(alle_sitzungen, probe, None).map(|s| s.phase),
                Some(probepruefung::Phase::Abgegeben)
            ) {
                abgegeben.insert(pruefung);
            }
        }
        let mut laufend = BTreeSet::new();
        for (probe, pruefung, _) in probepruefung::probe_ids(sitzungen) {
            if matches!(
                probepruefung::stand(sitzungen, probe, None).map(|s| s.phase),
                Some(phase) if phase != probepruefung::Phase::Abgegeben
            ) {
                laufend.insert(pruefung);
            }
        }
        Ok(Lage {
            versucht: versuche_lesen(sitzungen),
            beantwortet: blatt::antworten(sitzungen)
                .into_iter()
                .map(|a| (a.blatt.to_string(), a.nr))
                .collect(),
            abgegeben,
            laufend,
            verborgen: steuerung::zurueckgehaltene_lektionen(vault)?,
            verdeckte_pdfs: steuerung::zurueckgehaltene_pdfs(vault)?,
            gesperrt: karten::gesperrte(vault, heute)?,
        })
    }

    /// The text the tutor gets for this file, or the sentence why it gets none. `pfad` is relative
    /// to the vault, as the bridge read it.
    pub fn sicht(&self, pfad: &str, inhalt: &str) -> std::result::Result<String, String> {
        if pfad.starts_with("papierkorb/") {
            return Err("Der Papierkorb ist für den Tutor zu.".into());
        }
        let doc = frontmatter::parse(inhalt);
        let typ = doc.as_ref().ok().and_then(|d| d.get_str("typ"));
        let text = match (typ, doc.as_ref()) {
            // Notes from Obsidian may come without frontmatter.
            (None, _) if pfad.starts_with("notizen/") => inhalt.to_string(),
            (Some(t), Ok(_)) if OFFEN.contains(&t) => inhalt.to_string(),
            (Some("quelle"), Ok(d)) => self.quelle(d, inhalt)?,
            (Some("lektion"), Ok(d)) => self.lektion(d, inhalt)?,
            (Some("pruefung"), Ok(d)) => self.pruefung(d)?,
            (Some("karte" | "knoten"), Ok(d)) => self.karte(d, inhalt)?,
            _ => return Err("Diese Datei ist für den Tutor zu.".into()),
        };
        Ok(gekuerzt(text))
    }

    /// May a hit of a search name this file at all? Its snippet only stays with [`Lage::offen`].
    pub fn sichtbar(&self, pfad: &str, inhalt: &str) -> bool {
        self.sicht(pfad, inhalt).is_ok()
    }

    /// A snippet of this type cannot give anything away.
    pub fn offen(typ: Option<&str>) -> bool {
        typ.is_some_and(|t| OFFEN.contains(&t))
    }

    /// PDF file names (lower case) of exams kept back.
    pub(crate) fn verdeckte_pdfs(&self) -> &BTreeSet<String> {
        &self.verdeckte_pdfs
    }

    fn quelle(&self, d: &Document, inhalt: &str) -> std::result::Result<String, String> {
        if d.get_str("datei")
            .is_some_and(|datei| steuerung::pdf_verdeckt(&self.verdeckte_pdfs, datei))
        {
            return Err("Diese Quelle gehört zu einer zurückgehaltenen Prüfung.".into());
        }
        Ok(inhalt.to_string())
    }

    fn karte(&self, d: &Document, inhalt: &str) -> std::result::Result<String, String> {
        match d.id() {
            Some(id) if self.gesperrt.contains(&id.to_string()) => {
                Err("Diese Karte ist gesperrt: Sie hat kein bekanntes Thema.".into())
            }
            Some(_) => Ok(inhalt.to_string()),
            None => Err("Diese Datei ist für den Tutor zu.".into()),
        }
    }

    /// Only the attempts, by the same rule as [`Lage::laden`] (all sessions, as the tutor in the
    /// app counts them), for a caller that needs nothing else and must stay fast: `sitzungen` are
    /// the events of all of `sitzungen/`, no other log. `verborgen` holds the lesson if its exam is
    /// kept back.
    pub fn nur_versuche(sitzungen: &[Event], verborgen: BTreeSet<Id>) -> Lage {
        Lage {
            versucht: versuche_lesen(sitzungen),
            verborgen,
            ..Lage::default()
        }
    }

    /// Has the learner tried this step himself?
    pub fn versucht(&self, lektion: Id, schritt: &str) -> bool {
        self.versucht
            .contains(&(lektion.to_string(), schritt.to_string()))
    }

    /// One step of a lesson by the rule [`Lage::sicht`] applies to every step of it.
    pub fn schritt_sicht(&self, d: &Document, s: &Schritt) -> std::result::Result<String, String> {
        let (id, aufgabe) = self.lektion_kopf(d)?;
        let offen = self.versucht(id, &s.id);
        let mut t = String::new();
        schritt_text(s, offen, aufgabe, &mut t);
        Ok(gekuerzt(t))
    }

    /// The lesson's ID and whether it is a task, or why it stays closed.
    fn lektion_kopf(&self, d: &Document) -> std::result::Result<(Id, bool), String> {
        let id = d.id().ok_or("Diese Datei ist für den Tutor zu.")?;
        if self.verborgen.contains(&id) {
            return Err("Diese Aufgabe gehört zu einer zurückgehaltenen Prüfung.".into());
        }
        Ok((id, d.get_str("rolle").is_some_and(|r| !r.trim().is_empty())))
    }

    fn lektion(&self, d: &Document, inhalt: &str) -> std::result::Result<String, String> {
        let (id, aufgabe) = self.lektion_kopf(d)?;
        let l = lektion::lade(inhalt).map_err(|_| "Diese Lektion lässt sich nicht lesen.")?;
        let titel = d.get_str("titel").unwrap_or_default();
        let mut t = format!("# {titel}\n\n");
        if !l.einleitung.trim().is_empty() {
            t.push_str(l.einleitung.trim());
            t.push_str("\n\n");
        }
        for s in &l.schritte {
            let offen = self.versucht(id, &s.id);
            schritt_text(s, offen, aufgabe, &mut t);
        }
        Ok(t)
    }

    fn pruefung(&self, d: &Document) -> std::result::Result<String, String> {
        let p = Pruefung::from_document(d).map_err(|_| "Diese Prüfung lässt sich nicht lesen.")?;
        if self.laufend.contains(&p.id) {
            return Err("Zu dieser Prüfung läuft gerade eine Probeprüfung.".into());
        }
        let abgegeben = self.abgegeben.contains(&p.id);
        if p.unberuehrt && !abgegeben {
            return Err("Diese Prüfung ist für die Probeprüfung zurückgehalten.".into());
        }
        let beantwortet = |nr: &str| {
            abgegeben
                || self
                    .beantwortet
                    .contains(&(p.id.to_string(), nr.to_string()))
        };
        let mut t = String::new();
        for k in KOPF_PRUEFUNG {
            if let Some(v) = d.meta.get(*k).and_then(|v| serde_yaml::to_string(v).ok()) {
                t.push_str(&format!("{k}: {}\n", v.trim()));
            }
        }
        t.push('\n');
        for a in &p.teilaufgaben {
            let name = a.titel.as_deref().unwrap_or_default();
            t.push_str(&format!("- {} {name} ({} P.)", a.nr, a.punkte));
            // The topic gives the method away, and a source is where the solution stands.
            if beantwortet(&a.nr) {
                if !a.themen.is_empty() {
                    t.push_str(&format!(", Themen: {}", a.themen.join(", ")));
                }
                if let Some(q) = &a.quelle {
                    t.push_str(&format!(", Quelle: {q}"));
                }
            }
            t.push('\n');
            // A sheet's hints are the ladder the tutor gives in turn (docs/format/uebungsblatt.md);
            // other exam kinds wait for an own attempt.
            if p.art == Art::Uebung || beantwortet(&a.nr) {
                for h in blatt::hinweise(d, &a.nr) {
                    t.push_str(&format!("  - Hinweis: {h}\n"));
                }
            }
        }
        if !d.body.trim().is_empty() {
            let gefiltert = pruefung_body_filtern(&d.body, &p, &beantwortet);
            if !gefiltert.trim().is_empty() {
                t.push('\n');
                t.push_str(gefiltert.trim());
                t.push('\n');
            }
        }
        Ok(t)
    }
}

/// Matches a `## <heading>` line to a known part number of `p`, accepting `## 1`, `## 1: Titel`,
/// `## Aufgabe 1`, or `## Teilaufgabe 1`. Unknown headings return `None`.
fn abschnitt_nr<'a>(ueberschrift: &str, p: &'a Pruefung) -> Option<&'a str> {
    let rest = ueberschrift.trim();
    let ohne_wort = ["aufgabe ", "teilaufgabe "]
        .iter()
        .find_map(|prefix| {
            rest.get(..prefix.len())
                .filter(|head| head.eq_ignore_ascii_case(prefix))
                .map(|_| rest[prefix.len()..].trim_start())
        })
        .unwrap_or(rest);
    let token = ohne_wort.split_whitespace().next().unwrap_or("");
    let bereinigt = token.trim_end_matches([':', '.', ')', '-', '–']);
    p.teilaufgaben
        .iter()
        .find(|a| a.nr == rest || a.nr == ohne_wort || a.nr == token || a.nr == bereinigt)
        .map(|a| a.nr.as_str())
}

/// Keeps only `## <nr>` sections of answered parts; unknown headings and preamble stay out.
/// A body without `## ` sections only opens once every part has been answered.
fn pruefung_body_filtern(body: &str, p: &Pruefung, beantwortet: &impl Fn(&str) -> bool) -> String {
    let mut in_code = false;
    let hat_abschnitte = body.lines().any(|z| {
        let t = z.trim_start();
        if t.starts_with("```") {
            in_code = !in_code;
            return false;
        }
        !in_code && t.starts_with("## ")
    });
    if !hat_abschnitte {
        return if !p.teilaufgaben.is_empty() && p.teilaufgaben.iter().all(|a| beantwortet(&a.nr)) {
            body.to_string()
        } else {
            String::new()
        };
    }
    let mut out = String::new();
    let mut sichtbar = false;
    let mut in_code = false;
    for zeile in body.lines() {
        let trimmed = zeile.trim_start();
        if trimmed.starts_with("```") {
            in_code = !in_code;
        } else if !in_code {
            if let Some(rest) = trimmed.strip_prefix("## ") {
                sichtbar = abschnitt_nr(rest, p).is_some_and(beantwortet);
            } else if trimmed.starts_with("# ") {
                sichtbar = false;
            }
        }
        if sichtbar {
            out.push_str(zeile);
            out.push('\n');
        }
    }
    out
}

/// One step. Before an attempt only what the learner sees before answering: a step that asks
/// something shows the question alone, because its explanation is the way there.
fn schritt_text(s: &Schritt, offen: bool, aufgabe: bool, t: &mut String) {
    t.push_str(&format!("## {}\n\n", s.titel));
    let fragt = s.frage.is_some() || s.wette.is_some() || s.loesung.is_some();
    let erklaerung = offen || (!fragt && !aufgabe && s.verdeckt_ab.is_none());
    if erklaerung && !s.erklaerung.trim().is_empty() {
        t.push_str(s.erklaerung.trim());
        t.push_str("\n\n");
    }
    if let Some(f) = &s.frage {
        t.push_str(f.text.trim());
        t.push_str("\n\n");
    }
    if !offen {
        if fragt {
            t.push_str(NACH_VERSUCH);
            t.push_str("\n\n");
        }
        return;
    }
    for h in s.hinweise.iter().flatten() {
        t.push_str(&format!("- Hinweis: {}\n", h.trim()));
    }
    if let Some(l) = &s.loesung {
        t.push_str(&format!("\nLösung: {}\n\n", l.trim()));
    }
    if let Some(k) = &s.kernaussage {
        t.push_str(&format!("Kernaussage: {}\n\n", k.trim()));
    }
}

/// Arts of `sitzungen/` that hold what the learner did, and only those: a copied task of a guided
/// session carries its solution, so the list names what may go out, not what may not.
const VERLAUF_ARTEN: &[&str] = &["versuch", "tutor_versuch", "blatt_stand", "blatt_ansatz"];
const VERLAUF_FELDER: &[&str] = &[
    "art",
    "t",
    "schritt",
    "text",
    "ergebnis",
    "wahl",
    "weiss_nicht",
    "blatt",
    "nr",
    "stand",
];

/// The learner's own attempts and approaches, the newest last. `lektion` narrows it to one lesson.
pub fn eigener_verlauf(vault: &Vault, lektion: Option<Id>, anzahl: usize) -> Result<Vec<Value>> {
    let sitzungen_log = log::read_shared(&vault.path("sitzungen"))?;
    let sitzungen = &sitzungen_log.events;
    let lektion = lektion.map(|l| l.to_string());
    // One pass for the sessions of this lesson: the log only grows.
    let eigene: Option<HashSet<&str>> = lektion.as_deref().map(|l| {
        sitzungen
            .iter()
            .filter(|s| text(s, "art") == Some("start") && text(s, "lektion") == Some(l))
            .filter_map(|s| text(s, "sitzung"))
            .collect()
    });
    let gehoert = |e: &Event| match &eigene {
        None => true,
        Some(ids) => text(e, "sitzung").is_some_and(|s| ids.contains(s)),
    };
    let zeilen: Vec<Value> = sitzungen
        .iter()
        .filter(|e| gehoert(e))
        .filter_map(verlauf_zeile)
        .collect();
    let weg = zeilen.len().saturating_sub(anzahl);
    Ok(zeilen.into_iter().skip(weg).collect())
}

/// One event as [`eigener_verlauf`] shows it, `None` for an art that is not the learner's own.
pub fn verlauf_zeile(e: &Event) -> Option<Value> {
    text(e, "art").filter(|a| VERLAUF_ARTEN.contains(a))?;
    let felder = e
        .iter()
        .filter(|(k, _)| VERLAUF_FELDER.contains(&k.as_str()))
        .map(|(k, v)| (k.clone(), v.clone()));
    Some(Value::Object(felder.collect()))
}

fn gekuerzt(text: String) -> String {
    match text.char_indices().nth(MAX_ZEICHEN) {
        Some((bis, _)) => format!("{}\n\n[gekürzt]", &text[..bis]),
        None => text,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn kopiere(von: &std::path::Path, nach: &std::path::Path) {
        std::fs::create_dir_all(nach).unwrap();
        for e in std::fs::read_dir(von).unwrap() {
            let e = e.unwrap();
            let ziel = nach.join(e.file_name());
            if e.file_type().unwrap().is_dir() {
                kopiere(&e.path(), &ziel);
            } else {
                std::fs::copy(e.path(), ziel).unwrap();
            }
        }
    }

    fn beispiel() -> (tempfile::TempDir, Vault) {
        let dir = tempfile::tempdir().unwrap();
        let quelle =
            std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../docs/beispiel/vault");
        kopiere(&quelle, dir.path());
        let v = Vault::open(dir.path()).unwrap();
        v.set_device("test").unwrap();
        (dir, v)
    }

    const LEKTION: &str = "01M61H2CRWABBTQCJQ6750P1X2";

    fn lektion_datei(v: &Vault) -> (String, String) {
        let o = crate::objekte::find(v, LEKTION.parse().unwrap())
            .unwrap()
            .unwrap();
        let rel = o
            .path
            .strip_prefix(v.root())
            .unwrap()
            .to_string_lossy()
            .replace('\\', "/");
        (rel, std::fs::read_to_string(o.path).unwrap())
    }

    fn heute() -> NaiveDate {
        NaiveDate::from_ymd_opt(2026, 11, 1).unwrap()
    }

    #[test]
    fn a_lesson_shows_no_solution_before_the_attempt() {
        let (_d, v) = beispiel();
        let (rel, text) = lektion_datei(&v);
        let lage = Lage::laden(&v, heute()).unwrap();
        let s = lage.sicht(&rel, &text).unwrap();
        assert!(s.contains("Bewegungsgleichung"), "{s}");
        for verborgen in [
            "sqrt(D/m)",
            "Leite $x(t)$ zweimal",
            "Woher kommt die 2",
            "Zweimal ableiten ergibt",
            "fehlbilder",
            "ki:",
        ] {
            assert!(!s.contains(verborgen), "{verborgen} in {s}");
        }
    }

    #[test]
    fn an_own_attempt_opens_that_step_and_only_that_step() {
        let (_d, v) = beispiel();
        let (rel, text) = lektion_datei(&v);
        let mut lage = Lage::laden(&v, heute()).unwrap();
        lage.versucht.insert((LEKTION.into(), "s-ansatz".into()));
        let s = lage.sicht(&rel, &text).unwrap();
        assert!(s.contains("Leite $x(t)$ zweimal"), "{s}");
        assert!(s.contains(NACH_VERSUCH), "other steps stay closed: {s}");
    }

    #[test]
    fn attempts_come_from_the_logs_also_through_a_guided_session() {
        let ereignis = |w: Value| w.as_object().unwrap().clone();
        let l = serde_json::json!({"art": "start", "sitzung": "s1", "lektion": "L"});
        let bau =
            serde_json::json!({"art": "start", "sitzung": "s2", "lektion": "B", "modus": "bau"});
        let log = vec![
            ereignis(l),
            ereignis(bau),
            ereignis(serde_json::json!({"art": "versuch", "sitzung": "s1", "schritt": "s-a"})),
            ereignis(serde_json::json!({"art": "versuch", "sitzung": "s2", "schritt": "s-b"})),
            ereignis(
                serde_json::json!({"art": "tutor_aufgabe", "aufgabe": "A", "lektion": "M", "schritt": "s-c"}),
            ),
            ereignis(serde_json::json!({"art": "tutor_versuch", "aufgabe": "A"})),
        ];
        let v = versuche_lesen(&log);
        assert!(v.contains(&("L".to_string(), "s-a".to_string())));
        assert!(v.contains(&("M".to_string(), "s-c".to_string())));
        assert_eq!(v.len(), 2, "a build run is no attempt: {v:?}");
    }

    const FACH: &str = "01M61H2CE45YKR6N0PCTWSMM3C";

    fn pruefung(id: &str, zusatz: &str) -> String {
        format!(
            "---\nid: {id}\ntyp: pruefung\nschema: 1\ntitel: SoSe\nfach: {FACH}\nart: pruefung\n{zusatz}teilaufgaben:\n- nr: '1'\n  punkte: 4\n  themen: [Geheimthema]\n  quelle: alt.pdf#page=9\n---\nAufgabentext Federpendel.\n"
        )
    }

    #[test]
    fn an_exam_shows_only_its_list_until_a_part_was_answered() {
        let id = Id::new();
        let lage = Lage::default();
        let s = lage
            .sicht("x/p.md", &pruefung(&id.to_string(), ""))
            .unwrap();
        assert!(s.contains("- 1"), "{s}");
        for verborgen in ["Geheimthema", "alt.pdf", "Federpendel"] {
            assert!(!s.contains(verborgen), "{verborgen} in {s}");
        }
        let mut lage = Lage::default();
        lage.beantwortet.insert((id.to_string(), "1".into()));
        let s = lage
            .sicht("x/p.md", &pruefung(&id.to_string(), ""))
            .unwrap();
        assert!(
            s.contains("Geheimthema") && s.contains("Federpendel"),
            "{s}"
        );
    }

    /// VERTRAG-1: the sheet's sequence gives the `hinweise` of a part in turn, so the tutor
    /// sees them.
    #[test]
    fn a_sheet_shows_the_hints_of_its_parts() {
        let id = Id::new().to_string();
        let blatt = pruefung(&id, "")
            .replace("art: pruefung", "art: uebung")
            .replace(
                "  quelle: alt.pdf#page=9\n",
                "  hinweise:\n  - Erst skizzieren.\n  - Vorzeichen prüfen.\n",
            );
        let s = Lage::default().sicht("x/p.md", &blatt).unwrap();
        assert!(
            s.contains("Hinweis: Erst skizzieren.") && s.contains("Hinweis: Vorzeichen prüfen."),
            "{s}"
        );
    }

    #[test]
    fn exams_kept_back_and_running_ones_stay_closed() {
        let id = Id::new();
        let lage = Lage::default();
        let zurueck = pruefung(&id.to_string(), "unberuehrt: true\n");
        assert!(lage
            .sicht("x/p.md", &zurueck)
            .unwrap_err()
            .contains("zurückgehalten"));
        let mut lage = Lage::default();
        lage.laufend.insert(id);
        let offen = pruefung(&id.to_string(), "");
        assert!(lage.sicht("x/p.md", &offen).unwrap_err().contains("läuft"));
    }

    #[test]
    fn cards_are_open_at_any_stage() {
        let (_d, v) = beispiel();
        let lage = Lage::laden(&v, heute()).unwrap();
        let (liste, _) = crate::objekte::list(&v, crate::objekte::Typ::Knoten).unwrap();
        let o = liste
            .iter()
            .find(|o| o.doc.get_str("art") == Some("formel"))
            .unwrap();
        let text = std::fs::read_to_string(&o.path).unwrap();
        // No topic of the example has stage A, and the card is open (24. 11.).
        assert!(lage.sicht("knoten/a.md", &text).is_ok());
    }

    #[test]
    fn lessons_of_an_exam_kept_back_stay_closed() {
        let (_d, v) = beispiel();
        let (rel, text) = lektion_datei(&v);
        let lage = Lage {
            verborgen: [LEKTION.parse().unwrap()].into(),
            ..Lage::default()
        };
        assert!(lage.sicht(&rel, &text).is_err());
    }

    #[test]
    fn what_is_not_on_the_list_is_refused() {
        let lage = Lage::default();
        for (pfad, text) in [
            ("prompts/tutor/x.md", "---\ntyp: prompt\n---\nx"),
            ("eingang/feedback/a.md", "---\ntyp: feedback\n---\nx"),
            ("papierkorb/mcp/a.md", "---\ntyp: notiz\n---\nx"),
            ("sonst/a.md", "kein Kopf"),
            ("faecher/x/a.md", "---\ntyp: etwas-neues\n---\nx"),
        ] {
            assert!(lage.sicht(pfad, text).is_err(), "{pfad}");
        }
        assert!(lage.sicht("notizen/a.md", "Text ohne Kopf").is_ok());
        assert!(lage
            .sicht(
                "notizen/b.md",
                "---\ntyp: notiz\ntitel: B\n---\nEigene Notiz"
            )
            .unwrap()
            .contains("Eigene Notiz"));
    }

    #[test]
    fn the_own_history_holds_no_copied_solution() {
        let (_d, v) = beispiel();
        let schreibe = |w: Value| {
            let mut e = w.as_object().unwrap().clone();
            e.insert("t".into(), "2026-11-01T10:00:00+01:00".into());
            log::append(&v.path("sitzungen"), "test", e).unwrap();
        };
        schreibe(serde_json::json!({"art": "start", "sitzung": "s1", "lektion": LEKTION}));
        schreibe(serde_json::json!({
            "art": "versuch", "sitzung": "s1", "schritt": "s-a", "text": "mein Ansatz",
        }));
        schreibe(serde_json::json!({
            "art": "tutor_aufgabe", "aufgabe": "A", "text": "x", "loesung": "Geheime Lösung",
        }));
        let alle = eigener_verlauf(&v, None, 10).unwrap();
        assert_eq!(alle.len(), 1);
        assert_eq!(alle[0]["text"], "mein Ansatz");
        assert!(alle[0].get("sitzung").is_none());
        assert!(eigener_verlauf(&v, Some(Id::new()), 10).unwrap().is_empty());
        let eine = eigener_verlauf(&v, Some(LEKTION.parse().unwrap()), 10).unwrap();
        assert_eq!(eine.len(), 1);
    }

    #[test]
    fn the_history_of_a_lesson_keeps_only_its_sessions() {
        let (_d, v) = beispiel();
        let andere = Id::new().to_string();
        for w in [
            serde_json::json!({"art": "start", "sitzung": "s1", "lektion": LEKTION}),
            serde_json::json!({"art": "start", "sitzung": "s2", "lektion": andere}),
            serde_json::json!({"art": "start", "lektion": LEKTION}),
            serde_json::json!({"art": "versuch", "sitzung": "s1", "text": "a"}),
            serde_json::json!({"art": "versuch", "sitzung": "s2", "text": "b"}),
            serde_json::json!({"art": "versuch", "text": "ohne"}),
        ] {
            let mut e = w.as_object().unwrap().clone();
            e.insert("t".into(), "2026-11-01T10:00:00+01:00".into());
            log::append(&v.path("sitzungen"), "test", e).unwrap();
        }
        let texte = |l: Option<&str>| -> Vec<String> {
            eigener_verlauf(&v, l.map(|l| l.parse().unwrap()), 10)
                .unwrap()
                .iter()
                .map(|z| z["text"].as_str().unwrap().to_string())
                .collect()
        };
        assert_eq!(texte(None), ["a", "b", "ohne"]);
        assert_eq!(texte(Some(LEKTION)), ["a"]);
        assert_eq!(texte(Some(&andere)), ["b"]);
    }

    #[test]
    fn a_long_file_is_cut() {
        let lage = Lage::default();
        let s = lage
            .sicht("notizen/a.md", &"x".repeat(MAX_ZEICHEN + 10))
            .unwrap();
        assert!(s.ends_with("[gekürzt]"));
    }

    #[test]
    fn quelle_with_withheld_pdf_is_blocked_and_not_offen() {
        assert!(!Lage::offen(Some("quelle")));
        let mut lage = Lage::default();
        lage.verdeckte_pdfs.insert("klausur_2025.pdf".into());
        let geheim = "---\ntyp: quelle\ntitel: Klausur\ndatei: Klausur_2025.pdf\n---\nInhalt";
        let frei = "---\ntyp: quelle\ntitel: Skript\ndatei: Skript.pdf\n---\nInhalt";
        assert!(lage
            .sicht("quellen/k.md", geheim)
            .unwrap_err()
            .contains("zurückgehaltenen Prüfung"));
        assert!(lage.sicht("quellen/s.md", frei).is_ok());
    }

    #[test]
    fn untouched_exam_opens_after_abgegeben() {
        let id = Id::new();
        let zurueck = pruefung(&id.to_string(), "unberuehrt: true\n");
        let mut lage = Lage::default();
        assert!(lage
            .sicht("x/p.md", &zurueck)
            .unwrap_err()
            .contains("zurückgehalten"));
        lage.abgegeben.insert(id);
        let s = lage.sicht("x/p.md", &zurueck).unwrap();
        assert!(s.contains("Themen: Geheimthema"), "{s}");
    }

    #[test]
    fn answering_part_one_never_leaks_the_solution_of_unanswered_part_two() {
        let id = Id::new();
        let doc = format!(
            "---\nid: {id}\ntyp: pruefung\nschema: 1\ntitel: Klausur\nfach: {FACH}\nart: pruefung\n\
             teilaufgaben:\n- nr: '1'\n  punkte: 4\n  hinweise: [Hinweis-Eins]\n\
             - nr: '2'\n  punkte: 6\n  hinweise: [Hinweis-Zwei]\n---\n\
             Vorbemerkung.\n\n\
             ## 1\n\n:::frage\nFrage eins\n:::\n\n:::loesung\nLoesung-Eins\n:::\n\n\
             ## 2\n\n:::frage\nFrage zwei\n:::\n\n:::loesung\nGeheime-Loesung-Zwei\n:::\n\n\
             ## Allgemein\nUnbekannter-Abschnitt\n"
        );
        let vor = Lage::default().sicht("x/p.md", &doc).unwrap();
        for verborgen in [
            "Hinweis-Eins",
            "Hinweis-Zwei",
            "Loesung-Eins",
            "Geheime-Loesung-Zwei",
            "Vorbemerkung",
            "Unbekannter-Abschnitt",
        ] {
            assert!(
                !vor.contains(verborgen),
                "{verborgen} before attempt: {vor}"
            );
        }

        let mut lage = Lage::default();
        lage.beantwortet.insert((id.to_string(), "1".into()));
        let s = lage.sicht("x/p.md", &doc).unwrap();
        assert!(s.contains("Frage eins"), "{s}");
        assert!(s.contains("Loesung-Eins"), "{s}");
        assert!(s.contains("Hinweis: Hinweis-Eins"), "{s}");
        for verborgen in [
            "Frage zwei",
            "Geheime-Loesung-Zwei",
            "Hinweis-Zwei",
            "Vorbemerkung",
            "Unbekannter-Abschnitt",
        ] {
            assert!(!s.contains(verborgen), "{verborgen} leaked: {s}");
        }
    }

    #[test]
    fn exam_heading_variants_and_unsectioned_body() {
        let id = Id::new();
        let varianten = format!(
            "---\nid: {id}\ntyp: pruefung\nschema: 1\ntitel: Klausur\nfach: {FACH}\nart: pruefung\n\
             teilaufgaben:\n- nr: '1'\n  punkte: 4\n- nr: '2'\n  punkte: 6\n---\n\
             ## Aufgabe 1: Federpendel\nText-Eins\n\n\
             ## Teilaufgabe 2\nText-Zwei\n"
        );
        let mut lage = Lage::default();
        lage.beantwortet.insert((id.to_string(), "1".into()));
        let s = lage.sicht("x/p.md", &varianten).unwrap();
        assert!(s.contains("Text-Eins"), "{s}");
        assert!(!s.contains("Text-Zwei"), "{s}");

        let ohne_abschnitte = format!(
            "---\nid: {id}\ntyp: pruefung\nschema: 1\ntitel: Klausur\nfach: {FACH}\nart: pruefung\n\
             teilaufgaben:\n- nr: '1'\n  punkte: 4\n- nr: '2'\n  punkte: 6\n---\n\
             Gemeinsamer-Text.\n"
        );
        let halb = lage.sicht("x/p.md", &ohne_abschnitte).unwrap();
        assert!(!halb.contains("Gemeinsamer-Text"), "{halb}");
        lage.beantwortet.insert((id.to_string(), "2".into()));
        let ganz = lage.sicht("x/p.md", &ohne_abschnitte).unwrap();
        assert!(ganz.contains("Gemeinsamer-Text"), "{ganz}");
    }

    #[test]
    fn lage_laden_respektiert_zuruecksetzen() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("test").unwrap();
        let fach = crate::objekte::create(&v, crate::objekte::Typ::Fach, "Optik", None).unwrap();
        let lektion =
            crate::objekte::create(&v, crate::objekte::Typ::Lektion, "Linsen", fach.id()).unwrap();
        let lektion_id = lektion.id().unwrap();
        let sitzung = Id::new().to_string();
        log::append(
            &v.path("sitzungen"),
            "test",
            serde_json::json!({
                "t": "2026-11-01T10:00:00+00:00",
                "art": "start",
                "sitzung": sitzung,
                "lektion": lektion_id.to_string(),
                "modus": "lern",
            })
            .as_object()
            .unwrap()
            .clone(),
        )
        .unwrap();
        log::append(
            &v.path("sitzungen"),
            "test",
            serde_json::json!({
                "t": "2026-11-01T10:05:00+00:00",
                "art": "versuch",
                "sitzung": sitzung,
                "schritt": "s-1",
                "text": "Mein Versuch",
            })
            .as_object()
            .unwrap()
            .clone(),
        )
        .unwrap();

        let heute = NaiveDate::from_ymd_opt(2026, 11, 2).unwrap();
        let vor_reset = Lage::laden(&v, heute).unwrap();
        assert!(vor_reset.versucht(lektion_id, "s-1"));

        let t_reset = chrono::DateTime::parse_from_rfc3339("2026-11-02T09:00:00+00:00").unwrap();
        zuruecksetzen::zuruecksetzen(&v, &zuruecksetzen::Auswahl::default(), t_reset).unwrap();

        let nach_reset = Lage::laden(&v, heute).unwrap();
        assert!(!nach_reset.versucht(lektion_id, "s-1"));
    }
}
