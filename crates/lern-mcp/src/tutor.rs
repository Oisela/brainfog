//! The tools of the tutor (`docs/format/tutor-werkzeuge.md`). There is no second way into the
//! vault here: reading goes through the tools of the bridge and then through
//! `lern_core::tutorsicht`, writing through `text_schreiben` and `eingang_vorschlag` of the bridge.
//! What differs is who releases a write. The bridge asks for the switch in the settings, the tutor
//! for one click per write: a tool call only leaves a [`Vorhaben`] behind, and only
//! [`Vorhaben::ausfuehren`], which the app calls on the learner's click, writes.
//!
//! Suggestions and comments on a note ([`Klasse::Anmerken`]) are the one exception: they go
//! straight through `notiz_vorschlagen` and `notiz_kommentieren` of the bridge, because they never
//! change the note. The learner's click on "Annehmen" beside the note is the release there.
//! What belongs to the running hour ([`Klasse::Stunde`]: the board, proofs, the state of a sheet,
//! the session) is the other: only appended, through the checks of the core, without a click.
//!
//! A model that does what a sheet tells it to changes nothing about this: it can only call what
//! [`TutorKasten`] was given, and each of those stops where the code says.

use std::collections::BTreeSet;

use chrono::{DateTime, FixedOffset};
use lern_core::altpruefung;
use lern_core::blatt::{self, BlattEingabe};
use lern_core::bretter::arten::{self, ErklaerArt, Genauigkeit};
use lern_core::bretter::begleit::{self, Begleit};
use lern_core::bretter::fachgrenze::Fachgrenze;
use lern_core::bruecke::{self, SpurNeu};
use lern_core::buehne::{self, Befehl, Bereich, Markierung, Spalte};
use lern_core::dateien;
use lern_core::dialog::{Ergebnis, WerkzeugAufruf, WerkzeugDef, Werkzeugkasten};
use lern_core::eingang;
use lern_core::gefuehrt::{Beleg, Eintrag, Helfen, HilfeArt, Stellen};
use lern_core::pdf;
use lern_core::quellenrang;
use lern_core::schreiben;
use lern_core::skills::{self, Klasse, Skill, Werkzeug};
use lern_core::steuerung::{self, KlickKarte};
use lern_core::tutorsicht::{self, Lage};
use lern_core::{frontmatter, lesen, uebersicht, Id, Vault};
use serde::Serialize;
use serde_json::{json, Value};

use crate::abfragen::relativ;
use crate::bauen::Art;
use crate::schreiben::{zuruecknehmen, Wunsch, Ziel};
use crate::tafeln::TafelWunsch;
use crate::vorschlaege::VorschlagEingabe;
use crate::werkzeuge::{pretty, ToolResult, Werkzeuge};
use lern_core::notiz_vorschlaege::Anker;

/// Tools omitted from `lern-mcp --rolle <profil>`: no callback path into the app yet.
pub const MCP_OHNE_WEG: &[&str] = &["karte_zeigen"];

/// Filters and sorts the tool definitions actually exposed by `lern-mcp --rolle <profil>`
/// (shared between `server::rolle` and the subscription motor prefix hash).
pub fn mcp_rolle_werkzeuge(
    profil: &lern_core::profil::Profil,
    wahl: &[Skill],
    ohne_buehne: bool,
    kein_zeige_pdf: bool,
) -> Vec<&'static Werkzeug> {
    let mut tools: Vec<&'static Werkzeug> = profil
        .werkzeuge(wahl)
        .into_iter()
        .filter(|w| {
            !MCP_OHNE_WEG.contains(&w.name)
                && !(ohne_buehne && w.klasse == Klasse::Zeigen)
                && !(kein_zeige_pdf && w.name == "zeige_pdf")
        })
        .collect();
    tools.sort_by(|a, b| a.name.cmp(b.name));
    tools
}

/// The input of `aufgabe_stellen` (schema in `lern_core::skills`), for the tutor and the bridge.
pub(crate) fn stellen(e: &Value) -> Stellen {
    let s = |k: &str| e[k].as_str().map(str::to_string);
    Stellen {
        sitzung: s("sitzung"),
        thema: s("thema"),
        lektion: s("lektion"),
        schritt: s("schritt"),
        text: s("text"),
        loesung: s("loesung"),
        vom_tutor: e["vom_tutor"].as_bool() == Some(true),
        client: String::new(),
    }
}

const AUFGABE_ID: &str = "die ID aus `aufgabe.id` der Antwort von `aufgabe_stellen`";

/// `aufgabe` names the task by its ID, a text. `aufgabe_stellen` answers with the whole task as
/// `aufgabe`, so the object comes in easily; it is refused, never dropped.
fn id_arg(e: &Value) -> ToolResult<String> {
    e["id"]
        .as_str()
        .map(str::to_string)
        .ok_or_else(|| "Fehler: `id` fehlt.".to_string())
}

fn aufgabe_id(e: &Value) -> ToolResult<Option<String>> {
    match &e["aufgabe"] {
        Value::Null => Ok(None),
        Value::String(s) => Ok(Some(s.clone())),
        _ => Err(format!("Fehler: `aufgabe` ist {AUFGABE_ID}, ein Text.")),
    }
}

/// The input of `hinweis_geben`, `schritt_vorrechnen` and `loesung_zeigen`, for both as well.
pub(crate) fn helfen(name: &str, e: &Value) -> ToolResult<Helfen> {
    let s = |k: &str| e[k].as_str().map(str::to_string);
    Ok(Helfen {
        aufgabe: aufgabe_id(e)?.ok_or(format!("Fehler: `aufgabe` fehlt: {AUFGABE_ID}."))?,
        art: match name {
            "hinweis_geben" => HilfeArt::Hinweis,
            "schritt_vorrechnen" => HilfeArt::Vorrechnen,
            _ => HilfeArt::Loesung,
        },
        stufe: e["stufe"].as_u64(),
        versuch: s("versuch"),
        weiss_nicht: e["weiss_nicht"].as_bool() == Some(true),
        text: s("text"),
    })
}

/// How the tutor names itself in the trail of the bridge.
pub const CLIENT: &str = "tutor";
/// A turn that wants to show more has lost its point.
const MAX_KARTEN: usize = 3;
pub(crate) const MAX_VORHABEN: usize = 3;
/// Calls of `notiz_vorschlagen` and `notiz_kommentieren` that wrote; each carries up to 50 entries.
pub(crate) const MAX_ANMERKUNGEN: usize = 3;
/// Pure search/read tools counted against `Runde::max_suche` (Karte 3343).
pub(crate) fn ist_such_werkzeug(name: &str) -> bool {
    matches!(
        name,
        "suche"
            | "datei_finden"
            | "dateien_ordner"
            | "pdf_seiten"
            | "datei_lesen"
            | "lies"
            | "cortex_frage"
            | "cortex_zettel"
    )
}
/// Cache-stable refusal message when `Runde::max_suche` is exhausted (Karte 3343).
pub(crate) const SUCH_BUDGET_HINWEIS: &str =
    "Such-Budget erreicht — antworte jetzt direkt aus den bereits vorliegenden Quellen und dem mitgelieferten Kontext.";
const MAX_TREFFER: usize = 20;
const MAX_VERLAUF: usize = 100;
const VORSCHAU_ZEICHEN: usize = 400;
/// Maximum length of a Round-1 script/lecture PDF excerpt in `TutorKasten::suche`.
const MAX_PDF_AUSSCHNITT_ZEICHEN: usize = 300;
/// Filename/path markers that forbid PDF snippets even outside `dateien::vorschlagen`.
const GESPERRTE_PDF_WOERTER: &[&str] = &[
    "exam",
    "musterloesung",
    "probeklausur",
    "probepruefung",
    "homework",
    "assignment",
    "problemset",
    "abgabe",
];

fn kuerze_ausschnitt(text: &str, max_zeichen: usize) -> Option<String> {
    let sauber = text.trim();
    if sauber.is_empty() || max_zeichen == 0 {
        return None;
    }
    if sauber.chars().count() <= max_zeichen {
        return Some(sauber.to_string());
    }
    let gekuerzt: String = sauber.chars().take(max_zeichen.saturating_sub(1)).collect();
    Some(format!("{}…", gekuerzt.trim_end()))
}

/// shortcut: fast local helper until `bretter::protokoll::fach_des_cortex` avoids `objekte::list`
/// (outside Karte 3347's 4-file boundary).
/// Matches a Cortex folder name to its unique `Fach` ID by reading only `faecher/*/fach.md`
/// (avoids `objekte::list`'s full vault walk on every search).
fn fach_des_cortex_schnell(vault: &Vault, cortex: &str) -> Option<String> {
    let ohne_nummer = cortex
        .trim_start_matches(|z: char| z.is_ascii_digit())
        .trim_start_matches(['-', '_', ' ']);
    let ziele = [dateien::gefaltet(cortex), dateien::gefaltet(ohne_nummer)];
    let mut passend = Vec::new();
    for entry in std::fs::read_dir(vault.path("faecher"))
        .into_iter()
        .flatten()
        .flatten()
    {
        let pfad = entry.path().join("fach.md");
        let Ok(doc) = frontmatter::read(&pfad) else {
            continue;
        };
        if doc.get_str("typ") != Some("fach") {
            continue;
        }
        let Some(id) = doc.get_str("id").map(str::to_string) else {
            continue;
        };
        let titel = doc.get_str("titel").unwrap_or_default();
        let ordner = entry.file_name().to_string_lossy().into_owned();
        let slug = if ordner.len() > 27 && ordner.as_bytes()[26] == b'-' {
            &ordner[27..]
        } else {
            ordner.as_str()
        };
        let titel_norm = dateien::gefaltet(titel);
        let slug_norm = dateien::gefaltet(slug);
        if ziele.iter().any(|z| *z == titel_norm || *z == slug_norm) {
            passend.push(id);
        }
    }
    if passend.len() == 1 {
        passend.pop()
    } else {
        None
    }
}

/// Strict allowlist + denylist deciding whether a non-withheld PDF search hit may expose a
/// compact excerpt (`<= 300` chars) to the tutor: only scripts, lectures, slides and textbooks;
/// exams, exercise sheets and solutions always stay snippet-free (fail closed).
struct PdfAusschnittRegel {
    ladefehler: bool,
    pruefungs_pdfs: BTreeSet<String>,
    gesperrte_kennungen: BTreeSet<String>,
    skript_kennungen: BTreeSet<String>,
    hauptskript_quelle: Option<String>,
}

