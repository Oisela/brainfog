//! News on "Heute": a few lines from feeds the learner chose, picked by rule, no model involved.
//!
//! Off until the learner says yes: without `"an": true` in `nachrichten.json` nothing is due, so
//! no request leaves the device, and a damaged file counts as off (docs/format/nachrichten.md).
//! The settings live in the vault, the same on every device. What the feeds answered is a local
//! cache in `.lern/`, which Git, the backups and the MCP bridge never see.
//!
//! As in [`crate::aussen`] the core does no network: it says what is due ([`faellig`]), the shell
//! fetches and hands the bytes back ([`merken`]), and [`stand`] reads only local files, so "Heute"
//! never waits. A failed call leaves the last good entries in place. Feeds are foreign data, see
//! [`feed`]: only text and https addresses get past it.

mod auswahl;
pub(crate) mod feed;

use std::collections::{BTreeMap, BTreeSet};
use std::path::PathBuf;
use std::sync::Mutex;

use chrono::{DateTime, FixedOffset};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::atomic::{read_json_object, write_json};
use crate::aussen::{entferne, frisch, lies_json, pfad};
use crate::error::{Error, Result};
use crate::objekte::{self, Typ};
use crate::Vault;

pub use auswahl::{auswaehlen, Brain, Kandidat, NachrichtenMeldung};
pub(crate) use feed::klartext;
pub use feed::{lies, oeffentlicher_host, sichere_adresse, Eintrag};

const DATEI: &str = "nachrichten.json";
const DATEI_STAND: &str = "nachrichten-stand.json";
const FELD_AN: &str = "an";
const FELD_ANGEBOT: &str = "angebot_weg";
const FELD_QUELLEN: &str = "quellen";
const FELD_THEMEN: &str = "themen";

/// Largest answer that is taken in. arXiv's busiest daily lists stay below 1 MiB.
pub const MAX_ANTWORT_BYTES: usize = 4 * 1024 * 1024;
/// How many lines "Heute" shows at most.
pub const AUF_HEUTE: usize = 3;
pub const MAX_QUELLEN: usize = 20;
const MAX_NAME_ZEICHEN: usize = 60;
const MAX_THEMA_ZEICHEN: usize = 30;
/// A feed changes a few times a day at most, and its server pays for every look.
const ABRUF_ALLE_MIN: i64 = 4 * 60;
/// After a failed call the next try waits this long, however often "Heute" opens.
const NEUER_VERSUCH_MIN: i64 = 30;
/// Kept per source: enough to fill the three lines with any topic switched off.
const MAX_JE_QUELLE: usize = 60;

/// Name, address and topic. All are public feeds without an account, checked on 2 Nov 2026 to
/// answer with a feed under exactly this address. They stay off until the learner says yes.
const START_QUELLEN: &[(&str, &str, &str)] = &[
    // German and written for a wide audience, so its titles can meet the German brain.
    (
        "Welt der Physik",
        "https://www.weltderphysik.de/forschung.rss",
        "Physik",
    ),
    // The daily preprints of the learner's field. The https host, not export.arxiv.org.
    (
        "arXiv cond-mat",
        "https://rss.arxiv.org/rss/cond-mat",
        "Physik",
    ),
    // The space science news of the European agency.
    (
        "ESA Space Science",
        "https://www.esa.int/rssfeed/Our_Activities/Space_Science",
        "Weltall",
    ),
    // The daily preprints on artificial intelligence.
    ("arXiv cs.AI", "https://rss.arxiv.org/rss/cs.AI", "KI"),
    // The news page of the learner's university, in German.
    (
        "Universität Wien",
        "https://www.univie.ac.at/aktuelles/aktuelles-rss/feed.xml",
        "Uni Wien",
    ),
];

/// Serializes changes of the settings: two clicks must not lose one of them.
static SCHREIBEN: Mutex<()> = Mutex::new(());

/// One feed as it stands in `nachrichten.json`. Fields in key order (FORMAT.md, rule 8).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Quelle {
    pub adresse: String,
    pub name: String,
    pub thema: String,
}

/// A source for the settings; `hakt` says that the last call brought no feed.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "NachrichtenQuelle.ts"))]
pub struct NachrichtenQuelle {
    pub name: String,
    pub adresse: String,
    pub thema: String,
    pub hakt: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "NachrichtenThema.ts"))]
