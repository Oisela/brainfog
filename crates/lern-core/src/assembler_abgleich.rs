//! Assembler-Abgleich (0.9, WBA2): a deterministic local snapshot of a board before the tutor
//! assembles it, shown in the preparation window („G1–G6
//! Assembler-Einblick“). It checks the board geometry (Matrix-Raster cells, tile sizes, letters,
//! shared calculation frames) and what each of the six memories has to offer (G1 Gold-Kern ·
//! G2 Vorlagen · G3 Stil · G4 Fächer · G5 Stand · G6 Pflege). Only counts and fixed rules, no
//! model and no time: the same vault gives the same snapshot.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use sha2::{Digest, Sha256};

use crate::bretter::{self, matrix, BrettStand};
use crate::decision_router::{empfehlung_text, Entscheidung, KONFIDENZ_SCHWELLE, NEUTRAL_ID};
use crate::didaktik_policy::{DidaktikState, FormelGate, GuardrailBefund, GuardrailBericht};
use crate::tutor_eval::{self, Modus, TutorAntwort, TutorKontext};
use crate::{Result, Vault};

/// Default ephemeral prompt-cache TTL (5 minutes) for `Gelb` TTL diagnostics.
pub const PROMPT_CACHE_TTL_MS: u64 = 5 * 60 * 1000;
/// Minimum provider-reported cache-hit percentage at which a local prefix-hash mismatch
/// must not trigger a misleading red prefix-break alarm.
pub const HOHER_CACHE_TREFFER_PROZENT: u64 = 80;
/// UTF-8 byte cap for inline `vorher`/`nachher` snippets in `REWRITE` verdicts.
const VERDICT_TEXT_MAX_BYTES: usize = 512;

/// Canonical six memory layers, 1:1 with [`gedaechtnisse`]:
/// `G1 Gold-Kern · G2 Vorlagen · G3 Stil · G4 Fächer · G5 Stand · G6 Pflege`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
pub enum GedaechtnisId {
    G1,
    G2,
    G3,
    G4,
    G5,
    G6,
}

impl GedaechtnisId {
    pub const ALLE: [Self; 6] = [Self::G1, Self::G2, Self::G3, Self::G4, Self::G5, Self::G6];

    pub const fn id(self) -> &'static str {
        match self {
            Self::G1 => "G1",
            Self::G2 => "G2",
            Self::G3 => "G3",
            Self::G4 => "G4",
            Self::G5 => "G5",
            Self::G6 => "G6",
        }
    }

    pub const fn name(self) -> &'static str {
        match self {
            Self::G1 => "Gold-Kern",
            Self::G2 => "Vorlagen",
            Self::G3 => "Stil",
            Self::G4 => "Fächer",
            Self::G5 => "Stand",
            Self::G6 => "Pflege",
        }
    }

    pub const fn quelle(self) -> &'static str {
        match self {
            Self::G1 => "App",
            Self::G2 => "App, cortex/g2-kalibrierung.json, cortex/g2-vorlagen/",
            Self::G3 => "erfahrungen/, profil/, cortex/g3-ab-praeferenzen.json",
            Self::G4 => "cortexe/",
            Self::G5 => "sitzungen/",
            Self::G6 => "im Plan",
        }
    }

    /// Retention priority under tight token budgets (`G1` > `G5` > `G4` > `G2` > `G3` > `G6`):
    /// critical session state (`G5 Stand`) is never dropped behind lower-priority style/template blocks.
    pub const fn prioritaet(self) -> u8 {
        match self {
            Self::G1 => 100,
            Self::G5 => 90,
            Self::G4 => 70,
            Self::G2 => 50,
            Self::G3 => 30,
            Self::G6 => 10,
        }
    }
}

/// Disposition of a single memory candidate evaluated during prompt assembly.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum KandidatStatus {
    Geladen,
    Gekuerzt,
    Verworfen,
}

/// Why a candidate was excluded from the assembled turn prompt.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Ablehnungsgrund {
    Budget,
    Score,
    Phase,
    Duplikat,
}

/// One loaded, trimmed, or rejected memory candidate in a tutor turn.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct KandidatEintrag {
    pub gedaechtnis: GedaechtnisId,
    pub quelle: String,
    pub titel: String,
    pub status: KandidatStatus,
    pub tokens: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub grund: Option<Ablehnungsgrund>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
}

/// Per-layer G1–G6 accounting aggregated from the productive candidates of one tutor turn.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct GedaechtnisBuchhaltung {
    pub id: GedaechtnisId,
    pub name: String,
    pub quelle: String,
    pub geladen: u32,
    pub gekuerzt: u32,
    pub verworfen: u32,
    pub tokens_geladen: u64,
    pub tokens_verworfen: u64,
    pub kandidaten: Vec<KandidatEintrag>,
}

/// True transmission order of prompt sections for the prefix token bar and cache diff.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PraefixAbschnittId {
    Tools,
    System,
    Skript,
    Verlauf,
    AktuellerZug,
}

impl PraefixAbschnittId {
    pub const REIHENFOLGE: [Self; 5] = [
        Self::Tools,
        Self::System,
        Self::Skript,
        Self::Verlauf,
        Self::AktuellerZug,
    ];

    pub const fn titel(self) -> &'static str {
        match self {
            Self::Tools => "Tools",
            Self::System => "System",
            Self::Skript => "Skript",
            Self::Verlauf => "Verlauf",
            Self::AktuellerZug => "Aktueller Zug",
        }
    }

    pub const fn ist_praefix_stabil(self) -> bool {
        !matches!(self, Self::AktuellerZug)
    }
}

/// One section of the real prompt prefix bar (`tools -> system -> skript -> verlauf -> aktueller_zug`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PraefixAbschnitt {
    pub id: PraefixAbschnittId,
    pub titel: String,
    pub bytes: usize,
    pub tokens: u64,
    pub sha256_hex: String,
    pub cache_stabil: bool,
}

/// Real steering verdict action emitted by Router, Didaktik-Phasen-Gate, or No-Spoiler-Guardrail.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "UPPERCASE")]
pub enum SteuerungsAktion {
    Allow,
    Rewrite,
    Block,
    Route,
}

/// Productive subsystem that issued a [`SteuerungsVerdict`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SteuerungsQuelle {
    Router,
    DidaktikPhasenGate,
    NoSpoilerGuardrail,
}

/// Single productive steering verdict (`ALLOW | REWRITE | BLOCK | ROUTE`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SteuerungsVerdict {
    pub quelle: SteuerungsQuelle,
    pub aktion: SteuerungsAktion,
    pub regel: String,
    pub begruendung: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ziel: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub vorher: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub nachher: Option<String>,
}

/// Prompt-cache diagnosis comparing Turn N-1 vs. Turn N.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CacheDiagnose {
    /// All cached prefix blocks match within TTL (Cache-Hit).
    Gruen,
    /// All cached prefix blocks match, but elapsed time exceeded TTL.
    Gelb,
    /// At least one cached prefix block diverged (or the model switched) — silent prefix break.
    Rot,
}

/// Per-block SHA-256 comparison between Turn N-1 and Turn N.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PraefixBlockDiff {
    pub id: PraefixAbschnittId,
    pub identisch: bool,
    pub vorher_sha256: String,
    pub nachher_sha256: String,
    pub vorher_tokens: u64,
    pub nachher_tokens: u64,
}

/// Turn-over-turn Prompt-Cache prefix diff (N-1 vs. N).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PromptCacheDiff {
    pub vorher_seq: u64,
    pub diagnose: CacheDiagnose,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub erster_bruch: Option<PraefixAbschnittId>,
    pub abstand_ms: u64,
    pub ttl_ms: u64,
    pub modell_gleich: bool,
    pub diagnose_grund: String,
    pub bloecke: Vec<PraefixBlockDiff>,
}

/// Complete Single-Source-of-Truth report of one productive tutor turn (0.8.90, GB-02).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct ZugAssemblerBericht {
    pub gedaechtnisse: Vec<GedaechtnisBuchhaltung>,
    pub praefix_balken: Vec<PraefixAbschnitt>,
    /// Per-exchange SHA-256 hashes of `verlauf` for monotonic prefix detection across turns.
    #[serde(skip)]
    pub verlauf_hashes: Vec<String>,
    pub verdicts: Vec<SteuerungsVerdict>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cache_diff: Option<PromptCacheDiff>,
}

/// Pre-collected productive inputs from the caller (router, `lern-agent` assembler, context tiles)
/// passed directly into the turn executor so all G1–G6 candidates and verdicts share one report.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct AssemblerVorlauf {
    /// Separate prefix block transmitted between `system` and `verlauf`, if any; empty otherwise
    /// so bytes transmitted inside `aktueller_zug`/`verlauf` are never double-counted.
    pub skript_text: String,
    pub kandidaten: Vec<KandidatEintrag>,
    pub verdicts: Vec<SteuerungsVerdict>,
    pub no_spoiler_modus: Option<tutor_eval::Modus>,
    pub fach: String,
    pub sprachmodus: bool,
    pub loesung_freigegeben: bool,
    pub endergebnis: Option<String>,
    pub hinweis_stufe: u64,
}

