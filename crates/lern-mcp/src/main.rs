//! `lern-mcp --vault <pfad> [--http <adresse>] [--satz lernen] [--rolle tutor]`: MCP server, a thin shell around
//! `lern-core`. Without `--http` it speaks over stdio, and stdout carries only JSON-RPC; everything
//! else goes to stderr. With `--http` it serves Streamable HTTP at `/mcp`. `--rolle tutor` offers
//! only the tools the profile `tutor` allows the tutor of the app (stdio only); `--art` and
//! `--genauigkeit` with it the kind and how exact the question asks for, for the first new block.
//! `--satz lernen` offers only the tools of learning, showing and the board (TE2).

use std::net::SocketAddr;
use std::path::PathBuf;
use std::process::ExitCode;

use clap::Parser;
use lern_core::bretter::arten::{ErklaerArt, Genauigkeit, KATALOG};
use lern_core::bretter::begleit::Begleit;
use lern_core::bretter::fachgrenze::Fachgrenze;
use lern_core::profil::Profil;
use lern_mcp::tutor::Runde;
use lern_mcp::{http_pruefe, http_serve, HttpEinstellungen, LernServer, Werkzeuge};
use rmcp::ServiceExt;

#[derive(Parser)]
#[command(
    name = "lern-mcp",
    version,
    about = "MCP-Server für den Lern-Vault (stdio oder Streamable HTTP)"
)]
struct Cli {
    /// Pfad zum Vault (Ordner mit vault.json)
    #[arg(long)]
    vault: PathBuf,
    /// Statt stdio Streamable HTTP auf dieser Adresse, z. B. 127.0.0.1:8765 (Endpunkt /mcp)
    #[arg(long, value_name = "ADRESSE")]
    http: Option<SocketAddr>,
    /// Token für HTTP (Authorization: Bearer …); Pflicht außerhalb von Loopback
    #[arg(long, env = "LERN_MCP_TOKEN", hide_env_values = true)]
    token: Option<String>,
    /// Eigener Token nur für die Upload-Seite /handschrift (nur hochladen, gilt nicht für /mcp); ohne ist die Seite aus
    #[arg(long, env = "LERN_MCP_HANDSCHRIFT_TOKEN", hide_env_values = true)]
    handschrift_token: Option<String>,
    /// Weiterer erlaubter Host-Name für HTTP, z. B. host.docker.internal (mehrfach möglich)
    #[arg(long = "host", value_name = "NAME")]
    hosts: Vec<String>,
    /// Nur lesen, auch wenn in der App Schreiben freigegeben ist (für Bau-Sitzungen)
    #[arg(long, env = "LERN_MCP_NUR_LESEN", value_parser = clap::builder::FalseyValueParser::new())]
    nur_lesen: bool,
    /// Werkzeugsatz: `alle` (Standard) oder `lernen` (nur Lernen, Zeigen, Brett; kleine Liste für den Tutor)
    #[arg(long, env = "LERN_MCP_SATZ", default_value = "alle", value_parser = ["alle", "lernen"])]
    satz: String,
    /// Profil des Tutors, z. B. `tutor`: nur dessen Werkzeuge, mit der Sicht des Tutors (nur stdio)
    #[arg(long, value_parser = rolle, conflicts_with = "http")]
    rolle: Option<&'static Profil>,
    /// Erklär-Art der Frage, z. B. `vergleich`: der erste neue Block nimmt sie (nur mit `--rolle`)
    #[arg(long, value_parser = art, requires = "rolle")]
    art: Option<ErklaerArt>,
    /// Genauigkeit der Frage: `kurz`, `normal` oder `streng` (nur mit `--rolle`)
    #[arg(long, value_parser = genauigkeit, requires = "rolle")]
    genauigkeit: Option<Genauigkeit>,
    /// Beginn der Runde als Unix-Zeitstempel in ms, für `wb_block.dauer_ms` (nur mit `--rolle`)
    #[arg(long, requires = "rolle")]
    seit: Option<i64>,
    /// Keine Bühnen-Werkzeuge und kein automatisches Öffnen von PDFs bei der Suche (nur mit `--rolle`)
    #[arg(long, requires = "rolle")]
    ohne_buehne: bool,
    /// Kein `zeige_pdf` und kein automatisches Öffnen von PDFs bei der Suche (nur mit `--rolle`)
    #[arg(long, requires = "rolle")]
    kein_zeige_pdf: bool,
    /// Die neben dem Brett offene Datei als JSON (`datei`, `seite`, `bereich` …), für den Begleit-Modus (nur mit `--rolle`)
    #[arg(long, value_parser = begleit, requires = "rolle", value_name = "JSON")]
    begleit: Option<Begleit>,
    /// Kennung der im Explorer offenen Datei für `datei_bearbeiten` / `datei_oeffnen` (nur mit `--rolle`)
    #[arg(long, value_parser = offene_datei, requires = "rolle", value_name = "ID")]
    offene_datei: Option<String>,
    /// Cortex des aktiven Fachs: PDFs anderer Fächer werden nicht geöffnet (nur mit `--rolle`)
    #[arg(long, requires = "rolle")]
    cortex: Option<String>,
    /// Weiteres Fach, dessen PDFs erlaubt sind, mehrfach möglich (nur mit `--cortex`)
    #[arg(long, requires = "cortex")]
    cortex_erlaubt: Vec<String>,
    /// Dateien anderer Fächer werden auch nicht gelesen (nur mit `--cortex`)
    #[arg(long, requires = "cortex")]
    cortex_streng: bool,
    /// Aktiver Skill des Tutors, mehrfach möglich; weggelassen = voller Satz `FREI` (nur mit `--rolle`)
    #[arg(long = "skill", requires = "rolle", value_name = "NAME")]
    skills: Vec<String>,
    /// Höchstzahl reiner Such-/Lese-Aufrufe pro Antwort; weggelassen = unbegrenzt (nur mit `--rolle`)
    #[arg(long, requires = "rolle", value_name = "ANZAHL")]
    max_suche: Option<usize>,
}

