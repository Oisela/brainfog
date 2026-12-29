//! Whiteboards (0.6, K1): a board that belongs to a Cortex. Its log stays in `bretter/` (Git);
//! in `<Cortex>/Whiteboards/` of the Datei-Vault lies a small file named after its title, so the
//! learner finds it in the explorer. The title comes from the first topic, renaming changes
//! `brett.md` and that file. See `docs/format/whiteboard.md`, „Whiteboards je Cortex“.

use serde_json::json;

use super::*;
use crate::bearbeiten::{setze_zeilen, titel_yaml};
use crate::dateien;
use crate::error::io;

/// The folder of a Cortex whiteboards go to (one of [`dateien::CORTEX_ORDNER`]).
pub const WHITEBOARDS: &str = "Whiteboards";
/// The ending of the file in `Whiteboards/`.
pub const ENDUNG: &str = ".whiteboard";
/// Characters of a file name from a title; the title itself may be longer.
const MAX_NAME: usize = 100;

/// A whiteboard in the overview, the last used first.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Whiteboard.ts"))]
pub struct Whiteboard {
    pub id: String,
    pub titel: String,
    /// Empty for one the tutor started without a Cortex ([`anlegen_frei`]).
    pub cortex: String,
    /// `t` of its last `wb_…` event, empty if there is none.
    pub zuletzt: String,
}

/// The Datei-Vault on this device that has this Cortex, and its folder.
pub fn cortex_wurzel(vault: &Vault, cortex: &str) -> Result<Option<(Id, PathBuf)>> {
    for d in dateien::vaults(vault)? {
        if let Some(pfad) = d.pfad {
            if dateien::cortexe(vault, d.id)?.iter().any(|c| c == cortex) {
                return Ok(Some((d.id, PathBuf::from(pfad))));
            }
        }
    }
    Ok(None)
}

fn pruefe_titel(titel: &str) -> Result<&str> {
    let titel = titel.trim();
    if titel.is_empty() || titel.chars().count() > MAX_TITEL || titel.chars().any(char::is_control)
    {
        return Err(abgelehnt("`titel` ist eine Zeile mit 1 bis 200 Zeichen."));
    }
    Ok(titel)
}