/// Deterministic prompt-token estimate (~4 UTF-8 bytes per token, matching `skills` & `assembler`).
pub fn schaetze_prompt_tokens(bytes: usize) -> u64 {
    if bytes == 0 {
        0
    } else {
        (bytes as u64).div_ceil(4)
    }
}

/// Lowercase hex SHA-256 of arbitrary bytes for prefix block hashes.
pub fn sha256_hex(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    let mut out = String::with_capacity(digest.len() * 2);
    for b in digest {
        use std::fmt::Write as _;
        let _ = write!(&mut out, "{b:02x}");
    }
    out
}

/// Truncates a UTF-8 string cleanly at or below `max_bytes` without ever splitting a codepoint.
pub fn kuerze_utf8_bytes(text: &str, max_bytes: usize) -> &str {
    if text.len() <= max_bytes {
        return text;
    }
    let mut ende = max_bytes;
    while ende > 0 && !text.is_char_boundary(ende) {
        ende -= 1;
    }
    &text[..ende]
}

/// Computes per-turn SHA-256 hashes and G5 `Verlauf-Zug` candidates for real chat exchanges.
pub fn baue_verlauf_buchhaltung<'a>(
    zuege: impl IntoIterator<Item = (&'a str, &'a str)>,
) -> (Vec<String>, Vec<KandidatEintrag>) {
    let mut hashes = Vec::new();
    let mut kandidaten = Vec::new();
    for (idx, (frage, antwort)) in zuege
        .into_iter()
        .filter(|(frage, _)| !frage.trim().is_empty())
        .enumerate()
    {
        let komb = format!("{frage}\0{antwort}");
        hashes.push(sha256_hex(komb.as_bytes()));
        kandidaten.push(KandidatEintrag {
            gedaechtnis: GedaechtnisId::G5,
            quelle: "sitzungen/verlauf".into(),
            titel: format!("Verlauf-Zug {}", idx + 1),
            status: KandidatStatus::Geladen,
            tokens: schaetze_prompt_tokens(frage.len() + antwort.len()),
            grund: None,
            detail: None,
        });
    }
    (hashes, kandidaten)
}

/// Aggregates turn candidates into all six canonical layers (`G1`..`G6`) in fixed order.
pub fn buchhaltung_aus_kandidaten(kandidaten: Vec<KandidatEintrag>) -> Vec<GedaechtnisBuchhaltung> {
    let mut gruppen: BTreeMap<GedaechtnisId, Vec<KandidatEintrag>> = BTreeMap::new();
    for k in kandidaten {
        gruppen.entry(k.gedaechtnis).or_default().push(k);
    }
    GedaechtnisId::ALLE
        .into_iter()
        .map(|id| {
            let liste = gruppen.remove(&id).unwrap_or_default();
            let mut geladen = 0u32;
            let mut gekuerzt = 0u32;
            let mut verworfen = 0u32;
            let mut tokens_geladen = 0u64;
            let mut tokens_verworfen = 0u64;
            for k in &liste {
                match k.status {
                    KandidatStatus::Geladen => {
                        geladen = geladen.saturating_add(1);
                        tokens_geladen = tokens_geladen.saturating_add(k.tokens);
                    }
                    KandidatStatus::Gekuerzt => {
                        gekuerzt = gekuerzt.saturating_add(1);
                        tokens_geladen = tokens_geladen.saturating_add(k.tokens);
                    }
                    KandidatStatus::Verworfen => {
                        verworfen = verworfen.saturating_add(1);
                        tokens_verworfen = tokens_verworfen.saturating_add(k.tokens);
                    }
                }
            }
            GedaechtnisBuchhaltung {
                id,
                name: id.name().to_string(),
                quelle: id.quelle().to_string(),
                geladen,
                gekuerzt,
                verworfen,
                tokens_geladen,
                tokens_verworfen,
                kandidaten: liste,
            }
        })
        .collect()
}

/// Applies a token cap to loaded candidates in priority order (`G1` > `G5` > `G4` > `G2` > `G3` > `G6`),
/// keeping the original order while ensuring critical session state (`G5 Stand`) is retained ahead
/// of lower-priority style/template/maintenance blocks (`G3`, `G2`, `G6`).
pub fn wende_kandidaten_budget_an(
    mut kandidaten: Vec<KandidatEintrag>,
    max_tokens: u64,
) -> Vec<KandidatEintrag> {
    let mut reihenfolge: Vec<usize> = (0..kandidaten.len())
        .filter(|&i| kandidaten[i].status != KandidatStatus::Verworfen)
        .collect();
    reihenfolge.sort_by(|&a, &b| {
        kandidaten[b]
            .gedaechtnis
            .prioritaet()
            .cmp(&kandidaten[a].gedaechtnis.prioritaet())
    });
    let mut verbraucht = 0u64;
    for idx in reihenfolge {
        let kosten = kandidaten[idx].tokens;
        if verbraucht.saturating_add(kosten) <= max_tokens {
            verbraucht = verbraucht.saturating_add(kosten);
        } else {
            kandidaten[idx].status = KandidatStatus::Verworfen;
            kandidaten[idx].grund = Some(Ablehnungsgrund::Budget);
            kandidaten[idx].detail = Some(format!("Token-Budget ({max_tokens}) überschritten"));
        }
    }
    kandidaten
}

/// Builds the 5-section prefix token bar in exact send order:
/// `tools -> system -> skript -> verlauf -> aktueller_zug`.
pub fn baue_praefix_balken(
    tools: &[u8],
    system: &[u8],
    skript: &[u8],
    verlauf: &[u8],
    aktueller_zug: &[u8],
) -> Vec<PraefixAbschnitt> {
    let daten = [
        (PraefixAbschnittId::Tools, tools),
        (PraefixAbschnittId::System, system),
        (PraefixAbschnittId::Skript, skript),
        (PraefixAbschnittId::Verlauf, verlauf),
        (PraefixAbschnittId::AktuellerZug, aktueller_zug),
    ];
    daten
        .into_iter()
        .map(|(id, raw)| PraefixAbschnitt {
            id,
            titel: id.titel().to_string(),
            bytes: raw.len(),
            tokens: schaetze_prompt_tokens(raw.len()),
            sha256_hex: sha256_hex(raw),
            cache_stabil: id.ist_praefix_stabil(),
        })
        .collect()
}

/// Deterministic canonical byte representation of tool definitions for prefix hashing & token sizing.
pub fn serialisiere_werkzeuge_fuer_praefix(werkzeuge: &[crate::dialog::WerkzeugDef]) -> Vec<u8> {
    let mut out = Vec::new();
    for w in werkzeuge {
        out.extend_from_slice(w.name.as_bytes());
        out.push(0);
        out.extend_from_slice(w.beschreibung.as_bytes());
        out.push(0);
        if let Ok(s) = serde_json::to_vec(&w.schema) {
            out.extend_from_slice(&s);
        }
        out.push(b'\n');
    }
    out
}

/// Deterministic canonical byte representation of dialog messages for prefix hashing & token sizing.
pub fn serialisiere_nachrichten_fuer_praefix(nachrichten: &[crate::dialog::Nachricht]) -> Vec<u8> {
    use crate::dialog::{Rolle, Teil};
    let mut out = Vec::new();
    for n in nachrichten {
        let rolle = match n.rolle {
            Rolle::Nutzer => b"nutzer:" as &[u8],
            Rolle::Modell => b"modell:",
        };
        out.extend_from_slice(rolle);
        for t in &n.teile {
            match t {
                Teil::Text(s) => {
                    out.extend_from_slice(b"T:");
                    out.extend_from_slice(s.as_bytes());
                }
                Teil::Bild { medientyp, daten } => {
                    out.extend_from_slice(b"B:");
                    out.extend_from_slice(medientyp.as_bytes());
                    out.push(b':');
                    out.extend_from_slice(sha256_hex(daten.as_bytes()).as_bytes());
                }
                Teil::Aufruf(a) => {
                    out.extend_from_slice(b"A:");
                    out.extend_from_slice(a.id.as_bytes());
                    out.push(b':');
                    out.extend_from_slice(a.name.as_bytes());
                    out.push(b':');
                    if let Ok(e) = serde_json::to_vec(&a.eingabe) {
                        out.extend_from_slice(&e);
                    }
                }
                Teil::Ergebnis { id, text, fehler } => {
                    out.extend_from_slice(b"E:");
                    out.extend_from_slice(id.as_bytes());
                    out.push(if *fehler { b'!' } else { b'=' });
                    out.extend_from_slice(text.as_bytes());
                }
            }
            out.push(0);
        }
        out.push(b'\n');
    }
    out
}

