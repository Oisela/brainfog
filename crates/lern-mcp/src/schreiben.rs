//! The one way into the vault. Every write tool ends up here, in this order:
//!
//! 1. Is writing released? (`trocken` only checks and needs no release.)
//! 2. Form, size and the rules of `lern pruefe` for the kind of content.
//! 3. An error stops everything: nothing is written, the answer says what is wrong and how it
//!    looks when it is right. There is no half-written state.
//! 4. An existing file is only replaced on an explicit request (`aendern`) that names the state
//!    it wants to replace (`stand`). What belongs to the learner or to an import stays closed.
//! 5. The file is written atomically, the old version is kept, the trail gets a line. Without the
//!    line the write is taken back, and if that fails too, the answer says what stayed behind.
//!
//! All of it under `bruecke::sperre_nehmen`: every stdio client starts a server of its own, so a
//! lock inside the process would not do. The app and Obsidian do not take that lock, so a file is
//! read once more right before it is replaced.
//!
//! The server picks folder and file name; only `bruecke::pfad_erlaubt` places are ever written.

use std::fmt::Display;
use std::path::Path;

use lern_core::atomic::{write_atomic, write_atomic_new};
use lern_core::bruecke::{self, SchreibSperre, SpurNeu};
use lern_core::frontmatter::{self, Document};
use lern_core::lektion::{self, anhang, Schwere};
use lern_core::objekte::{self, Typ};
use lern_core::{felder, gehirn, lesen, leseplan, notizen, ordner, slug, Id};
use serde_json::{json, Value};
use serde_yaml::Value as Yaml;

use crate::bauen::{
    abgelehnt, applet_key, bericht, echte_datei, echter_ordner, eigentum_meldungen,
    fach_eigentum_meldungen, feld_meldungen, kanonische_id, kopf_regel, kopf_zeile, meta_text,
    mit_id, normalisiere, vault_ordner, Art, Modus, OHNE_DATEI, SELBSTTEST,
};
use crate::regeln::{self, Meldung, Regel};
use crate::werkzeuge::{pretty, ToolResult, Werkzeuge};

/// Marks what the bridge wrote, so that a note of the learner can be told from one of an AI.
const QUELLE: &str = "mcp";

/// Where a write goes.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Ziel {
    /// The place the object lives in: active at once.
    Vault,
    /// A draft in `eingang/`: active only after the learner confirms it.
    Eingang,
}

impl Ziel {
    fn name(self) -> &'static str {
        match self {
            Ziel::Vault => "vault",
            Ziel::Eingang => "eingang",
        }
    }
}

/// What the caller asks for, beside the content.
#[derive(Debug, Clone, Default)]
pub struct Wunsch {
    /// Check only, write nothing.
    pub trocken: bool,
    /// Replace what is there. Without it an existing target is an error.
    pub aendern: bool,
    /// The `stand` of the version to replace; a change without it is refused.
    pub stand: Option<String>,
    /// What the client calls itself, for the trail.
    pub client: Option<String>,
}

/// The version a change replaces.
struct Alt {
    doc: Document,
    text: String,
    stand: String,
}

/// Where a text goes. `rel` is `None` while the subject is unknown; the checks report that.
struct Plan {
    rel: Option<String>,
    alt: Option<Alt>,
}

const FELDER_FACH: &[&str] = &[
    "kurz",
    "hauptskriptum",
    "datum",
    "zeit",
    "ort",
    "prof",
    "ects",
    "start",
    "formelsammlung",
    "gewichtung",
    "notenschluessel",
    "termine",
    "taschenrechner",
    "form",
    "farbe",
    // Switches of 0.8.21 (G2b); a change is logged as `schalter_geaendert`.
    "uebung_zweck",
    "notation",
    // Set by the learner in the app; the bridge must carry them along (`fach_eigentum_meldungen`).
    "prio",
    "uni",
];
const FELDER_THEMA: &[&str] = &[
    "fach",
    "kapitel",
    "kapitel_titel",
    "knr",
    "nr",
    "applet",
    "quellen",
];
const FELDER_KARTE: &[&str] = &[
    "art",
    "fach",
    "thema",
    "eintippen",
    "tiefe",
    "bearbeitet",
    "bild_verdeckung",
    "bezug",
];
const FELDER_NOTIZ: &[&str] = &["fach", "themen", "knoten", "seite", "erstellt"];
const FELDER_KNOTEN: &[&str] = &[
    "art",
    "aussage",
    "aliase",
    "fach",
    "themen",
    "gueltig_wenn",
    "grenzfaelle",
    "folgt_aus",
    "verwechselbar_mit",
    "fallen",
    "quellen",
    "herleitung",
];
const FELDER_LESEPLAN: &[&str] = &["fach", "abschnitte", "notation", "rangfolge"];
const FELDER_IMMER: &[&str] = &[
    "id", "typ", "schema", "titel", "vorbild", "herkunft", "quelle",
];

fn id_aus(wert: Option<&Yaml>) -> Option<Id> {
    wert?.as_str()?.trim().parse().ok()
}

fn ids_von(doc: &Document, feld: &str) -> Vec<String> {
    doc.meta
        .get(feld)
        .and_then(Yaml::as_sequence)
        .map(|l| {
            l.iter()
                .filter_map(Yaml::as_str)
                .map(|s| s.trim().to_string())
                .collect()
        })
        .unwrap_or_default()
}

