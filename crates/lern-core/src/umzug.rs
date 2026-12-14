use crate::atomic::write_atomic;
use crate::dateien::{self, Schalter};
use crate::objekte::{self, Typ};
use crate::{Error, Id, Result, Vault};
use std::collections::{BTreeSet, HashMap, HashSet};
use std::path::{Path, PathBuf};

/// Options for the migration command.
#[derive(Debug, Clone)]
pub struct UmzugOptionen {
    /// Target Datei-Vault path.
    pub nach: PathBuf,
    /// Explicit overrides mapping Fach ID to Cortex folder name.
    pub zuordnungen: HashMap<String, String>,
    /// If true, write files and logs. If false, dry run.
    pub wirklich: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum UmzugSchritt {
    Kopiert {
        quelle: String,
        ziel: String,
    },
    Identisch {
        quelle: String,
        ziel: String,
    },
    Kollision {
        quelle: String,
        ziel: String,
        grund: String,
    },
    Uebersprungen {
        objekt: String,
        grund: String,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct UmzugBericht {
    pub schritte: Vec<UmzugSchritt>,
}

impl UmzugBericht {
    /// Returns `(kopiert, identisch, kollisionen, uebersprungen)`.
    pub fn zaehlung(&self) -> (usize, usize, usize, usize) {
        let (mut kopiert, mut identisch, mut kollisionen, mut uebersprungen) = (0, 0, 0, 0);
        for s in &self.schritte {
            match s {
                UmzugSchritt::Kopiert { .. } => kopiert += 1,
                UmzugSchritt::Identisch { .. } => identisch += 1,
                UmzugSchritt::Kollision { .. } => kollisionen += 1,
                UmzugSchritt::Uebersprungen { .. } => uebersprungen += 1,
            }
        }
        (kopiert, identisch, kollisionen, uebersprungen)
    }

    pub fn zeilen(&self) -> Vec<String> {
        self.schritte
            .iter()
            .map(|s| match s {
                UmzugSchritt::Kopiert { quelle, ziel } => format!("{quelle} -> {ziel}"),
                UmzugSchritt::Identisch { quelle, ziel } => {
                    format!("{quelle} -> {ziel} (bereits vorhanden)")
                }
                UmzugSchritt::Kollision {
                    quelle: _,
                    ziel,
                    grund,
                } => format!("übersprungen: Kollision am Ziel {ziel} ({grund})"),
                UmzugSchritt::Uebersprungen { objekt, grund } => {
                    format!("übersprungen: {objekt} ({grund})")
                }
            })
            .collect()
    }

    pub fn zusammenfassung(&self, wirklich: bool) -> String {
        let (kopiert, identisch, kollisionen, uebersprungen) = self.zaehlung();
        let mut parts = vec![format!("{kopiert} kopiert")];
        if wirklich || identisch > 0 {
            parts.push(format!("{identisch} unverändert"));
        }
        if kollisionen > 0 {
            parts.push(format!("{kollisionen} Kollisionen"));
        }
        parts.push(format!("{uebersprungen} übersprungen"));
        let kopf = if wirklich {
            "Umzug"
        } else {
            "Umzug (Probelauf, nichts geschrieben)"
        };
        format!("{kopf}: {}.", parts.join(", "))
    }
}

#[derive(Debug, Clone)]
struct GeplanteDatei {
    quelle_rel: String,
    quelle_abs: PathBuf,
    ziel_rel: String,
    art: &'static str,
    cortex: Option<String>,
    objekt_id: Option<Id>,
}

/// Replaces `#` too because `dateien::verweis_ziel` splits link targets at `#` (section anchor).
fn titel_dateiname(doc: &crate::frontmatter::Document) -> Option<String> {
    doc.get_str("titel")
        .map(str::trim)
        .filter(|t| !t.is_empty())
        .map(|t| crate::bretter::whiteboards::dateiname(&t.replace('#', " ")))
}

fn md_dateiname(doc: &crate::frontmatter::Document, path: &Path) -> String {
    match titel_dateiname(doc) {
        Some(name) => format!("{name}.md"),
        None => path.file_name().unwrap().to_string_lossy().into_owned(),
    }
}

fn md_stamm(pfad: &str) -> &str {
    let name = pfad.rsplit('/').next().unwrap_or(pfad);
    name.strip_suffix(".md").unwrap_or(name)
}

/// Picks the first unused lowercase target by appending ` 2`, ` 3`, ... before `endung`.
fn eindeutiger_pfad(belegt: &mut HashSet<String>, basis: &str, endung: &str) -> String {
    let stamm = basis.strip_suffix(endung).unwrap_or(basis);
    let mut nr = 1usize;
    loop {
        let kandidat = if nr == 1 {
            basis.to_string()
        } else {
            format!("{stamm} {nr}{endung}")
        };
        if belegt.insert(kandidat.to_lowercase()) {
            return kandidat;
        }
        nr += 1;
    }
}

fn verweise_umschreiben(text: &str, ziele: &HashMap<Id, String>) -> String {
    let stellen = crate::notizen::link_stellen(text);
    if stellen.is_empty() || ziele.is_empty() {
        return text.to_string();
    }
    let mut out = String::with_capacity(text.len());
    let mut cursor = 0;
    for r in stellen {
        out.push_str(&text[cursor..r.start]);
        let inhalt = &text[r.clone()];
        if let Some(ziel) = crate::notizen::link_ziel(inhalt).and_then(|id| ziele.get(&id)) {
            let rest_ab = inhalt.find(['|', '#']).unwrap_or(inhalt.len());
            out.push_str(ziel);
            out.push_str(&inhalt[rest_ab..]);
        } else {
            out.push_str(inhalt);
        }
        cursor = r.end;
    }
    out.push_str(&text[cursor..]);
    out
}

fn rel_pfad(root: &Path, path: &Path) -> String {
    path.strip_prefix(root)
        .unwrap_or(path)
        .to_string_lossy()
        .replace('\\', "/")
}

/// Collects regular files below `dir` without following symlinks; symlinks are skipped and reported.
fn sammle_dateien(dir: &Path, vault_root: &Path, schritte: &mut Vec<UmzugSchritt>) -> Vec<PathBuf> {
    let mut files = Vec::new();
    let mut stack = vec![dir.to_path_buf()];
    while let Some(d) = stack.pop() {
        let Ok(entries) = std::fs::read_dir(d) else {
            continue;
        };
        for entry in entries.flatten() {
            let Ok(ft) = entry.file_type() else {
                continue;
            };
            let p = entry.path();
            if ft.is_symlink() {
                schritte.push(UmzugSchritt::Uebersprungen {
                    objekt: rel_pfad(vault_root, &p),
                    grund: "Symlink wird nicht verfolgt".to_string(),
                });
            } else if ft.is_dir() {
                stack.push(p);
            } else if ft.is_file() {
                files.push(p);
            }
        }
    }
    files.sort();
    files
}

fn extrahiere_bilder(text: &str) -> BTreeSet<String> {
    let mut out = BTreeSet::new();
    let mut zaun: Option<&str> = None;
    for zeile in text.lines() {
        let t = zeile.trim_start();
        if let Some(z) = zaun {
            if t.starts_with(z) {
                zaun = None;
            }
            continue;
        }
        if let Some(z) = ["```", "~~~"].into_iter().find(|z| t.starts_with(z)) {
            zaun = Some(z);
            continue;
        }
        if let Some(rest) = zeile.trim().strip_prefix(":::bild") {
            if rest.is_empty() || rest.starts_with(char::is_whitespace) {
                if let Some(pfad) = rest.split_whitespace().next() {
                    out.insert(pfad.to_string());
                }
            }
        }
        for ziel in crate::lektion::anhang::markdown_bilder(zeile) {
            out.insert(ziel.to_string());
        }
    }
    out
}

/// The Cortexe whose name is the title of `fach` or its folder name without the ID, compared
/// folded. Exactly one is its Cortex; with none or two the Fach has none (no guessing).
pub(crate) fn cortexe_des_fachs<'a>(
    fach: &objekte::Objekt,
    cortexe: impl IntoIterator<Item = &'a String>,
) -> Vec<&'a String> {
    let fach_titel = fach.doc.get_str("titel").unwrap_or_default();
    let fach_slug = fach
        .path
        .parent()
        .and_then(|p| p.file_name())
        .map(|n| n.to_string_lossy().into_owned())
        .map(|s| {
            if s.len() > 27 && s.as_bytes()[26] == b'-' {
                s[27..].to_string()
            } else {
                s
            }
        })
        .unwrap_or_else(|| crate::slug::slug(fach_titel));
    let titel_norm = dateien::gefaltet(fach_titel);
    let slug_norm = dateien::gefaltet(&fach_slug);
    cortexe
        .into_iter()
        .filter(|c| {
            let c_norm = dateien::gefaltet(c);
            c_norm == titel_norm || c_norm == slug_norm
        })
        .collect()
}

pub fn umzug(vault: &Vault, optionen: &UmzugOptionen) -> Result<UmzugBericht> {
    let ziel_pfad = &optionen.nach;
    if !ziel_pfad.is_dir() {
        return Err(Error::Rejected(format!(
            "Ziel-Pfad '{}' ist kein Ordner oder existiert nicht",
            ziel_pfad.display()
        )));
    }
    let ziel_pfad = std::fs::canonicalize(ziel_pfad).map_err(|e| Error::Io {
        path: ziel_pfad.clone(),
        source: e,
    })?;

    let ziel_id = if optionen.wirklich {
        Some(dateien::einrichten(vault, &ziel_pfad)?.id)
    } else {
        let datei = ziel_pfad.join(dateien::ERKENNUNG);
        std::fs::read_to_string(&datei)
            .ok()
            .and_then(|t| serde_json::from_str::<serde_json::Value>(&t).ok())
            .and_then(|v| v["id"].as_str().and_then(|s| s.parse::<Id>().ok()))
    };

    // Discover cortices
    let mut cortexe: HashSet<String> = HashSet::new();
    if let Some(id) = ziel_id {
        if let Ok(c) = dateien::cortexe(vault, id) {
            cortexe.extend(c);
        }
    }
    if let Ok(entries) = std::fs::read_dir(&ziel_pfad) {
        for entry in entries.flatten() {
            if entry.file_type().is_ok_and(|ft| ft.is_dir()) {
                let name = entry.file_name().to_string_lossy().into_owned();
                if !name.starts_with('.')
                    && (dateien::ist_cortex_ordner(&entry.path())
                        || optionen
                            .zuordnungen
                            .values()
                            .any(|z| dateien::gefaltet(z) == dateien::gefaltet(&name)))
                {
                    cortexe.insert(name);
                }
            }
        }
    }

    let mut schritte = Vec::new();
    let mut fach_zu_cortex = HashMap::new();

    // Map Fächer
    let (faecher, _) = objekte::list(vault, Typ::Fach)?;
    for fach in &faecher {
        let Some(fach_id) = fach.doc.id() else {
            continue;
        };
        let fach_titel = fach.doc.get_str("titel").unwrap_or_default();
        let fach_id_str = fach_id.to_string();

        if let Some(zugeordnet) = optionen.zuordnungen.get(&fach_id_str) {
            let matched = cortexe.iter().find(|c| {
                *c == zugeordnet || dateien::gefaltet(c) == dateien::gefaltet(zugeordnet)
            });
            if let Some(cortex_name) = matched {
                fach_zu_cortex.insert(fach_id, cortex_name.clone());
            } else {
                schritte.push(UmzugSchritt::Uebersprungen {
                    objekt: format!("Fach {fach_titel} ({fach_id_str})"),
                    grund: format!("zugeordneter Cortex '{zugeordnet}' existiert nicht"),
                });
            }
        } else {
            let candidates = cortexe_des_fachs(fach, &cortexe);
            if candidates.len() == 1 {
                fach_zu_cortex.insert(fach_id, candidates[0].clone());
            } else {
                let grund = if candidates.is_empty() {
                    "hat keinen passenden Cortex"
                } else {
                    "mehrere passende Cortexe"
                };
                schritte.push(UmzugSchritt::Uebersprungen {
                    objekt: format!("Fach {fach_titel} ({fach_id_str})"),
                    grund: grund.to_string(),
                });
            }
        }
    }

    // Thema -> Fach map
    let (themen, _) = objekte::list(vault, Typ::Thema)?;
    let thema_zu_fach: HashMap<Id, Id> = themen
        .iter()
        .filter_map(|t| {
            let tid = t.doc.id()?;
            let fid = t.doc.get_str("fach")?.parse::<Id>().ok()?;
            Some((tid, fid))
        })
        .collect();

    // Applet key -> Fächer (derived via applets_liste, matching the format)
    let mut applet_faecher: HashMap<String, Vec<Id>> = HashMap::new();
    for fach in &faecher {
        let Some(fid) = fach.doc.id() else {
            continue;
        };
        if let Some(liste) = crate::applets::applets_liste(vault, &fid.to_string())? {
            for a in liste {
                applet_faecher.entry(a.key).or_default().push(fid);
            }
        }
    }

    let mut geplante_dateien: Vec<GeplanteDatei> = Vec::new();

    // A. Lektionen
    let (lektionen, _) = objekte::list_mit_archiv(vault, Typ::Lektion)?;
    for lektion in lektionen {
        let Some(fid) = lektion
            .doc
            .get_str("fach")
            .and_then(|f| f.parse::<Id>().ok())
        else {
            continue;
        };
        let Some(cortex) = fach_zu_cortex.get(&fid) else {
            continue;
        };
        let dateiname = md_dateiname(&lektion.doc, &lektion.path);
        geplante_dateien.push(GeplanteDatei {
            quelle_rel: rel_pfad(vault.root(), &lektion.path),
            ziel_rel: format!("{cortex}/Lektionen/{dateiname}"),
            quelle_abs: lektion.path,
            art: "lektion",
            cortex: Some(cortex.clone()),
            objekt_id: lektion.doc.id(),
        });
    }

    // B. Applets und Tafeln
    let mut belegte_tafel_ordner: HashSet<String> = HashSet::new();
    for (ordner, label) in [("applets", "Applet"), ("tafeln", "Tafel")] {
        let Ok(entries) = std::fs::read_dir(vault.root().join(ordner)) else {
            continue;
        };
        let mut items: Vec<_> = entries.flatten().collect();
        items.sort_by_key(|e| e.file_name());
        for entry in items {
            let name = entry.file_name().to_string_lossy().into_owned();
            if name.starts_with('.') {
                continue;
            }
            let Ok(ft) = entry.file_type() else {
                continue;
            };
            if ft.is_symlink() {
                schritte.push(UmzugSchritt::Uebersprungen {
                    objekt: format!("{label} {name}"),
                    grund: "Symlink wird nicht verfolgt".to_string(),
                });
                continue;
            }
            if !ft.is_dir() {
                continue;
            }
            let dir = entry.path();
            let mut tafel_titel: Option<String> = None;
            let fach_res: std::result::Result<Id, &'static str> = if ordner == "applets" {
                match applet_faecher.get(&name).map(Vec::as_slice) {
                    Some([fid]) => Ok(*fid),
                    Some(_) => Err("mehrere Fächer"),
                    None => Err("kein Fach"),
                }
            } else {
                let tafel_md = dir.join("tafel.md");
                let doc = std::fs::symlink_metadata(&tafel_md)
                    .is_ok_and(|m| m.is_file())
                    .then(|| crate::frontmatter::read(&tafel_md).ok())
                    .flatten();
                tafel_titel = doc.as_ref().and_then(titel_dateiname);
                doc.and_then(|d| d.get_str("thema").and_then(|t| t.trim().parse::<Id>().ok()))
                    .and_then(|tid| thema_zu_fach.get(&tid).copied())
                    .ok_or("kein Fach")
            };
            match fach_res {
                Ok(fid) => {
                    if let Some(cortex) = fach_zu_cortex.get(&fid) {
                        let ziel_ordner = if ordner == "applets" {
                            let pfad = format!("{cortex}/Applets/{name}");
                            belegte_tafel_ordner.insert(pfad.to_lowercase());
                            pfad
                        } else {
                            let basis_name = tafel_titel.as_deref().unwrap_or(&name);
                            eindeutiger_pfad(
                                &mut belegte_tafel_ordner,
                                &format!("{cortex}/Applets/{basis_name}"),
                                "",
                            )
                        };
                        for file in sammle_dateien(&dir, vault.root(), &mut schritte) {
                            let rel_sub = rel_pfad(&dir, &file);
                            geplante_dateien.push(GeplanteDatei {
                                quelle_rel: rel_pfad(vault.root(), &file),
                                quelle_abs: file,
                                ziel_rel: format!("{ziel_ordner}/{rel_sub}"),
                                art: "applet",
                                cortex: Some(cortex.clone()),
                                objekt_id: None,
                            });
                        }
                    } else {
                        schritte.push(UmzugSchritt::Uebersprungen {
                            objekt: format!("{label} {name}"),
                            grund: "Fach hat keinen passenden Cortex".to_string(),
                        });
                    }
                }
                Err(grund) => schritte.push(UmzugSchritt::Uebersprungen {
                    objekt: format!("{label} {name}"),
                    grund: grund.to_string(),
                }),
            }
        }
    }