pub struct NachrichtenThema {
    pub name: String,
    pub an: bool,
}

/// All the view and the settings need. `angebot_weg`: the offer is not to show again.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "NachrichtenStand.ts"))]
pub struct NachrichtenStand {
    pub an: bool,
    pub angebot_weg: bool,
    pub themen: Vec<NachrichtenThema>,
    pub quellen: Vec<NachrichtenQuelle>,
    pub meldungen: Vec<NachrichtenMeldung>,
}

#[derive(Default, Serialize, Deserialize)]
struct QuellenStand {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    abgerufen: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    versuch: Option<String>,
    #[serde(default)]
    eintraege: Vec<Eintrag>,
}

#[derive(Default, Serialize, Deserialize)]
struct Zwischenstand {
    /// By address, so a renamed source keeps its entries.
    #[serde(default)]
    quellen: BTreeMap<String, QuellenStand>,
}

type Inhalt = BTreeMap<String, Value>;

/// The object in `nachrichten.json`; missing or unreadable (e.g. conflict markers) is empty.
fn inhalt(vault: &Vault) -> Inhalt {
    read_json_object(&vault.root().join(DATEI))
}

/// Holds both the in-process mutex and the cross-process vault lock file for news state.
/// Field order matters: `_datei` drops (unlocks flock) before `_mutex` releases.
struct NachrichtenSperre {
    _datei: crate::bruecke::SchreibSperre,
    _mutex: std::sync::MutexGuard<'static, ()>,
}

fn sperre(vault: &Vault) -> Result<NachrichtenSperre> {
    let mutex = SCHREIBEN.lock().unwrap_or_else(|e| e.into_inner());
    let pfad = vault
        .root()
        .join(crate::vault::LOCAL_DIR)
        .join("nachrichten.lock");
    let datei = crate::bruecke::sperre_an(&pfad, crate::bruecke::SPERRE_WARTEN)?;
    Ok(NachrichtenSperre {
        _datei: datei,
        _mutex: mutex,
    })
}

/// Changes the file. Other keys of a readable file stay, an unreadable one is replaced, and what
/// changes nothing writes nothing, so it leaves no change for the next sync.
fn aendere(vault: &Vault, wie: impl FnOnce(&mut Inhalt) -> Result<()>) -> Result<()> {
    let _sperre = sperre(vault)?;
    aendere_gesperrt(vault, wie)
}

fn aendere_gesperrt(vault: &Vault, wie: impl FnOnce(&mut Inhalt) -> Result<()>) -> Result<()> {
    let vorher = inhalt(vault);
    let mut info = vorher.clone();
    wie(&mut info)?;
    if info == vorher {
        return Ok(());
    }
    // BTreeMap: sorted keys (FORMAT.md, rule 8), whatever features serde_json has elsewhere.
    write_json(&vault.root().join(DATEI), &info)
}

/// Only a clean `true`: a damaged file must never send a request.
fn ist_an(info: &Inhalt) -> bool {
    info.get(FELD_AN) == Some(&Value::Bool(true))
}

fn start_quellen() -> Vec<Quelle> {
    START_QUELLEN
        .iter()
        .map(|(name, adresse, thema)| Quelle {
            adresse: adresse.to_string(),
            name: name.to_string(),
            thema: thema.to_string(),
        })
        .collect()
}

/// Without the key the sources are the ones of this app version, an empty list stays empty.
/// A hand-edited entry passes the same check as one from the settings.
fn quellen_von(info: &Inhalt) -> Vec<Quelle> {
    let Some(liste) = info.get(FELD_QUELLEN).and_then(Value::as_array) else {
        return start_quellen();
    };
    liste
        .iter()
        .filter_map(|q| serde_json::from_value::<Quelle>(q.clone()).ok())
        .filter_map(|q| quelle_pruefen(&q.name, &q.adresse, &q.thema).ok())
        .take(MAX_QUELLEN)
        .collect()
}

/// A topic is on unless the file says `false`, so the topic of a new source shows at once.
fn aus_von(info: &Inhalt) -> BTreeSet<String> {
    info.get(FELD_THEMEN)
        .and_then(Value::as_object)
        .into_iter()
        .flatten()
        .filter(|(_, an)| **an == Value::Bool(false))
        .map(|(name, _)| name.clone())
        .collect()
}

