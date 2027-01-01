//! Safe text-file editing and opening for the tutor (#2738).
//!
//! Only `.md`, `.tex`, `.txt`, and `.bib` files inside the active vault (or a configured local
//! Datei-Vault) may be opened or modified. Every path is checked for traversal, hidden/internal
//! segments (`.lern`, `.git`, `.env`, …), symlinks on every component, canonical containment,
//! size limits, and valid UTF-8. Every write is atomic and records a 1-click undo snapshot.

use std::path::{Component, Path, PathBuf};

use chrono::Local;
use notify::{Config, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use serde::{Deserialize, Serialize};
use unicode_normalization::UnicodeNormalization;

use crate::atomic::{remove_dir, retry_rename, wiederhol_art};
use crate::dateien::Datei;
use crate::error::{io, Error, Result};
use crate::{Id, Vault};

/// Hard size limit for reading and writing text files via tutor file-edit (512 KiB).
pub const MAX_DATEI_BYTES: usize = 512 * 1024;

/// Strict case-insensitive extension allowlist for tutor text-file editing and opening.
pub const ERLAUBTE_ENDUNGEN: &[&str] = &["md", "tex", "txt", "bib"];

/// Maximum number of recent event files kept on disk in `.lern/datei-edit/ereignisse/`, opens and
/// edits counted apart: opening files must not push out the edits [`kontext_zeilen`] reports.
const MAX_EREIGNIS_DATEIEN: usize = 40;

/// How many of the newest edits go along with a question to the tutor.
const MAX_KONTEXT_AENDERUNGEN: usize = 5;

fn abgelehnt(msg: impl Into<String>) -> Error {
    Error::Rejected(msg.into())
}

/// Target file inside the active vault or a configured local Datei-Vault.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Ziel {
    /// Optional Datei-Vault ID or name. When omitted together with `kennung`, targets `vault.root()`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub datei_vault: Option<String>,
    /// Optional file ID (`kennung`) from `dateien_ordner` / `datei_finden`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kennung: Option<String>,
    /// Vault-relative path using forward slashes (e.g. `notizen/kapitel1.md`, `arbeit/main.tex`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pfad: Option<String>,
}

/// Insertion position for [`EditAktion::Einfuegen`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "wo", rename_all = "snake_case")]
pub enum EinfuegePosition {
    Ende,
    Anfang,
    Nach { anker: String },
}

/// Edit operation applied to a text file.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "aktion", rename_all = "snake_case")]
pub enum EditAktion {
    Ersetzen {
        suchen: String,
        ersetzen: String,
        #[serde(default)]
        alle: bool,
    },
    Einfuegen {
        inhalt: String,
        position: EinfuegePosition,
    },
    Volltext {
        inhalt: String,
    },
}

/// Result of a successful [`bearbeiten`] call.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BearbeitungsErgebnis {
    pub token: String,
    pub pfad: String,
    pub datei_vault: Option<String>,
    pub kennung: Option<String>,
    pub neu_angelegt: bool,
    pub bytes: usize,
    pub zusammenfassung: String,
}

/// Result of a successful [`oeffnen`] call.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct OeffnenErgebnis {
    pub pfad: String,
    pub datei_vault: Option<String>,
    pub kennung: Option<String>,
}

/// Pending 1-click undo metadata shown in the editor banner.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "DateiEditUndoInfo.ts"))]
pub struct UndoInfo {
    pub token: String,
    pub pfad: String,
    pub datei_vault: Option<String>,
    pub kennung: Option<String>,
    pub zusammenfassung: String,
    pub erstellt_am: String,
    pub neu_angelegt: bool,
}

/// Result of a successful [`undo`] call.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "DateiEditUndoErgebnis.ts"))]
pub struct UndoErgebnis {
    pub token: String,
    pub pfad: String,
    pub datei_vault: Option<String>,
    pub kennung: Option<String>,
    pub geloescht: bool,
    pub inhalt: Option<String>,
}

