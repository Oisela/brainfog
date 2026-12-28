//! Notes at a place in a PDF, as real PDF annotations (0.6, P2).
//!
//! A note is a `Text` annotation (the sticky note of Okular and Acrobat): its text is `/Contents`,
//! its ID is `/NM`, who set it is `/T`. The tutor answers in the same note, below what stands
//! there. Every change is appended to the file as an incremental update, so nothing that was in
//! the PDF is rewritten. See `docs/format/pdf-quellen.md`.

use lopdf::{
    decode_text_string, text_string, Dictionary, Document, IncrementalDocument, Object, ObjectId,
};
use serde::Serialize;

use crate::bretter::Wer;
use crate::error::{Error, Result};
use crate::{bruecke, pdf, pdf_anmerkungen, Id, Vault};

pub const MAX_TEXT: usize = 2000;
/// The author of the tutor's notes and the head of his answers.
const TUTOR: &str = "Tutor";
/// Side of the note's icon in PDF points.
const SYMBOL: f32 = 18.0;

/// A note as the app shows it. `x` and `y` are shares of the page from its upper left corner.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "PdfNotiz.ts"))]
pub struct Notiz {
    /// `/NM` of the annotation; what the log calls `notiz`.
    pub notiz: String,
    pub seite: u32,
    pub x: f64,
    pub y: f64,
    pub text: String,
    /// Who set it. An answer of the tutor does not change this.
    pub wer: Wer,
}

fn abgelehnt(text: impl Into<String>) -> Error {
    Error::Rejected(text.into())
}

fn kaputt(e: impl std::fmt::Display) -> Error {
    abgelehnt(format!("Das PDF lässt sich nicht lesen oder ändern ({e})."))
}

fn lade(bytes: &[u8]) -> Result<Document> {
    let doc = Document::load_mem(bytes).map_err(kaputt)?;
    if doc.is_encrypted() || doc.was_encrypted() {
        return Err(abgelehnt(
            "Das PDF ist verschlüsselt; Notizen gehen dort nicht.",
        ));
    }
    Ok(doc)
}

fn text_pruefen(text: &str) -> Result<&str> {
    let text = text.trim_start_matches('\u{FEFF}').trim();
    match text.chars().count() {
        1..=MAX_TEXT => Ok(text),
        _ => Err(abgelehnt(format!(
            "`text` braucht 1 bis {MAX_TEXT} Zeichen."
        ))),
    }
}

/// The visible box of a page (`/CropBox`, else `/MediaBox`, also inherited) as x0, y0, x1, y1.
pub(crate) fn rahmen(doc: &Document, seite: ObjectId) -> Option<[f32; 4]> {
    let mut knoten = doc.get_dictionary(seite).ok()?;
    // A page tree deeper than this is a loop.
    for _ in 0..32 {
        for k in [&b"CropBox"[..], b"MediaBox"] {
            let zahlen = knoten
                .get_deref(k, doc)
                .and_then(Object::as_array)
                .ok()
                .and_then(|a| {
                    a.iter()
                        .map(|o| doc.dereference(o).ok()?.1.as_float().ok())
                        .collect::<Option<Vec<f32>>>()
                });
            if let Some(&[a, b, c, d]) = zahlen.as_deref() {
                if [a, b, c, d].into_iter().all(f32::is_finite)
                    && (a - c).abs() > 0.0
                    && (b - d).abs() > 0.0
                {
                    return Some([a.min(c), b.min(d), a.max(c), b.max(d)]);
                }
            }
        }
        knoten = knoten.get_deref(b"Parent", doc).ok()?.as_dict().ok()?;
    }
    None
}

fn aus(doc: &Document, seite: u32, id: ObjectId, a: &Dictionary) -> Option<Notiz> {
    if a.get(b"Subtype").and_then(Object::as_name).ok()? != b"Text" {
        return None;
    }
    let text = |k: &[u8]| {
        a.get_deref(k, doc)
            .ok()
            .and_then(|o| decode_text_string(o).ok())
    };
    let rect: Vec<f32> = a
        .get_deref(b"Rect", doc)
        .and_then(Object::as_array)
        .ok()?
        .iter()
        .map(|o| doc.dereference(o).ok()?.1.as_float().ok())
        .collect::<Option<_>>()?;
    let &[x0, y0, x1, y1] = rect.as_slice() else {
        return None;
    };
    if ![x0, y0, x1, y1].into_iter().all(f32::is_finite) {
        return None;
    }
    let [bx0, by0, bx1, by1] = rahmen(doc, id)?;
    let anteil = |n: f32, von: f32| {
        let r = n / von;
        if r.is_finite() {
            f64::from(r.clamp(0.0, 1.0))
        } else {
            0.0
        }
    };
    Some(Notiz {
        notiz: text(b"NM").filter(|n| !n.trim_start_matches('\u{FEFF}').is_empty())?,
        seite,
        // shortcut: a page with `/Rotate` gets its notes at the unrotated place; turn the point when such a PDF shows up.
        x: anteil(x0.min(x1) - bx0, bx1 - bx0),
        y: anteil(by1 - y0.max(y1), by1 - by0),
        text: text(b"Contents").unwrap_or_default(),
        wer: if text(b"T").as_deref() == Some(TUTOR) {
            Wer::Tutor
        } else {
            Wer::Ich
        },
    })
}