    // C. Notizen
    let (notizen, _) = objekte::list(vault, Typ::Notiz)?;
    for notiz in notizen {
        let alter_dateiname = notiz
            .path
            .file_name()
            .unwrap()
            .to_string_lossy()
            .into_owned();
        let dateiname = md_dateiname(&notiz.doc, &notiz.path);
        let fid = notiz
            .doc
            .get_str("fach")
            .and_then(|f| f.parse::<Id>().ok())
            .or_else(|| {
                notiz
                    .doc
                    .meta
                    .get("themen")
                    .and_then(serde_yaml::Value::as_sequence)
                    .and_then(|seq| seq.first())
                    .and_then(serde_yaml::Value::as_str)
                    .and_then(|s| s.parse::<Id>().ok())
                    .and_then(|tid| thema_zu_fach.get(&tid).copied())
            });
        let quelle_rel = rel_pfad(vault.root(), &notiz.path);
        if let Some(f) = fid {
            if let Some(cortex) = fach_zu_cortex.get(&f) {
                geplante_dateien.push(GeplanteDatei {
                    quelle_rel,
                    quelle_abs: notiz.path,
                    ziel_rel: format!("{cortex}/{dateiname}"),
                    art: "notiz",
                    cortex: Some(cortex.clone()),
                    objekt_id: notiz.doc.id(),
                });
            } else {
                schritte.push(UmzugSchritt::Uebersprungen {
                    objekt: format!("Notiz {alter_dateiname}"),
                    grund: "Fach hat keinen passenden Cortex".to_string(),
                });
            }
        } else {
            let notizen_dir = vault.root().join("notizen");
            let sub_dir = notiz
                .path
                .strip_prefix(&notizen_dir)
                .ok()
                .and_then(|p| p.parent())
                .filter(|p| !p.as_os_str().is_empty())
                .map(|p| p.to_string_lossy().replace('\\', "/"));
            let ziel_rel = match sub_dir {
                Some(sub) => format!("Notizen/{sub}/{dateiname}"),
                None => format!("Notizen/{dateiname}"),
            };
            geplante_dateien.push(GeplanteDatei {
                quelle_rel,
                quelle_abs: notiz.path,
                ziel_rel,
                art: "notiz",
                cortex: None,
                objekt_id: notiz.doc.id(),
            });
        }
    }

