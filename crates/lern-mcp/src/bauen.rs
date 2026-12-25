//! Building content over MCP: the rules of every kind of content, and the checks that report
//! each finding with file, line, rule and an example. `schreiben` is the way into the vault;
//! everything here decides whether a text may go there.

use std::path::{Path, PathBuf};

use lern_core::applets::token_in;
use lern_core::bruecke::{self, MAX_CODE, MAX_META, MAX_TEXT};
use lern_core::frontmatter::Document;
use lern_core::lektion::{self, AppletMeta, Schwere};
use lern_core::objekte::{self, Typ};
use lern_core::{altpruefung, felder, frontmatter, kiprobe, lesen, Id};
use serde_json::{json, Value};
use serde_yaml::Value as Yaml;

use crate::abfragen::relativ;
use crate::regeln::{self, Meldung, Regel};
use crate::werkzeuge::{pretty, ToolResult, Werkzeuge};

/// What is being built; decides folder, tool names and the extra rules.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Art {
    Fach,
    Thema,
    Lernpfad,
    Aufgabe,
    Pruefung,
    /// A generated exam: same file type and tools as `Pruefung`, its own rules and guide.
    KiProbe,
    Karte,
    Notiz,
    Knoten,
    Bild,
    Applet,
    Leseplan,
}

impl Art {
    pub const ALLE: [Art; 12] = [
        Art::Fach,
        Art::Thema,
        Art::Lernpfad,
        Art::Aufgabe,
        Art::Pruefung,
        Art::KiProbe,
        Art::Karte,
        Art::Notiz,
        Art::Knoten,
        Art::Bild,
        Art::Applet,
        Art::Leseplan,
    ];

    pub fn parse(s: &str) -> ToolResult<Art> {
        let s = s.trim();
        Art::ALLE
            .into_iter()
            .find(|a| a.name() == s)
            .ok_or_else(|| {
                let namen: Vec<&str> = Art::ALLE.iter().map(|a| a.name()).collect();
                format!(
                    "Fehler: art `{s}` gibt es nicht, erlaubt: {}.",
                    namen.join(", ")
                )
            })
    }

    pub fn name(self) -> &'static str {
        match self {
            Art::Fach => "fach",
            Art::Thema => "thema",
            Art::Lernpfad => "lernpfad",
            Art::Aufgabe => "aufgabe",
            Art::Pruefung => "pruefung",
            Art::KiProbe => "ki_probe",
            Art::Karte => "karte",
            Art::Notiz => "notiz",
            Art::Knoten => "knoten",
            Art::Bild => "bild",
            Art::Applet => "applet",
            Art::Leseplan => "leseplan",
        }
    }

    /// Subfolder of `eingang/` for this kind, where it has one.
    pub fn ordner(self) -> Option<&'static str> {
        match self {
            Art::Lernpfad | Art::Aufgabe => Some("lektionen"),
            Art::Pruefung | Art::KiProbe => Some("pruefungen"),
            Art::Applet => Some("applets"),
            Art::Knoten => Some("knoten"),
            _ => None,
        }
    }

    /// Subfolder of the subject folder for kinds that live there.
    pub fn fach_unterordner(self) -> Option<&'static str> {
        match self {
            Art::Thema => Some("themen"),
            Art::Lernpfad | Art::Aufgabe => Some("lektionen"),
            Art::Pruefung | Art::KiProbe => Some("pruefungen"),
            Art::Karte => Some("karten"),
            _ => None,
        }
    }

    /// The tool that writes this kind to its place in the vault.
    pub fn schreib_werkzeug(self) -> &'static str {
        match self {
            Art::Fach => "fach_schreiben",
            Art::Thema => "thema_schreiben",
            Art::Lernpfad => "lektion_schreiben",
            Art::Aufgabe => "aufgabe_schreiben",
            Art::Pruefung | Art::KiProbe => "pruefung_schreiben",
            Art::Karte => "karte_schreiben",
            Art::Notiz => "notiz_schreiben",
            Art::Knoten => "knoten_vorschlagen",
            Art::Bild => "bild_schreiben",
            Art::Applet => "applet_schreiben",
            Art::Leseplan => "leseplan_schreiben",
        }
    }

    /// The tool that stores this kind as a draft in the inbox, where there is one.
    pub fn entwurf_werkzeug(self) -> Option<&'static str> {
        match self {
            Art::Lernpfad => Some("lektion_entwurf"),
            Art::Aufgabe => Some("aufgabe_entwurf"),
            Art::Pruefung | Art::KiProbe => Some("pruefung_entwurf"),
            Art::Applet => Some("applet_entwurf"),
            _ => None,
        }
    }

    /// How to check without storing: every write tool with `trocken`, some have a tool of their own.
    pub fn pruef_werkzeug(self) -> &'static str {
        match self {
            Art::Lernpfad | Art::Aufgabe => "lektion_pruefen",
            Art::Pruefung | Art::KiProbe => "pruefung_pruefen",
            Art::Applet => "applet_pruefen",
            other => other.schreib_werkzeug(),
        }
    }

    pub(crate) fn typ(self) -> &'static str {
        match self {
            Art::Fach => "fach",
            Art::Thema => "thema",
            Art::Lernpfad | Art::Aufgabe => "lektion",
            Art::Pruefung | Art::KiProbe => "pruefung",
            Art::Karte => "karte",
            Art::Notiz => "notiz",
            Art::Knoten => "knoten",
            Art::Bild => "bild",
            Art::Applet => "applet",
            Art::Leseplan => lern_core::leseplan::TYP,
        }
    }
}

/// How a check looks at a text.
#[derive(Debug, Clone, Copy)]
pub(crate) enum Modus<'a> {
    /// A file that is already in the vault: only what the format demands.
    Bestand,
    /// A text coming in over the bridge; `alt` is the version it would replace.
    Eingehend { alt: Option<&'a Document> },
}

impl Modus<'_> {
    fn eingehend(self) -> bool {
        matches!(self, Modus::Eingehend { .. })
    }
}

/// Where the text of a check comes from; `datei` is what findings name.
pub(crate) const OHNE_DATEI: &str = "<text>";

/// LF line ends, no BOM, a final newline: the form FORMAT.md asks for (rule 10).
pub(crate) fn normalisiere(text: &str, max: usize, was: &str) -> ToolResult<String> {
    if text.contains('\0') {
        return Err(format!("Fehler: {was} enthält ein NUL-Zeichen."));
    }
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let mut t = text.replace("\r\n", "\n").replace('\r', "\n");
    if t.trim().is_empty() {
        return Err(format!("Fehler: {was} ist leer."));
    }
    if !t.ends_with('\n') {
        t.push('\n');
    }
    // After normalising: the limit is for what lands in the file.
    if t.len() > max {
        return Err(format!("Fehler: {was} ist größer als {} KiB.", max / 1024));
    }
    Ok(t)
}

pub(crate) use lern_core::felder::kopf_zeile;

