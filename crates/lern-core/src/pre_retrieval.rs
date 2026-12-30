//! The best places for a question before the first model call, by code alone: the free tutor starts
//! with them instead of spending a round on `suche`. Reads the index and never walks a folder.
//!
//! What may go out is decided here for every hit again, on the files as they are now and not on
//! the index, which may be older. In doubt a hit is left out: the tutor still has its tools.

use std::collections::{BTreeSet, HashMap, HashSet};
use std::path::{Path, PathBuf};

use crate::bretter::fachgrenze::Fachgrenze;
use crate::cortex;
use crate::dateien;
use crate::frontmatter::{self, Document};
use crate::index::{self, CortexCacheEintrag, Hit, Index, SearchOptions};
use crate::tutorsicht::Lage;
use crate::{dialog, lesen, pdf, steuerung, Id, Result, Vault};

pub const MAX_TREFFER: usize = 5;
/// Limit of the whole block, marks included.
pub const ZEICHENBUDGET: usize = 3_500;
const AUSZUG_ZEICHEN: usize = 480;
const NOTATION_ZEICHEN: usize = 500;
/// Hits are filtered after the search, so more are fetched than shown.
const KANDIDATEN: usize = 25;
/// A pasted text is no better a question than its start.
const MAX_FRAGE: usize = 1_000;

/// What the turn knows when the question comes in.
#[derive(Debug, Clone, Copy)]
pub struct Anfrage<'a> {
    pub frage: &'a str,
    pub fach_id: Option<&'a str>,
    pub cortex_ordner: Option<&'a str>,
    /// A PDF by its quelle (`Optik/Skript.pdf`) or a file of the vault by its path.
    pub offene_datei_pfad: Option<&'a str>,
    /// Without it the main script of the Cortex counts.
    pub hauptskriptum_quelle: Option<&'a str>,
    pub grenze: &'a Fachgrenze,
    /// Loaded for this turn: it decides what of exams and lessons is still closed.
    pub lage: &'a Lage,
    /// Usually [`MAX_TREFFER`].
    pub max_treffer: usize,
    /// Off when the notation of the Cortex is in the context already.
    pub mit_notation: bool,
}