impl PdfAusschnittRegel {
    fn laden(vault: &Vault, fach: Option<&str>) -> Self {
        let mut ladefehler = false;
        let mut pruefungs_pdfs = BTreeSet::new();
        match std::fs::read_dir(vault.path("faecher")) {
            Ok(faecher) => {
                for entry in faecher {
                    let Ok(entry) = entry else {
                        ladefehler = true;
                        break;
                    };
                    if !entry.path().is_dir() {
                        continue;
                    }
                    match altpruefung::lade_fach(&entry.path()) {
                        Ok((pruefungen, _)) => {
                            for p in pruefungen {
                                for link in p
                                    .link
                                    .iter()
                                    .chain(p.teilaufgaben.iter().filter_map(|t| t.link.as_ref()))
                                {
                                    if let Some(v) = pdf::verweis(link) {
                                        pruefungs_pdfs.insert(v.datei.to_lowercase());
                                    }
                                }
                            }
                        }
                        Err(_) => {
                            ladefehler = true;
                        }
                    }
                }
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(_) => {
                ladefehler = true;
            }
        }
        let mut gesperrte_ids = BTreeSet::new();
        let mut gesperrte_kennungen = BTreeSet::new();
        let mut skript_kennungen = BTreeSet::new();
        match std::fs::read_dir(vault.path(lern_core::cortex::ORDNER)) {
            Ok(_) => match lern_core::cortex::alle(vault) {
                Ok(cortexe) => {
                    for c in cortexe {
                        for (loesung, blatt) in c.angaben.loesung_zu {
                            gesperrte_ids.insert(loesung);
                            gesperrte_ids.insert(blatt);
                        }
                        for auf in c.angaben.aufgespart {
                            gesperrte_ids.insert(auf);
                        }
                        for alt in c.angaben.altpruefungen {
                            gesperrte_ids.insert(alt.datei);
                        }
                        if let Some(h) = c.angaben.hauptskriptum {
                            skript_kennungen.insert(h.to_string());
                        }
                        for z in c.angaben.zweitskript {
                            skript_kennungen.insert(z.to_string());
                        }
                    }
                }
                Err(_) => {
                    ladefehler = true;
                }
            },
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(_) => {
                ladefehler = true;
            }
        }
        for id in gesperrte_ids {
            gesperrte_kennungen.insert(id.to_string());
            // Also block by lowercased file name so a copy without `kennung` (e.g. in
            // `quellen/dateien/` or a plain `.lern/pdf-ordner`) can never leak a snippet.
            match dateien::datei_nach_kennung(vault, id) {
                Ok(Some((_, d))) => {
                    pruefungs_pdfs.insert(pdf::name_von(&d.pfad).to_lowercase());
                }
                Ok(None) => {}
                Err(_) => {
                    ladefehler = true;
                }
            }
        }
        let hauptskript_quelle =
            fach.and_then(|id| quellenrang::hauptskriptum(vault, id).ok().flatten());
        Self {
            ladefehler,
            pruefungs_pdfs,
            gesperrte_kennungen,
            skript_kennungen,
            hauptskript_quelle,
        }
    }

    fn darf(&self, vault: &Vault, quelle: &str, kennung: Option<&str>) -> bool {
        if self.ladefehler {
            return false;
        }
        let name_klein = pdf::name_von(quelle).to_lowercase();
        if self.pruefungs_pdfs.contains(&name_klein) {
            return false;
        }
        if kennung.is_some_and(|k| self.gesperrte_kennungen.contains(k)) {
            return false;
        }
        let (vorschlag, _) = dateien::vorschlagen(quelle, &[]);
        if matches!(vorschlag, "altpruefung" | "uebungsblatt") {
            return false;
        }
        let gefaltet = dateien::gefaltet(quelle);
        if GESPERRTE_PDF_WOERTER.iter().any(|w| gefaltet.contains(w)) {
            return false;
        }
        let datei_art = match kennung.and_then(|k| k.parse::<Id>().ok()) {
            Some(id) => match dateien::datei_nach_kennung(vault, id) {
                Ok(gefunden) => gefunden.and_then(|(_, d)| d.art),
                Err(_) => return false,
            },
            None => None,
        };
        if let Some(art) = datei_art.as_deref().map(dateien::heutige_art) {
            if matches!(art, "uebungsblatt" | "altpruefung" | "loesung") {
                return false;
            }
        }
        if kennung.is_some_and(|k| self.skript_kennungen.contains(k)) {
            return true;
        }
        if self.hauptskript_quelle.as_deref().is_some_and(|h| {
            if h.contains('/') {
                h.eq_ignore_ascii_case(quelle)
            } else {
                pdf::name_von(h).eq_ignore_ascii_case(pdf::name_von(quelle))
            }
        }) {
            return true;
        }
        if datei_art
            .as_deref()
            .map(dateien::heutige_art)
            .is_some_and(|a| matches!(a, "skript" | "buch"))
        {
            return true;
        }
        matches!(vorschlag, "skript" | "buch")
    }
}

pub(crate) const ZU: &str = "Dieses Werkzeug gibt es hier nicht.";

fn als_klick(vault: &Vault) -> Werkzeuge {
    let mut w = Werkzeuge::new(vault.clone());
    w.klick = true;
    w
}

fn wunsch(trocken: bool) -> Wunsch {
    Wunsch {
        trocken,
        client: Some(CLIENT.to_string()),
        ..Wunsch::default()
    }
}

/// Tools of the bridge the tutor does not get, each with its reason. Every other tool of the bridge
/// is a tutor tool too; a test in `tutor/tests.rs` fails for a new tool of the bridge that is in
/// neither list (`docs/format/tutor-werkzeuge.md`).
pub const NUR_BRUECKE: &[(&str, &str)] = &[
    ("status", "zeigt Schalter, Gerät und Git-Stand der Brücke; der Tutor braucht keinen Schalter"),
    ("objekte", "listet alle Objekte samt verdeckten; der Tutor findet über `suche`, durch die Sicht gefiltert"),
    ("lektionen", "listet Lektionen an der Sicht vorbei; der Tutor nimmt `suche` und `lies`"),
    ("lektion_lesen", "zeigt Lösungen vor dem Versuch; der Tutor liest Lektionen nur über `lies` durch die Sicht"),
    ("fortschritt", "rohe Stufen je Objekt; der Tutor bekommt den gerechneten `lernstand` und setzt keine Stufe"),
    ("start_paket", "fasst `wo_bin_ich`, `heute`, `plan_lesen` und `tutor_anleitung` für eine Sitzung außerhalb der App zusammen; der Tutor der App bekommt das in seinem Kontext"),
    ("heute", "„Heute“ für ein Statusgespräch außerhalb der App; der Tutor der App kennt die Lektion schon"),
    ("wiederholen", "Runde ohne Antworten für ein Statusgespräch; der Tutor fragt ab, was ihm `was_ist_dran` gibt"),
    ("lage", "Übersicht für ein Statusgespräch außerhalb der App; was dran ist, sagt dem Tutor `was_ist_dran`"),
    ("sitzungen", "rohe Sitzungs-Logs mit Lösungen; der Tutor nimmt `verlauf` mit Erlaubnisliste"),
    ("eingang_liste", "den Eingang verwaltet der Nutzer; der Tutor legt nur Neues hinein"),
    ("ausblick", "Prüfungsstatistik aus Altprüfungen, auch zurückgehaltenen; was dran ist, sagt `was_ist_dran`"),
    ("abdeckung", "Werkstatt zum Bauen von Lernpfaden, nichts für eine Lernfrage"),
    ("pruefungen", "Altprüfungen mit Teilaufgaben an der Sicht vorbei; der Tutor liest Prüfungen nur über `lies`"),
    ("pruefung_lesen", "zeigt Text und Themen vor der eigenen Antwort; der Tutor liest Prüfungen nur über `lies`"),
    ("applets_liste", "Werkstatt für Applets, nichts für eine Lernfrage"),
    ("applet_lesen", "Werkstatt für Applets wie `applets_liste`: ein Tutor außerhalb der App liest damit, was ein gezeigtes Applet rechnet"),
    ("schreibspur", "Kontrolle des Nutzers über alle Clients, auch über den Tutor selbst"),
    ("fach_schreiben", "schreibt Inhalte sofort aktiv, der Tutor schlägt nur über den Eingang vor"),
    ("thema_schreiben", "schreibt Inhalte sofort aktiv, der Tutor schlägt nur über den Eingang vor"),
    ("leseplan_schreiben", "schreibt Inhalte sofort aktiv, der Tutor schlägt nur über den Eingang vor"),
    ("lektion_schreiben", "schreibt Inhalte sofort aktiv, der Tutor schlägt nur über den Eingang vor"),
    ("aufgabe_schreiben", "schreibt Inhalte sofort aktiv, der Tutor schlägt nur über den Eingang vor"),
    ("pruefung_schreiben", "schreibt Inhalte sofort aktiv, der Tutor schlägt nur über den Eingang vor"),
    ("karte_schreiben", "schreibt beliebige Kartendateien direkt; der Tutor nutzt `karte_anlegen` und `variante_anlegen`"),
    ("notiz_schreiben", "schreibt Notizen sofort; zu einer Notiz macht der Tutor nur Vorschläge"),
    ("bild_schreiben", "schreibt Inhalte sofort aktiv, der Tutor schlägt nur über den Eingang vor"),
    ("applet_schreiben", "schreibt Inhalte sofort aktiv, der Tutor schlägt nur über den Eingang vor"),
    ("knoten_vorschlagen", "beim Tutor `entwurf_schreiben` mit art knoten, nach einem Klick"),
    ("lektion_entwurf", "beim Tutor `entwurf_schreiben` mit art lernpfad, nach einem Klick"),
    ("aufgabe_entwurf", "beim Tutor `entwurf_schreiben` mit art aufgabe, nach einem Klick"),
    ("pruefung_entwurf", "eine Prüfung baut der Tutor nicht, sie verriete ihre Aufgaben"),
    ("applet_entwurf", "Applets sind Code und kommen nur über die Brücke"),
    ("lektion_pruefen", "Werkzeug zum Bauen über die Brücke; der Tutor prüft über den Trockenlauf seiner Entwürfe"),
    ("pruefung_pruefen", "Werkzeug zum Bauen über die Brücke; der Tutor baut keine Prüfung"),
    ("applet_pruefen", "Applets sind Code und kommen nur über die Brücke"),
    ("feedback_liste", "Rückweg vom Nutzer zur Entwicklung, nicht zum Tutor"),
    ("feedback_beantworten", "Rückweg vom Nutzer zur Entwicklung, nicht zum Tutor"),
    ("feedback_thread_lesen", "Rückweg vom Nutzer zur Entwicklung, nicht zum Tutor"),
    ("feedback_vorschau", "Rückweg vom Nutzer zur Entwicklung, nicht zum Tutor"),
    ("feedback_rueckfrage", "Rückweg vom Nutzer zur Entwicklung, nicht zum Tutor"),
    ("ideen_liste", "Ideen für die Plattform, nicht fürs Lernen"),
    ("idee_vorschlagen", "Ideen für die Plattform, nicht fürs Lernen"),
    ("blatt_aus_pdf", "legt ein Blatt für ihn an, wenn er mit Claude.ai außerhalb der App arbeitet; in der App legt er es selbst mit „Aus PDF“ am Fach an"),
    ("handschrift", "Bildschirmfotos vom Boox für einen Tutor außerhalb der App, der auf „schau“ mitliest; in der App gibt es dafür noch keinen Weg"),
    ("buehne_bild", "Bühne für einen Tutor außerhalb der App; der Tutor der App bekommt sie mit BUEHNE-3"),
    ("einstufung_fragen", "zeigt die Antworten mit den Fragen; die Einstufung hat in der App ihre eigene Ansicht"),
    ("einstufung_auswerten", "für eine Einstufung außerhalb der App; die der App schreibt die App selbst"),
    ("karte_vorlesen", "Karten freihändig für unterwegs über Claude mit Sprache; in der App führt der Knopf „Karten mit Stimme“ die Runde selbst (Kern `karten::stimme`, Bewertung per Wort), der Tutor braucht dafür kein Werkzeug"),
    ("karte_bewerten", "bewertet eine vorgelesene Karte für den Tutor außerhalb der App; die App bewertet auf dem Bildschirm oder mit dem Wort des Nutzers selbst"),
    ("lektionen_archivieren", "Bestand aufräumen über die Brücke; der Tutor lernt mit dem Bestand, er räumt ihn nicht um"),
    ("fach_pausieren", "pausiert ein Fach sofort ohne Klick; in der App pausiert der Nutzer unter Cortex"),
    ("neuerungen", "Neuerungen stehen in der App unter Einstellungen › Über und Bau › Neuerungen; über die Brücke liest Claude sie nach einem Update"),
    ("dateien_sortierplan_vorschlagen", "legt einen geprüften Sortierplan für die App ab (verschiebt nichts selbst); Einbindung in den App-Tutor folgt mit der UI-Karte (0.9, D2)"),
    ("muendlich_protokolle", "liest bisherige mündliche Prüfungen und Hänger aus den Sitzungs-Logs über die Brücke; Einbindung in den App-Tutor folgt mit der UI-Karte (0.9, P3)"),
];

/// What waits for the click.
#[derive(Debug, Clone, PartialEq)]
enum Inhalt {
    Eingang(eingang::Vorschlag),
    Entwurf { art: Art, text: String },
}

impl Inhalt {
    fn schreibe(&self, w: &Werkzeuge, wunsch: &Wunsch) -> ToolResult {
        match self {
            Inhalt::Eingang(v) => w.eingang_vorschlag(v, wunsch),
            Inhalt::Entwurf { art, text } => w.text_schreiben(*art, Ziel::Eingang, text, wunsch),
        }
    }
}

/// A write the tutor proposed. Nothing is on disk until the learner clicks.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Vorhaben {
    pub id: String,
    pub titel: String,
    /// `eingang`, `lernpfad`, `aufgabe` or `knoten`.
    pub art: String,
    /// The beginning of the text, so the click knows what it says yes to.
    pub vorschau: String,
    #[serde(skip)]
    inhalt: Inhalt,
}