impl Werkzeuge {
    /// Why nothing may be written right now, if so.
    pub(crate) fn schreibsperre_grund(&self) -> Option<&'static str> {
        if self.nur_lesen {
            Some("Dieser Server läuft mit --nur-lesen (LERN_MCP_NUR_LESEN); das lässt sich nur beim Start ändern.")
        } else if self.klick {
            None
        } else if !bruecke::schreiben_erlaubt(&self.vault) {
            Some("Schreiben über die Brücke ist aus. Der Nutzer schaltet es in der App unter Einstellungen › MCP frei.")
        } else {
            None
        }
    }

    pub(crate) fn schreiben_frei(&self, w: &Wunsch) -> ToolResult<()> {
        match self.schreibsperre_grund().filter(|_| !w.trocken) {
            Some(grund) => Err(format!(
                "Fehler: {grund} Mit `trocken: true` lässt sich trotzdem prüfen, geschrieben wird dabei nichts."
            )),
            None => Ok(()),
        }
    }

    /// Check and write belong together: two clients must not both find a name free or both
    /// replace the same version. A dry run writes nothing and needs no lock.
    pub(crate) fn sperre(&self, w: &Wunsch) -> ToolResult<Option<SchreibSperre>> {
        if w.trocken {
            return Ok(None);
        }
        bruecke::sperre_nehmen(&self.vault).map(Some).map_err(|e| {
            format!(
                "Fehler: Ein anderer Client schreibt gerade, bitte noch einmal versuchen ({e})."
            )
        })
    }

    /// Lessons, tasks, exams, subjects, topics, cards, notes and node proposals: one Markdown file.
    pub fn text_schreiben(&self, art: Art, ziel: Ziel, roh: &str, w: &Wunsch) -> ToolResult {
        self.schreiben_frei(w)?;
        let _sperre = self.sperre(w)?;
        let text = normalisiere(roh, bruecke::MAX_TEXT, "Der Text")?;
        let id_gegeben = frontmatter::parse(&text).is_ok_and(|d| d.meta.contains_key("id"));
        let (text, id) = mit_id(&text, art)?;
        let text = match art {
            Art::Notiz => notizen::datei_mit_slugs(&self.vault, &mit_quelle(text, art)?)
                .map_err(|e| format!("Fehler: {e}"))?,
            Art::Knoten => mit_quelle(text, art)?,
            _ => text,
        };
        // Once more: `id` and `quelle` count too, what is stored has to stay readable.
        if text.len() > bruecke::MAX_TEXT {
            return Err(format!(
                "Fehler: Der Text ist mit den Zeilen, die der Server einfügt, größer als {} KiB.",
                bruecke::MAX_TEXT / 1024
            ));
        }
        let doc = frontmatter::parse(&text).map_err(|e| format!("Fehler: {e}"))?;
        let titel = doc.get_str("titel").map(str::trim).unwrap_or_default();
        let plan = self.plane(art, ziel, &id, titel, &doc, w)?;
        let datei = plan.rel.clone().unwrap_or_else(|| OHNE_DATEI.into());
        let alt = plan.alt.as_ref();
        let modus = Modus::Eingehend {
            alt: alt.map(|a| &a.doc),
        };

        let mut m = self.meldungen(art, &text, &doc, &datei, modus);
        titel_meldung(titel, &text, &datei, art, &mut m);
        kanon_meldungen(&doc, &text, &datei, art, &mut m);
        if let Some(a) = alt {
            aenderung_meldungen(art, &doc, a, &text, &datei, &mut m);
        }
        if plan.rel.is_none() && !m.iter().any(|x| x.schwere == Schwere::Fehler) {
            m.push(Meldung::fehler(
                OHNE_DATEI,
                Some(1),
                "`fach` nennt kein Fach, deshalb gibt es keinen Ort für die Datei",
                kopf_regel(art),
            ));
        }

        let fehler = m.iter().any(|x| x.schwere == Schwere::Fehler);
        let id_text = id.to_string();
        let mut kopf = json!({
            "art": art.name(),
            "id": (id_gegeben || (!w.trocken && !fehler)).then(|| id_text.clone()),
            "datei": datei,
            "ablage": ziel.name(),
            "gespeichert": false,
            "trocken": w.trocken,
            "aktion": if alt.is_some() { "geaendert" } else { "neu" },
            "ersetzt": alt.is_some(),
        });
        if ziel == Ziel::Eingang {
            kopf["ziel_nach_bestaetigung"] = json!(self.ziel_ordner(art, doc.get_str("fach")));
        }
        if !id_gegeben && (w.trocken || fehler) {
            // The id was only made up for this check, the next call gets another one.
            kopf["datei"] = json!(datei.replace(&id_text, "<id>"));
            for x in &mut m {
                x.datei = x.datei.replace(&id_text, "<id>");
            }
        }
        if fehler {
            return Err(pretty(&bericht(art, kopf, m))?);
        }
        if w.trocken {
            return pretty(&bericht(art, kopf, m));
        }
        let vorher = self.ablegen(
            werkzeug_von(art, ziel),
            &datei,
            Some(&id_text),
            text.as_bytes(),
            alt.map(|a| Bisher {
                bytes: a.text.as_bytes(),
                stand: &a.stand,
                sichern: true,
            }),
            w,
        )?;
        // Changed exam details go into `journal/` (0.8.20, `docs/format/fach.md`), as in
        // `bearbeiten::setze_fach`; the written file wins if logging fails.
        if art == Art::Fach {
            if let Some(a) = alt {
                let quelle = if self.klick { "tutor" } else { "bruecke" };
                for feld in lern_core::fachformat::ANGABEN {
                    let (vorher_w, nachher_w) = (a.doc.meta.get(feld), doc.meta.get(feld));
                    if vorher_w != nachher_w {
                        let _ = lern_core::fachformat::angabe_protokollieren(
                            &self.vault,
                            id,
                            feld,
                            vorher_w,
                            nachher_w,
                            Some(quelle),
                        );
                    }
                }
                // Switches (0.8.21, G2b) as in `bearbeiten::setze_fach`.
                for feld in lern_core::fachformat::SCHALTER {
                    let (vorher_w, nachher_w) = (a.doc.meta.get(feld), doc.meta.get(feld));
                    if vorher_w != nachher_w {
                        let _ = lern_core::fachformat::schalter_protokollieren(
                            &self.vault,
                            id,
                            None,
                            feld,
                            vorher_w,
                            nachher_w,
                            Some(quelle),
                        );
                    }
                }
            }
        }
        kopf["gespeichert"] = json!(true);
        kopf["stand"] = json!(bruecke::stand(text.as_bytes()));
        kopf["vorher"] = json!(vorher);
        pretty(&bericht(art, kopf, m))
    }

    /// Finds the place of a text and decides whether what is there may be replaced.
    fn plane(
        &self,
        art: Art,
        ziel: Ziel,
        id: &Id,
        titel: &str,
        doc: &Document,
        w: &Wunsch,
    ) -> ToolResult<Plan> {
        let ordner = self.zielordner(art, ziel, doc)?;
        let id_text = id.to_string();
        let mut vorhanden = self.with_index(|idx| idx.paths_of(&id_text))?;
        if vorhanden.len() > 1 {
            return Err(format!(
                "Fehler: Die ID {id} steht in mehreren Dateien ({}). Das muss der Nutzer von Hand klären.",
                vorhanden.join(", ")
            ));
        }
        let Some(pfad) = vorhanden.pop() else {
            self.leseplan_noch_frei(art, ordner.as_deref())?;
            if w.aendern {
                return Err(format!(
                    "Fehler: `aendern` braucht etwas Bestehendes, aber die ID {id} gibt es nicht. Zum Anlegen `aendern` weglassen."
                ));
            }
            let name = if titel.is_empty() { "entwurf" } else { titel };
            let rel = ordner.map(|o| match (art, ziel) {
                (Art::Fach, _) => format!("{o}/{id}-{}/fach.md", slug::slug(name)),
                (Art::Leseplan, _) => format!("{o}/{}", leseplan::DATEI),
                _ => format!("{o}/{}", slug::file_name(id, name)),
            });
            return Ok(Plan { rel, alt: None });
        };
        if !lage_passt(art, ordner.as_deref(), &pfad) {
            return Err(format!(
                "Fehler: Die ID {id} gehört schon zu {pfad}. Ein {} ersetzt nie ein Objekt an anderer Stelle, und `fach` lässt sich nicht ändern; lass `id` weg, dann vergibt der Server eine neue.",
                art.name()
            ));
        }
        let alt = self.alt_lesen(art, &pfad)?;
        if !w.aendern {
            return Err(format!(
                "Fehler: {pfad} gehört schon zu der ID {id} (stand {}). Nichts wird still überschrieben: Zum Ändern den ganzen Text mit `aendern: true` und `stand: {}` schicken. Für etwas Neues `id` weglassen.",
                alt.stand, alt.stand
            ));
        }
        stand_pruefen(&pfad, &alt.stand, w)?;
        Ok(Plan {
            rel: Some(pfad),
            alt: Some(alt),
        })
    }

    /// A subject has one plan under a fixed name. Without a known `id` a second one would run into
    /// the first; this says what to do instead of failing at the disk.
    fn leseplan_noch_frei(&self, art: Art, ordner: Option<&str>) -> ToolResult<()> {
        let Some(ordner) = ordner.filter(|_| art == Art::Leseplan) else {
            return Ok(());
        };
        let rel = format!("{ordner}/{}", leseplan::DATEI);
        if std::fs::symlink_metadata(self.vault.root().join(&rel)).is_err() {
            return Ok(());
        }
        let alt = self.alt_lesen(art, &rel)?;
        Err(format!(
            "Fehler: Dieses Fach hat schon einen Leseplan: {rel} (stand {}). Jedes Fach hat genau einen. Zum Ändern mit `lies` holen und den ganzen Text samt `id` mit `aendern: true` und `stand: {}` schicken.",
            alt.stand, alt.stand
        ))
    }

    /// Where a new note goes: the folder the learner gave its subject, else `notizen/`.
    fn notiz_ordner(&self, doc: &Document) -> String {
        let ablage = id_aus(doc.meta.get("fach"))
            .and_then(|fach| ordner::zu_fach(&self.vault, fach).ok().flatten());
        match ablage {
            Some(a) => format!("notizen/{a}"),
            None => "notizen".into(),
        }
    }

    /// The folder of this kind, relative to the vault; `None` while the subject is unknown.
    fn zielordner(&self, art: Art, ziel: Ziel, doc: &Document) -> ToolResult<Option<String>> {
        if art == Art::Knoten || ziel == Ziel::Eingang {
            let ordner = art
                .ordner()
                .ok_or_else(|| format!("Fehler: Für {} gibt es keinen Eingang.", art.name()))?;
            return Ok(Some(format!("eingang/{ordner}")));
        }
        match art {
            Art::Fach => Ok(Some("faecher".into())),
            Art::Notiz => Ok(Some(self.notiz_ordner(doc))),
            _ => {
                let unter = art.fach_unterordner();
                if unter.is_none() && art != Art::Leseplan {
                    return Err(format!("Fehler: {} ist keine Textdatei.", art.name()));
                }
                let Some(fach) = id_aus(doc.meta.get("fach")) else {
                    return Ok(None);
                };
                let Ok(fach) = self.fach(&fach.to_string()) else {
                    return Ok(None);
                };
                let basis = crate::abfragen::relativ(&self.vault, &fach.ordner);
                Ok(Some(match unter {
                    Some(unter) => format!("{basis}/{unter}"),
                    None => basis,
                }))
            }
        }
    }

    /// The version in the vault, if the bridge may touch it at all.
    fn alt_lesen(&self, art: Art, rel: &str) -> ToolResult<Alt> {
        let gelesen = lesen::read(&self.vault, rel).map_err(|e| format!("Fehler: {e}"))?;
        let doc = frontmatter::parse(&gelesen.inhalt).map_err(|e| {
            format!(
                "Fehler: {rel} lässt sich nicht lesen ({e}); das muss der Nutzer von Hand klären."
            )
        })?;
        if doc.get_str("typ") != Some(art.typ()) {
            return Err(format!(
                "Fehler: {rel} ist kein {}, sondern {}.",
                art.typ(),
                doc.get_str("typ").unwrap_or("ohne typ")
            ));
        }
        // Before anything else, and without its state: such an exam stays out of sight.
        if lern_core::altpruefung::verdeckt(&doc) {
            return Err(format!(
                "Fehler: {rel} ist `unberuehrt` und bleibt für die Probeprüfung verdeckt."
            ));
        }
        // The key is enough, as for the app (`bearbeiten::plane_mit`).
        if doc.meta.contains_key("herkunft") {
            return Err(format!(
                "Fehler: {rel} stammt aus einem Import (`herkunft`) und ist schreibgeschützt; der nächste Import würde jede Änderung überschreiben."
            ));
        }
        if art == Art::Notiz && doc.get_str("quelle") != Some(QUELLE) {
            return Err(format!(
                "Fehler: {rel} ist eine Notiz des Nutzers. Über die Brücke lassen sich nur Notizen ändern, die über die Brücke entstanden sind; lege eine neue an."
            ));
        }
        let stand = bruecke::stand(gelesen.inhalt.as_bytes());
        Ok(Alt {
            doc,
            text: gelesen.inhalt,
            stand,
        })
    }

    /// Writes one file. The last check before the disk: the allow list, real folders only, and
    /// if the trail cannot be written, the file is taken back.
    pub(crate) fn ablegen(
        &self,
        werkzeug: &str,
        rel: &str,
        id: Option<&str>,
        bytes: &[u8],
        bisher: Option<Bisher>,
        w: &Wunsch,
    ) -> ToolResult<Option<String>> {
        if !bruecke::pfad_erlaubt(rel) {
            return Err(format!("Fehler: Nach {rel} schreibt die Brücke nicht."));
        }
        // A file at the vault root has no folder.
        let (ordner, name) = rel.rsplit_once('/').unwrap_or(("", rel));
        let teile: Vec<&str> = ordner.split('/').filter(|t| !t.is_empty()).collect();
        let ordner = echter_ordner(&self.vault, &teile)?;
        let datei = ordner.join(name);
        pruefe_keine_verknuepfung(&datei, rel)?;
        if let Some(b) = &bisher {
            noch_dieselbe(&datei, rel, b.bytes)?;
        }
        let vorher = match bisher.as_ref().filter(|b| b.sichern) {
            Some(b) => Some(self.vorher_sichern(rel, name, id, b.bytes)?),
            None => None,
        };
        let ergebnis = if bisher.is_some() {
            write_atomic(&datei, bytes)
        } else {
            write_atomic_new(&datei, bytes)
        };
        if let Err(e) = ergebnis {
            if bisher.is_none() {
                self.leere_ordner_weg(&teile);
            }
            let mut liegen = Vec::new();
            self.kopie_weg(vorher.as_deref(), &mut liegen);
            return Err(gescheitert(format!("Fehler (Schreiben): {e}"), &liegen));
        }
        let spur = SpurNeu {
            werkzeug: werkzeug.to_string(),
            aktion: if bisher.is_some() { "geaendert" } else { "neu" }.to_string(),
            pfad: rel.to_string(),
            id: id.map(str::to_string),
            stand: Some(bruecke::stand(bytes)),
            stand_vorher: bisher.as_ref().map(|b| b.stand.to_string()),
            vorher: vorher.clone(),
            client: w.client.clone(),
        };
        if let Err(e) = bruecke::spur_anhaengen(&self.vault, &spur) {
            let mut liegen = Vec::new();
            match zuruecknehmen(&datei, bytes, bisher.as_ref().map(|b| b.bytes)) {
                Ok(()) if bisher.is_none() => self.leere_ordner_weg(&teile),
                Ok(()) => {}
                Err(grund) => liegen.push(format!("{rel} ({grund})")),
            }
            self.kopie_weg(vorher.as_deref(), &mut liegen);
            return Err(spur_gescheitert(e, &liegen));
        }
        Ok(vorher)
    }

    /// Takes back the folders a failed write made. Stops at the first one still in use.
    fn leere_ordner_weg(&self, teile: &[&str]) {
        for ende in (2..=teile.len()).rev() {
            let ordner = self.vault.root().join(teile[..ende].join("/"));
            if std::fs::remove_dir(ordner).is_err() {
                break;
            }
        }
    }

    /// Removes the copy of the old version: without the write it is a stray file.
    fn kopie_weg(&self, kopie: Option<&str>, liegen: &mut Vec<String>) {
        if let Some(rel) = kopie {
            if let Err(e) = std::fs::remove_file(self.vault.root().join(rel)) {
                liegen.push(format!("{rel} ({e})"));
            }
        }
    }

    /// A copy of the version a change replaces, in a place no reader of objects looks.
    fn vorher_sichern(
        &self,
        rel: &str,
        name: &str,
        id: Option<&str>,
        bytes: &[u8],
    ) -> ToolResult<String> {
        // `fach.md`, `meta.json` and `applet.js` say nothing on their own.
        let name = match id {
            Some(id) if !name.starts_with(id) => format!("{id}-{name}"),
            _ => name.to_string(),
        };
        let ziel = format!(
            "{}/{}-{name}",
            bruecke::VORHER_ORDNER,
            bruecke::zeitstempel()
        );
        if !bruecke::pfad_erlaubt(&ziel) {
            return Err(format!("Fehler: {rel} lässt sich nicht sichern."));
        }
        let teile: Vec<&str> = bruecke::VORHER_ORDNER.split('/').collect();
        let ordner = echter_ordner(&self.vault, &teile)?;
        let datei = ziel.rsplit('/').next().unwrap_or(&name);
        write_atomic_new(&ordner.join(datei), bytes)
            .map_err(|e| format!("Fehler (Sichern): {e}"))?;
        Ok(ziel)
    }

    /// All rules of one kind. `datei` is what findings name.
    fn meldungen(
        &self,
        art: Art,
        text: &str,
        doc: &Document,
        datei: &str,
        modus: Modus,
    ) -> Vec<Meldung> {
        let mut m = match art {
            Art::Lernpfad | Art::Aufgabe => {
                let mut m = self.lektion_meldungen(text, datei, Some(art), modus);
                self.thema_im_fach(doc, text, datei, regeln::FRONTMATTER, &mut m);
                return m;
            }
            Art::Pruefung | Art::KiProbe => {
                let mut m = self.pruefung_meldungen(text, datei, modus);
                if art == Art::KiProbe && doc.get_str("art") != Some("ki_probe") {
                    m.push(Meldung::fehler(
                        datei,
                        kopf_zeile(text, "art").or(Some(1)),
                        "Eine KI-Probeprüfung braucht `art: ki_probe`",
                        regeln::PRUEFUNG_KI,
                    ));
                }
                return m;
            }
            _ => Vec::new(),
        };
        kopf_meldungen(art, doc, text, datei, &mut m);
        eigentum_meldungen(doc, text, datei, modus, &mut m);
        match art {
            Art::Fach => {
                fach_eigentum_meldungen(doc, text, datei, modus, &mut m);
                let f = felder::fach_pruefen(&self.vault, doc, text);
                feld_meldungen(f, doc, datei, modus, regeln::FACH, &mut m);
            }
            Art::Thema => {
                let f = felder::thema_pruefen(&self.vault, doc, text);
                feld_meldungen(f, doc, datei, modus, regeln::THEMA, &mut m);
            }
            Art::Karte => self.karte_meldungen(doc, text, datei, &mut m),
            Art::Notiz => self.notiz_meldungen(doc, text, datei, modus, &mut m),
            Art::Knoten => self.knoten_meldungen(doc, text, datei, &mut m),
            Art::Leseplan => self.leseplan_meldungen(doc, text, datei, &mut m),
            _ => {}
        }
        self.bild_verweise(doc, datei, kopf_regel(art), &mut m);
        m
    }

    /// `fach` as every kind below a subject needs it.
    fn fach_noetig(&self, doc: &Document, text: &str, datei: &str, r: Regel, m: &mut Vec<Meldung>) {
        let z = kopf_zeile(text, "fach").or(Some(1));
        match id_aus(doc.meta.get("fach")) {
            Some(id) => self.verweis(id, Typ::Fach, "`fach`", datei, z, Schwere::Fehler, r, m),
            None => m.push(Meldung::fehler(
                datei,
                z,
                "`fach` fehlt oder ist keine ID; IDs liefert `faecher`",
                r,
            )),
        }
    }

    /// A topic of another subject would hide the object: the app looks it up by the folder.
    fn thema_im_fach(
        &self,
        doc: &Document,
        text: &str,
        datei: &str,
        r: Regel,
        m: &mut Vec<Meldung>,
    ) {
        let (Some(fach), Some(thema)) =
            (id_aus(doc.meta.get("fach")), id_aus(doc.meta.get("thema")))
        else {
            return;
        };
        let Ok(fach) = self.fach(&fach.to_string()) else {
            return;
        };
        if let Ok(Some(o)) = objekte::find(&self.vault, thema) {
            if o.doc.get_str("typ") == Some("thema") && !o.path.starts_with(&fach.ordner) {
                m.push(Meldung::fehler(
                    datei,
                    kopf_zeile(text, "thema"),
                    format!("Thema {thema} gehört zu einem anderen Fach"),
                    r,
                ));
            }
        }
    }

    fn karte_meldungen(&self, doc: &Document, text: &str, datei: &str, m: &mut Vec<Meldung>) {
        let r = regeln::KARTE;
        self.fach_noetig(doc, text, datei, r, m);
        if let Some(grund) = bruecke::karte_fehler(doc) {
            m.push(Meldung::fehler(
                datei,
                kopf_zeile(text, "art"),
                format!("Die Karte lässt sich nicht lesen: {grund}"),
                r,
            ));
        }
        let fallen = doc.get_str("art") == Some("fallen");
        match (id_aus(doc.meta.get("thema")), doc.meta.get("thema")) {
            (Some(id), _) => {
                let z = kopf_zeile(text, "thema");
                self.verweis(id, Typ::Thema, "`thema`", datei, z, Schwere::Fehler, r, m);
                self.thema_im_fach(doc, text, datei, r, m);
            }
            (None, Some(_)) => m.push(Meldung::fehler(
                datei,
                kopf_zeile(text, "thema"),
                "`thema` ist keine ID; IDs liefert `faecher`",
                r,
            )),
            (None, None) if !fallen => m.push(Meldung::warnung(
                datei,
                Some(1),
                "Karte ohne Thema wird nie fällig",
                r,
            )),
            (None, None) => {}
        }
    }

    /// The rules of the core, then what only the vault can tell: every topic is one of this subject.
    fn leseplan_meldungen(&self, doc: &Document, text: &str, datei: &str, m: &mut Vec<Meldung>) {
        let r = regeln::LESEPLAN;
        let z_abschnitte = kopf_zeile(text, "abschnitte").or(Some(1));
        let z_notation = kopf_zeile(text, "notation").or(z_abschnitte);
        self.fach_noetig(doc, text, datei, r, m);
        for fehler in leseplan::pruefe(doc) {
            let z = if fehler.contains("notation") || fehler.contains("Notation") {
                z_notation
            } else {
                z_abschnitte
            };
            m.push(Meldung::fehler(datei, z, fehler, r));
        }
        let Some(fach) = id_aus(doc.meta.get("fach")).and_then(|f| self.fach(&f.to_string()).ok())
        else {
            return;
        };
        for thema in leseplan::themen(doc) {
            let Ok(id) = thema.parse::<Id>() else {
                continue;
            };
            self.verweis(
                id,
                Typ::Thema,
                "`themen`",
                datei,
                z_abschnitte,
                Schwere::Fehler,
                r,
                m,
            );
            if let Ok(Some(o)) = objekte::find(&self.vault, id) {
                if o.doc.get_str("typ") == Some("thema") && !o.path.starts_with(&fach.ordner) {
                    m.push(Meldung::fehler(
                        datei,
                        z_abschnitte,
                        format!("Thema {id} gehört zu einem anderen Fach"),
                        r,
                    ));
                }
            }
        }
    }

    fn notiz_meldungen(
        &self,
        doc: &Document,
        text: &str,
        datei: &str,
        modus: Modus,
        m: &mut Vec<Meldung>,
    ) {
        let r = regeln::NOTIZ;
        let z = |k: &str| kopf_zeile(text, k).or(Some(1));
        let f = felder::notiz_pruefen(&self.vault, doc, text);
        feld_meldungen(f, doc, datei, modus, r, m);
        let gelistet = ids_von(doc, "knoten");
        for ziel in notizen::verweise(&doc.body) {
            let ist_knoten = objekte::find(&self.vault, ziel)
                .ok()
                .flatten()
                .is_some_and(|o| o.doc.get_str("typ") == Some("knoten"));
            if ist_knoten && !gelistet.contains(&ziel.to_string()) {
                m.push(Meldung::warnung(
                    datei,
                    z("knoten"),
                    format!("Der Text verlinkt Knoten {ziel}; er gehört auch in `knoten`, damit das Gehirn die Notiz findet"),
                    r,
                ));
            }
        }
    }

    fn knoten_meldungen(&self, doc: &Document, text: &str, datei: &str, m: &mut Vec<Meldung>) {
        let r = regeln::KNOTEN;
        match gehirn::pruefe_vorschlag(&self.vault, text) {
            Ok(befunde) => m.extend(
                befunde
                    .iter()
                    .map(|b| Meldung::neu(datei, b.zeile, b.schwere, b.text.clone(), r)),
            ),
            Err(e) => m.push(Meldung::fehler(datei, Some(1), e.to_string(), r)),
        }
        if !doc.meta.contains_key("art") {
            m.push(Meldung::fehler(
                datei,
                Some(1),
                format!("`art` fehlt, erlaubt: {}", gehirn::ARTEN.join(", ")),
                r,
            ));
        }
        if doc.get_str("aussage").is_none_or(|a| a.trim().is_empty()) {
            m.push(Meldung::fehler(
                datei,
                Some(1),
                "`aussage` fehlt: die Kernaussage in einem Satz",
                r,
            ));
        }
    }

    /// Images named in the text exist, the same rule as for lessons (`docs/format/bilder.md`).
    fn bild_verweise(&self, doc: &Document, datei: &str, r: Regel, m: &mut Vec<Meldung>) {
        for zeile in doc.body.lines() {
            for ziel in anhang::markdown_bilder(zeile) {
                if anhang::pruefe_pfad(ziel).is_err() {
                    m.push(Meldung::warnung(
                        datei,
                        None,
                        format!("`{ziel}` liegt nicht unter `anhang/`; die App zeigt nur den Text in `[…]`"),
                        r,
                    ));
                } else if let Err(e) = anhang::datei(self.vault.root(), ziel) {
                    m.push(Meldung::fehler(
                        datei,
                        None,
                        format!("Bild `{ziel}`: {e}"),
                        r,
                    ));
                }
            }
        }
    }

    /// `meta.json` and `applet.js`, to `applets/<key>/` or as a draft to `eingang/applets/<key>/`.
    pub fn applet_schreiben(
        &self,
        ziel: Ziel,
        key: &str,
        meta: &Value,
        code: &str,
        w: &Wunsch,
    ) -> ToolResult {
        self.schreiben_frei(w)?;
        let _sperre = self.sperre(w)?;
        let key = applet_key(key)?;
        let (meta_text, _) = meta_text(meta)?;
        let code = normalisiere(code, bruecke::MAX_CODE, "applet.js")?;
        let rel = match ziel {
            Ziel::Vault => format!("applets/{key}"),
            Ziel::Eingang => format!("eingang/applets/{key}"),
        };
        let bisher = self.applet_bisher(&rel)?;
        match &bisher {
            Some(b) if !w.aendern => {
                return Err(format!(
                    "Fehler: {rel}/ gibt es schon (stand {}). Nichts wird still überschrieben: Zum Ändern alles mit `aendern: true` und `stand: {}` schicken, mit höherer `version`.",
                    b.stand, b.stand
                ));
            }
            Some(b) => stand_pruefen(&rel, &b.stand, w)?,
            None if w.aendern => {
                return Err(format!(
                    "Fehler: `aendern` braucht etwas Bestehendes, aber {rel}/ gibt es nicht."
                ));
            }
            None => {}
        }

        // The core checks a folder, so the check runs on a copy outside the vault.
        let tmp = tempfile::tempdir().map_err(|e| format!("Fehler: {e}"))?;
        let probe = tmp.path().join(&key);
        std::fs::create_dir(&probe).map_err(|e| format!("Fehler: {e}"))?;
        std::fs::write(probe.join("meta.json"), &meta_text).map_err(|e| format!("Fehler: {e}"))?;
        let m = self.applet_meldungen(&probe, &rel, &meta_text, Some(&code));
        let mut kopf = json!({
            "art": "applet",
            "key": key,
            "datei": format!("{rel}/"),
            "ablage": ziel.name(),
            "gespeichert": false,
            "trocken": w.trocken,
            "aktion": if bisher.is_some() { "geaendert" } else { "neu" },
            "ersetzt": bisher.is_some(),
            "selbsttest": SELBSTTEST,
        });
        if ziel == Ziel::Eingang {
            kopf["ziel_nach_bestaetigung"] = json!(format!("applets/{key}/"));
        }
        if m.iter().any(|x| x.schwere == Schwere::Fehler) {
            return Err(pretty(&bericht(Art::Applet, kopf, m))?);
        }
        if w.trocken {
            return pretty(&bericht(Art::Applet, kopf, m));
        }

        let werkzeug = werkzeug_von(Art::Applet, ziel);
        let stand = applet_stand(&meta_text, &code);
        let vorher =
            self.applet_ablegen(werkzeug, &rel, &key, &meta_text, &code, bisher, &stand, w)?;
        kopf["gespeichert"] = json!(true);
        kopf["stand"] = json!(stand);
        kopf["vorher"] = json!(vorher);
        pretty(&bericht(Art::Applet, kopf, m))
    }

    /// What is in an applet folder. A symlink is never read and never replaced.
    fn applet_bisher(&self, rel: &str) -> ToolResult<Option<AppletBisher>> {
        let teile: Vec<&str> = rel.split('/').collect();
        let pfad = self.vault.root().join(rel);
        let Some(ordner) = vault_ordner(&self.vault, &teile) else {
            if std::fs::symlink_metadata(&pfad).is_ok() {
                return Err(format!("Fehler: {rel}/ ist kein echter Ordner im Vault."));
            }
            return Ok(None);
        };
        let mut gelesen = [None, None];
        for (i, name) in ["meta.json", "applet.js"].iter().enumerate() {
            let datei = ordner.join(name);
            if std::fs::symlink_metadata(&datei).is_ok() {
                if !echte_datei(&datei) {
                    return Err(format!(
                        "Fehler: {rel}/{name} ist keine normale Datei (symbolische Links werden nicht ersetzt)."
                    ));
                }
                gelesen[i] = Some(std::fs::read(&datei).map_err(|e| format!("Fehler: {e}"))?);
            }
        }
        let [meta, code] = gelesen;
        if meta.is_none() && code.is_none() {
            return Ok(None);
        }
        let stand = applet_stand(
            &String::from_utf8_lossy(meta.as_deref().unwrap_or_default()),
            &String::from_utf8_lossy(code.as_deref().unwrap_or_default()),
        );
        Ok(Some(AppletBisher { meta, code, stand }))
    }

    /// Two files that only work together: a new applet comes into place as a whole folder, a
    /// change puts both back as they were if either one or the trail fails.
    #[allow(clippy::too_many_arguments)]
    fn applet_ablegen(
        &self,
        werkzeug: &str,
        rel: &str,
        key: &str,
        meta: &str,
        code: &str,
        bisher: Option<AppletBisher>,
        stand: &str,
        w: &Wunsch,
    ) -> ToolResult<Option<String>> {
        for name in ["meta.json", "applet.js"] {
            let ziel = format!("{rel}/{name}");
            if !bruecke::pfad_erlaubt(&ziel) {
                return Err(format!("Fehler: Nach {ziel} schreibt die Brücke nicht."));
            }
        }
        let mut vorher = None;
        let mut kopie_code = None;
        let ordner = self.vault.root().join(rel);
        match &bisher {
            None => {
                let (eltern_rel, _) = rel.rsplit_once('/').unwrap_or((rel, ""));
                let teile: Vec<&str> = eltern_rel.split('/').collect();
                let eltern = echter_ordner(&self.vault, &teile)?;
                let bau = eltern.join(format!(".neu-{key}"));
                let _ = std::fs::remove_dir_all(&bau);
                let gebaut = write_atomic(&bau.join("meta.json"), meta.as_bytes())
                    .and_then(|()| write_atomic(&bau.join("applet.js"), code.as_bytes()))
                    .map_err(|e| e.to_string())
                    .and_then(|()| {
                        std::fs::rename(&bau, eltern.join(key)).map_err(|e| e.to_string())
                    });
                if let Err(e) = gebaut {
                    let liegen = match std::fs::remove_dir_all(&bau) {
                        Err(fehler) if bau.exists() => {
                            vec![format!("{rel}/.neu-{key} ({fehler})")]
                        }
                        _ => Vec::new(),
                    };
                    return Err(gescheitert(format!("Fehler (Schreiben): {e}"), &liegen));
                }
            }
            Some(b) => {
                noch_dieselbe_oder_fehlt(&ordner.join("meta.json"), rel, b.meta.as_deref())?;
                noch_dieselbe_oder_fehlt(&ordner.join("applet.js"), rel, b.code.as_deref())?;
                if let Some(alt) = &b.code {
                    kopie_code = Some(self.vorher_sichern(rel, "applet.js", Some(key), alt)?);
                }
                if let Some(alt) = &b.meta {
                    vorher = Some(self.vorher_sichern(rel, "meta.json", Some(key), alt)?);
                }
                let dateien = applet_paare(meta, code, b);
                let ergebnis = alle_oder_keine(&ordner, &dateien, |pfad, inhalt| {
                    write_atomic(pfad, inhalt).map_err(|e| e.to_string())
                });
                if let Err((e, mut liegen)) = ergebnis {
                    self.kopie_weg(kopie_code.as_deref(), &mut liegen);
                    self.kopie_weg(vorher.as_deref(), &mut liegen);
                    return Err(gescheitert(format!("Fehler (Schreiben): {e}"), &liegen));
                }
            }
        }
        let spur = SpurNeu {
            werkzeug: werkzeug.to_string(),
            aktion: if bisher.is_some() { "geaendert" } else { "neu" }.to_string(),
            pfad: format!("{rel}/"),
            id: Some(key.to_string()),
            stand: Some(stand.to_string()),
            stand_vorher: bisher.as_ref().map(|b| b.stand.clone()),
            vorher: vorher.clone(),
            client: w.client.clone(),
        };
        if let Err(e) = bruecke::spur_anhaengen(&self.vault, &spur) {
            let mut liegen = Vec::new();
            match &bisher {
                None => {
                    if let Err(fehler) = std::fs::remove_dir_all(&ordner) {
                        liegen.push(format!("{rel}/ ({fehler})"));
                    }
                }
                Some(b) => {
                    for (name, neu, alt) in applet_paare(meta, code, b) {
                        if let Err(grund) = zuruecknehmen(&ordner.join(name), neu, alt) {
                            liegen.push(format!("{rel}/{name} ({grund})"));
                        }
                    }
                }
            }
            self.kopie_weg(kopie_code.as_deref(), &mut liegen);
            self.kopie_weg(vorher.as_deref(), &mut liegen);
            return Err(spur_gescheitert(e, &liegen));
        }
        Ok(vorher)
    }

    /// An image for `anhang/`: `svg` as text, or any allowed type as `base64`.
    pub fn bild_schreiben(
        &self,
        pfad: &str,
        svg: Option<&str>,
        base64: Option<&str>,
        w: &Wunsch,
    ) -> ToolResult {
        self.schreiben_frei(w)?;
        let _sperre = self.sperre(w)?;
        let pfad = pfad.trim();
        let ablehnen =
            |text: String| abgelehnt(Art::Bild, Meldung::fehler(pfad, None, text, regeln::BILD));
        bruecke::pruefe_bildpfad(pfad).map_err(ablehnen)?;
        let bytes = match (
            svg.filter(|s| !s.is_empty()),
            base64.filter(|s| !s.is_empty()),
        ) {
            (Some(s), None) => {
                if !pfad.ends_with(".svg") {
                    return Err(ablehnen(
                        "`svg` passt nur zu einem Pfad auf `.svg`, alles andere kommt als `base64`"
                            .into(),
                    ));
                }
                s.replace("\r\n", "\n").into_bytes()
            }
            (None, Some(b)) => {
                // Base64 is a third longer; anything far above the limit need not be decoded.
                if b.len() > bruecke::MAX_BILD / 3 * 4 + 1024 {
                    return Err(ablehnen(format!(
                        "das Bild ist größer als {}",
                        anhang::mb(bruecke::MAX_BILD as u64)
                    )));
                }
                bruecke::base64_lesen(b)
                    .ok_or_else(|| ablehnen("`base64` ist kein gültiges Base64".into()))?
            }
            _ => {
                return Err(ablehnen(
                    "Genau eines von `svg` (Text) oder `base64` (Bilddaten) angeben".into(),
                ))
            }
        };
        let pixel = bruecke::pruefe_bild(pfad, &bytes).map_err(ablehnen)?;
        let datei = lern_core::sync_v2::manifest::lokalen_pfad_pruefen(self.vault.root(), pfad)
            .map_err(|_| {
                format!("Fehler: {pfad} enthält einen symbolischen Link oder ungültigen Pfad.")
            })?;
        pruefe_keine_verknuepfung(&datei, pfad)?;
        let alt = match std::fs::read(&datei) {
            Ok(b) => Some(b),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
            Err(e) => return Err(format!("Fehler: {pfad}: {e}")),
        };
        let stand_alt = alt.as_deref().map(bruecke::stand);
        match &stand_alt {
            Some(s) if !w.aendern => {
                return Err(format!(
                    "Fehler: {pfad} gibt es schon (stand {s}). Nichts wird still überschrieben: Zum Ersetzen `aendern: true` und `stand: {s}` mitschicken, oder einen anderen Pfad nehmen."
                ));
            }
            Some(s) => stand_pruefen(pfad, s, w)?,
            None if w.aendern => {
                return Err(format!(
                    "Fehler: `aendern` braucht etwas Bestehendes, aber {pfad} gibt es nicht."
                ));
            }
            None => {}
        }
        let mut kopf = json!({
            "art": "bild",
            "datei": pfad,
            "ablage": "vault",
            "gespeichert": false,
            "trocken": w.trocken,
            "aktion": if alt.is_some() { "geaendert" } else { "neu" },
            "ersetzt": alt.is_some(),
            "groesse_bytes": bytes.len(),
            "pixel": pixel.map(|(b, h)| json!({"breite": b, "hoehe": h})),
            "einbinden": format!("![Beschreibung]({pfad})"),
        });
        if !w.trocken {
            // Raster images are binary: their history is Git, not a second copy in the vault.
            self.ablegen(
                Art::Bild.schreib_werkzeug(),
                pfad,
                None,
                &bytes,
                alt.as_ref().map(|a| Bisher {
                    bytes: a,
                    stand: stand_alt.as_deref().unwrap_or_default(),
                    sichern: pfad.ends_with(".svg"),
                }),
                w,
            )?;
            kopf["gespeichert"] = json!(true);
            kopf["stand"] = json!(bruecke::stand(&bytes));
        }
        pretty(&bericht(Art::Bild, kopf, Vec::new()))
    }
}