/// The finding that stops a write before anything happens.
pub(crate) fn abgelehnt(art: Art, meldung: Meldung) -> String {
    let v = json!({
        "gespeichert": false,
        "bereit": false,
        "befunde": [meldung.json()],
        "naechster_schritt": format!(
            "Nichts wurde gespeichert. Nach dem Beispiel korrigieren und erneut an `{}` schicken. Die Regeln liefert `bauanleitung` mit art {}.",
            art.schreib_werkzeug(),
            art.name()
        ),
    });
    serde_json::to_string_pretty(&v).unwrap_or(meldung.text)
}

pub(crate) fn kopf_regel(art: Art) -> Regel {
    match art {
        Art::Pruefung | Art::KiProbe => regeln::PRUEFUNG_KOPF,
        Art::Fach => regeln::FACH,
        Art::Thema => regeln::THEMA,
        Art::Karte => regeln::KARTE,
        Art::Notiz => regeln::NOTIZ,
        Art::Knoten => regeln::KNOTEN,
        Art::Leseplan => regeln::LESEPLAN,
        _ => regeln::FRONTMATTER,
    }
}

/// The ID in `s`, if `s` is exactly how that ID prints.
pub(crate) fn kanonische_id(s: &str) -> Option<Id> {
    s.parse::<Id>().ok().filter(|id| id.to_string() == s)
}

/// Makes sure the text carries an `id`; without one a fresh ULID is inserted as line 2.
pub(crate) fn mit_id(text: &str, art: Art) -> Result<(String, Id), String> {
    let doc = frontmatter::parse(text).map_err(|e| {
        abgelehnt(
            art,
            Meldung::fehler(
                OHNE_DATEI,
                Some(1),
                format!("Frontmatter ist ungültig: {e}"),
                kopf_regel(art),
            ),
        )
    })?;
    if !text.starts_with("---\n") {
        return Err(abgelehnt(
            art,
            Meldung::fehler(
                OHNE_DATEI,
                Some(1),
                "Frontmatter fehlt (`---` in der ersten Zeile)",
                kopf_regel(art),
            ),
        ));
    }
    match doc.get_str("typ") {
        Some(t) if t == art.typ() => {}
        t => {
            return Err(abgelehnt(
                art,
                Meldung::fehler(
                    OHNE_DATEI,
                    kopf_zeile(text, "typ").or(Some(1)),
                    format!(
                        "`typ` ist {}, erwartet `{}`",
                        t.map(|t| format!("`{t}`"))
                            .unwrap_or_else(|| "nicht gesetzt".into()),
                        art.typ()
                    ),
                    kopf_regel(art),
                ),
            ))
        }
    }
    match doc.meta.get("id") {
        None => {
            let id = Id::new();
            Ok((format!("---\nid: {id}\n{}", &text[4..]), id))
        }
        // Exactly as the ID prints: the search index keeps the raw text, a `01jc…` would never be
        // found again and could stand beside the real `01JC…`.
        Some(v) => match v.as_str().and_then(kanonische_id) {
            Some(id) => Ok((text.to_string(), id)),
            None => Err(abgelehnt(
                art,
                Meldung::fehler(
                    OHNE_DATEI,
                    kopf_zeile(text, "id"),
                    "`id` ist keine gültige ULID in der üblichen Form (26 Zeichen, Großbuchstaben, keine Leerzeichen); lass `id` weg, dann vergibt der Server eine",
                    kopf_regel(art),
                ),
            )),
        },
    }
}

/// `<vault>/<teile…>` as a real folder inside the vault, created if missing. Each level is
/// refused if it is a symlink, so nothing can ever land somewhere else.
pub(crate) fn echter_ordner(vault: &lern_core::Vault, teile: &[&str]) -> ToolResult<PathBuf> {
    let root = vault
        .root()
        .canonicalize()
        .map_err(|e| format!("Fehler: Vault nicht lesbar: {e}"))?;
    let mut pfad = vault.root().to_path_buf();
    let mut eltern = root.clone();
    for teil in teile {
        pfad.push(teil);
        match std::fs::symlink_metadata(&pfad) {
            Ok(m) if m.file_type().is_symlink() => {
                return Err(format!(
                    "Fehler: {} ist ein symbolischer Link.",
                    pfad.display()
                ))
            }
            Ok(m) if !m.is_dir() => {
                return Err(format!("Fehler: {} ist kein Ordner.", pfad.display()))
            }
            Ok(_) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => std::fs::create_dir(&pfad)
                .map_err(|e| format!("Fehler: {}: {e}", pfad.display()))?,
            Err(e) => return Err(format!("Fehler: {}: {e}", pfad.display())),
        }
        let echt = pfad
            .canonicalize()
            .map_err(|e| format!("Fehler: {}: {e}", pfad.display()))?;
        if echt.parent() != Some(eltern.as_path()) {
            return Err(format!("Fehler: {} liegt nicht im Vault.", pfad.display()));
        }
        eltern = echt;
    }
    Ok(eltern)
}

/// Counts and the next step, the same shape for every check and write. `kopf["ablage"]` says
/// where a write went: `eingang` (a draft) or `vault` (active at once); a plain check has none.
pub(crate) fn bericht(art: Art, mut kopf: Value, mut meldungen: Vec<Meldung>) -> Value {
    meldungen.sort_by_key(|m| (m.datei.clone(), m.zeile.unwrap_or(0)));
    let fehler = meldungen
        .iter()
        .filter(|m| m.schwere == Schwere::Fehler)
        .count();
    let warnungen = meldungen.len() - fehler;
    kopf["fehler"] = json!(fehler);
    kopf["warnungen"] = json!(warnungen);
    kopf["bereit"] = json!(fehler == 0);
    kopf["befunde"] = json!(meldungen.iter().map(Meldung::json).collect::<Vec<_>>());
    let gespeichert = kopf["gespeichert"] == json!(true);
    let ablage = kopf["ablage"].as_str().unwrap_or_default().to_string();
    let werkzeug = match ablage.as_str() {
        "eingang" => art.entwurf_werkzeug().unwrap_or(art.schreib_werkzeug()),
        _ => art.schreib_werkzeug(),
    };
    kopf["naechster_schritt"] = json!(match (fehler, gespeichert, ablage.as_str()) {
        (0, true, "eingang") => "Fertig. Der Entwurf liegt im Eingang und wird erst aktiv, wenn der Nutzer ihn bestätigt.".to_string(),
        (0, true, _) => "Fertig. Die Datei liegt an ihrem Platz im Vault, die App zeigt sie sofort. Sag dem Nutzer, was neu ist.".to_string(),
        (0, false, "") => format!("Keine Fehler. Zum Speichern `{werkzeug}` aufrufen."),
        (0, false, _) => format!("Trockenlauf ohne Fehler, nichts gespeichert. Zum Speichern `{werkzeug}` ohne `trocken` aufrufen."),
        (_, _, "") => format!(
            "Jeden Befund nach Regel und Beispiel beheben und erneut mit `{}` prüfen.",
            art.pruef_werkzeug()
        ),
        (_, _, _) => format!(
            "Nichts wurde gespeichert. Jeden Befund mit `schwere: fehler` nach Regel und Beispiel beheben und alles erneut an `{werkzeug}` schicken."
        ),
    });
    kopf
}