/// One place, checked and ready to be shown.
#[derive(Debug, Clone, PartialEq)]
pub struct Treffer {
    pub typ: String,
    /// The quelle of a PDF, else the path in the vault.
    pub pfad: String,
    /// Only for files of the vault; a PDF is named by its quelle.
    pub titel: Option<String>,
    pub seite: Option<u32>,
    pub label: Option<String>,
    /// `None` where the text could give something away: then only the place is named.
    pub auszug: Option<String>,
    pub fremdes_fach: bool,
    pub punkte: f64,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct Ergebnis {
    pub treffer: Vec<Treffer>,
    /// The finished `<daten art="kontext_treffer">` block, empty if there is nothing to say.
    pub block: String,
}

/// The best places for `anfrage`. Never an error: without an index, or if what is kept back cannot
/// be told, there is simply nothing, and the turn goes on as it did before.
pub fn sammle(vault: &Vault, index: &Index, anfrage: &Anfrage) -> Ergebnis {
    versuche(vault, index, anfrage).unwrap_or_default()
}

fn versuche(vault: &Vault, index: &Index, a: &Anfrage) -> Result<Ergebnis> {
    let frage: String = a.frage.trim().chars().take(MAX_FRAGE).collect();
    if frage.is_empty() {
        return Ok(Ergebnis::default());
    }
    let cortex_ordner = a.cortex_ordner.or(a.grenze.aktiv.as_deref());
    let cortex = match cortex_ordner {
        Some(o) => index.cortex_cache_fuer_ordner(o)?,
        None => None,
    };
    let schutz = Schutz::laden(vault, a)?;
    let haupt = a.hauptskriptum_quelle.or_else(|| {
        schutz
            .pfade
            .get(cortex.as_ref()?.hauptskriptum.as_deref()?)
            .map(|(_, p)| p.as_str())
    });

    let mut treffer: Vec<(f64, Hit)> = kandidaten(index, &frage, a, haupt)?
        .into_iter()
        .map(|(relevanz, h)| (punkte(a, haupt, &h, relevanz), h))
        .collect();
    treffer.sort_by(|x, y| y.0.total_cmp(&x.0));
    // A heading, a formula and the text of one page are one place, the best of them counts.
    let mut gesehen = HashSet::new();
    treffer
        .retain(|(_, h)| gesehen.insert((h.quelle.as_ref().unwrap_or(&h.pfad).clone(), h.seite)));

    // The longest word tells most: the excerpt is centered on it, not on „kannst“.
    let mut woerter: Vec<&str> = frage.split_whitespace().collect();
    woerter.sort_by_key(|w| std::cmp::Reverse(w.chars().count()));
    let woerter = woerter.join(" ");
    let mut erlaubt = Vec::new();
    for (punkte, hit) in treffer {
        if erlaubt.len() >= a.max_treffer {
            break;
        }
        let fremd = fremd(a, &hit);
        if let Some(t) = schutz.pruefe(index, hit, &woerter)? {
            erlaubt.push(Treffer {
                punkte,
                fremdes_fach: fremd,
                ..t
            });
        }
    }
    let notation = cortex
        .as_ref()
        .filter(|_| a.mit_notation)
        .and_then(|c| schutz.notation(c));
    Ok(formatiere(erlaubt, notation))
}

/// Hits with their relevance from 1 (best) down to 0.
fn kandidaten(
    index: &Index,
    frage: &str,
    a: &Anfrage,
    haupt: Option<&str>,
) -> Result<Vec<(f64, Hit)>> {
    // One search, two would cost the time twice. The strongest push goes to the open PDF; the main
    // script is pushed by its subject and Cortex already.
    let vorn = a.offene_datei_pfad.filter(|p| ist_pdf(p)).or(haupt);
    let opts = SearchOptions {
        fach: a.fach_id.map(str::to_string),
        cortex: a
            .cortex_ordner
            .or(a.grenze.aktiv.as_deref())
            .map(str::to_string),
        hauptskriptum: vorn.map(str::to_string),
        // A guess at a typo is not worth showing unasked, and `suche` still makes it.
        nur_woerter: true,
        ..SearchOptions::default()
    };
    let hits = index.search_weighted(frage, KANDIDATEN, &opts)?;
    let platz = |i: usize| 1.0 - i as f64 / KANDIDATEN as f64;
    Ok((0..).map(platz).zip(hits).collect())
}

/// Where a hit lies counts more than how well it matches: relevance only orders hits of the same
/// kind of place (0.4 is less than the smallest step between two kinds).
fn punkte(a: &Anfrage, haupt: Option<&str>, h: &Hit, relevanz: f64) -> f64 {
    let ort = h.quelle.as_deref().unwrap_or(&h.pfad);
    let ist = |p: Option<&str>| p.is_some_and(|p| gleiche_datei(p, ort));
    let platz = if ist(a.offene_datei_pfad) {
        3.0
    } else if ist(haupt) {
        2.5
    } else if im_fach(a, h) {
        1.5
    } else if fremd(a, h) {
        -1.0
    } else {
        0.0
    };
    let anker = matches!(h.typ.as_deref(), Some("toc" | "formel"));
    platz + f64::from(anker) + 0.4 * relevanz
}

fn im_fach(a: &Anfrage, h: &Hit) -> bool {
    a.fach_id.is_some_and(|f| h.fach.as_deref() == Some(f))
        || [a.cortex_ordner, a.grenze.aktiv.as_deref()]
            .into_iter()
            .flatten()
            .any(|c| im_ordner(h, c))
}

/// Not from the active subject, as far as the index tells. Only lowers and marks a hit; whether a
/// PDF may be opened stays with [`Fachgrenze::fremde`].
// shortcut: a folder that is no subject („Bücher“) counts as another one, because `fremde` walks
// all PDF folders to know. Upgrade once the index knows the folders of the subjects.
fn fremd(a: &Anfrage, h: &Hit) -> bool {
    if im_fach(a, h) || a.grenze.erlaubt.iter().any(|e| im_ordner(h, e)) {
        return false;
    }
    let anderes_fach = matches!((a.fach_id, &h.fach), (Some(f), Some(g)) if f != g);
    let anderer_ordner = a.grenze.aktiv.is_some() && h.quelle.is_some() && h.cortex.is_some();
    anderes_fach || anderer_ordner
}

/// Below a folder of that name, also as a copy deeper down (`Archiv/03-Mechanik/…`).
fn im_ordner(h: &Hit, ordner: &str) -> bool {
    h.cortex.as_deref() == Some(ordner)
        || h.quelle
            .as_deref()
            .is_some_and(|q| format!("/{q}").contains(&format!("/{ordner}/")))
}

fn ist_pdf(p: &str) -> bool {
    p.to_lowercase().ends_with(".pdf")
}

/// `gesucht` may be a plain file name, as a subject names its main script.
fn gleiche_datei(gesucht: &str, ort: &str) -> bool {
    gesucht == ort || (!gesucht.contains('/') && ist_pdf(gesucht) && pdf::name_von(ort) == gesucht)
}

/// What decides whether a hit may be shown, read once for all hits.
struct Schutz<'a> {
    vault: &'a Vault,
    lage: &'a Lage,
    /// File names (lower case) a Cortex saves for a mock exam or names as solutions. Read now;
    /// [`Lage`] knows the saved ones too, as of the start of the turn.
    zu: BTreeSet<String>,
    /// [`dateien::tutor_darf`].
    darf: Box<dyn Fn(&Path) -> bool + 'a>,
    orte: Vec<PathBuf>,
    /// Kind of the known files by path (strictest wins on collision across Datei-Vaults).
    arten: HashMap<String, String>,
    /// Datei-Vault ID and path of the known files by file ID.
    pfade: HashMap<String, (Id, String)>,
    /// Main and secondary scripts of the Cortexe by path.
    skripte: HashSet<String>,
    /// The main script the turn names.
    haupt: Option<&'a str>,
}

