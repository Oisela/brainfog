//! Context, tile, image, file, and assembler prompt construction for the free tutor.

use chrono::{DateTime, FixedOffset};
use lern_core::altpruefung;
use lern_core::bretter::{self, begleit::Begleit, fachgrenze::Fachgrenze};
use lern_core::buehne::BrettSicht;
use lern_core::korrektur;
use lern_core::objekte;
use lern_core::skills;
use lern_core::verbindungen::Verbindung;
use lern_core::wobinich;
use lern_core::{Id, Vault};
use lern_ki_http::Austausch;
use serde::Deserialize;

use crate::verbindungen;

use super::Zweck;

pub(super) const MAX_ANSICHT: usize = 30;
pub(super) const MAX_STIFT_ORT: usize = 300;
/// More than a place: a question about a video brings its address and the notes around it (#1873).
const MAX_BEZUG: usize = 1200;
pub(super) const MAX_KARTE_TEXT: usize = 1500;
pub(super) const MAX_KARTE_LISTE: usize = 12;
/// The newest elements of the open board that go along with each question.
// shortcut: the last few elements stand for the last blocks; upgrade if blocks get long.
pub(super) const BRETT_ZULETZT: usize = 8;
/// Maximum image tiles attached as Vision inputs from the open whiteboard (#2453).
pub(super) const MAX_BRETT_BILDER: usize = 3;
/// Maximum raw bytes per attached whiteboard image tile (matches `bruecke::MAX_BILD`).
pub(super) const MAX_BRETT_BILD_BYTES: usize = lern_core::bruecke::MAX_BILD;
/// Total raw byte budget across all attached whiteboard image tiles so payloads stay fast.
pub(super) const MAX_BRETT_BILDER_GESAMT_BYTES: usize = 3 * 1024 * 1024;
/// Maximum content tiles (`notiz`, `pdf`, `ausschnitt`) preloaded into the first turn (#2452).
pub(super) const MAX_BRETT_KONTEXT_KACHELN: usize = 6;
/// Maximum characters preloaded per note tile.
pub(super) const MAX_KACHEL_TEXT_ZEICHEN: usize = 3_000;
/// Maximum pages and characters preloaded per PDF tile (targeted excerpt, not the whole file).
pub(super) const MAX_KACHEL_PDF_SEITEN: usize = 3;
pub(super) const MAX_KACHEL_PDF_ZEICHEN: usize = 4_000;
/// Total character budget across all preloaded tile contents on the open whiteboard.
pub(super) const MAX_BRETT_KONTEXT_ZEICHEN: usize = 10_000;

/// Characters of the open `.md`/`.tex` file that go along with a free question.
pub(super) const MAX_DATEI_KONTEXT_ZEICHEN: usize = 12_000;

/// Unsent pen strokes of the open whiteboard (0.6, A7).
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
#[serde(default)]
pub struct StiftBild {
    pub bild: String,
    pub ort: String,
}

/// Flashcard currently shown in "Wiederholen", sent by the window so the tutor knows front and back.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
#[serde(default)]
pub struct OffeneKarte {
    pub id: String,
    pub art: String,
    pub frage: String,
    pub auftrag: String,
    pub antwort: String,
    pub optionen: Vec<String>,
    pub luecke: Option<String>,
    pub thema: Option<String>,
    pub thema_titel: Option<String>,
    pub quelle: Option<String>,
    pub gueltig_wenn: Option<String>,
    pub grenzfaelle: Vec<String>,
    pub fallen: Vec<String>,
    pub aufgedeckt: bool,
}

/// Active exercise bound to a running Live-Blick session (0.9, SW1889).
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
#[serde(default)]
pub struct UebungLiveBlickKontext {
    pub brett: String,
    pub aufgabe: Option<String>,
    pub titel: Option<String>,
    pub quelle: Option<crate::liveblick::Quelle>,
    pub seite: Option<u32>,
}

/// Active prepared-lesson coordinates `(plan, punkt, zeile)` for live `erklaer_befehl` on side
/// questions (Karte 3323).
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
#[serde(default)]
pub struct ErklaerOrt {
    pub plan: String,
    pub punkt: usize,
    pub zeile: usize,
}

/// What the panel knows about where the learner is. Comes from the window, so it is read like
/// anything from outside: IDs are looked up, and only a plain word stays of the view.
#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct FreiKontext {
    pub ansicht: String,
    pub fach: Option<String>,
    pub blatt: Option<String>,
    /// The board on screen and the step he sees it up to (B7).
    pub brett: Option<BrettSicht>,
    /// The fixed ID of the file open in the Explorer (`lern_core::dateien`).
    pub datei: Option<String>,
    /// The line for a question that cut a round off (0.6, K3). Set here, never by the window.
    #[serde(skip)]
    pub zwischenfrage: Option<String>,
    /// Unsent pen strokes of the open whiteboard (0.6, A7).
    pub stift: Option<StiftBild>,
    /// What "Frage dazu" points at: element ID and place, never shown to him (finding 6).
    pub bezug: Option<String>,
    /// Active structured Tutor workspace location (Lektion column, Übung Lösungsblatt, or Whiteboard).
    pub struktur: Option<String>,
    /// One-shot diagnostic steering signal for the next free tutor turn (D3). Set here, never by the window.
    #[serde(skip)]
    pub didaktik_signal: Option<String>,
    /// Pre-selected template hint from the fast Decision-Model Router (#2636). Set here, never by the window.
    #[serde(skip)]
    pub vorlage_empfehlung: Option<String>,
    /// Productive Decision-Model Router result for live Glasbox telemetry (0.8.90, GB-02). Set here, never by the window.
    #[serde(skip)]
    pub router_entscheidung: Option<Box<lern_core::decision_router::Entscheidung>>,
    /// Whether the temporary Tafel at the top of the Tutor column is currently open or closed.
    pub tafel_offen: Option<bool>,
    /// Whether Vorlesen (voice/live mode) is currently active so the tutor places formulas on the Tafel.
    pub vorlesen_an: Option<bool>,
    /// Optional per-session internet fallback mode override (#3554); ignored during exams.
    pub internet_fallback: Option<lern_core::web_suche::InternetFallback>,
    /// Active flashcard in "Wiederholen".
    pub karte: Option<Box<OffeneKarte>>,
    /// Active exercise bound to a running Live-Blick session (0.9, SW1889).
    pub uebung_liveblick: Option<Box<UebungLiveBlickKontext>>,
    /// Active prepared-lesson coordinates `(plan, punkt, zeile)` for live `erklaer_befehl` on
    /// side questions (Karte 3323). Boxed so `FreiKontext` and async turn futures stay small.
    pub erklaer_ort: Option<Box<ErklaerOrt>>,
    /// The file open beside the board and the place he asks about (0.9, WBB3). Kept only where
    /// [`begleit_lage`] finds a free question.
    /// Boxed: the future of a round carries this struct and must stay small on the stack.
    pub begleit: Option<Box<Begleit>>,
    /// The subject of the lesson or exercise being prepared, which has no board yet. Set by the
    /// preparation, never by the window.
    #[serde(skip)]
    pub grenze: Option<Box<Fachgrenze>>,
    /// His model for this one lesson (0.8.22, MW1). Set by `tutor_lektion_vorbereiten`, never by the window.
    #[serde(skip)]
    pub modell: Option<verbindungen::LektionModell>,
    /// Free chat or file editor, no lesson or exercise around it ([`freie_lage`]). Set here, never by the window.
    #[serde(skip)]
    pub frei: bool,
    /// `frei` and no question about the subject: no router, no tile hint, no didactics. Set here, never by the window.
    #[serde(skip)]
    pub schnell: bool,
    /// Solution explicitly unlocked for this turn (e.g. `tutor_uebung_zeitdruck`, which already
    /// advances `wb_schritt` before `frage_runde` runs). Set here, never by the window.
    #[serde(skip)]
    pub loesung_freigegeben: bool,
    /// Deterministic 0-ms fastpath/full-path decision (`lern_agent::aufwand::klassifiziere_pfad`).
    /// Set here, never by the window.
    #[serde(skip)]
    pub pfad: Option<lern_agent::aufwand::PfadEntscheidung>,
    /// Deterministic return anchor for an active side-branch question in a running lesson.
    /// Boxed to keep `FreiKontext` and the async turn future small on the stack.
    #[serde(skip)]
    pub seitenast: Option<Box<bretter::plan::SeitenastKontext>>,
    /// Whether the learner explicitly attached an image (upload, pen strokes, or „schau“)
    /// before passive whiteboard images are considered. Set here, never by the window.
    #[serde(skip)]
    pub explizite_bilder: bool,
}

impl FreiKontext {
    pub(crate) fn mini_kontext(&self) -> bool {
        self.pfad.is_some_and(|p| p.mini_kontext)
    }
}

pub(super) fn stift_foto(k: &FreiKontext) -> Result<Option<korrektur::Foto>, String> {
    k.stift
        .as_ref()
        .map(|s| korrektur::foto_pruefen(&s.bild).map_err(|e| e.to_string()))
        .transpose()
}

pub(super) fn foto_roh_bytes(f: &korrektur::Foto) -> usize {
    let mut zeichen = 0usize;
    let mut pad = 0usize;
    for b in f.daten.bytes() {
        if b.is_ascii_whitespace() {
            continue;
        }
        zeichen += 1;
        if b == b'=' {
            pad += 1;
        }
    }
    (zeichen / 4).saturating_mul(3).saturating_sub(pad.min(2))
}

/// On „schau“ the picture he pasted last onto the open board, picked and logged by the core
/// (0.8.21, T1b). Unsent strokes go first: they are what he just wrote. A picture that cannot be
/// read leaves the question as it is.
pub(super) fn schau_foto_mit_pfad(
    vault: &Vault,
    k: &FreiKontext,
    frage: &str,
    jetzt: DateTime<FixedOffset>,
) -> Option<(String, korrektur::Foto)> {
    let brett = &k.brett.as_ref()?.id;
    let datei = bretter::schau::bild(vault, brett, frage, jetzt).ok()??;
    let rel = datei
        .strip_prefix(vault.root())
        .ok()
        .map(|p| p.to_string_lossy().replace('\\', "/"))
        .unwrap_or_default();
    let bytes = std::fs::read(&datei).ok()?;
    let b64 = base64::Engine::encode(&base64::engine::general_purpose::STANDARD, bytes);
    Some((rel, korrektur::foto_pruefen(&b64).ok()?))
}