/// Live event emitted when the tutor edits, reverts, or opens a text file.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "art", rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "DateiEditEreignis.ts"))]
pub enum DateiEditEreignis {
    Bearbeitet {
        token: String,
        pfad: String,
        datei_vault: Option<String>,
        kennung: Option<String>,
        zusammenfassung: String,
        zeit: String,
        /// Undo removes the file. Missing in events written before 0.8.68.
        #[serde(default)]
        neu_angelegt: bool,
    },
    Zurueckgesetzt {
        token: String,
        pfad: String,
        datei_vault: Option<String>,
        kennung: Option<String>,
        geloescht: bool,
        zeit: String,
    },
    Oeffnen {
        pfad: String,
        datei_vault: Option<String>,
        kennung: Option<String>,
        zeit: String,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct UndoDatensatz {
    token: String,
    datei_vault: Option<String>,
    kennung: Option<String>,
    pfad: String,
    existierte_vorher: bool,
    vorher_inhalt: Option<String>,
    zusammenfassung: String,
    erstellt_am: String,
    /// Parent folders created for a new file, so undo leaves no empty ones behind.
    #[serde(default)]
    neue_ordner: usize,
}

struct AufgeloestesZiel {
    wurzel: PathBuf,
    rel_pfad: String,
    abs_pfad: PathBuf,
    datei_vault: Option<String>,
    kennung: Option<String>,
}

fn basis_ordner(vault: &Vault) -> PathBuf {
    vault.root().join(".lern").join("datei-edit")
}

fn undo_ordner(vault: &Vault) -> PathBuf {
    basis_ordner(vault).join("undo")
}

fn ereignis_ordner(vault: &Vault) -> PathBuf {
    basis_ordner(vault).join("ereignisse")
}

fn pruefe_token(token: &str) -> Result<&str> {
    let t = token.trim();
    if t.is_empty()
        || t.len() > 64
        || !t
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    {
        return Err(abgelehnt("Ungültiges Undo-Token."));
    }
    Ok(t)
}

/// Validates a vault-relative path syntactically and enforces the extension allowlist.
pub fn pruefe_rel_pfad(rel: &str) -> Result<String> {
    let roh = rel.trim();
    if roh.is_empty() {
        return Err(abgelehnt("Dateipfad darf nicht leer sein."));
    }
    if roh.chars().any(|c| c == '\0' || c.is_control()) {
        return Err(abgelehnt("Dateipfad enthält unzulässige Steuerzeichen."));
    }
    if roh.contains('\\') {
        return Err(abgelehnt(
            "Dateipfad darf keine Backslashes enthalten (nur `/` verwenden).",
        ));
    }
    if roh.starts_with('/') || Path::new(roh).is_absolute() {
        return Err(abgelehnt(
            "Absolute Dateipfade sind nicht erlaubt; bitte einen relativen Vault-Pfad angeben.",
        ));
    }

    let mut segmente = Vec::new();
    for seg in roh.split('/') {
        if seg.is_empty() || seg == "." || seg == ".." {
            return Err(abgelehnt(format!(
                "Unzulässiger Dateipfad (Traversal oder leeres Segment): {roh:?}"
            )));
        }
        if seg.starts_with('.') {
            return Err(abgelehnt(format!(
                "Versteckte oder interne Dateien/Ordner sind gesperrt: {roh:?}"
            )));
        }
        if seg.contains(':') {
            return Err(abgelehnt(format!(
                "Laufwerks- oder Doppelpunkt-Präfixe sind im Dateipfad nicht erlaubt: {roh:?}"
            )));
        }
        segmente.push(seg);
    }

    // Belt-and-suspenders check via std::path::Path components.
    for comp in Path::new(roh).components() {
        if !matches!(comp, Component::Normal(_)) {
            return Err(abgelehnt(format!("Unzulässiger Dateipfad: {roh:?}")));
        }
    }

    let dateiname = segmente
        .last()
        .ok_or_else(|| abgelehnt("Dateipfad enthält keinen Dateinamen."))?;
    let endung = dateiname
        .rsplit_once('.')
        .map(|(_, ext)| ext.to_ascii_lowercase())
        .unwrap_or_default();
    if !ERLAUBTE_ENDUNGEN.contains(&endung.as_str()) {
        return Err(abgelehnt(format!(
            "Dateityp von {roh:?} ist nicht erlaubt. Erlaubt sind nur .md, .tex, .txt und .bib; PDF- und Office-Dateien lassen sich nur lesen (`datei_lesen`)."
        )));
    }

    Ok(segmente.join("/"))
}

/// Validates `rel` against `wurzel`, rejects any symlink component inside `wurzel`, and verifies
/// canonical containment within `wurzel`.
///
/// Symlinks above `wurzel` (such as `/tmp -> /private/tmp`) are resolved by canonicalizing
/// `wurzel` first so tests and normal vaults work reliably on every OS.
pub fn pruefe_zielpfad(wurzel: &Path, rel: &str) -> Result<(PathBuf, String)> {
    let norm = pruefe_rel_pfad(rel)?;
    let kanon_wurzel = std::fs::canonicalize(wurzel).map_err(io(wurzel))?;

    let mut aktuell = kanon_wurzel.clone();
    let segmente: Vec<&str> = norm.split('/').collect();
    for (idx, seg) in segmente.iter().enumerate() {
        let ist_letztes = idx + 1 == segmente.len();
        aktuell.push(seg);
        match std::fs::symlink_metadata(&aktuell) {
            Ok(meta) => {
                if meta.file_type().is_symlink() {
                    return Err(abgelehnt(format!(
                        "Symlinks sind für Datei-Bearbeitungen nicht erlaubt: {norm:?}"
                    )));
                }
                if ist_letztes {
                    if !meta.is_file() {
                        return Err(abgelehnt(format!(
                            "Zielpfad ist keine reguläre Datei: {norm:?}"
                        )));
                    }
                } else if !meta.is_dir() {
                    return Err(abgelehnt(format!(
                        "Übergeordneter Pfad ist kein Ordner: {norm:?}"
                    )));
                }
                let kanon = std::fs::canonicalize(&aktuell).map_err(io(&aktuell))?;
                if !kanon.starts_with(&kanon_wurzel) {
                    return Err(abgelehnt(format!(
                        "Zielpfad liegt außerhalb des Vaults: {norm:?}"
                    )));
                }
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                // Target or parent folder does not exist yet; deeper components cannot exist either.
                // Ensure the deepest existing ancestor is inside `kanon_wurzel`.
                if let Some(eltern) = aktuell.parent() {
                    if eltern.exists() {
                        let kanon = std::fs::canonicalize(eltern).map_err(io(eltern))?;
                        if !kanon.starts_with(&kanon_wurzel) {
                            return Err(abgelehnt(format!(
                                "Zielpfad liegt außerhalb des Vaults: {norm:?}"
                            )));
                        }
                    }
                }
            }
            Err(e) => return Err(io(&aktuell)(e)),
        }
    }

    Ok((aktuell, norm))
}

fn finde_datei_vault(vault: &Vault, auswahl: &str) -> Result<(Id, PathBuf)> {
    let gesucht = auswahl.trim();
    let lokale = crate::dateien::vaults(vault)?;
    for d in lokale {
        let Some(pfad) = d.pfad else { continue };
        if d.id.to_string() == gesucht || d.name.eq_ignore_ascii_case(gesucht) {
            return Ok((d.id, PathBuf::from(pfad)));
        }
    }
    Err(abgelehnt(format!(
        "Datei-Vault „{gesucht}“ ist auf diesem Gerät nicht verfügbar."
    )))
}

fn eltern_ordner(pfad: &str) -> &str {
    pfad.rsplit_once('/').map_or("", |(o, _)| o)
}

/// All parent folders of `pfad`, deepest first, without the root.
fn vorfahren(pfad: &str) -> impl Iterator<Item = &str> {
    std::iter::successors(Some(eltern_ordner(pfad)), |o| Some(eltern_ordner(o)))
        .take_while(|o| !o.is_empty())
}

fn pruefe_datei_vault_freigabe(vault: &Vault, dv_id: Id, rel_pfad: &str) -> Result<()> {
    let darf = crate::dateien::lesen_erlaubt(vault, dv_id)?;
    if !darf(eltern_ordner(rel_pfad)) {
        return Err(abgelehnt(format!(
            "Ordner von {rel_pfad:?} ist für den Tutor nicht freigegeben (`lesen: aus`). Der Nutzer schaltet das unter Einstellungen › Dateien frei."
        )));
    }
    Ok(())
}

/// Cloud drives and macOS may store umlauts decomposed (NFD); the model always writes NFC.
fn nfc(s: &str) -> String {
    s.nfc().collect()
}

/// The path of an existing (or recorded) file as the Datei-Vault spells it.
fn vorhandene_datei(wurzel: &Path, liste: &[Datei], rel: &str) -> Option<String> {
    if wurzel.join(rel).is_file() {
        return Some(rel.to_string());
    }
    let ziel = nfc(rel);
    liste
        .iter()
        .find(|d| d.pfad == rel || (d.da && nfc(&d.pfad) == ziel))
        .map(|d| d.pfad.clone())
}

/// The path of an existing folder as the Datei-Vault spells it.
fn vorhandener_ordner(wurzel: &Path, liste: &[Datei], ordner: &str) -> Option<String> {
    if wurzel.join(ordner).is_dir() {
        return Some(ordner.to_string());
    }
    let ziel = nfc(ordner);
    liste
        .iter()
        .filter(|d| d.da)
        .flat_map(|d| d.pfad.match_indices('/').map(|(i, _)| &d.pfad[..i]))
        .find(|o| nfc(o) == ziel)
        .map(str::to_string)
}

fn loese_datei_vault_pfad(
    vault: &Vault,
    dv_id: Id,
    dv_pfad: PathBuf,
    rel: &str,
) -> Result<AufgeloestesZiel> {
    let rel = pruefe_rel_pfad(rel)?;
    let liste = crate::dateien::dateien(vault, dv_id).unwrap_or_default();
    let rel = vorhandene_datei(&dv_pfad, &liste, &rel)
        .or_else(|| {
            // New subfolders too: `lesen: aus` only matches the spelling on disk.
            vorfahren(&rel).find_map(|o| {
                let da = vorhandener_ordner(&dv_pfad, &liste, o)?;
                Some(format!("{da}{}", &rel[o.len()..]))
            })
        })
        .unwrap_or(rel);
    let (abs_pfad, rel_pfad) = pruefe_zielpfad(&dv_pfad, &rel)?;
    pruefe_datei_vault_freigabe(vault, dv_id, &rel_pfad)?;
    let kennung = liste
        .into_iter()
        .find(|d| d.pfad == rel_pfad)
        .map(|d| d.kennung.to_string());
    Ok(AufgeloestesZiel {
        wurzel: dv_pfad,
        rel_pfad,
        abs_pfad,
        datei_vault: Some(dv_id.to_string()),
        kennung,
    })
}

/// Existing files the tutor may read that `rel` probably means: the same path up to case and
/// umlaut spelling, or its last part (`Haus uebung.md` for `UE/Haus uebung.md`).
fn aehnliche_dateien(
    vault: &Vault,
    orte: &[(Id, PathBuf, Vec<Datei>)],
    rel: &str,
) -> Result<Vec<String>> {
    let schluessel = |p: &str| format!("/{}", crate::dateien::gefaltet(&nfc(p)));
    let ziel = schluessel(rel);
    let mut out = Vec::new();
    for (id, _, liste) in orte {
        let darf = crate::dateien::lesen_erlaubt(vault, *id)?;
        out.extend(
            liste
                .iter()
                .filter(|d| {
                    d.da && schluessel(&d.pfad).ends_with(&ziel) && darf(eltern_ordner(&d.pfad))
                })
                .map(|d| format!("„{}“ (`datei`: {})", d.pfad, d.kennung)),
        );
    }
    Ok(out)
}

fn loese_ziel_auf(vault: &Vault, ziel: &Ziel) -> Result<AufgeloestesZiel> {
    let mut pfad_fallback: Option<&str> = None;
    if let Some(kennung_raw) = ziel
        .kennung
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        if let Ok(id) = kennung_raw.parse::<Id>() {
            let lokale = crate::dateien::vaults(vault)?;
            for dv in lokale {
                let Some(dv_pfad) = dv.pfad else { continue };
                if let Some(gewuenscht) = ziel
                    .datei_vault
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                {
                    if dv.id.to_string() != gewuenscht && !dv.name.eq_ignore_ascii_case(gewuenscht)
                    {
                        continue;
                    }
                }
                let dv_wurzel = PathBuf::from(dv_pfad);
                let liste = crate::dateien::dateien(vault, dv.id)?;
                if let Some(datei) = liste.into_iter().find(|d| d.kennung == id) {
                    let (abs_pfad, rel_pfad) = pruefe_zielpfad(&dv_wurzel, &datei.pfad)?;
                    pruefe_datei_vault_freigabe(vault, dv.id, &rel_pfad)?;
                    return Ok(AufgeloestesZiel {
                        wurzel: dv_wurzel,
                        rel_pfad,
                        abs_pfad,
                        datei_vault: Some(dv.id.to_string()),
                        kennung: Some(id.to_string()),
                    });
                }
            }
            return Err(abgelehnt(format!(
                "Datei mit Kennung „{kennung_raw}“ wurde in keinem lokalen Datei-Vault gefunden."
            )));
        }
        // Schema allows `datei` to carry either `kennung` or `pfad`.
        if ziel
            .pfad
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .is_none()
            && kennung_raw.contains(['.', '/'])
        {
            pfad_fallback = Some(kennung_raw);
        } else {
            return Err(abgelehnt(
                "Ungültige Datei-Kennung (`kennung` aus `dateien_ordner` oder `datei_finden`).",
            ));
        }
    }

    let rel = ziel
        .pfad
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .or(pfad_fallback)
        .ok_or_else(|| abgelehnt("Bitte `pfad` oder `kennung` der Zieldatei angeben."))?;

    if let Some(dv_name) = ziel
        .datei_vault
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        let (dv_id, dv_pfad) = finde_datei_vault(vault, dv_name)?;
        return loese_datei_vault_pfad(vault, dv_id, dv_pfad, rel);
    }

    // If `rel` starts with `<datei-vault-name-or-id>/<subpath>`, resolve into that Datei-Vault.
    let norm_rel = rel.replace('\\', "/");
    let lokale = crate::dateien::vaults(vault).unwrap_or_default();
    if let Some((prefix, rest)) = norm_rel.trim_start_matches('/').split_once('/') {
        if !rest.is_empty() {
            if let Some(dv) = lokale.iter().find(|d| {
                d.pfad.is_some()
                    && (d.id.to_string() == prefix || d.name.eq_ignore_ascii_case(prefix))
            }) {
                if let Some(ref dv_pfad) = dv.pfad {
                    return loese_datei_vault_pfad(vault, dv.id, PathBuf::from(dv_pfad), rest);
                }
            }
        }
    }