/// The version a write replaces.
pub(crate) struct Bisher<'a> {
    pub(crate) bytes: &'a [u8],
    pub(crate) stand: &'a str,
    /// Keep a copy in `papierkorb/mcp/`.
    pub(crate) sichern: bool,
}

struct AppletBisher {
    meta: Option<Vec<u8>>,
    code: Option<Vec<u8>>,
    stand: String,
}

/// Name, new content and old content of one file; no old content means it was not there.
type Datei<'a> = (&'a str, &'a [u8], Option<&'a [u8]>);

/// Both files of an applet.
fn applet_paare<'a>(meta: &'a str, code: &'a str, b: &'a AppletBisher) -> [Datei<'a>; 2] {
    [
        ("meta.json", meta.as_bytes(), b.meta.as_deref()),
        ("applet.js", code.as_bytes(), b.code.as_deref()),
    ]
}

/// Writes the files in order. If one fails, the ones before it go back to what they were: a file
/// that was not there is removed again. The error comes with whatever could not be put back.
fn alle_oder_keine(
    ordner: &Path,
    dateien: &[Datei],
    schreibe: impl Fn(&Path, &[u8]) -> Result<(), String>,
) -> Result<(), (String, Vec<String>)> {
    for (i, (name, neu, _)) in dateien.iter().enumerate() {
        if let Err(e) = schreibe(&ordner.join(name), neu) {
            let mut liegen = Vec::new();
            for (name, neu, alt) in &dateien[..i] {
                if let Err(grund) = zuruecknehmen(&ordner.join(name), neu, *alt) {
                    liegen.push(format!("{name} ({grund})"));
                }
            }
            return Err((e, liegen));
        }
    }
    Ok(())
}

