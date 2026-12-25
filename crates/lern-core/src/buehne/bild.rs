//! A picture of the stage (BUEHNE-8): `lern-mcp` asks, the app draws what the learner sees (the
//! drawing of an applet or a PDF page) as PNG, and the tool hands it to the model. The request is
//! a line in the command log that is no [`Befehl`], so the stage, its history and older apps pass
//! over it. The picture lies in `.lern/buehne-bild/` only until the tool has taken it.

use std::path::PathBuf;
use std::time::Duration;

use serde::Serialize;
use serde_json::Value;

use super::{abgelehnt, befehle_ordner, Befehl, Spalte, Zustand, BEFEHLE_GERAET};
use crate::atomic::write_atomic;
use crate::error::{io, Result};
use crate::vault::LOCAL_DIR;
use crate::{log, steuerung, Id, Vault};

/// Long edge of the picture: what Claude takes without scaling it down.
pub const KANTE: u32 = 1568;
/// A PNG of 1568 × 1568 pixels stays far below this.
pub const MAX_BYTES: usize = 8 * 1024 * 1024;
const ART: &str = "bild";
const ORDNER: &str = "buehne-bild";
/// A picture nobody took (the tool gave up waiting) goes with a later request.
const LIEGEN: Duration = Duration::from_secs(60);
#[cfg(test)]
const PNG: &[u8] = b"\x89PNG\r\n\x1a\n";

fn datei(vault: &Vault, anfrage: &str) -> Result<PathBuf> {
    // Only an ID names the file, so no path can come in through it.
    let id: Id = anfrage
        .trim()
        .parse()
        .map_err(|_| abgelehnt("Keine gültige Bildanfrage."))?;
    Ok(vault
        .root()
        .join(LOCAL_DIR)
        .join(ORDNER)
        .join(format!("{id}.png")))
}

/// A picture request as the app gets it: its ID and the side to draw (BUEHNE-10, `None`: right).
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Anfrage {
    pub id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub spalte: Option<Spalte>,
}

/// Appends a request for `spalte` and returns its ID. Clears pictures nobody took.
pub fn anfragen(vault: &Vault, spalte: Option<Spalte>) -> Result<String> {
    let ordner = vault.root().join(LOCAL_DIR).join(ORDNER);
    for e in std::fs::read_dir(ordner).into_iter().flatten().flatten() {
        let alt = e
            .metadata()
            .and_then(|m| m.modified())
            .is_ok_and(|t| t.elapsed().is_ok_and(|d| d > LIEGEN));
        if alt {
            let _ = crate::atomic::remove_file(&e.path());
        }
    }
    let id = Id::new().to_string();
    let mut e = log::Event::new();
    e.insert("art".into(), ART.into());
    e.insert("id".into(), id.clone().into());
    if let Some(s) = spalte {
        e.insert("spalte".into(), serde_json::to_value(s)?);
    }
    log::append(&befehle_ordner(vault), BEFEHLE_GERAET, e)?;
    Ok(id)
}

/// Requests after the one with ID `nach`, oldest first; all without `nach` or when it is gone.
pub fn anfragen_nach(vault: &Vault, nach: Option<&str>) -> Result<Vec<Anfrage>> {
    let gelesen = log::read_shared(&befehle_ordner(vault))?;
    let events = &gelesen.events;
    let start = nach
        .and_then(|n| {
            events.iter().position(|e| {
                e.get("art").and_then(Value::as_str) == Some(ART)
                    && e.get("id").and_then(Value::as_str) == Some(n)
            })
        })
        .map_or(0, |i| i + 1);
    let alle: Vec<Anfrage> = events[start..]
        .iter()
        .filter(|e| e.get("art").and_then(Value::as_str) == Some(ART))
        .filter_map(|e| {
            Some(Anfrage {
                id: e.get("id")?.as_str()?.to_string(),
                // A side this version does not know draws the right one.
                spalte: e
                    .get("spalte")
                    .and_then(|s| serde_json::from_value(s.clone()).ok()),
            })
        })
        .collect();
    Ok(alle)
}