/// Every note with its annotation, where that is an object of its own (ours always are).
fn alle(doc: &Document) -> Vec<(Notiz, Option<ObjectId>)> {
    let mut liste = Vec::new();
    for (nr, seite) in doc.get_pages() {
        let Ok(seite_dict) = doc.get_dictionary(seite) else {
            continue;
        };
        let Ok(eintraege) = seite_dict
            .get_deref(b"Annots", doc)
            .and_then(Object::as_array)
        else {
            continue;
        };
        for e in eintraege {
            let (id, dict) = match e {
                Object::Reference(id) => (Some(*id), doc.get_dictionary(*id).ok()),
                Object::Dictionary(d) => (None, Some(d)),
                _ => (None, None),
            };
            if let Some(n) = dict.and_then(|d| aus(doc, nr, seite, d)) {
                liste.push((n, id));
            }
        }
    }
    liste
}

/// The notes of a PDF, page by page. Notes of other programs count if they carry a name (`/NM`).
pub fn liste(bytes: &[u8]) -> Result<Vec<Notiz>> {
    Ok(alle(&lade(bytes)?).into_iter().map(|(n, _)| n).collect())
}

fn speichere(mut inc: IncrementalDocument) -> Result<Vec<u8>> {
    let seiten = inc.get_prev_documents().get_pages().len();
    let mut aus = Vec::new();
    inc.save_to(&mut aus).map_err(kaputt)?;
    gegenlesen(aus, seiten)
}

/// Read back before anything is written: a save that does not load with all its pages must never
/// replace his script (audit 0.6, finding 17).
fn gegenlesen(aus: Vec<u8>, seiten: usize) -> Result<Vec<u8>> {
    match Document::load_mem(&aus) {
        Ok(d) if d.get_pages().len() == seiten => Ok(aus),
        _ => Err(abgelehnt(
            "Das PDF ließe sich nach der Änderung nicht mehr lesen; es bleibt, wie es war.",
        )),
    }
}

/// Appends the annotation `id` to the `/Annots` of a page, whichever form they have.
fn haenge_an(inc: &mut IncrementalDocument, seite: ObjectId, id: ObjectId) -> Result<()> {
    let annots = inc
        .get_prev_documents()
        .get_dictionary(seite)
        .map_err(kaputt)?
        .get(b"Annots")
        .ok()
        .and_then(|o| o.as_reference().ok());
    let ziel = annots.unwrap_or(seite);
    inc.opt_clone_object_to_new_document(ziel).map_err(kaputt)?;
    let objekt = inc.new_document.get_object_mut(ziel).map_err(kaputt)?;
    match (annots, objekt) {
        (Some(_), Object::Array(a)) => a.push(id.into()),
        (None, Object::Dictionary(d)) => match d.get_mut(b"Annots") {
            Ok(Object::Array(a)) => a.push(id.into()),
            _ => d.set("Annots", vec![Object::from(id)]),
        },
        _ => return Err(abgelehnt("Die Anmerkungen dieser Seite sind beschädigt.")),
    }
    Ok(())
}

fn anmerkung(seite: ObjectId, rahmen: [f32; 4], n: &Notiz) -> Dictionary {
    let [x0, y0, x1, y1] = rahmen;
    let links = x0 + n.x as f32 * (x1 - x0);
    let oben = y1 - n.y as f32 * (y1 - y0);
    let mut d = Dictionary::new();
    d.set("Type", Object::Name(b"Annot".to_vec()));
    d.set("Subtype", Object::Name(b"Text".to_vec()));
    d.set("P", seite);
    d.set(
        "Rect",
        vec![
            links.into(),
            (oben - SYMBOL).into(),
            (links + SYMBOL).into(),
            oben.into(),
        ],
    );
    d.set("NM", text_string(&n.notiz));
    d.set("Contents", text_string(&n.text));
    d.set(
        "T",
        text_string(if n.wer == Wer::Tutor { TUTOR } else { "Ich" }),
    );
    d.set("Name", Object::Name(b"Comment".to_vec()));
    // Print, and as every note: the icon neither zooms nor turns with the page.
    d.set("F", 28);
    d.set("C", vec![1.0f32.into(), 0.82f32.into(), 0.0f32.into()]);
    d
}