impl Werkzeuge {
    /// Folder the confirmed object will live in, if the subject is known.
    pub(crate) fn ziel_ordner(&self, art: Art, fach: Option<&str>) -> Option<String> {
        let unter = art.fach_unterordner()?;
        let fach = self.fach(fach?).ok()?;
        Some(format!("{}/{unter}/", relativ(&self.vault, &fach.ordner)))
    }

    /// Core lesson check plus the rules that only matter for drafts and roles.
    /// `datei` is the vault path of the text, or `<text>` for a check without a file.
    pub(crate) fn lektion_meldungen(
        &self,
        text: &str,
        datei: &str,
        art: Option<Art>,
        modus: Modus,
    ) -> Vec<Meldung> {
        let mut m: Vec<Meldung> = lektion::pruefe_text(Some(&self.vault), text)
            .iter()
            .map(|b| Meldung::aus_lektion(datei, b))
            .collect();
        let Ok(doc) = frontmatter::parse(text) else {
            return m;
        };
        if datei == OHNE_DATEI && !doc.meta.contains_key("id") {
            // A text that is only checked gets its id when it is stored as a draft.
            m.retain(|x| x.text != "`id` fehlt");
        }
        let z = |k: &str| kopf_zeile(text, k);
        if datei != OHNE_DATEI {
            if let Some(id) = doc.id() {
                let name = datei.rsplit(['/', '\\']).next().unwrap_or(datei);
                if !name.starts_with(&format!("{id}-")) {
                    m.push(Meldung::fehler(
                        datei,
                        z("id"),
                        format!("Dateiname muss mit `{id}-` beginnen, sonst findet die App die Lektion nicht"),
                        regeln::DATEINAME,
                    ));
                }
            }
        }
        let rolle = doc
            .get_str("rolle")
            .map(str::trim)
            .filter(|r| !r.is_empty());
        match (rolle, doc.meta.get("rolle")) {
            (Some("uebung" | "altaufgabe"), _) => {
                if art == Some(Art::Lernpfad) {
                    m.push(Meldung::fehler(
                        datei,
                        z("rolle"),
                        "Ein Lernpfad hat keine `rolle`; Aufgaben gehen über `aufgabe_schreiben` oder `aufgabe_entwurf`",
                        regeln::ROLLE,
                    ));
                }
            }
            (Some(r), _) => m.push(Meldung::fehler(
                datei,
                z("rolle"),
                format!("`rolle` ist `{r}`, erlaubt sind `uebung` und `altaufgabe`"),
                regeln::ROLLE,
            )),
            (None, Some(v)) if !v.is_null() && !v.as_str().is_some_and(|s| s.trim().is_empty()) => {
                m.push(Meldung::fehler(
                    datei,
                    z("rolle"),
                    "`rolle` muss Text sein",
                    regeln::ROLLE,
                ))
            }
            (None, _) => {
                if art == Some(Art::Aufgabe) {
                    m.push(Meldung::fehler(
                        datei,
                        Some(1),
                        "Eine Aufgabe braucht `rolle: uebung` oder `rolle: altaufgabe`",
                        regeln::ROLLE,
                    ));
                }
            }
        }
        eigentum_meldungen(&doc, text, datei, modus, &mut m);
        if modus.eingehend() {
            match doc.get_str("ki") {
                Some("ungeprueft") => {}
                Some("geprueft") => m.push(Meldung::fehler(
                    datei,
                    z("ki"),
                    "`ki: geprueft` setzt nur der Nutzer, nachdem er die Lektion durchgesehen hat; was über die Brücke kommt, ist `ungeprueft`, auch eine Änderung",
                    regeln::KI,
                )),
                _ => m.push(Meldung::fehler(
                    datei,
                    z("ki").or(Some(1)),
                    "Was eine KI schreibt, trägt `ki: ungeprueft`",
                    regeln::KI,
                )),
            }
            if art.is_some() && doc.meta.get("thema").is_none() {
                m.push(Meldung::warnung(
                    datei,
                    Some(1),
                    "Ohne `thema` zeigt die App die Lektion bei keinem Thema an",
                    regeln::FRONTMATTER,
                ));
            }
        }
        m
    }

    /// Exam check in German, with lines: the core parser stops at the first problem and
    /// speaks English, so the rules of FORMAT.md are checked here one by one, and the
    /// core parser runs last as the final word.
    pub(crate) fn pruefung_meldungen(&self, text: &str, datei: &str, modus: Modus) -> Vec<Meldung> {
        let mut m = Vec::new();
        let kopf = regeln::PRUEFUNG_KOPF;
        let teil = regeln::PRUEFUNG_TEIL;
        let doc = match frontmatter::parse(text) {
            Ok(d) if text.starts_with("---") => d,
            Ok(_) => {
                m.push(Meldung::fehler(
                    datei,
                    Some(1),
                    "Frontmatter fehlt (`---` in der ersten Zeile)",
                    kopf,
                ));
                return m;
            }
            Err(e) => {
                m.push(Meldung::fehler(
                    datei,
                    Some(1),
                    format!("Frontmatter ist ungültig: {e}"),
                    kopf,
                ));
                return m;
            }
        };
        let z = |k: &str| kopf_zeile(text, k).or(Some(1));
        let meta = &doc.meta;
        // A text that is only checked gets its id when it is stored as a draft.
        let ohne_id = datei == OHNE_DATEI && !meta.contains_key("id");
        let (unberuehrt, fehler): (Vec<_>, Vec<_>) =
            felder::pruefungskopf_pruefen(&self.vault, &doc, text)
                .into_iter()
                .filter(|f| !(f.feld == "id" && ohne_id))
                .partition(|f| f.feld == "unberuehrt");
        feld_meldungen(fehler, &doc, datei, modus, kopf, &mut m);
        let r = regeln::PRUEFUNG_UNBERUEHRT;
        feld_meldungen(unberuehrt, &doc, datei, modus, r, &mut m);
        let ki_probe = meta.get("art").and_then(Yaml::as_str) == Some("ki_probe");
        if !ki_probe && meta.get("datum").is_none_or(Yaml::is_null) {
            m.push(Meldung::warnung(
                datei,
                Some(1),
                "Ohne `datum` steht die Prüfung in Listen und Heatmap zuletzt",
                kopf,
            ));
        }
        if ki_probe {
            // The same check as the button in the app, so both ways end in one place. What comes
            // in may not claim `ki: geprueft`; a file the learner confirmed stays as it is.
            for text in kiprobe::pruefe(&doc, modus.eingehend()) {
                m.push(Meldung::fehler(datei, Some(1), text, regeln::PRUEFUNG_KI));
            }
        } else if let Modus::Eingehend { alt: Some(a) } = modus {
            // Generated stays generated: otherwise a change would turn it into evidence.
            if a.get_str("art") == Some("ki_probe") {
                m.push(Meldung::fehler(
                    datei,
                    z("art"),
                    "Eine KI-Probeprüfung bleibt `art: ki_probe`, sie wird keine echte Prüfung",
                    regeln::PRUEFUNG_KI,
                ));
            }
        }
        // `pruefungskopf_pruefen` has said it if `max` is no number.
        let max = meta
            .get("max")
            .and_then(Yaml::as_f64)
            .filter(|x| x.is_finite() && *x >= 0.0);
        eigentum_meldungen(&doc, text, datei, modus, &mut m);
        self.teilaufgaben_meldungen(text, datei, meta.get("teilaufgaben"), max, &mut m, teil);

        if !m.iter().any(|x| x.schwere == Schwere::Fehler) {
            let mut doc = doc.clone();
            if ohne_id {
                doc.set("id", Id::new().to_string());
            }
            if let Err(e) = altpruefung::Pruefung::from_document(&doc) {
                m.push(Meldung::fehler(
                    datei,
                    Some(1),
                    format!("Der Kern lehnt die Prüfung ab: {e}"),
                    kopf,
                ));
            }
        }
        m
    }