/// The open file from the app: without a name it is a mistake of the caller, not „no file“.
fn begleit(s: &str) -> Result<Begleit, String> {
    serde_json::from_str::<Begleit>(s)
        .map_err(|e| e.to_string())?
        .sauber()
        .ok_or_else(|| "`datei` fehlt".into())
}

fn offene_datei(s: &str) -> Result<String, String> {
    let sauber = s.trim();
    if sauber.is_empty() {
        return Err("`offene-datei` darf nicht leer sein".into());
    }
    Ok(sauber.to_string())
}

fn main() -> ExitCode {
    let cli = Cli::parse();
    // `git status` may refresh `.git/index` as an optimisation; this server does not write
    // there, so it asks git not to take that optional lock. Set before any thread exists.
    std::env::set_var("GIT_OPTIONAL_LOCKS", "0");

    let vault = match lern_core::Vault::open(&cli.vault) {
        Ok(v) => v,
        Err(e) => {
            eprintln!("lern-mcp: {e}");
            return ExitCode::FAILURE;
        }
    };
    let werkzeuge = Werkzeuge::new(vault)
        .mit_nur_lesen(cli.nur_lesen)
        .mit_nur_lernen(cli.satz == "lernen");
    let ergebnis = match cli.http {
        None => stdio(
            werkzeuge,
            cli.rolle,
            Runde {
                art: cli.art,
                genauigkeit: cli.genauigkeit,
                seit_ms: cli.seit,
                ohne_buehne: cli.ohne_buehne,
                kein_zeige_pdf: cli.kein_zeige_pdf,
                begleit: cli.begleit,
                grenze: Fachgrenze {
                    aktiv: cli.cortex,
                    erlaubt: cli.cortex_erlaubt,
                    streng: cli.cortex_streng,
                },
                offene_datei: cli.offene_datei,
                max_suche: cli.max_suche,
                ..Runde::default()
            },
            cli.skills,
        ),
        Some(adresse) => {
            let e = HttpEinstellungen {
                adresse,
                token: cli.token,
                handschrift_token: cli.handschrift_token,
                hosts: cli.hosts,
            };
            http_pruefe(&e).and_then(|()| {
                laufzeit(true)?
                    .block_on(http_serve(werkzeuge, e))
                    .map_err(|err| err.to_string())
            })
        }
    };
    match ergebnis {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("lern-mcp: {e}");
            ExitCode::FAILURE
        }
    }
}

/// stdio serves one client, so one thread is enough; HTTP serves several at once.
fn laufzeit(mehrere: bool) -> Result<tokio::runtime::Runtime, String> {
    let mut b = if mehrere {
        tokio::runtime::Builder::new_multi_thread()
    } else {
        tokio::runtime::Builder::new_current_thread()
    };
    b.enable_all().build().map_err(|e| e.to_string())
}

fn rolle(name: &str) -> Result<&'static Profil, String> {
    lern_core::profil::profil(name).ok_or_else(|| {
        let namen: Vec<&str> = lern_core::profil::ALLE.iter().map(|p| p.name).collect();
        format!("unbekannt, möglich: {}", namen.join(", "))
    })
}

fn art(key: &str) -> Result<ErklaerArt, String> {
    KATALOG
        .iter()
        .find(|e| e.key == key)
        .map(|e| e.art)
        .ok_or_else(|| {
            let keys: Vec<&str> = KATALOG.iter().map(|e| e.key).collect();
            format!("unbekannt, möglich: {}", keys.join(", "))
        })
}