/// Sets a note on `seite` (from 1). Without a place it goes to the right margin, below the notes
/// already on that page. Returns the new bytes of the PDF and the note.
pub fn setze(
    bytes: &[u8],
    seite: u32,
    ort: Option<(f64, f64)>,
    text: &str,
    wer: Wer,
) -> Result<(Vec<u8>, Notiz)> {
    let text = text_pruefen(text)?;
    let doc = lade(bytes)?;
    let seiten = doc.get_pages();
    let seite_id = *seiten.get(&seite).ok_or_else(|| {
        abgelehnt(format!(
            "Seite {seite} gibt es nicht; das PDF hat {} Seiten.",
            seiten.len()
        ))
    })?;
    let rahmen = rahmen(&doc, seite_id)
        .ok_or_else(|| abgelehnt(format!("Seite {seite} nennt ihre Größe nicht.")))?;
    let (x, y) = match ort {
        Some((x, y)) if (0.0..=1.0).contains(&x) && (0.0..=1.0).contains(&y) => (x, y),
        Some(_) => return Err(abgelehnt("`x` und `y` sind Anteile der Seite von 0 bis 1.")),
        None => {
            let schon = alle(&doc).iter().filter(|(n, _)| n.seite == seite).count();
            (0.92, (0.06 + 0.05 * schon as f64).min(0.9))
        }
    };
    let notiz = Notiz {
        notiz: Id::new().to_string(),
        seite,
        x,
        y,
        text: text.to_string(),
        wer,
    };
    let mut inc = IncrementalDocument::create_from(bytes.to_vec(), doc);
    let id = inc
        .new_document
        .add_object(anmerkung(seite_id, rahmen, &notiz));
    haenge_an(&mut inc, seite_id, id)?;
    Ok((speichere(inc)?, notiz))
}

fn finde_notiz(doc: &Document, notiz: &str) -> Result<(Notiz, ObjectId)> {
    let (n, id) = alle(doc)
        .into_iter()
        .find(|(n, _)| n.notiz == notiz)
        .ok_or_else(|| abgelehnt(format!("Eine Notiz {notiz} gibt es in diesem PDF nicht.")))?;
    let id = id.ok_or_else(|| {
        abgelehnt("Diese Notiz stammt aus einem anderen Programm und lässt sich hier nicht ändern.")
    })?;
    Ok((n, id))
}

/// The tutor answers in the note `notiz`: his text goes below what stands there.
pub fn antworte(bytes: &[u8], notiz: &str, text: &str) -> Result<(Vec<u8>, Notiz)> {
    let text = text_pruefen(text)?;
    let doc = lade(bytes)?;
    let (mut n, id) = finde_notiz(&doc, notiz)?;
    n.text = format!("{}\n\n{TUTOR}: {text}", n.text);
    let mut inc = IncrementalDocument::create_from(bytes.to_vec(), doc);
    schreibe_text(&mut inc, id, &n.text)?;
    Ok((speichere(inc)?, n))
}

/// Replaces the text of note `notiz` in the PDF.
pub fn bearbeite(bytes: &[u8], notiz: &str, text: &str) -> Result<(Vec<u8>, Notiz)> {
    let text = text_pruefen(text)?;
    let doc = lade(bytes)?;
    let (mut n, id) = finde_notiz(&doc, notiz)?;
    n.text = text.to_string();
    let mut inc = IncrementalDocument::create_from(bytes.to_vec(), doc);
    schreibe_text(&mut inc, id, &n.text)?;
    Ok((speichere(inc)?, n))
}

/// Removes note `notiz` from its page's `/Annots` array in an incremental update.
pub fn loesche(bytes: &[u8], notiz: &str) -> Result<Vec<u8>> {
    let doc = lade(bytes)?;
    let (n, id) = finde_notiz(&doc, notiz)?;
    let seite_id = *doc
        .get_pages()
        .get(&n.seite)
        .ok_or_else(|| abgelehnt("Die Seite der Notiz fehlt im PDF."))?;
    let mut inc = IncrementalDocument::create_from(bytes.to_vec(), doc);
    let annots_ref = inc
        .get_prev_documents()
        .get_dictionary(seite_id)
        .map_err(kaputt)?
        .get(b"Annots")
        .ok()
        .and_then(|o| o.as_reference().ok());
    let ziel = annots_ref.unwrap_or(seite_id);
    inc.opt_clone_object_to_new_document(ziel).map_err(kaputt)?;
    let objekt = inc.new_document.get_object_mut(ziel).map_err(kaputt)?;
    let eintraege = match (annots_ref, objekt) {
        (Some(_), Object::Array(a)) => a,
        (None, Object::Dictionary(d)) => match d.get_mut(b"Annots") {
            Ok(Object::Array(a)) => a,
            _ => return Err(abgelehnt("Die Anmerkungen dieser Seite sind beschädigt.")),
        },
        _ => return Err(abgelehnt("Die Anmerkungen dieser Seite sind beschädigt.")),
    };
    eintraege.retain(|o| !matches!(o, Object::Reference(r) if *r == id));
    speichere(inc)
}

fn schreibe_text(inc: &mut IncrementalDocument, id: ObjectId, text: &str) -> Result<()> {
    inc.opt_clone_object_to_new_document(id).map_err(kaputt)?;
    inc.new_document
        .get_dictionary_mut(id)
        .map_err(kaputt)?
        .set("Contents", text_string(text));
    Ok(())
}