impl Vorhaben {
    /// The learner clicked. The same checks as for every client of the bridge, once more, because
    /// the vault may have changed since the card came up.
    pub fn ausfuehren(&self, vault: &Vault) -> ToolResult {
        self.schreibe_als(vault, "geklickt")
    }

    /// Where nobody clicks (`lern-mcp --rolle`): the same write, and the trail says so.
    pub fn ohne_klick(&self, vault: &Vault) -> ToolResult {
        self.schreibe_als(vault, "ohne_klick")
    }

    fn schreibe_als(&self, vault: &Vault, wie_gut: &str) -> ToolResult {
        let ergebnis = self.inhalt.schreibe(&als_klick(vault), &wunsch(false));
        let wie = if ergebnis.is_ok() {
            wie_gut
        } else {
            "abgelehnt"
        };
        bruecke::tutor_spur(vault, "vorhaben", wie, Some(&self.titel))
            .map_err(|e| format!("Fehler (Spur): {e}"))?;
        ergebnis
    }
}

/// Writes a sheet after the click. What the bridge asks of every write holds here too: the lock,
/// the list of places and a line in the trail, without which the write is taken back.
pub fn blatt_eintragen(vault: &Vault, eingabe: &BlattEingabe) -> ToolResult {
    let w = als_klick(vault);
    let wunsch = wunsch(false);
    let _sperre = w.sperre(&wunsch)?;
    let bisher = match eingabe.id.as_deref() {
        Some(id) => {
            let id: Id = id
                .parse()
                .map_err(|_| "Dieses Blatt gibt es nicht.".to_string())?;
            let g = uebersicht::finde_pruefung(vault, id)
                .map_err(|e| e.to_string())?
                .ok_or("Dieses Blatt gibt es nicht.")?;
            Some(std::fs::read(&g.datei).map_err(|e| e.to_string())?)
        }
        None => None,
    };
    let id = blatt::blatt_schreiben(vault, eingabe).map_err(|e| e.to_string())?;
    let g = id
        .parse()
        .ok()
        .and_then(|i| uebersicht::finde_pruefung(vault, i).ok().flatten())
        .ok_or("Das Blatt ließ sich nicht wiederfinden.")?;
    let rel = relativ(vault, &g.datei);
    let geschrieben = std::fs::read(&g.datei).map_err(|e| e.to_string())?;
    if !bruecke::pfad_erlaubt(&rel) {
        let _ = zuruecknehmen(&g.datei, &geschrieben, bisher.as_deref());
        return Err(format!("Fehler: Nach {rel} schreibt die Brücke nicht."));
    }
    w.spur_oder_zurueck(
        SpurNeu {
            werkzeug: "blatt_schreiben".into(),
            aktion: if bisher.is_some() { "geaendert" } else { "neu" }.into(),
            pfad: rel,
            id: Some(id.clone()),
            stand: Some(bruecke::stand(&geschrieben)),
            stand_vorher: bisher.as_deref().map(bruecke::stand),
            client: wunsch.client.clone(),
            ..SpurNeu::default()
        },
        &g.datei,
        &geschrieben,
        bisher.as_deref(),
    )?;
    Ok(id)
}

/// What one answer keeps over its tool calls; the role of the subscription makes a kasten per call
/// and carries this along (review #566).
#[derive(Debug, Clone, Default)]
pub struct Runde {
    /// The kind the request names, until the first new block of the answer.
    pub art: Option<ErklaerArt>,
    /// How exact the request asks for, until the first new block of the answer (Z1d, point 25).
    pub genauigkeit: Option<Genauigkeit>,
    /// Whiteboards made in this answer: the tutor may name them before the app reports them.
    pub angelegt: Vec<String>,
    /// Start of the turn in Unix ms, for `wb_block.dauer_ms` (Z3-K, test point 50).
    pub seit_ms: Option<i64>,
    /// Preparation and background builds run without the stage: no `zeige_*` tools and no
    /// auto-open of PDF hits on `suche` (T6a).
    pub ohne_buehne: bool,
    /// Active whiteboard without an explicit request to open a PDF (#2453): blocks `zeige_pdf`
    /// and QP1 auto-open while keeping other stage tools (e.g. `zeige_tafel`) available.
    pub kein_zeige_pdf: bool,
    /// The file open beside the board (0.9, WBB3): few small tiles, the file stays, no lesson
    /// nobody asked for ([`Begleit::pruefe`]).
    pub begleit: Option<Begleit>,
    /// New tiles this answer laid, for the limit beside an open file.
    pub kacheln: usize,
    /// The active subject: a PDF of another one is not opened (#2712).
    pub grenze: Fachgrenze,
    /// Open file ID (`kennung`) in the Explorer, if any (#2769).
    pub offene_datei: Option<String>,
    /// Open whiteboard ID from the active window context, if any (Karte 3453).
    pub offenes_brett: Option<String>,
    /// Maximum number of pure search/read tool calls per turn (`None` = unlimited, Karte 3343).
    pub max_suche: Option<usize>,
    /// Pure search/read tool calls executed so far in this turn (Karte 3343).
    pub suche_aufrufe: usize,
    /// Deterministic formula gate from `didaktik_policy` (Karte 3330): when `Some(Locked)`,
    /// formula/calculation board tiles and formula-bearing `zeige_tafel` calls are rejected.
    pub formel_gate: Option<lern_core::didaktik_policy::FormelGate>,
}

/// The tools of one turn.
pub struct TutorKasten {
    w: Werkzeuge,
    werkzeuge: Vec<&'static Werkzeug>,
    profil_klassen: Option<&'static [Klasse]>,
    /// Read at the first `lies` or `suche`: most calls never need it (audit 25. 11., point 3).
    lage: std::sync::OnceLock<Result<Lage, String>>,
    jetzt: DateTime<FixedOffset>,
    karten: Vec<KlickKarte>,
    vorhaben: Vec<Vorhaben>,
    anmerkungen: usize,
    runde: Runde,
    /// Skills fetched in this turn, for the chat to keep (PA6).
    geholt: Vec<String>,
}

impl TutorKasten {
    /// What the skills name is what this turn has. The state of the attempts is read once, when
    /// reading first needs it: a turn lasts seconds, and reading fails closed if it cannot be read.
    pub fn neu(
        vault: Vault,
        skills: &[Skill],
        jetzt: DateTime<FixedOffset>,
    ) -> Result<Self, String> {
        Self::mit_werkzeugen(Werkzeuge::new(vault), skills, jetzt)
    }

    /// Same as [`Self::neu`], reusing an existing [`Werkzeuge`] (and its cached search index).
    pub fn mit_werkzeugen(
        w: Werkzeuge,
        skills: &[Skill],
        jetzt: DateTime<FixedOffset>,
    ) -> Result<Self, String> {
        Ok(TutorKasten {
            w,
            werkzeuge: skills::werkzeuge_von(skills),
            profil_klassen: None,
            lage: std::sync::OnceLock::new(),
            jetzt,
            karten: Vec::new(),
            vorhaben: Vec::new(),
            anmerkungen: 0,
            geholt: Vec::new(),
            runde: Runde {
                seit_ms: Some(jetzt.timestamp_millis()),
                ..Runde::default()
            },
        })
    }

    /// The first new block of this turn takes the kind the request names (code before AI, Z1b:
    /// the tutor picked „Was ist das“ or `frei` for „Was sagt mir die Formel“). After it he goes
    /// on as the parts need, a station of `roter_faden` in its own kind.
    pub fn mit_auftrag(mut self, frage: &str) -> Self {
        self.runde.art = arten::aus_auftrag(frage).map(|e| e.art);
        self.runde.genauigkeit = arten::genauigkeit_aus_auftrag(frage);
        self.runde.grenze = std::mem::take(&mut self.runde.grenze).mit_frage(self.w.vault(), frage);
        self
    }

    /// Keeps the turn to the PDFs of the active subject (#2712).
    pub fn mit_grenze(mut self, grenze: Fachgrenze) -> Self {
        self.runde.grenze = grenze;
        self
    }

    /// The skills fetched in this turn (`faehigkeit_holen`), for the next turns of the chat.
    pub fn geholt(&self) -> &[String] {
        &self.geholt
    }

    /// Goes on with an answer begun in another kasten.
    pub fn mit_runde(mut self, runde: Runde) -> Self {
        if runde.ohne_buehne {
            self.werkzeuge.retain(|w| w.klasse != Klasse::Zeigen);
        }
        if runde.kein_zeige_pdf {
            self.werkzeuge.retain(|w| w.name != "zeige_pdf");
        }
        self.runde = runde;
        self
    }

    /// Restricts this kasten to the classes allowed by a profile.
    pub fn mit_profil(mut self, profil: &lern_core::profil::Profil) -> Self {
        self.profil_klassen = Some(profil.klassen);
        self.werkzeuge
            .retain(|w| profil.klassen.contains(&w.klasse));
        self
    }

    fn erlaubt(&self, w: &Werkzeug) -> bool {
        self.profil_klassen.is_none_or(|k| k.contains(&w.klasse))
            && (!self.runde.ohne_buehne || w.klasse != Klasse::Zeigen)
            && (!self.runde.kein_zeige_pdf || w.name != "zeige_pdf")
    }

    /// Runs without the stage: removes `Klasse::Zeigen` tools and suppresses QP1 auto-open (T6a).
    pub fn ohne_buehne(mut self) -> Self {
        self.runde.ohne_buehne = true;
        self.werkzeuge.retain(|w| w.klasse != Klasse::Zeigen);
        self
    }

    /// Blocks `zeige_pdf` and QP1 PDF auto-open while keeping other stage tools available (#2453).
    pub fn ohne_pdf_buehne(mut self) -> Self {
        self.runde.kein_zeige_pdf = true;
        self.werkzeuge.retain(|w| w.name != "zeige_pdf");
        self
    }

    /// Beside an open file (WBB3), with the rules of [`Begleit::pruefe`].
    pub fn mit_begleit(mut self, begleit: Option<Begleit>) -> Self {
        self.runde.begleit = begleit;
        self
    }

    /// Carries the currently open Explorer file ID so `datei_bearbeiten` / `datei_oeffnen` target
    /// the open Datei-Vault file when `vault` and `datei` are omitted (#2769).
    pub fn mit_offener_datei(mut self, datei: Option<String>) -> Self {
        self.runde.offene_datei = datei;
        self
    }

    /// Carries the currently open whiteboard ID from the window context so `zeige_tafel` is
    /// blocked on open whiteboards (Karte 3453).
    pub fn mit_offenem_brett(mut self, brett: Option<String>) -> Self {
        self.runde.offenes_brett = brett;
        self
    }

    /// Caps pure search/read tool calls in this turn (`None` = unlimited, Karte 3343).
    pub fn mit_max_suche(mut self, max_suche: Option<usize>) -> Self {
        self.runde.max_suche = max_suche;
        self
    }

    /// Enforces the didactic [`FormelGate`] on whiteboard and board-table tools (Karte 3330).
    pub fn mit_formel_gate(mut self, gate: Option<lern_core::didaktik_policy::FormelGate>) -> Self {
        self.runde.formel_gate = gate;
        self
    }

    fn pruefe_formel_gate(&self, name: &str, e: &Value) -> ToolResult<()> {
        if self.runde.formel_gate != Some(lern_core::didaktik_policy::FormelGate::Locked) {
            return Ok(());
        }
        let ist_gesperrte_art = |v: &Value| {
            v.as_str().map(str::trim).is_some_and(|a| {
                a.eq_ignore_ascii_case("formel") || a.eq_ignore_ascii_case("rechnung")
            })
        };
        match name {
            "brett_lege" | "brett_block" => {
                let block_gesperrt =
                    ist_gesperrte_art(&e["art"]) || ist_gesperrte_art(&e["block"]["art"]);
                let element_gesperrt = ["elemente", "aendere"].iter().any(|feld| {
                    e[*feld]
                        .as_array()
                        .into_iter()
                        .flatten()
                        .any(|item| ist_gesperrte_art(&item["art"]))
                });
                if block_gesperrt || element_gesperrt {
                    return Err(
                        "Fehler: Das Formel-Gate ist noch gesperrt: Kacheln oder Blöcke der Art `formel` oder `rechnung` sind vor dem qualitativen Verständnis nicht erlaubt. Nutze stattdessen qualitative Text- oder Skizzen-Kacheln."
                            .into(),
                    );
                }
            }
            "zeige_tafel" => {
                for feld in ["inhalt", "markdown"] {
                    if let Some(text) = e[feld].as_str() {
                        let treffer = lern_core::didaktik_policy::finde_formelbloecke(text);
                        if !treffer.is_empty() {
                            return Err(format!(
                                "Fehler: Das Formel-Gate ist noch gesperrt: `zeige_tafel` darf noch keine Gleichungen oder Formelblöcke zeigen ({}). Zeige stattdessen eine qualitative Skizze oder Erklärung.",
                                treffer.join(", ")
                            ));
                        }
                    }
                }
            }
            _ => {}
        }
        Ok(())
    }