    // Resolve duplicate target names within this run (sorted by source path) and build link map.
    let mut md_indizes: Vec<usize> = geplante_dateien
        .iter()
        .enumerate()
        .filter(|(_, d)| d.art == "lektion" || d.art == "notiz")
        .map(|(i, _)| i)
        .collect();
    md_indizes.sort_by(|&a, &b| {
        geplante_dateien[a]
            .quelle_rel
            .cmp(&geplante_dateien[b].quelle_rel)
    });
    let mut belegte_md = HashSet::new();
    for i in md_indizes {
        geplante_dateien[i].ziel_rel =
            eindeutiger_pfad(&mut belegte_md, &geplante_dateien[i].ziel_rel, ".md");
    }

    let mut stamm_anzahl: HashMap<String, usize> = HashMap::new();
    for d in &geplante_dateien {
        if d.art == "lektion" || d.art == "notiz" {
            *stamm_anzahl
                .entry(md_stamm(&d.ziel_rel).to_lowercase())
                .or_default() += 1;
        }
    }
    let umgezogene_ziele: HashMap<Id, String> = geplante_dateien
        .iter()
        .filter_map(|d| {
            let id = d.objekt_id?;
            let stamm = md_stamm(&d.ziel_rel);
            let ziel = if stamm_anzahl
                .get(&stamm.to_lowercase())
                .copied()
                .unwrap_or(0)
                > 1
            {
                d.ziel_rel
                    .strip_suffix(".md")
                    .unwrap_or(&d.ziel_rel)
                    .to_string()
            } else {
                stamm.to_string()
            };
            Some((id, ziel))
        })
        .collect();

    // D. Referenced Images
    let mut bild_pfade = BTreeSet::new();
    for datei in &geplante_dateien {
        if datei.art == "notiz" || datei.art == "lektion" {
            if let Ok(text) = std::fs::read_to_string(&datei.quelle_abs) {
                bild_pfade.extend(extrahiere_bilder(&text));
            }
        }
    }
    for bild_rel in bild_pfade {
        match crate::lektion::anhang::datei(vault.root(), &bild_rel) {
            Ok((quelle_abs, _)) => {
                geplante_dateien.push(GeplanteDatei {
                    quelle_rel: bild_rel.clone(),
                    quelle_abs,
                    ziel_rel: bild_rel,
                    art: "sonstiges",
                    cortex: None,
                    objekt_id: None,
                });
            }
            Err(e) => {
                schritte.push(UmzugSchritt::Uebersprungen {
                    objekt: format!("Bild {bild_rel}"),
                    grund: e.to_string(),
                });
            }
        }
    }