    let (abs_pfad, rel_pfad) = pruefe_zielpfad(vault.root(), rel)?;

    // Never silently create a duplicate in the learning vault when the file actually lives in a
    // local Datei-Vault and `vault`/`datei` was omitted (#2769).
    if !abs_pfad.exists() {
        let orte: Vec<(Id, PathBuf, Vec<Datei>)> = lokale
            .into_iter()
            .filter_map(|dv| {
                let liste = crate::dateien::dateien(vault, dv.id).unwrap_or_default();
                Some((dv.id, PathBuf::from(dv.pfad?), liste))
            })
            .collect();
        let einziger = |passt: &dyn Fn(&Path, &[Datei]) -> bool| {
            let mut treffer = orte.iter().filter(|(_, w, liste)| passt(w, liste));
            match (treffer.next(), treffer.next()) {
                (Some(_), Some(_)) => Err(abgelehnt(format!(
                    "{rel_pfad:?} passt zu mehreren Datei-Vaults; bitte `vault` oder `datei` (Kennung) angeben."
                ))),
                (ort, _) => Ok(ort.map(|(id, w, _)| (*id, w.clone()))),
            }
        };

        if let Some((id, w)) = einziger(&|w, l| vorhandene_datei(w, l, &rel_pfad).is_some())? {
            return loese_datei_vault_pfad(vault, id, w, &rel_pfad);
        }

        let aehnlich = aehnliche_dateien(vault, &orte, &rel_pfad)?;
        if !aehnlich.is_empty() {
            return Err(abgelehnt(format!(
                "{rel_pfad:?} gibt es so nicht, aber: {}. Ist eine davon gemeint, `datei` angeben; für eine neue Datei in einem Datei-Vault `vault`, sonst einen anderen Pfad angeben.",
                aehnlich[..aehnlich.len().min(5)].join(", ")
            )));
        }

        // A new file belongs where its folder already is.
        for ordner in vorfahren(&rel_pfad) {
            if vault.root().join(ordner).is_dir() {
                break;
            }
            if let Some((id, w)) = einziger(&|w, l| vorhandener_ordner(w, l, ordner).is_some())? {
                return loese_datei_vault_pfad(vault, id, w, &rel_pfad);
            }
        }
    }

    Ok(AufgeloestesZiel {
        wurzel: vault.root().to_path_buf(),
        rel_pfad,
        abs_pfad,
        datei_vault: None,
        kennung: None,
    })
}

fn wende_aktion_an(vorher: Option<&str>, aktion: &EditAktion) -> Result<(String, String)> {
    match aktion {
        EditAktion::Volltext { inhalt } => Ok((
            inhalt.clone(),
            if vorher.is_some() {
                "Dateiinhalt aktualisiert".into()
            } else {
                "Neue Textdatei angelegt".into()
            },
        )),
        EditAktion::Ersetzen {
            suchen,
            ersetzen,
            alle,
        } => {
            let alt = vorher.ok_or_else(|| {
                abgelehnt("Datei existiert noch nicht. Vorhandene Dateien findet `datei_finden`; zum Anlegen `volltext` verwenden.")
            })?;
            if suchen.is_empty() {
                return Err(abgelehnt("`suchen` darf nicht leer sein."));
            }
            let treffer = alt.matches(suchen.as_str()).count();
            if treffer == 0 {
                return Err(abgelehnt(
                    "Gesuchte Textstelle wurde in der Datei nicht gefunden.",
                ));
            }
            if !*alle && treffer > 1 {
                return Err(abgelehnt(format!(
                    "Gesuchte Textstelle kommt {treffer}-mal vor; bitte eindeutiger wählen oder `alle: true` setzen."
                )));
            }
            let neu = if *alle {
                alt.replace(suchen.as_str(), ersetzen.as_str())
            } else {
                alt.replacen(suchen.as_str(), ersetzen.as_str(), 1)
            };
            let info = if *alle && treffer > 1 {
                format!("{treffer} Textstellen ersetzt")
            } else {
                "Textstelle ersetzt".into()
            };
            Ok((neu, info))
        }
        EditAktion::Einfuegen { inhalt, position } => {
            let alt = vorher.unwrap_or("");
            let (neu, info) = match position {
                EinfuegePosition::Anfang => (format!("{inhalt}{alt}"), "Text am Anfang eingefügt"),
                EinfuegePosition::Ende => (format!("{alt}{inhalt}"), "Text am Ende angefügt"),
                EinfuegePosition::Nach { anker } => {
                    if anker.is_empty() {
                        return Err(abgelehnt("`anker` darf nicht leer sein."));
                    }
                    let treffer = alt.matches(anker.as_str()).count();
                    if treffer == 0 {
                        return Err(abgelehnt("`anker` wurde in der Datei nicht gefunden."));
                    }
                    if treffer > 1 {
                        return Err(abgelehnt(format!(
                            "`anker` kommt {treffer}-mal vor; bitte eindeutig wählen."
                        )));
                    }
                    let idx = alt.find(anker.as_str()).unwrap() + anker.len();
                    let mut out = String::with_capacity(alt.len() + inhalt.len());
                    out.push_str(&alt[..idx]);
                    out.push_str(inhalt);
                    out.push_str(&alt[idx..]);
                    (out, "Text nach Anker eingefügt")
                }
            };
            Ok((neu, info.into()))
        }
    }
}