/// Puts a file back as it was, `None` meaning it was not there. Only over what this write left:
/// if the file has changed since, it belongs to someone else now and stays.
pub(crate) fn zuruecknehmen(
    datei: &Path,
    geschrieben: &[u8],
    vorher: Option<&[u8]>,
) -> Result<(), String> {
    match std::fs::read(datei) {
        Ok(jetzt) if jetzt == geschrieben => {}
        Ok(_) => return Err("sie hat sich inzwischen geändert".into()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            return match vorher {
                Some(alt) => write_atomic(datei, alt).map_err(|e| e.to_string()),
                None => Ok(()),
            }
        }
        Err(e) => return Err(e.to_string()),
    }
    match vorher {
        Some(alt) => write_atomic(datei, alt).map_err(|e| e.to_string()),
        None => std::fs::remove_file(datei).map_err(|e| e.to_string()),
    }
}

/// The answer to a failed write: what went wrong and, honestly, what stayed behind.
pub(crate) fn gescheitert(fehler: String, liegen: &[String]) -> String {
    if liegen.is_empty() {
        return format!(
            "{fehler} Die Schreibaktion wurde zurückgenommen, im Vault hat sich nichts geändert."
        );
    }
    format!(
        "{fehler} Die Rücknahme ging nicht ganz auf, im Vault ist etwas liegen geblieben: {}. Das muss von Hand geprüft werden.",
        liegen.join("; ")
    )
}