    // Execute transfers / dry-run checks
    let mut eingetroffene: Vec<GeplanteDatei> = Vec::new();
    for datei in geplante_dateien {
        let ziel_abs = ziel_pfad.join(&datei.ziel_rel);
        let quelle_bytes = match std::fs::read(&datei.quelle_abs) {
            Ok(bytes) if datei.art == "notiz" || datei.art == "lektion" => {
                let Ok(raw) = String::from_utf8(bytes) else {
                    schritte.push(UmzugSchritt::Uebersprungen {
                        objekt: datei.quelle_rel,
                        grund: "Quelle ist kein gültiges UTF-8".to_string(),
                    });
                    continue;
                };
                let body = crate::frontmatter::parse(&raw)
                    .map(|d| d.body)
                    .unwrap_or_else(|_| raw.clone());
                let kopf = raw.strip_suffix(&body).unwrap_or("");
                let umgeschrieben = verweise_umschreiben(&body, &umgezogene_ziele);
                if datei.art == "notiz" {
                    umgeschrieben.into_bytes()
                } else {
                    format!("{kopf}{umgeschrieben}").into_bytes()
                }
            }
            Ok(bytes) => bytes,
            Err(e) => {
                schritte.push(UmzugSchritt::Uebersprungen {
                    objekt: datei.quelle_rel,
                    grund: format!("Quelle konnte nicht gelesen werden: {e}"),
                });
                continue;
            }
        };

        if let Ok(meta) = std::fs::symlink_metadata(&ziel_abs) {
            if meta.file_type().is_symlink() {
                schritte.push(UmzugSchritt::Kollision {
                    quelle: datei.quelle_rel,
                    ziel: datei.ziel_rel,
                    grund: "Ziel ist ein Symlink".to_string(),
                });
            } else if std::fs::read(&ziel_abs).ok().as_deref() == Some(&quelle_bytes) {
                eingetroffene.push(datei.clone());
                schritte.push(UmzugSchritt::Identisch {
                    quelle: datei.quelle_rel,
                    ziel: datei.ziel_rel,
                });
            } else {
                schritte.push(UmzugSchritt::Kollision {
                    quelle: datei.quelle_rel,
                    ziel: datei.ziel_rel,
                    grund: "unterschiedlicher Inhalt am Ziel".to_string(),
                });
            }
        } else {
            if optionen.wirklich {
                if let Some(parent) = ziel_abs.parent() {
                    std::fs::create_dir_all(parent).map_err(|e| Error::Io {
                        path: parent.to_path_buf(),
                        source: e,
                    })?;
                }
                write_atomic(&ziel_abs, &quelle_bytes)?;
                eingetroffene.push(datei.clone());
            }
            schritte.push(UmzugSchritt::Kopiert {
                quelle: datei.quelle_rel,
                ziel: datei.ziel_rel,
            });
        }
    }

    // Gedächtnis registration in wirklich mode (also completes classification for identical files)
    if optionen.wirklich {
        if let Some(vid) = ziel_id {
            let aktive_cortexe: HashSet<String> = dateien::cortexe(vault, vid)
                .unwrap_or_default()
                .into_iter()
                .collect();
            let ziel_cortexe: HashSet<&String> = eingetroffene
                .iter()
                .filter_map(|d| d.cortex.as_ref())
                .collect();
            for cortex in ziel_cortexe {
                if !aktive_cortexe.contains(cortex) {
                    dateien::schalter_setzen(vault, vid, cortex, Schalter::Cortex, true)?;
                }
            }

            dateien::einlesen(vault, vid)?;

            let datei_nach_pfad: HashMap<String, dateien::Datei> = dateien::dateien(vault, vid)?
                .into_iter()
                .map(|d| (d.pfad.clone(), d))
                .collect();

            for datei in &eingetroffene {
                if let Some(d) = datei_nach_pfad.get(&datei.ziel_rel) {
                    if d.art.is_none() {
                        dateien::einordnen(
                            vault,
                            vid,
                            d.kennung,
                            datei.art,
                            datei.cortex.as_deref(),
                        )?;
                    }
                }
            }
        }
    }

    Ok(UmzugBericht { schritte })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::objekte::{self, Typ};
    use std::collections::BTreeMap;
    use std::fs;

    struct TestSetup {
        _source_dir: tempfile::TempDir,
        source_vault: Vault,
        _target_dir: tempfile::TempDir,
        target_vault_dir: PathBuf,
        fach_1_id: Id,
        fach_2_id: Id,
        _fach_3_id: Id,
        lesson_file: String,
        _lesson_2_file: String,
        applet_with_fach_key: String,
        _applet_without_fach_key: String,
        tafel_folder: String,
        _note_1_id: Id,
        _note_1_file: String,
        _note_2_rel: String,
        _note_3_id: Id,
        _note_3_file: String,
        image_rel: String,
        lesson_image_rel: String,
    }