/// The app saves what he drew from the bytes it opened. A note set since then (by the tutor,
/// while the PDF was open) is not in them: this carries the notes of `alt` over into `neu`, so
/// saving a stroke never deletes a note. `None`: nothing to carry over.
pub fn uebernimm(alt: &[u8], neu: &[u8]) -> Result<Option<Vec<u8>>> {
    // A file on disk that is no PDF holds no notes to lose.
    let Ok(alt_doc) = lade(alt) else {
        return Ok(None);
    };
    let alte = alle(&alt_doc);
    if alte.is_empty() {
        return Ok(None);
    }
    let doc = lade(neu)?;
    let neue = alle(&doc);
    let seiten = doc.get_pages();
    let mut inc = IncrementalDocument::create_from(neu.to_vec(), doc);
    let mut geaendert = false;
    for (n, _) in alte {
        match neue.iter().find(|(m, _)| m.notiz == n.notiz) {
            Some((m, _)) if m.text == n.text => {}
            Some((_, Some(id))) => {
                schreibe_text(&mut inc, *id, &n.text)?;
                geaendert = true;
            }
            // Written into the page by another program: such a note cannot change here.
            Some((_, None)) => {}
            None => {
                let seite = *seiten
                    .get(&n.seite)
                    .ok_or_else(|| abgelehnt("Die Seite einer Notiz fehlt im neuen PDF."))?;
                let rahmen = rahmen(inc.get_prev_documents(), seite)
                    .ok_or_else(|| abgelehnt("Die Seite einer Notiz nennt ihre Größe nicht."))?;
                let id = inc.new_document.add_object(anmerkung(seite, rahmen, &n));
                haenge_an(&mut inc, seite, id)?;
                geaendert = true;
            }
        }
    }
    if geaendert {
        speichere(inc).map(Some)
    } else {
        Ok(None)
    }
}

/// `@Tutor` anywhere in a note asks the tutor (case does not matter).
pub fn fragt_tutor(text: &str) -> bool {
    text.to_lowercase().contains("@tutor")
}

/// What the tutor is sent for a note with `@Tutor`: one line with all `pdf_notiz` needs to
/// answer in it. It stands in the chat, so it stays short.
pub fn frage_an_tutor(quelle: &str, n: &Notiz) -> String {
    format!(
        "PDF-Notiz ({quelle}, Seite {}, `notiz` {}): {}",
        n.seite, n.notiz, n.text
    )
}

/// [`setze`] in the PDF `quelle` of the vault: read, change and write under the write lock, so
/// the app and the tutor never write over each other. `vor` runs with the note right before the
/// write (the tutor's trail); its error leaves the file as it was. The original is backed up
/// before the first change.
pub fn setze_in(
    vault: &Vault,
    quelle: &str,
    seite: u32,
    ort: Option<(f64, f64)>,
    text: &str,
    wer: Wer,
    vor: impl FnOnce(&Notiz) -> Result<()>,
) -> Result<Notiz> {
    aendere(vault, quelle, |b| setze(b, seite, ort, text, wer), vor)
}

/// [`antworte`] in the PDF `quelle` of the vault, locked as [`setze_in`].
pub fn antworte_in(
    vault: &Vault,
    quelle: &str,
    notiz: &str,
    text: &str,
    vor: impl FnOnce(&Notiz) -> Result<()>,
) -> Result<Notiz> {
    aendere(vault, quelle, |b| antworte(b, notiz, text), vor)
}

/// [`bearbeite`] in the PDF `quelle` of the vault, locked as [`setze_in`].
pub fn bearbeite_in(
    vault: &Vault,
    quelle: &str,
    notiz: &str,
    text: &str,
    vor: impl FnOnce(&Notiz) -> Result<()>,
) -> Result<Notiz> {
    aendere(vault, quelle, |b| bearbeite(b, notiz, text), vor)
}

/// [`loesche`] in the PDF `quelle` of the vault, locked as [`setze_in`].
pub fn loesche_in(vault: &Vault, quelle: &str, notiz: &str) -> Result<()> {
    aendere(vault, quelle, |b| Ok((loesche(b, notiz)?, ())), |_| Ok(()))
}

fn aendere<T>(
    vault: &Vault,
    quelle: &str,
    aendern: impl FnOnce(&[u8]) -> Result<(Vec<u8>, T)>,
    vor: impl FnOnce(&T) -> Result<()>,
) -> Result<T> {
    let _sperre = bruecke::sperre_nehmen(vault)?;
    let (bytes, ergebnis) = aendern(&pdf::lies(vault, quelle)?)?;
    vor(&ergebnis)?;
    pdf_anmerkungen::schreibe_aktuell(vault, quelle, &bytes)?;
    Ok(ergebnis)
}

#[cfg(test)]
mod tests {
    use super::*;
    use lopdf::dictionary;