    fn pruefe_such_budget(&self, name: &str) -> ToolResult<()> {
        if ist_such_werkzeug(name)
            && self
                .runde
                .max_suche
                .is_some_and(|max| self.runde.suche_aufrufe >= max)
        {
            return Err(SUCH_BUDGET_HINWEIS.to_string());
        }
        Ok(())
    }

    /// True when the learner is on any open whiteboard (free, lesson, or exercise), unless beside
    /// a file in Begleit mode.
    fn auf_offenem_whiteboard(&self) -> bool {
        if self.runde.begleit.is_some() {
            return false;
        }
        self.runde.offenes_brett.is_some()
            || !self.runde.angelegt.is_empty()
            || crate::tafeln::offenes_whiteboard(self.w.vault(), self.jetzt)
    }

    fn ergaenze_offene_datei(&self, ziel: &mut lern_core::datei_edit::Ziel) {
        if ziel.kennung.is_some() || ziel.datei_vault.is_some() {
            return;
        }
        let Some(ref offen_str) = self.runde.offene_datei else {
            return;
        };
        let Ok(offen_id) = offen_str.trim().parse::<lern_core::Id>() else {
            return;
        };
        let Ok(fund) = lern_core::dateien::tutor::finde(self.w.vault(), offen_id) else {
            return;
        };
        let ziel_pfad = ziel
            .pfad
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let passt = match ziel_pfad {
            None => true,
            Some(p) => {
                let norm = p.replace('\\', "/");
                let norm = norm.trim_start_matches('/');
                let norm_ohne_vault = norm
                    .strip_prefix(&format!("{}/", fund.vault))
                    .unwrap_or(norm);
                let dateiname = fund
                    .datei
                    .pfad
                    .rsplit('/')
                    .next()
                    .unwrap_or(&fund.datei.pfad);
                norm_ohne_vault == fund.datei.pfad || norm_ohne_vault == dateiname
            }
        };
        if passt {
            ziel.kennung = Some(offen_id.to_string());
        }
    }

    /// The call as it runs and its new tiles, after the rules beside an open file. Nothing
    /// changes without one.
    fn begleitet(&self, a: &WerkzeugAufruf) -> ToolResult<(Value, usize)> {
        let mut e = a.eingabe.clone();
        let Some(b) = &self.runde.begleit else {
            return Ok((e, 0));
        };
        let nein = |f: String| format!("Fehler: {f}");
        b.pruefe(&a.name, &e, self.runde.kacheln).map_err(nein)?;
        if a.name == "kachel_hole" {
            // Its size stands on the old tile only; one that is not there the tool refuses itself.
            let alt = e["von_brett"]
                .as_str()
                .and_then(|id| lern_core::bretter::lesen(self.w.vault(), id).ok())
                .and_then(|st| {
                    st.elemente
                        .into_iter()
                        .find(|l| l.element.get("id") == Some(&e["kachel"]))
                });
            if let Some(alt) = alt {
                b.pruefe("brett_lege", &json!({"elemente": [alt.element]}), 0)
                    .map_err(nein)?;
            }
        }
        // The left side would lie over the board; the file is open in its place already.
        if a.name == "zeige_pdf" && !b.anderes {
            if let Some(o) = e.as_object_mut() {
                o.remove("spalte");
            }
        }
        b.ergaenze_anker(&mut e);
        let neu = begleit::neue_kacheln(&a.name, &e).len();
        Ok((e, neu))
    }

    pub fn runde(&self) -> &Runde {
        &self.runde
    }

    fn art_des_auftrags(&self, name: &str, e: &Value) -> ToolResult<()> {
        let neu = e["elemente"].as_array().is_some_and(|l| !l.is_empty());
        if name != "brett_block" || !neu {
            return Ok(());
        }
        if let Some(g) = self.runde.genauigkeit {
            let soll = serde_json::to_value(g).unwrap_or_default();
            if e["block"]["genauigkeit"] != soll {
                return Err(format!(
                    "Fehler: Der Auftrag verlangt `block.genauigkeit` „{}“, nicht {}.",
                    soll.as_str().unwrap_or_default(),
                    e["block"]["genauigkeit"]
                ));
            }
        }
        let Some(soll) = self.runde.art else {
            return Ok(());
        };
        let soll = arten::eintrag(soll);
        let ist = e["block"]["art"].as_str().unwrap_or_default();
        if ist == soll.key {
            return Ok(());
        }
        let teile: Vec<&str> = soll.teile.iter().map(|t| t.key).collect();
        Err(format!(
            "Fehler: Der Auftrag verlangt die Erklär-Art `{}` ({}), nicht „{ist}“. Schick den Block mit `block.art` `{}`, die Teile in dieser Reihenfolge: {}.",
            soll.key,
            soll.titel,
            soll.key,
            teile.join(", ")
        ))
    }

    /// Cards shown in this turn.
    pub fn karten(&self) -> &[KlickKarte] {
        &self.karten
    }

    /// Writes that wait for a click.
    pub fn vorhaben(&self) -> &[Vorhaben] {
        &self.vorhaben
    }

    fn lage(&self) -> Result<&Lage, String> {
        self.lage
            .get_or_init(|| {
                Lage::laden(self.w.vault(), self.jetzt.date_naive()).map_err(|e| e.to_string())
            })
            .as_ref()
            .map_err(|e| format!("Fehler: {e}"))
    }

    fn lies(&self, e: &Value) -> ToolResult {
        let roh = self.w.lies(e["id"].as_str(), e["pfad"].as_str())?;
        let gelesen: Value = serde_json::from_str(&roh).map_err(|e| format!("Fehler: {e}"))?;
        let pfad = gelesen["pfad"].as_str().unwrap_or_default();
        let inhalt = gelesen["inhalt"].as_str().unwrap_or_default();
        let sicht = self.lage()?.sicht(pfad, inhalt)?;
        pretty(&json!({
            "pfad": pfad,
            "id": gelesen["id"],
            "typ": gelesen["typ"],
            "titel": gelesen["titel"],
            "inhalt": sicht,
        }))
    }

    /// A hit the tutor could not read is no hit, and only open types keep their snippet: a snippet
    /// is a piece of the file, chosen by the words of the question.
    fn suche(&self, e: &Value) -> ToolResult {
        let text = e["text"].as_str().ok_or("Fehler: `text` fehlt.")?;
        let anzahl = e["anzahl"]
            .as_u64()
            .map_or(10, |n| n as usize)
            .clamp(1, MAX_TREFFER);
        // Filtered after the search, so ask for more than is shown.
        // The subject whose script ranks first (QP1); without one all plans count in their order.
        let fach = match e["fach"].as_str() {
            Some(f) => Some(self.w.fach(f)?.id.to_string()),
            None => self
                .runde
                .grenze
                .aktiv
                .as_deref()
                .and_then(|c| fach_des_cortex_schnell(self.w.vault(), c)),
        };
        // With a subject to keep to, other subjects' hits must not crowd its own out.
        let holen = match self.runde.grenze.aktiv {
            Some(_) => crate::werkzeuge::MAX_ANZAHL,
            None => anzahl * 3,
        };
        let roh = self.w.suche_im_fach(text, Some(holen), fach.as_deref())?;
        let mut roh: Value = serde_json::from_str(&roh).map_err(|e| format!("Fehler: {e}"))?;
        // #2712: PDFs of another subject come last, marked, and are never opened by themselves.
        if let Some(liste) = roh["treffer"].as_array_mut() {
            let quellen: Vec<&str> = liste.iter().filter_map(|h| h["quelle"].as_str()).collect();
            let fremd = self
                .runde
                .grenze
                .fremde(self.w.vault(), &quellen)
                .map_err(|e| format!("Fehler: {e}"))?;
            for h in liste.iter_mut() {
                if let Some(f) = h["quelle"].as_str().and_then(|q| fremd.get(q)) {
                    h["fremdes_fach"] = json!(f);
                }
            }
            liste.sort_by_key(|h| h["fremdes_fach"].is_string());
        }
        let lage = self.lage()?;
        let hat_pdfs = roh["treffer"]
            .as_array()
            .is_some_and(|l| l.iter().any(|h| h["typ"] == "pdf"));
        let pdf_regeln =
            hat_pdfs.then(|| PdfAusschnittRegel::laden(self.w.vault(), fach.as_deref()));
        let mut treffer = Vec::new();
        for h in roh["treffer"].as_array().into_iter().flatten() {
            // A PDF has no file in the vault; the bridge already left out what is kept back.
            // Scripts/lectures carry a compact snippet (<= 300 chars) + page in Round 1; exams,
            // exercise sheets and solutions stay strictly snippet-free.
            let t = if h["typ"] == "pdf" {
                let mut t = json!({"typ": "pdf", "quelle": h["quelle"], "seite": h["seite"], "titel": h["titel"]});
                if h["hinweis"].is_string() {
                    t["hinweis"] = h["hinweis"].clone();
                }
                if h["fremdes_fach"].is_string() {
                    t["fremdes_fach"] = h["fremdes_fach"].clone();
                }
                if let (Some(quelle), Some(ausschnitt)) =
                    (h["quelle"].as_str(), h["ausschnitt"].as_str())
                {
                    if pdf_regeln
                        .as_ref()
                        .is_some_and(|r| r.darf(self.w.vault(), quelle, h["kennung"].as_str()))
                    {
                        if let Some(kompakt) =
                            kuerze_ausschnitt(ausschnitt, MAX_PDF_AUSSCHNITT_ZEICHEN)
                        {
                            t["ausschnitt"] = json!(kompakt);
                        }
                    }
                }
                t
            } else {
                let pfad = h["pfad"].as_str().unwrap_or_default();
                let Ok(datei) = lesen::read(self.w.vault(), pfad) else {
                    continue;
                };
                if !lage.sichtbar(&datei.pfad, &datei.inhalt) {
                    continue;
                }
                let mut t =
                    json!({"pfad": pfad, "id": h["id"], "typ": h["typ"], "titel": h["titel"]});
                if Lage::offen(h["typ"].as_str()) {
                    t["ausschnitt"] = h["ausschnitt"].clone();
                }
                t
            };
            treffer.push(t);
            if treffer.len() == anzahl {
                break;
            }
        }
        // QP1: the best-ranked PDF place is handed over finished and opened on the right at once,
        // by code, not by a request to the model. Only a confirmed, fresh page counts (from the
        // v7 index without full `.jsonl` re-read or `pdf::bestand()` walk); skipped without the
        // stage (preparation and background builds, T6a).
        let mut antwort = json!({ "treffer": treffer });
        let stelle = (!self.runde.ohne_buehne
            && !self.runde.kein_zeige_pdf
            // The file he reads stays: a search must not put another one in its place.
            && self.runde.begleit.is_none())
        .then(|| {
            treffer
                .iter()
                .filter(|t| t["typ"] == "pdf" && t["fremdes_fach"].is_null())
                .find_map(|t| {
                    let quelle = t["quelle"].as_str()?;
                    let seite = t["seite"].as_u64().and_then(|s| u32::try_from(s).ok())?;
                    if seite == 0 {
                        return None;
                    }
                    self.w
                        .pdf_cache_aktuell(quelle)
                        .then(|| (quelle.to_string(), seite))
                })
        })
        .flatten();
        if let Some((quelle, seite)) = stelle {
            // `quelle` already passed visibility, `lesen`, existence and freshness checks above,
            // so build `Befehl::Pdf` directly without `buehne::pdf_mit_doppelt`'s disk walk.
            let befehl = Befehl::Pdf {
                datei: quelle.clone(),
                seite,
                markiere: None,
            };
            // The same place already stands on the right: opening it again would only jump the
            // page back under him.
            let schon = match buehne::zustand_frisch(self.w.vault(), self.jetzt) {
                Some(z) => matches!(
                    &z.buehne,
                    Some(Befehl::Pdf { datei: d, seite: s, .. }) if d == &quelle && *s == seite
                ),
                _ => false,
            };
            let offen = schon || self.w.zeige_pdf(Ok((befehl, Vec::new())), None).is_ok();
            antwort["fundstelle"] = json!({
                "quelle": quelle,
                "seite": seite,
                "rechts_geoeffnet": offen,
                "schon_offen": schon,
                "hinweis": "Die beste Stelle steht in `fundstelle`. Nenne sie bei der Erklärung, ohne Zwischenmeldung zur Suche. Ist sie rechts offen, öffne sie nicht noch einmal.",
            });
        }
        pretty(&antwort)
    }