    fn setup_test_vaults() -> TestSetup {
        let source_dir = tempfile::tempdir().unwrap();
        let source_root = source_dir.path().join("vault");
        fs::create_dir_all(&source_root).unwrap();
        let source_vault = Vault::init(&source_root).unwrap();
        source_vault.set_device("test-device").unwrap();

        // 3 Fächer:
        // Fach 1: "Mechanik" -> matches Cortex "Mechanik" by name
        let f1 = objekte::create(&source_vault, Typ::Fach, "Mechanik", None).unwrap();
        let fach_1_id = f1.id().unwrap();

        // Fach 2: "Elektrodynamik" -> matches Cortex "Theo-2" only via --zuordnung
        let f2 = objekte::create(&source_vault, Typ::Fach, "Elektrodynamik", None).unwrap();
        let fach_2_id = f2.id().unwrap();

        // Fach 3: "Quantenmechanik" -> unmatched, must be skipped
        let f3 = objekte::create(&source_vault, Typ::Fach, "Quantenmechanik", None).unwrap();
        let fach_3_id = f3.id().unwrap();

        // Thema in Fach 1 tying Applet "pendel" and Tafel to Fach 1
        let thema_1 =
            objekte::create(&source_vault, Typ::Thema, "Schwingungen", Some(fach_1_id)).unwrap();
        let thema_1_id = thema_1.id().unwrap();
        let thema_text = fs::read_to_string(&thema_1.path).unwrap();
        fs::write(
            &thema_1.path,
            thema_text.replace(
                &format!("fach: {fach_1_id}\n"),
                &format!("fach: {fach_1_id}\napplet: pendel\n"),
            ),
        )
        .unwrap();

        // Images in anhang/
        let image_rel = "anhang/mechanik/pendel.svg".to_string();
        let image_abs = source_vault.root().join(&image_rel);
        fs::create_dir_all(image_abs.parent().unwrap()).unwrap();
        fs::write(&image_abs, "<svg>pendel</svg>").unwrap();

        let lesson_image_rel = "anhang/mechanik/skizze.svg".to_string();
        fs::write(
            source_vault.root().join(&lesson_image_rel),
            "<svg>skizze</svg>",
        )
        .unwrap();

        // Lektion 1 in Fach 1 (with :::bild)
        let lektion =
            objekte::create(&source_vault, Typ::Lektion, "Federpendel", Some(fach_1_id)).unwrap();
        let lesson_file = lektion
            .path
            .file_name()
            .unwrap()
            .to_string_lossy()
            .into_owned();
        let l1_text = fs::read_to_string(&lektion.path).unwrap();
        fs::write(
            &lektion.path,
            format!("{l1_text}\n:::bild {lesson_image_rel}\nSkizze\n:::\n"),
        )
        .unwrap();

        // Lektion 2 in Fach 2 (matched only via --zuordnung)
        let lektion_2 =
            objekte::create(&source_vault, Typ::Lektion, "Maxwell", Some(fach_2_id)).unwrap();
        let lesson_2_file = lektion_2
            .path
            .file_name()
            .unwrap()
            .to_string_lossy()
            .into_owned();

        // 1 Applet with Fach via Thema (no invented `fach` in meta.json)
        let applet_with_fach_key = "pendel".to_string();
        let applet_1_dir = source_vault
            .root()
            .join("applets")
            .join(&applet_with_fach_key);
        fs::create_dir_all(&applet_1_dir).unwrap();
        fs::write(
            applet_1_dir.join("meta.json"),
            serde_json::to_string_pretty(&serde_json::json!({
                "key": "pendel",
                "titel": "Pendelsimulation",
                "version": 1,
            }))
            .unwrap(),
        )
        .unwrap();
        fs::write(applet_1_dir.join("applet.js"), "Kit.start({});").unwrap();

        // 1 Applet without Fach -> skipped
        let applet_without_fach_key = "frei".to_string();
        let applet_2_dir = source_vault
            .root()
            .join("applets")
            .join(&applet_without_fach_key);
        fs::create_dir_all(&applet_2_dir).unwrap();
        fs::write(
            applet_2_dir.join("meta.json"),
            serde_json::to_string_pretty(&serde_json::json!({
                "key": "frei",
                "titel": "Freies Applet",
                "version": 1,
            }))
            .unwrap(),
        )
        .unwrap();
        fs::write(applet_2_dir.join("applet.js"), "Kit.start({});").unwrap();

        // 1 Whiteboard / Tafel with thema (format uses `thema:`, not `fach:`)
        let tafel_id = Id::new();
        let tafel_folder = format!("{tafel_id}-wellen-tafel");
        let tafel_dir = source_vault.root().join("tafeln").join(&tafel_folder);
        fs::create_dir_all(&tafel_dir).unwrap();
        fs::write(
            tafel_dir.join("tafel.md"),
            format!(
                "---\nid: {tafel_id}\ntyp: tafel\nschema: 1\ntitel: Wellen\nthema: {thema_1_id}\nerstellt: '2026-11-14T10:00:00Z'\n---\n<h1>Wellen</h1>\n"
            ),
        )
        .unwrap();
        fs::write(tafel_dir.join("tafel.js"), "console.log('wellen');").unwrap();

        // 3 Notizen
        // Notiz 1: with Fach 1
        let n1 = objekte::create(&source_vault, Typ::Notiz, "Notiz 1", Some(fach_1_id)).unwrap();
        let note_1_id = n1.id().unwrap();
        let note_1_file = n1.path.file_name().unwrap().to_string_lossy().into_owned();

        // Notiz 2: without Fach, in a subfolder below notizen/
        let n2 = objekte::create(&source_vault, Typ::Notiz, "Notiz 2", None).unwrap();
        let note_2_name = n2.path.file_name().unwrap().to_string_lossy().into_owned();
        let note_2_sub = source_vault.root().join("notizen/ideen");
        fs::create_dir_all(&note_2_sub).unwrap();
        fs::rename(&n2.path, note_2_sub.join(&note_2_name)).unwrap();
        let note_2_rel = format!("ideen/{note_2_name}");

        // Notiz 3: with Fach 1, [[...]] linking to Notiz 1, and image reference
        let n3 = objekte::create(&source_vault, Typ::Notiz, "Notiz 3", Some(fach_1_id)).unwrap();
        let note_3_id = n3.id().unwrap();
        let note_3_file = n3.path.file_name().unwrap().to_string_lossy().into_owned();
        let note_3_content = format!(
            "---\nid: {note_3_id}\ntyp: notiz\nschema: 1\ntitel: Notiz 3\nfach: {fach_1_id}\n---\n# Notiz 3\n\nSiehe [[{note_1_id}|Notiz 1]] und [[{note_1_file}|Link 2]].\n\n![Pendelskizze]({image_rel})\n"
        );
        fs::write(&n3.path, note_3_content).unwrap();

        // Target Datei-Vault setup with 2 cortexe: "Mechanik" and "Theo-2"
        let target_dir = tempfile::tempdir().unwrap();
        let target_vault_dir = target_dir.path().join("vault");
        for cortex in &["Mechanik", "Theo-2"] {
            for sub in crate::dateien::CORTEX_ORDNER {
                fs::create_dir_all(target_vault_dir.join(cortex).join(sub)).unwrap();
            }
        }

        TestSetup {
            _source_dir: source_dir,
            source_vault,
            _target_dir: target_dir,
            target_vault_dir,
            fach_1_id,
            fach_2_id,
            _fach_3_id: fach_3_id,
            lesson_file,
            _lesson_2_file: lesson_2_file,
            applet_with_fach_key,
            _applet_without_fach_key: applet_without_fach_key,
            tafel_folder,
            _note_1_id: note_1_id,
            _note_1_file: note_1_file,
            _note_2_rel: note_2_rel,
            _note_3_id: note_3_id,
            _note_3_file: note_3_file,
            image_rel,
            lesson_image_rel,
        }
    }

    #[test]
    fn test_dry_run_writes_zero_files() {
        let setup = setup_test_vaults();
        let mut zuordnungen = HashMap::new();
        zuordnungen.insert(setup.fach_2_id.to_string(), "Theo-2".to_string());

        let source_before = vault_snapshot(setup.source_vault.root(), &[]);
        let opt = UmzugOptionen {
            nach: setup.target_vault_dir.clone(),
            zuordnungen,
            wirklich: false,
        };

        let bericht = umzug(&setup.source_vault, &opt).expect("umzug dry-run should succeed");
        let (kopiert, _, _, uebersprungen) = bericht.zaehlung();
        assert!(kopiert > 0, "should plan to copy items");
        assert!(
            uebersprungen >= 2,
            "unmatched fach and applet without subject should be skipped"
        );

        let target_files = vault_snapshot(&setup.target_vault_dir, &[]);
        assert!(
            target_files.is_empty(),
            "dry-run must write zero files in target, found: {:?}",
            target_files.keys().collect::<Vec<_>>()
        );

        let source_after = vault_snapshot(setup.source_vault.root(), &[]);
        assert_eq!(
            source_before, source_after,
            "dry-run must not modify source vault (including dateien/ and .lern/)"
        );

        let summary = bericht.zusammenfassung(false);
        assert!(summary.contains("Probelauf, nichts geschrieben"));
    }