#[cfg(test)]
pub(super) fn schau_foto(
    vault: &Vault,
    k: &FreiKontext,
    frage: &str,
    jetzt: DateTime<FixedOffset>,
) -> Option<korrektur::Foto> {
    schau_foto_mit_pfad(vault, k, frage, jetzt).map(|(_, f)| f)
}

pub(super) fn brett_bild_pruefen(
    vault: &Vault,
    pfad: &str,
    mit_foto: bool,
) -> Result<(Option<korrektur::Foto>, usize), &'static str> {
    let Ok(datei) = lern_core::sync_v2::manifest::lokalen_pfad_pruefen(vault.root(), pfad) else {
        return Err("ungültiger Pfad");
    };
    let Ok(meta) = std::fs::symlink_metadata(&datei) else {
        return Err("Datei fehlt");
    };
    if !meta.file_type().is_file() {
        return Err("keine reguläre Datei");
    }
    let groesse = usize::try_from(meta.len()).unwrap_or(usize::MAX);
    if groesse > MAX_BRETT_BILD_BYTES {
        return Err("Datei größer als 2 MB");
    }
    let Ok(bytes) = std::fs::read(&datei) else {
        return Err("nicht lesbar");
    };
    if bytes.len() > MAX_BRETT_BILD_BYTES {
        return Err("Datei größer als 2 MB");
    }
    let (endung, medientyp) = match bytes.as_slice() {
        [0xFF, 0xD8, ..] => ("jpg", "image/jpeg"),
        [0x89, b'P', b'N', b'G', ..] => ("png", "image/png"),
        [b'R', b'I', b'F', b'F', ..] => ("webp", "image/webp"),
        _ => return Err("Format kein PNG/JPEG/WebP"),
    };
    if lern_core::bruecke::pruefe_bild(&format!("foto.{endung}"), &bytes).is_err() {
        return Err("Format kein PNG/JPEG/WebP");
    }
    let foto = mit_foto.then(|| korrektur::Foto {
        medientyp: medientyp.to_string(),
        daten: base64::Engine::encode(&base64::engine::general_purpose::STANDARD, &bytes),
    });
    Ok((foto, bytes.len()))
}

pub(super) type BrettBildStatus = std::collections::HashMap<String, Result<usize, &'static str>>;

/// Evaluates image tiles on `st` in priority order (newest user-pasted images first, then other
/// image tiles newest first), respecting count, size, deduplication, and path safety limits
/// (#2453). `schon` accounts for an image already attached by `schau_foto` (`(path, 1-based nr)`);
/// `bild_offset` and `schon_bytes` account for all images already in `bilder` (pasted screenshots,
/// unsent pen strokes, or `schau_foto`). Returns attached `(path, Foto)` pairs (when `mit_foto`)
/// and per-tile status (`Ok(1-based nr)` or `Err(why)`).
pub(super) fn brett_bilder_aus_stand(
    vault: &Vault,
    st: &bretter::BrettStand,
    schon: Option<(&str, usize)>,
    bild_offset: usize,
    schon_bytes: usize,
    max_anhaenge: usize,
    mit_foto: bool,
) -> (Vec<(String, korrektur::Foto)>, BrettBildStatus) {
    let mut kandidaten: Vec<&bretter::Liegend> = st
        .elemente
        .iter()
        .rev()
        .filter(|l| {
            l.wer == bretter::Wer::Ich
                && l.element.get("art").and_then(serde_json::Value::as_str) == Some("bild")
        })
        .collect();
    kandidaten.extend(st.elemente.iter().rev().filter(|l| {
        l.wer != bretter::Wer::Ich
            && l.element.get("art").and_then(serde_json::Value::as_str) == Some("bild")
    }));

    let mut geladen = Vec::new();
    let mut anzahl = 0usize;
    let mut status = BrettBildStatus::new();
    let mut gesehen: std::collections::HashMap<String, usize> = std::collections::HashMap::new();
    let mut gesamt_bytes = schon_bytes;
    if let Some((pfad, nr)) = schon.filter(|(p, _)| !p.is_empty()) {
        gesehen.insert(pfad.to_string(), nr);
    }

    for l in kandidaten {
        let id = l
            .element
            .get("id")
            .and_then(serde_json::Value::as_str)
            .unwrap_or_default()
            .to_string();
        let Some(pfad) = l.element.get("pfad").and_then(serde_json::Value::as_str) else {
            status.insert(id, Err("ohne Pfad"));
            continue;
        };
        if let Some(&nr) = gesehen.get(pfad) {
            status.insert(id, Ok(nr));
            continue;
        }
        if bild_offset + anzahl >= max_anhaenge {
            status.insert(id, Err("Anhang-Limit erreicht"));
            continue;
        }
        match brett_bild_pruefen(vault, pfad, mit_foto) {
            Ok((foto, bytes)) => {
                if gesamt_bytes.saturating_add(bytes) > MAX_BRETT_BILDER_GESAMT_BYTES {
                    status.insert(id, Err("Gesamtgrößen-Limit erreicht"));
                    continue;
                }
                gesamt_bytes = gesamt_bytes.saturating_add(bytes);
                anzahl += 1;
                let nr = bild_offset + anzahl;
                gesehen.insert(pfad.to_string(), nr);
                if let Some(foto) = foto {
                    geladen.push((pfad.to_string(), foto));
                }
                status.insert(id, Ok(nr));
            }
            Err(grund) => {
                status.insert(id, Err(grund));
            }
        }
    }
    (geladen, status)
}

/// Loads Vision image attachments and per-tile status for all readable image tiles on the active
/// whiteboard in one pass (#2453).
pub(super) fn brett_bilder_laden(
    vault: &Vault,
    k: &FreiKontext,
    schon: Option<(&str, usize)>,
    bild_offset: usize,
    schon_bytes: usize,
) -> (Vec<(String, korrektur::Foto)>, BrettBildStatus) {
    let Some(b) = &k.brett else {
        return (Vec::new(), BrettBildStatus::new());
    };
    let Ok(kopf) = bretter::fuer_tutor(vault, &b.id) else {
        return (Vec::new(), BrettBildStatus::new());
    };
    let Ok(st) = bretter::lesen(vault, &kopf.id) else {
        return (Vec::new(), BrettBildStatus::new());
    };
    brett_bilder_aus_stand(
        vault,
        &st,
        schon,
        bild_offset,
        schon_bytes,
        MAX_BRETT_BILDER,
        true,
    )
}

pub(super) fn kuerze_text(text: &str, max: usize) -> (String, bool) {
    let mut out: String = text.chars().take(max).collect();
    let gekuerzt = text.chars().count() > max;
    if gekuerzt {
        out.push('…');
    }
    (out, gekuerzt)
}