impl<'a> Schutz<'a> {
    fn laden(vault: &'a Vault, a: &Anfrage<'a>) -> Result<Schutz<'a>> {
        // From the files, not from `cortex_cache`: a solution marked just now is closed at once.
        let cortexe: Vec<_> = cortex::alle(vault)?
            .into_iter()
            .map(|c| c.angaben)
            .collect();
        let mut arten = HashMap::new();
        let mut pfade = HashMap::new();
        let mut zu = BTreeSet::new();
        for dv in dateien::vaults(vault)? {
            for d in dateien::bekannte_dateien(vault, dv.id)? {
                if let Some(art) = d.art {
                    arten
                        .entry(d.pfad.clone())
                        .and_modify(|alt: &mut String| {
                            if art_rang(&art) > art_rang(alt) {
                                *alt = art.clone();
                            }
                        })
                        .or_insert(art);
                }
                pfade.insert(d.kennung.to_string(), (dv.id, d.pfad));
            }
        }
        let pfad = |id: &Id| pfade.get(&id.to_string()).map(|(_, p)| p);
        for id in cortexe
            .iter()
            .flat_map(|c| c.loesung_zu.keys().chain(&c.aufgespart))
        {
            zu.extend(pfad(id).map(|p| pdf::name_von(p).to_lowercase()));
        }
        let skripte = cortexe
            .iter()
            .flat_map(|c| c.hauptskriptum.iter().chain(&c.zweitskript))
            .filter_map(pfad)
            .cloned()
            .collect();
        Ok(Schutz {
            vault,
            lage: a.lage,
            haupt: a.hauptskriptum_quelle,
            zu,
            darf: Box::new(dateien::tutor_darf(vault)?),
            orte: pdf::orte(vault)?,
            arten,
            pfade,
            skripte,
        })
    }

    /// The hit as it may be shown, `None` if it may not. `punkte` and `fremdes_fach` are not set.
    fn pruefe(&self, index: &Index, h: Hit, woerter: &str) -> Result<Option<Treffer>> {
        match h.typ.as_deref() {
            Some("pdf_seite" | "toc" | "formel") => self.pdf(index, h, woerter),
            _ => Ok(self.datei(&h, woerter)),
        }
    }

    fn pdf(&self, index: &Index, h: Hit, woerter: &str) -> Result<Option<Treffer>> {
        let Some(quelle) = h.quelle.clone().filter(|q| self.pdf_frei(q)) else {
            return Ok(None);
        };
        // Of a sheet, or of a file nobody knows the kind of, only the place: its text may hold a
        // solution, and so may a heading or a formula found in it.
        let auszug = match self.ist_skript(&quelle) {
            true => index
                .pdf_hit_text(&h)?
                .map(|t| index::excerpt_for(&t, woerter, AUSZUG_ZEICHEN)),
            false => None,
        };
        Ok(Some(Treffer {
            typ: h.typ.unwrap_or_default(),
            pfad: quelle,
            titel: None,
            seite: h.seite,
            label: h.label,
            auszug,
            fremdes_fach: false,
            punkte: 0.0,
        }))
    }

    /// May this PDF be named at all? No exam, no solution, and it lies where the tutor may read.
    fn pdf_frei(&self, quelle: &str) -> bool {
        pdf::gueltige_quelle(quelle)
            && !self.name_gesperrt(quelle)
            && self.lesbar(quelle) == Some(true)
    }

    /// Whether the tutor may read every file of this quelle, as the index does not say from which
    /// folder a text came; `None` if there is no such file here.
    fn lesbar(&self, quelle: &str) -> Option<bool> {
        self.orte
            .iter()
            .map(|o| o.join(quelle))
            .filter(|p| std::fs::symlink_metadata(p).is_ok_and(|m| m.is_file()))
            .map(|p| (self.darf)(&p))
            .reduce(|a, b| a && b)
    }

    /// Kept back, a solution or a past exam, by name and kind.
    fn name_gesperrt(&self, quelle: &str) -> bool {
        if steuerung::pdf_verdeckt(&self.zu, quelle)
            || self.lage_verdeckt(quelle)
            || self.arten.get(quelle).map(String::as_str) == Some("altpruefung")
        {
            return true;
        }
        // A main script may be called „Lösungsmethoden.pdf“, he chose it himself.
        !self.gewaehltes_skript(quelle)
            && (vorgeschlagen(quelle) == "altpruefung" || nennt_loesung(quelle))
    }

    /// Asks [`Lage`] as for a source of the vault with this PDF. `steuerung::zurueckgehaltene_pdfs`
    /// would replay all logs once more, which alone takes a third of the time there is.
    fn lage_verdeckt(&self, quelle: &str) -> bool {
        let mut d = Document::new(Id::new(), "quelle", "");
        d.set("datei", quelle);
        !self.lage.sichtbar("quellen/x.md", &d.render())
    }

    fn art(&self, quelle: &str) -> &str {
        self.arten
            .get(quelle)
            .map_or_else(|| vorgeschlagen(quelle), String::as_str)
    }

    fn gewaehltes_skript(&self, quelle: &str) -> bool {
        self.skripte.contains(quelle) || self.haupt == Some(quelle)
    }

    fn ist_skript(&self, quelle: &str) -> bool {
        self.gewaehltes_skript(quelle) || matches!(self.art(quelle), "skript" | "buch")
    }

    /// A Markdown file, by the rules of [`crate::tutorsicht`], as it is on disk now.
    fn datei(&self, h: &Hit, woerter: &str) -> Option<Treffer> {
        if !(self.darf)(&self.vault.path(&h.pfad)) {
            return None;
        }
        let d = lesen::read(self.vault, &h.pfad).ok()?;
        if !self.lage.sichtbar(&d.pfad, &d.inhalt) {
            return None;
        }
        let doc = frontmatter::parse(&d.inhalt).ok();
        let feld = |k: &str| doc.as_ref().and_then(|d| d.get_str(k));
        // A source names its PDF, by the file name alone.
        if feld("datei").is_some_and(|q| {
            let q_name = pdf::name_von(q).to_lowercase();
            let gleich = |(_, p): &&(Id, String)| pdf::name_von(p).to_lowercase() == q_name;
            self.name_gesperrt(q)
                || self.lesbar(q) == Some(false)
                || self.pfade.values().filter(gleich).any(|(dv, p)| {
                    self.name_gesperrt(p)
                        || self.lesbar(p) == Some(false)
                        || !dateien::lesen_erlaubt(self.vault, *dv)
                            .is_ok_and(|f| f(p.rsplit_once('/').map_or("", |(o, _)| o)))
                })
        }) {
            return None;
        }
        let auszug = doc
            .as_ref()
            .filter(|_| Lage::offen(feld("typ")))
            .map(|d| index::excerpt_for(&d.body, woerter, AUSZUG_ZEICHEN));
        Some(Treffer {
            typ: feld("typ").unwrap_or("notiz").to_string(),
            titel: feld("titel").map(str::to_string),
            pfad: d.pfad,
            seite: None,
            label: None,
            auszug,
            fremdes_fach: false,
            punkte: 0.0,
        })
    }

    /// The symbols of the Cortex on one line. An entry that names a file goes out only if that
    /// file may be named; the file itself is never written down.
    fn notation(&self, c: &CortexCacheEintrag) -> Option<String> {
        let dv: Id = c.datei_vault.parse().ok()?;
        let s = dateien::schalter(self.vault, dv, &c.ordner).ok()?;
        if !(s.cortex && s.lesen) || c.notation.is_empty() {
            return None;
        }
        let texte: Vec<(String, String)> = c
            .notation
            .iter()
            .map(|e| {
                let abweichung = e.standard_abweichung.as_deref().unwrap_or_default();
                let text = format!("{} {} {abweichung}", e.symbol, e.bedeutung);
                let quelle = e.quelle.as_deref().unwrap_or_default();
                (text.to_lowercase(), quelle.trim().to_lowercase())
            })
            .collect();
        // First the names that stand there at all: he may know thousands of files.
        let alles: Vec<&str> = texte.iter().flat_map(|(t, q)| [&**t, &**q]).collect();
        let alles = alles.join("\n");
        let mut darf_je_vault = HashMap::new();
        let mut ordner_frei = |dv_id: Id, pfad: &str| {
            let ordner = pfad.rsplit_once('/').map_or("", |(o, _)| o);
            darf_je_vault
                .entry(dv_id)
                .or_insert_with(|| dateien::lesen_erlaubt(self.vault, dv_id).ok())
                .as_ref()
                .is_some_and(|f| f(ordner))
        };
        let mut gesperrt: Vec<String> = self
            .pfade
            .values()
            .map(|(dv_id, p)| (*dv_id, p, pdf::name_von(p).to_lowercase()))
            .filter(|(_, _, name)| nennt_datei(&alles, name))
            .filter(|(dv_id, p, _)| self.name_gesperrt(p) || !ordner_frei(*dv_id, p))
            .map(|(_, _, name)| name)
            .collect();
        gesperrt.extend(
            self.lage
                .verdeckte_pdfs()
                .iter()
                .filter(|name| nennt_datei(&alles, name))
                .cloned(),
        );
        let mut zeile = String::new();
        for (e, (text, quelle)) in c.notation.iter().zip(&texte) {
            // Of a source that is no script by its name nobody knows what it is.
            let unklar = !quelle.is_empty()
                && (nennt_loesung(quelle)
                    || !matches!(vorgeschlagen(quelle), "skript" | "buch")
                    || self.lage_verdeckt(quelle));
            if unklar
                || gesperrt
                    .iter()
                    .any(|n| nennt_datei(quelle, n) || nennt_datei(text, n))
            {
                continue;
            }
            let mut teil = format!("{} = {}", e.symbol, e.bedeutung);
            if let Some(u) = &e.einheit {
                teil.push_str(&format!(" [{u}]"));
            }
            if let Some(abweichung) = &e.standard_abweichung {
                teil.push_str(&format!(" (Abweichung: {abweichung})"));
            }
            let teil = einzeilig(&teil, NOTATION_ZEICHEN);
            if zeile.chars().count() + teil.chars().count() + 2 > NOTATION_ZEICHEN {
                break;
            }
            if !zeile.is_empty() {
                zeile.push_str("; ");
            }
            zeile.push_str(&teil);
        }
        (!zeile.is_empty()).then_some(zeile)
    }
}