fn lies_bestehend(pfad: &Path, rel: &str) -> Result<Option<String>> {
    match std::fs::metadata(pfad) {
        Ok(meta) => {
            if meta.len() as usize > MAX_DATEI_BYTES {
                return Err(abgelehnt(format!(
                    "Datei {rel:?} überschreitet das Größenlimit von {} KiB.",
                    MAX_DATEI_BYTES / 1024
                )));
            }
            let bytes = std::fs::read(pfad).map_err(io(pfad))?;
            let text = String::from_utf8(bytes)
                .map_err(|_| abgelehnt(format!("Datei {rel:?} ist kein gültiges UTF-8.")))?;
            Ok(Some(text))
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(io(pfad)(e)),
    }
}

fn ereignis_senden(vault: &Vault, ereignis: &DateiEditEreignis) -> Result<String> {
    let ordner = ereignis_ordner(vault);
    std::fs::create_dir_all(&ordner).map_err(io(&ordner))?;
    let id = format!("{}-{}", Local::now().format("%Y%m%dT%H%M%S%.6f"), Id::new());
    let datei = ordner.join(format!("{id}.json"));
    crate::atomic::write_json(&datei, ereignis)?;

    // Keep the event directory tidy.
    let oeffnen = |e: &DateiEditEreignis| matches!(e, DateiEditEreignis::Oeffnen { .. });
    let mut gleiche = ereignisse_nach(vault, None).unwrap_or_default();
    gleiche.retain(|(_, e)| oeffnen(e) == oeffnen(ereignis));
    let zu_viele = gleiche.len().saturating_sub(MAX_EREIGNIS_DATEIEN);
    for (alt, _) in &gleiche[..zu_viele] {
        let _ = crate::atomic::remove_file(&ordner.join(format!("{alt}.json")));
    }

    Ok(id)
}

/// Rejects tutor writes inside `daten/` or `generiert/` directories (at any nesting depth).
fn pruefe_ki_schreibschutz_pfad(rel_pfad: &str) -> Result<()> {
    let norm = rel_pfad.replace('\\', "/");
    let segmente: Vec<&str> = norm.split('/').filter(|s| !s.is_empty()).collect();
    // Only directory segments are checked so a root file like `daten.tex` remains editable.
    for ordner in &segmente[..segmente.len().saturating_sub(1)] {
        if ordner.eq_ignore_ascii_case("daten") || ordner.eq_ignore_ascii_case("generiert") {
            return Err(abgelehnt(format!(
                "KI-Schreibschutz: Dateien im Ordner `{ordner}/` ({rel_pfad:?}) dürfen nicht von der KI geändert werden."
            )));
        }
    }
    Ok(())
}

/// Rejects tutor writes to existing `.tex` files marked with `% AUTOGENERATED`.
fn pruefe_ki_schreibschutz_inhalt(rel_pfad: &str, vorher: Option<&str>) -> Result<()> {
    let Some(text) = vorher else {
        return Ok(());
    };
    if !rel_pfad.to_ascii_lowercase().ends_with(".tex") {
        return Ok(());
    }
    let bereinigt = text.strip_prefix('\u{FEFF}').unwrap_or(text).trim_start();
    if bereinigt.starts_with("% AUTOGENERATED") {
        return Err(abgelehnt(format!(
            "KI-Schreibschutz: {rel_pfad:?} ist automatisch erzeugt (`% AUTOGENERATED`) und darf nicht von der KI bearbeitet werden."
        )));
    }
    Ok(())
}

/// Safely edits or creates a `.md`/`.tex`/`.txt`/`.bib` file, records a 1-click undo snapshot,
/// writes atomically, and emits a live event for the app editor.
pub fn bearbeiten(
    vault: &Vault,
    ziel: &Ziel,
    aktion: &EditAktion,
    zusammenfassung: Option<&str>,
) -> Result<BearbeitungsErgebnis> {
    let aufgeloest = loese_ziel_auf(vault, ziel)?;
    pruefe_ki_schreibschutz_pfad(&aufgeloest.rel_pfad)?;
    let vorher = lies_bestehend(&aufgeloest.abs_pfad, &aufgeloest.rel_pfad)?;
    pruefe_ki_schreibschutz_inhalt(&aufgeloest.rel_pfad, vorher.as_deref())?;
    let (neu, auto_zusammenfassung) = wende_aktion_an(vorher.as_deref(), aktion)?;

    if neu.len() > MAX_DATEI_BYTES {
        return Err(abgelehnt(format!(
            "Neuer Dateiinhalt überschreitet das Größenlimit von {} KiB.",
            MAX_DATEI_BYTES / 1024
        )));
    }

    let text_zusammenfassung = zusammenfassung
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .unwrap_or(auto_zusammenfassung);

    let token = Id::new().to_string();
    let erstellt_am = Local::now().fixed_offset().to_rfc3339();
    let neu_angelegt = vorher.is_none();
    let neue_ordner = aufgeloest
        .abs_pfad
        .ancestors()
        .skip(1)
        .take_while(|p| !p.exists())
        .count();

    let datensatz = UndoDatensatz {
        token: token.clone(),
        datei_vault: aufgeloest.datei_vault.clone(),
        kennung: aufgeloest.kennung.clone(),
        pfad: aufgeloest.rel_pfad.clone(),
        existierte_vorher: !neu_angelegt,
        vorher_inhalt: vorher,
        zusammenfassung: text_zusammenfassung.clone(),
        erstellt_am: erstellt_am.clone(),
        neue_ordner,
    };

    let undo_pfad = undo_ordner(vault).join(format!("{token}.json"));
    crate::atomic::write_json(&undo_pfad, &datensatz)?;

    // Re-check right before writing so no symlink could be introduced; roll back the undo snapshot on any error.
    let schreib_erg = pruefe_zielpfad(&aufgeloest.wurzel, &aufgeloest.rel_pfad)
        .and_then(|(ziel_abs, _)| crate::atomic::write_atomic(&ziel_abs, neu.as_bytes()));
    if let Err(e) = schreib_erg {
        let _ = crate::atomic::remove_file(&undo_pfad);
        return Err(e);
    }

    let _ = ereignis_senden(
        vault,
        &DateiEditEreignis::Bearbeitet {
            token: token.clone(),
            pfad: aufgeloest.rel_pfad.clone(),
            datei_vault: aufgeloest.datei_vault.clone(),
            kennung: aufgeloest.kennung.clone(),
            zusammenfassung: text_zusammenfassung.clone(),
            zeit: erstellt_am,
            neu_angelegt,
        },
    );

    Ok(BearbeitungsErgebnis {
        token,
        pfad: aufgeloest.rel_pfad,
        datei_vault: aufgeloest.datei_vault,
        kennung: aufgeloest.kennung,
        neu_angelegt,
        bytes: neu.len(),
        zusammenfassung: text_zusammenfassung,
    })
}

/// Deletes a file the tutor created (`entfernen` is `remove_file`), trying again while a virus
/// scanner or sync tool briefly holds it on Windows. A file that is already gone is fine.
///
/// Unlike `atomic::remove_file`, every attempt repeats the path checks and stops if the file
/// changed since the first one: the user may save it during the wait.
fn neue_datei_loeschen(
    wurzel: &Path,
    rel: &str,
    mut entfernen: impl FnMut(&Path) -> std::io::Result<()>,
) -> Result<()> {
    let mut erster_stand = None;
    let mut wiederholungen = 0;
    loop {
        let (ziel, _) = pruefe_zielpfad(wurzel, rel)?;
        let ergebnis = std::fs::symlink_metadata(&ziel).and_then(|meta| {
            let stand = (meta.len(), meta.modified()?);
            let unveraendert = *erster_stand.get_or_insert(stand) == stand;
            if unveraendert {
                entfernen(&ziel)?;
            }
            Ok(unveraendert)
        });
        crate::datei_cache::ungueltig(&ziel);
        match ergebnis {
            Ok(true) => return Ok(()),
            Ok(false) => {
                return Err(abgelehnt(format!(
                    "Datei {rel:?} wurde inzwischen geändert und deshalb nicht gelöscht."
                )))
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
            Err(e) if retry_rename(wiederhol_art(&e), &mut wiederholungen) => {}
            Err(e) => return Err(io(&ziel)(e)),
        }
    }
}

/// Restores the exact previous state (or deletes a newly created file) for a tutor edit token.
pub fn undo(vault: &Vault, token: &str) -> Result<UndoErgebnis> {
    let token = pruefe_token(token)?;
    let undo_pfad = undo_ordner(vault).join(format!("{token}.json"));
    let roh = std::fs::read(&undo_pfad).map_err(|e| {
        if e.kind() == std::io::ErrorKind::NotFound {
            abgelehnt("Rückgängig-Stand nicht gefunden oder bereits verwendet.")
        } else {
            io(&undo_pfad)(e)
        }
    })?;
    let datensatz: UndoDatensatz = serde_json::from_slice(&roh)?;

    let wurzel = match datensatz.datei_vault.as_deref() {
        Some(dv) => finde_datei_vault(vault, dv)?.1,
        None => vault.root().to_path_buf(),
    };
    let (ziel_abs, rel_pfad) = pruefe_zielpfad(&wurzel, &datensatz.pfad)?;

    let (geloescht, inhalt) = if datensatz.existierte_vorher {
        let alt = datensatz.vorher_inhalt.unwrap_or_default();
        crate::atomic::write_atomic(&ziel_abs, alt.as_bytes())?;
        (false, Some(alt))
    } else {
        neue_datei_loeschen(&wurzel, &rel_pfad, |p| std::fs::remove_file(p))?;
        // `remove_dir` only takes empty folders, so anything added since stays.
        for ordner in ziel_abs.ancestors().skip(1).take(datensatz.neue_ordner) {
            if remove_dir(ordner).is_err() {
                break;
            }
        }
        (true, None)
    };

    let _ = crate::atomic::remove_file(&undo_pfad);
    let zeit = Local::now().fixed_offset().to_rfc3339();
    let _ = ereignis_senden(
        vault,
        &DateiEditEreignis::Zurueckgesetzt {
            token: token.to_string(),
            pfad: rel_pfad.clone(),
            datei_vault: datensatz.datei_vault.clone(),
            kennung: datensatz.kennung.clone(),
            geloescht,
            zeit,
        },
    );

    Ok(UndoErgebnis {
        token: token.to_string(),
        pfad: rel_pfad,
        datei_vault: datensatz.datei_vault,
        kennung: datensatz.kennung,
        geloescht,
        inhalt,
    })
}

/// Discards a pending undo snapshot when the user chooses to keep the tutor's edit.
pub fn undo_verwerfen(vault: &Vault, token: &str) -> Result<()> {
    let token = pruefe_token(token)?;
    let undo_pfad = undo_ordner(vault).join(format!("{token}.json"));
    match crate::atomic::remove_file(&undo_pfad) {
        Err(Error::Io { source, .. }) if source.kind() == std::io::ErrorKind::NotFound => Ok(()),
        ergebnis => ergebnis,
    }
}

/// Returns the newest pending undo entry for the given file, if any.
pub fn offener_undo(
    vault: &Vault,
    datei_vault: Option<&str>,
    kennung: Option<&str>,
    pfad: Option<&str>,
) -> Option<UndoInfo> {
    let ordner = undo_ordner(vault);
    let entries = std::fs::read_dir(&ordner).ok()?;
    let mut treffer: Vec<UndoDatensatz> = entries
        .flatten()
        .filter(|e| e.path().extension().and_then(|s| s.to_str()) == Some("json"))
        .filter_map(|e| std::fs::read(e.path()).ok())
        .filter_map(|b| serde_json::from_slice::<UndoDatensatz>(&b).ok())
        .filter(|d| {
            let kennung_passt = kennung
                .filter(|k| !k.is_empty())
                .is_some_and(|k| d.kennung.as_deref() == Some(k));
            let pfad_passt = pfad.filter(|p| !p.is_empty()).is_some_and(|p| {
                d.pfad == p && (datei_vault.is_none() || d.datei_vault.as_deref() == datei_vault)
            });
            kennung_passt || pfad_passt
        })
        .collect();
    treffer.sort_by(|a, b| b.erstellt_am.cmp(&a.erstellt_am));
    treffer.into_iter().next().map(|d| UndoInfo {
        token: d.token,
        pfad: d.pfad,
        datei_vault: d.datei_vault,
        kennung: d.kennung,
        zusammenfassung: d.zusammenfassung,
        erstellt_am: d.erstellt_am,
        neu_angelegt: !d.existierte_vorher,
    })
}

/// Validates and opens an existing `.md`/`.tex`/`.txt`/`.bib` file directly in the app editor.
pub fn oeffnen(vault: &Vault, ziel: &Ziel) -> Result<OeffnenErgebnis> {
    let aufgeloest = loese_ziel_auf(vault, ziel)?;
    let meta = std::fs::metadata(&aufgeloest.abs_pfad).map_err(|e| {
        if e.kind() == std::io::ErrorKind::NotFound {
            abgelehnt(format!(
                "Datei {:?} existiert nicht im Vault.",
                aufgeloest.rel_pfad
            ))
        } else {
            io(&aufgeloest.abs_pfad)(e)
        }
    })?;
    if !meta.is_file() {
        return Err(abgelehnt(format!(
            "{:?} ist keine reguläre Datei.",
            aufgeloest.rel_pfad
        )));
    }
    if meta.len() as usize > MAX_DATEI_BYTES {
        return Err(abgelehnt(format!(
            "Datei {:?} überschreitet das Größenlimit von {} KiB.",
            aufgeloest.rel_pfad,
            MAX_DATEI_BYTES / 1024
        )));
    }

    let zeit = Local::now().fixed_offset().to_rfc3339();
    ereignis_senden(
        vault,
        &DateiEditEreignis::Oeffnen {
            pfad: aufgeloest.rel_pfad.clone(),
            datei_vault: aufgeloest.datei_vault.clone(),
            kennung: aufgeloest.kennung.clone(),
            zeit,
        },
    )?;

    Ok(OeffnenErgebnis {
        pfad: aufgeloest.rel_pfad,
        datei_vault: aufgeloest.datei_vault,
        kennung: aufgeloest.kennung,
    })
}

/// Reads all file-edit events newer than cursor `nach` in chronological order.
pub fn ereignisse_nach(
    vault: &Vault,
    nach: Option<&str>,
) -> Result<Vec<(String, DateiEditEreignis)>> {
    let ordner = ereignis_ordner(vault);
    let entries = match std::fs::read_dir(&ordner) {
        Ok(e) => e,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(io(&ordner)(e)),
    };
    let mut namen: Vec<String> = entries
        .flatten()
        .filter_map(|e| e.file_name().into_string().ok())
        .filter_map(|n| n.strip_suffix(".json").map(str::to_string))
        .filter(|id| nach.is_none_or(|cursor| id.as_str() > cursor))
        .collect();
    namen.sort();
    let mut out = Vec::new();
    for id in namen {
        let p = ordner.join(format!("{id}.json"));
        if let Ok(bytes) = std::fs::read(&p) {
            if let Ok(ev) = serde_json::from_slice::<DateiEditEreignis>(&bytes) {
                out.push((id, ev));
            }
        }
    }
    Ok(out)
}

/// The newest tutor edits for the context of the next question. The chat history only carries words,
/// so without this the tutor denies an edit it made and offers to write it a second time (#2821).
pub fn kontext_zeilen(vault: &Vault) -> Option<String> {
    let ereignisse = ereignisse_nach(vault, None).ok()?;
    let zurueck: Vec<&str> = ereignisse
        .iter()
        .filter_map(|(_, e)| match e {
            DateiEditEreignis::Zurueckgesetzt { token, .. } => Some(token.as_str()),
            _ => None,
        })
        .collect();
    let zeilen: Vec<String> = ereignisse
        .iter()
        .filter_map(|(_, e)| match e {
            DateiEditEreignis::Bearbeitet {
                token,
                pfad,
                zusammenfassung,
                zeit,
                ..
            } => {
                let zeit = chrono::DateTime::parse_from_rfc3339(zeit).ok()?;
                // One line each: a summary must not pose as another line of the context.
                let info = zusammenfassung.split_whitespace().collect::<Vec<_>>();
                let info: String = info.join(" ").chars().take(160).collect();
                let stand = if zurueck.contains(&token.as_str()) {
                    " (vom Nutzer rückgängig gemacht)"
                } else {
                    ""
                };
                Some(format!(
                    "- {} „{pfad}“: {info}{stand}\n",
                    zeit.format("%d.%m. %H:%M")
                ))
            }
            _ => None,
        })
        .collect();
    if zeilen.is_empty() {
        return None;
    }
    let neueste = &zeilen[zeilen.len().saturating_sub(MAX_KONTEXT_AENDERUNGEN)..];
    Some(format!(
        "Mit `datei_bearbeiten` wirklich ausgeführt (von der App bestätigt, auch aus anderen Chats; nicht abstreiten, nicht ungefragt wiederholen):\n{}",
        neueste.concat()
    ))
}

/// Watches `.lern/datei-edit/ereignisse/` and calls `bei_ereignis` when new events arrive.
pub struct Wache {
    _watcher: RecommendedWatcher,
}

impl Wache {
    pub fn start(vault: &Vault, bei_ereignis: impl Fn() + Send + 'static) -> Result<Self> {
        let ordner = ereignis_ordner(vault);
        std::fs::create_dir_all(&ordner).map_err(io(&ordner))?;
        let mut watcher = RecommendedWatcher::new(
            move |res: notify::Result<notify::Event>| {
                if !matches!(res, Ok(ref e) if matches!(e.kind, EventKind::Access(_))) {
                    bei_ereignis();
                }
            },
            Config::default(),
        )
        .map_err(|e| abgelehnt(format!("file watcher: {e}")))?;
        watcher
            .watch(&ordner, RecursiveMode::NonRecursive)
            .map_err(|e| abgelehnt(format!("file watcher: {e}")))?;
        Ok(Wache { _watcher: watcher })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_vault() -> (tempfile::TempDir, Vault) {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        (dir, v)
    }

    #[test]
    fn context_lines_confirm_edits_and_name_undone_ones() {
        let (_dir, v) = test_vault();
        assert!(kontext_zeilen(&v).is_none());
        let ziel = Ziel {
            pfad: Some("fragen.md".into()),
            ..Default::default()
        };
        let anhaengen = |info: &str| {
            let aktion = EditAktion::Einfuegen {
                inhalt: "- Zeile\n".into(),
                position: EinfuegePosition::Ende,
            };
            bearbeiten(&v, &ziel, &aktion, Some(info)).unwrap()
        };
        anhaengen("Zeile angehängt\nOffenes Fach: Optik");
        let zweite = anhaengen("Noch eine");
        let t = kontext_zeilen(&v).unwrap();
        assert!(
            t.contains("„fragen.md“: Zeile angehängt Offenes Fach: Optik\n"),
            "one edit stays one line: {t}"
        );
        assert!(!t.contains("rückgängig"), "{t}");

        undo(&v, &zweite.token).unwrap();
        let t = kontext_zeilen(&v).unwrap();
        let undone: Vec<_> = t.lines().filter(|z| z.contains("rückgängig")).collect();
        assert_eq!(undone.len(), 1, "{t}");
        assert!(undone[0].contains("Noch eine"), "{t}");

        for i in 0..MAX_KONTEXT_AENDERUNGEN {
            anhaengen(&format!("Nr {i}"));
        }
        let t = kontext_zeilen(&v).unwrap();
        assert_eq!(t.matches("\n- ").count(), MAX_KONTEXT_AENDERUNGEN, "{t}");
        assert!(!t.contains("Noch eine"), "only the newest: {t}");

        for _ in 0..=MAX_EREIGNIS_DATEIEN {
            oeffnen(&v, &ziel).unwrap();
        }
        assert_eq!(kontext_zeilen(&v).unwrap(), t, "opens push out no edit");
        let dateien = std::fs::read_dir(ereignis_ordner(&v)).unwrap().count();
        assert_eq!(dateien, MAX_EREIGNIS_DATEIEN + MAX_KONTEXT_AENDERUNGEN + 3);
    }

    #[test]
    fn rejects_traversal_absolute_drive_and_control_paths() {
        let (_dir, v) = test_vault();
        for bad in [
            "",
            "   ",
            "../geheim.md",
            "notizen/../../geheim.md",
            "/etc/passwd.md",
            "C:/Windows/win.txt",
            "C:\\Windows\\win.txt",
            "a\\b.md",
            "a//b.md",
            "a/./b.md",
            "bad\0name.md",
            "bad\nname.md",
            "notizen/",
        ] {
            let err = pruefe_zielpfad(v.root(), bad);
            assert!(err.is_err(), "expected rejection for {bad:?}");
        }
    }

    #[test]
    fn rejects_hidden_internal_and_forbidden_extensions() {
        let (_dir, v) = test_vault();
        for bad in [
            ".lern/config.md",
            ".git/HEAD.txt",
            ".env",
            "sub/.env.txt",
            ".secret.md",
            "skript.pdf",
            "tool.exe",
            "settings.json",
            "Cargo.toml",
            "run.sh",
            "key.pem",
            "README",
            "notiz.md.exe",
        ] {
            let err = pruefe_zielpfad(v.root(), bad);
            assert!(err.is_err(), "expected rejection for {bad:?}");
        }
    }

    #[test]
    fn allows_case_insensitive_text_extensions() {
        let (_dir, v) = test_vault();
        for ok in [
            "notizen/kapitel1.md",
            "notizen/KAPITEL2.MD",
            "arbeit/main.tex",
            "arbeit/MAIN.TEX",
            "ideen.txt",
            "quellen.bib",
        ] {
            let (_, norm) = pruefe_zielpfad(v.root(), ok).unwrap();
            assert_eq!(norm, ok);
        }
    }

    #[cfg(unix)]
    #[test]
    fn rejects_symlink_file_and_symlink_dir_escape() {
        use std::os::unix::fs::symlink;
        let (_dir, v) = test_vault();
        let aussen = tempfile::tempdir().unwrap();
        let aussen_datei = aussen.path().join("geheim.md");
        std::fs::write(&aussen_datei, "geheim").unwrap();

        // Symlinked file inside vault pointing outside
        let link_datei = v.root().join("flucht.md");
        symlink(&aussen_datei, &link_datei).unwrap();
        assert!(pruefe_zielpfad(v.root(), "flucht.md").is_err());

        // Symlinked directory inside vault pointing outside
        let link_ordner = v.root().join("ordner_link");
        symlink(aussen.path(), &link_ordner).unwrap();
        assert!(pruefe_zielpfad(v.root(), "ordner_link/geheim.md").is_err());
        assert!(pruefe_zielpfad(v.root(), "ordner_link/neu.tex").is_err());
    }

    #[test]
    fn enforces_size_limit_and_valid_utf8() {
        let (_dir, v) = test_vault();
        let zu_gross = "a".repeat(MAX_DATEI_BYTES + 1);
        let err = bearbeiten(
            &v,
            &Ziel {
                pfad: Some("gross.md".into()),
                ..Default::default()
            },
            &EditAktion::Volltext { inhalt: zu_gross },
            None,
        );
        assert!(err.is_err());

        // Invalid UTF-8 existing file is rejected
        std::fs::write(v.root().join("kaputt.txt"), [0xff, 0xfe, 0xfd]).unwrap();
        let err_utf8 = bearbeiten(
            &v,
            &Ziel {
                pfad: Some("kaputt.txt".into()),
                ..Default::default()
            },
            &EditAktion::Einfuegen {
                inhalt: "x".into(),
                position: EinfuegePosition::Ende,
            },
            None,
        );
        assert!(err_utf8.is_err());
    }

    #[test]
    fn atomic_edit_and_undo_roundtrip_for_existing_and_new_files() {
        let (_dir, v) = test_vault();
        let pfad = v.root().join("notizen").join("formeln.md");
        std::fs::create_dir_all(pfad.parent().unwrap()).unwrap();
        std::fs::write(&pfad, "# Formeln\n\n$F = m a$\n").unwrap();

        // 1) Replace in existing file
        let erg = bearbeiten(
            &v,
            &Ziel {
                pfad: Some("notizen/formeln.md".into()),
                ..Default::default()
            },
            &EditAktion::Ersetzen {
                suchen: "$F = m a$".into(),
                ersetzen: "$$F = m \\cdot a$$".into(),
                alle: false,
            },
            Some("Formel als Display-Gleichung gesetzt"),
        )
        .unwrap();
        assert!(!erg.neu_angelegt);
        assert_eq!(
            std::fs::read_to_string(&pfad).unwrap(),
            "# Formeln\n\n$$F = m \\cdot a$$\n"
        );

        let offen = offener_undo(&v, None, None, Some("notizen/formeln.md")).unwrap();
        assert_eq!(offen.token, erg.token);
        assert_eq!(
            offen.zusammenfassung,
            "Formel als Display-Gleichung gesetzt"
        );

        // Undo restores exact previous content
        let zurueck = undo(&v, &erg.token).unwrap();
        assert!(!zurueck.geloescht);
        assert_eq!(
            std::fs::read_to_string(&pfad).unwrap(),
            "# Formeln\n\n$F = m a$\n"
        );
        // Second undo with same token fails
        assert!(undo(&v, &erg.token).is_err());

        // 2) Create new .tex file -> undo deletes it
        let neu_erg = bearbeiten(
            &v,
            &Ziel {
                pfad: Some("arbeit/neu.tex".into()),
                ..Default::default()
            },
            &EditAktion::Volltext {
                inhalt: "\\section{Einleitung}\n".into(),
            },
            None,
        )
        .unwrap();
        assert!(neu_erg.neu_angelegt);
        assert!(v.root().join("arbeit/neu.tex").exists());

        let neu_zurueck = undo(&v, &neu_erg.token).unwrap();
        assert!(neu_zurueck.geloescht);
        assert!(!v.root().join("arbeit/neu.tex").exists());
    }

    #[test]
    fn undo_and_discard_delete_files_and_drop_them_from_the_cache() {
        let (_dir, v) = test_vault();
        let datei = v.root().join("neu.md");
        let snapshot = |token: &str| undo_ordner(&v).join(format!("{token}.json"));
        let im_cache = |p: &Path| {
            crate::datei_cache::lies_bytes_pfad(p).unwrap();
            assert!(crate::datei_cache::global_enthaelt(p));
        };

        // Undo of a new file; a failed undo keeps its snapshot, so the next one still works.
        let token = volltext(&v, &pfad("neu.md")).unwrap().token;
        std::fs::remove_file(&datei).unwrap();
        std::fs::create_dir(&datei).unwrap();
        assert!(undo(&v, &token).is_err());
        std::fs::remove_dir(&datei).unwrap();
        std::fs::write(&datei, "x").unwrap();
        let datei_kanon = std::fs::canonicalize(&datei).unwrap();
        im_cache(&datei_kanon);
        im_cache(&snapshot(&token));
        assert!(undo(&v, &token).unwrap().geloescht);
        assert!(!datei.exists() && !snapshot(&token).exists());
        assert!(!crate::datei_cache::global_enthaelt(&datei_kanon));
        assert!(!crate::datei_cache::global_enthaelt(&snapshot(&token)));

        // Undo when the user already deleted the file.
        let token = volltext(&v, &pfad("neu.md")).unwrap().token;
        std::fs::remove_file(&datei).unwrap();
        assert!(undo(&v, &token).unwrap().geloescht);
        assert!(!snapshot(&token).exists());

        // Discard keeps the file; a missing snapshot is fine, any other error is reported.
        let token = volltext(&v, &pfad("neu.md")).unwrap().token;
        im_cache(&snapshot(&token));
        undo_verwerfen(&v, &token).unwrap();
        assert!(datei.exists() && !snapshot(&token).exists());
        assert!(!crate::datei_cache::global_enthaelt(&snapshot(&token)));
        undo_verwerfen(&v, &token).unwrap();
        std::fs::create_dir(snapshot(&token)).unwrap();
        assert!(matches!(undo_verwerfen(&v, &token), Err(Error::Io { .. })));
    }

    #[test]
    fn deleting_a_new_file_retries_but_keeps_one_saved_meanwhile() {
        let gesperrt = || std::io::Error::from(std::io::ErrorKind::PermissionDenied);
        let (_dir, v) = test_vault();
        let datei = v.root().join("neu.md");

        std::fs::write(&datei, "x").unwrap();
        let mut aufrufe = 0;
        neue_datei_loeschen(v.root(), "neu.md", |p| {
            aufrufe += 1;
            if aufrufe < 3 {
                return Err(gesperrt());
            }
            std::fs::remove_file(p)
        })
        .unwrap();
        assert_eq!(aufrufe, 3);
        assert!(!datei.exists());

        // The user saves the file while the first attempt is blocked.
        std::fs::write(&datei, "x").unwrap();
        let mut aufrufe = 0;
        let err = neue_datei_loeschen(v.root(), "neu.md", |p| {
            aufrufe += 1;
            if aufrufe == 1 {
                std::fs::write(p, "eigener Text").unwrap();
                return Err(gesperrt());
            }
            std::fs::remove_file(p)
        })
        .unwrap_err();
        assert!(err.to_string().contains("inzwischen geändert"), "{err}");
        assert_eq!(aufrufe, 1);
        assert_eq!(std::fs::read_to_string(&datei).unwrap(), "eigener Text");

        // A lasting lock is reported and the file stays.
        let err = neue_datei_loeschen(v.root(), "neu.md", |_| Err(gesperrt())).unwrap_err();
        assert!(matches!(err, Error::Io { .. }), "{err}");
        assert!(datei.exists());
    }

    #[test]
    fn oeffnen_validates_guards_and_emits_event() {
        let (_dir, v) = test_vault();
        std::fs::write(v.root().join("blatt.tex"), "\\documentclass{article}\n").unwrap();

        let erg = oeffnen(
            &v,
            &Ziel {
                pfad: Some("blatt.tex".into()),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(erg.pfad, "blatt.tex");

        let events = ereignisse_nach(&v, None).unwrap();
        assert!(events.iter().any(|(_, ev)| matches!(
            ev,
            DateiEditEreignis::Oeffnen { pfad, .. } if pfad == "blatt.tex"
        )));

        // Missing file or forbidden extension fails
        assert!(oeffnen(
            &v,
            &Ziel {
                pfad: Some("fehlt.md".into()),
                ..Default::default()
            }
        )
        .is_err());
        assert!(oeffnen(
            &v,
            &Ziel {
                pfad: Some("skript.pdf".into()),
                ..Default::default()
            }
        )
        .is_err());
    }

    #[test]
    fn rejects_datei_vault_folder_when_lesen_is_disabled() {
        let (_dir, v) = test_vault();
        v.set_device("pc").unwrap();
        let dv_dir = tempfile::tempdir().unwrap();
        let privat = dv_dir.path().join("privat");
        let offen = dv_dir.path().join("offen");
        std::fs::create_dir_all(&privat).unwrap();
        std::fs::create_dir_all(&offen).unwrap();
        std::fs::write(privat.join("geheim.md"), "privat").unwrap();
        std::fs::write(offen.join("notiz.md"), "offen").unwrap();

        let dv = crate::dateien::einrichten(&v, dv_dir.path()).unwrap();
        crate::dateien::einlesen(&v, dv.id).unwrap();
        crate::dateien::schalter_setzen(
            &v,
            dv.id,
            "privat",
            crate::dateien::Schalter::Lesen,
            false,
        )
        .unwrap();

        let liste = crate::dateien::dateien(&v, dv.id).unwrap();
        let geheim_id = liste
            .iter()
            .find(|d| d.pfad == "privat/geheim.md")
            .unwrap()
            .kennung
            .to_string();
        let offen_id = liste
            .iter()
            .find(|d| d.pfad == "offen/notiz.md")
            .unwrap()
            .kennung
            .to_string();

        // Blocked by kennung (edit + open)
        assert!(bearbeiten(
            &v,
            &Ziel {
                kennung: Some(geheim_id.clone()),
                ..Default::default()
            },
            &EditAktion::Volltext { inhalt: "x".into() },
            None,
        )
        .is_err());
        assert!(oeffnen(
            &v,
            &Ziel {
                kennung: Some(geheim_id),
                ..Default::default()
            },
        )
        .is_err());

        // Blocked by datei_vault + pfad (edit + open)
        assert!(bearbeiten(
            &v,
            &Ziel {
                datei_vault: Some(dv.id.to_string()),
                pfad: Some("privat/geheim.md".into()),
                ..Default::default()
            },
            &EditAktion::Volltext { inhalt: "x".into() },
            None,
        )
        .is_err());
        assert!(oeffnen(
            &v,
            &Ziel {
                datei_vault: Some(dv.id.to_string()),
                pfad: Some("privat/geheim.md".into()),
                ..Default::default()
            },
        )
        .is_err());

        // Allowed folder still works
        assert!(oeffnen(
            &v,
            &Ziel {
                kennung: Some(offen_id),
                ..Default::default()
            },
        )
        .is_ok());
    }

    #[cfg(unix)]
    #[test]
    fn rolls_back_undo_snapshot_when_atomic_write_fails() {
        use std::os::unix::fs::PermissionsExt;
        let (_dir, v) = test_vault();
        let ro_dir = v.root().join("geschuetzt");
        std::fs::create_dir_all(&ro_dir).unwrap();
        std::fs::set_permissions(&ro_dir, std::fs::Permissions::from_mode(0o555)).unwrap();

        let res = bearbeiten(
            &v,
            &Ziel {
                pfad: Some("geschuetzt/neu.md".into()),
                ..Default::default()
            },
            &EditAktion::Volltext {
                inhalt: "test".into(),
            },
            None,
        );
        // Restore permissions so tempdir cleanup succeeds
        std::fs::set_permissions(&ro_dir, std::fs::Permissions::from_mode(0o755)).unwrap();

        assert!(res.is_err());
        assert!(offener_undo(&v, None, None, Some("geschuetzt/neu.md")).is_none());
    }

    #[test]
    fn edits_datei_vault_file_without_vault_param_and_never_duplicates_in_learning_vault() {
        let (_dir, v) = test_vault();
        v.set_device("pc").unwrap();
        let dv_dir = tempfile::tempdir().unwrap();
        let inbox = dv_dir.path().join("00_Inbox");
        std::fs::create_dir_all(&inbox).unwrap();
        let original = inbox.join("Fragen an die Tutorin.md");
        std::fs::write(&original, "# Fragen\n").unwrap();

        let dv = crate::dateien::einrichten(&v, dv_dir.path()).unwrap();
        crate::dateien::einlesen(&v, dv.id).unwrap();

        // 1) Model passes only `pfad` without `vault` or `kennung` (exact #2769 repro).
        let erg = bearbeiten(
            &v,
            &Ziel {
                pfad: Some("00_Inbox/Fragen an die Tutorin.md".into()),
                ..Default::default()
            },
            &EditAktion::Einfuegen {
                inhalt: "- AutoTest-Zeile 0.8.64".into(),
                position: EinfuegePosition::Ende,
            },
            Some("Zeile ergänzt"),
        )
        .unwrap();

        assert_eq!(erg.datei_vault.as_deref(), Some(dv.id.to_string().as_str()));
        assert!(erg.kennung.is_some());
        assert!(
            !v.root().join("00_Inbox/Fragen an die Tutorin.md").exists(),
            "Must never create a duplicate in the learning vault"
        );
        let inhalt = std::fs::read_to_string(&original).unwrap();
        assert!(inhalt.contains("# Fragen"), "{inhalt}");
        assert!(inhalt.contains("- AutoTest-Zeile 0.8.64"), "{inhalt}");

        // Undo info matches the Datei-Vault file so TutorEditLeiste triggers in the editor.
        let offen = offener_undo(
            &v,
            Some(&dv.id.to_string()),
            erg.kennung.as_deref(),
            Some("00_Inbox/Fragen an die Tutorin.md"),
        )
        .unwrap();
        assert_eq!(offen.token, erg.token);

        // 2) Model passes `<vault-name>/<rel-path>` in `pfad` without `vault`.
        let dv_name = dv_dir.path().file_name().unwrap().to_string_lossy();
        let erg2 = bearbeiten(
            &v,
            &Ziel {
                pfad: Some(format!("{dv_name}/00_Inbox/Fragen an die Tutorin.md")),
                ..Default::default()
            },
            &EditAktion::Einfuegen {
                inhalt: "- Zweite Zeile".into(),
                position: EinfuegePosition::Ende,
            },
            None,
        )
        .unwrap();
        assert_eq!(
            erg2.datei_vault.as_deref(),
            Some(dv.id.to_string().as_str())
        );
        assert!(std::fs::read_to_string(&original)
            .unwrap()
            .contains("- Zweite Zeile"));

        // 3) Model passes relative path in `datei` (`kennung`) field.
        let erg3 = bearbeiten(
            &v,
            &Ziel {
                kennung: Some("00_Inbox/Fragen an die Tutorin.md".into()),
                ..Default::default()
            },
            &EditAktion::Einfuegen {
                inhalt: "- Dritte Zeile".into(),
                position: EinfuegePosition::Ende,
            },
            None,
        )
        .unwrap();
        assert_eq!(
            erg3.datei_vault.as_deref(),
            Some(dv.id.to_string().as_str())
        );
        assert!(std::fs::read_to_string(&original)
            .unwrap()
            .contains("- Dritte Zeile"));
        assert!(!v.root().join("00_Inbox/Fragen an die Tutorin.md").exists());
    }

    #[test]
    fn rejects_ambiguous_path_across_multiple_datei_vaults_without_duplicating() {
        let (_dir, v) = test_vault();
        v.set_device("pc").unwrap();
        let dv1_dir = tempfile::tempdir().unwrap();
        let dv2_dir = tempfile::tempdir().unwrap();
        std::fs::write(dv1_dir.path().join("notiz.md"), "eins").unwrap();
        std::fs::write(dv2_dir.path().join("notiz.md"), "zwei").unwrap();

        let dv1 = crate::dateien::einrichten(&v, dv1_dir.path()).unwrap();
        let dv2 = crate::dateien::einrichten(&v, dv2_dir.path()).unwrap();
        crate::dateien::einlesen(&v, dv1.id).unwrap();
        crate::dateien::einlesen(&v, dv2.id).unwrap();

        let err = bearbeiten(
            &v,
            &Ziel {
                pfad: Some("notiz.md".into()),
                ..Default::default()
            },
            &EditAktion::Volltext {
                inhalt: "neu".into(),
            },
            None,
        )
        .unwrap_err();
        assert!(err.to_string().contains("mehreren Datei-Vaults"), "{err}");
        assert!(!v.root().join("notiz.md").exists());
    }

    /// A learning vault beside a Datei-Vault holding `dateien`, already read in.
    fn mit_datei_vault(
        dateien: &[&str],
    ) -> (tempfile::TempDir, tempfile::TempDir, Vault, crate::Id) {
        let (dir, v) = test_vault();
        v.set_device("pc").unwrap();
        let drive = tempfile::tempdir().unwrap();
        for rel in dateien {
            let p = drive.path().join(rel);
            std::fs::create_dir_all(p.parent().unwrap()).unwrap();
            std::fs::write(p, "alt\n").unwrap();
        }
        let id = crate::dateien::einrichten(&v, drive.path()).unwrap().id;
        crate::dateien::einlesen(&v, id).unwrap();
        (dir, drive, v, id)
    }

    fn pfad(p: &str) -> Ziel {
        Ziel {
            pfad: Some(p.into()),
            ..Default::default()
        }
    }

    fn volltext(v: &Vault, ziel: &Ziel) -> Result<BearbeitungsErgebnis> {
        let inhalt = "neu\n".into();
        bearbeiten(v, ziel, &EditAktion::Volltext { inhalt }, None)
    }

    #[test]
    fn finds_nested_files_with_spaces_and_umlauts_in_either_unicode_form() {
        let nfc_pfad = "Schreibkurs/UE/05 300 Wörter/Haus uebung.md";
        let nfd_pfad: String = nfc_pfad.nfd().collect();
        assert_ne!(nfc_pfad, nfd_pfad);
        for auf_platte in [nfc_pfad, &nfd_pfad] {
            let (_dir, drive, v, id) = mit_datei_vault(&[auf_platte]);
            for ziel in [
                pfad(nfc_pfad),
                Ziel {
                    kennung: Some(nfc_pfad.into()),
                    ..Default::default()
                },
                Ziel {
                    datei_vault: Some(id.to_string()),
                    ..pfad(nfc_pfad)
                },
            ] {
                let erg = volltext(&v, &ziel).unwrap();
                assert!(!erg.neu_angelegt, "{ziel:?}");
                assert_eq!(erg.pfad, auf_platte);
                assert!(erg.kennung.is_some());
                undo(&v, &erg.token).unwrap();
                let text = std::fs::read_to_string(drive.path().join(auf_platte)).unwrap();
                assert_eq!(text, "alt\n");
            }
            assert!(!v.root().join("Schreibkurs").exists());

            // A new file lands in the folder as it is spelled on disk.
            let neu = volltext(&v, &pfad("Schreibkurs/UE/05 300 Wörter/neu.md")).unwrap();
            assert_eq!(eltern_ordner(&neu.pfad), eltern_ordner(auf_platte));
        }
    }

    #[test]
    fn a_new_subfolder_keeps_the_spelling_and_lock_of_its_existing_parent() {
        let alt: String = "Bücher/Alt/kap1.md".nfd().collect();
        let oben = alt.split_once('/').unwrap().0;
        for frei in [true, false] {
            let (_dir, drive, v, id) = mit_datei_vault(&[&alt]);
            let lesen = crate::dateien::Schalter::Lesen;
            crate::dateien::schalter_setzen(&v, id, oben, lesen, frei).unwrap();
            for datei_vault in [None, Some(id.to_string())] {
                let ziel = Ziel {
                    datei_vault,
                    ..pfad("Bücher/Neu/tief/notiz.md")
                };
                let erg = volltext(&v, &ziel);
                if frei {
                    let erg = erg.unwrap();
                    assert_eq!(erg.pfad, format!("{oben}/Neu/tief/notiz.md"));
                    undo(&v, &erg.token).unwrap();
                } else {
                    let err = erg.unwrap_err().to_string();
                    assert!(err.contains("nicht freigegeben"), "{err}");
                }
                assert!(!drive.path().join("Bücher").exists());
                assert!(!v.root().join("Bücher").exists());
            }
        }
    }

    #[test]
    fn the_deepest_existing_folder_decides_between_datei_vaults() {
        let (_dir, _drive, v, id) = mit_datei_vault(&["A/B/alt.md"]);
        let zweiter = tempfile::tempdir().unwrap();
        std::fs::create_dir(zweiter.path().join("A")).unwrap();
        crate::dateien::einrichten(&v, zweiter.path()).unwrap();
        let erg = volltext(&v, &pfad("A/B/C/neu.md")).unwrap();
        assert_eq!(erg.datei_vault, Some(id.to_string()));
        assert!(volltext(&v, &pfad("A/X/neu.md")).is_err());
    }

    #[test]
    fn a_partial_or_differently_spelled_path_names_the_file_instead_of_duplicating_it() {
        let (_dir, _drive, v, id) = mit_datei_vault(&["UE/Übung.md", "privat/Geheim.md"]);
        let lesen = crate::dateien::Schalter::Lesen;
        crate::dateien::schalter_setzen(&v, id, "privat", lesen, false).unwrap();
        for p in ["Übung.md", "ue/uebung.md"] {
            let err = volltext(&v, &pfad(p)).unwrap_err().to_string();
            assert!(err.contains("„UE/Übung.md“"), "{err}");
            assert!(!v.root().join(p).exists());
        }
        // A locked folder is not named.
        assert!(volltext(&v, &pfad("Geheim.md")).is_ok());
        // With `vault` the new file is meant.
        let ziel = Ziel {
            datei_vault: Some(id.to_string()),
            ..pfad("Übung.md")
        };
        assert!(volltext(&v, &ziel).unwrap().neu_angelegt);
    }

    #[test]
    fn a_new_file_goes_where_its_folder_is_and_undo_leaves_nothing_behind() {
        let (_dir, drive, v, id) = mit_datei_vault(&["Schreibkurs/UE/alt.md"]);
        for p in ["Schreibkurs/UE/neu.tex", "Schreibkurs/Neu/tief/neu.txt"] {
            let erg = volltext(&v, &pfad(p)).unwrap();
            assert!(erg.neu_angelegt);
            assert_eq!(erg.datei_vault, Some(id.to_string()));
            assert!(drive.path().join(p).is_file());
            assert!(!v.root().join("Schreibkurs").exists());
            assert!(undo(&v, &erg.token).unwrap().geloescht);
            assert!(!drive.path().join(p).exists());
        }
        assert!(!drive.path().join("Schreibkurs/Neu").exists());
        assert!(drive.path().join("Schreibkurs/UE/alt.md").is_file());

        // Without such a folder it is a file of the learning vault; what came later stays.
        let erg = volltext(&v, &pfad("texte/neu.bib")).unwrap();
        assert_eq!(erg.datei_vault, None);
        std::fs::write(v.root().join("texte/eigene.md"), "x").unwrap();
        undo(&v, &erg.token).unwrap();
        assert!(!v.root().join("texte/neu.bib").exists());
        assert!(v.root().join("texte/eigene.md").is_file());
    }

    #[test]
    fn limits_hold_in_a_datei_vault_and_say_why() {
        let (_dir, drive, v, id) = mit_datei_vault(&["UE/alt.md", "privat/geheim.md"]);
        let lesen = crate::dateien::Schalter::Lesen;
        crate::dateien::schalter_setzen(&v, id, "privat", lesen, false).unwrap();
        std::fs::write(
            drive.path().join("UE/gross.md"),
            vec![b'a'; MAX_DATEI_BYTES + 1],
        )
        .unwrap();
        let mut faelle = vec![
            ("UE/../../flucht.md", "Traversal"),
            ("UE/.git/config.txt", "Versteckte"),
            (".lern/x.md", "Versteckte"),
            (".env", "Versteckte"),
            ("UE/skript.pdf", "datei_lesen"),
            ("UE/abgabe.docx", "datei_lesen"),
            ("UE/folien.pptx", "datei_lesen"),
            ("UE/gross.md", "512 KiB"),
            ("privat/geheim.md", "Einstellungen › Dateien"),
            ("privat/neu.md", "Einstellungen › Dateien"),
        ];
        #[cfg(unix)]
        {
            let ziel = drive.path().join("UE/alt.md");
            std::os::unix::fs::symlink(ziel, drive.path().join("UE/link.md")).unwrap();
            faelle.push(("UE/link.md", "Symlinks"));
        }
        for (p, grund) in faelle {
            for ziel in [
                pfad(p),
                Ziel {
                    kennung: Some(p.into()),
                    ..Default::default()
                },
                Ziel {
                    datei_vault: Some(id.to_string()),
                    ..pfad(p)
                },
            ] {
                let err = volltext(&v, &ziel).unwrap_err().to_string();
                assert!(err.contains(grund), "{ziel:?}: {err}");
            }
        }
        assert!(!undo_ordner(&v).exists());
    }

    #[test]
    fn ki_schreibschutz_lehnt_daten_generiert_und_autogenerated_ab() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();

        // 1. Paths under `daten/` and `generiert/` (root-level and nested, case-insensitive).
        for gesperrt in [
            "daten/messung.txt",
            "protokoll/daten/messung.txt",
            "protokoll/DATEN/unter/roh.txt",
            "generiert/werte.tex",
            "protokoll/generiert/werte.tex",
            "protokoll/Generiert/sub/tabelle.tex",
        ] {
            let err = volltext(&v, &pfad(gesperrt)).unwrap_err().to_string();
            assert!(
                err.contains("KI-Schreibschutz"),
                "erwartet KI-Schreibschutz für {gesperrt}, bekam: {err}"
            );
            assert!(!v.root().join(gesperrt).exists());
        }

        // Backslash-normalized check via helper directly (pruefe_rel_pfad rejects backslashes
        // earlier, but the guard normalizes `/` and `\` independently as defense in depth).
        assert!(pruefe_ki_schreibschutz_pfad(r"protokoll\daten\messung.txt").is_err());
        assert!(pruefe_ki_schreibschutz_pfad(r"protokoll\generiert\werte.tex").is_err());

        // 2. Existing `.tex` file starting with `% AUTOGENERATED` (plain and with UTF-8 BOM + whitespace).
        std::fs::create_dir_all(v.root().join("protokoll")).unwrap();
        std::fs::write(
            v.root().join("protokoll/auto.tex"),
            "% AUTOGENERATED — NICHT VON KI BEARBEITEN\n\\newcommand{\\Test}{1}\n",
        )
        .unwrap();
        std::fs::write(
            v.root().join("protokoll/auto_bom.tex"),
            "\u{FEFF}\n  % AUTOGENERATED\n\\newcommand{\\Test}{2}\n",
        )
        .unwrap();

        for p in ["protokoll/auto.tex", "protokoll/auto_bom.tex"] {
            let err = bearbeiten(
                &v,
                &pfad(p),
                &EditAktion::Volltext {
                    inhalt: "manipuliert".into(),
                },
                None,
            )
            .unwrap_err()
            .to_string();
            assert!(err.contains("AUTOGENERATED"), "{p}: {err}");
        }

        // 3. Counter-check: normal `.tex` files remain editable (including a file named `daten.tex`).
        let ok1 = volltext(&v, &pfad("protokoll/main.tex")).unwrap();
        assert!(ok1.neu_angelegt);
        let ok2 = volltext(&v, &pfad("daten.tex")).unwrap();
        assert!(ok2.neu_angelegt);
        let ok3 = bearbeiten(
            &v,
            &pfad("protokoll/main.tex"),
            &EditAktion::Einfuegen {
                inhalt: "\n\\section{Auswertung}\n".into(),
                position: EinfuegePosition::Ende,
            },
            None,
        )
        .unwrap();
        assert!(!ok3.neu_angelegt);
    }
}