/// Width and height of a PNG within [`KANTE`] and [`MAX_BYTES`]; anything else is refused.
pub fn pruefe_png(png: &[u8]) -> Result<(u32, u32)> {
    let falsch = || abgelehnt("Das Bild ist kein PNG bis 1568 px und 8 MiB.");
    if png.len() > MAX_BYTES {
        return Err(falsch());
    }
    let Some((b, h)) = crate::bruecke::png_groesse(png) else {
        return Err(falsch());
    };
    if b == 0 || h == 0 || b.max(h) > KANTE {
        return Err(falsch());
    }
    Ok((b, h))
}

/// The app's answer to a request.
pub fn ablegen(vault: &Vault, anfrage: &str, png: &[u8]) -> Result<()> {
    pruefe_png(png)?;
    write_atomic(&datei(vault, anfrage)?, png)
}

/// The picture of a request once the app has put it there; taken means removed.
pub fn abholen(vault: &Vault, anfrage: &str) -> Result<Option<Vec<u8>>> {
    let pfad = datei(vault, anfrage)?;
    let png = match std::fs::read(&pfad) {
        Ok(p) => p,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(io(&pfad)(e)),
    };
    let _ = crate::atomic::remove_file(&pfad);
    pruefe_png(&png)?;
    Ok(Some(png))
}