pub(crate) fn spur_gescheitert(e: impl Display, liegen: &[String]) -> String {
    gescheitert(
        format!("Fehler: Die Spur ließ sich nicht schreiben ({e})."),
        liegen,
    )
}

/// Still the version that was checked? The app and Obsidian write without the lock of the bridge.
fn noch_dieselbe(datei: &Path, rel: &str, bytes: &[u8]) -> ToolResult<()> {
    let jetzt = std::fs::read(datei).map_err(|e| format!("Fehler: {rel}: {e}"))?;
    // Texts come back from `lesen::read` with stray bytes replaced.
    if jetzt == bytes || String::from_utf8_lossy(&jetzt).as_bytes() == bytes {
        return Ok(());
    }
    Err(format!(
        "Fehler: {rel} hat sich gerade geändert, es wurde nichts geschrieben. Neu lesen und die Änderung darauf aufbauen."
    ))
}

fn noch_dieselbe_oder_fehlt(datei: &Path, rel: &str, bytes: Option<&[u8]>) -> ToolResult<()> {
    match bytes {
        Some(b) => noch_dieselbe(datei, rel, b),
        None if std::fs::symlink_metadata(datei).is_ok() => Err(format!(
            "Fehler: {rel} hat sich gerade geändert, es wurde nichts geschrieben. Neu lesen und die Änderung darauf aufbauen."
        )),
        None => Ok(()),
    }
}