/// Name and address of every source, for the offer of the feed reader (`rss`).
pub(crate) fn quellen(vault: &Vault) -> Vec<Quelle> {
    quellen_von(&inhalt(vault))
}

fn zwischenstand(vault: &Vault) -> Zwischenstand {
    lies_json(&pfad(vault, DATEI_STAND))
}

fn stand_pfad(vault: &Vault) -> PathBuf {
    pfad(vault, DATEI_STAND)
}

/// What the learner typed, or the reason why not. The messages are meant for the learner.
pub fn quelle_pruefen(
    name: &str,
    adresse: &str,
    thema: &str,
) -> std::result::Result<Quelle, &'static str> {
    let (name, thema) = (name.trim(), thema.trim());
    let adresse =
        sichere_adresse(adresse).ok_or("Das geht nur mit einer vollständigen https-Adresse.")?;
    if name.is_empty()
        || name.chars().count() > MAX_NAME_ZEICHEN
        || name.chars().any(char::is_control)
    {
        return Err("Der Name braucht 1 bis 60 Zeichen.");
    }
    if thema.is_empty()
        || thema.chars().count() > MAX_THEMA_ZEICHEN
        || thema.chars().any(char::is_control)
    {
        return Err("Das Thema braucht 1 bis 30 Zeichen.");
    }
    Ok(Quelle {
        adresse,
        name: name.to_string(),
        thema: thema.to_string(),
    })
}

/// The learner's yes or no. Either way the offer is answered and stays away. Switching off also
/// deletes the entries: what is off leaves nothing behind.
pub fn an_setzen(vault: &Vault, an: bool) -> Result<()> {
    let _sperre = sperre(vault)?;
    aendere_gesperrt(vault, |info| {
        info.insert(FELD_AN.into(), Value::Bool(an));
        info.insert(FELD_ANGEBOT.into(), Value::Bool(true));
        Ok(())
    })?;
    if !an {
        entferne(&stand_pfad(vault))?;
    }
    Ok(())
}

/// "Nicht jetzt" on the offer: the news stay off and the offer does not come back.
pub fn angebot_weg(vault: &Vault) -> Result<()> {
    aendere(vault, |info| {
        info.insert(FELD_ANGEBOT.into(), Value::Bool(true));
        Ok(())
    })
}

pub fn thema_setzen(vault: &Vault, thema: &str, an: bool) -> Result<()> {
    aendere(vault, |info| {
        let mut themen = match info.remove(FELD_THEMEN) {
            Some(Value::Object(map)) => map,
            _ => serde_json::Map::new(),
        };
        themen.insert(thema.to_string(), Value::Bool(an));
        info.insert(FELD_THEMEN.into(), Value::Object(themen));
        Ok(())
    })
}

/// Adds a source. A topic that exists in another spelling keeps that spelling, or there would be
/// two chips for one topic. Nothing is fetched here: that waits for the next look at "Heute".
pub fn quelle_hinzufuegen(vault: &Vault, name: &str, adresse: &str, thema: &str) -> Result<()> {
    let mut neu = quelle_pruefen(name, adresse, thema).map_err(|m| Error::Rejected(m.into()))?;
    aendere(vault, |info| {
        let mut quellen = quellen_von(info);
        if quellen.iter().any(|q| q.adresse == neu.adresse) {
            return Err(Error::Rejected(
                "Diese Adresse steht schon in der Liste.".into(),
            ));
        }
        if quellen.len() >= MAX_QUELLEN {
            return Err(Error::Rejected(format!(
                "Mehr als {MAX_QUELLEN} Quellen gehen nicht."
            )));
        }
        let klein = neu.thema.to_lowercase();
        if let Some(q) = quellen.iter().find(|q| q.thema.to_lowercase() == klein) {
            neu.thema = q.thema.clone();
        }
        quellen.push(neu);
        info.insert(FELD_QUELLEN.into(), serde_json::to_value(quellen)?);
        Ok(())
    })
}

/// Removes a source and what is known from it.
pub fn quelle_entfernen(vault: &Vault, adresse: &str) -> Result<()> {
    let _sperre = sperre(vault)?;
    aendere_gesperrt(vault, |info| {
        let quellen: Vec<Quelle> = quellen_von(info)
            .into_iter()
            .filter(|q| q.adresse != adresse)
            .collect();
        info.insert(FELD_QUELLEN.into(), serde_json::to_value(quellen)?);
        Ok(())
    })?;
    let mut z = zwischenstand(vault);
    if z.quellen.remove(adresse).is_some() {
        write_json(&stand_pfad(vault), &z)?;
    }
    Ok(())
}