    /// A PDF of two A4 pages; the second inherits its size and has `/Annots` as an own object.
    fn zwei_seiten() -> Vec<u8> {
        let mut doc = Document::with_version("1.5");
        let pages = doc.new_object_id();
        let fremd = doc.add_object(dictionary! {
            "Type" => "Annot", "Subtype" => "Highlight", "Rect" => vec![0.into(), 0.into(), 9.into(), 9.into()],
        });
        let annots = doc.add_object(vec![Object::from(fremd)]);
        let eins = doc.add_object(dictionary! {
            "Type" => "Page", "Parent" => pages,
            "MediaBox" => vec![0.into(), 0.into(), 600.into(), 800.into()],
        });
        let zwei =
            doc.add_object(dictionary! { "Type" => "Page", "Parent" => pages, "Annots" => annots });
        doc.objects.insert(
            pages,
            dictionary! {
                "Type" => "Pages", "Kids" => vec![eins.into(), zwei.into()], "Count" => 2,
                "MediaBox" => vec![0.into(), 0.into(), 595.into(), 842.into()],
            }
            .into(),
        );
        let katalog = doc.add_object(dictionary! { "Type" => "Catalog", "Pages" => pages });
        doc.trailer.set("Root", katalog);
        let mut bytes = Vec::new();
        doc.save_to(&mut bytes).unwrap();
        bytes
    }

    #[test]
    fn a_note_is_set_at_its_place_and_read_back_and_the_original_bytes_stay() {
        let pdf = zwei_seiten();
        let (mit, n) = setze(&pdf, 1, Some((0.25, 0.5)), " woher kommt 4π? ", Wer::Ich).unwrap();
        // Appended only: the PDF as it was is the beginning of the new one.
        assert!(mit.starts_with(&pdf) && mit.len() > pdf.len());
        assert_eq!(n.text, "woher kommt 4π?");
        let gelesen = liste(&mit).unwrap();
        assert_eq!(gelesen.len(), 1);
        assert_eq!(gelesen[0].notiz, n.notiz);
        assert_eq!((gelesen[0].seite, gelesen[0].wer), (1, Wer::Ich));
        assert_eq!(gelesen[0].text, "woher kommt 4π?");
        assert!((gelesen[0].x - 0.25).abs() < 1e-3 && (gelesen[0].y - 0.5).abs() < 1e-3);

        // A real sticky note, as Okular reads it: 600 x 800 points, upper left corner at the place.
        let doc = Document::load_mem(&mit).unwrap();
        let seite = doc.get_pages()[&1];
        let a = doc.get_page_annotations(seite).unwrap()[0];
        assert_eq!(a.get(b"Subtype").unwrap().as_name().unwrap(), b"Text");
        let rect: Vec<f32> = a
            .get(b"Rect")
            .unwrap()
            .as_array()
            .unwrap()
            .iter()
            .map(|o| o.as_float().unwrap())
            .collect();
        assert_eq!(rect, [150.0, 382.0, 168.0, 400.0]);
    }

    #[test]
    fn the_tutor_sets_notes_below_each_other_and_answers_in_the_same_note() {
        let pdf = zwei_seiten();
        // Page 2 inherits its size and keeps the annotation it had.
        let (pdf, eins) = setze(
            &pdf,
            2,
            None,
            "Hier ist der Satz von Gauß wichtig.",
            Wer::Tutor,
        )
        .unwrap();
        let (pdf, zwei) = setze(&pdf, 2, None, "Zweite", Wer::Tutor).unwrap();
        assert_eq!(eins.wer, Wer::Tutor);
        assert!(zwei.y > eins.y);
        let doc = Document::load_mem(&pdf).unwrap();
        assert_eq!(
            doc.get_page_annotations(doc.get_pages()[&2]).unwrap().len(),
            3
        );

        let (pdf, frage) = setze(
            &pdf,
            1,
            Some((0.1, 0.1)),
            "@Tutor woher kommt der Faktor 4π?",
            Wer::Ich,
        )
        .unwrap();
        let (pdf, beantwortet) = antworte(&pdf, &frage.notiz, "Aus der Kugeloberfläche.").unwrap();
        assert_eq!(
            beantwortet.text,
            "@Tutor woher kommt der Faktor 4π?\n\nTutor: Aus der Kugeloberfläche."
        );
        let gelesen = liste(&pdf).unwrap();
        assert_eq!(gelesen.len(), 3);
        // Same note, same place, still his.
        assert_eq!(gelesen[0].notiz, frage.notiz);
        assert_eq!(gelesen[0].text, beantwortet.text);
        assert!((gelesen[0].x - frage.x).abs() < 1e-3 && gelesen[0].wer == Wer::Ich);
    }