    #[test]
    fn test_real_run_and_memory_registration() {
        let setup = setup_test_vaults();
        let mut zuordnungen = HashMap::new();
        zuordnungen.insert(setup.fach_2_id.to_string(), "Theo-2".to_string());

        let source_before = vault_snapshot(setup.source_vault.root(), &["dateien/", ".lern/"]);
        let opt = UmzugOptionen {
            nach: setup.target_vault_dir.clone(),
            zuordnungen,
            wirklich: true,
        };

        let bericht = umzug(&setup.source_vault, &opt).expect("umzug real run should succeed");
        assert!(bericht.zaehlung().0 > 0);

        // Verify all source originals unchanged (checksums)
        let source_after = vault_snapshot(setup.source_vault.root(), &["dateien/", ".lern/"]);
        assert_eq!(
            source_before, source_after,
            "originals in source vault must remain byte-for-byte unchanged"
        );

        // Check targets (title-based names for Lektionen, Tafeln, Notizen; key for Applets)
        assert!(setup
            .target_vault_dir
            .join("Mechanik/Lektionen/Federpendel.md")
            .is_file());
        let lesson_copied = fs::read_to_string(
            setup
                .target_vault_dir
                .join("Mechanik/Lektionen/Federpendel.md"),
        )
        .unwrap();
        assert!(
            lesson_copied.starts_with("---\n"),
            "Lektionen must keep frontmatter: {lesson_copied}"
        );
        assert!(setup
            .target_vault_dir
            .join("Theo-2/Lektionen/Maxwell.md")
            .is_file());
        assert!(setup
            .target_vault_dir
            .join("Mechanik/Applets")
            .join(&setup.applet_with_fach_key)
            .join("meta.json")
            .is_file());
        assert!(setup
            .target_vault_dir
            .join("Mechanik/Applets/Wellen/tafel.md")
            .is_file());
        assert!(setup.target_vault_dir.join("Mechanik/Notiz 1.md").is_file());
        assert!(setup
            .target_vault_dir
            .join("Notizen/ideen/Notiz 2.md")
            .is_file());
        let note_3_copied =
            fs::read_to_string(setup.target_vault_dir.join("Mechanik/Notiz 3.md")).unwrap();
        assert!(
            !note_3_copied.starts_with("---\n"),
            "Notizen must be written without YAML frontmatter: {note_3_copied}"
        );
        assert!(
            note_3_copied.contains("[[Notiz 1|Notiz 1]]")
                && note_3_copied.contains("[[Notiz 1|Link 2]]"),
            "Links to migrated notes must be rewritten: {note_3_copied}"
        );
        assert!(setup.target_vault_dir.join(&setup.image_rel).is_file());
        assert!(setup
            .target_vault_dir
            .join(&setup.lesson_image_rel)
            .is_file());

        // Verify Gedächtnis entries
        let rec_text =
            fs::read_to_string(setup.target_vault_dir.join(crate::dateien::ERKENNUNG)).unwrap();
        let rec_json: serde_json::Value = serde_json::from_str(&rec_text).unwrap();
        let target_vault_id: Id = rec_json["id"].as_str().unwrap().parse().unwrap();

        let files = crate::dateien::dateien(&setup.source_vault, target_vault_id).unwrap();
        let by_path: HashMap<String, &crate::dateien::Datei> =
            files.iter().map(|d| (d.pfad.clone(), d)).collect();

        let l_entry = by_path["Mechanik/Lektionen/Federpendel.md"];
        assert_eq!(l_entry.art.as_deref(), Some("lektion"));
        assert_eq!(l_entry.cortex.as_deref(), Some("Mechanik"));

        let l2_entry = by_path["Theo-2/Lektionen/Maxwell.md"];
        assert_eq!(l2_entry.art.as_deref(), Some("lektion"));
        assert_eq!(l2_entry.cortex.as_deref(), Some("Theo-2"));

        let a_entry =
            by_path[&format!("Mechanik/Applets/{}/meta.json", setup.applet_with_fach_key)];
        assert_eq!(a_entry.art.as_deref(), Some("applet"));
        assert_eq!(a_entry.cortex.as_deref(), Some("Mechanik"));

        let t_entry = by_path["Mechanik/Applets/Wellen/tafel.md"];
        assert_eq!(t_entry.art.as_deref(), Some("applet"));
        assert_eq!(t_entry.cortex.as_deref(), Some("Mechanik"));

        let n1_entry = by_path["Mechanik/Notiz 1.md"];
        assert_eq!(n1_entry.art.as_deref(), Some("notiz"));
        assert_eq!(n1_entry.cortex.as_deref(), Some("Mechanik"));

        let n2_entry = by_path["Notizen/ideen/Notiz 2.md"];
        assert_eq!(n2_entry.art.as_deref(), Some("notiz"));
        assert_eq!(n2_entry.cortex, None);

        let n3_entry = by_path["Mechanik/Notiz 3.md"];
        assert_eq!(n3_entry.art.as_deref(), Some("notiz"));
        assert_eq!(n3_entry.cortex.as_deref(), Some("Mechanik"));

        let img_entry = by_path[&setup.image_rel];
        assert_eq!(img_entry.art.as_deref(), Some("sonstiges"));

        // Verify rewritten link resolution from note 3 to note 1
        let ziel = crate::dateien::verweis_ziel(
            &setup.source_vault,
            target_vault_id,
            n3_entry.kennung,
            "Notiz 1",
        )
        .unwrap();
        assert_eq!(
            ziel,
            Some(n1_entry.kennung),
            "rewritten link must resolve to note 1"
        );
    }

    #[test]
    fn test_idempotency_second_run() {
        let setup = setup_test_vaults();
        let mut zuordnungen = HashMap::new();
        zuordnungen.insert(setup.fach_2_id.to_string(), "Theo-2".to_string());

        let opt = UmzugOptionen {
            nach: setup.target_vault_dir.clone(),
            zuordnungen,
            wirklich: true,
        };

        let bericht_1 = umzug(&setup.source_vault, &opt).expect("first run should succeed");
        assert!(bericht_1.zaehlung().0 > 0);

        let target_before = vault_snapshot(&setup.target_vault_dir, &[]);
        let source_before = vault_snapshot(setup.source_vault.root(), &[]);

        let bericht_2 = umzug(&setup.source_vault, &opt).expect("second run should succeed");
        let (kopiert, identisch, kollisionen, _) = bericht_2.zaehlung();
        assert_eq!(kopiert, 0, "second run must copy 0 files");
        assert_eq!(kollisionen, 0, "second run must have 0 collisions");
        assert!(identisch > 0, "files should be reported as identical");

        assert_eq!(
            target_before,
            vault_snapshot(&setup.target_vault_dir, &[]),
            "target contents must be 100% identical after second run"
        );
        assert_eq!(
            source_before,
            vault_snapshot(setup.source_vault.root(), &[]),
            "source vault (including dateien/ and .lern/) must be 100% identical after second run"
        );
    }

    #[test]
    fn test_collision_handling() {
        let setup = setup_test_vaults();
        let mut zuordnungen = HashMap::new();
        zuordnungen.insert(setup.fach_2_id.to_string(), "Theo-2".to_string());

        let opt = UmzugOptionen {
            nach: setup.target_vault_dir.clone(),
            zuordnungen,
            wirklich: true,
        };

        umzug(&setup.source_vault, &opt).expect("first run should succeed");

        let note_1_target = setup.target_vault_dir.join("Mechanik/Notiz 1.md");
        let modified_content = b"MODIFIED CONTENT BY USER";
        fs::write(&note_1_target, modified_content).unwrap();

        let bericht = umzug(&setup.source_vault, &opt).expect("run with collision should succeed");
        assert!(bericht.zaehlung().2 >= 1, "collision must be recorded");
        assert_eq!(
            fs::read(&note_1_target).unwrap(),
            modified_content,
            "modified file must NOT be overwritten on collision"
        );
    }