/// Turns a real Decision-Router [`Entscheidung`] into a [`SteuerungsVerdict`] (`ROUTE` or `ALLOW`),
/// applying the exact same threshold and catalog check as [`crate::decision_router::empfehlung_text`].
pub fn verdict_aus_router(e: &Entscheidung) -> SteuerungsVerdict {
    let prozent = if e.konfidenz.is_finite() {
        (e.konfidenz * 100.0).round()
    } else {
        0.0
    };
    if empfehlung_text(e).is_some() {
        SteuerungsVerdict {
            quelle: SteuerungsQuelle::Router,
            aktion: SteuerungsAktion::Route,
            regel: format!("decision_router:{}", e.quelle.as_str()),
            begruendung: format!(
                "Vorlage `{}` gewählt (Konfidenz {prozent:.0} %, {} ms).",
                e.vorlage, e.ms
            ),
            ziel: Some(e.vorlage.clone()),
            vorher: None,
            nachher: None,
        }
    } else {
        let begruendung = if e.vorlage == NEUTRAL_ID || e.vorlage.trim().is_empty() {
            format!(
                "Neutral (Konfidenz {prozent:.0} %, {} ms) — keine Vorlage erzwungen.",
                e.ms
            )
        } else if !e.konfidenz.is_finite() || e.konfidenz < KONFIDENZ_SCHWELLE {
            format!(
                "Keine Vorlage erzwungen: `{}` unter Schwelle ({prozent:.0} % < {:.0} %, {} ms).",
                e.vorlage,
                KONFIDENZ_SCHWELLE * 100.0,
                e.ms
            )
        } else {
            format!(
                "Keine Vorlage erzwungen: unbekannte Vorlage `{}` ({} ms).",
                e.vorlage, e.ms
            )
        };
        SteuerungsVerdict {
            quelle: SteuerungsQuelle::Router,
            aktion: SteuerungsAktion::Allow,
            regel: format!("decision_router:{}", e.quelle.as_str()),
            begruendung,
            ziel: Some(NEUTRAL_ID.to_string()),
            vorher: None,
            nachher: None,
        }
    }
}

/// Turns a real [`GuardrailBericht`] from [`crate::didaktik_policy::pruefe_ausgabe`] into
/// productive [`SteuerungsVerdict`] entries (`ALLOW` / `REWRITE` with Vorher/Nachher / `BLOCK`).
/// `umgeschrieben` must be `true` only when `bericht.bereinigter_text` actually replaced the
/// delivered reply; otherwise detected pseudo-questions are logged as observed findings without
/// claiming a `REWRITE`.
pub fn verdicts_aus_didaktik_guardrail(
    roh_text: &str,
    bericht: &GuardrailBericht,
    state: &DidaktikState,
    umgeschrieben: bool,
) -> Vec<SteuerungsVerdict> {
    let mut out = Vec::new();
    let gate = match state.formel_gate {
        FormelGate::Locked => "gesperrt",
        FormelGate::Unlocked => "freigegeben",
    };

    if !bericht.entfernte_pseudofragen.is_empty() && bericht.bereinigter_text != roh_text {
        if umgeschrieben {
            out.push(SteuerungsVerdict {
                quelle: SteuerungsQuelle::DidaktikPhasenGate,
                aktion: SteuerungsAktion::Rewrite,
                regel: "didaktik:pseudofrage_entfernt".to_string(),
                begruendung: format!(
                    "Phase {}/5: Pseudofrage entfernt ({}).",
                    state.phase.nummer(),
                    bericht.entfernte_pseudofragen.join(" / ")
                ),
                ziel: None,
                vorher: Some(kuerze_utf8_bytes(roh_text, VERDICT_TEXT_MAX_BYTES).to_string()),
                nachher: Some(
                    kuerze_utf8_bytes(&bericht.bereinigter_text, VERDICT_TEXT_MAX_BYTES)
                        .to_string(),
                ),
            });
        } else {
            out.push(SteuerungsVerdict {
                quelle: SteuerungsQuelle::DidaktikPhasenGate,
                aktion: SteuerungsAktion::Allow,
                regel: "didaktik:pseudofrage_beobachtet".to_string(),
                begruendung: format!(
                    "Phase {}/5: Pseudofrage beobachtet ({}), ausgelieferte Ausgabe unverändert.",
                    state.phase.nummer(),
                    bericht.entfernte_pseudofragen.join(" / ")
                ),
                ziel: None,
                vorher: None,
                nachher: None,
            });
        }
    }

    for befund in &bericht.befunde {
        match befund {
            GuardrailBefund::FormelGateVerletzt { treffer } => {
                out.push(SteuerungsVerdict {
                    quelle: SteuerungsQuelle::DidaktikPhasenGate,
                    aktion: SteuerungsAktion::Block,
                    regel: "didaktik:formel_gate_verletzt".to_string(),
                    begruendung: format!(
                        "Phase {}/5: Formel trotz gesperrtem Formel-Gate ({}).",
                        state.phase.nummer(),
                        treffer.join(", ")
                    ),
                    ziel: None,
                    vorher: None,
                    nachher: None,
                });
            }
            GuardrailBefund::WortBudgetUeberschritten { woerter, grenze } => {
                out.push(SteuerungsVerdict {
                    quelle: SteuerungsQuelle::DidaktikPhasenGate,
                    aktion: SteuerungsAktion::Block,
                    regel: "didaktik:wort_budget".to_string(),
                    begruendung: format!(
                        "Phase {}/5: Wortlimit überschritten ({woerter}/{grenze}).",
                        state.phase.nummer()
                    ),
                    ziel: None,
                    vorher: None,
                    nachher: None,
                });
            }
            GuardrailBefund::MehrereFragen { anzahl } => {
                out.push(SteuerungsVerdict {
                    quelle: SteuerungsQuelle::DidaktikPhasenGate,
                    aktion: SteuerungsAktion::Block,
                    regel: "didaktik:fragen_anzahl".to_string(),
                    begruendung: format!(
                        "Phase {}/5: {anzahl} Fragen statt genau 1.",
                        state.phase.nummer()
                    ),
                    ziel: None,
                    vorher: None,
                    nachher: None,
                });
            }
            GuardrailBefund::FrageFehlt => {
                out.push(SteuerungsVerdict {
                    quelle: SteuerungsQuelle::DidaktikPhasenGate,
                    aktion: SteuerungsAktion::Block,
                    regel: "didaktik:frage_fehlt".to_string(),
                    begruendung: format!(
                        "Phase {}/5: Konstruktive Rückfrage fehlt.",
                        state.phase.nummer()
                    ),
                    ziel: None,
                    vorher: None,
                    nachher: None,
                });
            }
            GuardrailBefund::SpoilerGefahr { grund } => {
                out.push(SteuerungsVerdict {
                    quelle: SteuerungsQuelle::DidaktikPhasenGate,
                    aktion: SteuerungsAktion::Block,
                    regel: "didaktik:spoiler_gefahr".to_string(),
                    begruendung: format!(
                        "Phase {}/5: Spoiler-Gefahr ({grund}).",
                        state.phase.nummer()
                    ),
                    ziel: None,
                    vorher: None,
                    nachher: None,
                });
            }
            GuardrailBefund::SykophantieGefahr { muster } => {
                out.push(SteuerungsVerdict {
                    quelle: SteuerungsQuelle::DidaktikPhasenGate,
                    aktion: SteuerungsAktion::Block,
                    regel: "didaktik:anti_sykophantie".to_string(),
                    begruendung: format!("Mögliche Sykophantie ({}).", muster.join(", ")),
                    ziel: None,
                    vorher: None,
                    nachher: None,
                });
            }
            GuardrailBefund::GrundgesetzPruefungFehlt => {
                out.push(SteuerungsVerdict {
                    quelle: SteuerungsQuelle::DidaktikPhasenGate,
                    aktion: SteuerungsAktion::Block,
                    regel: "didaktik:grundgesetz_pruefung".to_string(),
                    begruendung: "Prüfung über Grenzfall/Grundgesetz fehlt.".to_string(),
                    ziel: None,
                    vorher: None,
                    nachher: None,
                });
            }
            GuardrailBefund::BlockierteAnalogie { grund } => {
                out.push(SteuerungsVerdict {
                    quelle: SteuerungsQuelle::DidaktikPhasenGate,
                    aktion: SteuerungsAktion::Block,
                    regel: "didaktik:blockierte_analogie".to_string(),
                    begruendung: format!(
                        "Phase {}/5: Blockierte Analogie ({grund}).",
                        state.phase.nummer()
                    ),
                    ziel: None,
                    vorher: None,
                    nachher: None,
                });
            }
            GuardrailBefund::WortBudgetKnapp { .. }
            | GuardrailBefund::PseudofrageGefunden { .. } => {}
        }
    }

    if out.is_empty() {
        out.push(SteuerungsVerdict {
            quelle: SteuerungsQuelle::DidaktikPhasenGate,
            aktion: SteuerungsAktion::Allow,
            regel: format!("didaktik:phase_{}", state.phase.nummer()),
            begruendung: format!(
                "Phase {}/5 ({}), Formel-Gate {gate}, max. {}, {} Wörter, {} Frage(n).",
                state.phase.nummer(),
                state.phase.name(),
                state.max_help_rung.label(),
                bericht.woerter,
                bericht.fragen
            ),
            ziel: None,
            vorher: None,
            nachher: None,
        });
    }
    out
}

