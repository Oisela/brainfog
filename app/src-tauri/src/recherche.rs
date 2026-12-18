//! Literature search as Tauri commands: SSRF-safe queries against the fixed arXiv and Crossref
//! endpoints (using the shared cached HTTP client in `lern-ki-http`), BibTeX export, and saving
//! results as structured source notes into the open vault.

use std::future::Future;
use std::time::Duration;

use lern_core::recherche::{
    self, RechercheGespeichert, RechercheQuelle, RechercheTreffer, ARXIV_API_URL, CROSSREF_API_URL,
    MAX_ANFRAGE_ZEICHEN, MAX_ANTWORT_BYTES,
};
use lern_core::Id;
use lern_ki_http::{hole_api, AbrufFehler};
use tauri::State;

use crate::{aktueller_vault, AppState};

const RECHERCHE_TIMEOUT: Duration = Duration::from_secs(15);
const USER_AGENT: &str = "Brainfog/0.9 (https://github.com/Oisela/brainfog)";

/// Only the two pinned HTTPS query endpoints may ever be contacted by live research fetches.
fn endpunkt_erlaubt(url: &str) -> bool {
    let hat_frage = |basis: &str| {
        url.strip_prefix(basis)
            .is_some_and(|rest| rest.starts_with('?'))
    };
    hat_frage(ARXIV_API_URL) || hat_frage(CROSSREF_API_URL)
}

async fn abrufen(url: String) -> Result<Vec<u8>, AbrufFehler> {
    if !endpunkt_erlaubt(&url) {
        return Err(AbrufFehler::Netz);
    }
    hole_api(&url, MAX_ANTWORT_BYTES, RECHERCHE_TIMEOUT, USER_AGENT).await
}

fn quellen_auswahl(quellen: Option<&[RechercheQuelle]>) -> (bool, bool) {
    match quellen {
        None | Some([]) => (true, true),
        Some(liste) => (
            liste.contains(&RechercheQuelle::Arxiv),
            liste.contains(&RechercheQuelle::Crossref),
        ),
    }
}

/// Executes a search across the requested fixed endpoints. `holen` is injected for offline tests.
pub async fn suchen_mit<F, Fut>(
    anfrage: &str,
    quellen: Option<&[RechercheQuelle]>,
    limit: Option<usize>,
    holen: F,
) -> Result<Vec<RechercheTreffer>, String>
where
    F: Fn(String) -> Fut,
    Fut: Future<Output = Result<Vec<u8>, AbrufFehler>>,
{
    let anfrage = anfrage.trim();
    if anfrage.is_empty() {
        return Err("Bitte gib einen Suchbegriff ein.".into());
    }
    if anfrage.chars().count() > MAX_ANFRAGE_ZEICHEN {
        return Err(format!(
            "Der Suchbegriff ist zu lang (höchstens {MAX_ANFRAGE_ZEICHEN} Zeichen)."
        ));
    }
    let limit = recherche::limit_klemmen(limit);
    let (mit_arxiv, mit_crossref) = quellen_auswahl(quellen);
    if !mit_arxiv && !mit_crossref {
        return Ok(Vec::new());
    }

    let arxiv_url = mit_arxiv
        .then(|| recherche::arxiv_url(anfrage, limit))
        .flatten();
    let crossref_url = mit_crossref
        .then(|| recherche::crossref_url(anfrage, limit))
        .flatten();

    let arxiv_fut = async {
        match arxiv_url {
            Some(url) => match holen(url).await {
                Ok(bytes) => recherche::parse_arxiv_atom(&String::from_utf8_lossy(&bytes))
                    .map_err(|_| "arXiv-Antwort konnte nicht gelesen werden.".to_string()),
                Err(e) => Err(format!("arXiv nicht erreichbar: {e}")),
            },
            None => Ok(Vec::new()),
        }
    };
    let crossref_fut = async {
        match crossref_url {
            Some(url) => match holen(url).await {
                Ok(bytes) => recherche::parse_crossref_json(&String::from_utf8_lossy(&bytes))
                    .map_err(|_| "Crossref-Antwort konnte nicht gelesen werden.".to_string()),
                Err(e) => Err(format!("Crossref nicht erreichbar: {e}")),
            },
            None => Ok(Vec::new()),
        }
    };

    let (arxiv_res, crossref_res) = tokio::join!(arxiv_fut, crossref_fut);

    let mut gruppen = Vec::new();
    let mut fehler = Vec::new();
    if mit_arxiv {
        match arxiv_res {
            Ok(liste) => gruppen.push(liste),
            Err(e) => fehler.push(e),
        }
    }
    if mit_crossref {
        match crossref_res {
            Ok(liste) => gruppen.push(liste),
            Err(e) => fehler.push(e),
        }
    }

    if gruppen.is_empty() {
        return Err(fehler
            .into_iter()
            .next()
            .unwrap_or_else(|| "Die Recherche-Dienste sind gerade nicht erreichbar.".into()));
    }

    Ok(recherche::zusammenfuehren(gruppen, limit))
}