    #[allow(clippy::too_many_arguments)]
    pub(crate) fn verweis(
        &self,
        id: Id,
        typ: Typ,
        wer: &str,
        datei: &str,
        zeile: Option<usize>,
        schwere: Schwere,
        regel: Regel,
        m: &mut Vec<Meldung>,
    ) {
        match objekte::find(&self.vault, id) {
            Ok(Some(o)) if o.doc.get_str("typ") == Some(typ.as_str()) => {}
            Ok(Some(o)) => m.push(Meldung::neu(
                datei,
                zeile,
                schwere,
                format!(
                    "{wer} verweist auf {id}, das ist aber kein {} (sondern {})",
                    typ.as_str(),
                    o.doc.get_str("typ").unwrap_or("ohne typ")
                ),
                regel,
            )),
            Ok(None) => m.push(Meldung::neu(
                datei,
                zeile,
                schwere,
                format!("{wer} verweist auf {id}, das gibt es im Vault nicht"),
                regel,
            )),
            Err(e) => m.push(Meldung::neu(
                datei,
                zeile,
                schwere,
                format!("{wer}: {id} ist nicht lesbar: {e}"),
                regel,
            )),
        }
    }

    fn teilaufgaben_meldungen(
        &self,
        text: &str,
        datei: &str,
        wert: Option<&Yaml>,
        max: Option<f64>,
        m: &mut Vec<Meldung>,
        regel: Regel,
    ) {
        let start = kopf_zeile(text, "teilaufgaben");
        let liste = match wert {
            None | Some(Yaml::Null) => {
                m.push(Meldung::warnung(
                    datei,
                    Some(1),
                    "Keine `teilaufgaben`: ohne sie gibt es keine Heatmap und keine Probeprüfung",
                    regel,
                ));
                return;
            }
            Some(Yaml::Sequence(l)) => l,
            Some(_) => {
                m.push(Meldung::fehler(
                    datei,
                    start,
                    "`teilaufgaben` muss eine Liste sein",
                    regel,
                ));
                return;
            }
        };
        let zeilen = eintrag_zeilen(text, start);
        let mut nummern = std::collections::BTreeSet::new();
        let mut summe = 0.0;
        for (i, t) in liste.iter().enumerate() {
            let zeile = zeilen.get(i).copied().or(start);
            let Some(map) = t.as_mapping() else {
                m.push(Meldung::fehler(
                    datei,
                    zeile,
                    format!(
                        "{}. Teilaufgabe ist keine Zuordnung `schlüssel: wert`",
                        i + 1
                    ),
                    regel,
                ));
                continue;
            };
            let nr = match map.get("nr") {
                Some(Yaml::String(s)) if !s.trim().is_empty() => s.trim().to_string(),
                Some(Yaml::Number(n)) if n.is_i64() || n.is_u64() => n.to_string(),
                Some(Yaml::Number(n)) => {
                    m.push(Meldung::fehler(
                        datei,
                        zeile,
                        format!("`nr: {n}` ist eine Dezimalzahl, YAML verliert dabei Nullen; als Text schreiben, z. B. `nr: '{n}'`"),
                        regel,
                    ));
                    continue;
                }
                _ => {
                    m.push(Meldung::fehler(
                        datei,
                        zeile,
                        format!("{}. Teilaufgabe ohne `nr`", i + 1),
                        regel,
                    ));
                    continue;
                }
            };
            if !nummern.insert(nr.clone()) {
                m.push(Meldung::fehler(
                    datei,
                    zeile,
                    format!("Teilaufgabe `{nr}` gibt es zweimal; `nr` ist pro Prüfung eindeutig"),
                    regel,
                ));
            }
            match map.get("punkte").and_then(Yaml::as_f64) {
                Some(p) if p.is_finite() && p >= 0.0 => summe += p,
                _ => m.push(Meldung::fehler(
                    datei,
                    zeile,
                    format!("Teilaufgabe `{nr}`: `punkte` fehlt oder ist keine Zahl ≥ 0"),
                    regel,
                )),
            }
            for key in ["typ", "familie", "hauptknoten"] {
                if let Some(v) = map.get(key).filter(|v| !v.is_null()) {
                    if !v.is_string() {
                        m.push(Meldung::fehler(
                            datei,
                            zeile,
                            format!("Teilaufgabe `{nr}`: `{key}` muss Text sein"),
                            regel,
                        ));
                    }
                }
            }
            if let Some(h) = map
                .get("hauptknoten")
                .and_then(Yaml::as_str)
                .map(str::trim)
                .filter(|h| !h.is_empty())
            {
                match h.parse::<Id>() {
                    Ok(id) => self.verweis(
                        id,
                        Typ::Knoten,
                        &format!("Teilaufgabe `{nr}`: `hauptknoten`"),
                        datei,
                        zeile,
                        Schwere::Warnung,
                        regel,
                        m,
                    ),
                    Err(_) => m.push(Meldung::warnung(
                        datei,
                        zeile,
                        format!("Teilaufgabe `{nr}`: `hauptknoten` ist keine Knoten-ID"),
                        regel,
                    )),
                }
            }
            if let Some(Yaml::Sequence(lektionen)) = map.get("lektionen") {
                for l in lektionen {
                    match l.as_str().map(str::trim).map(str::parse::<Id>) {
                        Some(Ok(id)) => self.verweis(
                            id,
                            Typ::Lektion,
                            &format!("Teilaufgabe `{nr}`: `lektionen`"),
                            datei,
                            zeile,
                            Schwere::Warnung,
                            regel,
                            m,
                        ),
                        _ => m.push(Meldung::warnung(
                            datei,
                            zeile,
                            format!("Teilaufgabe `{nr}`: `lektionen` nennt etwas, das keine Lektions-ID ist; IDs liefert `lektionen`"),
                            regel,
                        )),
                    }
                }
            }
            if let Some(a) = map.get("ausschnitt").filter(|v| !v.is_null()) {
                let auf_seite = serde_yaml::from_value::<lern_core::buehne::Bereich>(a.clone())
                    .is_ok_and(|b| b.auf_seite());
                let mit_seite = map
                    .get("link")
                    .and_then(Yaml::as_str)
                    .is_some_and(|l| l.contains("#page="));
                if !auf_seite || !mit_seite {
                    m.push(Meldung::warnung(
                        datei,
                        zeile,
                        format!("Teilaufgabe `{nr}`: `ausschnitt` braucht {{x, y, b, h}} in Anteilen der Seite (0 bis 1) und einen `link` mit `#page=`; so zeigt die Probeprüfung die ganze Seite"),
                        regel,
                    ));
                }
            }
            match map.get("themen") {
                None | Some(Yaml::Null) => {}
                Some(Yaml::Sequence(themen)) => {
                    for th in themen {
                        match th.as_str().map(str::trim) {
                            None => m.push(Meldung::fehler(datei, zeile, format!("Teilaufgabe `{nr}`: `themen` enthält nur Text (Thema-IDs)"), regel)),
                            Some(s) => match s.parse::<Id>() {
                                Ok(id) => self.verweis(id, Typ::Thema, &format!("Teilaufgabe `{nr}`: `themen`"), datei, zeile, Schwere::Warnung, regel, m),
                                Err(_) => m.push(Meldung::warnung(
                                    datei,
                                    zeile,
                                    format!("Teilaufgabe `{nr}`: `{s}` ist keine Thema-ID; IDs liefert `faecher`"),
                                    regel,
                                )),
                            },
                        }
                    }
                }
                Some(_) => m.push(Meldung::fehler(
                    datei,
                    zeile,
                    format!("Teilaufgabe `{nr}`: `themen` muss eine Liste sein"),
                    regel,
                )),
            }
        }
        if let Some(max) = max {
            if !liste.is_empty() && (summe - max).abs() > 1e-9 {
                m.push(Meldung::warnung(
                    datei,
                    kopf_zeile(text, "max"),
                    format!("Die Teilaufgaben ergeben {summe} Punkte, `max` ist {max}"),
                    regeln::PRUEFUNG_KOPF,
                ));
            }
        }
    }