/// The sources to fetch at `jetzt`: on, of a topic that is on, and not fresh. Empty while off.
pub fn faellig(vault: &Vault, jetzt: DateTime<FixedOffset>) -> Vec<Quelle> {
    let info = inhalt(vault);
    if !ist_an(&info) {
        return Vec::new();
    }
    let aus = aus_von(&info);
    let z = zwischenstand(vault);
    quellen_von(&info)
        .into_iter()
        .filter(|q| !aus.contains(&q.thema))
        .filter(|q| {
            let s = z.quellen.get(&q.adresse);
            !frisch(
                s.and_then(|s| s.abgerufen.as_deref()),
                jetzt,
                ABRUF_ALLE_MIN,
            ) && !frisch(
                s.and_then(|s| s.versuch.as_deref()),
                jetzt,
                NEUER_VERSUCH_MIN,
            )
        })
        .collect()
}

/// Takes the answer of a call; `None` is a failed one. Only something that is a feed replaces the
/// entries, a login page with status 200 must not empty the line. An answer for a source that
/// was removed or switched off in the meantime is dropped, so nothing of it stays behind.
pub fn merken(
    vault: &Vault,
    quelle: &Quelle,
    jetzt: DateTime<FixedOffset>,
    antwort: Option<&[u8]>,
) -> Result<()> {
    // Parse the feed outside the lock so concurrent callers do not wait on XML/Atom parsing.
    let gelesen = antwort
        .filter(|b| b.len() <= MAX_ANTWORT_BYTES)
        .and_then(lies);
    let _sperre = sperre(vault)?;
    let info = inhalt(vault);
    let quellen = quellen_von(&info);
    if !ist_an(&info) || !quellen.iter().any(|q| q.adresse == quelle.adresse) {
        return Ok(());
    }
    let mut z = zwischenstand(vault);
    z.quellen
        .retain(|adresse, _| quellen.iter().any(|q| q.adresse == *adresse));
    let s = z.quellen.entry(quelle.adresse.clone()).or_default();
    s.versuch = Some(jetzt.to_rfc3339());
    if let Some(mut eintraege) = gelesen {
        // Newest first before cutting: not every feed sorts itself.
        eintraege.sort_by(|a, b| b.datum.cmp(&a.datum));
        eintraege.truncate(MAX_JE_QUELLE);
        s.eintraege = eintraege;
        s.abgerufen = s.versuch.clone();
    }
    write_json(&stand_pfad(vault), &z)
}

/// Titles of nodes and topics. A vault that cannot be walked only means no reason on the line.
fn brain(vault: &Vault) -> Brain {
    let titel = objekte::alle(vault)
        .unwrap_or_default()
        .into_iter()
        .filter(|o| {
            let typ = o.doc.get_str("typ");
            typ == Some(Typ::Knoten.as_str()) || typ == Some(Typ::Thema.as_str())
        });
    Brain::neu(titel.map(|o| o.titel().to_string()))
}

/// The last known state, from local files only. While off nothing of the feeds shows.
pub fn stand(vault: &Vault, jetzt: DateTime<FixedOffset>) -> NachrichtenStand {
    let info = inhalt(vault);
    let an = ist_an(&info);
    let quellen = quellen_von(&info);
    let aus = aus_von(&info);
    let z = if an {
        zwischenstand(vault)
    } else {
        Zwischenstand::default()
    };

    let mut themen: Vec<NachrichtenThema> = Vec::new();
    for q in &quellen {
        if !themen.iter().any(|t| t.name == q.thema) {
            themen.push(NachrichtenThema {
                name: q.thema.clone(),
                an: !aus.contains(&q.thema),
            });
        }
    }

    let kandidaten: Vec<Kandidat> = quellen
        .iter()
        .filter(|q| !aus.contains(&q.thema))
        .filter_map(|q| Some((q, z.quellen.get(&q.adresse)?)))
        .flat_map(|(q, s)| {
            s.eintraege.iter().map(|eintrag| Kandidat {
                eintrag,
                quelle: &q.name,
            })
        })
        .collect();
    let meldungen = if kandidaten.is_empty() {
        Vec::new()
    } else {
        auswaehlen(&kandidaten, &brain(vault), jetzt, AUF_HEUTE)
    };

    let liste = quellen
        .iter()
        .map(|q| NachrichtenQuelle {
            name: q.name.clone(),
            adresse: q.adresse.clone(),
            thema: q.thema.clone(),
            hakt: z
                .quellen
                .get(&q.adresse)
                .is_some_and(|s| s.versuch.is_some() && s.versuch != s.abgerufen),
        })
        .collect();

    NachrichtenStand {
        an,
        angebot_weg: info.get(FELD_ANGEBOT) == Some(&Value::Bool(true)),
        themen,
        quellen: liste,
        meldungen,
    }
}