fn applet_stand(meta: &str, code: &str) -> String {
    bruecke::stand(format!("{meta}\0{code}").as_bytes())
}

fn werkzeug_von(art: Art, ziel: Ziel) -> &'static str {
    match ziel {
        Ziel::Eingang => art.entwurf_werkzeug().unwrap_or(art.schreib_werkzeug()),
        Ziel::Vault => art.schreib_werkzeug(),
    }
}

pub(crate) fn stand_pruefen(pfad: &str, aktuell: &str, w: &Wunsch) -> ToolResult<()> {
    match w.stand.as_deref().map(str::trim) {
        Some(s) if s == aktuell => Ok(()),
        Some(s) => Err(format!(
            "Fehler: {pfad} hat sich geändert (stand ist {aktuell}, nicht {s}). Neu lesen, die Änderung darauf aufbauen und mit `stand: {aktuell}` schicken."
        )),
        None => Err(format!(
            "Fehler: `aendern` braucht den `stand` der Fassung, die du ersetzen willst, damit keine fremde Änderung verloren geht. Aktuell: `stand: {aktuell}`."
        )),
    }
}

fn pruefe_keine_verknuepfung(datei: &Path, rel: &str) -> ToolResult<()> {
    if std::fs::symlink_metadata(datei).is_ok() && !echte_datei(datei) {
        return Err(format!(
            "Fehler: {rel} ist keine normale Datei (symbolische Links werden nicht ersetzt)."
        ));
    }
    Ok(())
}

