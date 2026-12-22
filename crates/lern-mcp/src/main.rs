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
    /// Cortex des aktiven Fachs: PDFs anderer Fächer werden nicht geöffnet (nur mit `--rolle`)
    #[arg(long, requires = "rolle")]
    cortex: Option<String>,
    /// Weiteres Fach, dessen PDFs erlaubt sind, mehrfach möglich (nur mit `--cortex`)
    #[arg(long, requires = "cortex")]
    cortex_erlaubt: Vec<String>,
}

/// The open file from the app: without a name it is a mistake of the caller, not „no file“.
fn begleit(s: &str) -> Result<Begleit, String> {
    serde_json::from_str::<Begleit>(s)
        .map_err(|e| e.to_string())?
        .sauber()
        .ok_or_else(|| "`datei` fehlt".into())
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
                },
                ..Runde::default()
            },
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

fn stdio(werkzeuge: Werkzeuge, rolle: Option<&'static Profil>, runde: Runde) -> Result<(), String> {
    laufzeit(false)?.block_on(async {
        let server = match rolle {
            Some(p) => LernServer::tutor(werkzeuge, p, runde),
            None => LernServer::new(werkzeuge),
        };
        let service = server
            // With `stdio()` rmcp can cancel its own "Invalid request" answer mid-write and lose it.
            .serve(rmcp::transport::stdio_pipes())
            .await
            .map_err(|e| e.to_string())?;
        service.waiting().await.map_err(|e| e.to_string())?;
        Ok(())
    })
}