/// True if this address came from a feed the learner chose. The browser only opens those, so a
/// fault in the web view cannot send it anywhere else.
pub fn link_bekannt(vault: &Vault, link: &str) -> bool {
    ist_an(&inhalt(vault))
        && sichere_adresse(link).is_some()
        && zwischenstand(vault)
            .quellen
            .values()
            .any(|s| s.eintraege.iter().any(|e| e.link == link))
}

#[cfg(test)]
mod tests {
    use super::*;

    const FEED: &str = r#"<rss version="2.0"><channel>
        <item><title>Supraleiter bei hohem Druck</title><link>https://a.example/1</link>
            <pubDate>Sun, 01 Nov 2026 10:00:00 +0100</pubDate></item>
        <item><title>Neues von der Optik</title><link>https://a.example/2</link>
            <pubDate>Sat, 31 Oct 2026 10:00:00 +0100</pubDate></item>
        </channel></rss>"#;
    const ADRESSE: &str = "https://a.example/feed.xml";

    fn um(s: &str) -> DateTime<FixedOffset> {
        DateTime::parse_from_rfc3339(s).unwrap()
    }

    fn jetzt() -> DateTime<FixedOffset> {
        um("2026-11-02T09:00:00+01:00")
    }

    fn vault() -> (tempfile::TempDir, Vault) {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        (dir, v)
    }

    /// News on, with one source of its own.
    fn mit_quelle() -> (tempfile::TempDir, Vault, Quelle) {
        let (dir, v) = vault();
        an_setzen(&v, true).unwrap();
        aendere(&v, |info| {
            info.insert(FELD_QUELLEN.into(), serde_json::json!([]));
            Ok(())
        })
        .unwrap();
        quelle_hinzufuegen(&v, "Testfeed", ADRESSE, "Physik").unwrap();
        let q = faellig(&v, jetzt()).remove(0);
        (dir, v, q)
    }

    #[test]
    fn off_by_default_nothing_is_due_nothing_shows_nothing_is_written() {
        let (dir, v) = vault();
        assert_eq!(faellig(&v, jetzt()), []);
        let s = stand(&v, jetzt());
        assert!(!s.an && !s.angebot_weg);
        assert_eq!(s.meldungen, []);
        assert_eq!(s.quellen.len(), START_QUELLEN.len());
        assert!(s.themen.iter().all(|t| t.an));
        assert!(!dir.path().join(DATEI).exists());
        assert!(!stand_pfad(&v).exists());
    }

    #[test]
    fn a_damaged_file_means_off_and_never_a_request() {
        let (dir, v) = vault();
        for kaputt in [
            "{kaputt",
            "<<<<<<< HEAD\n{\"an\": true}\n=======\n{\"an\": false}\n>>>>>>> x\n",
            "[]",
            "{\"an\": \"true\"}",
            "{\"an\": 1}",
        ] {
            std::fs::write(dir.path().join(DATEI), kaputt).unwrap();
            assert_eq!(faellig(&v, jetzt()), [], "{kaputt}");
            assert!(!stand(&v, jetzt()).an, "{kaputt}");
            assert!(Vault::open(dir.path()).is_ok());
        }
        std::fs::write(dir.path().join(DATEI), "{kaputt").unwrap();
        an_setzen(&v, true).unwrap();
        assert!(stand(&v, jetzt()).an, "the next change replaces it");
    }

    #[test]
    fn the_yes_opens_the_start_sources_and_they_are_real_https_addresses() {
        let (_d, v) = vault();
        an_setzen(&v, true).unwrap();
        let f = faellig(&v, jetzt());
        assert_eq!(f.len(), START_QUELLEN.len());
        assert!(f
            .iter()
            .all(|q| sichere_adresse(&q.adresse).as_ref() == Some(&q.adresse)));
        assert!(f.iter().any(|q| q.adresse.ends_with("/rss/cond-mat")));
    }