    fn lernstand(&self, e: &Value) -> ToolResult {
        // Nodes one by one are cards, and `lies` decides about those.
        self.w.lernstand(
            e["fach"].as_str(),
            e["thema"].as_str(),
            None,
            e["anzahl"].as_u64().map(|n| n as usize),
        )
    }

    fn verlauf(&self, e: &Value) -> ToolResult {
        let lektion = e["lektion"]
            .as_str()
            .map(|l| {
                l.trim()
                    .parse::<Id>()
                    .map_err(|_| "Fehler: `lektion` ist keine gültige ID.".to_string())
            })
            .transpose()?;
        let anzahl = e["anzahl"]
            .as_u64()
            .map_or(30, |n| n as usize)
            .clamp(1, MAX_VERLAUF);
        let zeilen = tutorsicht::eigener_verlauf(self.w.vault(), lektion, anzahl)
            .map_err(|e| format!("Fehler: {e}"))?;
        pretty(&json!({ "verlauf": zeilen }))
    }

    fn was_ist_dran(&self, e: &Value) -> ToolResult {
        let fach = e["fach"].as_str().map(|f| self.w.fach(f)).transpose()?;
        let vault = self.w.vault();
        let id = fach.as_ref().map(|f| f.id.as_str());
        let lage = steuerung::lage(vault, self.jetzt, id).map_err(|e| format!("Fehler: {e}"))?;
        let jetzt = match id {
            Some(f) => {
                steuerung::jetzt(vault, self.jetzt, f)
                    .map_err(|e| format!("Fehler: {e}"))?
                    .jetzt
            }
            None => None,
        };
        pretty(&json!({
            "jetzt": jetzt,
            "naechstes": lage.naechstes,
            "muster": lage.muster,
        }))
    }

    fn karte_zeigen(&mut self, e: &Value) -> ToolResult {
        let art = e["art"].as_str().ok_or("Fehler: `art` fehlt.")?;
        if self.karten.len() >= MAX_KARTEN {
            return Err(format!(
                "Fehler: Mehr als {MAX_KARTEN} Karten pro Antwort gibt es nicht."
            ));
        }
        let karte = steuerung::karte(
            self.w.vault(),
            self.jetzt,
            art,
            e["id"].as_str(),
            e["schritt"].as_str(),
            e["nr"].as_str(),
        )
        .map_err(|e| format!("Fehler: {e}"))?
        .ok_or(
            "Fehler: Dieses Ziel gibt es nicht, es erscheint keine Karte. \
             Nimm die ID aus `was_ist_dran` oder `suche`.",
        )?;
        if !self.karten.contains(&karte) {
            self.karten.push(karte);
        }
        Ok("Die Karte steht beim Lernenden. Sag kurz, warum, und nicht, wie es geht.".to_string())
    }

    /// Checked now, as the bridge checks a dry run, so the model can mend what is wrong. On disk
    /// nothing has happened yet.
    fn vormerken(&mut self, art: &str, titel: &str, text: &str, inhalt: Inhalt) -> ToolResult {
        if self.vorhaben.len() >= MAX_VORHABEN {
            return Err(format!(
                "Fehler: Mehr als {MAX_VORHABEN} Vorschläge pro Antwort gibt es nicht."
            ));
        }
        inhalt.schreibe(&als_klick(self.w.vault()), &wunsch(true))?;
        self.vorhaben.push(Vorhaben {
            id: Id::new().to_string(),
            titel: titel.to_string(),
            art: art.to_string(),
            vorschau: text.chars().take(VORSCHAU_ZEICHEN).collect(),
            inhalt,
        });
        Ok(
            "Der Vorschlag steht als Karte beim Lernenden. Gespeichert ist noch nichts."
                .to_string(),
        )
    }

