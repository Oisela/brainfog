//! Live A/B tile generation and vault persistence for Tutor-Werkstatt & Gehirn A/B-Training.
//!
//! Uses the user's configured connections (`verbindungen`) and Brainfog's shared [`Anbieter`]
//! transport so Claude API, Claude-Abo, OpenAI API, ChatGPT-Abo, and Gemini API all work with
//! the same budget/cost accounting as the tutor.

use std::path::Path;
#[cfg(feature = "abo-motor")]
use std::sync::Arc;

use lern_core::dialog::{Bitte, Nachricht, Rolle, Stop, Teil, Wahl, WerkzeugDef};
#[cfg(feature = "abo-motor")]
use lern_core::verbindungen::ART_ABO;
use lern_core::verbindungen::{Tutor, Verbindung, ART_GOOGLE_API, ART_OPENAI_ABO, ART_OPENAI_API};
use lern_core::Vault;
use lern_ki_http::{
    bezahlt, Anbieter, Client, Gemini, GeminiKonfig, Konfig, OpenAi, OpenAiKonfig, AUFWAENDE,
    OHNE_KEY,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::State;

use crate::sicherung::daten_ordner;
use crate::tutor::TutorState;
use crate::verbindungen;
use crate::{aktueller_vault, AppState};

const AB_MAX_TOKENS: u32 = 16_384;
const WERKZEUG_NAME: &str = "ab_varianten_setzen";
const PERSOENLICH_DATEI: &str = "cortex/g3-ab-praeferenzen.json";
const G2_KALIBRIERUNG_DATEI: &str = "cortex/g2-kalibrierung.json";
const G2_VORLAGEN_ORDNER: &str = "cortex/g2-vorlagen";
const MAX_VORLAGE_KEY_LEN: usize = 128;

#[derive(Debug, Clone, Deserialize)]
pub struct AbAnfrage {
    pub verbindung: String,
    pub modell: String,
    pub aufwand: String,
    pub vorlage_key: String,
    pub titel: String,
    pub aufgabe: String,
    pub kriterium: String,
    pub modus: String,
    pub runde: u32,
    pub gewinner_bisher: Option<String>,
    pub bisherige_html: Option<String>,
    pub feedback: String,
    pub komplett_neu: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AbVariante {
    pub titel: String,
    pub html: String,
    #[serde(default)]
    pub merkmale: Vec<String>,
    #[serde(default)]
    pub kommentar: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct AbVariantenAntwort {
    pub variante_a: AbVariante,
    pub variante_b: AbVariante,
    pub modell: String,
    pub kosten_usd: f64,
}

fn system_prompt() -> &'static str {
    "Du bist der Kachel-Designer von Brainfog (G2 Vorlagen-Kalibrierung). \
     Du entwirfst kompakte, eigenständige, sofort interaktive Erklär- und Abfragekacheln \
     als sauberes HTML-Fragment (<style> + HTML + <script>), das in einer 460x320 px Bühne \
     im Sandbox-Iframe gerendert wird.\n\
     Verbindliche Gestaltungsregeln (Mayer, Sweller, PhET):\n\
     - Keine externen CDNs, keine Netzaufrufe, kein alert()/confirm().\n\
     - Nutze ausschließlich Brainfog-CSS-Tokens: var(--ink), var(--muted), var(--paper), \
       var(--sheet), var(--line), var(--accent), var(--ok), var(--due), var(--bad), \
       var(--x1) bis var(--x5), var(--font-sans), var(--font-mono).\n\
     - Klare, ruhige Notizbuch-Optik (keine knalligen Verläufe, keine riesigen Knöpfe, \
       kleine scharfe Radien 4-6 px, Direktbeschriftungen direkt am Objekt statt Legenden).\n\
     - Echte Interaktivität (Schieberegler, anklickbare Schritte, Live-SVG/Canvas oder \
       Rot/Grün-Rückmeldung) ohne Scroll-Chaos.\n\
     - Kopple die Darstellung IMMER mit der echten Mathematik dahinter (sichtbare Gleichung, \
       live eingesetzte Zahlenwerte oder Umformungsschritte direkt neben/unter der Grafik — \
       nie nur eine nackte Zeichnung ohne Formel).\n\
     - Variante A und Variante B müssen zwei klar unterschiedliche didaktische oder \
       visuelle Lösungen sein, damit ein echter A/B-Vergleich sinnvoll ist.\n\
     - Halte jedes HTML-Fragment bewusst schlank & sauber (max. ~3.000 Zeichen je Variante), \
       damit beide Varianten immer vollständig im Werkzeug-Aufruf ankommen.\n\
     - Gib dein Ergebnis über das Werkzeug `ab_varianten_setzen` zurück."
}

fn werkzeug() -> WerkzeugDef {
    let variante_schema = json!({
        "type": "object",
        "properties": {
            "titel": { "type": "string", "description": "Kurzer prägnanter Titel der Variante (max. 48 Zeichen)" },
            "html": { "type": "string", "description": "Eigenständiges HTML-Fragment (<style>...</style><div>...</div><script>...</script>) ohne <html>/<body>-Wrapper, nutzt nur Brainfog-CSS-Variablen." },
            "merkmale": {
                "type": "array",
                "items": { "type": "string" },
                "description": "2-3 kurze Stichpunkte, was diese Variante auszeichnet."
            },
            "kommentar": { "type": "string", "description": "Ein kurzer Satz didaktische Begründung." }
        },
        "required": ["titel", "html", "merkmale", "kommentar"]
    });
    WerkzeugDef {
        name: WERKZEUG_NAME.into(),
        beschreibung: "Liefert zwei interaktive A/B-Kachelvarianten (A und B) als eigenständige HTML-Fragmente.".into(),
        schema: json!({
            "type": "object",
            "properties": {
                "variante_a": variante_schema,
                "variante_b": variante_schema
            },
            "required": ["variante_a", "variante_b"]
        }),
    }
}

fn baue_bitte(anfrage: &AbAnfrage) -> Bitte {
    let richtung = if anfrage.modus == "minitest" {
        "Erzeuge für diesen Live-Assembler-Minitest 2 fachlich präzise, sofort interaktive \
         Erklär- bzw. Übungskacheln genau zum angegebenen Fach, Wunsch-Thema, Modus, zur \
         Redemenge und ggf. zum gewählten Skriptum. Variante A zeigt die fokussierte \
         Kern-Kachel (Bild/Diagramm + Formel direkt gekoppelt); Variante B bietet eine \
         ergänzende didaktische Perspektive (z. B. interaktive Abfrage, Grenzfall-Vergleich \
         oder schrittweise Herleitung)."
    } else if anfrage.komplett_neu {
        "Der Nutzer hat beide bisherigen Varianten verworfen („Keine passt“). \
         Entwirf 2 komplett neue, deutlich andere Ideen für diese Kachel."
    } else {
        "Der Nutzer hat die gewählte Variante als besser als die andere bewertet und möchte \
         genau diese Richtung mit seinem Feedback gezielt verbessern (verwirf die schwächere \
         Variante). Variante A setzt das Feedback konservativ & sauber auf Basis der Gewinner-Richtung um; \
         Variante B geht einen Schritt mutiger oder direkter interaktiv."
    };
    let mut nachricht = format!(
        "Modus: {}\nRunde: {}\nVorlage-Key: {}\nTitel: {}\nDidaktische Aufgabe: {}\nPrüfkriterium: {}\n\nAuftrag: {}",
        anfrage.modus,
        anfrage.runde,
        anfrage.vorlage_key,
        anfrage.titel,
        anfrage.aufgabe,
        anfrage.kriterium,
        richtung
    );
    if let Some(gewinner) = anfrage
        .gewinner_bisher
        .as_deref()
        .filter(|s| !s.trim().is_empty())
    {
        nachricht.push_str(&format!("\nBisher bevorzugte Variante: {gewinner}"));
    }
    if !anfrage.feedback.trim().is_empty() {
        nachricht.push_str(&format!(
            "\nFeedback des Nutzers: {}",
            anfrage.feedback.trim()
        ));
    }
    if let Some(html) = anfrage
        .bisherige_html
        .as_deref()
        .filter(|s| !s.trim().is_empty())
    {
        let gekuerzt: String = html.chars().take(4_000).collect();
        nachricht.push_str(&format!(
            "\n\nBisheriges HTML als Ausgangsbasis:\n```html\n{gekuerzt}\n```"
        ));
    }
    nachricht.push_str(
        "\n\nRufe jetzt das Werkzeug `ab_varianten_setzen` mit variante_a und variante_b auf.",
    );

    Bitte {
        system: system_prompt().into(),
        nachrichten: vec![Nachricht {
            rolle: Rolle::Nutzer,
            teile: vec![Teil::Text(nachricht)],
            roh: None,
        }],
        werkzeuge: vec![werkzeug()],
        wahl: Wahl::Auto,
    }
}

fn extrahiere_varianten(eingabe: &Value) -> Result<(AbVariante, AbVariante), String> {
    let a: AbVariante = serde_json::from_value(
        eingabe
            .get("variante_a")
            .cloned()
            .ok_or("Antwort enthält keine `variante_a`.")?,
    )
    .map_err(|e| format!("`variante_a` ungültig: {e}"))?;
    let b: AbVariante = serde_json::from_value(
        eingabe
            .get("variante_b")
            .cloned()
            .ok_or("Antwort enthält keine `variante_b`.")?,
    )
    .map_err(|e| format!("`variante_b` ungültig: {e}"))?;
    if a.html.trim().is_empty() || b.html.trim().is_empty() {
        return Err("Mindestens eine Variante hat leeres HTML geliefert.".into());
    }
    Ok((a, b))
}

fn json_aus_text(text: &str) -> Option<Value> {
    let getrimmt = text.trim();
    if let Ok(v) = serde_json::from_str::<Value>(getrimmt) {
        return Some(v);
    }
    let start = getrimmt.find('{')?;
    let ende = getrimmt.rfind('}')?;
    if ende <= start {
        return None;
    }
    serde_json::from_str::<Value>(&getrimmt[start..=ende]).ok()
}

async fn fuehre_aus<A: Anbieter>(
    anbieter: &A,
    vault: &Vault,
    anfrage: &AbAnfrage,
) -> Result<AbVariantenAntwort, String> {
    if anbieter.kostet() {
        lern_core::ki::geraet(vault).map_err(|e| e.to_string())?;
    }
    let bitte = baue_bitte(anfrage);
    let mut warnungen = Vec::new();
    let mut still = |_: &str| {};
    let (zug, kosten_usd) = bezahlt(
        anbieter,
        vault,
        "ab_training",
        1,
        None,
        &bitte,
        &mut still,
        &mut warnungen,
    )
    .await
    .map_err(|e| e.to_string())?;

    if matches!(zug.stop, Stop::Ablehnung) {
        return Err("Das Modell hat die Erzeugung abgelehnt.".into());
    }
    if let Some(aufruf) = zug.aufrufe.iter().find(|a| a.name == WERKZEUG_NAME) {
        let (variante_a, variante_b) = extrahiere_varianten(&aufruf.eingabe)?;
        return Ok(AbVariantenAntwort {
            variante_a,
            variante_b,
            modell: zug.modell,
            kosten_usd,
        });
    }
    if let Some(v) = json_aus_text(&zug.text) {
        let (variante_a, variante_b) = extrahiere_varianten(&v)?;
        return Ok(AbVariantenAntwort {
            variante_a,
            variante_b,
            modell: zug.modell,
            kosten_usd,
        });
    }
    if matches!(zug.stop, Stop::Laenge) {
        return Err("Die Antwort wurde am Token-Limit abgeschnitten. Bitte noch einmal versuchen oder knapperes Feedback geben.".into());
    }
    Err("Das Modell hat keine gültigen A/B-Varianten geliefert.".into())
}

fn verbindung_finden(app: &tauri::AppHandle, verbindung_id: &str) -> Result<Verbindung, String> {
    let daten = daten_ordner(app)?;
    let alle = verbindungen::lade_aus(&daten)?;
    if !verbindung_id.trim().is_empty() {
        if let Some(v) = alle.verbindungen.iter().find(|v| v.id == verbindung_id) {
            return Ok(v.clone());
        }
    }
    verbindungen::fuer(app, Tutor::Frei).or_else(|_| verbindungen::fuer(app, Tutor::Vorbereiten))
}

fn aufwand_bereinigen(aufwand: &str) -> String {
    if AUFWAENDE.contains(&aufwand) {
        aufwand.to_string()
    } else {
        "medium".to_string()
    }
}

/// Generates 2 live interactive HTML tile variants on the chosen Brainfog connection & model.
#[tauri::command]
pub async fn ab_varianten_erzeugen(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    #[allow(unused_variables)] tutor: State<'_, TutorState>,
    anfrage: AbAnfrage,
) -> Result<AbVariantenAntwort, String> {
    let vault = aktueller_vault(&state)?;
    let v = verbindung_finden(&app, &anfrage.verbindung)?;
    let modell = if anfrage.modell.trim().is_empty() {
        if v.modelle.normal.trim().is_empty() {
            v.modelle.schnell.clone()
        } else {
            v.modelle.normal.clone()
        }
    } else {
        anfrage.modell.clone()
    };
    let aufwand = aufwand_bereinigen(&anfrage.aufwand);

    #[cfg(feature = "abo-motor")]
    if v.art == ART_ABO {
        let daten = daten_ordner(&app)?;
        let transport =
            crate::abo_motor::AboTransport::neu(&modell, &aufwand, &daten, Arc::clone(&tutor.abo));
        return fuehre_aus(&transport, &vault, &anfrage).await;
    }
    if v.art == ART_OPENAI_ABO {
        let token = verbindungen::chatgpt_token(false).await?;
        let konfig = OpenAiKonfig {
            modell,
            max_tokens: AB_MAX_TOKENS,
            abo: true,
            aufwand: Some(aufwand),
            ..OpenAiKonfig::default()
        };
        let client = OpenAi::neu(&token, konfig)
            .map_err(|e| e.to_string())?
            .mit_verbindung(Some(v.id.clone()));
        return fuehre_aus(&client, &vault, &anfrage).await;
    }
    let key = verbindungen::key(&v, false).await?.ok_or(OHNE_KEY)?;
    if v.art == ART_OPENAI_API {
        let konfig = OpenAiKonfig {
            modell,
            max_tokens: AB_MAX_TOKENS,
            aufwand: Some(aufwand),
            ..OpenAiKonfig::default()
        };
        let client = OpenAi::neu(&key, konfig)
            .map_err(|e| e.to_string())?
            .mit_verbindung(Some(v.id.clone()));
        return fuehre_aus(&client, &vault, &anfrage).await;
    }
    if v.art == ART_GOOGLE_API {
        let konfig = GeminiKonfig {
            modell,
            max_tokens: AB_MAX_TOKENS,
            aufwand: Some(aufwand),
            ..GeminiKonfig::default()
        };
        let client = Gemini::neu(&key, konfig)
            .map_err(|e| e.to_string())?
            .mit_verbindung(Some(v.id.clone()));
        return fuehre_aus(&client, &vault, &anfrage).await;
    }
    let konfig = Konfig {
        modell,
        max_tokens: AB_MAX_TOKENS,
        aufwand,
        ..Konfig::default()
    };
    let client = Client::neu(&key, konfig)
        .map_err(|e| e.to_string())?
        .mit_verbindung(Some(v.id.clone()));
    fuehre_aus(&client, &vault, &anfrage).await
}

/// Loads saved individual A/B preferences directly from the open Vault (`cortex/g3-ab-praeferenzen.json`).
#[tauri::command]
pub async fn ab_persoenlich_laden(state: State<'_, AppState>) -> Result<Value, String> {
    let vault = aktueller_vault(&state)?;
    let pfad = vault.root().join(PERSOENLICH_DATEI);
    if !pfad.exists() {
        return Ok(json!({ "version": 1, "eintraege": [] }));
    }
    let inhalt = std::fs::read_to_string(&pfad).map_err(|e| e.to_string())?;
    serde_json::from_str(&inhalt).map_err(|e| format!("Ungültige A/B-Datei im Vault: {e}"))
}

/// Persists individual A/B preferences directly into the open Vault (`cortex/g3-ab-praeferenzen.json`).
#[tauri::command]
pub async fn ab_persoenlich_speichern(
    state: State<'_, AppState>,
    daten: Value,
) -> Result<String, String> {
    let vault = aktueller_vault(&state)?;
    let pfad = vault.root().join(PERSOENLICH_DATEI);
    if let Some(eltern) = pfad.parent() {
        std::fs::create_dir_all(eltern).map_err(|e| e.to_string())?;
    }
    let mut text = serde_json::to_string_pretty(&daten).map_err(|e| e.to_string())?;
    text.push('\n');
    lern_core::atomic::write_atomic(&pfad, text.as_bytes()).map_err(|e| e.to_string())?;
    Ok(PERSOENLICH_DATEI.into())
}

fn pruefe_vorlage_key(key: &str) -> Result<&str, String> {
    if key.is_empty()
        || key.len() > MAX_VORLAGE_KEY_LEN
        || key.starts_with('-')
        || key.ends_with('-')
        || !key
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    {
        return Err(format!("Ungültige Vorlage-ID: {key:?}"));
    }
    Ok(key)
}

fn g2_kalibrierung_laden_aus(root: &Path) -> Result<Value, String> {
    let pfad = root.join(G2_KALIBRIERUNG_DATEI);
    if !pfad.exists() {
        return Ok(json!({ "version": 1, "eintraege": {}, "neueVorlagen": [] }));
    }
    let inhalt = std::fs::read_to_string(&pfad).map_err(|e| e.to_string())?;
    serde_json::from_str(&inhalt)
        .map_err(|e| format!("Ungültige G2-Kalibrierungsdatei im Vault: {e}"))
}

fn g2_kalibrierung_speichern_in(root: &Path, daten: &Value) -> Result<String, String> {
    if !daten.is_object() {
        return Err("G2-Kalibrierung muss ein JSON-Objekt sein.".into());
    }
    let pfad = root.join(G2_KALIBRIERUNG_DATEI);
    if let Some(eltern) = pfad.parent() {
        std::fs::create_dir_all(eltern).map_err(|e| e.to_string())?;
    }
    let mut text = serde_json::to_string_pretty(daten).map_err(|e| e.to_string())?;
    text.push('\n');
    lern_core::atomic::write_atomic(&pfad, text.as_bytes()).map_err(|e| e.to_string())?;
    Ok(G2_KALIBRIERUNG_DATEI.into())
}

fn g2_vorlage_laden_aus(root: &Path, key: &str) -> Result<Option<String>, String> {
    let key = pruefe_vorlage_key(key)?;
    let pfad = root.join(G2_VORLAGEN_ORDNER).join(format!("{key}.html"));
    if !pfad.exists() {
        return Ok(None);
    }
    let inhalt = std::fs::read_to_string(&pfad).map_err(|e| e.to_string())?;
    if inhalt.trim().is_empty() {
        return Ok(None);
    }
    Ok(Some(inhalt))
}

fn g2_vorlage_speichern_in(root: &Path, key: &str, html: &str) -> Result<String, String> {
    let key = pruefe_vorlage_key(key)?;
    if html.trim().is_empty() {
        return Err("Vorlagen-HTML darf nicht leer sein.".into());
    }
    let ordner = root.join(G2_VORLAGEN_ORDNER);
    std::fs::create_dir_all(&ordner).map_err(|e| e.to_string())?;
    let pfad = ordner.join(format!("{key}.html"));
    lern_core::atomic::write_atomic(&pfad, html.as_bytes()).map_err(|e| e.to_string())?;
    Ok(format!("{G2_VORLAGEN_ORDNER}/{key}.html"))
}

/// Loads saved Admin G2 calibration data from the open Vault (`cortex/g2-kalibrierung.json`).
#[tauri::command]
pub async fn g2_kalibrierung_laden(state: State<'_, AppState>) -> Result<Value, String> {
    let vault = aktueller_vault(&state)?;
    g2_kalibrierung_laden_aus(vault.root())
}

/// Atomically persists Admin G2 calibration data into the open Vault (`cortex/g2-kalibrierung.json`).
#[tauri::command]
pub async fn g2_kalibrierung_speichern(
    state: State<'_, AppState>,
    daten: Value,
) -> Result<String, String> {
    let vault = aktueller_vault(&state)?;
    g2_kalibrierung_speichern_in(vault.root(), &daten)
}

/// Loads a saved Admin G2 winning HTML template from `<vault>/cortex/g2-vorlagen/<key>.html`.
#[tauri::command]
pub async fn g2_vorlage_laden(
    state: State<'_, AppState>,
    key: String,
) -> Result<Option<String>, String> {
    let vault = aktueller_vault(&state)?;
    g2_vorlage_laden_aus(vault.root(), &key)
}

/// Atomically persists an Admin G2 winning HTML template under `<vault>/cortex/g2-vorlagen/<key>.html`.
#[tauri::command]
pub async fn g2_vorlage_speichern(
    state: State<'_, AppState>,
    key: String,
    html: String,
) -> Result<String, String> {
    let vault = aktueller_vault(&state)?;
    g2_vorlage_speichern_in(vault.root(), &key, &html)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extrahiert_varianten_aus_tool_json_und_markdown_block() {
        let eingabe = json!({
            "variante_a": {
                "titel": "Kompakt A",
                "html": "<div>A</div>",
                "merkmale": ["Direktbeschriftung"],
                "kommentar": "Ruhig"
            },
            "variante_b": {
                "titel": "Interaktiv B",
                "html": "<div>B</div>",
                "merkmale": ["Live-Regler"],
                "kommentar": "Aktiv"
            }
        });
        let (a, b) = extrahiere_varianten(&eingabe).unwrap();
        assert_eq!(a.titel, "Kompakt A");
        assert_eq!(b.html, "<div>B</div>");

        let mit_text = format!("Hier sind die Varianten:\n```json\n{}\n```", eingabe);
        let geparst = json_aus_text(&mit_text).unwrap();
        let (a2, _) = extrahiere_varianten(&geparst).unwrap();
        assert_eq!(a2.titel, "Kompakt A");
    }

    #[test]
    fn leeres_html_wird_abgelehnt() {
        let kaputt = json!({
            "variante_a": { "titel": "A", "html": "   ", "merkmale": [], "kommentar": "" },
            "variante_b": { "titel": "B", "html": "<div>ok</div>", "merkmale": [], "kommentar": "" }
        });
        assert!(extrahiere_varianten(&kaputt).is_err());
    }

    #[test]
    fn g2_kalibrierung_fehlend_liefert_standard_und_roundtrip_speichert_atomar() {
        let dir = tempfile::tempdir().unwrap();
        let leer = g2_kalibrierung_laden_aus(dir.path()).unwrap();
        assert_eq!(
            leer,
            json!({ "version": 1, "eintraege": {}, "neueVorlagen": [] })
        );

        let daten = json!({
            "version": 1,
            "eintraege": {
                "geometrie-schnitt": {
                    "vorlageKey": "geometrie-schnitt",
                    "titel": "Brewster-Winkel",
                    "gewinnerVariante": "B",
                    "confidence": 80
                }
            },
            "neueVorlagen": [
                { "key": "eigene-kachel", "titel": "Eigene Kachel", "gruppe": "Optik" }
            ]
        });
        let pfad = g2_kalibrierung_speichern_in(dir.path(), &daten).unwrap();
        assert_eq!(pfad, G2_KALIBRIERUNG_DATEI);
        assert!(dir.path().join(G2_KALIBRIERUNG_DATEI).is_file());

        let geladen = g2_kalibrierung_laden_aus(dir.path()).unwrap();
        assert_eq!(geladen, daten);

        assert!(g2_kalibrierung_speichern_in(dir.path(), &json!(["kein-objekt"])).is_err());
    }

    #[test]
    fn g2_kalibrierung_kaputtes_json_gibt_fehler() {
        let dir = tempfile::tempdir().unwrap();
        let pfad = dir.path().join(G2_KALIBRIERUNG_DATEI);
        std::fs::create_dir_all(pfad.parent().unwrap()).unwrap();
        std::fs::write(&pfad, "{kaputt").unwrap();
        assert!(g2_kalibrierung_laden_aus(dir.path()).is_err());
    }

    #[test]
    fn g2_vorlage_roundtrip_und_fehlende_datei() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(
            g2_vorlage_laden_aus(dir.path(), "geometrie-schnitt").unwrap(),
            None
        );

        let html = "<style>.box{color:var(--ink)}</style><div class=\"box\">Test</div>";
        let pfad = g2_vorlage_speichern_in(dir.path(), "geometrie-schnitt", html).unwrap();
        assert_eq!(pfad, "cortex/g2-vorlagen/geometrie-schnitt.html");
        assert_eq!(
            g2_vorlage_laden_aus(dir.path(), "geometrie-schnitt").unwrap(),
            Some(html.to_string())
        );

        assert!(g2_vorlage_speichern_in(dir.path(), "geometrie-schnitt", "   ").is_err());
    }

    #[test]
    fn minitest_bitte_nutzt_eigene_richtung_ohne_verworfen_text() {
        let anfrage = AbAnfrage {
            verbindung: "claude-abo".into(),
            modell: "claude-opus-4-6".into(),
            aufwand: "mittel".into(),
            vorlage_key: "komplexe-ebene".into(),
            titel: "Analysis IV · Kurvenintegrale".into(),
            aufgabe: "Fach: Analysis IV\nThema: Kurvenintegrale\nModus: Übung\nRedemenge: Ausführlich\nSkriptum: Kurvenintegrale-Skript.pdf".into(),
            kriterium: "Direktbeschriftung und Formel-Kopplung".into(),
            modus: "minitest".into(),
            runde: 1,
            gewinner_bisher: None,
            bisherige_html: None,
            feedback: "Aktive G4-Regel: Umlaufsinn markieren".into(),
            komplett_neu: true,
        };
        let bitte = baue_bitte(&anfrage);
        let text = match &bitte.nachrichten[0].teile[0] {
            Teil::Text(t) => t.as_str(),
            _ => panic!("Textteil erwartet"),
        };
        assert!(text.contains("Live-Assembler-Minitest"));
        assert!(!text.contains("verworfen"));
        assert!(text.contains("Kurvenintegrale-Skript.pdf"));
    }

    #[test]
    fn g2_vorlage_lehnt_ungueltige_ids_und_path_traversal_ab() {
        let dir = tempfile::tempdir().unwrap();
        let zu_lang = "a".repeat(MAX_VORLAGE_KEY_LEN + 1);
        for schlecht in [
            "",
            ".",
            "..",
            "../geheim",
            "a/b",
            "a\\b",
            "foo.html",
            "-vorne",
            "hinten-",
            "mit leerzeichen",
            "mit\0null",
            zu_lang.as_str(),
        ] {
            assert!(
                g2_vorlage_laden_aus(dir.path(), schlecht).is_err(),
                "laden hätte {schlecht:?} ablehnen müssen"
            );
            assert!(
                g2_vorlage_speichern_in(dir.path(), schlecht, "<div>x</div>").is_err(),
                "speichern hätte {schlecht:?} ablehnen müssen"
            );
        }
    }
}