    #[test]
    fn the_file_is_sorted_and_unknown_keys_stay() {
        let (dir, v) = vault();
        std::fs::write(dir.path().join(DATEI), "{\"zukunft\": 1}").unwrap();
        an_setzen(&v, true).unwrap();
        thema_setzen(&v, "KI", false).unwrap();
        quelle_hinzufuegen(&v, " Mein Feed ", ADRESSE, " Physik ").unwrap();
        let text = std::fs::read_to_string(dir.path().join(DATEI)).unwrap();
        let wert: Value = serde_json::from_str(&text).unwrap();
        assert_eq!(wert["zukunft"], 1);
        assert_eq!(wert["an"], true);
        assert_eq!(wert["themen"]["KI"], false);
        let letzte = wert["quellen"].as_array().unwrap().last().unwrap().clone();
        assert_eq!(
            letzte,
            serde_json::json!({"adresse": ADRESSE, "name": "Mein Feed", "thema": "Physik"})
        );
        assert!(text.ends_with('\n'));
        let an = text.find("\"an\"").unwrap();
        assert!(an < text.find("\"quellen\"").unwrap());
        assert!(text.find("\"quellen\"").unwrap() < text.find("\"themen\"").unwrap());
    }

    #[test]
    fn what_changes_nothing_writes_nothing() {
        let (dir, v) = vault();
        an_setzen(&v, true).unwrap();
        // Spaces only a rewrite would remove show whether it was written again.
        let von_hand = "{ \"an\": true, \"angebot_weg\": true }\n";
        std::fs::write(dir.path().join(DATEI), von_hand).unwrap();
        an_setzen(&v, true).unwrap();
        angebot_weg(&v).unwrap();
        assert_eq!(
            std::fs::read_to_string(dir.path().join(DATEI)).unwrap(),
            von_hand
        );
    }

    #[test]
    fn a_source_is_checked_and_comes_once() {
        let (_d, v, _q) = mit_quelle();
        for (name, adresse, thema, wort) in [
            ("X", "http://a.example/f", "Physik", "https"),
            ("X", "https://a@b.example/f", "Physik", "https"),
            ("", "https://b.example/f", "Physik", "Name"),
            (
                &"n".repeat(61) as &str,
                "https://b.example/f",
                "Physik",
                "Name",
            ),
            ("X", "https://b.example/f", " ", "Thema"),
            ("X", ADRESSE, "Physik", "schon"),
        ] {
            let e = quelle_hinzufuegen(&v, name, adresse, thema).unwrap_err();
            assert!(e.to_string().contains(wort), "{e}");
        }
        for i in 1..MAX_QUELLEN {
            quelle_hinzufuegen(&v, "X", &format!("https://b.example/{i}"), "T").unwrap();
        }
        let e = quelle_hinzufuegen(&v, "X", "https://b.example/voll", "T").unwrap_err();
        assert!(e.to_string().contains("20"), "{e}");
    }

    #[test]
    fn hand_edits_pass_the_same_check() {
        let (dir, v) = vault();
        let datei = serde_json::json!({"an": true, "quellen": [
            {"name": "gut", "adresse": "https://a.example/f", "thema": "T"},
            {"name": "http", "adresse": "http://a.example/f", "thema": "T"},
            {"adresse": "https://a.example/f2"},
            "text",
        ]});
        std::fs::write(dir.path().join(DATEI), datei.to_string()).unwrap();
        assert_eq!(faellig(&v, jetzt()).len(), 1);
    }

    #[test]
    fn an_empty_list_stays_empty() {
        let (_d, v, q) = mit_quelle();
        quelle_entfernen(&v, &q.adresse).unwrap();
        assert_eq!(stand(&v, jetzt()).quellen, []);
        assert_eq!(faellig(&v, jetzt()), []);
    }

    #[test]
    fn a_topic_keeps_its_spelling_and_a_new_one_is_on() {
        let (_d, v, _q) = mit_quelle();
        quelle_hinzufuegen(&v, "B", "https://b.example/f", "PHYSIK").unwrap();
        quelle_hinzufuegen(&v, "C", "https://c.example/f", "Neu").unwrap();
        let themen = stand(&v, jetzt()).themen;
        assert_eq!(
            themen,
            [
                NachrichtenThema {
                    name: "Physik".into(),
                    an: true
                },
                NachrichtenThema {
                    name: "Neu".into(),
                    an: true
                }
            ]
        );
    }