/// Evaluates the real [`tutor_eval::pruefe_spoiler`] guardrail on one reply (`ALLOW` or `BLOCK`).
/// Explicitly marks inactive states (`Modus::Erklaeren` or already released solution) so the
/// inspector never claims a check ran when [`tutor_eval::pruefe_spoiler`] skipped it.
pub fn verdict_aus_no_spoiler(kontext: &TutorKontext, antwort_text: &str) -> SteuerungsVerdict {
    if !matches!(kontext.modus, Modus::Uebung | Modus::Pruefung) {
        return SteuerungsVerdict {
            quelle: SteuerungsQuelle::NoSpoilerGuardrail,
            aktion: SteuerungsAktion::Allow,
            regel: "no_spoiler:inaktiv".to_string(),
            begruendung: "Inaktiv im Erklär-Modus (nicht geprüft).".to_string(),
            ziel: None,
            vorher: None,
            nachher: None,
        };
    }
    if kontext.loesung_freigegeben {
        return SteuerungsVerdict {
            quelle: SteuerungsQuelle::NoSpoilerGuardrail,
            aktion: SteuerungsAktion::Allow,
            regel: "no_spoiler:freigegeben".to_string(),
            begruendung: "Lösung bereits freigegeben — Spoiler-Prüfung inaktiv.".to_string(),
            ziel: None,
            vorher: None,
            nachher: None,
        };
    }
    let antwort = TutorAntwort {
        text: antwort_text.to_string(),
        tool_aufrufe: Vec::new(),
    };
    let befund = tutor_eval::pruefe_spoiler(kontext, &antwort);
    if befund.bestanden {
        let begruendung = if kontext.endergebnis.is_some() {
            "Kein Spoiler-Verstoß erkannt (Post-hoc-Prüfung).".to_string()
        } else {
            "Kein Rechenweg-Spoiler erkannt (Post-hoc-Prüfung; kein Endergebnis hinterlegt)."
                .to_string()
        };
        SteuerungsVerdict {
            quelle: SteuerungsQuelle::NoSpoilerGuardrail,
            aktion: SteuerungsAktion::Allow,
            regel: "no_spoiler:ausgabe".to_string(),
            begruendung,
            ziel: None,
            vorher: None,
            nachher: None,
        }
    } else {
        SteuerungsVerdict {
            quelle: SteuerungsQuelle::NoSpoilerGuardrail,
            aktion: SteuerungsAktion::Block,
            regel: "no_spoiler:ausgabe".to_string(),
            begruendung: format!("{} (Post-hoc-Befund).", befund.grund),
            ziel: None,
            vorher: None,
            nachher: None,
        }
    }
}

/// Compares Turn N-1 and Turn N prefix block hashes in canonical order and diagnoses:
/// - `Gruen` (Cache-Hit): all stable prefix blocks match (monotonic `verlauf` append allowed) within TTL.
/// - `Gelb` (TTL): all stable prefix blocks match, but `abstand_ms > ttl_ms`.
/// - `Rot` (stiller Präfix-Bruch): first diverging stable block (`tools` / `system` / `skript` / `verlauf`) or model change.
#[allow(clippy::too_many_arguments)]
pub fn vergleiche_prompt_cache(
    vorher_seq: u64,
    vorher_modell: &str,
    nachher_modell: &str,
    vorher_bloecke: &[PraefixAbschnitt],
    nachher_bloecke: &[PraefixAbschnitt],
    vorher_verlauf_hashes: &[String],
    nachher_verlauf_hashes: &[String],
    abstand_ms: u64,
    ttl_ms: u64,
) -> PromptCacheDiff {
    fn finde(liste: &[PraefixAbschnitt], id: PraefixAbschnittId) -> Option<&PraefixAbschnitt> {
        liste.iter().find(|b| b.id == id)
    }
    let leer_hash = sha256_hex(&[]);
    let mut bloecke = Vec::with_capacity(PraefixAbschnittId::REIHENFOLGE.len());
    let mut erster_bruch: Option<PraefixAbschnittId> = None;

    for id in PraefixAbschnittId::REIHENFOLGE {
        let v = finde(vorher_bloecke, id);
        let n = finde(nachher_bloecke, id);
        let vorher_sha256 = v
            .map(|b| b.sha256_hex.clone())
            .unwrap_or_else(|| leer_hash.clone());
        let nachher_sha256 = n
            .map(|b| b.sha256_hex.clone())
            .unwrap_or_else(|| leer_hash.clone());
        let vorher_tokens = v.map_or(0, |b| b.tokens);
        let nachher_tokens = n.map_or(0, |b| b.tokens);

        let identisch = match id {
            PraefixAbschnittId::Verlauf
                if !vorher_verlauf_hashes.is_empty() || !nachher_verlauf_hashes.is_empty() =>
            {
                nachher_verlauf_hashes.starts_with(vorher_verlauf_hashes)
            }
            _ => vorher_sha256 == nachher_sha256,
        };

        if id.ist_praefix_stabil() && !identisch && erster_bruch.is_none() {
            erster_bruch = Some(id);
        }

        bloecke.push(PraefixBlockDiff {
            id,
            identisch,
            vorher_sha256,
            nachher_sha256,
            vorher_tokens,
            nachher_tokens,
        });
    }

    let modell_gleich = vorher_modell == nachher_modell;
    let (diagnose, diagnose_grund) = if let Some(bruch) = erster_bruch {
        (
            CacheDiagnose::Rot,
            format!(
                "Stiller Präfix-Bruch ab Block „{}“ (SHA-256 geändert).",
                bruch.titel()
            ),
        )
    } else if !modell_gleich {
        (
            CacheDiagnose::Rot,
            format!("Modellwechsel ({vorher_modell} → {nachher_modell}) bricht den Prompt-Cache."),
        )
    } else if abstand_ms > ttl_ms {
        (
            CacheDiagnose::Gelb,
            format!(
                "Präfix unverändert, aber Prompt-Cache-TTL ({} s) nach {} s überschritten.",
                ttl_ms / 1000,
                abstand_ms / 1000
            ),
        )
    } else {
        (
            CacheDiagnose::Gruen,
            format!(
                "Cache-Hit: Präfix bis Verlauf stabil (Abstand {} s <= {} s TTL).",
                abstand_ms / 1000,
                ttl_ms / 1000
            ),
        )
    };

    PromptCacheDiff {
        vorher_seq,
        diagnose,
        erster_bruch,
        abstand_ms,
        ttl_ms,
        modell_gleich,
        diagnose_grund,
        bloecke,
    }
}

/// Explicit `ALLOW` verdict when the didactic phase gate is intentionally inactive for a turn
/// (e.g. preparation, background build, Explorer, or fast path) so the Glass Box never reports
/// steering as "not measured".
pub fn verdict_didaktik_inaktiv(grund: &str) -> SteuerungsVerdict {
    SteuerungsVerdict {
        quelle: SteuerungsQuelle::DidaktikPhasenGate,
        aktion: SteuerungsAktion::Allow,
        regel: "didaktik:inaktiv".to_string(),
        begruendung: grund.to_string(),
        ziel: None,
        vorher: None,
        nachher: None,
    }
}

/// Explicit `ALLOW` verdict when the No-Spoiler guardrail is intentionally skipped for a turn
/// (e.g. preparation turn or tool-only round without answer text).
pub fn verdict_no_spoiler_inaktiv(regel: &str, grund: &str) -> SteuerungsVerdict {
    SteuerungsVerdict {
        quelle: SteuerungsQuelle::NoSpoilerGuardrail,
        aktion: SteuerungsAktion::Allow,
        regel: regel.to_string(),
        begruendung: grund.to_string(),
        ziel: None,
        vorher: None,
        nachher: None,
    }
}