    fn eingang_vorschlag(&mut self, e: &Value) -> ToolResult {
        let titel = e["titel"].as_str().ok_or("Fehler: `titel` fehlt.")?;
        let text = e["text"].as_str().ok_or("Fehler: `text` fehlt.")?;
        let v = eingang::Vorschlag {
            titel: titel.to_string(),
            text: text.to_string(),
            typ_vorschlag: e["typ_vorschlag"].as_str().map(str::to_string),
            bezug: e["bezug"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
                .map(str::to_string)
                .collect(),
        };
        self.vormerken("eingang", titel, text, Inhalt::Eingang(v))
    }

    /// Only kinds that land in `eingang/` and wait there: a subject, a note or a card has no name
    /// here at all.
    fn entwurf_schreiben(&mut self, e: &Value) -> ToolResult {
        let name = e["art"].as_str().unwrap_or_default();
        let art = match name {
            "lernpfad" => Art::Lernpfad,
            "aufgabe" => Art::Aufgabe,
            "knoten" => Art::Knoten,
            _ => {
                return Err(format!(
                    "Fehler: Einen Entwurf der Art `{name}` gibt es nicht."
                ))
            }
        };
        let text = e["text"].as_str().ok_or("Fehler: `text` fehlt.")?;
        let titel = frontmatter::parse(text)
            .ok()
            .and_then(|d| d.get_str("titel").map(str::to_string))
            .unwrap_or_else(|| name.to_string());
        let inhalt = Inhalt::Entwurf {
            art,
            text: text.to_string(),
        };
        self.vormerken(name, &titel, text, inhalt)
    }

    /// The guide of the bridge, without its model from the vault: that is a whole lesson or exam,
    /// solutions included, and nothing of it went through the view of the tutor. Nor does the
    /// switch of the bridge concern the tutor.
    fn bauanleitung(&self, e: &Value) -> ToolResult {
        let roh = match e["art"].as_str().map(str::trim).filter(|a| !a.is_empty()) {
            None => self.w.bauanleitung_uebersicht()?,
            Some(art) => self.w.bauanleitung(art, None)?,
        };
        let mut v: Value = serde_json::from_str(&roh).map_err(|e| format!("Fehler: {e}"))?;
        if let Some(o) = v.as_object_mut() {
            o.remove("schreiben_erlaubt");
            if o.remove("vorbild").is_some() {
                o.insert(
                    "vorbild".into(),
                    json!({"hinweis": "Ein Vorbild aus dem Vault gibt es hier nicht; `beispiel` zeigt die Form."}),
                );
            }
        }
        pretty(&v)
    }

    fn notiz_vorschlaege(&self, e: &Value) -> ToolResult {
        let notiz = e["notiz"].as_str().ok_or("Fehler: `notiz` fehlt.")?;
        self.w
            .notiz_vorschlaege(notiz, e["offen"].as_bool().unwrap_or(false))
    }

    /// What may still be written beside a note in this turn, and how.
    fn anmerken(&self, e: &Value) -> ToolResult<(Werkzeuge, Wunsch)> {
        let trocken = e["trocken"].as_bool().unwrap_or(false);
        if !trocken && self.anmerkungen >= MAX_ANMERKUNGEN {
            return Err(format!(
                "Fehler: Mehr als {MAX_ANMERKUNGEN} Aufrufe mit Vorschlägen oder Kommentaren pro Antwort gibt es nicht. Fass sie in einem Aufruf zusammen."
            ));
        }
        Ok((als_klick(self.w.vault()), wunsch(trocken)))
    }

    fn notiz_vorschlagen(&mut self, e: &Value) -> ToolResult {
        let notiz = e["notiz"].as_str().ok_or("Fehler: `notiz` fehlt.")?;
        let text = |v: &Value, k: &str| v[k].as_str().map(str::to_string);
        let eingaben: Vec<VorschlagEingabe> = e["vorschlaege"]
            .as_array()
            .ok_or("Fehler: `vorschlaege` fehlt.")?
            .iter()
            .map(|v| VorschlagEingabe {
                anker: text(v, "anker").unwrap_or_default(),
                davor: text(v, "davor"),
                danach: text(v, "danach"),
                ersatz: text(v, "ersatz").unwrap_or_default(),
                grund: text(v, "grund").unwrap_or_default(),
                sorte: text(v, "sorte"),
            })
            .collect();
        let (w, wunsch) = self.anmerken(e)?;
        let r = w.notiz_vorschlagen(notiz, &eingaben, &wunsch)?;
        if !wunsch.trocken {
            self.anmerkungen += 1;
        }
        Ok(r)
    }

    fn notiz_kommentieren(&mut self, e: &Value) -> ToolResult {
        let notiz = e["notiz"].as_str().ok_or("Fehler: `notiz` fehlt.")?;
        let text = e["text"].as_str().ok_or("Fehler: `text` fehlt.")?;
        let anker = e["anker"]
            .as_str()
            .filter(|a| !a.is_empty())
            .map(|a| Anker::neu(a, e["davor"].as_str(), e["danach"].as_str()));
        let (w, wunsch) = self.anmerken(e)?;
        let r = w.notiz_kommentieren(notiz, text, anker, e["zu"].as_str(), &wunsch)?;
        if !wunsch.trocken {
            self.anmerkungen += 1;
        }
        Ok(r)
    }

    /// Preparing and in Dateien the turn reads no file of another subject ([`Fachgrenze::streng`]).
    fn nicht_fremd(&self, datei: &str) -> Result<(), String> {
        let grenze = &self.runde.grenze;
        match grenze.liest_fremd(self.w.vault(), datei.trim()) {
            None => Ok(()),
            Some(fach) => Err(format!(
                "Fehler: Diese Datei gehört zu „{fach}“, aktiv ist „{}“. Such im aktiven Fach. Eine Datei aus einem anderen Fach liest du nur, wenn er dieses Fach nennt.",
                grenze.aktiv.as_deref().unwrap_or_default()
            )),
        }
    }

    /// Like `zeige_pdf` of the bridge, from the same walk of the folders.
    fn zeige_pdf(&self, e: &Value) -> ToolResult {
        let quelle = e["quelle"].as_str().ok_or("Fehler: `quelle` fehlt.")?;
        let seite = e["seite"].as_u64().and_then(|n| u32::try_from(n).ok());
        // As JSON text too, by the bridge's rule (L9, #1109); else it was silently „no mark“.
        let m: Value = crate::oder_als_text(&e["markiere"])
            .map_err(|f| format!("Fehler: `markiere` ist kein Objekt ({f})."))?;
        let zahl =
            |b: &Value, k: &str| b[k].as_f64().ok_or(format!("Fehler: `bereich.{k}` fehlt."));
        let bereich = match &m["bereich"] {
            Value::Null => None,
            b => Some(Bereich {
                x: zahl(b, "x")?,
                y: zahl(b, "y")?,
                b: zahl(b, "b")?,
                h: zahl(b, "h")?,
            }),
        };
        let text = m["text"].as_str().map(str::to_string);
        let markiere = (text.is_some() || bereich.is_some()).then_some(Markierung {
            text,
            bereich,
            gefunden: None,
        });
        let vault = self.w.vault();
        let befehl = buehne::pdf_mit_doppelt(vault, quelle, seite, markiere);
        // On the file the command found: `quelle` may also be the ID of a source.
        if let Ok((Befehl::Pdf { datei, .. }, _)) = &befehl {
            let grenze = &self.runde.grenze;
            let fremd = grenze
                .fremde(vault, &[datei])
                .map_err(|e| format!("Fehler: {e}"))?;
            if let Some(fach) = fremd.get(datei) {
                return Err(format!(
                    "Fehler: „{datei}“ gehört zu „{fach}“, aktiv ist „{}“. Such die Stelle mit `suche` im aktiven Fach. Ein PDF aus einem anderen Fach öffnest du nur, wenn er dieses Fach in seiner Nachricht nennt.",
                    grenze.aktiv.as_deref().unwrap_or_default()
                ));
            }
        }
        self.w.zeige_pdf(befehl, spalte(e)?)
    }

    /// Reuse the tafel write and stage command used by the bridge.
    fn zeige_tafel(&self, e: &Value) -> ToolResult {
        if self.auf_offenem_whiteboard() {
            return Err(crate::tafeln::TAFEL_AUF_WHITEBOARD.into());
        }
        let id = e["id"].as_str();
        let titel = e["titel"].as_str();
        let inhalt = e["inhalt"].as_str();
        let markdown = e["markdown"].as_str();
        let vorlage = e["vorlage"].as_str();
        let daten = e.get("daten").filter(|v| !v.is_null());

        if id.is_some()
            && ["titel", "inhalt", "markdown", "vorlage", "daten"]
                .iter()
                .any(|key| e.get(key).is_some_and(|v| !v.is_null()))
        {
            return Err("Fehler: `id` zeigt eine vorhandene Tafel. Für eine neue Tafel `titel` mit Inhalt oder Vorlage angeben.".into());
        }
        if id.is_none()
            && (self
                .profil_klassen
                .is_some_and(|k| !k.contains(&Klasse::Stunde))
                || !self.werkzeuge.iter().any(|w| w.klasse == Klasse::Stunde))
        {
            return Err(
                "Fehler: Neue Tafeln darf dieses Profil nicht schreiben, nur vorhandene mit `id` zeigen."
                    .into(),
            );
        }
        if inhalt.is_some() && markdown.is_some() {
            return Err("Fehler: Nur eines der Felder `inhalt` und `markdown` angeben.".into());
        }
        let html = inhalt.or(markdown).map(markdown_zu_html);
        let t = TafelWunsch {
            id,
            titel,
            html: html.as_deref(),
            vorlage,
            daten,
            spalte: spalte(e)?,
            ..TafelWunsch::default()
        };
        let mut w = self.w.clone();
        w.klick = true;
        w.zeige_tafel(&t, &wunsch(false))
    }

    fn tafeln(&self, e: &Value) -> ToolResult {
        self.w.tafeln(e["thema"].as_str())
    }

    fn wichtigkeiten(&self, e: &Value) -> ToolResult {
        let fach = self
            .w
            .fach(e["fach"].as_str().ok_or("Fehler: `fach` fehlt.")?)?;
        let themen = lern_core::stufen::themen(self.w.vault(), self.jetzt.date_naive(), &fach.id)
            .map_err(|e| format!("Fehler: {e}"))?;
        pretty(&json!({ "fach": fach.id, "titel": fach.titel, "themen": themen }))
    }

    fn wichtigkeit_setzen(&self, w: &Werkzeuge, e: &Value, wunsch: &Wunsch) -> ToolResult {
        let objekt = e["objekt"].as_str().ok_or("Fehler: `objekt` fehlt.")?;
        let wert = match &e["wert"] {
            Value::Null => None,
            v => Some(
                serde_json::from_value::<lern_core::stufen::Wichtigkeit>(v.clone()).map_err(
                    |_| "Fehler: `wert` ist `muss`, `behalten`, `nicht_vergessen` oder leer.",
                )?,
            ),
        };
        w.schreiben_frei(wunsch)?;
        if wunsch.trocken {
            return pretty(&json!({ "gespeichert": false, "trocken": true }));
        }
        let _sperre = w.sperre(wunsch)?;
        lern_core::stufen::setzen(
            self.w.vault(),
            self.jetzt,
            objekt,
            wert,
            lern_core::stufen::Wer::Tutor,
        )
        .map_err(|e| format!("Fehler: {e}"))?;
        pretty(&json!({ "gespeichert": true, "objekt": objekt, "wert": wert }))
    }

    fn karte_anlegen(&self, w: &Werkzeuge, e: &Value, wunsch: &Wunsch) -> ToolResult {
        let brett = e["brett"].as_str().ok_or("Fehler: `brett` fehlt.")?;
        let art = e["art"].as_str().ok_or("Fehler: `art` fehlt.")?;
        if !matches!(art, "formel" | "mc") {
            return Err(
                "Fehler: `art` ist `formel` oder `mc` (Varianten mit `variante_anlegen`).".into(),
            );
        }
        w.schreiben_frei(wunsch)?;
        let kopf = lern_core::bretter::fuer_tutor(self.w.vault(), brett)
            .map_err(|e| format!("Fehler: {e}"))?;
        let neu = lern_core::karten::NeueKarte {
            art: art.to_string(),
            thema: e["thema"]
                .as_str()
                .ok_or("Fehler: `thema` fehlt.")?
                .to_string(),
            frage: e["frage"]
                .as_str()
                .ok_or("Fehler: `frage` fehlt.")?
                .to_string(),
            loesung: Some(
                e["loesung"]
                    .as_str()
                    .ok_or("Fehler: `loesung` fehlt.")?
                    .to_string(),
            ),
            ..lern_core::karten::NeueKarte::default()
        };
        if wunsch.trocken {
            return pretty(&json!({ "gespeichert": false, "trocken": true }));
        }
        let _sperre = w.sperre(wunsch)?;
        let id = lern_core::bretter::abschluss::karte_am_schluss(self.w.vault(), &kopf.id, &neu)
            .map_err(|e| format!("Fehler: {e}"))?;
        pretty(&json!({ "gespeichert": true, "id": id, "art": art }))
    }

    fn variante_anlegen(&self, w: &Werkzeuge, e: &Value, wunsch: &Wunsch) -> ToolResult {
        let aenderung: lern_core::karten::Aenderung =
            serde_json::from_value(e["aenderung"].clone())
                .map_err(|_| "Fehler: `aenderung` ist `getauscht`, `grenzfall` oder `dazu`.")?;
        let niveau = match &e["niveau"] {
            Value::Null => None,
            v => Some(
                v.as_u64()
                    .and_then(|n| u8::try_from(n).ok())
                    .filter(|n| (1..=3).contains(n))
                    .ok_or("Fehler: `niveau` ist 1, 2 oder 3.")?,
            ),
        };
        w.schreiben_frei(wunsch)?;
        let neu = lern_core::karten::NeueKarte {
            art: lern_core::karten::ART_VARIANTE.to_string(),
            thema: e["thema"]
                .as_str()
                .ok_or("Fehler: `thema` fehlt.")?
                .to_string(),
            frage: e["frage"]
                .as_str()
                .ok_or("Fehler: `frage` fehlt.")?
                .to_string(),
            ansatz: Some(
                e["ansatz"]
                    .as_str()
                    .ok_or("Fehler: `ansatz` fehlt.")?
                    .to_string(),
            ),
            loesung: e["loesung"].as_str().map(str::to_string),
            bezug: Some(
                e["bezug"]
                    .as_str()
                    .ok_or("Fehler: `bezug` fehlt.")?
                    .to_string(),
            ),
            aenderung: Some(aenderung),
            niveau,
        };
        if wunsch.trocken {
            return pretty(&json!({ "gespeichert": false, "trocken": true }));
        }
        let _sperre = w.sperre(wunsch)?;
        let id = lern_core::karten::anlegen(self.w.vault(), &neu, None)
            .map_err(|e| format!("Fehler: {e}"))?;
        pretty(&json!({
            "gespeichert": true,
            "id": id.to_string(),
            "art": lern_core::karten::ART_VARIANTE,
        }))
    }

    /// What belongs to the running hour is written at once, without a click (12. 11.):
    /// the same ways and checks as on the bridge, the release is the class [`Klasse::Stunde`],
    /// not the switch of the bridge.
    fn stunde(&self, name: &str, e: &Value) -> ToolResult {
        let mut w = als_klick(self.w.vault());
        w.angelegt = self.runde.angelegt.clone();
        w.seit_ms = self.runde.seit_ms;
        let wunsch = wunsch(e["trocken"].as_bool().unwrap_or(false));
        let s = |k: &str| e[k].as_str();
        let texte = |k: &str| -> Vec<String> {
            e[k].as_array()
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
                .map(str::to_string)
                .collect()
        };
        let feld = |k: &str| (!e[k].is_null()).then(|| e[k].clone());
        match name {
            "brett_lege" => w.brett_lege(e, &wunsch),
            "brett_block" => w.brett_block(e, &wunsch),
            "kachel_hole" => w.kachel_hole(e, &wunsch),
            "kachel_zeigen" => {
                if e["brett"].as_str().is_none_or(|s| s.trim().is_empty()) {
                    if let Some(ref b) = self.runde.offenes_brett {
                        let mut mit_brett = e.clone();
                        if let Some(obj) = mit_brett.as_object_mut() {
                            obj.insert("brett".into(), json!(b));
                        }
                        return w.kachel_zeigen(&mit_brett, &wunsch);
                    }
                }
                w.kachel_zeigen(e, &wunsch)
            }
            "kachel_bauen" => w.kachel_bauen(e, &wunsch),
            "kachel_auftrag" => w.kachel_auftrag(e, &wunsch),
            "schritt_einfuegen" => w.schritt_einfuegen(e, &wunsch),
            "whiteboard_umbenennen" => w.whiteboard_umbenennen(e, &wunsch),
            "frage_stellen" => w.frage_stellen(e, &wunsch),
            "frage_offen" => w.frage_offen(e, &wunsch),
            "frage_bewerten" => w.frage_bewerten(e, &wunsch),
            "einstieg_festhalten" => w.einstieg_festhalten(e, &wunsch),
            "abschluss_festhalten" => w.abschluss_festhalten(e, &wunsch),
            "abschluss_vorschlagen" => w.abschluss_vorschlagen(e, &wunsch),
            "erklaer_bauen" => w.erklaer_bauen(e, &wunsch, crate::erklaer::WARTEN),
            "drehbuch_schreiben" => w.drehbuch_schreiben(e, &wunsch),
            "erklaer_befehl" => w.erklaer_befehl(e, &wunsch),
            "uebung_starten" => w.uebung_starten(e, &wunsch),
            "ansatz_bewerten" => w.ansatz_bewerten(e, &wunsch),
            "loesungsblatt_schreiben" => w.loesungsblatt_schreiben(e, &wunsch),
            "zeile_angesagt" => w.zeile_angesagt(e, &wunsch),
            "uebung_hilfe" => w.uebung_hilfe(e, &wunsch),
            "uebung_theorie" => w.uebung_theorie(e, &wunsch),
            "uebung_zeitdruck" => w.uebung_zeitdruck(e, &wunsch),
            "uebung_rechenfehler" => w.uebung_rechenfehler(e, &wunsch),
            "uebung_erklaeren" => w.uebung_erklaeren(e, &wunsch),
            "loesungsblatt_hinweis" => w.loesungsblatt_hinweis(e, &wunsch),
            "kette_bewerten" => w.kette_bewerten(e, &wunsch),
            "nachuebung_bewerten" => w.nachuebung_bewerten(e, &wunsch),
            "lektion_starten" => w.lektion_starten(e, &wunsch),
            "pdf_notiz" => w.pdf_notiz(e, &wunsch),
            "zettel_eintrag" | "zettel_aendern" | "zettel_abhaken" | "zettel_zeigen" => {
                w.zettel(name, e, &wunsch)
            }
            "wichtigkeit_setzen" => self.wichtigkeit_setzen(&w, e, &wunsch),
            "karte_anlegen" => self.karte_anlegen(&w, e, &wunsch),
            "variante_anlegen" => self.variante_anlegen(&w, e, &wunsch),
            "todo_anlegen" => w.todo_anlegen(e, &wunsch),
            "plan_vorschlagen" => w.plan_vorschlagen(e, &wunsch),
            "aufsparen_vorschlagen" => w.aufsparen_vorschlagen(e, &wunsch),
            "zuruecksetzen_vorschlagen" => w.zuruecksetzen_vorschlagen(e, &wunsch),
            "tutor_beobachtung" => w.tutor_beobachtung(
                s("thema").ok_or("Fehler: `thema` fehlt.")?,
                s("text").ok_or("Fehler: `text` fehlt.")?,
                s("kachel"),
                &wunsch,
            ),
            "vorlesung_heute" => w.vorlesung_heute(e, &wunsch),
            "marker_erledigen" => w.marker_erledigen(
                s("vorlesung").ok_or("Fehler: `vorlesung` fehlt.")?,
                s("marker").ok_or("Fehler: `marker` fehlt.")?,
                e["erledigt"].as_bool(),
                &wunsch,
            ),
            "vorlesung_karte" => {
                w.vorlesung_karte(e, &wunsch, lern_core::heute::lerntag(self.jetzt))
            }
            "anleitung_aendern" => w.merken(false, e, &wunsch),
            "anleitung_zurueck" => w.merken(true, e, &wunsch),
            "cortex_lernregel_speichern" => w.cortex_lernregel_speichern(
                s("cortex").ok_or("Fehler: `cortex` fehlt.")?,
                s("text").ok_or("Fehler: `text` fehlt.")?,
                s("quelle"),
                &wunsch,
            ),
            "cortex_lernregel_entfernen" => {
                w.cortex_lernregel_entfernen(s("id").ok_or("Fehler: `id` fehlt.")?, &wunsch)
            }
            "cortex_onboarding_speichern" => w.cortex_onboarding_speichern(e, &wunsch),
            "cortex_auffrischen" => w.cortex_auffrischen(
                s("ordner").ok_or("Fehler: `ordner` fehlt.")?,
                s("datei_vault"),
                &wunsch,
            ),
            "beleg_melden" => {
                let b = Beleg {
                    sitzung: s("sitzung").map(str::to_string),
                    knoten: texte("knoten"),
                    ergebnis: s("ergebnis").unwrap_or_default().to_string(),
                    hilfe: feld("hilfe"),
                    form: s("form").map(str::to_string),
                    fehler: s("fehler").map(str::to_string),
                    fehlkonzept: s("fehlkonzept").map(str::to_string),
                    fehlkonzept_zeile: s("fehlkonzept_zeile").map(str::to_string),
                    aufgabe: aufgabe_id(e)?,
                };
                w.beleg_melden_mit_schritt(&b, s("rechenschritt"), &wunsch)
            }
            "aufgabe_stellen" => w.aufgabe_stellen(&stellen(e), &wunsch),
            "hinweis_geben" | "schritt_vorrechnen" | "loesung_zeigen" => {
                w.helfen(name, &helfen(name, e)?, &wunsch)
            }
            "tutor_beleg_zurueck" => {
                w.beleg_zurueck(s("beleg").ok_or("Fehler: `beleg` fehlt.")?, &wunsch)
            }
            "blatt_stand" => w.blatt_stand(
                s("blatt").ok_or("Fehler: `blatt` fehlt.")?,
                s("nr").ok_or("Fehler: `nr` fehlt.")?,
                s("stand").ok_or("Fehler: `stand` fehlt.")?,
                s("ansatz"),
                &wunsch,
            ),
            "tutor_sitzung_eintragen" => {
                let eintrag = Eintrag {
                    thema: s("thema").unwrap_or_default().to_string(),
                    knoten: texte("knoten"),
                    sass: crate::begleitung::punkte(feld("sass"))?,
                    nicht: crate::begleitung::punkte(feld("nicht"))?,
                    zusammenfassung: s("zusammenfassung").unwrap_or_default().to_string(),
                    client: None,
                };
                w.tutor_sitzung_eintragen(&eintrag, &wunsch)
            }
            _ => Err(format!("Fehler: unbekanntes Werkzeug `{name}`.")),
        }
    }

    /// PA3: a skill the place of the turn left out. Its tools are offered from the next round of
    /// the model on, its text comes back now.
    fn holen(&mut self, name: &str) -> ToolResult {
        let (skill, text) = skills::geholt(name)
            .ok_or_else(|| format!("Fehler: `{name}` lässt sich nicht holen."))?;
        let alle = skills::werkzeuge_von(std::slice::from_ref(&skill));
        let neu: Vec<&str> = alle
            .iter()
            .filter(|w| self.erlaubt(w))
            .map(|w| w.name)
            .collect();
        if !alle.is_empty() && neu.is_empty() {
            return Err(format!(
                "Fehler: `{name}` enthält keine Werkzeuge, die dieses Profil erlaubt."
            ));
        }
        let mut da: Vec<&str> = self.werkzeuge.iter().map(|w| w.name).collect();
        da.extend(&neu);
        self.werkzeuge = skills::werkzeuge()
            .filter(|w| da.contains(&w.name) && self.erlaubt(w))
            .collect();
        if !self.geholt.iter().any(|g| g == name) {
            self.geholt.push(name.to_string());
        }
        pretty(&json!({"faehigkeit": name, "anleitung": text, "werkzeuge": neu}))
    }

    fn fuehre_aus(&mut self, name: &str, e: &Value) -> ToolResult {
        let s = |k: &str| e[k].as_str();
        match name {
            "faehigkeit_holen" => self.holen(s("name").ok_or("Fehler: `name` fehlt.")?),
            "app_hilfe" => self.w.app_hilfe(s("stichwort"), s("bereich")),
            "wo_bin_ich" => self.w.wo_bin_ich(),
            "tutor_anleitung" => self.w.tutor_anleitung_fuer_cortex(s("modus"), s("cortex")),
            "tutor_brain" => self.w.tutor_brain(s("cortex")),
            "zeige_pdf" => self.zeige_pdf(e),
            "zeige_lektion" => {
                let id = s("id").ok_or("Fehler: `id` fehlt.")?;
                self.w
                    .zeige(buehne::lektion(self.w.vault(), id, s("schritt")), None)
            }
            "zeige_applet" => {
                let key = s("key").ok_or("Fehler: `key` fehlt.")?;
                self.w
                    .zeige(buehne::applet(self.w.vault(), key), spalte(e)?)
            }
            "zeige_link" => {
                let url = s("url").ok_or("Fehler: `url` fehlt.")?;
                let titel = s("titel").ok_or("Fehler: `titel` fehlt.")?;
                self.w.zeige(buehne::link(url, titel), spalte(e)?)
            }
            "zeige_tafel" => self.zeige_tafel(e),
            "tafeln" => self.tafeln(e),
            "faecher" => self.w.faecher(),
            "wichtigkeiten" => self.wichtigkeiten(e),
            "plan_lesen" => self.w.plan_lesen(e, lern_core::heute::lerntag(self.jetzt)),
            "suche" => self.suche(e),
            "lies" => self.lies(e),
            "lernstand" => self.lernstand(e),
            "cortex_zettel" => self
                .w
                .cortex_zettel(s("thema").ok_or("Fehler: `thema` fehlt.")?, s("fach")),
            "cortex_frage" => self
                .w
                .cortex_frage(s("thema").ok_or("Fehler: `thema` fehlt.")?, s("fach")),
            "cortex_lernregeln" => self.w.cortex_lernregeln(s("cortex")),
            "cortex_onboarding" => self.w.cortex_onboarding(
                s("ordner").ok_or("Fehler: `ordner` fehlt.")?,
                s("datei_vault"),
            ),
            "vorlesungen" => self.w.vorlesungen(s("fach")),
            "vorlesung_lesen" => {
                // A client may send the second as a number.
                let sekunde = s("sekunde")
                    .map(str::to_string)
                    .or_else(|| e["sekunde"].as_u64().map(|n| n.to_string()));
                self.w.vorlesung_lesen(
                    s("vorlesung").ok_or("Fehler: `vorlesung` fehlt.")?,
                    s("fach"),
                    s("abschnitt"),
                    s("marker"),
                    sekunde.as_deref(),
                )
            }
            "vorlesung_stand" => self.w.vorlesung_stand(
                s("vorlesung").ok_or("Fehler: `vorlesung` fehlt.")?,
                s("fach"),
                lern_core::heute::lerntag(self.jetzt),
            ),
            "dateien_ordner" => self.w.dateien_ordner(s("ordner")),
            "datei_finden" => self
                .w
                .datei_finden(s("text").ok_or("Fehler: `text` fehlt.")?),
            "datei_lesen" => {
                let datei = s("datei").ok_or("Fehler: `datei` fehlt.")?;
                self.nicht_fremd(datei)?;
                let res = self.w.datei_lesen(
                    datei,
                    e["seite"].as_u64().and_then(|n| u32::try_from(n).ok()),
                )?;
                if (self.runde.ohne_buehne || self.runde.kein_zeige_pdf)
                    && res.contains("zeige_pdf")
                {
                    if let Ok(mut v) = serde_json::from_str::<Value>(&res) {
                        if v.get("hinweis")
                            .and_then(Value::as_str)
                            .is_some_and(|h| h.contains("zeige_pdf"))
                        {
                            v["hinweis"] =
                                json!("Nur still gelesen (kein automatischer Bühnenwechsel).");
                            return pretty(&v);
                        }
                    }
                }
                Ok(res)
            }
            "datei_bearbeiten" => {
                let mut ziel = lern_core::datei_edit::Ziel {
                    datei_vault: s("vault").map(str::to_string),
                    kennung: s("datei").map(str::to_string),
                    pfad: s("pfad").map(str::to_string),
                };
                self.ergaenze_offene_datei(&mut ziel);
                let aktion = match s("aktion").ok_or("Fehler: `aktion` fehlt (`ersetzen`, `einfuegen` oder `volltext`).")? {
                    "ersetzen" => lern_core::datei_edit::EditAktion::Ersetzen {
                        suchen: s("suchen")
                            .ok_or("Fehler: `suchen` fehlt für `aktion: ersetzen`.")?
                            .to_string(),
                        ersetzen: s("ersetzen")
                            .ok_or("Fehler: `ersetzen` fehlt für `aktion: ersetzen`.")?
                            .to_string(),
                        alle: e["alle"].as_bool().unwrap_or(false),
                    },
                    "einfuegen" => {
                        let position = match s("wo").unwrap_or("ende") {
                            "ende" => lern_core::datei_edit::EinfuegePosition::Ende,
                            "anfang" => lern_core::datei_edit::EinfuegePosition::Anfang,
                            "nach" => lern_core::datei_edit::EinfuegePosition::Nach {
                                anker: s("anker")
                                    .ok_or("Fehler: `anker` fehlt für `wo: nach`.")?
                                    .to_string(),
                            },
                            andere => {
                                return Err(format!(
                                    "Fehler: unbekannte Position `wo: {andere}` (`ende`, `anfang`, `nach`)."
                                ))
                            }
                        };
                        lern_core::datei_edit::EditAktion::Einfuegen {
                            inhalt: s("inhalt")
                                .ok_or("Fehler: `inhalt` fehlt für `aktion: einfuegen`.")?
                                .to_string(),
                            position,
                        }
                    }
                    "volltext" => lern_core::datei_edit::EditAktion::Volltext {
                        inhalt: s("inhalt")
                            .ok_or("Fehler: `inhalt` fehlt für `aktion: volltext`.")?
                            .to_string(),
                    },
                    andere => {
                        return Err(format!(
                            "Fehler: unbekannte `aktion: {andere}` (`ersetzen`, `einfuegen`, `volltext`)."
                        ))
                    }
                };
                // Like the rest of [`Klasse::Stunde`]: the switch of the bridge does not count here.
                let mut w = self.w.clone();
                w.klick = true;
                w.datei_bearbeiten(&ziel, &aktion, s("zusammenfassung"))
            }
            "datei_oeffnen" => {
                let mut ziel = lern_core::datei_edit::Ziel {
                    datei_vault: s("vault").map(str::to_string),
                    kennung: s("datei").map(str::to_string),
                    pfad: s("pfad").map(str::to_string),
                };
                self.ergaenze_offene_datei(&mut ziel);
                self.w.datei_oeffnen(&ziel)
            }
            "pdf_seiten" => {
                let von = e["von"]
                    .as_u64()
                    .and_then(|n| u32::try_from(n).ok())
                    .ok_or("Fehler: `von` fehlt oder ist keine Seitenzahl.")?;
                let bis = e["bis"]
                    .as_u64()
                    .and_then(|n| u32::try_from(n).ok())
                    .ok_or("Fehler: `bis` fehlt oder ist keine Seitenzahl.")?;
                let zeige_pdf = !(self.runde.ohne_buehne || self.runde.kein_zeige_pdf);
                let quelle = s("quelle").ok_or("Fehler: `quelle` fehlt.")?;
                self.nicht_fremd(quelle)?;
                self.w
                    .pdf_seiten(quelle, von, bis, e["eskalation"].as_bool(), zeige_pdf)
            }
            "verlauf" => self.verlauf(e),
            "was_ist_dran" => self.was_ist_dran(e),
            "bauanleitung" => self.bauanleitung(e),
            "notiz_vorschlaege" => self.notiz_vorschlaege(e),
            "schreib_marken" => schreiben::ansicht::marken(
                self.w.vault(),
                &id_arg(e)?,
                e["ss"].as_bool() == Some(true),
            )
            .and_then(|v| pretty(&v)),
            "schreib_auftrag" => {
                schreiben::ansicht::auftrag(self.w.vault(), &id_arg(e)?).and_then(|v| pretty(&v))
            }
            "plot_spec_schreiben" => {
                let projekt_pfad = s("projekt_pfad").ok_or("Fehler: `projekt_pfad` fehlt.")?;
                let name = s("name").ok_or("Fehler: `name` fehlt.")?;
                let spec = e
                    .get("spec")
                    .ok_or("Fehler: `spec` fehlt (JSON-Objekt für `PlotSpec`).")?;
                let ausfuehren = e["ausfuehren"].as_bool().unwrap_or(true);
                // Like the rest of [`Klasse::Stunde`]: the switch of the bridge does not count here.
                let mut w = self.w.clone();
                w.klick = true;
                w.plot_spec_schreiben(projekt_pfad, name, spec, ausfuehren)
            }
            "plot_ergebnis_lesen" => {
                let projekt_pfad = s("projekt_pfad").ok_or("Fehler: `projekt_pfad` fehlt.")?;
                let name = s("name").ok_or("Fehler: `name` fehlt.")?;
                self.w.plot_ergebnis_lesen(projekt_pfad, name)
            }
            "karte_zeigen" => self.karte_zeigen(e),
            "notiz_vorschlagen" => self.notiz_vorschlagen(e),
            "notiz_kommentieren" => self.notiz_kommentieren(e),
            "eingang_vorschlag" => self.eingang_vorschlag(e),
            "entwurf_schreiben" => self.entwurf_schreiben(e),
            "brett_lesen" => self.w.brett_lesen(e),
            "brett_finden" => self
                .w
                .brett_finden(s("text").ok_or("Fehler: `text` fehlt.")?),
            "kachel_vorlagen" => self.w.kachel_vorlagen(e),
            "vergessen" => self.w.vergessen(e),
            "erklaer_vorlagen" => self.w.erklaer_vorlagen(e),
            "uebung_teilaufgaben" => self.w.uebung_teilaufgaben(e),
            "rechnen" => self.w.rechnen(e),
            "brett_lege"
            | "brett_block"
            | "kachel_hole"
            | "kachel_zeigen"
            | "kachel_bauen"
            | "kachel_auftrag"
            | "schritt_einfuegen"
            | "whiteboard_umbenennen"
            | "frage_stellen"
            | "frage_offen"
            | "frage_bewerten"
            | "einstieg_festhalten"
            | "abschluss_festhalten"
            | "abschluss_vorschlagen"
            | "erklaer_bauen"
            | "drehbuch_schreiben"
            | "erklaer_befehl"
            | "pdf_notiz"
            | "tutor_beobachtung"
            | "vorlesung_heute"
            | "marker_erledigen"
            | "vorlesung_karte"
            | "anleitung_aendern"
            | "anleitung_zurueck"
            | "cortex_lernregel_speichern"
            | "cortex_lernregel_entfernen"
            | "cortex_onboarding_speichern"
            | "cortex_auffrischen"
            | "beleg_melden"
            | "tutor_beleg_zurueck"
            | "aufgabe_stellen"
            | "hinweis_geben"
            | "schritt_vorrechnen"
            | "loesung_zeigen"
            | "blatt_stand"
            | "uebung_starten"
            | "ansatz_bewerten"
            | "loesungsblatt_schreiben"
            | "zeile_angesagt"
            | "uebung_hilfe"
            | "uebung_theorie"
            | "uebung_zeitdruck"
            | "uebung_rechenfehler"
            | "uebung_erklaeren"
            | "loesungsblatt_hinweis"
            | "kette_bewerten"
            | "nachuebung_bewerten"
            | "lektion_starten"
            | "tutor_sitzung_eintragen"
            | "zettel_eintrag"
            | "zettel_aendern"
            | "zettel_abhaken"
            | "zettel_zeigen"
            | "wichtigkeit_setzen"
            | "karte_anlegen"
            | "variante_anlegen"
            | "todo_anlegen"
            | "plan_vorschlagen"
            | "aufsparen_vorschlagen"
            | "zuruecksetzen_vorschlagen" => self.stunde(name, e),
            _ => Err(ZU.to_string()),
        }
    }
}

fn spalte(e: &Value) -> ToolResult<Option<Spalte>> {
    match e["spalte"].as_str() {
        None => Ok(None),
        Some("links") => Ok(Some(Spalte::Links)),
        Some("rechts") => Ok(Some(Spalte::Rechts)),
        Some(_) => Err("Fehler: `spalte` ist `links` oder `rechts`.".into()),
    }
}

fn markdown_zu_html(text: &str) -> String {
    use pulldown_cmark::{html, Event, Options, Parser};

    let ereignisse = Parser::new_ext(
        text,
        Options::ENABLE_MATH | Options::ENABLE_TABLES | Options::ENABLE_STRIKETHROUGH,
    )
    .map(|event| match event {
        Event::InlineMath(formel) => Event::Text(format!("${formel}$").into()),
        Event::DisplayMath(formel) => Event::Text(format!("$${formel}$$").into()),
        Event::Html(text) | Event::InlineHtml(text) => Event::Text(text),
        event => event,
    });
    let mut seite = String::new();
    html::push_html(&mut seite, ereignisse);
    seite
}

/// On the stage and the board a field in the wrong place shows the wrong thing without a word
/// (`zeige_pdf{bereich}`: a page without a frame), so there it is refused and the right one named.
pub(crate) fn fremde_felder(name: &str, schema: &Value, e: &Value) -> ToolResult<()> {
    if !(name.starts_with("zeige_") || name.starts_with("brett_")) {
        return Ok(());
    }
    let felder = schema["properties"]
        .as_object()
        .cloned()
        .unwrap_or_default();
    let Some(fremd) = e
        .as_object()
        .into_iter()
        .flatten()
        .map(|(k, _)| k)
        // The block's own fields outside it go into it (`block::richte_aufruf`, 0.8, S5).
        .find(|k| {
            !felder.contains_key(*k)
                && !(name == "brett_block"
                    && lern_core::bretter::block::BLOCK_FELDER.contains(&k.as_str()))
        })
    else {
        return Ok(());
    };
    let alle: Vec<String> = felder.keys().map(|k| format!("`{k}`")).collect();
    let innen = felder
        .iter()
        .find(|(_, v)| v["properties"].get(fremd).is_some())
        .map(|(k, _)| format!(" Gemeint ist wohl `{k}.{fremd}`."))
        .unwrap_or_default();
    Err(format!(
        "Fehler: `{name}` kennt `{fremd}` nicht, nur {}.{innen}",
        alle.join(", ")
    ))
}

/// What a line of the trail says about the target, in a few words.
fn ziel_von(e: &Value) -> Option<String> {
    [
        "id", "aufgabe", "pfad", "quelle", "key", "url", "notiz", "text", "titel", "objekt",
        "bezug", "fach", "tag", "von", "art",
    ]
    .iter()
    .find_map(|k| e[*k].as_str())
    .map(str::to_string)
}

/// Fail-closed hard mute during an active written mock exam: blocks both active exams and
/// unreadable session logs so a broken `sitzungen/` directory cannot bypass the lock.
pub(crate) fn pruefe_nicht_stumm(vault: &Vault) -> ToolResult<()> {
    match lern_core::probepruefung::aktive_schriftliche_pruefung(vault) {
        Ok(None) => Ok(()),
        Ok(Some(_)) => Err(
            "Prüfungsmodus aktiv: Der Tutor ist während einer laufenden schriftlichen Probeprüfung \
             stummgeschaltet. Gib die Prüfung ab, um wieder Hilfe zu erhalten."
                .into(),
        ),
        Err(e) => Err(format!(
            "Fehler: Prüfungsstatus konnte nicht gelesen werden ({e}). \
             Werkzeuge bleiben sicherheitshalber gesperrt."
        )),
    }
}

impl Werkzeugkasten for TutorKasten {
    fn werkzeuge(&self) -> Vec<WerkzeugDef> {
        self.werkzeuge.iter().map(|w| w.def()).collect()
    }