/// Preloads visible note, PDF (targeted pages only), excerpt, and image tiles of the open
/// whiteboard into the first-turn context (#2452, #2453) so the tutor can answer without
/// sequential `brett_lesen` + `datei_lesen` + `zeige_pdf` loops. Respects folder `lesen`
/// switches and held-back exams (`dateien::tutor::lesen`, `pdf::fund_in`, `pdftext::lesen`).
pub(super) fn brett_kachel_inhalte(
    vault: &Vault,
    st: &bretter::BrettStand,
    vorgegeben_bild_status: Option<&BrettBildStatus>,
    bild_offset: usize,
    ohne_bilder: bool,
) -> Option<String> {
    use lern_core::dateien::tutor::{self as datei_tutor, Inhalt};
    use serde_json::Value;

    let inhalts_indizes: Vec<usize> = st
        .elemente
        .iter()
        .enumerate()
        .filter(|(_, l)| {
            matches!(
                l.element.get("art").and_then(Value::as_str),
                Some("notiz" | "pdf" | "ausschnitt")
            )
        })
        .map(|(i, _)| i)
        .collect();
    let hat_bilder = st
        .elemente
        .iter()
        .any(|l| l.element.get("art").and_then(Value::as_str) == Some("bild"));
    if inhalts_indizes.is_empty() && !hat_bilder {
        return None;
    }

    let berechneter_status = if hat_bilder && vorgegeben_bild_status.is_none() && !ohne_bilder {
        Some(brett_bilder_aus_stand(vault, st, None, bild_offset, 0, MAX_BRETT_BILDER, false).1)
    } else {
        None
    };
    let bild_status = vorgegeben_bild_status.or(berechneter_status.as_ref());

    // Keep the newest content tiles if there are more than MAX_BRETT_KONTEXT_KACHELN.
    let uebersprungen = inhalts_indizes
        .len()
        .saturating_sub(MAX_BRETT_KONTEXT_KACHELN);
    let ausgewaehlt: std::collections::HashSet<usize> = inhalts_indizes
        .iter()
        .skip(uebersprungen)
        .copied()
        .collect();

    // Lazily walk external PDF folders at most once across all PDF and excerpt tiles.
    let mut pdf_bestand: Option<Vec<lern_core::pdf::Fund>> = None;
    let mut bestand_geladen = false;
    let mut finde_pdf = |quelle: &str| -> Option<lern_core::pdf::Fund> {
        if !bestand_geladen {
            if let Ok(Some(f)) = lern_core::pdf::fund_in(vault, quelle, &[]) {
                return Some(f);
            }
            bestand_geladen = true;
            pdf_bestand = lern_core::pdf::bestand(vault).ok();
        }
        let funde = pdf_bestand.as_deref().unwrap_or(&[]);
        lern_core::pdf::fund_in(vault, quelle, funde).ok().flatten()
    };

    let mut eintraege = String::new();
    let mut budget_genutzt = 0usize;
    let mut vollstaendig = uebersprungen == 0;
    let mut hat_bild_anhang = false;

    for (idx, l) in st.elemente.iter().enumerate() {
        let el = &l.element;
        let art = el.get("art").and_then(Value::as_str).unwrap_or_default();
        let id = el.get("id").and_then(Value::as_str).unwrap_or_default();
        match art {
            "notiz" if ausgewaehlt.contains(&idx) => {
                let Some(ziel) = el.get("ziel").and_then(Value::as_str) else {
                    continue;
                };
                let Ok(datei_id) = ziel.parse::<Id>() else {
                    continue;
                };
                let Ok(g) = datei_tutor::lesen(vault, datei_id) else {
                    continue;
                };
                let Inhalt::Text { text, gekuerzt } = g.inhalt else {
                    continue;
                };
                let pfad = g.fund.datei.pfad;
                let getrimmt = text.trim();
                if getrimmt.is_empty() {
                    eintraege.push_str(&format!(
                        "- Notiz-Kachel {id} ({pfad}, Kennung {ziel}): (leer)\n"
                    ));
                    continue;
                }
                let rest = MAX_BRETT_KONTEXT_ZEICHEN.saturating_sub(budget_genutzt);
                if rest == 0 {
                    vollstaendig = false;
                    eintraege.push_str(&format!(
                        "- Notiz-Kachel {id} ({pfad}, Kennung {ziel}): (Budget erschöpft — bei Bedarf still mit `datei_lesen` lesen)\n"
                    ));
                    continue;
                }
                let (auszug, abgeschnitten) =
                    kuerze_text(getrimmt, MAX_KACHEL_TEXT_ZEICHEN.min(rest));
                budget_genutzt += auszug.chars().count();
                if abgeschnitten || gekuerzt {
                    vollstaendig = false;
                    eintraege.push_str(&format!(
                        "- Notiz-Kachel {id} ({pfad}, Kennung {ziel}, Auszug — mehr still mit `datei_lesen`):\n{auszug}\n"
                    ));
                } else {
                    eintraege.push_str(&format!(
                        "- Notiz-Kachel {id} ({pfad}, Kennung {ziel}, vollständig):\n{auszug}\n"
                    ));
                }
            }
            "pdf" if ausgewaehlt.contains(&idx) => {
                let Some(ziel) = el.get("ziel").and_then(Value::as_str) else {
                    continue;
                };
                let Ok(datei_id) = ziel.parse::<Id>() else {
                    continue;
                };
                let Ok(g) = datei_tutor::lesen(vault, datei_id) else {
                    continue;
                };
                let Inhalt::Pdf { pfad: platte } = g.inhalt else {
                    continue;
                };
                let echt = |p: &std::path::Path| p.canonicalize().ok();
                let Some(fund) =
                    finde_pdf(&g.fund.datei.pfad).filter(|f| echt(&f.pfad) == echt(&platte))
                else {
                    vollstaendig = false;
                    continue;
                };
                let ab = el
                    .get("seite")
                    .and_then(Value::as_u64)
                    .and_then(|n| u32::try_from(n).ok())
                    .unwrap_or(1)
                    .max(1);
                let gelesen = match lern_core::pdftext::lesen(vault, &fund.quelle) {
                    Ok(Some(t)) => Some(t),
                    Ok(None) => {
                        lern_core::pdftext::sofort(vault, &fund.quelle, ab, MAX_KACHEL_PDF_SEITEN)
                            .ok()
                            .flatten()
                    }
                    Err(_) => None,
                };
                let Some((kopf, seiten)) = gelesen else {
                    vollstaendig = false;
                    eintraege.push_str(&format!(
                        "- PDF-Kachel {id} ({}, Kennung {ziel}): Text konnte nicht vorab geladen werden (bei Bedarf still mit `datei_lesen` prüfen)\n",
                        g.fund.datei.pfad
                    ));
                    continue;
                };
                let rest = MAX_BRETT_KONTEXT_ZEICHEN.saturating_sub(budget_genutzt);
                let limit = MAX_KACHEL_PDF_ZEICHEN.min(rest);
                if limit == 0 {
                    vollstaendig = false;
                    eintraege.push_str(&format!(
                        "- PDF-Kachel {id} ({}, Kennung {ziel}, {} Seiten): (Budget erschöpft — gezielt mit `datei_lesen` und `seite` lesen)\n",
                        g.fund.datei.pfad, kopf.seiten
                    ));
                    continue;
                }
                let mut auszug = String::new();
                let mut verwendet = 0usize;
                let mut von_seite = None;
                let mut bis_seite = None;
                let mut abgeschnitten = false;
                for s in seiten
                    .iter()
                    .filter(|s| s.seite >= ab)
                    .take(MAX_KACHEL_PDF_SEITEN)
                {
                    let uebrig = limit.saturating_sub(verwendet);
                    if uebrig == 0 {
                        abgeschnitten = true;
                        break;
                    }
                    let (stueck, gekuerzt) = kuerze_text(s.text.trim(), uebrig);
                    if stueck.is_empty() {
                        continue;
                    }
                    von_seite.get_or_insert(s.seite);
                    bis_seite = Some(s.seite);
                    auszug.push_str(&format!("[Seite {}]\n{stueck}\n", s.seite));
                    verwendet += stueck.chars().count();
                    if gekuerzt {
                        abgeschnitten = true;
                        break;
                    }
                }
                budget_genutzt += verwendet;
                let (Some(von), Some(bis)) = (von_seite, bis_seite) else {
                    eintraege.push_str(&format!(
                        "- PDF-Kachel {id} ({}, Kennung {ziel}): keine Textebene (Scan/Handschrift)\n",
                        g.fund.datei.pfad
                    ));
                    continue;
                };
                let weitere = seiten.iter().any(|s| s.seite > bis) || ab > 1 || abgeschnitten;
                if weitere {
                    vollstaendig = false;
                    eintraege.push_str(&format!(
                        "- PDF-Kachel {id} ({}, Kennung {ziel}, Auszug Seite {von}–{bis} von {}; weitere Seiten bei Bedarf still mit `datei_lesen` und `seite` lesen):\n{auszug}",
                        g.fund.datei.pfad, kopf.seiten
                    ));
                } else {
                    eintraege.push_str(&format!(
                        "- PDF-Kachel {id} ({}, Kennung {ziel}, Seite {von}–{bis} von {}, vollständig):\n{auszug}",
                        g.fund.datei.pfad, kopf.seiten
                    ));
                }
            }
            "ausschnitt" if ausgewaehlt.contains(&idx) => {
                let quelle = el.get("quelle").and_then(Value::as_str).unwrap_or_default();
                let seite = el
                    .get("seite")
                    .and_then(Value::as_u64)
                    .and_then(|n| u32::try_from(n).ok())
                    .unwrap_or(1)
                    .max(1);
                let beschreibung = el.get("text").and_then(Value::as_str).unwrap_or_default();
                let rest = MAX_BRETT_KONTEXT_ZEICHEN.saturating_sub(budget_genutzt);
                let seiten_text = if rest > 0 && !quelle.is_empty() {
                    let gelesen = match lern_core::pdftext::lesen(vault, quelle) {
                        Ok(Some((kopf, seiten))) if finde_pdf(&kopf.quelle).is_some() => {
                            Some(seiten)
                        }
                        Ok(None) => lern_core::pdftext::sofort(vault, quelle, seite, 1)
                            .ok()
                            .flatten()
                            .map(|(_, seiten)| seiten),
                        _ => None,
                    };
                    gelesen.and_then(|seiten| {
                        seiten
                            .into_iter()
                            .find(|s| s.seite == seite)
                            .map(|s| s.text)
                    })
                } else {
                    None
                };
                if let Some(t) = seiten_text {
                    let (auszug, gekuerzt) =
                        kuerze_text(t.trim(), MAX_KACHEL_PDF_ZEICHEN.min(rest));
                    budget_genutzt += auszug.chars().count();
                    if gekuerzt {
                        vollstaendig = false;
                    }
                    eintraege.push_str(&format!(
                        "- PDF-Ausschnitt {id} ({quelle}, Seite {seite}, „{beschreibung}“):\n{auszug}\n"
                    ));
                } else if !beschreibung.is_empty() {
                    eintraege.push_str(&format!(
                        "- PDF-Ausschnitt {id} ({quelle}, Seite {seite}): {beschreibung}\n"
                    ));
                }
            }
            "bild" => {
                let label = el
                    .get("text")
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(|s| format!(" („{s}“)"))
                    .unwrap_or_default();
                match bild_status.and_then(|m| m.get(id)) {
                    Some(Ok(nr)) => {
                        hat_bild_anhang = true;
                        eintraege.push_str(&format!(
                            "- Bild-Kachel {id}{label}: Bildanhang #{nr} — direkt aus dem angehängten Bild lesen.\n"
                        ));
                    }
                    Some(Err(grund)) => {
                        vollstaendig = false;
                        eintraege.push_str(&format!(
                            "- Bild-Kachel {id}{label}: nicht angehängt ({grund}).\n"
                        ));
                    }
                    None => {
                        vollstaendig = false;
                        eintraege.push_str(&format!(
                            "- Bild-Kachel {id}{label}: auf dem Brett (in diesem Modus nicht als Bildanhang beigefügt).\n"
                        ));
                    }
                }
            }
            _ => {}
        }
    }

    if eintraege.is_empty() {
        return None;
    }
    let mut block =
        String::from("Inhalte der Kacheln auf dem offenen Brett (bereits vorab geladen):\n");
    block.push_str(&eintraege);
    let bild_zusatz = if hat_bild_anhang {
        " (Bilder hängen direkt an)"
    } else {
        ""
    };
    if vollstaendig {
        block.push_str(&format!(
            "Hinweis: Alle sichtbaren Kachel-Inhalte stehen oben bereits{bild_zusatz}. \
             Rufe dafür weder `brett_lesen` noch `datei_lesen` noch `zeige_pdf` auf.\n"
        ));
    } else {
        block.push_str(&format!(
            "Hinweis: Die sichtbaren Kacheln stehen oben{bild_zusatz}. Lies nur bei \
             Bedarf fehlende Seiten/Abschnitte still mit `datei_lesen` nach; wechsle nicht ungefragt \
             per `zeige_pdf` vom Whiteboard weg.\n"
        ));
    }
    Some(block)
}