    /// Lesson check for `lektion_pruefen`: inline text, a vault path or an id.
    pub fn lektion_pruefen(
        &self,
        text: Option<&str>,
        pfad: Option<&str>,
        id: Option<&str>,
        art: Option<&str>,
    ) -> ToolResult {
        let art = art
            .map(str::trim)
            .filter(|a| !a.is_empty())
            .map(Art::parse)
            .transpose()?;
        if matches!(art, Some(Art::Pruefung | Art::KiProbe | Art::Applet)) {
            return Err(
                "Fehler: lektion_pruefen prüft Lernpfade und Aufgaben (art lernpfad oder aufgabe)."
                    .into(),
            );
        }
        let bericht_art = art.unwrap_or(Art::Lernpfad);
        match self.quelle(text, pfad, id, Typ::Lektion)? {
            Quelle::Text(t) => {
                let t = normalisiere(&t, MAX_TEXT, "Der Text")?;
                let modus = Modus::Eingehend { alt: None };
                let m = self.lektion_meldungen(&t, OHNE_DATEI, art, modus);
                pretty(&bericht(
                    bericht_art,
                    json!({"datei": OHNE_DATEI, "gespeichert": false}),
                    m,
                ))
            }
            Quelle::Datei(rel, abs) => {
                let id = frontmatter::read(&abs).ok();
                if Self::gesperrt(
                    &self.zurueckgehalten()?,
                    id.as_ref().and_then(|d| d.get_str("id")),
                ) {
                    return Err(crate::werkzeuge::ZURUECK.into());
                }
                let entwurf = rel.starts_with("eingang/");
                let m = if entwurf {
                    let t = lesen::read(&self.vault, &rel).map_err(|e| format!("Fehler: {e}"))?;
                    self.lektion_meldungen(&t.inhalt, &rel, art, Modus::Eingehend { alt: None })
                } else {
                    // A confirmed lesson: the full core check including its place.
                    let mut m: Vec<Meldung> = lektion::pruefe_lektion(Some(&self.vault), &abs)
                        .iter()
                        .map(|b| Meldung::aus_lektion(&rel, b))
                        .collect();
                    let t = lesen::read(&self.vault, &rel).map_err(|e| format!("Fehler: {e}"))?;
                    // Only the role rule; the core already checked the rest.
                    let extra = self.lektion_meldungen(&t.inhalt, OHNE_DATEI, art, Modus::Bestand);
                    m.extend(
                        extra
                            .into_iter()
                            .filter(|x| x.regel == regeln::ROLLE.0)
                            .map(|mut x| {
                                x.datei = rel.clone();
                                x
                            }),
                    );
                    m
                };
                pretty(&bericht(
                    bericht_art,
                    json!({"datei": rel, "gespeichert": entwurf}),
                    m,
                ))
            }
        }
    }

    pub fn pruefung_pruefen(
        &self,
        text: Option<&str>,
        pfad: Option<&str>,
        id: Option<&str>,
    ) -> ToolResult {
        match self.quelle(text, pfad, id, Typ::Pruefung)? {
            Quelle::Text(t) => {
                let t = normalisiere(&t, MAX_TEXT, "Der Text")?;
                let modus = Modus::Eingehend { alt: None };
                let m = self.pruefung_meldungen(&t, OHNE_DATEI, modus);
                pretty(&bericht(
                    Art::Pruefung,
                    json!({"datei": OHNE_DATEI, "gespeichert": false}),
                    m,
                ))
            }
            Quelle::Datei(rel, _) => {
                let t = lesen::read(&self.vault, &rel).map_err(|e| format!("Fehler: {e}"))?;
                let entwurf = rel.starts_with("eingang/");
                let modus = if entwurf {
                    Modus::Eingehend { alt: None }
                } else {
                    Modus::Bestand
                };
                let m = self.pruefung_meldungen(&t.inhalt, &rel, modus);
                pretty(&bericht(
                    Art::Pruefung,
                    json!({"datei": rel, "gespeichert": entwurf}),
                    m,
                ))
            }
        }
    }