/// Saves a search hit into the open vault; separated from Tauri's `State` wrapper for tests.
pub fn in_vault_speichern_in(
    state: &AppState,
    treffer: &RechercheTreffer,
    ablage: Option<&str>,
    fach: Option<&str>,
) -> Result<RechercheGespeichert, String> {
    let vault = aktueller_vault(state)?;
    let fach_id: Option<Id> = match fach.map(str::trim).filter(|s| !s.is_empty()) {
        Some(f) => Some(f.parse().map_err(|_| format!("Ungültige Fach-ID: {f}"))?),
        None => None,
    };
    recherche::in_vault_speichern(&vault, treffer, ablage, fach_id).map_err(|e| e.to_string())
}

/// Searches arXiv and/or Crossref using fixed HTTPS endpoints (at most 20 hits).
#[tauri::command]
pub async fn recherche_suchen(
    anfrage: String,
    quellen: Option<Vec<RechercheQuelle>>,
    limit: Option<usize>,
) -> Result<Vec<RechercheTreffer>, String> {
    suchen_mit(&anfrage, quellen.as_deref(), limit, abrufen).await
}

/// Generates a deterministic BibTeX entry for a search hit.
#[tauri::command]
pub fn recherche_bibtex(treffer: RechercheTreffer) -> String {
    recherche::zu_bibtex(&treffer)
}