    /// Audit 0.6, finding 17: a real script of pdfLaTeX (object streams, an xref stream) takes a
    /// note and an answer, reads back with both, keeps its pages and its bytes in front.
    #[test]
    fn a_note_in_a_real_pdflatex_script_reads_back() {
        let pdf = include_bytes!("testdaten/pdflatex.pdf");
        assert!(pdf.windows(7).any(|w| w == b"/ObjStm") && pdf.windows(5).any(|w| w == b"/XRef"));
        let (mit, n) = setze(pdf, 1, Some((0.3, 0.2)), "@Tutor woher kommt 4π?", Wer::Ich).unwrap();
        let (mit, _) = antworte(&mit, &n.notiz, "Aus der Kugelfläche.").unwrap();
        assert!(mit.starts_with(pdf));
        let doc = Document::load_mem(&mit).unwrap();
        assert_eq!(doc.get_pages().len(), 2);
        let gelesen = liste(&mit).unwrap();
        assert_eq!(gelesen.len(), 1);
        assert_eq!(
            gelesen[0].text,
            "@Tutor woher kommt 4π?\n\nTutor: Aus der Kugelfläche."
        );
        // Saving what the app opened before keeps the note, also on this file.
        assert!(uebernimm(&mit, pdf).unwrap().is_some());
    }

    #[test]
    fn bytes_that_do_not_read_back_are_refused() {
        assert!(matches!(
            gegenlesen(b"%PDF-1.5\nkaputt\n".to_vec(), 2),
            Err(Error::Rejected(_))
        ));
        let pdf = zwei_seiten();
        assert!(matches!(
            gegenlesen(pdf.clone(), 3),
            Err(Error::Rejected(_))
        ));
        assert_eq!(gegenlesen(pdf.clone(), 2).unwrap(), pdf);
    }

    #[test]
    fn what_cannot_be_is_refused() {
        let pdf = zwei_seiten();
        let nein = |r: Result<(Vec<u8>, Notiz)>| matches!(r, Err(Error::Rejected(_)));
        assert!(nein(setze(&pdf, 3, None, "x", Wer::Tutor)));
        assert!(nein(setze(&pdf, 0, None, "x", Wer::Tutor)));
        assert!(nein(setze(&pdf, 1, None, "  ", Wer::Tutor)));
        assert!(nein(setze(
            &pdf,
            1,
            None,
            &"x".repeat(MAX_TEXT + 1),
            Wer::Tutor
        )));
        assert!(nein(setze(&pdf, 1, Some((1.5, 0.0)), "x", Wer::Tutor)));
        assert!(nein(setze(
            b"%PDF-1.4\nkein pdf\n",
            1,
            None,
            "x",
            Wer::Tutor
        )));
        assert!(nein(antworte(&pdf, "gibt-es-nicht", "x")));
    }

    #[test]
    fn saving_older_bytes_keeps_the_notes_set_since() {
        let offen = zwei_seiten();
        let (platte, frage) =
            setze(&offen, 1, Some((0.1, 0.1)), "@Tutor warum?", Wer::Ich).unwrap();
        // The app opened the PDF here; then the tutor answered and set a note of his own.
        let (spaeter, _) = antworte(&platte, &frage.notiz, "Darum.").unwrap();
        let (spaeter, eigene) = setze(&spaeter, 2, None, "Wichtig", Wer::Tutor).unwrap();

        let gerettet = uebernimm(&spaeter, &platte)
            .unwrap()
            .expect("notes to carry over");
        assert!(gerettet.starts_with(&platte));
        let n = liste(&gerettet).unwrap();
        assert_eq!(n.len(), 2);
        assert_eq!(n[0].text, "@Tutor warum?\n\nTutor: Darum.");
        assert_eq!(
            (&n[1].notiz, &n[1].text, n[1].seite, n[1].wer),
            (&eigene.notiz, &eigene.text, 2, Wer::Tutor)
        );
        assert!((n[1].y - eigene.y).abs() < 1e-3);

        // Nothing to do: the same notes, no notes, or no PDF on disk.
        assert_eq!(uebernimm(&spaeter, &spaeter).unwrap(), None);
        assert_eq!(uebernimm(&offen, &platte).unwrap(), None);
        assert_eq!(
            uebernimm(b"%PDF-1.4\nalt\n", b"%PDF-1.4\nneu\n").unwrap(),
            None
        );
    }

    #[test]
    fn at_tutor_asks_the_tutor_with_the_way_to_answer() {
        assert!(fragt_tutor("@Tutor woher?"));
        assert!(fragt_tutor("Hm, @tutor: woher?"));
        assert!(!fragt_tutor("Der Tutor sagte das."));
        let n = Notiz {
            notiz: "N1".into(),
            seite: 42,
            x: 0.0,
            y: 0.0,
            text: "@Tutor woher kommt der Faktor 4π?".into(),
            wer: Wer::Ich,
        };
        let f = frage_an_tutor("Optik/Skript.pdf", &n);
        assert!(f.contains("Seite 42") && f.contains("Faktor 4π") && f.contains("`notiz` N1"));
    }

    #[test]
    fn notes_go_into_the_file_of_the_device_with_a_backup_of_the_original() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(&dir.path().join("v")).unwrap();
        let uni = dir.path().join("uni");
        std::fs::create_dir_all(&uni).unwrap();
        pdf::ordner_hinzufuegen(&vault, &uni).unwrap();
        let original = zwei_seiten();
        std::fs::write(uni.join("Skript.pdf"), &original).unwrap();