    #[test]
    fn a_feed_is_fetched_every_few_hours_only() {
        let (_d, v, q) = mit_quelle();
        merken(&v, &q, jetzt(), Some(FEED.as_bytes())).unwrap();
        assert_eq!(faellig(&v, um("2026-11-02T12:59:00+01:00")), []);
        assert_eq!(faellig(&v, um("2026-11-02T13:01:00+01:00")).len(), 1);
    }

    #[test]
    fn the_line_shows_the_newest_with_the_reason_from_the_brain() {
        let (_d, v, q) = mit_quelle();
        objekte::create(&v, Typ::Knoten, "Supraleitung", None).unwrap();
        merken(&v, &q, jetzt(), Some(FEED.as_bytes())).unwrap();
        let m = stand(&v, jetzt()).meldungen;
        assert_eq!(m.len(), 2);
        assert_eq!(m[0].titel, "Supraleiter bei hohem Druck");
        assert_eq!(m[0].grund, "passt zu Supraleitung");
        assert_eq!(m[1].grund, "Testfeed");
    }

    #[test]
    fn at_most_three_lines() {
        let (_d, v, q) = mit_quelle();
        let items: String = (0..9)
            .map(|i| {
                format!("<item><title>Titel {i}a</title><link>https://a.example/{i}</link></item>")
            })
            .collect();
        let xml = format!("<rss><channel>{items}</channel></rss>");
        merken(&v, &q, jetzt(), Some(xml.as_bytes())).unwrap();
        assert_eq!(stand(&v, jetzt()).meldungen.len(), AUF_HEUTE);
    }

    #[test]
    fn a_topic_switched_off_hides_its_lines_and_stops_its_calls() {
        let (_d, v, q) = mit_quelle();
        merken(&v, &q, jetzt(), Some(FEED.as_bytes())).unwrap();
        thema_setzen(&v, "Physik", false).unwrap();
        let spaeter = um("2026-11-03T09:00:00+01:00");
        assert_eq!(faellig(&v, spaeter), []);
        assert_eq!(stand(&v, jetzt()).meldungen, []);
        thema_setzen(&v, "Physik", true).unwrap();
        assert_eq!(stand(&v, jetzt()).meldungen.len(), 2);
        assert_eq!(faellig(&v, spaeter).len(), 1);
    }

    #[test]
    fn a_failed_call_keeps_the_last_entries_and_waits_before_the_next_try() {
        let (_d, v, q) = mit_quelle();
        merken(&v, &q, jetzt(), Some(FEED.as_bytes())).unwrap();
        let morgen = um("2026-11-03T09:00:00+01:00");
        for kaputt in [
            None,
            Some(b"<html>Bitte anmelden</html>".as_slice()),
            Some(b"<rss".as_slice()),
        ] {
            merken(&v, &q, morgen, kaputt).unwrap();
            let s = stand(&v, morgen);
            assert_eq!(s.meldungen.len(), 2);
            assert!(s.quellen[0].hakt);
        }
        assert_eq!(faellig(&v, um("2026-11-03T09:29:00+01:00")), []);
        assert_eq!(faellig(&v, um("2026-11-03T09:31:00+01:00")).len(), 1);
        merken(&v, &q, morgen, Some(FEED.as_bytes())).unwrap();
        assert!(!stand(&v, morgen).quellen[0].hakt);
    }

    #[test]
    fn an_answer_over_the_limit_is_no_answer() {
        let (_d, v, q) = mit_quelle();
        let riesig = format!("<rss>{}</rss>", " ".repeat(MAX_ANTWORT_BYTES));
        merken(&v, &q, jetzt(), Some(riesig.as_bytes())).unwrap();
        assert!(stand(&v, jetzt()).quellen[0].hakt);
    }