/// True only when the learner explicitly asks to open, flip to, or show a PDF/script/sheet on
/// stage (#2453). Plain questions about a PDF's content or how to solve an exercise on a sheet
/// stay on the whiteboard (read silently via `datei_lesen`), and negated requests stay blocked.
pub(super) fn pdf_zeigen_gefragt(frage: &str) -> bool {
    let gefaltet = lern_core::dateien::gefaltet(frage);
    gefaltet
        .split(['.', '!', '?', ',', ';', ':', '\n', '–', '—'])
        .any(klausel_fragt_pdf_zeigen)
}

pub(super) fn klausel_fragt_pdf_zeigen(klausel: &str) -> bool {
    let woerter: Vec<&str> = klausel
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| !w.is_empty())
        .collect();
    if woerter.is_empty() {
        return false;
    }
    // Explicit negation in the same clause blocks opening the PDF.
    if woerter.iter().any(|w| {
        matches!(
            *w,
            "nicht"
                | "kein"
                | "keine"
                | "keinen"
                | "keiner"
                | "keines"
                | "ohne"
                | "nie"
                | "niemals"
        )
    }) {
        return false;
    }

    let ist_dok_ziel = |w: &str| {
        matches!(
            w,
            "pdf"
                | "skript"
                | "skriptum"
                | "vorlesungsskript"
                | "buch"
                | "dokument"
                | "blatt"
                | "ubungsblatt"
                | "uebungsblatt"
                | "aufgabenblatt"
                | "original"
        ) || w.ends_with("pdf")
            || w.ends_with("skript")
            || w.ends_with("skriptum")
    };
    let ist_seiten_ziel = |w: &str| matches!(w, "seite" | "seiten");
    let ist_stellen_ziel = |w: &str| {
        matches!(
            w,
            "stelle" | "seite" | "seiten" | "abbildung" | "grafik" | "figur" | "diagramm"
        )
    };

    let hat_dok_ziel = woerter.iter().any(|w| ist_dok_ziel(w));
    let hat_seiten_ziel = woerter.iter().any(|w| ist_seiten_ziel(w));

    // 1. Unambiguous viewer actions: open, jump, flip, or separable `mach/klapp ... auf`.
    // Require `auf` to stand at the end of the clause (modulo politeness particles) so
    // "mach die Aufgabe auf Seite 3" is not misread as `aufmachen`.
    let hat_auf_partikel = woerter
        .iter()
        .rposition(|w| *w == "auf")
        .is_some_and(|pos| {
            woerter[pos + 1..]
                .iter()
                .all(|w| matches!(*w, "bitte" | "mal" | "doch" | "kurz" | "schnell"))
        });
    let hat_oeffnen = woerter.iter().any(|w| {
        matches!(
            *w,
            "offne"
                | "offnen"
                | "oeffne"
                | "oeffnen"
                | "aufmachen"
                | "aufklappen"
                | "spring"
                | "springe"
                | "springen"
                | "blatter"
                | "blattere"
                | "blattern"
                | "blaetter"
                | "blaettere"
                | "blaettern"
        )
    }) || (hat_auf_partikel
        && woerter.iter().any(|w| {
            matches!(
                *w,
                "mach" | "mache" | "machen" | "klapp" | "klappe" | "klappen"
            )
        }));
    if hat_oeffnen && (hat_dok_ziel || hat_seiten_ziel) {
        return true;
    }

    // 2. Ambiguous `zeig`/`zeige`/`zeigen`: require a named document (or a place/page in one) as
    // direct object, not a how-to/solution question that merely mentions a sheet or page.
    if !hat_dok_ziel {
        return false;
    }

    let ist_praeposition = |w: &str| {
        matches!(
            w,
            "in" | "im"
                | "ins"
                | "auf"
                | "aufs"
                | "aus"
                | "von"
                | "vom"
                | "zu"
                | "zur"
                | "zum"
                | "fuer"
                | "fur"
                | "ueber"
                | "uber"
                | "mit"
                | "bei"
                | "beim"
                | "nach"
                | "an"
                | "am"
                | "durch"
                | "unter"
                | "neben"
                | "hinter"
                | "vor"
                | "zwischen"
                | "laut"
        )
    };
    let ist_dativ_genitiv_artikel = |w: &str| {
        matches!(
            w,
            "dem"
                | "der"
                | "des"
                | "einem"
                | "einer"
                | "eines"
                | "meinem"
                | "meiner"
                | "diesem"
                | "dieser"
        )
    };
    let ist_akkusativ_artikel = |w: &str| {
        matches!(
            w,
            "das" | "die" | "ein" | "eine" | "mein" | "meine" | "dieses" | "diese"
        )
    };
    let ist_direktes_ziel = |idx: usize| -> bool {
        let w = woerter[idx];
        if !ist_dok_ziel(w) && !ist_stellen_ziel(w) {
            return false;
        }
        if idx == 0 {
            return true;
        }
        let prev = woerter[idx - 1];
        if ist_seiten_ziel(w)
            && (prev.chars().all(|c| c.is_ascii_digit())
                || matches!(
                    prev,
                    "aufgabe" | "aufgaben" | "nr" | "nummer" | "teil" | "satz" | "kapitel"
                ))
        {
            return false;
        }
        if ist_praeposition(prev) || ist_dativ_genitiv_artikel(prev) {
            return false;
        }
        if ist_akkusativ_artikel(prev) {
            return idx < 2 || !ist_praeposition(woerter[idx - 2]);
        }
        // Allow one adjective between accusative article and noun ("das ganze PDF"), while still
        // rejecting prepositional phrases ("auf dem aktuellen Übungsblatt").
        if idx >= 2 {
            let prev2 = woerter[idx - 2];
            if ist_praeposition(prev2) || ist_dativ_genitiv_artikel(prev2) {
                return false;
            }
            if ist_akkusativ_artikel(prev2) {
                return idx < 3 || !ist_praeposition(woerter[idx - 3]);
            }
        }
        true
    };

    for (i, w) in woerter.iter().enumerate() {
        match *w {
            "zeig" | "zeige" => {
                // Skip modal/pronoun fillers and an optional leading location ("im Skript").
                let mut j = i + 1;
                loop {
                    while j < woerter.len()
                        && matches!(
                            woerter[j],
                            "mir"
                                | "uns"
                                | "bitte"
                                | "mal"
                                | "doch"
                                | "kurz"
                                | "schnell"
                                | "eben"
                                | "noch"
                                | "gerne"
                                | "gern"
                                | "einfach"
                                | "hier"
                                | "da"
                                | "dort"
                                | "dazu"
                                | "dafuer"
                                | "davon"
                        )
                    {
                        j += 1;
                    }
                    if j + 1 < woerter.len()
                        && matches!(woerter[j], "im" | "vom")
                        && ist_dok_ziel(woerter[j + 1])
                    {
                        j += 2;
                        continue;
                    }
                    if j + 2 < woerter.len()
                        && matches!(woerter[j], "in" | "aus" | "auf" | "von")
                        && ist_dativ_genitiv_artikel(woerter[j + 1])
                        && ist_dok_ziel(woerter[j + 2])
                    {
                        j += 3;
                        continue;
                    }
                    break;
                }
                if j >= woerter.len() {
                    continue;
                }
                if ist_direktes_ziel(j) {
                    return true;
                }
                if ist_akkusativ_artikel(woerter[j]) {
                    if j + 1 < woerter.len() && ist_direktes_ziel(j + 1) {
                        return true;
                    }
                    // One adjective after the accusative article ("das ganze PDF", "die genaue Stelle").
                    if j + 2 < woerter.len()
                        && !ist_praeposition(woerter[j + 1])
                        && ist_direktes_ziel(j + 2)
                    {
                        return true;
                    }
                }
            }
            // Infinitive at end: e.g. "kannst du mir das PDF zeigen?",
            // "kannst du mir die Stelle im Skriptum zeigen?".
            "zeigen" if (0..i).any(ist_direktes_ziel) => return true,
            _ => {}
        }
    }
    false
}

/// Code guard (#2453): on an active whiteboard, a typed free question blocks `zeige_pdf` and QP1
/// PDF auto-open unless the learner explicitly asked to open/show a PDF. Core-directed exercise or
/// lesson turns (`ist_getippt == false`) keep their own stage rules.
pub(crate) fn sperre_zeige_pdf(kontext: &FreiKontext, ist_getippt: bool, auftrag: &str) -> bool {
    ist_getippt
        && kontext.brett.is_some()
        && kontext.begleit.is_none()
        && !pdf_zeigen_gefragt(auftrag)
}

pub(super) fn begleit_lage_fuer(k: &FreiKontext, frage: &str, frei: bool) -> Option<Box<Begleit>> {
    if k.ansicht != TUTOR || !frei {
        return None;
    }
    let mut b = (*k.begleit.clone()?).sauber()?;
    // Only his own words lift a rule, never the quoted file.
    let worte = bretter::begleit::eigene_worte(frage);
    b.anderes = pdf_zeigen_gefragt(&worte);
    b.lektion = bretter::begleit::lektion_gefragt(&worte);
    Some(Box::new(b))
}

/// Learning beside a file (0.9, WBB3): his own question on the page "Tutor", with no lesson,
/// exercise or open question on the board. Then its rules hold in place of
/// [`sperre_zeige_pdf`], and what he asks for himself lifts them.
pub(crate) fn begleit_lage(
    vault: &Vault,
    k: &FreiKontext,
    frage: &str,
    getippt: bool,
    zweck: Zweck,
) -> Option<Box<Begleit>> {
    begleit_lage_fuer(k, frage, freie_lage(vault, k, frage, getippt, zweck))
}

/// The view of the Explorer: there the tutor starts from the files, not from a lesson.
pub(super) const EXPLORER: &str = "dateien";
pub(super) const TUTOR: &str = "tutor";