        let n = setze_in(&vault, "Skript.pdf", 2, None, "Wichtig", Wer::Tutor, |_| {
            Ok(())
        })
        .unwrap();
        assert_eq!(
            std::fs::read(uni.join("Skript.original.pdf")).unwrap(),
            original
        );
        // An answer changes a note that is on disk: it must not be taken for an older state.
        antworte_in(&vault, "Skript.pdf", &n.notiz, "Noch etwas.", |_| Ok(())).unwrap();
        let lies = || liste(&pdf::lies(&vault, "Skript.pdf").unwrap()).unwrap();
        let gelesen = lies();
        assert_eq!(gelesen.len(), 1);
        assert_eq!(gelesen[0].text, "Wichtig\n\nTutor: Noch etwas.");

        // The app saves a stroke from the bytes it opened before the note: refused, the note stays.
        let alt = pdf_anmerkungen::stand(&original);
        assert!(pdf_anmerkungen::schreibe(&vault, "Skript.pdf", &original, &alt).is_err());
        assert_eq!(lies(), gelesen);
        // What fails before the write (the tutor's trail) leaves the file as it was.
        let nein = |_: &Notiz| Err(abgelehnt("nein"));
        assert!(setze_in(&vault, "Skript.pdf", 1, None, "x", Wer::Tutor, nein).is_err());
        assert_eq!(lies(), gelesen);
        assert!(setze_in(&vault, "fehlt.pdf", 1, None, "x", Wer::Tutor, |_| Ok(())).is_err());
    }

    /// The app and the tutor write the same file: each read, change and write waits for the
    /// other, so the app saving older bytes right then cannot lose the tutor's note.
    #[test]
    fn the_tutor_and_the_app_wait_for_each_other_under_the_write_lock() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(&dir.path().join("v")).unwrap();
        let uni = dir.path().join("uni");
        std::fs::create_dir_all(&uni).unwrap();
        pdf::ordner_hinzufuegen(&vault, &uni).unwrap();
        let original = zwei_seiten();
        std::fs::write(uni.join("Skript.pdf"), &original).unwrap();

        let sperre = bruecke::sperre_nehmen(&vault).unwrap();
        let (tx, rx) = std::sync::mpsc::channel();
        let schreiber = [true, false].map(|tutor| {
            let (v, tx, alt) = (
                Vault::open(vault.root()).unwrap(),
                tx.clone(),
                original.clone(),
            );
            std::thread::spawn(move || {
                if tutor {
                    setze_in(&v, "Skript.pdf", 1, None, "Wichtig", Wer::Tutor, |_| Ok(())).unwrap();
                } else {
                    // After the note it is refused, before it the note follows: either way it stays.
                    let _ = pdf_anmerkungen::schreibe(
                        &v,
                        "Skript.pdf",
                        &alt,
                        &pdf_anmerkungen::stand(&alt),
                    );
                }
                tx.send(()).unwrap();
            })
        });
        assert!(
            rx.recv_timeout(std::time::Duration::from_millis(150))
                .is_err(),
            "both writers wait"
        );
        assert_eq!(std::fs::read(uni.join("Skript.pdf")).unwrap(), original);
        drop(sperre);
        schreiber.into_iter().for_each(|s| s.join().unwrap());
        // Whoever came first: the note is in the file.
        let gelesen = liste(&pdf::lies(&vault, "Skript.pdf").unwrap()).unwrap();
        assert_eq!(gelesen.len(), 1);
        assert_eq!(gelesen[0].text, "Wichtig");
    }

    #[test]
    fn a_note_can_be_edited_and_deleted_on_direct_and_indirect_annots_pages() {
        let pdf = zwei_seiten();
        let (pdf, eins) = setze(&pdf, 1, Some((0.2, 0.3)), "Ersttext", Wer::Ich).unwrap();
        let (pdf, zwei) = setze(&pdf, 2, Some((0.4, 0.5)), "Zweittext", Wer::Ich).unwrap();

        let (pdf, geaendert) = bearbeite(&pdf, &eins.notiz, "  Neu  ").unwrap();
        assert_eq!(geaendert.text, "Neu");
        assert!(bearbeite(&pdf, &eins.notiz, "   ").is_err());
        assert!(bearbeite(&pdf, "gibt-es-nicht", "Neu").is_err());

        let nach_edit = liste(&pdf).unwrap();
        assert_eq!(nach_edit.len(), 2);
        assert_eq!(nach_edit[0].text, "Neu");

        // Page 1 (inline /Annots) and Page 2 (indirect /Annots array) both delete cleanly.
        let pdf = loesche(&pdf, &eins.notiz).unwrap();
        assert_eq!(
            liste(&pdf)
                .unwrap()
                .iter()
                .map(|n| &n.notiz)
                .collect::<Vec<_>>(),
            [&zwei.notiz]
        );
        let pdf = loesche(&pdf, &zwei.notiz).unwrap();
        assert!(liste(&pdf).unwrap().is_empty());
        // The foreign Highlight annotation on page 2 remains untouched.
        let doc = Document::load_mem(&pdf).unwrap();
        assert_eq!(
            doc.get_page_annotations(doc.get_pages()[&2]).unwrap().len(),
            1
        );
        assert!(loesche(&pdf, &zwei.notiz).is_err());

        // Incremental edit & delete also work on real pdflatex PDFs with object/xref streams.
        let real = include_bytes!("testdaten/pdflatex.pdf");
        let (real, rn) = setze(real, 1, Some((0.25, 0.25)), "Alt", Wer::Ich).unwrap();
        let (real, _) = bearbeite(&real, &rn.notiz, "Geändert").unwrap();
        assert_eq!(liste(&real).unwrap()[0].text, "Geändert");
        let real = loesche(&real, &rn.notiz).unwrap();
        assert!(liste(&real).unwrap().is_empty());
    }

    #[test]
    fn empty_corrupt_and_extreme_page_inputs_return_clean_errors() {
        for kaputt_bytes in [
            &b""[..],
            &b"\xEF\xBB\xBF%PDF-1.4\r\nkaputt\r\n"[..],
            &[0xff, 0x00, 0xfe, 0x01],
        ] {
            assert!(matches!(liste(kaputt_bytes), Err(Error::Rejected(_))));
            assert!(matches!(
                setze(kaputt_bytes, 1, None, "Hallo", Wer::Ich),
                Err(Error::Rejected(_))
            ));
            assert!(matches!(
                antworte(kaputt_bytes, "id", "Antwort"),
                Err(Error::Rejected(_))
            ));
            assert!(matches!(
                bearbeite(kaputt_bytes, "id", "Neu"),
                Err(Error::Rejected(_))
            ));
            assert!(matches!(
                loesche(kaputt_bytes, "id"),
                Err(Error::Rejected(_))
            ));
        }

        let pdf = zwei_seiten();
        assert!(matches!(
            setze(&pdf, 0, None, "x", Wer::Ich),
            Err(Error::Rejected(_))
        ));
        assert!(matches!(
            setze(&pdf, u32::MAX, None, "x", Wer::Ich),
            Err(Error::Rejected(_))
        ));
        assert!(matches!(
            setze(&pdf, 1, Some((f64::NAN, 0.5)), "x", Wer::Ich),
            Err(Error::Rejected(_))
        ));
        assert!(matches!(
            setze(&pdf, 1, None, "\u{FEFF}   \r\n", Wer::Ich),
            Err(Error::Rejected(_))
        ));
        assert_eq!(uebernimm(b"", &pdf).unwrap(), None);
        let (mit, _) = setze(&pdf, 1, None, "Bleibt", Wer::Ich).unwrap();
        assert!(matches!(uebernimm(&mit, b""), Err(Error::Rejected(_))));
    }

    #[test]
    fn bom_crlf_and_multibyte_utf8_roundtrip_and_zero_box_is_skipped() {
        let pdf = zwei_seiten();
        let text = "\u{FEFF}Übung: ∫∑π ≠ 0\r\nZeile 2 🔥🎯";
        let (mit, n) = setze(&pdf, 1, Some((0.25, 0.5)), text, Wer::Ich).unwrap();
        assert_eq!(n.text, "Übung: ∫∑π ≠ 0\r\nZeile 2 🔥🎯");
        let gelesen = liste(&mit).unwrap();
        assert_eq!(gelesen.len(), 1);
        assert_eq!(gelesen[0].text, n.text);

        // A page with a degenerate zero-area MediaBox must not produce NaN coordinates or panic.
        let mut doc = Document::with_version("1.5");
        let pages = doc.new_object_id();
        let annot = doc.add_object(dictionary! {
            "Type" => "Annot",
            "Subtype" => "Text",
            "Rect" => vec![0.into(), 0.into(), 10.into(), 10.into()],
            "NM" => text_string("n1"),
            "Contents" => text_string("Text"),
        });
        let eins = doc.add_object(dictionary! {
            "Type" => "Page",
            "Parent" => pages,
            "MediaBox" => vec![0.into(), 0.into(), 0.into(), 0.into()],
            "Annots" => vec![Object::from(annot)],
        });
        doc.objects.insert(
            pages,
            dictionary! { "Type" => "Pages", "Kids" => vec![eins.into()], "Count" => 1 }.into(),
        );
        let katalog = doc.add_object(dictionary! { "Type" => "Catalog", "Pages" => pages });
        doc.trailer.set("Root", katalog);
        let mut bytes = Vec::new();
        doc.save_to(&mut bytes).unwrap();
        assert!(liste(&bytes).unwrap().is_empty());
        assert!(matches!(
            setze(&bytes, 1, None, "Neu", Wer::Ich),
            Err(Error::Rejected(_))
        ));
    }
}