    #[test]
    fn switching_off_removes_the_entries_and_a_late_answer_changes_nothing() {
        let (_d, v, q) = mit_quelle();
        merken(&v, &q, jetzt(), Some(FEED.as_bytes())).unwrap();
        assert!(stand_pfad(&v).exists());
        an_setzen(&v, false).unwrap();
        assert!(!stand_pfad(&v).exists());
        assert_eq!(stand(&v, jetzt()).meldungen, []);
        assert_eq!(faellig(&v, jetzt()), []);
        merken(&v, &q, jetzt(), Some(FEED.as_bytes())).unwrap();
        assert!(
            !stand_pfad(&v).exists(),
            "the answer came after switching off"
        );
    }

    #[test]
    fn removing_a_source_removes_what_came_from_it() {
        let (_d, v, q) = mit_quelle();
        merken(&v, &q, jetzt(), Some(FEED.as_bytes())).unwrap();
        quelle_entfernen(&v, &q.adresse).unwrap();
        assert_eq!(stand(&v, jetzt()).meldungen, []);
        assert!(!link_bekannt(&v, "https://a.example/1"));
        merken(&v, &q, jetzt(), Some(FEED.as_bytes())).unwrap();
        assert_eq!(zwischenstand(&v).quellen.len(), 0, "a late answer");
    }

    #[test]
    fn the_answer_of_the_offer_stays() {
        let (_d, v) = vault();
        angebot_weg(&v).unwrap();
        let s = stand(&v, jetzt());
        assert!(s.angebot_weg && !s.an);
        assert_eq!(faellig(&v, jetzt()), [], "no thanks is no yes");

        let (_d, v) = vault();
        an_setzen(&v, true).unwrap();
        an_setzen(&v, false).unwrap();
        assert!(
            stand(&v, jetzt()).angebot_weg,
            "switched off by hand: no offer again"
        );
    }

    #[test]
    fn only_addresses_from_a_feed_open() {
        let (_d, v, q) = mit_quelle();
        merken(&v, &q, jetzt(), Some(FEED.as_bytes())).unwrap();
        assert!(link_bekannt(&v, "https://a.example/1"));
        assert!(!link_bekannt(&v, "https://b.example/"));
        assert!(!link_bekannt(&v, "file:///C:/Windows/notepad.exe"));
        an_setzen(&v, false).unwrap();
        assert!(!link_bekannt(&v, "https://a.example/1"));
    }

    #[test]
    fn the_cache_stays_local_and_the_settings_in_the_vault() {
        let (dir, v, q) = mit_quelle();
        merken(&v, &q, jetzt(), Some(FEED.as_bytes())).unwrap();
        assert!(dir.path().join(DATEI).exists());
        assert_eq!(stand_pfad(&v), dir.path().join(".lern").join(DATEI_STAND));
        assert!(std::fs::read_to_string(dir.path().join(".gitignore"))
            .unwrap()
            .contains(".lern/"));
    }

    #[test]
    fn a_broken_cache_is_empty() {
        let (_d, v, q) = mit_quelle();
        merken(&v, &q, jetzt(), Some(FEED.as_bytes())).unwrap();
        std::fs::write(stand_pfad(&v), "{kaputt").unwrap();
        assert_eq!(stand(&v, jetzt()).meldungen, []);
        assert_eq!(faellig(&v, jetzt()).len(), 1);
    }

    #[test]
    fn concurrent_merken_calls_keep_both_sources() {
        let (dir, v, q1) = mit_quelle();
        quelle_hinzufuegen(&v, "B", "https://b.example/rss", "Physik").unwrap();
        let q2 = Quelle {
            name: "B".into(),
            adresse: "https://b.example/rss".into(),
            thema: "Physik".into(),
        };
        let feed_b = r#"<rss><channel><item>
            <title>Zweite Meldung</title>
            <link>https://b.example/2</link>
            <pubDate>Tue, 28 Apr 2026 09:00:00 GMT</pubDate>
        </item></channel></rss>"#;
        let root = dir.path().to_path_buf();
        let t1 = {
            let root = root.clone();
            let q1 = q1.clone();
            std::thread::spawn(move || {
                let v = Vault::open(&root).unwrap();
                merken(&v, &q1, jetzt(), Some(FEED.as_bytes())).unwrap();
            })
        };
        let t2 = std::thread::spawn(move || {
            let v = Vault::open(&root).unwrap();
            merken(&v, &q2, jetzt(), Some(feed_b.as_bytes())).unwrap();
        });
        t1.join().unwrap();
        t2.join().unwrap();
        assert!(link_bekannt(&v, "https://a.example/1"));
        assert!(link_bekannt(&v, "https://b.example/2"));
    }
}