pub(super) fn name_von(vault: &Vault, id: &str, typ: &str) -> Option<String> {
    let id: Id = id.parse().ok()?;
    let o = objekte::find(vault, id).ok()??;
    (o.doc.get_str("typ") == Some(typ) && !altpruefung::verdeckt(&o.doc))
        .then(|| format!("{} ({id})", sauber_karte(o.titel(), usize::MAX)))
}

/// The PDF the app shows, for the views that go by it.
fn offenes_pdf(
    vault: &Vault,
    k: &FreiKontext,
    jetzt: DateTime<FixedOffset>,
) -> Option<lern_core::buehne::PdfStelle> {
    if k.datei.is_some() || !matches!(k.ansicht.as_str(), EXPLORER | TUTOR) {
        return None;
    }
    let app = wobinich::wo_bin_ich(vault, jetzt).ok()?.app?;
    app.pdf.or_else(|| app.links?.pdf)
}

/// The active subject of a turn, for its context and its tools alike: of what is being prepared,
/// in Dateien of the open file, else of the board or the Fach, at last of a file open beside.
pub(crate) fn aktive_grenze(
    vault: &Vault,
    k: &FreiKontext,
    jetzt: DateTime<FixedOffset>,
) -> Fachgrenze {
    if let Some(g) = &k.grenze {
        return (**g).clone();
    }
    let explorer = k.ansicht == EXPLORER;
    let grenze = Fachgrenze::neu(
        vault,
        k.brett.as_ref().map(|b| b.id.as_str()),
        k.fach.as_deref(),
    );
    if !explorer && grenze.aktiv.is_some() {
        return grenze;
    }
    let datei = match k.datei.as_deref() {
        Some(d) => d.parse().ok(),
        None if explorer => offenes_pdf(vault, k, jetzt).and_then(|p| {
            let pfad = p.datei.as_str();
            lern_core::dateien::tutor::kennungen(vault, &[pfad].into())
                .ok()?
                .remove(pfad)
        }),
        None => None,
    };
    let Some(cortex) = datei.and_then(|d| lern_core::dateien::tutor::cortex_der_datei(vault, d))
    else {
        return grenze;
    };
    Fachgrenze {
        // What he chose for the plan on the board counts only in the subject of that board.
        erlaubt: if grenze.aktiv.as_ref() == Some(&cortex) {
            grenze.erlaubt
        } else {
            Vec::new()
        },
        aktiv: Some(cortex),
        streng: explorer,
    }
}

#[cfg(test)]
pub fn kontext_text(vault: &Vault, k: &FreiKontext) -> String {
    kontext_text_mit(vault, k, chrono::Local::now().fixed_offset(), None)
}

pub(super) fn kontext_text_mit(
    vault: &Vault,
    k: &FreiKontext,
    jetzt: DateTime<FixedOffset>,
    bild_status: Option<&BrettBildStatus>,
) -> String {
    let ansicht: String = k
        .ansicht
        .chars()
        .filter(char::is_ascii_alphanumeric)
        .take(MAX_ANSICHT)
        .collect();
    let mut t = String::new();
    if !ansicht.is_empty() {
        t.push_str(&format!("Ansicht: {ansicht}\n"));
    }
    // Above every title, tile and file text: `cortex_aus_kontext` reads it only here.
    if let Some(c) = aktive_grenze(vault, k, jetzt).aktiv {
        t.push_str(&format!("{} {c}\n", skills::AKTIVES_FACH));
    }
    if let Some(f) = k.fach.as_deref().and_then(|f| name_von(vault, f, "fach")) {
        t.push_str(&format!("Offenes Fach: {f}\n"));
    }
    if let Some(b) = k
        .blatt
        .as_deref()
        .and_then(|b| name_von(vault, b, "pruefung"))
    {
        t.push_str(&format!("Offenes Blatt: {b}\n"));
    }
    // Only a board the tutor may read; one of a lesson kept back stays unnamed.
    if let Some(b) = &k.brett {
        if let Ok(kopf) = bretter::fuer_tutor(vault, &b.id) {
            let wo = match b.schritt {
                Some(nr) => format!("gesehen bis Schritt {nr}, {} Schritte liegen", b.schritte),
                None => "ohne Schritte, alles zu sehen".into(),
            };
            t.push_str(&format!(
                "Offenes Brett: {} ({}), {wo}\n",
                sauber_karte(&kopf.titel, usize::MAX),
                kopf.id
            ));
            // What lies last as he sees it, so the next block needs no `brett_lesen` first
            // (overall view 0.6, finding 8 b), and what each colour stands for. No free places:
            // the core lays his elements itself (0.7, G2). The boxes come from the window: only
            // those of elements that lie count (`kurz`), and only numbers.
            if let Ok(st) = bretter::lesen(vault, &kopf.id) {
                let kurz = bretter::kurz(&st, &b.kisten);
                let alle = kurz["elemente"].as_array().map_or(&[][..], Vec::as_slice);
                let zuletzt = &alle[alle.len().saturating_sub(BRETT_ZULETZT)..];
                let mut lage = serde_json::json!({"zuletzt": zuletzt});
                if !kurz["farben"].is_null() {
                    lage["farben"] = kurz["farben"].clone();
                }
                let hinweis = if alle.len() > BRETT_ZULETZT {
                    "Einheiten, wie gezeigt; alles mit brett_lesen"
                } else {
                    "Einheiten, wie gezeigt; vollständig"
                };
                t.push_str(&format!("Lage auf dem Brett ({hinweis}): {lage}\n"));
                if let Some(inhalte) = brett_kachel_inhalte(
                    vault,
                    &st,
                    bild_status,
                    usize::from(k.stift.is_some()),
                    k.vorlesen_an == Some(true),
                ) {
                    t.push_str(&inhalte);
                }
            }
            if let Ok(Some(z)) = bretter::protokoll::bloecke_zeile(vault, &kopf.id) {
                t.push_str(&z);
            }
            if let Ok(Some(z)) = bretter::protokoll::offene_frage_zeile(vault, &kopf.id) {
                t.push_str(&z);
            }
            if let Ok(Some(z)) = bretter::zettel::kontext_zeile(vault, &kopf.id) {
                t.push_str(&z);
            }
            // KW3: where the lesson is, with the number of its big tile, in every round.
            if let Ok(Some(z)) = bretter::plan::stand_zeile(vault, &kopf.id) {
                t.push_str(&z);
            }
        }
    }
    // Only a file the tutor may read; one in a locked folder stays unnamed.
    if let Some(f) = k
        .datei
        .as_deref()
        .and_then(|d| d.parse().ok())
        .and_then(|d| lern_core::dateien::tutor::finde(vault, d).ok())
    {
        t.push_str(&format!(
            "Offene Datei: {} im Ordner {} (datei: {}, vault: {})\n",
            f.datei.pfad, f.vault, f.datei.kennung, f.vault
        ));
    }
    if let Some(s) = &k.stift {
        let ort: String = s
            .ort
            .chars()
            .filter(|c| !c.is_control())
            .take(MAX_STIFT_ORT)
            .collect();
        t.push_str(&format!(
            "Stift des Nutzers (Bild an seiner Nachricht): {}\n",
            ort.trim()
        ));
    }
    if let Some(b) = &k.bezug {
        let b: String = b
            .chars()
            .filter(|c| !c.is_control())
            .take(MAX_BEZUG)
            .collect();
        t.push_str(&format!(
            "Bezug seiner Frage (zeile ab 0 gezählt): {}\n",
            b.trim()
        ));
    }
    if let Some(s) = &k.struktur {
        let s: String = s
            .chars()
            .filter(|c| !c.is_control())
            .take(MAX_STIFT_ORT)
            .collect();
        let s = s.trim();
        if !s.is_empty() {
            t.push_str(&format!("Struktur-Ansicht: {s}\n"));
        }
    }
    if let Some(d) = &k.didaktik_signal {
        let d: String = d
            .chars()
            .filter(|c| !c.is_control())
            .take(MAX_STIFT_ORT)
            .collect();
        let d = d.trim();
        if !d.is_empty() {
            t.push_str(&format!("Didaktik-Steuersignal (nächster Zug): {d}\n"));
        }
    }
    if let Some(v) = &k.vorlage_empfehlung {
        let v: String = v
            .chars()
            .filter(|c| !c.is_control())
            .take(MAX_STIFT_ORT)
            .collect();
        let v = v.trim();
        if !v.is_empty() {
            t.push_str(&format!("Vorlagen-Empfehlung (Decision-Router): {v}\n"));
        }
    }
    if let Some(offen) = k.tafel_offen {
        t.push_str(&format!(
            "Tafel (oben in der Tutor-Spalte rechts): {}\n",
            if offen { "offen" } else { "geschlossen" }
        ));
    }
    if let Some(an) = k.vorlesen_an {
        t.push_str(&format!(
            "Vorlesen (Sprach-/Live-Modus): {}\n",
            if an { "an" } else { "aus" }
        ));
    }
    if ansicht == "tutor" {
        if let Some(ul) = &k.uebung_liveblick {
            if let Some(quelle) = ul.quelle {
                if k.brett.as_ref().is_some_and(|b| b.id == ul.brett) {
                    if let Ok(kopf) = bretter::fuer_tutor(vault, &ul.brett) {
                        let quelle_name = match quelle {
                            crate::liveblick::Quelle::Blatt => "Schreibblatt",
                            crate::liveblick::Quelle::Boox => "Boox-Ordner",
                            crate::liveblick::Quelle::Fenster => "App-Fenster",
                            crate::liveblick::Quelle::Bereich => "Bildschirm-Ausschnitt",
                        };
                        let aufgabe = ul
                            .aufgabe
                            .as_deref()
                            .map(|s| sauber_karte(s, 40))
                            .unwrap_or_default();
                        let titel = ul
                            .titel
                            .as_deref()
                            .map(|s| sauber_karte(s, MAX_STIFT_ORT))
                            .unwrap_or_default();
                        let mut teile = vec![
                            format!("Quelle: {quelle_name}"),
                            format!("Brett: {}", kopf.id),
                        ];
                        match (aufgabe.is_empty(), titel.is_empty()) {
                            (false, false) => teile.push(format!("Aufgabe: {aufgabe} – {titel}")),
                            (false, true) => teile.push(format!("Aufgabe: {aufgabe}")),
                            (true, false) => teile.push(format!("Aufgabe: {titel}")),
                            (true, true) => {}
                        }
                        if let Some(seite) = ul.seite.filter(|&s| s > 0) {
                            teile.push(format!("Seite: {seite}"));
                        }
                        t.push_str(&format!(
                            "Stift-Übungsmodus (Live-Blick): aktiv ({})\n",
                            teile.join(", ")
                        ));
                    }
                }
            }
        }
    }
    if ansicht == "wiederholen" {
        if let Some(karte) = &k.karte {
            let frage = sauber_karte(&karte.frage, MAX_KARTE_TEXT);
            if !frage.is_empty() {
                let art = sauber_karte(&karte.art, 40);
                let stand = if karte.aufgedeckt {
                    "Antwort aufgedeckt"
                } else {
                    "Rückseite noch verdeckt"
                };
                t.push_str(&format!(
                    "Offene Karte im Wiederholen ({}, {stand}): {frage}\n",
                    if art.is_empty() { "Karte" } else { &art }
                ));
                let id = sauber_karte(&karte.id, 80);
                if !id.is_empty() {
                    t.push_str(&format!("Karten-ID: {id}\n"));
                }
                let titel = karte
                    .thema_titel
                    .as_deref()
                    .map(|s| sauber_karte(s, MAX_STIFT_ORT))
                    .unwrap_or_default();
                let thema_id = karte
                    .thema
                    .as_deref()
                    .map(|s| sauber_karte(s, 80))
                    .unwrap_or_default();
                match (titel.is_empty(), thema_id.is_empty()) {
                    (false, false) => {
                        t.push_str(&format!("Thema der Karte: {titel} ({thema_id})\n"))
                    }
                    (false, true) => t.push_str(&format!("Thema der Karte: {titel}\n")),
                    (true, false) => t.push_str(&format!("Thema der Karte: {thema_id}\n")),
                    (true, true) => {}
                }
                let auftrag = sauber_karte(&karte.auftrag, MAX_STIFT_ORT);
                if !auftrag.is_empty() {
                    t.push_str(&format!("Auftrag: {auftrag}\n"));
                }
                if let Some(luecke) = &karte.luecke {
                    let luecke = sauber_karte(luecke, MAX_KARTE_TEXT);
                    if !luecke.is_empty() {
                        t.push_str(&format!("Lückentext: {luecke}\n"));
                    }
                }
                for (etikett, eintraege) in [
                    ("Antwort-Optionen", &karte.optionen),
                    ("Grenzfälle", &karte.grenzfaelle),
                    ("Fallen", &karte.fallen),
                ] {
                    let werte: Vec<String> = eintraege
                        .iter()
                        .take(MAX_KARTE_LISTE)
                        .map(|x| sauber_karte(x, MAX_STIFT_ORT))
                        .filter(|x| !x.is_empty())
                        .collect();
                    if !werte.is_empty() {
                        t.push_str(&format!("{etikett}: {}\n", werte.join(" | ")));
                    }
                }
                let antwort = sauber_karte(&karte.antwort, MAX_KARTE_TEXT);
                if !antwort.is_empty() {
                    t.push_str(&format!("Rückseite / Antwort: {antwort}\n"));
                }
                if let Some(g) = &karte.gueltig_wenn {
                    let g = sauber_karte(g, MAX_KARTE_TEXT);
                    if !g.is_empty() {
                        t.push_str(&format!("Gilt, wenn: {g}\n"));
                    }
                }
                if let Some(q) = &karte.quelle {
                    let q = sauber_karte(q, MAX_STIFT_ORT);
                    if !q.is_empty() {
                        t.push_str(&format!("Quelle der Karte: {q}\n"));
                    }
                }
            }
        }
    }
    t
}