    /// Exactly one of text, path or id; a path or id goes through the read checks.
    fn quelle(
        &self,
        text: Option<&str>,
        pfad: Option<&str>,
        id: Option<&str>,
        typ: Typ,
    ) -> ToolResult<Quelle> {
        let leer = |s: Option<&str>| s.map(str::trim).filter(|s| !s.is_empty()).is_none();
        let rel = match (leer(text), leer(pfad), leer(id)) {
            (false, true, true) => return Ok(Quelle::Text(text.unwrap_or_default().to_string())),
            (true, false, true) => {
                let rel = pfad.unwrap_or_default().trim().to_string();
                let abs = lesen::resolve(&self.vault, &rel).map_err(|e| format!("Fehler: {e}"))?;
                relativ(&self.vault, &abs_unter_root(&self.vault, &abs))
            }
            (true, true, false) => {
                let id: Id = id
                    .unwrap_or_default()
                    .trim()
                    .parse()
                    .map_err(|_| "Fehler: id ist keine gültige ID (ULID).".to_string())?;
                let id_text = id.to_string();
                // Drafts count too: the index knows every file, also those in eingang/.
                // Only files of the asked type are candidates.
                let pfade = self.with_index(|idx| idx.paths_of(&id_text))?;
                pfade
                    .into_iter()
                    .find(|p| self.typ_von(p).as_deref() == Some(typ.as_str()))
                    .ok_or_else(|| format!("Fehler: Kein {} mit der ID {id}.", typ.as_str()))?
            }
            _ => return Err("Fehler: Gib genau eines von text, pfad oder id an.".into()),
        };
        // Every tool keeps an exam held back for the mock exam hidden, whatever it checks.
        if self.verdeckt(&rel) {
            return Err(format!(
                "Fehler: {rel} ist `unberuehrt` und bleibt für die Probeprüfung verdeckt."
            ));
        }
        match self.typ_von(&rel) {
            Some(t) if t != typ.as_str() => {
                return Err(format!(
                    "Fehler: {rel} ist kein {}, sondern {t}.",
                    typ.as_str()
                ))
            }
            // Without a readable `typ` the check itself reports the broken frontmatter, but a
            // file in an exam folder is never handed to the lesson check.
            None if typ != Typ::Pruefung && in_pruefungen(&rel) => {
                return Err(format!("Fehler: {rel} liegt bei den Prüfungen."));
            }
            _ => {}
        }
        let abs = lesen::resolve(&self.vault, &rel).map_err(|e| format!("Fehler: {e}"))?;
        Ok(Quelle::Datei(rel, abs))
    }

    /// `typ` from the frontmatter of a vault file, if it can be read.
    fn typ_von(&self, rel: &str) -> Option<String> {
        let abs = lesen::resolve(&self.vault, rel).ok()?;
        frontmatter::read(&abs)
            .ok()?
            .get_str("typ")
            .map(|t| t.trim().to_string())
    }

    /// Inline (`meta` and `code`, nothing is written) or a folder by `key`: the draft in
    /// `eingang/applets/<key>/` unless `entwurf` is false, then `applets/<key>/`.
    pub fn applet_pruefen(
        &self,
        key: Option<&str>,
        entwurf: Option<bool>,
        meta: Option<&Value>,
        code: Option<&str>,
    ) -> ToolResult {
        if let (Some(meta), Some(code)) = (meta, code) {
            let (meta_text, wert) = meta_text(meta)?;
            let key = match key {
                Some(k) => applet_key(k)?,
                None => applet_key(wert.get("key").and_then(Value::as_str).unwrap_or_default())?,
            };
            let code = normalisiere(code, MAX_CODE, "applet.js")?;
            let tmp = tempfile::tempdir().map_err(|e| format!("Fehler: {e}"))?;
            let ordner = tmp.path().join(&key);
            std::fs::create_dir(&ordner).map_err(|e| format!("Fehler: {e}"))?;
            std::fs::write(ordner.join("meta.json"), &meta_text)
                .map_err(|e| format!("Fehler: {e}"))?;
            let m = self.applet_meldungen(&ordner, OHNE_DATEI, &meta_text, Some(&code));
            let kopf = json!({"art": "applet", "key": key, "datei": OHNE_DATEI, "gespeichert": false, "selbsttest": SELBSTTEST});
            return pretty(&bericht(Art::Applet, kopf, m));
        }
        if meta.is_some() || code.is_some() {
            return Err(
                "Fehler: Für eine Prüfung ohne Datei braucht es meta und code zusammen.".into(),
            );
        }
        let key = applet_key(key.unwrap_or_default())?;
        // Read only inside the vault: no level may be a symlink (same rule as for writing).
        let im_eingang = vault_ordner(&self.vault, &[lern_core::eingang::FOLDER, "applets", &key]);
        let im_vault = vault_ordner(&self.vault, &["applets", &key]);
        let ordner = match (entwurf != Some(false), im_eingang, im_vault) {
            (true, Some(e), _) => e,
            (_, _, Some(v)) => v,
            _ => return Err(format!("Fehler: Kein Applet `{key}` im Eingang oder unter applets/ (symbolische Links zählen nicht). `applets_liste` und `eingang_liste` zeigen, was es gibt.")),
        };
        for name in ["meta.json", "applet.js"] {
            let datei = ordner.join(name);
            if std::fs::symlink_metadata(&datei).is_ok() && !echte_datei(&datei) {
                return Err(format!(
                    "Fehler: {}/{name} ist keine normale Datei (symbolische Links werden nicht gelesen).",
                    relativ(&self.vault, &ordner)
                ));
            }
        }
        let rel = relativ(&self.vault, &ordner);
        let meta_text = read_capped(&ordner.join("meta.json"), lern_core::bruecke::MAX_META)?
            .unwrap_or_default();
        let code = read_capped(&ordner.join("applet.js"), MAX_CODE)?;
        let m = self.applet_meldungen(&ordner, &rel, &meta_text, code.as_deref());
        let kopf = json!({
            "art": "applet",
            "key": key,
            "datei": format!("{rel}/"),
            "gespeichert": rel.starts_with("eingang/"),
            "selbsttest": SELBSTTEST,
        });
        pretty(&bericht(Art::Applet, kopf, m))
    }