/// Strictness order for collisions of the same relative path across Datei-Vaults.
fn art_rang(art: &str) -> u8 {
    match art {
        "altpruefung" => 2,
        "skript" | "buch" => 0,
        _ => 1,
    }
}

/// The kind the app proposes from the names of file and folders.
fn vorgeschlagen(quelle: &str) -> &'static str {
    dateien::vorschlagen(quelle, &[]).0
}

/// The app files a solution like its sheet; here the difference counts.
fn nennt_loesung(quelle: &str) -> bool {
    let q = dateien::gefaltet(quelle);
    ["loesung", "solution", "lsg"].iter().any(|w| q.contains(w))
}

/// Does `text` name this file, with or without its extension? Both lower case.
fn nennt_datei(text: &str, name: &str) -> bool {
    let stamm = name.rsplit_once('.').map_or(name, |(s, _)| s);
    text.contains(name) || (stamm.chars().count() >= 4 && text.contains(stamm))
}

/// Text from a file must not start a line of its own and pass for another hit.
fn einzeilig(text: &str, max: usize) -> String {
    let t = text.split_whitespace().collect::<Vec<_>>().join(" ");
    t.chars().take(max).collect()
}

fn zeile(t: &Treffer) -> String {
    let mut z = format!("- {}", einzeilig(&t.pfad, 300));
    if let Some(s) = t.seite {
        z.push_str(&format!(", S. {s}"));
        if let Some(l) = t.label.as_deref().filter(|l| *l != s.to_string()) {
            z.push_str(&format!(" (gedruckt {})", einzeilig(l, 20)));
        }
    }
    if let Some(titel) = &t.titel {
        z.push_str(&format!(" „{}“", einzeilig(titel, 120)));
    }
    if t.fremdes_fach {
        z.push_str(" (nicht aus dem aktiven Fach)");
    }
    match &t.auszug {
        Some(a) if !a.is_empty() => z.push_str(&format!(": {}", einzeilig(a, 500))),
        _ => z.push_str(" (nur die Stelle)"),
    }
    z
}

/// The block within [`ZEICHENBUDGET`]; a hit that no longer fits is no hit of the result either.
fn formatiere(mut treffer: Vec<Treffer>, notation: Option<String>) -> Ergebnis {
    let notation = notation.map(|n| format!("Notation: {n}"));
    let block = loop {
        let zeilen: Vec<String> = treffer.iter().map(zeile).chain(notation.clone()).collect();
        if zeilen.is_empty() {
            break String::new();
        }
        let block = dialog::datenblock("kontext_treffer", &zeilen.join("\n"));
        if block.chars().count() <= ZEICHENBUDGET || treffer.pop().is_none() {
            break block;
        }
    };
    Ergebnis { treffer, block }
}

#[cfg(test)]
mod tests;