fn genauigkeit(key: &str) -> Result<Genauigkeit, String> {
    serde_json::from_value(key.into())
        .map_err(|_| "unbekannt, möglich: kurz, normal, streng".into())
}

fn stdio(
    werkzeuge: Werkzeuge,
    rolle: Option<&'static Profil>,
    runde: Runde,
    skills: Vec<String>,
) -> Result<(), String> {
    laufzeit(false)?.block_on(async {
        match rolle {
            Some(p) => {
                let service = LernServer::tutor_mit_skills(werkzeuge, p, runde, skills)
                    // With `stdio()` rmcp can cancel its own "Invalid request" answer mid-write and lose it.
                    .serve(rmcp::transport::stdio_pipes())
                    .await
                    .map_err(|e| e.to_string())?;
                service.waiting().await.map_err(|e| e.to_string())?;
            }
            None => {
                let service = LernServer::new(werkzeuge)
                    .serve(rmcp::transport::stdio_pipes())
                    .await
                    .map_err(|e| e.to_string())?;
                service.waiting().await.map_err(|e| e.to_string())?;
            }
        }
        Ok(())
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use lern_mcp::tutor::TutorKasten;

    #[test]
    fn cli_parses_offene_datei_with_tutor_role() {
        let cli = Cli::try_parse_from([
            "lern-mcp",
            "--vault",
            "/tmp/v",
            "--rolle",
            "tutor",
            "--offene-datei",
            "01JTESTID00000000000000000",
        ])
        .unwrap();
        assert_eq!(
            cli.offene_datei.as_deref(),
            Some("01JTESTID00000000000000000")
        );

        // Without `--rolle`, `--offene-datei` is rejected.
        assert!(Cli::try_parse_from([
            "lern-mcp",
            "--vault",
            "/tmp/v",
            "--offene-datei",
            "01JTESTID00000000000000000",
        ])
        .is_err());

        // Blank `--offene-datei` is rejected.
        assert!(Cli::try_parse_from([
            "lern-mcp",
            "--vault",
            "/tmp/v",
            "--rolle",
            "tutor",
            "--offene-datei",
            "   ",
        ])
        .is_err());
    }

    #[test]
    fn tutor_kasten_keeps_offene_datei_from_builder_and_runde() {
        let dir = tempfile::tempdir().unwrap();
        let vault = lern_core::Vault::init(dir.path()).unwrap();
        let jetzt = chrono::Local::now().fixed_offset();
        let wahl = lern_core::skills::waehle(lern_core::skills::FREI);

        let k1 = TutorKasten::neu(vault.clone(), &wahl, jetzt)
            .unwrap()
            .mit_offener_datei(Some("01JBUILDER0000000000000000".into()));
        assert_eq!(
            k1.runde().offene_datei.as_deref(),
            Some("01JBUILDER0000000000000000")
        );

        let k2 = TutorKasten::neu(vault, &wahl, jetzt)
            .unwrap()
            .mit_runde(Runde {
                offene_datei: Some("01JRUNDE000000000000000000".into()),
                ..Runde::default()
            });
        assert_eq!(
            k2.runde().offene_datei.as_deref(),
            Some("01JRUNDE000000000000000000")
        );
    }

    #[test]
    fn cli_parses_repeatable_skill_flag_with_tutor_role() {
        let cli = Cli::try_parse_from([
            "lern-mcp",
            "--vault",
            "/tmp/v",
            "--rolle",
            "tutor",
            "--skill",
            "frei",
            "--skill",
            "whiteboard",
        ])
        .unwrap();
        assert_eq!(cli.skills, vec!["frei", "whiteboard"]);

        // Omitting `--skill` keeps the list empty (fallback to `skills::FREI`).
        let leer =
            Cli::try_parse_from(["lern-mcp", "--vault", "/tmp/v", "--rolle", "tutor"]).unwrap();
        assert!(leer.skills.is_empty());

        // Without `--rolle`, `--skill` is rejected.
        assert!(Cli::try_parse_from(["lern-mcp", "--vault", "/tmp/v", "--skill", "frei"]).is_err());
    }

    #[test]
    fn cli_parses_max_suche_with_tutor_role() {
        let cli = Cli::try_parse_from([
            "lern-mcp",
            "--vault",
            "/tmp/v",
            "--rolle",
            "tutor",
            "--max-suche",
            "1",
        ])
        .unwrap();
        assert_eq!(cli.max_suche, Some(1));

        let ohne =
            Cli::try_parse_from(["lern-mcp", "--vault", "/tmp/v", "--rolle", "tutor"]).unwrap();
        assert_eq!(ohne.max_suche, None);

        // Without `--rolle`, `--max-suche` is rejected.
        assert!(
            Cli::try_parse_from(["lern-mcp", "--vault", "/tmp/v", "--max-suche", "1"]).is_err()
        );
    }
}