/// Saves a search hit as a structured Markdown source note in the open vault.
#[tauri::command]
pub async fn recherche_in_vault_speichern(
    state: State<'_, AppState>,
    treffer: RechercheTreffer,
    ablage: Option<String>,
    fach: Option<String>,
) -> Result<RechercheGespeichert, String> {
    in_vault_speichern_in(&state, &treffer, ablage.as_deref(), fach.as_deref())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;

    const ARXIV_XML: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xmlns:arxiv="http://arxiv.org/schemas/atom">
  <entry>
    <id>http://arxiv.org/abs/2401.12345v1</id>
    <published>2024-01-22T18:00:00Z</published>
    <title>Quantum Hall Phases</title>
    <summary>Short summary.</summary>
    <author><name>Jane Doe</name></author>
    <arxiv:doi>10.1103/PhysRevB.109.012345</arxiv:doi>
    <link href="http://arxiv.org/abs/2401.12345v1" rel="alternate" type="text/html"/>
    <link title="pdf" href="http://arxiv.org/pdf/2401.12345v1" rel="related" type="application/pdf"/>
  </entry>
</feed>"#;

    const CROSSREF_JSON: &str = r#"{
  "status": "ok",
  "message": {
    "items": [
      {
        "DOI": "10.1103/PhysRevB.109.012345",
        "URL": "https://doi.org/10.1103/PhysRevB.109.012345",
        "title": ["Quantum Hall Phases"],
        "author": [{"given": "Jane", "family": "Doe"}],
        "issued": {"date-parts": [[2024]]}
      },
      {
        "DOI": "10.1103/PhysRev.47.777",
        "URL": "http://dx.doi.org/10.1103/PhysRev.47.777",
        "title": ["EPR Paradox"],
        "author": [{"given": "A.", "family": "Einstein"}],
        "issued": {"date-parts": [[1935]]}
      }
    ]
  }
}"#;

    fn block<T>(f: impl Future<Output = T>) -> T {
        tauri::async_runtime::block_on(f)
    }

    #[test]
    fn endpoint_allowlist_only_accepts_pinned_https_query_urls() {
        assert!(endpunkt_erlaubt(
            "https://export.arxiv.org/api/query?search_query=all:spin&start=0&max_results=10"
        ));
        assert!(endpunkt_erlaubt(
            "https://api.crossref.org/works?query=spin&rows=10"
        ));
        for verboten in [
            "http://export.arxiv.org/api/query?search_query=all:spin",
            "http://api.crossref.org/works?query=spin",
            "https://export.arxiv.org/api/query.evil.example/?x=1",
            "https://api.crossref.org/works/../../secret",
            "https://127.0.0.1/works?query=spin",
            "https://example.org/",
            "file:///etc/passwd",
        ] {
            assert!(!endpunkt_erlaubt(verboten), "must reject {verboten}");
        }
    }

    #[test]
    fn empty_query_is_rejected_without_network_call() {
        let aufrufe = Mutex::new(Vec::new());
        let err = block(suchen_mit("   ", None, None, |url| {
            aufrufe.lock().unwrap().push(url);
            async { Ok(Vec::new()) }
        }))
        .unwrap_err();
        assert!(err.contains("Suchbegriff"), "{err}");
        assert!(aufrufe.into_inner().unwrap().is_empty());
    }

    #[test]
    fn searches_both_fixed_endpoints_clamps_limit_and_deduplicates() {
        let urls = Mutex::new(Vec::new());
        let treffer = block(suchen_mit("quantum hall", None, Some(100), |url| {
            urls.lock().unwrap().push(url.clone());
            async move {
                if url.starts_with(ARXIV_API_URL) {
                    Ok(ARXIV_XML.as_bytes().to_vec())
                } else {
                    Ok(CROSSREF_JSON.as_bytes().to_vec())
                }
            }
        }))
        .unwrap();

        let urls = urls.into_inner().unwrap();
        assert_eq!(urls.len(), 2, "{urls:?}");
        assert!(urls.iter().all(|u| endpunkt_erlaubt(u)), "{urls:?}");
        assert!(
            urls.iter().any(|u| u.contains("max_results=20")),
            "{urls:?}"
        );
        assert!(urls.iter().any(|u| u.contains("rows=20")), "{urls:?}");

        // Duplicate DOI between arXiv and Crossref is collapsed to one entry.
        assert_eq!(treffer.len(), 2);
        assert_eq!(treffer[0].titel, "Quantum Hall Phases");
        assert_eq!(treffer[1].titel, "EPR Paradox");
    }

    #[test]
    fn source_filter_and_partial_failure_behave_cleanly() {
        // Crossref only
        let urls = Mutex::new(Vec::new());
        let treffer = block(suchen_mit(
            "epr",
            Some(&[RechercheQuelle::Crossref]),
            Some(5),
            |url| {
                urls.lock().unwrap().push(url);
                async { Ok(CROSSREF_JSON.as_bytes().to_vec()) }
            },
        ))
        .unwrap();
        let urls = urls.into_inner().unwrap();
        assert_eq!(urls.len(), 1);
        assert!(urls[0].starts_with(CROSSREF_API_URL));
        assert_eq!(treffer.len(), 2);

        // Web-only makes no arbitrary HTTP request.
        let web_urls = Mutex::new(Vec::new());
        let web = block(suchen_mit(
            "epr",
            Some(&[RechercheQuelle::Web]),
            Some(5),
            |url| {
                web_urls.lock().unwrap().push(url);
                async { Ok(Vec::new()) }
            },
        ))
        .unwrap();
        assert!(web.is_empty());
        assert!(web_urls.into_inner().unwrap().is_empty());

        // Partial failure: arXiv fails, Crossref succeeds -> still returns Crossref results.
        let teil = block(suchen_mit("epr", None, Some(5), |url| async move {
            if url.starts_with(ARXIV_API_URL) {
                Err(AbrufFehler::Netz)
            } else {
                Ok(CROSSREF_JSON.as_bytes().to_vec())
            }
        }))
        .unwrap();
        assert_eq!(teil.len(), 2);

        // Full failure returns error without leaking URLs.
        let err = block(suchen_mit("epr", None, Some(5), |_| async {
            Err(AbrufFehler::Status(503))
        }))
        .unwrap_err();
        assert!(!err.contains("https://"), "{err}");
    }

    #[test]
    fn bibtex_and_vault_save_commands_work_with_app_state() {
        let dir = tempfile::tempdir().unwrap();
        lern_core::Vault::init(dir.path()).unwrap();
        let state = AppState::default();

        let treffer = RechercheTreffer {
            titel: "Quantum Hall Phases".into(),
            autoren: vec!["Jane Doe".into()],
            jahr: Some(2024),
            quelle: RechercheQuelle::Arxiv,
            doi: None,
            arxiv_id: Some("2401.12345".into()),
            abstract_kurz: Some("Short summary.".into()),
            url: "https://arxiv.org/abs/2401.12345v1".into(),
            pdf_url: Some("https://arxiv.org/pdf/2401.12345v1".into()),
        };

        let bib = recherche_bibtex(treffer.clone());
        assert!(bib.starts_with("@misc{doe_2024_quantum,\n"), "{bib}");

        // Without open vault saving fails cleanly.
        assert!(in_vault_speichern_in(&state, &treffer, None, None).is_err());

        crate::open_vault(&state, dir.path()).unwrap();
        let gespeichert = in_vault_speichern_in(&state, &treffer, None, None).unwrap();
        assert!(
            gespeichert.pfad.starts_with("notizen/"),
            "{}",
            gespeichert.pfad
        );
        assert!(dir.path().join(&gespeichert.pfad).is_file());

        // Invalid fach ID and path traversal are rejected.
        assert!(in_vault_speichern_in(&state, &treffer, None, Some("keine-id")).is_err());
        assert!(in_vault_speichern_in(&state, &treffer, Some("../raus"), None).is_err());
    }
}