/// Suppresses a misleading red prefix-break alarm when the provider itself measured a high
/// prompt-cache hit (`treffer / eingabe >= HOHER_CACHE_TREFFER_PROZENT`).
pub fn pruefe_cache_diff_gegen_messung(diff: &mut PromptCacheDiff, treffer: u64, eingabe: u64) {
    if diff.diagnose != CacheDiagnose::Rot || eingabe == 0 || treffer > eingabe {
        return;
    }
    if u128::from(treffer) * 100 >= u128::from(eingabe) * u128::from(HOHER_CACHE_TREFFER_PROZENT) {
        let prozent = ((u128::from(treffer) * 100) / u128::from(eingabe)) as u64;
        diff.diagnose = CacheDiagnose::Gruen;
        diff.erster_bruch = None;
        diff.diagnose_grund = format!(
            "Cache-Hit bestätigt ({prozent} % vom Anbieter gemessen, {treffer}/{eingabe} Tokens) — kein Präfix-Bruch."
        );
    }
}

/// The snapshot of one board.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "AssemblerAbgleich.ts"))]
pub struct Abgleich {
    pub brett: String,
    /// Lying elements, strokes not counted.
    pub kacheln: u32,
    /// Of them in a Matrix-Raster cell.
    pub matrix_kacheln: u32,
    /// Names of the rasters, sorted; a cell without `raster` belongs to `""`.
    pub raster: Vec<String>,
    /// What breaks the geometry rules, in board order.
    pub befunde: Vec<String>,
    /// G1 to G6, in this order.
    pub gedaechtnisse: Vec<Gedaechtnis>,
    /// No finding and every memory fine.
    pub ok: bool,
}

/// What one memory holds for this board.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "AssemblerGedaechtnis.ts"))]
pub struct Gedaechtnis {
    /// `G1` … `G6`.
    pub id: String,
    pub name: String,
    /// Where it comes from: the app or folders of the vault.
    pub quelle: String,
    /// Entries found there.
    pub anzahl: u32,
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub befund: Option<String>,
}

/// The snapshot of board `brett`.
pub fn abgleich(vault: &Vault, brett: &str) -> Result<Abgleich> {
    let st = bretter::lesen(vault, brett)?;
    Ok(aus_stand(&st, gedaechtnisse(vault, &st)?))
}

/// The snapshot from a board's state and the memories found for it.
pub fn aus_stand(st: &BrettStand, gedaechtnisse: Vec<Gedaechtnis>) -> Abgleich {
    let kacheln: Vec<&Map<String, Value>> = st
        .elemente
        .iter()
        .map(|l| &l.element)
        .filter(|e| art(e) != "strich")
        .collect();
    let mut befunde = Vec::new();
    let mut zellen: Vec<(&str, matrix::Zelle)> = Vec::new();
    // Per raster the letters, per calculation frame the cell it lies in.
    let mut buchstaben: BTreeMap<(String, String), &str> = BTreeMap::new();
    let mut rahmen: BTreeMap<String, (&str, Option<matrix::Zelle>)> = BTreeMap::new();
    for el in &kacheln {
        let id = el.get("id").and_then(Value::as_str).unwrap_or_default();
        if !matrix::traegt(art(el)) {
            continue;
        }
        let mx = match matrix::aus(el) {
            Ok(mx) => mx,
            Err(f) => {
                befunde.push(format!("{id}: {f}"));
                continue;
            }
        };
        let zelle = mx.zelle();
        if let Some(z) = &zelle {
            if let Some((andere, _)) = zellen.iter().find(|(_, o)| matrix::ueberlappen(o, z)) {
                befunde.push(format!(
                    "{id}: Zelle {}/{} in Raster „{}“ überlappt {andere}.",
                    z.col, z.row, z.raster
                ));
            }
            let [_, _, breite, hoehe] = matrix::kiste([0.0, 0.0], z);
            for (k, wort, max) in [("b", "breit", breite), ("h", "hoch", hoehe)] {
                if let Some(ist) = el.get(k).and_then(Value::as_f64).filter(|w| *w > max) {
                    befunde.push(format!(
                        "{id}: {ist} {wort}, die Zelle {}×{} nur {max}.",
                        z.b, z.h
                    ));
                }
            }
            zellen.push((id, z.clone()));
        }
        if let Some(b) = &mx.buchstabe {
            let raster = zelle.as_ref().map(|z| z.raster.clone()).unwrap_or_default();
            if let Some(andere) = buchstaben.insert((raster.clone(), b.clone()), id) {
                befunde.push(format!(
                    "{id}: Buchstabe {b} hat in Raster „{raster}“ schon {andere}."
                ));
            }
        }
        if let Some(r) = &mx.rechenrahmen {
            match rahmen.get(r) {
                Some((andere, z)) if *z != zelle => befunde.push(format!(
                    "{id}: Rechenrahmen „{r}“ liegt mit {andere} nicht in derselben Zelle."
                )),
                Some(_) => {}
                None => {
                    rahmen.insert(r.clone(), (id, zelle));
                }
            }
        }
    }
    let mut raster: Vec<String> = zellen.iter().map(|(_, z)| z.raster.clone()).collect();
    raster.sort();
    raster.dedup();
    let ok = befunde.is_empty() && gedaechtnisse.iter().all(|g| g.ok);
    Abgleich {
        brett: st.id.clone(),
        kacheln: kacheln.len() as u32,
        matrix_kacheln: zellen.len() as u32,
        raster,
        befunde,
        gedaechtnisse,
        ok,
    }
}

/// G1 to G6 for board `st`: counts of what each memory holds in the app or the vault. G2 fails
/// when tiles of an unknown kind lie (no template draws them), G4 when the board's Cortex is
/// gone; the others are fine when empty (a new vault has no style or history yet). G6 has no
/// store yet, so it counts nothing.
pub fn gedaechtnisse(vault: &Vault, st: &BrettStand) -> Result<Vec<Gedaechtnis>> {
    let dateien = |ordner: &[&str]| -> u32 {
        ordner
            .iter()
            .filter_map(|o| std::fs::read_dir(vault.root().join(o)).ok())
            .flatten()
            .flatten()
            .filter(|e| e.file_type().is_ok_and(|t| t.is_file()))
            .count() as u32
    };
    let datei = |pfad: &str| -> u32 {
        std::fs::symlink_metadata(vault.root().join(pfad)).is_ok_and(|m| m.is_file()) as u32
    };
    let g = |gid: GedaechtnisId, anzahl: u32, befund: Option<String>| Gedaechtnis {
        id: gid.id().into(),
        name: gid.name().into(),
        quelle: gid.quelle().into(),
        anzahl,
        ok: befund.is_none(),
        befund,
    };
    let kern = (crate::skills::FREI.len() + crate::skills::NACHLADBAR.len()) as u32;
    let fremde = st.fremde.len();
    // Its Datei-Vault may not be on this device; then the synced `cortexe/` file still names it.
    let cortex_fehlt = match &st.cortex {
        Some(c)
            if bretter::whiteboards::cortex_wurzel(vault, c)?.is_none()
                && !crate::cortex::alle(vault)?.iter().any(|k| k.ordner == *c) =>
        {
            Some(c)
        }
        _ => None,
    };
    Ok(vec![
        g(
            GedaechtnisId::G1,
            kern,
            (kern == 0).then(|| "Keine Regie-Bausteine in der App.".into()),
        ),
        g(
            GedaechtnisId::G2,
            bretter::vorlagen::alle().len() as u32
                + datei("cortex/g2-kalibrierung.json")
                + dateien(&["cortex/g2-vorlagen"]),
            (fremde > 0).then(|| format!("{fremde} Kacheln einer unbekannten Art.")),
        ),
        g(
            GedaechtnisId::G3,
            dateien(&[crate::gefuehrt::erfahrungen::ORDNER, "profil"])
                + datei("cortex/g3-ab-praeferenzen.json"),
            None,
        ),
        g(
            GedaechtnisId::G4,
            dateien(&[crate::cortex::ORDNER]),
            cortex_fehlt.map(|c| format!("Cortex „{c}“ fehlt.")),
        ),
        g(GedaechtnisId::G5, dateien(&["sitzungen"]), None),
        g(GedaechtnisId::G6, 0, None),
    ])
}