    pub(crate) fn applet_meldungen(
        &self,
        ordner: &Path,
        rel: &str,
        meta_text: &str,
        code: Option<&str>,
    ) -> Vec<Meldung> {
        let meta_datei = if rel == OHNE_DATEI {
            "meta.json".to_string()
        } else {
            format!("{rel}/meta.json")
        };
        let code_datei = if rel == OHNE_DATEI {
            "applet.js".to_string()
        } else {
            format!("{rel}/applet.js")
        };
        let mut m: Vec<Meldung> = lektion::pruefe_applet(ordner)
            .iter()
            .map(|b| Meldung::aus_applet(&meta_datei, meta_text, b))
            .collect();
        let meta = lektion::lade_applet(ordner).ok();
        // A new version of an applet the vault already has must count up.
        let key = ordner
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default();
        let vorhanden = vault_ordner(&self.vault, &["applets", &key])
            .filter(|o| echte_datei(&o.join("meta.json")));
        let gleich = vorhanden
            .as_ref()
            .is_some_and(|v| ordner.canonicalize().ok() == v.canonicalize().ok());
        if let (Some(neu), Some(vorhanden), false) = (&meta, &vorhanden, gleich) {
            if let Ok(alt) = lektion::lade_applet(vorhanden) {
                if neu.version <= alt.version {
                    m.push(Meldung::fehler(
                        &meta_datei,
                        zeile_mit(meta_text, "\"version\""),
                        format!("Applet `{key}` gibt es schon mit version {}; die neue Fassung braucht eine höhere `version`", alt.version),
                        regeln::APPLET_VERSION,
                    ));
                }
            }
        }
        match code {
            None => m.push(Meldung::fehler(
                &code_datei,
                None,
                "applet.js fehlt",
                regeln::APPLET_CODE,
            )),
            Some(c) => m.extend(code_meldungen(c, &code_datei, meta.as_ref())),
        }
        m
    }
}

enum Quelle {
    Text(String),
    /// Vault-relative path and the canonical absolute one.
    Datei(String, PathBuf),
}

pub(crate) const SELBSTTEST: &str = "Statisch geprüft (meta.json nach FORMAT.md, applet.js auf Kit, Messgrößen und Sandbox-Regeln). Den Laufzeit-Selbsttest (bereit innerhalb von 3 s, nach init und nach jedem Preset ein wert je Messgröße mit der richtigen nr) führt die App aus, sobald das Applet übernommen ist.";

/// `canonicalize` on Windows yields `\\?\C:\…`; strip it against the canonical root so the
/// relative path comes out the same as for paths built from `vault.root()`.
fn abs_unter_root(vault: &lern_core::Vault, abs: &Path) -> PathBuf {
    match vault.root().canonicalize() {
        Ok(root) => match abs.strip_prefix(&root) {
            Ok(rest) => vault.root().join(rest),
            Err(_) => abs.to_path_buf(),
        },
        Err(_) => abs.to_path_buf(),
    }
}

fn in_pruefungen(rel: &str) -> bool {
    rel.split(['/', '\\']).any(|teil| teil == "pruefungen")
}

/// `<vault>/<teile…>` if every level exists as a real folder (no symlink) directly inside
/// the previous one. For reading; `echter_ordner` is the writing twin that creates folders.
pub(crate) fn vault_ordner(vault: &lern_core::Vault, teile: &[&str]) -> Option<PathBuf> {
    let mut echt = vault.root().canonicalize().ok()?;
    let mut pfad = vault.root().to_path_buf();
    for teil in teile {
        pfad.push(teil);
        let m = std::fs::symlink_metadata(&pfad).ok()?;
        if m.file_type().is_symlink() || !m.is_dir() {
            return None;
        }
        let naechst = pfad.canonicalize().ok()?;
        if naechst.parent() != Some(echt.as_path()) {
            return None;
        }
        echt = naechst;
    }
    Some(pfad)
}

/// A regular file, not a symlink to one.
pub(crate) fn echte_datei(pfad: &Path) -> bool {
    std::fs::symlink_metadata(pfad).is_ok_and(|m| m.is_file())
}

pub(crate) fn read_capped(pfad: &Path, max: usize) -> ToolResult<Option<String>> {
    match std::fs::metadata(pfad) {
        Err(_) => Ok(None),
        Ok(m) if m.len() as usize > max => Err(format!(
            "Fehler: {} ist größer als {} KiB.",
            pfad.display(),
            max / 1024
        )),
        Ok(_) => std::fs::read_to_string(pfad)
            .map(Some)
            .map_err(|e| format!("Fehler: {e}")),
    }
}

pub(crate) fn applet_key(key: &str) -> ToolResult<String> {
    let key = key.trim();
    let gueltig = !key.is_empty()
        && key.len() <= bruecke::MAX_APPLET_KEY
        && !bruecke::ist_reserviert(key)
        && key
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-');
    if gueltig {
        Ok(key.to_string())
    } else {
        Err(format!(
            "Fehler: key `{key}` ist ungültig. Regel {}: {}",
            regeln::APPLET_KEY.0,
            regeln::APPLET_KEY.2
        ))
    }
}

/// `meta.json` as FORMAT.md wants it: pretty, two spaces, keys sorted at every level.
pub(crate) fn meta_text(meta: &Value) -> ToolResult<(String, Value)> {
    let wert = match meta {
        Value::String(s) => serde_json::from_str::<Value>(s)
            .map_err(|e| format!("Fehler: meta ist kein gültiges JSON: {e}"))?,
        v => v.clone(),
    };
    if !wert.is_object() {
        return Err(format!(
            "Fehler: meta muss ein JSON-Objekt sein. Regel {}: {}",
            regeln::APPLET_META.0,
            regeln::APPLET_META.2
        ));
    }
    let sortiert = sortiere(&wert);
    let mut text = serde_json::to_string_pretty(&sortiert).map_err(|e| format!("Fehler: {e}"))?;
    text.push('\n');
    if text.len() > MAX_META {
        return Err(format!(
            "Fehler: meta.json ist größer als {} KiB.",
            MAX_META / 1024
        ));
    }
    Ok((text, sortiert))
}

/// Rebuilds objects in key order, whatever map type serde_json was compiled with.
fn sortiere(v: &Value) -> Value {
    match v {
        Value::Object(o) => {
            let mut keys: Vec<&String> = o.keys().collect();
            keys.sort();
            let mut neu = serde_json::Map::new();
            for k in keys {
                neu.insert(k.clone(), sortiere(&o[k]));
            }
            Value::Object(neu)
        }
        Value::Array(a) => Value::Array(a.iter().map(sortiere).collect()),
        x => x.clone(),
    }
}

fn zeile_mit(text: &str, nadel: &str) -> Option<usize> {
    text.lines().position(|z| z.contains(nadel)).map(|i| i + 1)
}

/// Line numbers of the list items below `teilaufgaben:` (same indent as the first item).
fn eintrag_zeilen(text: &str, start: Option<usize>) -> Vec<usize> {
    let Some(start) = start else {
        return Vec::new();
    };
    let mut out = Vec::new();
    let mut einzug = None;
    for (i, z) in text.lines().enumerate().skip(start) {
        if z.trim_end() == "---" {
            break;
        }
        let tief = z.len() - z.trim_start().len();
        if !z.trim().is_empty() && tief == 0 && !z.trim_start().starts_with('-') {
            break;
        }
        if z.trim_start().starts_with("- ") || z.trim() == "-" {
            match einzug {
                None => {
                    einzug = Some(tief);
                    out.push(i + 1);
                }
                Some(e) if e == tief => out.push(i + 1),
                _ => {}
            }
        }
    }
    out
}