pub(super) fn sauber_karte(s: &str, max: usize) -> String {
    s.chars()
        .map(|c| {
            if matches!(c, '\n' | '\r' | '\t') {
                ' '
            } else {
                c
            }
        })
        .filter(|c| !c.is_control())
        .take(max)
        .collect::<String>()
        .trim()
        .to_string()
}

/// [`kontext_text`] with what goes along with every question: the open PDF in the Explorer or
/// beside the whiteboard on the Tutor page (Z3-K, Z-E6: API and subscription get the same state),
/// else the lesson of the last hours. In the Explorer that lesson made him answer "hey" with it (0.5).
/// Used as the one-shot session context for Gemini Live (`live_kontext_aus_frei`), so stable script
/// TOC and notation brief are appended here while API/Abo turns use [`runden_kontext_mit_skript`]
/// to keep them in the cached system prefix.
pub(crate) fn frage_kontext(
    vault: &Vault,
    k: &FreiKontext,
    jetzt: DateTime<FixedOffset>,
) -> String {
    let mut rk = frage_kontext_mit_skript(vault, k, jetzt, None);
    let skript = rk.system_skript_kontext.trim();
    if !skript.is_empty() {
        if !rk.text.is_empty() && !rk.text.ends_with('\n') {
            rk.text.push('\n');
        }
        rk.text.push('\n');
        rk.text.push_str(skript);
        rk.text.push('\n');
    }
    rk.text
}

/// Split turn context: volatile per-turn view text (user turn) + stable script/notation
/// context (cached system prefix) + `(cortex, skript)` metadata for Glasbox accounting.
pub(super) struct RundenKontext {
    pub(super) text: String,
    pub(super) system_skript_kontext: String,
    pub(super) skript_hinweis: Option<(String, String)>,
}

pub(super) fn frage_kontext_mit_skript(
    vault: &Vault,
    k: &FreiKontext,
    jetzt: DateTime<FixedOffset>,
    bild_status: Option<&BrettBildStatus>,
) -> RundenKontext {
    let mut text = kontext_text_mit(vault, k, jetzt, bild_status);
    let mut system_skript_kontext = String::new();
    let mut skript_hinweis: Option<(String, String)> = None;
    if matches!(k.ansicht.as_str(), EXPLORER | TUTOR) {
        if let Some(b) = &k.begleit {
            text.push_str(&b.text());
        } else if let Some(p) = offenes_pdf(vault, k, jetzt) {
            text.push_str(&format!("Offenes PDF: {}, Seite {}\n", p.datei, p.seite));
            if let Some(m) = p.markierung.and_then(|m| m.text) {
                text.push_str(&format!("Markierte Stelle im PDF: {m}\n"));
            }
        }
    }
    // The order of a preparation carries all of it already (`cortex::fuer_tutor_nach_name`).
    // Stable script TOC and session notation brief stay in the cached system prefix, never in
    // the volatile user turn, so prompt caches stay warm across turns (Karte 3355).
    let im_auftrag = k.grenze.as_ref().is_some_and(|g| g.streng);
    let cortex = skills::cortex_aus_kontext(vault, &text).filter(|_| !im_auftrag);
    if let Some(cortex) = cortex.as_deref() {
        if let Ok(Some(skript)) = lern_core::cortex::skript_hinweis_fuer_tutor(vault, cortex) {
            system_skript_kontext.push_str(&skript);
            skript_hinweis = Some((cortex.to_string(), skript));
        }
        if let Some(brief) = lern_core::sitzung_steckbrief::klartext_fuer_tutor(vault, Some(cortex))
        {
            if !system_skript_kontext.is_empty() && !system_skript_kontext.ends_with('\n') {
                system_skript_kontext.push('\n');
            }
            system_skript_kontext.push_str(&brief);
            system_skript_kontext.push('\n');
        }
    }
    if k.ansicht != EXPLORER && !k.mini_kontext() {
        let heute = lern_core::heute::heute(vault, jetzt).ok();
        if let Some(satz) = heute.as_ref().and_then(|h| h.startfrage.as_ref()) {
            text.push_str(&format!("Startfrage vom letzten Abschluss: {satz}\n"));
        }
        match wobinich::laufend(vault, jetzt) {
            Ok(Some(l)) => {
                text.push('\n');
                text.push_str(&l.als_zeile());
            }
            // Nothing open: say where "Heute" goes on, so he need not call `heute` first (TE1).
            _ => {
                if let Some(z) = heute.as_ref().and_then(lern_core::startpaket::heute_zeilen) {
                    text.push('\n');
                    text.push_str(&z);
                }
            }
        }
    }
    if let Some(z) = &k.zwischenfrage {
        text.push('\n');
        text.push_str(z);
    }
    // Every free turn, Live included, so "T3" is understood without a lookup (0.8.18).
    if let Some(g) = lern_core::gedaechtnis::block(vault, jetzt.date_naive()) {
        text.push_str("\nKurzgedächtnis (Kürzel und Ausdrücke des Nutzers):\n");
        text.push_str(&g);
        text.push('\n');
    }
    if let Some(z) = lern_core::datei_edit::kontext_zeilen(vault) {
        text.push('\n');
        text.push_str(&z);
    }
    RundenKontext {
        text,
        system_skript_kontext,
        skript_hinweis,
    }
}

/// What the core reads a kind from: only a question he typed, never an order of the core for a
/// lesson step (review #566: a step „Formelsammlung …“ forced `formel_lesen`).
pub(crate) fn getippt(frage: &str, getippt: bool) -> &str {
    if getippt {
        frage
    } else {
        ""
    }
}

/// What is being prepared or waits for Go (#2713), so the tutor starts none of it again.
pub(crate) fn vorbereitungen_zeilen(vault: &Vault, jetzt: DateTime<FixedOffset>) -> String {
    bretter::vorbereitung::kontext_zeilen(vault, crate::tutor_lektion::prozess(), jetzt)
        .ok()
        .filter(|z| !z.is_empty())
        .map_or_else(String::new, |z| format!("\n{z}"))
}