/// May what is at `pfad` be replaced by a write to `ordner`? Only in the place of its own kind.
fn lage_passt(art: Art, ordner: Option<&str>, pfad: &str) -> bool {
    // The learner moves notes between folders, any of them is the place of a note.
    if art == Art::Notiz {
        return pfad.starts_with("notizen/");
    }
    let Some(ordner) = ordner else {
        return false;
    };
    let Some(rest) = pfad.strip_prefix(ordner).and_then(|r| r.strip_prefix('/')) else {
        return false;
    };
    match art {
        Art::Fach => rest.split('/').count() == 2 && rest.ends_with("/fach.md"),
        Art::Leseplan => rest == leseplan::DATEI,
        _ => !rest.contains('/'),
    }
}

/// `quelle: mcp` at the top of the frontmatter, set by the server: it decides later what the
/// bridge may change. A text that claims another origin is refused.
fn mit_quelle(text: String, art: Art) -> ToolResult<String> {
    let doc = frontmatter::parse(&text).map_err(|e| format!("Fehler: {e}"))?;
    match doc.get_str("quelle") {
        Some(QUELLE) => Ok(text),
        Some(q) => Err(abgelehnt(
            art,
            Meldung::fehler(
                OHNE_DATEI,
                kopf_zeile(&text, "quelle"),
                format!("`quelle: {q}`: dieses Feld setzt der Server (`quelle: mcp`), lass es weg"),
                kopf_regel(art),
            ),
        )),
        None => Ok(match text.split_once('\n') {
            Some((kopf, rest)) => format!("{kopf}\nquelle: {QUELLE}\n{rest}"),
            None => text,
        }),
    }
}