/// Findings of a core field rule (`lern_core::felder`). In a change, a field the text leaves as
/// it was is only a warning: an old mistake by hand must not block the change it came with.
pub(crate) fn feld_meldungen(
    fehler: Vec<felder::Feldfehler>,
    doc: &Document,
    datei: &str,
    modus: Modus,
    r: Regel,
    m: &mut Vec<Meldung>,
) {
    for f in fehler {
        let alt = match modus {
            Modus::Eingehend { alt: Some(a) } => a.meta.get(f.feld) == doc.meta.get(f.feld),
            _ => false,
        };
        let schwere = if alt {
            Schwere::Warnung
        } else {
            Schwere::Fehler
        };
        // The core sentence is the same for the app; only the MCP can point to its own tools.
        let satz = match f.feld {
            "fach" => format!("{}; IDs liefert `faecher`", f.satz),
            "applet" => format!("{}; `applets_liste` zeigt alle", f.satz),
            _ => f.satz,
        };
        m.push(Meldung::neu(datei, f.zeile.or(Some(1)), schwere, satz, r));
    }
}

/// Fields that belong to the learner or to an import. Text coming in over the bridge cannot set
/// them, and a change has to carry over what the learner set. Imported files have them rightly,
/// so a file already in the vault only gets its form checked.
pub(crate) fn eigentum_meldungen(
    doc: &Document,
    text: &str,
    datei: &str,
    modus: Modus,
    m: &mut Vec<Meldung>,
) {
    if doc
        .meta
        .get("vorbild")
        .is_some_and(|v| !v.is_null() && !v.is_bool())
    {
        m.push(Meldung::fehler(
            datei,
            kopf_zeile(text, "vorbild"),
            "`vorbild` muss true oder false sein",
            regeln::VORBILD,
        ));
    }
    let Modus::Eingehend { alt } = modus else {
        return;
    };
    let gesetzt = |d: &Document, k: &str| d.meta.get(k).and_then(Yaml::as_bool) == Some(true);
    for (feld, regel, sagt) in [
        (
            "vorbild",
            regeln::VORBILD,
            "markiert der Nutzer an bewährten Inhalten",
        ),
        (
            "unberuehrt",
            regeln::PRUEFUNG_UNBERUEHRT,
            "hält der Nutzer für die Probeprüfung zurück",
        ),
        (
            "bearbeitet",
            regeln::KARTE,
            "setzt die App an einer Karte, die der Nutzer geändert hat",
        ),
    ] {
        let war = alt.is_some_and(|a| gesetzt(a, feld));
        if gesetzt(doc, feld) != war {
            let meldung = if war {
                format!("`{feld}: true` {sagt}; das Feld muss bei einer Änderung bleiben")
            } else {
                format!("`{feld}: true` {sagt}, über die Brücke geht das nicht")
            };
            m.push(Meldung::fehler(
                datei,
                kopf_zeile(text, feld).or(Some(1)),
                meldung,
                regel,
            ));
        }
    }
    // By the key, not its value: the app locks an object as soon as the key is there, also with a
    // number or nothing behind it (`bearbeiten::plane_mit`).
    if doc.meta.contains_key("herkunft") {
        let h = doc.get_str("herkunft").unwrap_or_default();
        let grund = if h.trim().starts_with("lernzentrale:") {
            "`herkunft: lernzentrale:…` gehört nur importierten Dateien; der nächste Import würde die Datei überschreiben"
        } else {
            "`herkunft` setzt nur ein Import, in der App wäre die Datei damit schreibgeschützt"
        };
        m.push(Meldung::fehler(
            datei,
            kopf_zeile(text, "herkunft"),
            grund,
            regeln::HERKUNFT,
        ));
    }
}

/// `prio` and `uni` of a subject are the learner's settings: the bridge neither sets nor changes
/// them, and a whole file sent as a change has to carry them along. Compared as they stand, so a
/// typo in the file is no reason to refuse an unrelated change.
pub(crate) fn fach_eigentum_meldungen(
    doc: &Document,
    text: &str,
    datei: &str,
    modus: Modus,
    m: &mut Vec<Meldung>,
) {
    let Modus::Eingehend { alt } = modus else {
        return;
    };
    for feld in ["prio", "uni"] {
        let war = alt.and_then(|a| a.meta.get(feld));
        if doc.meta.get(feld) == war {
            continue;
        }
        let meldung = if war.is_some() {
            format!("`{feld}` setzt der Nutzer in der App; das Feld muss bei einer Änderung bleiben, wie es ist")
        } else {
            format!("`{feld}` setzt der Nutzer in der App, über die Brücke geht das nicht")
        };
        m.push(Meldung::fehler(
            datei,
            kopf_zeile(text, feld).or(Some(1)),
            meldung,
            regeln::FACH,
        ));
    }
}

fn code_meldungen(code: &str, datei: &str, meta: Option<&AppletMeta>) -> Vec<Meldung> {
    let mut m: Vec<Meldung> = lern_core::applets::pruefe_applet_code(code)
        .into_iter()
        .map(|b| {
            let regel = if b.text.contains("CSP") {
                regeln::APPLET_SANDBOX
            } else {
                regeln::APPLET_CODE
            };
            Meldung::neu(datei, b.zeile, b.schwere, b.text, regel)
        })
        .collect();
    for (nr, wort, was) in lern_core::applets::gesperrt(code) {
        m.push(Meldung::fehler(
            datei,
            Some(nr),
            format!("`{wort}` ({was}) ist im abgeschotteten Applet-Rahmen gesperrt"),
            regeln::APPLET_SANDBOX,
        ));
    }
    let starts: Vec<usize> = code
        .lines()
        .enumerate()
        .filter(|(_, z)| z.contains("Kit.start("))
        .map(|(i, _)| i + 1)
        .collect();
    if starts.len() > 1 {
        m.push(Meldung::fehler(
            datei,
            Some(starts[1]),
            "`Kit.start` darf nur einmal aufgerufen werden",
            regeln::APPLET_CODE,
        ));
    }
    if starts.is_empty() {
        return m;
    }
    if !code.contains("zeichne") {
        m.push(Meldung::warnung(
            datei,
            Some(starts[0]),
            "`Kit.start` ohne `zeichne`: das Applet zeichnet nichts",
            regeln::APPLET_CODE,
        ));
    }
    if let Some(meta) = meta {
        for name in meta.messgroessen.keys() {
            let als_schluessel = code.lines().any(|z| {
                token_in(z, &format!("{name}:"))
                    || token_in(z, &format!("{name} :"))
                    || z.contains(&format!("\"{name}\""))
                    || z.contains(&format!("'{name}'"))
            });
            if !als_schluessel {
                m.push(Meldung::fehler(
                    datei,
                    Some(starts[0]),
                    format!("Messgröße `{name}` aus meta.json hat in `Kit.start({{messgroessen}})` keine Funktion; ohne sie kommt kein `wert`, und Wetten darauf werden nie gewertet"),
                    regeln::APPLET_CODE,
                ));
            }
        }
    }
    m
}

#[cfg(test)]
mod tests;