/// The context of a question: on the whiteboard with what the core reads from the request, the
/// kind of its first block and a new whiteboard for a new topic (code before AI, Z1b).
#[cfg(test)]
pub(super) fn runden_kontext(
    vault: &Vault,
    k: &FreiKontext,
    frage: &str,
    jetzt: DateTime<FixedOffset>,
) -> String {
    runden_kontext_mit_skript(vault, k, frage, jetzt, None).text
}

/// Whether the free tutor may offer the optional 2-part prior-knowledge check (Karte 3523):
/// only in free mode on a subject question, never in prepared lessons, exercises, card reviews,
/// interruptions, smalltalk, or directly after a check evaluation/skip.
pub(super) fn frei_vorwissen_check_erlaubt(k: &FreiKontext, frage: &str) -> bool {
    k.frei
        && !k.schnell
        && k.zwischenfrage.is_none()
        && !frage.trim().is_empty()
        && !lern_core::vorwissen_check::ist_check_antwort(frage)
}

pub(super) fn runden_kontext_mit_skript(
    vault: &Vault,
    k: &FreiKontext,
    frage: &str,
    jetzt: DateTime<FixedOffset>,
    bild_status: Option<&BrettBildStatus>,
) -> RundenKontext {
    let mut rk = frage_kontext_mit_skript(vault, k, jetzt, bild_status);
    // Not for an order of the core: the round that prepares must not read that it already runs.
    if !frage.is_empty() && !k.mini_kontext() {
        rk.text.push_str(&vorbereitungen_zeilen(vault, jetzt));
    }
    if k.ansicht == TUTOR && !k.schnell {
        rk.text.push_str(&bretter::arten::auftrag_hinweis(frage));
    }
    if frei_vorwissen_check_erlaubt(k, frage) {
        rk.text.push_str(lern_core::vorwissen_check::PROMPT_HINWEIS);
    } else if k.frei && lern_core::vorwissen_check::ist_check_antwort(frage) {
        rk.text
            .push_str(lern_core::vorwissen_check::AUSWERTUNG_HINWEIS);
    }
    rk
}

/// Whether `< 10 ms` pre-retrieval should run before the first LLM call (Karte 3357):
/// only on full-path conversation turns with a non-empty subject question, never on smalltalk,
/// fastpath (`pfad.mini_kontext`), preparation, or background builds.
pub(super) fn pre_retrieval_noetig(k: &FreiKontext, zweck: Zweck, frage: &str) -> bool {
    zweck == Zweck::Gespraech && !k.mini_kontext() && !k.schnell && !frage.trim().is_empty()
}

/// Runs `< 10 ms` code-only pre-retrieval via the shared WAL search index (`AppState.such_index`),
/// returning `(Some(block), elapsed_ms)` when hits were found, `(None, elapsed_ms)` when empty,
/// and `(None, 0)` when skipped (smalltalk/fastpath/preparation/build).
pub(super) fn pre_retrieval_laden(
    vault: &Vault,
    such_index: &std::sync::Mutex<Option<lern_core::index::Index>>,
    k: &FreiKontext,
    zweck: Zweck,
    frage: &str,
    auftrag: &str,
    jetzt: DateTime<FixedOffset>,
) -> (Option<String>, u32) {
    if !pre_retrieval_noetig(k, zweck, frage) {
        return (None, 0);
    }
    let start = std::time::Instant::now();
    let Ok(lage) = lern_core::tutorsicht::Lage::laden(vault, jetzt.date_naive()) else {
        let ms = u32::try_from(start.elapsed().as_millis()).unwrap_or(u32::MAX);
        return (None, ms);
    };
    let grenze = match &k.grenze {
        Some(g) => (**g).clone(),
        None => aktive_grenze(vault, k, jetzt).mit_frage(vault, auftrag),
    };
    let offene_datei_pfad: Option<String> = k
        .begleit
        .as_ref()
        .map(|b| b.datei.clone())
        .or_else(|| {
            k.datei
                .as_deref()
                .and_then(|id| id.parse::<Id>().ok())
                .and_then(|id| lern_core::dateien::tutor::finde(vault, id).ok())
                .map(|f| f.datei.pfad)
        })
        .or_else(|| offenes_pdf(vault, k, jetzt).map(|p| p.datei));
    let anfrage = lern_core::pre_retrieval::Anfrage {
        frage,
        fach_id: k.fach.as_deref(),
        cortex_ordner: grenze.aktiv.as_deref(),
        offene_datei_pfad: offene_datei_pfad.as_deref(),
        hauptskriptum_quelle: None,
        grenze: &grenze,
        lage: &lage,
        max_treffer: lern_core::pre_retrieval::MAX_TREFFER,
        // Notation is already placed in the cached system prefix by `frage_kontext_mit_skript`.
        mit_notation: false,
    };
    let ergebnis = {
        let guard = such_index.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(idx) = guard.as_ref() {
            lern_core::pre_retrieval::sammle(vault, idx, &anfrage)
        } else {
            drop(guard);
            lern_core::index::Index::open(vault)
                .map(|idx| lern_core::pre_retrieval::sammle(vault, &idx, &anfrage))
                .unwrap_or_default()
        }
    };
    let ms = u32::try_from(start.elapsed().as_millis()).unwrap_or(u32::MAX);
    let block = (!ergebnis.block.is_empty()).then_some(ergebnis.block);
    (block, ms)
}

/// Appends pre-retrieval hits to the volatile per-turn view text (API user turn), keeping
/// `system_skript_kontext` and `system` byte-identical across turns (Karte 3357).
pub(super) fn haenge_pre_retrieval_an(kontext_text: &mut String, pre_retrieval: Option<&str>) {
    let Some(block) = pre_retrieval.map(str::trim).filter(|b| !b.is_empty()) else {
        return;
    };
    if !kontext_text.is_empty() && !kontext_text.ends_with('\n') {
        kontext_text.push('\n');
    }
    kontext_text.push('\n');
    kontext_text.push_str(block);
    kontext_text.push('\n');
}

/// The text of the open `.md`/`.tex` file plus whether it was truncated (`gekuerzt`), so the tutor
/// answers without `datei_lesen` first and Glasbox reports the real truncation status.
/// In Dateien it always goes along, also with a lesson left open on the board beside it.
/// `None` without one, in a lesson, for another kind of file and where the tutor may not read.
pub(super) fn datei_inhalt(vault: &Vault, k: &FreiKontext, zweck: Zweck) -> Option<(String, bool)> {
    if zweck != Zweck::Gespraech || !(k.frei || k.ansicht == EXPLORER) {
        return None;
    }
    let id = k.datei.as_deref()?.parse().ok()?;
    let pfad = lern_core::dateien::tutor::finde(vault, id).ok()?.datei.pfad;
    let klein = pfad.to_lowercase();
    if !klein.ends_with(".md") && !klein.ends_with(".tex") {
        return None;
    }
    let gelesen = lern_core::dateien::tutor::lesen(vault, id).ok()?;
    let lern_core::dateien::tutor::Inhalt::Text { text, .. } = gelesen.inhalt else {
        return None;
    };
    let (text, gekuerzt) = kuerze_text(&text, MAX_DATEI_KONTEXT_ZEICHEN);
    let umfang = if gekuerzt {
        "nur der Anfang; den Rest gibt `datei_lesen`"
    } else {
        "vollständig, `datei_lesen` ist dafür nicht nötig"
    };
    Some((
        format!("\nInhalt von {pfad} ({umfang}):\n{text}\n"),
        gekuerzt,
    ))
}

/// Wraps an already loaded file context as a synthetic exchange before the question. The CLI takes
/// the context as an argument, and Windows allows 32 767 characters for all of them; the
/// conversation goes through stdin.
#[cfg(feature = "abo-motor")]
pub(super) fn datei_austausch_aus(inhalt: &str) -> Austausch {
    Austausch {
        frage: lern_core::dialog::datenblock("datei", inhalt.trim()),
        antwort: "Gelesen.".into(),
    }
}

/// Whether a typed question stands in the free chat or beside the file editor, not inside a
/// lesson, an exercise, a review or an open question on the board. In doubt it does not.
pub(super) fn freie_lage(
    vault: &Vault,
    k: &FreiKontext,
    frage: &str,
    getippt: bool,
    zweck: Zweck,
) -> bool {
    getippt
        && zweck == Zweck::Gespraech
        && matches!(
            k.ansicht.as_str(),
            TUTOR | EXPLORER | "notizen" | "heute" | "faecher" | "gehirn" | "tafel"
        )
        && k.blatt.is_none()
        && k.struktur.is_none()
        && k.karte.is_none()
        && k.uebung_liveblick.is_none()
        && !lern_core::dialog::ist_weiter_block_auftrag(frage)
        && k.brett.as_ref().is_none_or(|b| {
            matches!(bretter::plan::laufender_plan(vault, &b.id), Ok(None))
                && matches!(bretter::protokoll::offene_frage(vault, &b.id), Ok(None))
                && matches!(bretter::zettel::offene_fragen(vault, &b.id), Ok(false))
        })
}

/// Forwards session context fields to [`lern_core::didaktik_policy::zustand_fuer_brett`].
/// Skipped for preparation, background builds, Explorer, and the fast path.
pub(crate) fn didaktik_zustand(
    vault: &Vault,
    kontext: &FreiKontext,
    verlauf: &[Austausch],
    aktuelle_frage: Option<&str>,
    zweck: Zweck,
) -> Option<lern_core::didaktik_policy::DidaktikState> {
    if zweck != Zweck::Gespraech || kontext.ansicht == EXPLORER || kontext.schnell {
        return None;
    }
    let brett_id = kontext.brett.as_ref().map(|b| b.id.as_str());
    let thema = kontext
        .karte
        .as_ref()
        .and_then(|k| k.thema_titel.clone().or_else(|| k.thema.clone()))
        .or_else(|| {
            kontext
                .fach
                .as_deref()
                .and_then(|id| objekte::find(vault, id.parse().ok()?).ok().flatten())
                .map(|o| o.titel().to_string())
        })
        .unwrap_or_default();
    let ist_seitenast = kontext.zwischenfrage.is_some() || kontext.seitenast.is_some();
    let zuege = if ist_seitenast {
        verlauf.len().saturating_sub(1)
    } else {
        verlauf.len()
    };
    let mut state = lern_core::didaktik_policy::zustand_fuer_brett(vault, brett_id, &thema, zuege);
    if let Some(anker) = kontext.seitenast.as_deref() {
        state.setze_zwischenfrage_seitenast(Some(anker));
    } else if kontext.zwischenfrage.is_some() && !state.ist_zwischenfrage_seitenast() {
        state.setze_zwischenfrage_seitenast(None);
    }
    state.pruefe_verlauf_blockade(
        verlauf
            .iter()
            .map(|a| a.frage.as_str())
            .chain(aktuelle_frage),
    );
    state.pruefe_formelwunsch(aktuelle_frage.unwrap_or_default());
    Some(state)
}