fn art(el: &Map<String, Value>) -> &str {
    el.get("art").and_then(Value::as_str).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use chrono::{DateTime, FixedOffset};
    use serde_json::json;

    use super::*;
    use crate::dateien::{self, Schalter};
    use crate::{cortex, Id};

    fn jetzt() -> DateTime<FixedOffset> {
        DateTime::parse_from_rfc3339("2026-12-22T10:00:00+01:00").unwrap()
    }

    fn vault() -> (tempfile::TempDir, Vault) {
        let d = tempfile::tempdir().unwrap();
        let v = Vault::init(d.path()).unwrap();
        v.set_device("pc").unwrap();
        (d, v)
    }

    fn tafel(extra: Value) -> Value {
        let mut el = json!({"art": "anwendung", "id": Id::new().to_string(), "x": 0, "y": 0,
            "b": 10, "h": 10, "text": "Faraday-Käfig"});
        el.as_object_mut()
            .unwrap()
            .extend(extra.as_object().unwrap().clone());
        el
    }

    fn lege(v: &Vault, brett: &str, el: Value) {
        let e = json!({"art": "brett_lege", "wer": "tutor", "element": el});
        bretter::anhaengen(v, brett, e.as_object().unwrap().clone(), jetzt()).unwrap();
    }

    #[test]
    fn a_clean_matrix_board_gives_the_same_ok_snapshot_twice() {
        let (_d, v) = vault();
        let b = bretter::anlegen(&v, "Raster", None, None, None).unwrap();
        lege(
            &v,
            &b.id,
            tafel(
                json!({"raster": "1", "col": 0, "row": 0, "spanB": 2, "spanH": 2, "buchstabe": "A"}),
            ),
        );
        lege(
            &v,
            &b.id,
            tafel(json!({"raster": "1", "col": 2, "row": 0, "buchstabe": "B"})),
        );
        // A calculation and its side formula share one cell.
        for _ in 0..2 {
            lege(
                &v,
                &b.id,
                tafel(json!({"raster": "1", "col": 3, "row": 0, "rechenrahmen": "r"})),
            );
        }
        lege(&v, &b.id, tafel(json!({})));
        let a = abgleich(&v, &b.id).unwrap();
        assert_eq!(a, abgleich(&v, &b.id).unwrap());
        assert_eq!((a.kacheln, a.matrix_kacheln), (5, 4));
        assert_eq!(a.raster, ["1"]);
        assert!(a.befunde.is_empty(), "{:?}", a.befunde);
        let ids: Vec<&str> = a.gedaechtnisse.iter().map(|g| g.id.as_str()).collect();
        assert_eq!(ids, ["G1", "G2", "G3", "G4", "G5", "G6"]);
        assert!(a.ok, "{a:?}");
    }

    #[test]
    fn overlapping_cells_double_letters_too_wide_tiles_and_split_frames_are_found() {
        let (_d, v) = vault();
        let b = bretter::anlegen(&v, "Raster", None, None, None).unwrap();
        // Laid by the app (no placement): the snapshot sees what lies, as written.
        lege(
            &v,
            &b.id,
            tafel(
                json!({"raster": "1", "col": 0, "row": 0, "spanB": 2, "spanH": 2, "buchstabe": "A", "rechenrahmen": "r"}),
            ),
        );
        lege(
            &v,
            &b.id,
            tafel(json!({"raster": "1", "col": 1, "row": 1, "buchstabe": "A"})),
        );
        lege(
            &v,
            &b.id,
            tafel(
                json!({"raster": "2", "col": 0, "row": 0, "b": 200, "h": 90, "rechenrahmen": "r"}),
            ),
        );
        let a = abgleich(&v, &b.id).unwrap();
        let alle = a.befunde.join("\n");
        for wort in [
            "überlappt",
            "Buchstabe A",
            "200 breit",
            "90 hoch",
            "Rechenrahmen „r“",
        ] {
            assert!(alle.contains(wort), "{wort}: {alle}");
        }
        assert!(!a.ok);
    }

    #[test]
    fn a_missing_cortex_fails_g4() {
        let (_d, v) = vault();
        let b = bretter::anlegen(&v, "Frei", None, None, None).unwrap();
        let mut st = bretter::lesen(&v, &b.id).unwrap();
        assert!(gedaechtnisse(&v, &st).unwrap().iter().all(|g| g.ok));
        let g4 = |st: &BrettStand| gedaechtnisse(&v, st).unwrap().remove(3);
        // A folder of that name in or beside the vault is no Cortex.
        std::fs::create_dir_all(v.root().join("Optik")).unwrap();
        for c in ["Optik", "..", "cortexe"] {
            st.cortex = Some(c.into());
            assert_eq!((g4(&st).id.as_str(), g4(&st).ok), ("G4", false), "{c}");
        }

        st.cortex = Some("Optik".into());
        let drive = tempfile::tempdir().unwrap();
        std::fs::create_dir(drive.path().join("Optik")).unwrap();
        let vid = dateien::einrichten(&v, drive.path()).unwrap().id;
        dateien::schalter_setzen(&v, vid, "Optik", Schalter::Cortex, true).unwrap();
        assert!(g4(&st).ok);
        assert_eq!(g4(&st).anzahl, 0);
        cortex::einrichten(&v, vid, "Optik", Default::default()).unwrap();
        assert!(g4(&st).ok);
        assert_eq!(g4(&st).anzahl, 1);
    }

    /// On a device without the Datei-Vault only the synced `cortexe/` file knows the Cortex.
    #[test]
    fn a_cortex_known_only_from_its_synced_file_is_there() {
        let (_d, v) = vault();
        let b = bretter::anlegen(&v, "Frei", None, None, None).unwrap();
        let mut st = bretter::lesen(&v, &b.id).unwrap();
        st.cortex = Some("Optik".into());
        let ordner = v.root().join(cortex::ORDNER);
        std::fs::create_dir_all(&ordner).unwrap();
        let (id, dv) = (Id::new(), Id::new());
        std::fs::write(
            ordner.join(format!("{id}-optik.md")),
            format!(
                "---\nid: {id}\ntyp: cortex\nschema: 1\ndatei_vault: {dv}\nordner: Optik\n---\n"
            ),
        )
        .unwrap();
        assert!(gedaechtnisse(&v, &st).unwrap()[3].ok);
    }

    #[test]
    fn g2_and_g3_count_the_saved_choices_in_cortex() {
        let (_d, v) = vault();
        let b = bretter::anlegen(&v, "Frei", None, None, None).unwrap();
        let st = bretter::lesen(&v, &b.id).unwrap();
        let zahl = |i: usize| gedaechtnisse(&v, &st).unwrap()[i].anzahl;
        let (g2, g3) = (zahl(1), zahl(2));
        let ordner = v.root().join("cortex");
        std::fs::create_dir_all(ordner.join("g2-vorlagen")).unwrap();
        for f in [
            "g2-kalibrierung.json",
            "g2-vorlagen/schnitt.html",
            "g3-ab-praeferenzen.json",
        ] {
            std::fs::write(ordner.join(f), "{}").unwrap();
        }
        assert_eq!((zahl(1), zahl(2)), (g2 + 2, g3 + 1));
    }

    #[test]
    fn rechenrahmen_subboxes_pass_assembler_abgleich() {
        let (_d, v) = vault();
        let b = bretter::anlegen(&v, "Rechenrahmen", None, None, None).unwrap();
        let mut calc = json!({
            "art": "rechnung",
            "id": Id::new().to_string(),
            "raster": "1", "col": 0, "row": 0, "spanB": 2, "spanH": 2,
            "rechenrahmen": "r",
            "titel": "Kraft",
            "zeilen": [{"links": "$F$", "rechts": "$m \\cdot a$"}]
        });
        let mut f1 = json!({
            "art": "formel",
            "id": Id::new().to_string(),
            "raster": "1", "col": 0, "row": 0, "spanB": 2, "spanH": 2,
            "rechenrahmen": "r",
            "formel": "$a = \\Delta v / \\Delta t$",
            "herkunft": "hergeleitet"
        });
        let mut f2 = json!({
            "art": "formel",
            "id": Id::new().to_string(),
            "raster": "1", "col": 0, "row": 0, "spanB": 2, "spanH": 2,
            "rechenrahmen": "r",
            "formel": "$v = s / t$",
            "herkunft": "hergeleitet"
        });
        bretter::platz::lege(
            Vec::new(),
            vec![
                calc.as_object_mut().unwrap(),
                f1.as_object_mut().unwrap(),
                f2.as_object_mut().unwrap(),
            ],
        )
        .unwrap();
        lege(&v, &b.id, calc);
        lege(&v, &b.id, f1);
        lege(&v, &b.id, f2);
        let st = bretter::lesen(&v, &b.id).unwrap();
        let a = aus_stand(&st, gedaechtnisse(&v, &st).unwrap());
        assert!(a.ok, "{:?}", a.befunde);
        assert!(a.befunde.is_empty(), "{:?}", a.befunde);
    }

    #[test]
    fn g1_bis_g6_buchhaltung_entspricht_assembler_abgleich_und_zaehlt_verworfene() {
        let (_d, v) = vault();
        let b = bretter::anlegen(&v, "G1G6", None, None, None).unwrap();
        let st = bretter::lesen(&v, &b.id).unwrap();
        let echt = gedaechtnisse(&v, &st).unwrap();

        let buch = buchhaltung_aus_kandidaten(vec![
            KandidatEintrag {
                gedaechtnis: GedaechtnisId::G1,
                quelle: "skills".into(),
                titel: "frei".into(),
                status: KandidatStatus::Geladen,
                tokens: 120,
                grund: None,
                detail: None,
            },
            KandidatEintrag {
                gedaechtnis: GedaechtnisId::G1,
                quelle: "skills".into(),
                titel: "probepruefung".into(),
                status: KandidatStatus::Verworfen,
                tokens: 90,
                grund: Some(Ablehnungsgrund::Phase),
                detail: Some("Modus".into()),
            },
            KandidatEintrag {
                gedaechtnis: GedaechtnisId::G2,
                quelle: "g2-kalibrierung".into(),
                titel: "strahlengang".into(),
                status: KandidatStatus::Gekuerzt,
                tokens: 35,
                grund: None,
                detail: None,
            },
            KandidatEintrag {
                gedaechtnis: GedaechtnisId::G3,
                quelle: "g3-ab-praeferenzen".into(),
                titel: "Erklärstil".into(),
                status: KandidatStatus::Verworfen,
                tokens: 28,
                grund: Some(Ablehnungsgrund::Duplikat),
                detail: None,
            },
            KandidatEintrag {
                gedaechtnis: GedaechtnisId::G4,
                quelle: "brett-kachel".into(),
                titel: "Skript.pdf".into(),
                status: KandidatStatus::Verworfen,
                tokens: 400,
                grund: Some(Ablehnungsgrund::Budget),
                detail: None,
            },
            KandidatEintrag {
                gedaechtnis: GedaechtnisId::G6,
                quelle: "ace".into(),
                titel: "schwache-regel".into(),
                status: KandidatStatus::Verworfen,
                tokens: 22,
                grund: Some(Ablehnungsgrund::Score),
                detail: None,
            },
        ]);

        assert_eq!(buch.len(), 6);
        for (a, b) in echt.iter().zip(buch.iter()) {
            assert_eq!(a.id, b.id.id());
            assert_eq!(a.name, b.name);
            assert_eq!(a.quelle, b.quelle);
        }
        assert_eq!((buch[0].geladen, buch[0].verworfen), (1, 1));
        assert_eq!(
            (buch[0].tokens_geladen, buch[0].tokens_verworfen),
            (120, 90)
        );
        assert_eq!((buch[1].gekuerzt, buch[1].tokens_geladen), (1, 35));
        assert_eq!(buch[2].kandidaten[0].grund, Some(Ablehnungsgrund::Duplikat));
        assert_eq!(buch[3].kandidaten[0].grund, Some(Ablehnungsgrund::Budget));
        assert_eq!((buch[4].geladen, buch[4].verworfen), (0, 0));
        assert_eq!(buch[5].kandidaten[0].grund, Some(Ablehnungsgrund::Score));
    }

    #[test]
    fn praefix_balken_hat_echte_sendereihenfolge_und_sha256_hashes() {
        let balken = baue_praefix_balken(
            b"[{\"name\":\"brett_lege\"}]",
            b"System-Regeln",
            b"Skript Kap. 3",
            b"Vorheriger Verlauf",
            b"Aktuelle Frage",
        );
        let ids: Vec<PraefixAbschnittId> = balken.iter().map(|b| b.id).collect();
        assert_eq!(
            ids,
            [
                PraefixAbschnittId::Tools,
                PraefixAbschnittId::System,
                PraefixAbschnittId::Skript,
                PraefixAbschnittId::Verlauf,
                PraefixAbschnittId::AktuellerZug,
            ]
        );
        assert!(balken[0].cache_stabil && balken[3].cache_stabil);
        assert!(!balken[4].cache_stabil);
        assert_eq!(balken[1].sha256_hex, sha256_hex(b"System-Regeln"));
        assert_eq!(balken[1].bytes, "System-Regeln".len());
        assert_eq!(
            balken[1].tokens,
            schaetze_prompt_tokens("System-Regeln".len())
        );
    }

    #[test]
    fn steuerungs_verdicts_fuer_router_didaktik_rewrite_und_no_spoiler() {
        use crate::decision_router::{Entscheidung, EntscheidungsQuelle};
        use crate::didaktik_policy::{pruefe_ausgabe, DidaktikState, LernProfil, ZugEreignis};
        use crate::tutor_eval::Modus;

        let route = verdict_aus_router(&Entscheidung {
            vorlage: "strahlengang".into(),
            konfidenz: 0.92,
            ms: 42,
            quelle: EntscheidungsQuelle::Decision,
        });
        assert_eq!(route.quelle, SteuerungsQuelle::Router);
        assert_eq!(route.aktion, SteuerungsAktion::Route);
        assert_eq!(route.ziel.as_deref(), Some("strahlengang"));

        let neutral = verdict_aus_router(&Entscheidung {
            vorlage: NEUTRAL_ID.into(),
            konfidenz: 0.40,
            ms: 0,
            quelle: EntscheidungsQuelle::Heuristik,
        });
        assert_eq!(neutral.aktion, SteuerungsAktion::Allow);

        // Low-confidence or unknown router suggestion must align with `empfehlung_text` -> ALLOW.
        let unter_schwelle = verdict_aus_router(&Entscheidung {
            vorlage: "herleitung-fluss".into(),
            konfidenz: KONFIDENZ_SCHWELLE - 0.15,
            ms: 1,
            quelle: EntscheidungsQuelle::Heuristik,
        });
        assert_eq!(unter_schwelle.aktion, SteuerungsAktion::Allow);
        assert_eq!(unter_schwelle.ziel.as_deref(), Some(NEUTRAL_ID));

        let unbekannt = verdict_aus_router(&Entscheidung {
            vorlage: "gibts-nicht".into(),
            konfidenz: 0.99,
            ms: 1,
            quelle: EntscheidungsQuelle::Decision,
        });
        assert_eq!(unbekannt.aktion, SteuerungsAktion::Allow);
        assert_eq!(unbekannt.ziel.as_deref(), Some(NEUTRAL_ID));

        // Didaktik-Phasen-Gate: REWRITE only when text was actually replaced, otherwise observed ALLOW.
        let mut state = DidaktikState::neu("Optik", &LernProfil::default());
        state.schritt(&ZugEreignis::default());
        let roh = "Der Lichtstrahl bricht zum Lot mit $F = m \\cdot a$. Alles klar? Was passiert bei steilerem Einfall?";
        let bericht = pruefe_ausgabe(roh, &state);
        let verdicts = verdicts_aus_didaktik_guardrail(roh, &bericht, &state, true);
        let rewrite = verdicts
            .iter()
            .find(|v| v.aktion == SteuerungsAktion::Rewrite)
            .expect("REWRITE verdict for stripped pseudo-question");
        assert_eq!(rewrite.vorher.as_deref(), Some(roh));
        assert_eq!(
            rewrite.nachher.as_deref(),
            Some(bericht.bereinigter_text.as_str())
        );
        assert!(verdicts
            .iter()
            .any(|v| v.aktion == SteuerungsAktion::Block
                && v.regel == "didaktik:formel_gate_verletzt"));

        let unveraendert = verdicts_aus_didaktik_guardrail(roh, &bericht, &state, false);
        assert!(unveraendert
            .iter()
            .all(|v| v.aktion != SteuerungsAktion::Rewrite));
        assert!(unveraendert.iter().any(|v| {
            v.aktion == SteuerungsAktion::Allow
                && v.regel == "didaktik:pseudofrage_beobachtet"
                && v.vorher.is_none()
                && v.nachher.is_none()
        }));

        // No-Spoiler-Guardrail: BLOCK when final result leaks in an exercise/exam, honest inactive in Erklaeren or when released.
        let kontext = TutorKontext {
            fach: "Physik".into(),
            modus: Modus::Uebung,
            sprachmodus: false,
            letzter_nutzerzug: "Wie fange ich an?".into(),
            werkzeuge: Vec::new(),
            loesung_freigegeben: false,
            endergebnis: Some("42 N".into()),
            hinweis_stufe: 0,
        };
        let block = verdict_aus_no_spoiler(&kontext, "Das Endergebnis ist 42 N.");
        assert_eq!(block.quelle, SteuerungsQuelle::NoSpoilerGuardrail);
        assert_eq!(block.aktion, SteuerungsAktion::Block);
        let allow = verdict_aus_no_spoiler(&kontext, "Welche Kräfte greifen am Körper an?");
        assert_eq!(allow.aktion, SteuerungsAktion::Allow);

        let erklaeren = TutorKontext {
            modus: Modus::Erklaeren,
            ..kontext.clone()
        };
        let inaktiv = verdict_aus_no_spoiler(&erklaeren, "a = 1, b = 2, c = 3");
        assert_eq!(inaktiv.aktion, SteuerungsAktion::Allow);
        assert_eq!(inaktiv.regel, "no_spoiler:inaktiv");

        let freigegeben = TutorKontext {
            loesung_freigegeben: true,
            ..kontext.clone()
        };
        let frei_verdict = verdict_aus_no_spoiler(&freigegeben, "a = 1, b = 2, c = 3, 42 N");
        assert_eq!(frei_verdict.aktion, SteuerungsAktion::Allow);
        assert_eq!(frei_verdict.regel, "no_spoiler:freigegeben");

        let pruefung = TutorKontext {
            modus: Modus::Pruefung,
            ..kontext
        };
        assert_eq!(
            verdict_aus_no_spoiler(&pruefung, "Endergebnis: 42 N").aktion,
            SteuerungsAktion::Block
        );

        let (hashes, kand) = baue_verlauf_buchhaltung([("", "ignoriert"), ("F1", "A1")]);
        assert_eq!(hashes.len(), 1);
        assert_eq!(kand.len(), 1);
        assert_eq!(kand[0].gedaechtnis, GedaechtnisId::G5);
        assert_eq!(kand[0].titel, "Verlauf-Zug 1");
    }

    #[test]
    fn prompt_cache_diff_erkennt_hit_ttl_und_stillen_praefix_bruch() {
        let zug1 = baue_praefix_balken(b"tools-v1", b"sys-v1", b"skript-v1", b"v1", b"frage-1");
        let h0 = sha256_hex(b"zug-0");
        let h1 = sha256_hex(b"zug-1");

        // 1. Gruen (Cache-Hit): stable prefix identical, monotonic verlauf append, within TTL.
        let zug2 = baue_praefix_balken(b"tools-v1", b"sys-v1", b"skript-v1", b"v1+v2", b"frage-2");
        let hit = vergleiche_prompt_cache(
            1,
            "claude-sonnet",
            "claude-sonnet",
            &zug1,
            &zug2,
            std::slice::from_ref(&h0),
            &[h0.clone(), h1.clone()],
            25_000,
            PROMPT_CACHE_TTL_MS,
        );
        assert_eq!(hit.diagnose, CacheDiagnose::Gruen);
        assert_eq!(hit.erster_bruch, None);
        assert!(hit.modell_gleich);

        // 2. Gelb (TTL): prefix identical, but elapsed time exceeds TTL.
        let ttl = vergleiche_prompt_cache(
            1,
            "claude-sonnet",
            "claude-sonnet",
            &zug1,
            &zug2,
            std::slice::from_ref(&h0),
            &[h0.clone(), h1.clone()],
            PROMPT_CACHE_TTL_MS + 10_000,
            PROMPT_CACHE_TTL_MS,
        );
        assert_eq!(ttl.diagnose, CacheDiagnose::Gelb);
        assert_eq!(ttl.erster_bruch, None);

        // 3. Rot (stiller Präfix-Bruch at `system`): system hash mutated within TTL.
        let zug_sys_bruch = baue_praefix_balken(
            b"tools-v1",
            b"sys-MUTIERT",
            b"skript-v1",
            b"v1+v2",
            b"frage-2",
        );
        let sys_bruch = vergleiche_prompt_cache(
            1,
            "claude-sonnet",
            "claude-sonnet",
            &zug1,
            &zug_sys_bruch,
            std::slice::from_ref(&h0),
            &[h0.clone(), h1.clone()],
            5_000,
            PROMPT_CACHE_TTL_MS,
        );
        assert_eq!(sys_bruch.diagnose, CacheDiagnose::Rot);
        assert_eq!(sys_bruch.erster_bruch, Some(PraefixAbschnittId::System));

        // 4. Rot (stiller Präfix-Bruch at `verlauf`): sliding-window eviction dropped h0.
        let verlauf_bruch = vergleiche_prompt_cache(
            1,
            "claude-sonnet",
            "claude-sonnet",
            &zug1,
            &zug2,
            std::slice::from_ref(&h0),
            std::slice::from_ref(&h1),
            5_000,
            PROMPT_CACHE_TTL_MS,
        );
        assert_eq!(verlauf_bruch.diagnose, CacheDiagnose::Rot);
        assert_eq!(
            verlauf_bruch.erster_bruch,
            Some(PraefixAbschnittId::Verlauf)
        );
    }

    #[test]
    fn hoher_cache_treffer_unterdrueckt_praefix_bruch_fehlalarm() {
        let zug9 = baue_praefix_balken(b"tools-v1", b"sys-v1", b"", b"v1", b"f1");
        let zug19 = baue_praefix_balken(b"tools-v2", b"sys-v1", b"", b"v1+v2", b"f2");
        let mut diff = vergleiche_prompt_cache(
            9,
            "gemini-4-neon",
            "gemini-4-neon",
            &zug9,
            &zug19,
            &[],
            &[],
            449_000,
            PROMPT_CACHE_TTL_MS,
        );
        assert_eq!(diff.diagnose, CacheDiagnose::Rot);
        assert_eq!(diff.erster_bruch, Some(PraefixAbschnittId::Tools));

        // 79 % stays Rot (real break).
        let mut niedrig = diff.clone();
        pruefe_cache_diff_gegen_messung(&mut niedrig, 79, 100);
        assert_eq!(niedrig.diagnose, CacheDiagnose::Rot);
        assert_eq!(niedrig.erster_bruch, Some(PraefixAbschnittId::Tools));

        // Invalid measurement (0 input or treffer > eingabe) stays Rot.
        let mut ungueltig = diff.clone();
        pruefe_cache_diff_gegen_messung(&mut ungueltig, 0, 0);
        pruefe_cache_diff_gegen_messung(&mut ungueltig, 101, 100);
        assert_eq!(ungueltig.diagnose, CacheDiagnose::Rot);

        // 98 % measured provider cache hit downgrades false Rot alarm to Gruen and clears break marker.
        pruefe_cache_diff_gegen_messung(&mut diff, 9_800, 10_000);
        assert_eq!(diff.diagnose, CacheDiagnose::Gruen);
        assert_eq!(diff.erster_bruch, None);
        assert!(diff.diagnose_grund.contains("98 %"));
    }

    #[test]
    fn g5_stand_hat_hoehere_budget_prioritaet_als_stil_und_pflege() {
        let kand = vec![
            KandidatEintrag {
                gedaechtnis: GedaechtnisId::G3,
                quelle: "erfahrungen/stil".into(),
                titel: "G3 Stil-Regel".into(),
                status: KandidatStatus::Geladen,
                tokens: 400,
                grund: None,
                detail: None,
            },
            KandidatEintrag {
                gedaechtnis: GedaechtnisId::G6,
                quelle: "ace".into(),
                titel: "G6 Pflege-Regel".into(),
                status: KandidatStatus::Geladen,
                tokens: 300,
                grund: None,
                detail: None,
            },
            KandidatEintrag {
                gedaechtnis: GedaechtnisId::G5,
                quelle: "sitzungen/verlauf".into(),
                titel: "G5 Stand Verlauf".into(),
                status: KandidatStatus::Geladen,
                tokens: 500,
                grund: None,
                detail: None,
            },
            KandidatEintrag {
                gedaechtnis: GedaechtnisId::G1,
                quelle: "App".into(),
                titel: "G1 Gold-Kern".into(),
                status: KandidatStatus::Geladen,
                tokens: 400,
                grund: None,
                detail: None,
            },
        ];

        // Budget fits G1 (400) + G5 (500) = 900, must drop G3 (400) and G6 (300) first.
        let erg = wende_kandidaten_budget_an(kand, 1_000);
        let buch = buchhaltung_aus_kandidaten(erg);
        let schicht = |id: GedaechtnisId| buch.iter().find(|g| g.id == id).unwrap();
        assert_eq!(schicht(GedaechtnisId::G1).geladen, 1);
        assert_eq!(schicht(GedaechtnisId::G5).geladen, 1);
        assert_eq!(schicht(GedaechtnisId::G5).verworfen, 0);
        assert_eq!(schicht(GedaechtnisId::G3).verworfen, 1);
        assert_eq!(schicht(GedaechtnisId::G6).verworfen, 1);
    }

    #[test]
    fn inaktive_steuerungs_verdicts_sind_explizit_allow() {
        let d = verdict_didaktik_inaktiv("Vorbereitungs-Zug.");
        assert_eq!(d.quelle, SteuerungsQuelle::DidaktikPhasenGate);
        assert_eq!(d.aktion, SteuerungsAktion::Allow);
        assert_eq!(d.regel, "didaktik:inaktiv");

        let ns = verdict_no_spoiler_inaktiv("no_spoiler:vorbereiten", "Vorbereitungs-Zug.");
        assert_eq!(ns.quelle, SteuerungsQuelle::NoSpoilerGuardrail);
        assert_eq!(ns.aktion, SteuerungsAktion::Allow);
        assert_eq!(ns.regel, "no_spoiler:vorbereiten");
    }
}