/// What a picture of the stage would show, from the app's state (as [`super::zustand_frisch`]
/// gives it), named for the model. `spalte` `links` takes the left side if it shows something,
/// anything else the window on the right (or the one window). Refused when the app is not open,
/// shows nothing with a picture, or shows a lesson or PDF of an exam kept back.
pub fn motiv(vault: &Vault, z: Option<&Zustand>, spalte: Option<Spalte>) -> Result<String> {
    let z = z.ok_or_else(|| {
        abgelehnt("Die App ist auf diesem Rechner nicht offen oder hat sich seit 5 Minuten nicht gemeldet; ohne sie gibt es kein Bild.")
    })?;
    // The app draws the same side: left only while it shows something (`links.buehne`); a left
    // side with only a waiting command is not on screen.
    let (applet, buehne, pdf) = match (spalte, z.links.as_ref()) {
        (Some(Spalte::Links), Some(l)) if l.buehne.is_some() => (&l.applet, &l.buehne, &l.pdf),
        _ => (&z.applet, &z.buehne, &z.pdf),
    };
    let verdeckt = steuerung::zurueckgehaltene_pdfs(vault)?;
    let pdf_zu = pdf
        .as_ref()
        .is_some_and(|p| steuerung::pdf_verdeckt(&verdeckt, &p.datei))
        || matches!(buehne, Some(Befehl::Pdf { datei, .. }) if steuerung::pdf_verdeckt(&verdeckt, datei));
    let lektion_zu = match &z.lektion {
        Some(l) => match l.id.parse() {
            Ok(id) => steuerung::ist_zurueckgehalten(vault, id)?,
            Err(_) => true,
        },
        None => false,
    };
    if pdf_zu || lektion_zu {
        return Err(abgelehnt(
            "Auf der Bühne liegt etwas, das für die Probeprüfung zurückgehalten wird; davon gibt es kein Bild.",
        ));
    }
    match (applet, buehne, pdf) {
        (Some(a), _, _) => Ok(format!("Applet `{}`", a.key)),
        // The frame draws the page as the learner sees it (L2, 1. 12.).
        (None, Some(Befehl::Tafel { titel, .. }), _) => Ok(format!("Tafel „{titel}“ (sichtbarer Ausschnitt)")),
        (None, _, Some(p)) => Ok(format!("PDF „{}“, Seite {}", p.datei, p.seite)),
        _ => Err(abgelehnt(
            "Auf der Bühne liegt nichts mit Bild: Nur ein Applet, eine Tafel oder eine PDF-Seite gibt eins. `wo_bin_ich` sagt, was offen ist.",
        )),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::buehne::{befehle_nach, link, senden, AppletStand, LektionStelle, Links, PdfStelle};

    fn png(b: u32, h: u32) -> Vec<u8> {
        let mut p = PNG.to_vec();
        p.extend_from_slice(&[0, 0, 0, 13]);
        p.extend_from_slice(b"IHDR");
        p.extend_from_slice(&b.to_be_bytes());
        p.extend_from_slice(&h.to_be_bytes());
        p.extend_from_slice(&[8, 6, 0, 0, 0]);
        p
    }

    fn vault() -> (tempfile::TempDir, Vault) {
        let d = tempfile::tempdir().unwrap();
        let v = Vault::init(d.path()).unwrap();
        (d, v)
    }

    #[test]
    fn a_request_is_no_command_and_its_picture_is_taken_once() {
        let (_d, v) = vault();
        let erste = anfragen(&v, None).unwrap();
        senden(&v, &link("https://x.org", "X").unwrap(), None).unwrap();
        let zweite = anfragen(&v, Some(Spalte::Links)).unwrap();
        // The stage and its history pass over requests.
        assert_eq!(befehle_nach(&v, None).unwrap().len(), 1);
        let ids = |a: Vec<Anfrage>| a.into_iter().map(|a| a.id).collect::<Vec<_>>();
        assert_eq!(
            ids(anfragen_nach(&v, None).unwrap()),
            [erste.clone(), zweite.clone()]
        );
        assert_eq!(
            anfragen_nach(&v, Some(&erste)).unwrap(),
            [Anfrage {
                id: zweite.clone(),
                spalte: Some(Spalte::Links)
            }]
        );
        assert!(anfragen_nach(&v, Some(&zweite)).unwrap().is_empty());

        assert_eq!(abholen(&v, &zweite).unwrap(), None);
        ablegen(&v, &zweite, &png(1568, 900)).unwrap();
        assert_eq!(abholen(&v, &zweite).unwrap(), Some(png(1568, 900)));
        assert_eq!(abholen(&v, &zweite).unwrap(), None);
        assert!(ablegen(&v, "../../x", &png(10, 10)).is_err());
    }

    #[test]
    fn a_new_request_clears_pictures_nobody_took() {
        let (_d, v) = vault();
        let alt = anfragen(&v, None).unwrap();
        ablegen(&v, &alt, &png(10, 10)).unwrap();
        let frisch = anfragen(&v, None).unwrap();
        ablegen(&v, &frisch, &png(20, 20)).unwrap();
        let liegt = datei(&v, &alt).unwrap();
        let vorher = std::time::SystemTime::now() - LIEGEN - Duration::from_secs(1);
        std::fs::File::options()
            .write(true)
            .open(&liegt)
            .unwrap()
            .set_modified(vorher)
            .unwrap();
        anfragen(&v, None).unwrap();
        assert!(!liegt.exists());
        assert_eq!(abholen(&v, &frisch).unwrap(), Some(png(20, 20)));
    }

    #[test]
    fn clearing_and_taking_pictures_invalidates_datei_cache() {
        let (_d, v) = vault();
        let alt = anfragen(&v, None).unwrap();
        let alt_pfad = datei(&v, &alt).unwrap();
        ablegen(&v, &alt, &png(10, 10)).unwrap();
        let vorher = std::time::SystemTime::now() - LIEGEN - Duration::from_secs(1);
        std::fs::File::options()
            .write(true)
            .open(&alt_pfad)
            .unwrap()
            .set_modified(vorher)
            .unwrap();
        let _ = crate::datei_cache::lies_bytes_pfad(&alt_pfad).unwrap();
        assert!(crate::datei_cache::global_enthaelt(&alt_pfad));

        anfragen(&v, None).unwrap();
        assert!(!alt_pfad.exists());
        assert!(!crate::datei_cache::global_enthaelt(&alt_pfad));

        let frisch = anfragen(&v, None).unwrap();
        let frisch_pfad = datei(&v, &frisch).unwrap();
        ablegen(&v, &frisch, &png(20, 20)).unwrap();
        let _ = crate::datei_cache::lies_bytes_pfad(&frisch_pfad).unwrap();
        assert!(crate::datei_cache::global_enthaelt(&frisch_pfad));

        assert_eq!(abholen(&v, &frisch).unwrap(), Some(png(20, 20)));
        assert!(!frisch_pfad.exists());
        assert!(!crate::datei_cache::global_enthaelt(&frisch_pfad));
    }

    #[test]
    fn only_a_png_within_the_long_edge_counts() {
        assert_eq!(pruefe_png(&png(800, 1568)).unwrap(), (800, 1568));
        assert!(pruefe_png(&png(1569, 10)).is_err());
        assert!(pruefe_png(&png(0, 10)).is_err());
        assert!(pruefe_png(b"GIF89a").is_err());
        let mut gross = png(10, 10);
        gross.resize(MAX_BYTES + 1, 0);
        assert!(pruefe_png(&gross).is_err());
    }

    #[test]
    fn the_motive_comes_from_the_state_and_never_shows_what_is_kept_back() {
        let (d, v) = vault();
        assert!(motiv(&v, None, None)
            .unwrap_err()
            .to_string()
            .contains("nicht offen"));
        let leer = Zustand::default();
        assert!(motiv(&v, Some(&leer), None)
            .unwrap_err()
            .to_string()
            .contains("nichts mit Bild"));
        let pdf = Zustand {
            pdf: Some(PdfStelle {
                datei: "WiSe.pdf".into(),
                seite: 3,
                markierung: None,
            }),
            ..Default::default()
        };
        assert_eq!(
            motiv(&v, Some(&pdf), None).unwrap(),
            "PDF „WiSe.pdf“, Seite 3"
        );
        let applet = Zustand {
            applet: Some(AppletStand {
                key: "gauss".into(),
                preset: None,
                werte: Default::default(),
                messwerte: Default::default(),
                deltas: Vec::new(),
                t: None,
            }),
            ..pdf.clone()
        };
        assert_eq!(motiv(&v, Some(&applet), None).unwrap(), "Applet `gauss`");
        let tafel = Zustand {
            buehne: Some(Befehl::Tafel {
                tafel: Id::new().to_string(),
                titel: "Moden".into(),
            }),
            ..Default::default()
        };
        assert_eq!(
            motiv(&v, Some(&tafel), None).unwrap(),
            "Tafel „Moden“ (sichtbarer Ausschnitt)"
        );
        // Two sides (BUEHNE-10): `links` draws the left one, without it the right; with nothing
        // on the left the one window counts.
        let zwei = Zustand {
            links: Some(Links {
                buehne: Some(Befehl::Pdf {
                    datei: "WiSe.pdf".into(),
                    seite: 3,
                    markiere: None,
                }),
                pdf: pdf.pdf.clone(),
                ..Default::default()
            }),
            ..tafel.clone()
        };
        assert_eq!(
            motiv(&v, Some(&zwei), Some(Spalte::Links)).unwrap(),
            "PDF „WiSe.pdf“, Seite 3"
        );
        assert_eq!(
            motiv(&v, Some(&zwei), Some(Spalte::Rechts)).unwrap(),
            "Tafel „Moden“ (sichtbarer Ausschnitt)"
        );
        assert_eq!(
            motiv(&v, Some(&tafel), Some(Spalte::Links)).unwrap(),
            "Tafel „Moden“ (sichtbarer Ausschnitt)"
        );
        // Only a waiting command on the left: the left side is not on screen, the right one counts.
        let nur_wartend = Zustand {
            links: Some(Links {
                pdf: pdf.pdf.clone(),
                ..Default::default()
            }),
            ..tafel.clone()
        };
        assert_eq!(
            motiv(&v, Some(&nur_wartend), Some(Spalte::Links)).unwrap(),
            "Tafel „Moden“ (sichtbarer Ausschnitt)"
        );

        let (lektion, fach) = (Id::new(), Id::new());
        let ordner = d.path().join(format!("faecher/{fach}-optik"));
        std::fs::create_dir_all(ordner.join("pruefungen")).unwrap();
        std::fs::write(
            ordner.join("fach.md"),
            format!("---\nid: {fach}\ntyp: fach\nschema: 1\ntitel: Optik\n---\n"),
        )
        .unwrap();
        let pruefung = format!(
            "---\nid: {}\ntyp: pruefung\nschema: 1\ntitel: WiSe\nfach: {fach}\nart: pruefung\nunberuehrt: true\nlink: WiSe.pdf\nteilaufgaben:\n- nr: '1'\n  punkte: 4\n  lektionen: ['{lektion}']\n---\n",
            Id::new()
        );
        std::fs::write(ordner.join("pruefungen/p.md"), pruefung).unwrap();
        assert!(motiv(&v, Some(&applet), None)
            .unwrap_err()
            .to_string()
            .contains("zurückgehalten"));
        assert!(motiv(&v, Some(&zwei), Some(Spalte::Links))
            .unwrap_err()
            .to_string()
            .contains("zurückgehalten"));
        let in_lektion = Zustand {
            pdf: None,
            lektion: Some(LektionStelle {
                id: lektion.to_string(),
                schritt: None,
            }),
            ..applet
        };
        assert!(motiv(&v, Some(&in_lektion), None)
            .unwrap_err()
            .to_string()
            .contains("zurückgehalten"));
    }
}