/// Deterministic model-pair guardrails appended to the stable system prompt (matching
/// `empfohleneProfile.ts`). Only names `denker_fragen` when the tool is actually offered.
pub(crate) fn leitplanken_fuer(v: &Verbindung, modell: &str, mit_denker: bool) -> String {
    let mut zeilen = Vec::new();
    let paar_da = !v.modelle.normal.trim().is_empty() && v.modelle.normal.trim() != modell.trim();
    if paar_da {
        zeilen.push("- Keine doppelte Zusammenfassung nach Werkzeugaufrufen.");
    }
    if mit_denker {
        zeilen.push(
            "- denker_fragen höchstens einmal pro Zug, nur bei schweren Herleitungen oder Prüfungen.",
        );
    }
    if zeilen.is_empty() {
        String::new()
    } else {
        format!("\n\n# Modell-Leitplanken\n{}", zeilen.join("\n"))
    }
}

/// Appends stable `lern-agent` assembler sections (Top-3 tile routing when `routing_stand` is
/// supplied, Vault G2/G3 A/B choices, and pruned ACE rules) to `basis` (e.g. model guardrails).
/// Leaves `# Didaktik-Regie` out so callers append it last without breaking the prompt cache, and
/// returns `""` when neither `basis` nor Vault/routing/ACE data contribute anything.
pub(crate) fn assembler_system_zusatz(
    vault: &Vault,
    sitzung: Option<Id>,
    basis: &str,
    routing_stand: Option<&lern_core::gehirn::RoutingStand>,
    ace_regeln: &[lern_agent::AktiveRegel],
) -> String {
    assembler_system_zusatz_mit_bericht(vault, sitzung, basis, routing_stand, ace_regeln).0
}

/// Productive single-source-of-truth variant of [`assembler_system_zusatz`] returning the exact
/// G1–G6 candidates and steering verdicts alongside the assembled system-prompt suffix (0.8.90, GB-02).
pub(crate) fn assembler_system_zusatz_mit_bericht(
    vault: &Vault,
    sitzung: Option<Id>,
    basis: &str,
    routing_stand: Option<&lern_core::gehirn::RoutingStand>,
    ace_regeln: &[lern_agent::AktiveRegel],
) -> (
    String,
    Vec<lern_core::assembler_abgleich::KandidatEintrag>,
    Vec<lern_core::assembler_abgleich::SteuerungsVerdict>,
) {
    let (sitzung_id, seed) = match sitzung {
        Some(id) => (id, None),
        // Deterministic fallback seed when no chat session ID exists yet so prompt caches stay warm.
        None => (Id::new(), Some(0)),
    };
    let kontext = lern_agent::ZugKontext {
        routing_stand,
        seed,
        ace_regeln,
        ..lern_agent::ZugKontext::default()
    };
    let erg =
        lern_agent::assembler::baue_system_mit_bericht(vault, sitzung_id, basis.trim(), &kontext);
    let bereinigt = erg.system.trim();
    let zusatz = if bereinigt.is_empty() {
        String::new()
    } else {
        format!("\n\n{bereinigt}")
    };
    (zusatz, erg.kandidaten, erg.verdicts)
}

/// Collects the productive pre-turn Glasbox inputs (script/file section, G2/G4/G5 candidates,
/// and Router verdict) directly from the real turn state (0.8.90, GB-02).
#[allow(clippy::too_many_arguments)]
pub(crate) fn baue_assembler_vorlauf(
    vault: &Vault,
    kontext: &FreiKontext,
    zweck: Zweck,
    skript_hinweis: Option<(&str, &str)>,
    datei: Option<(&str, bool)>,
    verlauf_verworfen: usize,
    verlauf_verworfen_bytes: usize,
    didaktik_aktiv: bool,
    mut kandidaten: Vec<lern_core::assembler_abgleich::KandidatEintrag>,
    mut verdicts: Vec<lern_core::assembler_abgleich::SteuerungsVerdict>,
) -> lern_core::assembler_abgleich::AssemblerVorlauf {
    use lern_core::assembler_abgleich::{
        schaetze_prompt_tokens, verdict_aus_router, Ablehnungsgrund, AssemblerVorlauf,
        GedaechtnisId, KandidatEintrag, KandidatStatus,
    };
    use lern_core::tutor_eval::Modus;

    if let Some(e) = kontext.router_entscheidung.as_deref() {
        verdicts.push(verdict_aus_router(e));
        if let Some(empf) = &kontext.vorlage_empfehlung {
            kandidaten.push(KandidatEintrag {
                gedaechtnis: GedaechtnisId::G2,
                quelle: "decision_router".into(),
                titel: e.vorlage.clone(),
                status: KandidatStatus::Geladen,
                tokens: schaetze_prompt_tokens(empf.len()),
                grund: None,
                detail: Some(format!("Konfidenz {:.0} %", e.konfidenz * 100.0)),
            });
        }
    }

    if let Some((cortex, skript)) = skript_hinweis {
        kandidaten.push(KandidatEintrag {
            gedaechtnis: GedaechtnisId::G4,
            quelle: format!("cortex:{cortex}"),
            titel: "Skript-Hinweis".into(),
            status: KandidatStatus::Geladen,
            tokens: schaetze_prompt_tokens(skript.len()),
            grund: None,
            detail: None,
        });
    }
    if let Some((datei_text, gekuerzt)) = datei {
        if !datei_text.is_empty() {
            kandidaten.push(KandidatEintrag {
                gedaechtnis: GedaechtnisId::G4,
                quelle: "offene-datei".into(),
                titel: "Offene Datei".into(),
                status: if gekuerzt {
                    KandidatStatus::Gekuerzt
                } else {
                    KandidatStatus::Geladen
                },
                tokens: schaetze_prompt_tokens(datei_text.len()),
                grund: None,
                detail: None,
            });
        }
    }

    if verlauf_verworfen > 0 {
        let (grund, detail) = if zweck == Zweck::Bauen {
            (Ablehnungsgrund::Phase, "Hintergrund-Bau ohne Chat-Verlauf")
        } else {
            (
                Ablehnungsgrund::Budget,
                "Ältere Züge jenseits FREI_MAX_VERLAUF",
            )
        };
        kandidaten.push(KandidatEintrag {
            gedaechtnis: GedaechtnisId::G5,
            quelle: "sitzungen/verlauf".into(),
            titel: format!("{verlauf_verworfen} ältere Verlauf-Züge"),
            status: KandidatStatus::Verworfen,
            tokens: schaetze_prompt_tokens(verlauf_verworfen_bytes),
            grund: Some(grund),
            detail: Some(detail.into()),
        });
    }

    // Inactive Didaktik-Regie (e.g. Vorbereiten/Bauen/Explorer/Schnellpfad) is an intentional
    // steering mode decision reported in `verdicts`, not a dropped `G5 Stand` memory candidate.
    let _ = didaktik_aktiv;

    let mut loesung_freigegeben = kontext.loesung_freigegeben;
    let mut hinweis_stufe = 0u64;
    let no_spoiler_modus = if let Some(blatt_id) = kontext.blatt.as_deref() {
        let ist_pruefung = blatt_id
            .parse()
            .ok()
            .and_then(|id| objekte::find(vault, id).ok().flatten())
            .is_some_and(|o| {
                o.doc.get_str("typ") == Some("pruefung") && o.doc.get_str("art") != Some("uebung")
            });
        Some(if ist_pruefung {
            Modus::Pruefung
        } else {
            Modus::Uebung
        })
    } else if let Some(brett) = kontext.brett.as_ref().filter(|b| {
        bretter::plan::stand(vault, &b.id)
            .ok()
            .flatten()
            .is_some_and(|p| p.ablauf == "uebung")
    }) {
        if let Ok(teile) = bretter::uebung::teilaufgaben(vault, &brett.id) {
            if !teile.is_empty() {
                if let Some(aktuell) = teile.iter().find(|t| t.jetzt) {
                    loesung_freigegeben |= aktuell.zeitdruck || aktuell.fertig;
                    hinweis_stufe = aktuell.hilfe;
                } else {
                    loesung_freigegeben |= teile.iter().all(|t| t.fertig);
                    hinweis_stufe = teile.last().map_or(0, |t| t.hilfe);
                }
            }
        }
        Some(Modus::Uebung)
    } else {
        Some(Modus::Erklaeren)
    };
    let fach = kontext
        .fach
        .as_deref()
        .and_then(|id| objekte::find(vault, id.parse().ok()?).ok().flatten())
        .map(|o| o.titel().to_string())
        .unwrap_or_default();

    // Stable script TOC/notation goes into `system` (`FreiOptionen.system_skript_kontext` /
    // `abo_motor::vorbereitet_mit_bericht`), and `datei` goes into `aktueller_zug`/`verlauf`, so
    // `skript_text` stays empty to avoid double-counting and false prefix breaks.
    AssemblerVorlauf {
        skript_text: String::new(),
        kandidaten,
        verdicts,
        no_spoiler_modus,
        fach,
        sprachmodus: kontext.vorlesen_an.unwrap_or(false),
        loesung_freigegeben,
        endergebnis: None,
        hinweis_stufe,
    }
}