fn ist_windows_geraet(name: &str) -> bool {
    let basis = name.split('.').next().unwrap_or(name).trim_end();
    let gross = basis.to_ascii_uppercase();
    matches!(gross.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || matches!(
            gross.as_bytes(),
            [b'C', b'O', b'M', b'1'..=b'9'] | [b'L', b'P', b'T', b'1'..=b'9']
        )
}

/// A file name from a title: what no file system takes becomes a space.
pub(crate) fn dateiname(titel: &str) -> String {
    let name: String = titel
        .chars()
        .map(|c| match c {
            '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => ' ',
            c if c.is_control() => ' ',
            c => c,
        })
        .take(MAX_NAME)
        .collect();
    let name = name.split_whitespace().collect::<Vec<_>>().join(" ");
    let name = name.trim_start_matches('.').trim();
    if name.is_empty() {
        "Whiteboard".into()
    } else if ist_windows_geraet(name) {
        // Windows reserves DOS device names even before an extension (e.g. CON.whiteboard).
        match name.split_once('.') {
            Some((vor, nach)) => format!("{vor}_.{nach}"),
            None => format!("{name}_"),
        }
    } else {
        name.into()
    }
}

fn zeiger_inhalt(brett: &str) -> String {
    let mut s = serde_json::to_string_pretty(&json!({"brett": brett, "schema": SCHEMA_VERSION}))
        .expect("plain JSON");
    s.push('\n');
    s
}

fn zeigt_auf(datei: &Path, brett: &str) -> bool {
    std::fs::read_to_string(datei)
        .ok()
        .and_then(|t| serde_json::from_str::<Value>(&t).ok())
        .is_some_and(|v| v["brett"] == brett)
}

/// Puts the file of the whiteboard into `<cortex>/Whiteboards/` under its title, or renames the
/// one that is there; a name taken by another file gets „ 2“, „ 3“, …. Its fixed ID, `None` where
/// the Cortex is not on this device.
// No switch „Tutor darf hier ablegen“: the learner starts a whiteboard himself, and the folder is
// there for it since the Cortex was switched on.
fn ablegen(vault: &Vault, kopf: &BrettKopf) -> Result<Option<Id>> {
    let Some(cortex) = kopf.cortex.as_deref() else {
        return Ok(None);
    };
    let Some((vid, wurzel)) = cortex_wurzel(vault, cortex)? else {
        return Ok(None);
    };
    let ordner = format!("{cortex}/{WHITEBOARDS}");
    dateien::einlesen_im_ordner(vault, vid, &ordner)?;
    let alle = dateien::dateien_im_ordner(vault, vid, &ordner)?;
    let alt = alle
        .iter()
        .find(|d| d.da && d.pfad.ends_with(ENDUNG) && zeigt_auf(&wurzel.join(&d.pfad), &kopf.id));
    let name = dateiname(&kopf.titel);
    let pfad = (1..)
        .map(|n| match n {
            1 => format!("{ordner}/{name}{ENDUNG}"),
            n => format!("{ordner}/{name} {n}{ENDUNG}"),
        })
        .find(|p| {
            alt.is_some_and(|a| &a.pfad == p)
                || (!alle.iter().any(|d| &d.pfad == p)
                    && wurzel.join(p).symlink_metadata().is_err())
        })
        .expect("some number is free");
    let kennung = match alt {
        Some(a) if a.pfad == pfad => a.kennung,
        Some(a) => {
            dateien::verschieben(vault, vid, a.kennung, &pfad)?;
            a.kennung
        }
        None => {
            write_atomic(&wurzel.join(&pfad), zeiger_inhalt(&kopf.id).as_bytes())?;
            dateien::einlesen_im_ordner(vault, vid, &ordner)?;
            dateien::dateien_im_ordner(vault, vid, &ordner)?
                .into_iter()
                .find(|d| d.pfad == pfad)
                .map(|d| d.kennung)
                .ok_or_else(|| abgelehnt(format!("{pfad} wurde nicht eingelesen")))?
        }
    };
    if alle
        .iter()
        .find(|d| d.kennung == kennung)
        .is_none_or(|d| d.art.is_none())
    {
        dateien::einordnen(vault, vid, kennung, "whiteboard", Some(cortex))?;
    }
    Ok(Some(kennung))
}

/// `wb_…` with the whiteboard's Cortex and file, where there are such.
fn protokolliere(
    vault: &Vault,
    kopf: &BrettKopf,
    datei: Option<Id>,
    mut e: Value,
    jetzt: DateTime<FixedOffset>,
) -> Result<()> {
    e["brett"] = kopf.id.clone().into();
    if let Some(c) = &kopf.cortex {
        e["cortex"] = c.clone().into();
    }
    if let Some(d) = datei {
        e["datei"] = d.to_string().into();
    }
    let Value::Object(e) = e else {
        unreachable!("an object");
    };
    super::protokoll::schreibe(vault, e, jetzt).map(|_| ())
}

/// A new whiteboard in `cortex`, named after the day until its first topic names it. An empty
/// `cortex` (as in [`Whiteboard`]) makes one without a Cortex, to just draw or ask (0.8.11, B5).
pub fn anlegen(vault: &Vault, cortex: &str, jetzt: DateTime<FixedOffset>) -> Result<BrettKopf> {
    let titel = format!("Whiteboard vom {}", jetzt.format("%-d. %-m. %Y"));
    if cortex.is_empty() {
        return anlegen_frei(vault, &titel, None, jetzt);
    }
    anlegen_als(vault, cortex, &titel, None, None, jetzt)
}

/// Where a deleted whiteboard goes, its folder whole, as notes go to `papierkorb/notizen/`.
pub const PAPIERKORB: &str = "papierkorb/bretter";

/// Deletes a whiteboard (0.8.11, B5): its folder moves whole to [`PAPIERKORB`] in one rename,
/// under the board's lock so no writer appends meanwhile, and its file in `Whiteboards/` goes.
/// Its `wb_…` events stay (logs only grow); [`liste`] no longer finds it.
pub fn loeschen(vault: &Vault, id: &str) -> Result<()> {
    let (ordner, kopf) = finde(vault, id)?;
    {
        let _sperre = sperre(vault, ordner_id(&ordner).expect("found by its ID"))?;
        let korb = vault.path(PAPIERKORB);
        std::fs::create_dir_all(&korb).map_err(io(&korb))?;
        let basis = ordner
            .file_name()
            .expect("a board folder")
            .to_string_lossy();
        let ziel = (1u32..)
            .map(|n| match n {
                1 => korb.join(basis.as_ref()),
                n => korb.join(format!("{basis}-{n}")),
            })
            .find(|p| p.symlink_metadata().is_err())
            .expect("a free trash path");
        let alt_kanon = ordner.canonicalize().ok();
        crate::atomic::rename(&ordner, &ziel)?;
        crate::datei_cache::ungueltig_unter(&ordner);
        if let Some(kanon) = alt_kanon {
            crate::datei_cache::ungueltig_unter(&kanon);
        }
        crate::datei_cache::ungueltig_unter(&ziel);
    }
    let Some((vid, wurzel)) = kopf
        .cortex
        .as_deref()
        .map(|c| cortex_wurzel(vault, c))
        .transpose()?
        .flatten()
    else {
        return Ok(());
    };
    // Only the file that points to this board: a name says nothing (see `ablegen`).
    let ordner = format!(
        "{}/{WHITEBOARDS}/",
        kopf.cortex.as_deref().unwrap_or_default()
    );
    for d in dateien::dateien(vault, vid)? {
        let pfad = wurzel.join(&d.pfad);
        if d.da
            && d.pfad.starts_with(&ordner)
            && d.pfad.ends_with(ENDUNG)
            && zeigt_auf(&pfad, &kopf.id)
        {
            crate::atomic::remove_file(&pfad)?;
        }
    }
    dateien::einlesen(vault, vid).map(|_| ())
}

/// The Cortex of a Fach on this device, found by name as in the move (`umzug`).
/// `None` if no or more than one Cortex fits.
pub fn cortex_des_fachs(vault: &Vault, fach: &objekte::Objekt) -> Result<Option<String>> {
    let mut alle = Vec::new();
    for d in dateien::vaults(vault)? {
        if d.pfad.is_some() {
            alle.extend(dateien::cortexe(vault, d.id)?);
        }
    }
    // A sorting number in front („09-Theoretische Physik III“) makes no other name.
    let ohne_nummer = |c: &str| {
        c.trim_start_matches(|z: char| z.is_ascii_digit())
            .trim_start_matches(['-', '_', ' '])
            .to_string()
    };
    let passend: Vec<&String> = alle
        .iter()
        .filter(|c| {
            let namen = [c.to_string(), ohne_nummer(c)];
            !crate::umzug::cortexe_des_fachs(fach, &namen).is_empty()
        })
        .collect();
    Ok(match passend[..] {
        [c] => Some(c.clone()),
        _ => None,
    })
}

/// The Cortex of a topic: the one of its Fach on this device, found by name as in the move
/// (`umzug`). `None` for a topic without a Fach or a Fach with no or two fitting Cortexe.
pub fn cortex_des_themas(vault: &Vault, thema: &str) -> Result<Option<String>> {
    let feld = |id: &str, k: &str| -> Result<Option<String>> {
        let Ok(id) = id.parse::<Id>() else {
            return Ok(None);
        };
        Ok(objekte::find(vault, id)?.and_then(|o| frontmatter::text(&o.doc, k)))
    };
    let Some(fach) = feld(thema, "fach")?.and_then(|f| f.parse::<Id>().ok()) else {
        return Ok(None);
    };
    let Some(fach) = objekte::find(vault, fach)? else {
        return Ok(None);
    };
    cortex_des_fachs(vault, &fach)
}

/// A whiteboard the tutor starts (he just writes, without „+“), on a `thema` if he names it: in
/// the Cortex of its Fach ([`cortex_des_themas`]), else without one, as he would have to guess it
/// (test F12). `wb_angelegt` puts one without a Cortex in [`liste`] all the same (Nachtest 0.6, N2).
pub fn anlegen_frei(
    vault: &Vault,
    titel: &str,
    thema: Option<&str>,
    jetzt: DateTime<FixedOffset>,
) -> Result<BrettKopf> {
    if let Some(c) = thema
        .map(|t| cortex_des_themas(vault, t))
        .transpose()?
        .flatten()
    {
        return anlegen_als(vault, &c, titel, None, thema, jetzt);
    }
    let kopf = anlegen_mit(vault, titel, None, thema, None, None, None)?;
    protokolliere(
        vault,
        &kopf,
        None,
        json!({"art": "wb_angelegt", "titel": kopf.titel}),
        jetzt,
    )?;
    Ok(kopf)
}

/// [`anlegen`] under a title of its own and with a `fach` (the test vault's finished whiteboard)
/// or a `thema` (one the tutor starts on it).
pub(crate) fn anlegen_als(
    vault: &Vault,
    cortex: &str,
    titel: &str,
    fach: Option<&str>,
    thema: Option<&str>,
    jetzt: DateTime<FixedOffset>,
) -> Result<BrettKopf> {
    if cortex_wurzel(vault, cortex)?.is_none() {
        return Err(abgelehnt(format!(
            "Einen Cortex „{cortex}“ gibt es auf diesem Gerät nicht."
        )));
    }
    let kopf = anlegen_mit(vault, titel, fach, thema, None, Some(cortex), None)?;
    let datei = ablegen(vault, &kopf)?;
    protokolliere(
        vault,
        &kopf,
        datei,
        json!({"art": "wb_angelegt", "titel": kopf.titel}),
        jetzt,
    )?;
    Ok(kopf)
}

/// A whiteboard that accompanies the file `begleit` (WBB3), in `cortex` if this device has it.
pub(super) fn anlegen_begleit(
    vault: &Vault,
    titel: &str,
    cortex: Option<&str>,
    begleit: &str,
    jetzt: DateTime<FixedOffset>,
) -> Result<BrettKopf> {
    let cortex = match cortex {
        Some(c) if cortex_wurzel(vault, c)?.is_some() => Some(c),
        _ => None,
    };
    let kopf = anlegen_mit(vault, titel, None, None, None, cortex, Some(begleit))?;
    let datei = ablegen(vault, &kopf)?;
    protokolliere(
        vault,
        &kopf,
        datei,
        json!({"art": "wb_angelegt", "titel": kopf.titel}),
        jetzt,
    )?;
    Ok(kopf)
}

/// Renames a board, by the learner (a click on the name) or the tutor („nenn es Gauß“): the
/// title in `brett.md`, the file in `Whiteboards/`, and `wb_umbenannt`.
pub fn umbenennen(
    vault: &Vault,
    id: &str,
    titel: &str,
    wer: Wer,
    jetzt: DateTime<FixedOffset>,
) -> Result<BrettKopf> {
    let titel = pruefe_titel(titel)?;
    let (ordner, mut kopf) = finde(vault, id)?;
    let (yaml, titel) = titel_yaml(titel)?;
    setze_zeilen(
        &ordner.join(DATEI),
        &[(
            "titel",
            Some((yaml, serde_yaml::Value::String(titel.clone()))),
        )],
        false,
        false,
    )?;
    kopf.titel = titel;
    // Logged even if the file fails: the title is set, and without `wb_umbenannt` the next topic
    // would overwrite the learner's name (audit 0.6, 24).
    let datei = ablegen(vault, &kopf);
    protokolliere(
        vault,
        &kopf,
        datei.as_ref().ok().copied().flatten(),
        json!({"art": "wb_umbenannt", "titel": kopf.titel, "wer": wer}),
        jetzt,
    )?;
    datei.map(|_| kopf)
}

/// Files a whiteboard without a Cortex into one on this device (0.7, I6): sets `cortex` in
/// `brett.md` and creates `<cortex>/Whiteboards/<titel>.whiteboard`. Refuses boards that already
/// belong to a Cortex.
pub fn einsortieren(vault: &Vault, id: &str, cortex: &str) -> Result<BrettKopf> {
    let (ordner, mut kopf) = finde(vault, id)?;
    if let Some(alt) = &kopf.cortex {
        return Err(abgelehnt(format!(
            "Dieses Whiteboard liegt schon im Cortex „{alt}“."
        )));
    }
    if cortex_wurzel(vault, cortex)?.is_none() {
        return Err(abgelehnt(format!(
            "Einen Cortex „{cortex}“ gibt es auf diesem Gerät nicht."
        )));
    }
    let (yaml, cortex) = titel_yaml(cortex)?;
    // File first: if it fails, `brett.md` stays untouched and a retry works; if `setze_zeilen`
    // fails later, the retry finds the file again via `zeigt_auf`.
    kopf.cortex = Some(cortex.clone());
    ablegen(vault, &kopf)?;
    setze_zeilen(
        &ordner.join(DATEI),
        &[("cortex", Some((yaml, serde_yaml::Value::String(cortex))))],
        false,
        false,
    )?;
    Ok(kopf)
}

/// The name comes from the topic: the first block with a `thema` names a whiteboard nobody has
/// renamed yet. Whether it did.
pub fn thema_als_name(
    vault: &Vault,
    id: &str,
    thema: &str,
    jetzt: DateTime<FixedOffset>,
) -> Result<bool> {
    let (_, kopf) = finde(vault, id)?;
    let log = super::protokoll::lesen(vault, Some(id))?;
    let zahl = |art: &str| {
        log.iter()
            .filter(|e| e.get("art").and_then(Value::as_str) == Some(art))
            .count()
    };
    // Called after its block is written: one made up after the last „weiter“ names nothing (Z1),
    // and an existing whiteboard that already carries a name keeps its title (#1722).
    let erster = zahl("wb_block") <= 1;
    if !(kopf.cortex.is_some() || zahl("wb_angelegt") > 0)
        || !kopf.titel.starts_with("Whiteboard vom ")
        || zahl("wb_umbenannt") > 0
        || !erster
    {
        return Ok(false);
    }
    umbenennen(vault, id, thema, Wer::Tutor, jetzt).map(|_| true)
}

/// The whiteboard opened again: its state, and `wb_geoeffnet`.
pub fn oeffnen(vault: &Vault, id: &str, jetzt: DateTime<FixedOffset>) -> Result<BrettStand> {
    let (_, kopf) = finde(vault, id)?;
    let st = lesen(vault, id)?;
    protokolliere(vault, &kopf, None, json!({"art": "wb_geoeffnet"}), jetzt)?;
    Ok(st)
}

/// Every whiteboard (a board with a Cortex, or one with `wb_angelegt`), the last used first.
pub fn liste(vault: &Vault) -> Result<Vec<Whiteboard>> {
    let mut zuletzt: HashMap<String, DateTime<FixedOffset>> = HashMap::new();
    let mut angelegt = HashSet::new();
    for e in super::protokoll::lesen_ref(vault, None)?.iter() {
        let brett = e.get("brett").and_then(Value::as_str);
        if e.get("art").and_then(Value::as_str) == Some("wb_angelegt") {
            angelegt.extend(brett.map(str::to_string));
        }
        let t = e.get("t").and_then(Value::as_str);
        if let (Some(b), Some(t)) = (brett, t.and_then(|t| DateTime::parse_from_rfc3339(t).ok())) {
            let alt = zuletzt.entry(b.to_string()).or_insert(t);
            *alt = (*alt).max(t);
        }
    }
    let mut aus: Vec<(Option<DateTime<FixedOffset>>, Whiteboard)> = super::liste(vault)?
        .into_iter()
        .filter_map(|k| {
            let t = zuletzt.get(&k.id).copied();
            Some((
                t,
                Whiteboard {
                    zuletzt: t
                        .map(|t| t.to_rfc3339_opts(SecondsFormat::Secs, false))
                        .unwrap_or_default(),
                    cortex: match k.cortex {
                        Some(c) => c,
                        None if angelegt.contains(&k.id) => String::new(),
                        None => return None,
                    },
                    id: k.id,
                    titel: k.titel,
                },
            ))
        })
        .collect();
    aus.sort_by_key(|(t, _)| std::cmp::Reverse(*t));
    Ok(aus.into_iter().map(|(_, w)| w).collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::dateien::Schalter;

    fn vault() -> (tempfile::TempDir, Vault) {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        (dir, v)
    }

    fn um(s: &str) -> DateTime<FixedOffset> {
        DateTime::parse_from_rfc3339(s).unwrap()
    }

    /// A Datei-Vault with the Cortex `T3`.
    fn drive(v: &Vault) -> (tempfile::TempDir, Id) {
        let drive = tempfile::tempdir().unwrap();
        std::fs::create_dir(drive.path().join("T3")).unwrap();
        let vid = dateien::einrichten(v, drive.path()).unwrap().id;
        dateien::schalter_setzen(v, vid, "T3", Schalter::Cortex, true).unwrap();
        (drive, vid)
    }

    fn arten(v: &Vault, id: &str) -> Vec<String> {
        super::super::protokoll::lesen(v, Some(id))
            .unwrap()
            .iter()
            .map(|e| e["art"].as_str().unwrap().to_string())
            .collect()
    }

    /// Test point 34 (test report 0.6, finding 15): whoever writes, the event carries the
    /// Cortex of its whiteboard, and a PDF is named by its fixed ID, not by its path.
    #[test]
    fn every_event_carries_the_cortex_and_a_pdf_its_file_id() {
        let (_d, v) = vault();
        let (drive, vid) = drive(&v);
        let t = um("2026-11-15T10:00:00+01:00");
        let kopf = anlegen(&v, "T3", t).unwrap();
        std::fs::create_dir_all(drive.path().join("T3/Skriptum")).unwrap();
        std::fs::write(drive.path().join("T3/Skriptum/Elektrostatik.pdf"), "%PDF").unwrap();
        dateien::einlesen(&v, vid).unwrap();
        let pdf = dateien::dateien(&v, vid)
            .unwrap()
            .into_iter()
            .find(|d| d.pfad == "T3/Skriptum/Elektrostatik.pdf")
            .unwrap()
            .kennung
            .to_string();
        // One outside the Datei-Vaults has no fixed ID: its `quelle` stays.
        let eigen = v.path("quellen").join("dateien");
        std::fs::create_dir_all(&eigen).unwrap();
        std::fs::write(eigen.join("Blatt.pdf"), "%PDF").unwrap();

        let vorher = super::super::protokoll::lesen(&v, None).unwrap().len();
        for e in [
            json!({"art": "wb_geoeffnet", "brett": kopf.id}),
            json!({"art": "wb_pdf_seite", "brett": kopf.id, "quelle": "Elektrostatik.pdf", "seite": 42, "wer": "ich"}),
            json!({"art": "wb_pdf_notiz", "quelle": "T3/Skriptum/Elektrostatik.pdf", "seite": 42, "wer": "tutor", "notiz": "n-1"}),
            json!({"art": "wb_pdf_geoeffnet", "quelle": "Blatt.pdf"}),
        ] {
            super::super::protokoll::schreibe(&v, e.as_object().unwrap().clone(), t).unwrap();
        }
        let log = &super::super::protokoll::lesen(&v, None).unwrap()[vorher..];
        assert_eq!(log[0]["cortex"], "T3");
        for e in &log[1..3] {
            assert_eq!(e["cortex"], "T3", "{e:?}");
            assert_eq!(e["datei"], pdf.as_str(), "{e:?}");
            assert!(e.get("quelle").is_none(), "{e:?}");
        }
        assert_eq!(log[3]["quelle"], "Blatt.pdf");
        assert!(log[3].get("datei").is_none() && log[3].get("cortex").is_none());
    }

    #[test]
    fn a_whiteboard_lies_in_its_cortex_takes_its_topic_and_is_renamed() {
        let (_d, v) = vault();
        let e = anlegen(&v, "T3", um("2026-11-14T10:00:00+01:00"))
            .unwrap_err()
            .to_string();
        assert!(e.contains("„T3“ gibt es"), "{e}");
        let (drive, vid) = drive(&v);

        let kopf = anlegen(&v, "T3", um("2026-11-14T10:00:00+01:00")).unwrap();
        assert_eq!(kopf.titel, "Whiteboard vom 14. 11. 2026");
        assert_eq!(kopf.cortex.as_deref(), Some("T3"));
        assert_eq!(lesen(&v, &kopf.id).unwrap().titel, kopf.titel);
        let datei = |pfad: &str| {
            dateien::dateien(&v, vid)
                .unwrap()
                .into_iter()
                .find(|d| d.pfad == pfad)
        };
        let erste = datei("T3/Whiteboards/Whiteboard vom 14. 11. 2026.whiteboard").unwrap();
        assert_eq!(erste.art.as_deref(), Some("whiteboard"));
        assert_eq!(erste.cortex.as_deref(), Some("T3"));
        let angelegt = &super::super::protokoll::lesen(&v, Some(&kopf.id)).unwrap()[0];
        assert_eq!(angelegt["art"], "wb_angelegt");
        assert_eq!(angelegt["cortex"], "T3");
        assert_eq!(angelegt["datei"], erste.kennung.to_string());

        // The first topic names it, later ones do not.
        let t = um("2026-11-14T10:01:00+01:00");
        assert!(thema_als_name(&v, &kopf.id, "Gauß für eine Punktladung", t).unwrap());
        assert!(!thema_als_name(&v, &kopf.id, "Coulomb", t).unwrap());
        assert_eq!(
            lesen(&v, &kopf.id).unwrap().titel,
            "Gauß für eine Punktladung"
        );

        // Renamed by the learner: same file, new name; a taken name gets a number.
        std::fs::write(drive.path().join("T3/Whiteboards/Gauß.whiteboard"), "fremd").unwrap();
        let neu = umbenennen(&v, &kopf.id, " Gauß ", Wer::Ich, t).unwrap();
        assert_eq!(neu.titel, "Gauß");
        let zweite = datei("T3/Whiteboards/Gauß 2.whiteboard").unwrap();
        assert_eq!(zweite.kennung, erste.kennung);
        assert!(datei("T3/Whiteboards/Gauß für eine Punktladung.whiteboard").is_none());
        assert_eq!(
            std::fs::read_to_string(drive.path().join("T3/Whiteboards/Gauß.whiteboard")).unwrap(),
            "fremd"
        );
        // Renamed by the tutor to what a file name cannot hold.
        umbenennen(&v, &kopf.id, "E/r: ok?", Wer::Tutor, t).unwrap();
        assert!(datei("T3/Whiteboards/E r ok.whiteboard").is_some());
        assert!(umbenennen(&v, &kopf.id, "zwei\nZeilen", Wer::Ich, t).is_err());
        assert_eq!(lesen(&v, &kopf.id).unwrap().titel, "E/r: ok?");
        assert_eq!(
            arten(&v, &kopf.id),
            [
                "wb_angelegt",
                "wb_umbenannt",
                "wb_umbenannt",
                "wb_umbenannt"
            ]
        );
    }

    #[test]
    fn a_rename_whose_file_fails_still_keeps_the_topic_off_the_name() {
        // Audit 0.6, 24: the title was set, the file failed, `wb_umbenannt` was missing, and the
        // next topic overwrote the learner's name.
        let (_d, v) = vault();
        let (drive, _) = drive(&v);
        let kopf = anlegen(&v, "T3", um("2026-11-14T10:00:00+01:00")).unwrap();
        let ordner = drive.path().join("T3/Whiteboards");
        std::fs::remove_dir_all(&ordner).unwrap();
        std::fs::write(&ordner, "kein Ordner").unwrap();
        let t = um("2026-11-14T10:01:00+01:00");
        assert!(umbenennen(&v, &kopf.id, "Mein Name", Wer::Ich, t).is_err());
        assert!(!thema_als_name(&v, &kopf.id, "Coulomb", t).unwrap());
        assert_eq!(lesen(&v, &kopf.id).unwrap().titel, "Mein Name");
        assert_eq!(arten(&v, &kopf.id), ["wb_angelegt", "wb_umbenannt"]);
    }

    #[test]
    fn the_list_has_only_whiteboards_and_the_last_used_first() {
        let (_d, v) = vault();
        let drive = drive(&v);
        anlegen_mit(&v, "Frei", None, None, None, None, None).unwrap();
        let a = anlegen(&v, "T3", um("2026-11-14T10:00:00+01:00")).unwrap();
        let b = anlegen(&v, "T3", um("2026-11-14T11:00:00+01:00")).unwrap();
        let namen =
            |v: &Vault| -> Vec<String> { liste(v).unwrap().into_iter().map(|w| w.id).collect() };
        assert_eq!(namen(&v), [b.id.clone(), a.id.clone()]);
        // Two files of the same day: the second gets a number.
        assert!(drive
            .0
            .path()
            .join("T3/Whiteboards/Whiteboard vom 14. 11. 2026 2.whiteboard")
            .is_file());

        // Opened again later, written in another offset: it comes first.
        let st = oeffnen(&v, &a.id, um("2026-11-14T13:00:00+02:00")).unwrap();
        assert_eq!(st.id, a.id);
        let l = liste(&v).unwrap();
        assert_eq!(namen(&v), [a.id.clone(), b.id]);
        assert_eq!(l[0].zuletzt, "2026-11-14T13:00:00+02:00");
        assert_eq!(l[0].cortex, "T3");
        assert_eq!(arten(&v, &a.id), ["wb_angelegt", "wb_geoeffnet"]);
        assert!(oeffnen(
            &v,
            "01M7D4J9Z3F5P7B1S6E0Y4G8KC",
            um("2026-11-14T13:00:00+02:00")
        )
        .is_err());
    }

    /// A Fach „Optik“ with a topic, as the test vault has them.
    fn optik(v: &Vault) -> String {
        let (fach, thema) = (Id::new(), Id::new());
        let ordner = v.path("faecher").join(format!("{fach}-optik"));
        let fach_md = format!("---\nid: {fach}\ntyp: fach\nschema: 1\ntitel: Optik\n---\n");
        write_atomic(&ordner.join("fach.md"), fach_md.as_bytes()).unwrap();
        let thema_md =
            format!("---\nid: {thema}\ntyp: thema\nschema: 1\ntitel: Beugung\nfach: {fach}\n---\n");
        write_atomic(
            &ordner.join("themen").join(format!("{thema}-beugung.md")),
            thema_md.as_bytes(),
        )
        .unwrap();
        thema.to_string()
    }

    /// Decided 16. 11. („Ja, so“): a topic that clearly belongs to a Fach puts the whiteboard in
    /// the Cortex of that Fach, by name as in the move, a sorting number in front allowed.
    #[test]
    fn a_whiteboard_on_a_topic_goes_to_the_cortex_of_its_fach() {
        let (_d, v) = vault();
        let (drive, vid) = drive(&v);
        let thema = optik(&v);
        let t = um("2026-11-14T10:00:00+01:00");
        // T3 is no Optik: no Cortex, it is not guessed.
        assert_eq!(cortex_des_themas(&v, &thema).unwrap(), None);
        let ohne = anlegen_frei(&v, "Beugung (14. 11. 2026)", Some(&thema), t).unwrap();
        assert_eq!(ohne.cortex, None);
        std::fs::create_dir(drive.path().join("04-Optik")).unwrap();
        dateien::schalter_setzen(&v, vid, "04-Optik", Schalter::Cortex, true).unwrap();
        assert_eq!(
            cortex_des_themas(&v, &thema).unwrap().as_deref(),
            Some("04-Optik")
        );
        let kopf = anlegen_frei(&v, "Beugung (14. 11. 2026)", Some(&thema), t).unwrap();
        assert_eq!(
            (kopf.cortex.as_deref(), kopf.thema.as_deref()),
            (Some("04-Optik"), Some(thema.as_str()))
        );
        assert!(drive
            .path()
            .join("04-Optik/Whiteboards/Beugung (14. 11. 2026).whiteboard")
            .is_file());
        assert_eq!(
            super::super::protokoll::lesen(&v, Some(&kopf.id)).unwrap()[0]["cortex"],
            "04-Optik"
        );
        // Two that fit: none, in doubt.
        std::fs::create_dir(drive.path().join("Optik")).unwrap();
        dateien::schalter_setzen(&v, vid, "Optik", Schalter::Cortex, true).unwrap();
        assert_eq!(cortex_des_themas(&v, &thema).unwrap(), None);
        assert_eq!(cortex_des_themas(&v, "kein Thema").unwrap(), None);
    }

    /// Nachtest 0.6, N2, and test F12, F16: one the tutor starts without a topic gets no Cortex
    /// he would have to guess, and still stands in the list, with an empty `cortex`, and takes its
    /// topic as name.
    #[test]
    fn a_whiteboard_of_the_tutor_has_no_cortex_and_stands_in_the_list() {
        let (_d, v) = vault();
        let _drive = drive(&v);
        let t = um("2026-11-14T10:00:00+01:00");
        let kopf = anlegen_frei(&v, "Whiteboard vom 14. 11. 2026", None, t).unwrap();
        assert_eq!(kopf.cortex, None);
        let l = liste(&v).unwrap();
        assert_eq!(l.len(), 1);
        assert_eq!(
            (l[0].id.as_str(), l[0].cortex.as_str()),
            (kopf.id.as_str(), "")
        );
        assert!(thema_als_name(&v, &kopf.id, "Gauß für eine Punktladung", t).unwrap());
        assert_eq!(liste(&v).unwrap()[0].titel, "Gauß für eine Punktladung");
        assert_eq!(arten(&v, &kopf.id), ["wb_angelegt", "wb_umbenannt"]);
        // A plain board of a lesson hour is still no whiteboard.
        let alt = anlegen_mit(&v, "Frei", None, None, None, None, None).unwrap();
        assert!(!thema_als_name(&v, &alt.id, "Coulomb", t).unwrap());
        assert_eq!(liste(&v).unwrap().len(), 1);
    }

    /// Z1, abo-13: the first block had no topic, the one he made up after the last „weiter“
    /// named the whiteboard („Gauß-Integral mit Verschiebung“).
    #[test]
    fn only_the_first_block_names_the_whiteboard() {
        let (_d, v) = vault();
        let t = um("2026-11-14T10:00:00+01:00");
        let mit_bloecken = |n: usize| {
            let kopf = anlegen_frei(&v, "Whiteboard vom 14. 11. 2026", None, t).unwrap();
            let kachel = Id::new().to_string();
            let el = json!({"art": "formel", "herkunft": "hergeleitet", "id": kachel, "x": 0, "y": 0, "formel": "$a$"});
            let lege = json!({"art": "brett_lege", "wer": "tutor", "element": el});
            super::super::anhaengen(&v, &kopf.id, lege.as_object().unwrap().clone(), t).unwrap();
            for _ in 0..n {
                let b = json!({"art": "wb_block", "brett": kopf.id, "block": Id::new().to_string(),
                    "kacheln": [kachel], "schritte": [{"kachel": kachel}]});
                super::super::protokoll::schreibe(&v, b.as_object().unwrap().clone(), t).unwrap();
            }
            kopf.id
        };
        let erst = mit_bloecken(1);
        assert!(thema_als_name(&v, &erst, "Gauß-Integral", t).unwrap());
        let spaeter = mit_bloecken(2);
        assert!(!thema_als_name(&v, &spaeter, "Gauß mit Verschiebung", t).unwrap());
        assert_eq!(
            lesen(&v, &spaeter).unwrap().titel,
            "Whiteboard vom 14. 11. 2026"
        );
    }

    #[test]
    fn a_file_name_holds_what_every_file_system_takes() {
        assert_eq!(dateiname("Gauß"), "Gauß");
        assert_eq!(dateiname("a/b\\c:d*e?f\"g<h>i|j"), "a b c d e f g h i j");
        assert_eq!(dateiname("..versteckt"), "versteckt");
        assert_eq!(dateiname("///"), "Whiteboard");
        assert_eq!(dateiname(&"x".repeat(300)).chars().count(), MAX_NAME);
    }

    #[test]
    fn a_whiteboard_without_cortex_can_be_filed_into_one_once() {
        let (_d, v) = vault();
        let (drive, vid) = drive(&v);
        let t = um("2026-11-19T10:00:00+01:00");
        let ohne = anlegen_frei(&v, "Polarisation durch Reflexion", None, t).unwrap();
        assert_eq!(ohne.cortex, None);
        let brett_md = finde(&v, &ohne.id).unwrap().0.join(DATEI);
        let vorher_md = std::fs::read_to_string(&brett_md).unwrap();

        // Unknown board or unknown Cortex are refused; `brett.md` stays untouched.
        assert!(einsortieren(&v, "01M7D4J9Z3F5P7B1S6E0Y4G8KC", "T3").is_err());
        let fehlt = einsortieren(&v, &ohne.id, "Unbekannt")
            .unwrap_err()
            .to_string();
        assert!(fehlt.contains("„Unbekannt“ gibt es"), "{fehlt}");
        assert_eq!(std::fs::read_to_string(&brett_md).unwrap(), vorher_md);

        // The file cannot be written: refused before `brett.md` changes, so a retry works.
        let sperre = drive.path().join("T3").join(WHITEBOARDS);
        std::fs::remove_dir(&sperre).unwrap();
        std::fs::write(&sperre, "kein Ordner").unwrap();
        assert!(einsortieren(&v, &ohne.id, "T3").is_err());
        assert_eq!(std::fs::read_to_string(&brett_md).unwrap(), vorher_md);
        std::fs::remove_file(&sperre).unwrap();

        // Filing into T3 sets `cortex` in `brett.md`, creates and classifies the file,
        // updates `liste`, and makes later `wb_…` events carry `cortex`.
        let kopf = einsortieren(&v, &ohne.id, "T3").unwrap();
        assert_eq!(kopf.cortex.as_deref(), Some("T3"));
        let l = liste(&v).unwrap();
        assert_eq!(l.len(), 1);
        assert_eq!(l[0].cortex, "T3");
        let doc = frontmatter::read(&brett_md).unwrap();
        assert_eq!(frontmatter::text(&doc, "cortex").as_deref(), Some("T3"));
        let pfad = "T3/Whiteboards/Polarisation durch Reflexion.whiteboard";
        assert!(zeigt_auf(&drive.path().join(pfad), &ohne.id));
        let datei = dateien::dateien(&v, vid)
            .unwrap()
            .into_iter()
            .find(|d| d.pfad == pfad)
            .unwrap();
        assert_eq!(datei.art.as_deref(), Some("whiteboard"));
        assert_eq!(datei.cortex.as_deref(), Some("T3"));

        let t2 = um("2026-11-19T10:05:00+01:00");
        oeffnen(&v, &ohne.id, t2).unwrap();
        let log = super::super::protokoll::lesen(&v, Some(&ohne.id)).unwrap();
        assert_eq!(log.last().unwrap()["art"], "wb_geoeffnet");
        assert_eq!(log.last().unwrap()["cortex"], "T3");

        // Already in a Cortex: refused (no moving between Cortices).
        let schon = einsortieren(&v, &ohne.id, "T3").unwrap_err().to_string();
        assert!(schon.contains("liegt schon im Cortex „T3“"), "{schon}");
    }

    /// Feedback 1. 12. (0.8.11, B5): „+“ without a Cortex, to just draw or ask something.
    #[test]
    fn a_whiteboard_without_a_cortex_is_made_by_naming_none() {
        let (_d, v) = vault();
        let kopf = anlegen(&v, "", um("2026-12-01T10:00:00+01:00")).unwrap();
        assert_eq!(kopf.titel, "Whiteboard vom 1. 12. 2026");
        assert_eq!(kopf.cortex, None);
        let w = liste(&v).unwrap();
        assert_eq!(
            (w[0].id.as_str(), w[0].cortex.as_str()),
            (kopf.id.as_str(), "")
        );
    }

    /// Feedback 1. 12. (0.8.11, B5): a whiteboard can be deleted. Its folder goes whole to the
    /// bin, its file in `Whiteboards/` goes, and nothing else of the Cortex.
    #[test]
    fn a_deleted_whiteboard_goes_to_the_bin_with_its_file() {
        let (_d, v) = vault();
        let (drive, vid) = drive(&v);
        let t = um("2026-12-01T10:00:00+01:00");
        let kopf = anlegen(&v, "T3", t).unwrap();
        let bleibt = anlegen(&v, "T3", t).unwrap();
        let ohne = anlegen(&v, "", t).unwrap();
        let datei = drive
            .path()
            .join("T3/Whiteboards/Whiteboard vom 1. 12. 2026.whiteboard");
        assert!(zeigt_auf(&datei, &kopf.id));
        let ordner = v.root().join(&kopf.ordner);

        loeschen(&v, &kopf.id).unwrap();
        assert!(!ordner.exists());
        let im_korb = v.path(PAPIERKORB).join(ordner.file_name().unwrap());
        assert!(im_korb.join("brett.md").is_file());
        assert!(!datei.exists());
        assert!(dateien::dateien(&v, vid)
            .unwrap()
            .iter()
            .any(|d| d.pfad == "T3/Whiteboards/Whiteboard vom 1. 12. 2026 2.whiteboard" && d.da));
        loeschen(&v, &ohne.id).unwrap();
        let ids: Vec<String> = liste(&v).unwrap().into_iter().map(|w| w.id).collect();
        assert_eq!(ids, [bleibt.id]);
        // Gone is gone: a second time says so instead of doing nothing.
        let e = loeschen(&v, &kopf.id).unwrap_err().to_string();
        assert!(e.contains("Kein Brett"), "{e}");
    }

    #[test]
    fn an_existing_named_whiteboard_keeps_its_title_on_first_block_topic() {
        let (_d, v) = vault();
        let (drive, _) = drive(&v);
        let t = um("2026-12-01T10:00:00+01:00");
        let kopf = anlegen_als(&v, "T3", "Gauß und Coulomb", None, None, t).unwrap();

        // Even with zero `wb_umbenannt` events and first block topic (#1722), an existing named board keeps its title.
        assert!(!thema_als_name(&v, &kopf.id, "Wofür steht Q_in in dieser Formel?", t).unwrap());
        assert_eq!(lesen(&v, &kopf.id).unwrap().titel, "Gauß und Coulomb");
        assert!(drive
            .path()
            .join("T3/Whiteboards/Gauß und Coulomb.whiteboard")
            .is_file());
    }

    #[test]
    fn creating_an_empty_whiteboard_does_not_scan_the_whole_datei_vault() {
        let (_d, v) = vault();
        let (drive, vid) = drive(&v);
        // Unrelated files outside `Whiteboards/` that have never been scanned.
        std::fs::create_dir_all(drive.path().join("T3/Skriptum")).unwrap();
        std::fs::write(drive.path().join("T3/Skriptum/neu.pdf"), "%PDF").unwrap();
        std::fs::create_dir_all(drive.path().join("AnderesFach")).unwrap();
        std::fs::write(drive.path().join("AnderesFach/gross.pdf"), "%PDF").unwrap();

        let t = um("2026-12-15T10:00:00+01:00");
        let kopf = anlegen(&v, "T3", t).unwrap();
        let pfad = "T3/Whiteboards/Whiteboard vom 15. 12. 2026.whiteboard";
        assert!(zeigt_auf(&drive.path().join(pfad), &kopf.id));

        let bekannt = dateien::dateien(&v, vid).unwrap();
        let wb = bekannt.iter().find(|d| d.pfad == pfad).unwrap();
        assert_eq!(wb.art.as_deref(), Some("whiteboard"));
        assert_eq!(wb.cortex.as_deref(), Some("T3"));
        // Neither unrelated file was ingested, proving no full-vault scan happened.
        assert!(!bekannt.iter().any(|d| d.pfad == "T3/Skriptum/neu.pdf"));
        assert!(!bekannt.iter().any(|d| d.pfad == "AnderesFach/gross.pdf"));

        // Renaming keeps the file ID and also avoids scanning unrelated folders.
        let t2 = um("2026-12-15T10:05:00+01:00");
        umbenennen(&v, &kopf.id, "Elektrodynamik", Wer::Ich, t2).unwrap();
        let bekannt2 = dateien::dateien(&v, vid).unwrap();
        let wb2 = bekannt2
            .iter()
            .find(|d| d.pfad == "T3/Whiteboards/Elektrodynamik.whiteboard")
            .unwrap();
        assert_eq!(wb2.kennung, wb.kennung);
        assert!(!bekannt2.iter().any(|d| d.pfad == "T3/Skriptum/neu.pdf"));
    }

    #[test]
    fn renaming_after_manual_pointer_rename_keeps_one_file_and_same_id() {
        let (_d, v) = vault();
        let (drive, vid) = drive(&v);
        std::fs::create_dir_all(drive.path().join("T3/Skriptum")).unwrap();
        std::fs::write(drive.path().join("T3/Skriptum/neu.pdf"), "%PDF").unwrap();

        let t1 = um("2026-12-15T10:00:00+01:00");
        let kopf = anlegen(&v, "T3", t1).unwrap();
        let ursprung = "T3/Whiteboards/Whiteboard vom 15. 12. 2026.whiteboard";
        let vorher = dateien::dateien(&v, vid)
            .unwrap()
            .into_iter()
            .find(|d| d.pfad == ursprung)
            .unwrap();

        // Learner renames the pointer file in the file manager outside the app.
        let von_hand = drive.path().join("T3/Whiteboards/Mechanik.whiteboard");
        std::fs::rename(drive.path().join(ursprung), &von_hand).unwrap();

        let t2 = um("2026-12-15T10:05:00+01:00");
        umbenennen(&v, &kopf.id, "Elektrodynamik", Wer::Ich, t2).unwrap();

        let wb_dateien: Vec<String> = std::fs::read_dir(drive.path().join("T3/Whiteboards"))
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .filter(|n| n.ends_with(ENDUNG))
            .collect();
        assert_eq!(wb_dateien, vec!["Elektrodynamik.whiteboard"]);

        let bekannt = dateien::dateien(&v, vid).unwrap();
        let nachher = bekannt
            .iter()
            .find(|d| d.pfad == "T3/Whiteboards/Elektrodynamik.whiteboard")
            .unwrap();
        assert_eq!(nachher.kennung, vorher.kennung);
        assert!(nachher.da);
        assert!(!bekannt.iter().any(|d| d.pfad == "T3/Skriptum/neu.pdf"));

        let log = super::super::protokoll::lesen(&v, Some(&kopf.id)).unwrap();
        assert_eq!(
            log.last().unwrap()["datei"].as_str(),
            Some(vorher.kennung.to_string().as_str())
        );
    }

    #[test]
    fn deleting_whiteboard_keeps_lock_outside_folder_and_invalidates_file_cache() {
        let (_d, v) = vault();
        let t1 = um("2026-12-15T10:00:00+01:00");
        let kopf = anlegen(&v, "", t1).unwrap();
        let (ordner, _) = finde(&v, &kopf.id).unwrap();
        let brett_md = ordner.join("brett.md");
        assert!(brett_md.is_file());

        // Populate the shared file cache with a file inside the board folder.
        let _ = crate::datei_cache::lies_bytes_pfad(&brett_md).unwrap();
        assert!(crate::datei_cache::global_enthaelt(&brett_md));

        // Verify the board lock lives under .lern/sperren/, outside the folder being renamed,
        // so Windows never blocks renaming `ordner` with our own open lock handle.
        let id = ordner_id(&ordner).expect("found by its ID");
        let lock_pfad = v
            .root()
            .join(crate::vault::LOCAL_DIR)
            .join(SPERREN)
            .join(format!("{id}.lock"));
        assert!(!lock_pfad.starts_with(&ordner));

        loeschen(&v, &kopf.id).unwrap();

        let ziel = v
            .path(PAPIERKORB)
            .join(ordner.file_name().expect("a board folder"));
        assert!(!ordner.exists());
        assert!(ziel.is_dir());
        assert!(ziel.join("brett.md").is_file());
        assert!(lock_pfad.is_file());
        assert!(!crate::datei_cache::global_enthaelt(&brett_md));
        assert!(liste(&v).unwrap().is_empty());
    }

    #[test]
    fn deleting_whiteboard_removes_pointer_file_and_invalidates_file_cache() {
        let (_d, v) = vault();
        let (drive, _vid) = drive(&v);
        let t = um("2026-12-15T10:00:00+01:00");
        let kopf = anlegen(&v, "T3", t).unwrap();
        let datei = drive
            .path()
            .join("T3/Whiteboards/Whiteboard vom 15. 12. 2026.whiteboard");
        assert!(datei.is_file());

        let _ = crate::datei_cache::lies_bytes_pfad(&datei).unwrap();
        assert!(crate::datei_cache::global_enthaelt(&datei));

        loeschen(&v, &kopf.id).unwrap();

        assert!(!datei.exists());
        assert!(!crate::datei_cache::global_enthaelt(&datei));
    }

    #[test]
    fn dateiname_defuses_windows_reserved_device_names() {
        for (eingabe, erwartet) in [
            ("CON", "CON_"),
            ("nul", "nul_"),
            ("PRN", "PRN_"),
            ("aux", "aux_"),
            ("Com1", "Com1_"),
            ("lpt9", "lpt9_"),
            ("CON.bak", "CON_.bak"),
        ] {
            assert_eq!(dateiname(eingabe), erwartet, "{eingabe}");
        }
        for normal in ["konzept", "COM0", "COM10", "LPT0", "LPT10", "console"] {
            assert_eq!(dateiname(normal), normal, "{normal}");
        }
    }

    #[test]
    fn repeated_loeschen_with_same_folder_name_adds_numeric_suffix() {
        let (_d, v) = vault();
        let t = um("2026-12-15T10:00:00+01:00");
        let kopf = anlegen(&v, "", t).unwrap();
        let (ordner, _) = finde(&v, &kopf.id).unwrap();
        let name = ordner
            .file_name()
            .expect("a board folder")
            .to_string_lossy()
            .into_owned();
        let inhalt = std::fs::read(ordner.join("brett.md")).unwrap();

        loeschen(&v, &kopf.id).unwrap();
        assert!(v.path(PAPIERKORB).join(&name).is_dir());

        // Restore an identically named board folder twice and delete each time.
        for suffix in ["-2", "-3"] {
            std::fs::create_dir_all(&ordner).unwrap();
            std::fs::write(ordner.join("brett.md"), &inhalt).unwrap();
            loeschen(&v, &kopf.id).unwrap();
            assert!(
                v.path(PAPIERKORB).join(format!("{name}{suffix}")).is_dir(),
                "expected {name}{suffix} in trash"
            );
        }
    }
}