    fn ausfuehren(&mut self, a: &WerkzeugAufruf) -> Ergebnis {
        let gegeben = self.werkzeuge.iter().find(|w| w.name == a.name).copied();
        let vorher = self.vorhaben.len();
        let mut kacheln = 0;
        let ergebnis = pruefe_nicht_stumm(self.w.vault()).and_then(|()| match gegeben {
            // What a small model wrote as broken JSON arrives as plain text.
            Some(_) if a.eingabe.is_string() => Err(
                "Fehler: Die Eingabe ist kein gültiges JSON-Objekt. Ruf das Werkzeug noch einmal mit gültigem JSON auf."
                    .into(),
            ),
            Some(w) => self
                .pruefe_such_budget(&a.name)
                .and_then(|()| fremde_felder(&a.name, &w.def().schema, &a.eingabe))
                .and_then(|()| self.pruefe_formel_gate(&a.name, &a.eingabe))
                .and_then(|()| self.art_des_auftrags(&a.name, &a.eingabe))
                .and_then(|()| self.begleitet(a))
                .and_then(|(eingabe, neu)| {
                    kacheln = neu;
                    self.fuehre_aus(&a.name, &eingabe)
                }),
            None if a.name == "zeige_pdf" && self.runde.kein_zeige_pdf => Err(
                "Fehler: Auf dem aktiven Whiteboard darf `zeige_pdf` nicht ungefragt die Bühne wechseln. \
                 Lies PDF-Inhalte bei Bedarf still mit `datei_lesen` oder nutze die Kachel-Inhalte im Kontext."
                    .into(),
            ),
            None => Err(ZU.to_string()),
        });
        let trocken = a.eingabe["trocken"].as_bool() == Some(true);
        let neu = a.eingabe["elemente"]
            .as_array()
            .is_some_and(|l| !l.is_empty());
        if a.name == "brett_block" && neu && ergebnis.is_ok() && !trocken {
            self.runde.art = None;
            self.runde.genauigkeit = None;
        }
        if ergebnis.is_ok() && !trocken {
            self.runde.kacheln += kacheln;
        }
        if ergebnis.is_ok() && ist_such_werkzeug(&a.name) {
            self.runde.suche_aufrufe += 1;
        }
        if let Ok(t) = &ergebnis {
            let v: Value = serde_json::from_str(t).unwrap_or_default();
            if let (true, Some(id)) = (v["neu"] == true, v["brett"].as_str()) {
                self.runde.angelegt.push(id.to_string());
            }
        }
        let wie = match (&ergebnis, gegeben.map(|w| w.klasse)) {
            (Err(_), _) => "abgelehnt",
            (Ok(_), Some(Klasse::Vorschlagen)) => "vorgemerkt",
            (Ok(_), Some(Klasse::Anmerken)) if trocken => "geprueft",
            // Written already, with its own line of the bridge (`mcp_schreiben`, client `tutor`).
            (Ok(_), Some(Klasse::Anmerken)) => "angemerkt",
            (Ok(_), Some(Klasse::Stunde)) if trocken => "geprueft",
            // Like `angemerkt`: written already, with its own line of the bridge.
            (Ok(_), Some(Klasse::Stunde)) => "geschrieben",
            (Ok(_), Some(Klasse::Zeigen)) => "gezeigt",
            (Ok(_), _) => "gelesen",
        };
        // Without its line the action did not happen, as with every write of the bridge.
        let ziel = ziel_von(&a.eingabe);
        let grund = ergebnis.as_ref().err().map(String::as_str);
        if let Err(e) =
            bruecke::tutor_spur_mit(self.w.vault(), &a.name, wie, ziel.as_deref(), grund)
        {
            self.vorhaben.truncate(vorher);
            return Ergebnis::nein(format!("Fehler (Spur): {e}"));
        }
        match ergebnis {
            Ok(t) => Ergebnis::gut(t),
            Err(t) => Ergebnis::nein(t),
        }
    }
}

#[cfg(test)]
mod tests;