    #[test]
    fn test_bad_image_paths_skipped_and_reported() {
        let setup = setup_test_vaults();
        let aussen_dir = setup.source_vault.root().parent().unwrap().join("aussen");
        fs::create_dir_all(&aussen_dir).unwrap();
        let aussen_svg = aussen_dir.join("x.svg");
        fs::write(&aussen_svg, "<svg>evil</svg>").unwrap();

        let n = objekte::create(
            &setup.source_vault,
            Typ::Notiz,
            "BadImg",
            Some(setup.fach_1_id),
        )
        .unwrap();
        let nid = n.id().unwrap();
        fs::write(
            &n.path,
            format!(
                "---\nid: {nid}\ntyp: notiz\nschema: 1\ntitel: BadImg\nfach: {}\n---\n![x](anhang/../../aussen/x.svg)\n![y](/etc/x.svg)\n",
                setup.fach_1_id
            ),
        )
        .unwrap();

        let opt = UmzugOptionen {
            nach: setup.target_vault_dir.clone(),
            zuordnungen: HashMap::new(),
            wirklich: true,
        };
        let bericht = umzug(&setup.source_vault, &opt).unwrap();
        let zeilen = bericht.zeilen();
        assert!(
            zeilen
                .iter()
                .any(|z| z.contains("übersprungen: Bild anhang/../../aussen/x.svg")),
            "{zeilen:?}"
        );
        assert!(
            zeilen
                .iter()
                .any(|z| z.contains("übersprungen: Bild /etc/x.svg")),
            "{zeilen:?}"
        );
        assert!(!setup.target_vault_dir.join("aussen/x.svg").exists());
        assert!(!setup
            .target_vault_dir
            .parent()
            .unwrap()
            .join("aussen/x.svg")
            .exists());
    }

    #[cfg(unix)]
    #[test]
    fn test_symlinks_in_applet_and_tafel_skipped() {
        let setup = setup_test_vaults();
        let aussen = tempfile::tempdir().unwrap();
        fs::write(aussen.path().join("evil.svg"), "<svg>evil</svg>").unwrap();

        let applet_dir = setup
            .source_vault
            .root()
            .join("applets")
            .join(&setup.applet_with_fach_key);
        std::os::unix::fs::symlink(aussen.path(), applet_dir.join("link")).unwrap();
        std::os::unix::fs::symlink("..", applet_dir.join("loop")).unwrap();

        let tafel_dir = setup
            .source_vault
            .root()
            .join("tafeln")
            .join(&setup.tafel_folder);
        std::os::unix::fs::symlink(aussen.path().join("evil.svg"), tafel_dir.join("tlink.svg"))
            .unwrap();

        let opt = UmzugOptionen {
            nach: setup.target_vault_dir.clone(),
            zuordnungen: HashMap::new(),
            wirklich: true,
        };
        let bericht = umzug(&setup.source_vault, &opt).unwrap();
        let zeilen = bericht.zeilen();
        assert!(
            zeilen
                .iter()
                .any(|z| z.contains("applets/pendel/link") && z.contains("Symlink")),
            "{zeilen:?}"
        );
        assert!(
            zeilen
                .iter()
                .any(|z| z.contains("tlink.svg") && z.contains("Symlink")),
            "{zeilen:?}"
        );
        assert!(!setup
            .target_vault_dir
            .join("Mechanik/Applets/pendel/link/evil.svg")
            .exists());
        assert!(!setup
            .target_vault_dir
            .join("Mechanik/Applets/Wellen/tlink.svg")
            .exists());
    }

    #[test]
    fn test_applet_in_multiple_subjects_skipped() {
        let setup = setup_test_vaults();
        // Tie "pendel" to Fach 2 as well via a Thema
        let t2 = objekte::create(
            &setup.source_vault,
            Typ::Thema,
            "Schwingkreis",
            Some(setup.fach_2_id),
        )
        .unwrap();
        let t2_text = fs::read_to_string(&t2.path).unwrap();
        fs::write(
            &t2.path,
            t2_text.replace(
                &format!("fach: {}\n", setup.fach_2_id),
                &format!("fach: {}\napplet: pendel\n", setup.fach_2_id),
            ),
        )
        .unwrap();

        let mut zuordnungen = HashMap::new();
        zuordnungen.insert(setup.fach_2_id.to_string(), "Theo-2".to_string());
        let opt = UmzugOptionen {
            nach: setup.target_vault_dir.clone(),
            zuordnungen,
            wirklich: false,
        };
        let bericht = umzug(&setup.source_vault, &opt).unwrap();
        assert!(
            bericht
                .zeilen()
                .iter()
                .any(|z| z.contains("Applet pendel") && z.contains("mehrere Fächer")),
            "{:?}",
            bericht.zeilen()
        );
    }

    #[test]
    fn test_identical_file_gets_classified_after_interrupted_run() {
        let setup = setup_test_vaults();
        // Pre-copy lesson 1 to target (simulating crash before einlesen/einordnen)
        let src_lesson = setup
            .source_vault
            .root()
            .join("faecher")
            .join(format!("{}-mechanik", setup.fach_1_id))
            .join("lektionen")
            .join(&setup.lesson_file);
        let dst_lesson = setup
            .target_vault_dir
            .join("Mechanik/Lektionen/Federpendel.md");
        fs::write(&dst_lesson, fs::read(&src_lesson).unwrap()).unwrap();

        let opt = UmzugOptionen {
            nach: setup.target_vault_dir.clone(),
            zuordnungen: HashMap::new(),
            wirklich: true,
        };
        let bericht = umzug(&setup.source_vault, &opt).unwrap();
        assert!(bericht.schritte.iter().any(|s| matches!(
            s,
            UmzugSchritt::Identisch { ziel, .. } if ziel == "Mechanik/Lektionen/Federpendel.md"
        )));

        let rec_text =
            fs::read_to_string(setup.target_vault_dir.join(crate::dateien::ERKENNUNG)).unwrap();
        let target_id: Id = serde_json::from_str::<serde_json::Value>(&rec_text).unwrap()["id"]
            .as_str()
            .unwrap()
            .parse()
            .unwrap();
        let files = crate::dateien::dateien(&setup.source_vault, target_id).unwrap();
        let l_entry = files
            .iter()
            .find(|d| d.pfad == "Mechanik/Lektionen/Federpendel.md")
            .unwrap();
        assert_eq!(l_entry.art.as_deref(), Some("lektion"));
        assert_eq!(l_entry.cortex.as_deref(), Some("Mechanik"));

        // Next run writes nothing at all
        let source_before = vault_snapshot(setup.source_vault.root(), &[]);
        umzug(&setup.source_vault, &opt).unwrap();
        assert_eq!(
            source_before,
            vault_snapshot(setup.source_vault.root(), &[])
        );
    }

    #[test]
    fn test_neu_and_empty_cortexe_on_testvault() {
        let tmp = tempfile::tempdir().unwrap();
        let ort = tmp.path();
        let vorlage = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../docs/beispiel/vault");
        let v = crate::testvault::erzeuge(
            &vorlage,
            &ort.join("vault"),
            chrono::Local::now().fixed_offset(),
        )
        .unwrap();
        crate::testvault::datei_vaults(&v, ort).unwrap();

        let va_dir = ort.join("vault-a");
        let rec: serde_json::Value = serde_json::from_str(
            &fs::read_to_string(va_dir.join(crate::dateien::ERKENNUNG)).unwrap(),
        )
        .unwrap();
        let va_id: Id = rec["id"].as_str().unwrap().parse().unwrap();

        let vor_neu: Vec<String> = crate::dateien::vorschlaege(&v, va_id)
            .unwrap()
            .into_iter()
            .map(|p| p.pfad)
            .collect();

        let faecher = objekte::list(&v, Typ::Fach).unwrap().0;
        let id_von = |titel: &str| {
            faecher
                .iter()
                .find(|f| f.titel() == titel)
                .unwrap()
                .id()
                .unwrap()
                .to_string()
        };
        let zuordnungen = HashMap::from([
            (id_von("Testfach Mechanik"), "03-Mechanik".to_string()),
            (id_von("Testfach Optik"), "04-Optik".to_string()),
            (
                id_von("Theoretische Physik III"),
                "09-Theoretische Physik III".to_string(),
            ),
        ]);
        let opt = UmzugOptionen {
            nach: va_dir.clone(),
            zuordnungen,
            wirklich: true,
        };
        let bericht = umzug(&v, &opt).unwrap();
        let nach_neu: Vec<String> = crate::dateien::vorschlaege(&v, va_id)
            .unwrap()
            .into_iter()
            .map(|p| p.pfad)
            .collect();
        let neu_hinzu: Vec<_> = nach_neu
            .iter()
            .filter(|p| !vor_neu.contains(p))
            .cloned()
            .collect();
        assert!(
            neu_hinzu.is_empty(),
            "No migrated file may land in Neu: {neu_hinzu:?} ({:?})",
            bericht.zeilen()
        );
        let cortexe = crate::dateien::cortexe(&v, va_id).unwrap();
        assert!(
            !cortexe.contains(&"04-Optik".to_string()),
            "Empty cortex 04-Optik must stay off: {cortexe:?}"
        );
        assert!(cortexe.contains(&"03-Mechanik".to_string()));
        assert!(cortexe.contains(&"09-Theoretische Physik III".to_string()));
    }