fn kopf_meldungen(art: Art, doc: &Document, text: &str, datei: &str, m: &mut Vec<Meldung>) {
    let r = kopf_regel(art);
    if doc.meta.get("schema").and_then(Yaml::as_u64) != Some(u64::from(lern_core::SCHEMA_VERSION)) {
        m.push(Meldung::fehler(
            datei,
            kopf_zeile(text, "schema").or(Some(1)),
            "`schema: 1` fehlt oder ist falsch",
            r,
        ));
    }
    if doc.get_str("titel").is_none_or(|t| t.trim().is_empty()) {
        m.push(Meldung::fehler(
            datei,
            kopf_zeile(text, "titel").or(Some(1)),
            "`titel` fehlt oder ist leer",
            r,
        ));
    }
    let felder = match art {
        Art::Fach => FELDER_FACH,
        Art::Thema => FELDER_THEMA,
        Art::Karte => FELDER_KARTE,
        Art::Notiz => FELDER_NOTIZ,
        Art::Knoten => FELDER_KNOTEN,
        Art::Leseplan => FELDER_LESEPLAN,
        _ => return,
    };
    for key in doc.meta.keys().filter_map(Yaml::as_str) {
        if !felder.contains(&key) && !FELDER_IMMER.contains(&key) {
            m.push(Meldung::warnung(
                datei,
                kopf_zeile(text, key),
                format!(
                    "`{key}` kennt das Format bei {} nicht (Tippfehler?); bekannt sind: {}",
                    art.typ(),
                    felder.join(", ")
                ),
                r,
            ));
        }
    }
}

/// References are compared as text all over the app, so `01jc…` would find nothing.
fn kanon_meldungen(doc: &Document, text: &str, datei: &str, art: Art, m: &mut Vec<Meldung>) {
    let mut pruefe = |feld: &str, wert: &Yaml| {
        let Some(s) = wert.as_str() else { return };
        if s.trim().parse::<Id>().is_ok() && kanonische_id(s).is_none() {
            m.push(Meldung::fehler(
                datei,
                kopf_zeile(text, feld),
                format!(
                    "`{feld}`: `{}` steht nicht in der üblichen Form (26 Zeichen, Großbuchstaben, keine Leerzeichen)",
                    s.trim()
                ),
                kopf_regel(art),
            ));
        }
    };
    for feld in ["fach", "thema"] {
        if let Some(wert) = doc.meta.get(feld) {
            pruefe(feld, wert);
        }
    }
    for feld in ["themen", "knoten"] {
        for wert in doc
            .meta
            .get(feld)
            .and_then(Yaml::as_sequence)
            .into_iter()
            .flatten()
        {
            pruefe(feld, wert);
        }
    }
}

fn titel_meldung(titel: &str, text: &str, datei: &str, art: Art, m: &mut Vec<Meldung>) {
    if titel.is_empty() {
        return;
    }
    if lern_core::eingang::check_title(titel).is_err() {
        m.push(Meldung::fehler(
            datei,
            kopf_zeile(text, "titel"),
            format!(
                "`titel` ist eine Zeile mit höchstens {} Zeichen, ohne Steuerzeichen und unsichtbare Zeichen",
                bruecke::MAX_TITEL
            ),
            kopf_regel(art),
        ));
    }
}

/// What a change may not do: move the object or lose what others point to.
fn aenderung_meldungen(
    art: Art,
    doc: &Document,
    alt: &Alt,
    text: &str,
    datei: &str,
    m: &mut Vec<Meldung>,
) {
    let im_fach = art.fach_unterordner().is_some() || art == Art::Leseplan;
    if im_fach && doc.get_str("fach") != alt.doc.get_str("fach") {
        m.push(Meldung::fehler(
            datei,
            kopf_zeile(text, "fach").or(Some(1)),
            "`fach` lässt sich nicht ändern; die Datei gehört in den Ordner ihres Fachs",
            kopf_regel(art),
        ));
    }
    if art == Art::Leseplan {
        let neu = leseplan::nummern(doc);
        for nr in leseplan::nummern(&alt.doc) {
            if !neu.contains(&nr) {
                m.push(Meldung::warnung(
                    datei,
                    kopf_zeile(text, "abschnitte"),
                    format!("Abschnitt `{nr}` fehlt jetzt; was dazu abgehakt ist, zählt nicht mehr. Eine `nr` wird nie umbenannt und nie wiederverwendet"),
                    regeln::LESEPLAN,
                ));
            }
        }
    }
    if matches!(art, Art::Lernpfad | Art::Aufgabe) {
        let schritte = |t: &str| -> Vec<String> {
            lektion::parse(t)
                .0
                .schritte
                .into_iter()
                .map(|s| s.id)
                .collect()
        };
        let neu = schritte(text);
        for id in schritte(&alt.text) {
            if !id.is_empty() && !neu.contains(&id) {
                m.push(Meldung::warnung(
                    datei,
                    None,
                    format!("Schritt `{id}` fehlt jetzt; die Logs des Nutzers verweisen auf ihn. Eine Schritt-ID wird nie umbenannt und nie wiederverwendet"),
                    regeln::FRONTMATTER,
                ));
            }
        }
    }
}

#[cfg(test)]
mod tests;