    #[test]
    fn test_duplicate_titles_empty_title_foreign_link_and_empty_cortex() {
        let source_dir = tempfile::tempdir().unwrap();
        let v = Vault::init(&source_dir.path().join("vault")).unwrap();
        v.set_device("test-device").unwrap();

        let f_phys = objekte::create(&v, Typ::Fach, "Physik", None).unwrap();
        let f_phys_id = f_phys.id().unwrap();
        let _f_leer = objekte::create(&v, Typ::Fach, "Leer", None).unwrap();

        // Two notes with identical title (duplicate numbering sorted by source path)
        let n_a = objekte::create(&v, Typ::Notiz, "Doppelt", Some(f_phys_id)).unwrap();
        let n_a_id = n_a.id().unwrap();
        let n_b = objekte::create(&v, Typ::Notiz, "Doppelt", Some(f_phys_id)).unwrap();
        let n_b_id = n_b.id().unwrap();
        let (first_id, second_id) = if n_a.path < n_b.path {
            (n_a_id, n_b_id)
        } else {
            (n_b_id, n_a_id)
        };
        let fremd_id = Id::new();
        let n_hash = objekte::create(&v, Typ::Notiz, "Übungsblatt #3", Some(f_phys_id)).unwrap();
        let n_hash_id = n_hash.id().unwrap();
        fs::write(
            objekte::find(&v, first_id).unwrap().unwrap().path,
            format!(
                "---\nid: {first_id}\ntyp: notiz\nschema: 1\ntitel: Doppelt\nfach: {f_phys_id}\n---\nErster Teil.\n"
            ),
        )
        .unwrap();
        fs::write(
            objekte::find(&v, second_id).unwrap().unwrap().path,
            format!(
                "---\nid: {second_id}\ntyp: notiz\nschema: 1\ntitel: Doppelt\nfach: {f_phys_id}\n---\nSiehe [[{first_id}-doppelt#Abschnitt|Teil 1]], [[{n_hash_id}-uebungsblatt-3|Blatt 3]] und [[{fremd_id}-unbekannt|Fremd]].\n"
            ),
        )
        .unwrap();

        // Note with empty title keeps old filename
        let n_empty = objekte::create(&v, Typ::Notiz, "Temporär", Some(f_phys_id)).unwrap();
        let n_empty_id = n_empty.id().unwrap();
        let n_empty_old = n_empty
            .path
            .file_name()
            .unwrap()
            .to_string_lossy()
            .into_owned();
        fs::write(
            &n_empty.path,
            format!("---\nid: {n_empty_id}\ntyp: notiz\nschema: 1\ntitel: ''\nfach: {f_phys_id}\n---\nOhne Titel.\n"),
        )
        .unwrap();

        // Target Datei-Vault with folders "Physik" and "Leer" (not Cortexe yet)
        let target_dir = tempfile::tempdir().unwrap();
        let tv = target_dir.path().join("datei");
        fs::create_dir_all(tv.join("Physik")).unwrap();
        fs::create_dir_all(tv.join("Leer")).unwrap();

        let source_before = vault_snapshot(v.root(), &["dateien/", ".lern/"]);
        let opt = UmzugOptionen {
            nach: tv.clone(),
            zuordnungen: HashMap::from([
                (f_phys_id.to_string(), "Physik".to_string()),
                (_f_leer.id().unwrap().to_string(), "Leer".to_string()),
            ]),
            wirklich: true,
        };
        let bericht = umzug(&v, &opt).unwrap();
        assert_eq!(bericht.zaehlung().2, 0);
        assert_eq!(
            source_before,
            vault_snapshot(v.root(), &["dateien/", ".lern/"])
        );

        assert!(tv.join("Physik/Doppelt.md").is_file());
        assert!(tv.join("Physik/Doppelt 2.md").is_file());
        assert!(tv.join("Physik/Übungsblatt 3.md").is_file());
        assert!(tv.join("Physik").join(&n_empty_old).is_file());

        let second_text = fs::read_to_string(tv.join("Physik/Doppelt 2.md")).unwrap();
        assert!(!second_text.contains("---"));
        assert!(
            second_text.contains("[[Doppelt#Abschnitt|Teil 1]]"),
            "{second_text}"
        );
        assert!(
            second_text.contains("[[Übungsblatt 3|Blatt 3]]"),
            "{second_text}"
        );
        assert!(
            second_text.contains(&format!("[[{fremd_id}-unbekannt|Fremd]]")),
            "Foreign link must remain untouched: {second_text}"
        );

        let rec: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(tv.join(crate::dateien::ERKENNUNG)).unwrap())
                .unwrap();
        let tv_id: Id = rec["id"].as_str().unwrap().parse().unwrap();
        let dateien_liste = crate::dateien::dateien(&v, tv_id).unwrap();
        let second_kennung = dateien_liste
            .iter()
            .find(|d| d.pfad == "Physik/Doppelt 2.md")
            .unwrap()
            .kennung;
        let hash_kennung = dateien_liste
            .iter()
            .find(|d| d.pfad == "Physik/Übungsblatt 3.md")
            .unwrap()
            .kennung;
        assert_eq!(
            crate::dateien::verweis_ziel(&v, tv_id, second_kennung, "Übungsblatt 3|Blatt 3")
                .unwrap(),
            Some(hash_kennung)
        );
        let cortexe = crate::dateien::cortexe(&v, tv_id).unwrap();
        assert!(cortexe.contains(&"Physik".to_string()));
        assert!(!cortexe.contains(&"Leer".to_string()));

        // Re-running must change nothing (no Doppelt 3!)
        let second_run = umzug(&v, &opt).unwrap();
        assert_eq!(second_run.zaehlung().0, 0);
        assert!(!tv.join("Physik/Doppelt 3.md").exists());
    }

    fn vault_snapshot(root: &Path, exclude: &[&str]) -> BTreeMap<String, Vec<u8>> {
        let mut dummy = Vec::new();
        let mut map = BTreeMap::new();
        for f in sammle_dateien(root, root, &mut dummy) {
            let rel = f
                .strip_prefix(root)
                .unwrap()
                .to_string_lossy()
                .replace('\\', "/");
            if exclude.iter().any(|p| rel.starts_with(p)) {
                continue;
            }
            map.insert(rel, fs::read(&f).unwrap());
        }
        map
    }
}
