//! A free question to the tutor: a few rounds of model and tools. The tools decide what happens
//! ([`Werkzeugkasten`]), the model only asks. Every round pays through [`bezahlt`], so the budget is
//! checked in front of each call and a turn can stop in the middle of its rounds.

use std::future::Future;
use std::pin::Pin;
use std::time::Instant;

use lern_core::assembler_abgleich::{
    baue_praefix_balken, baue_verlauf_buchhaltung, buchhaltung_aus_kandidaten,
    schaetze_prompt_tokens, serialisiere_nachrichten_fuer_praefix,
    serialisiere_werkzeuge_fuer_praefix, verdict_aus_no_spoiler, verdict_didaktik_inaktiv,
    verdict_no_spoiler_inaktiv, verdicts_aus_didaktik_guardrail, AssemblerVorlauf, GedaechtnisId,
    KandidatEintrag, KandidatStatus, SteuerungsQuelle, ZugAssemblerBericht,
};
use lern_core::dialog::{
    datenblock, Bitte, Ergebnis, Nachricht, Rolle, Stop, Teil, Wahl, WerkzeugAufruf, WerkzeugDef,
    Werkzeugkasten, Zug,
};
use lern_core::didaktik_policy::{self, DidaktikState};
use lern_core::gefuehrt::{Rundenzeit, Werkzeugdauer};
use lern_core::ki::{self, OhneLektion};
use lern_core::korrektur::Foto;
use lern_core::redemenge;
use lern_core::skills::{self, Klasse, Skill};
use lern_core::tutor_eval::{Modus, TutorKontext};
use lern_core::Vault;
use serde::Serialize;

use crate::anbieter::{bezahlt_mit_kern, Anbieter};
use crate::gefuehrt::budget_stopp;
use crate::{Austausch, TutorFehler};

/// At most this many calls per question. The last one has no tools, so a turn always ends in words.
pub const FREI_MAX_RUNDEN: usize = 5;
/// Calls on top of that for mending a block the core refused: it brought nothing, so it uses up
/// no round. With five rounds, two refused blocks ended a turn with nothing on the whiteboard
/// (test report 0.6, finding 9). Every call still passes the budget check.
pub const FREI_MAX_NACHBESSERN: usize = 3;
/// The tools that lay a block.
const BLOCK: &[&str] = &["brett_block", "kachel_bauen"];
/// Calls on top for the sections of a lesson (0.8.9, H4): preparing builds a tile and a script
/// per step of the plan, up to seven steps with a round of mending each, and five rounds ended
/// it after the second. A round of only these tools uses up none. Every call still passes the
/// budget check.
pub const FREI_MAX_ABSCHNITT_RUNDEN: usize = 24;
const ABSCHNITT: &[&str] = &["erklaer_vorlagen", "erklaer_bauen", "drehbuch_schreiben"];
/// Exchanges of the chat that go along with a question: enough to carry a lesson hour, where the
/// panel of a lesson needs only the last few (`MAX_VERLAUF`).
pub const FREI_MAX_VERLAUF: usize = 20;
/// `max_tokens` of a call: the reasoning of the model counts against it too. 4096 cut off a block
/// with eight steps and tiles (test Z1 of 0.7). The models allow far more (Opus 5.5: 128K), but the
/// budget reserves the worst case before every call: 16K on Opus is 0.32 USD, a few percent of the
/// default budget.
pub const FREI_MAX_TOKENS: u32 = 16_000;
/// `max_tokens` for preparing a lesson (`Zweck::Vorbereiten`, LZ1): thinking plus an HTML tile
/// can exceed 16K; 32K fits every supported provider without locking the default budget.
pub const VORBEREITEN_MAX_TOKENS: u32 = 32_000;
/// Sent once when a tool call is cut off at `Stop::Laenge` (LZ1), instead of ending the turn.
const BLOCK_KUERZER_HINWEIS: &str = "Dein Werkzeugaufruf wurde an der Ausgabegrenze abgeschnitten \
                                     und ist nicht angekommen. Mach die Kachel kürzer, eine pro \
                                     Aufruf.";
/// Goes after the tool results into the round without tools: told nothing, the model ended that
/// round after one token without a word (N1 of the test of 0.5).
/// Z2b-K, test point 35: told only that the tools are off, he said so („die Kontrollfrage konnte
/// ich nicht mehr stellen, weil die Werkzeuge aus sind“).
const LETZTE_RUNDE: &str = "Die Werkzeuge sind jetzt aus. Antworte jetzt in wenigen Sätzen mit \
                            dem, was die bisherigen Ergebnisse zeigen. Hast du nichts gefunden, \
                            sag das klar. Erwähne weder die Werkzeuge noch, was du nicht mehr \
                            tun konntest.";
/// Used on the final no-tools round when earlier text already exists and all tools succeeded,
/// so the model does not repeat its answer as a second summary paragraph (#2476).
const LETZTE_RUNDE_FOLGE: &str = "Die Werkzeuge sind jetzt aus. Falls deine bisherige Antwort \
                                  in diesem Zug schon vollständig war, antworte leer und \
                                  wiederhole sie nicht. Ergänze nur wirklich Neues aus dem \
                                  letzten Ergebnis; erwähne weder die Werkzeuge noch, was du \
                                  nicht mehr tun konntest.";
/// Sent in a final no-tools round when a preparation turn ended without plan text (VR1821).
const VORBEREITEN_PLAN_NACHFRAGE: &str =
    "Die Werkzeuge sind jetzt aus. Gib jetzt den vollständigen nummerierten Plan im \
     angeforderten Format als reinen Text aus. Keine weiteren Werkzeugaufrufe.";
/// Appended once to the tool result when `FreiOptionen::max_such_runden` is reached, stopping
/// search loops while keeping `werkzeuge` and `Wahl::Parallel` unchanged (100% cache-stable).
const SUCH_STOPP_HINWEIS: &str =
    "Suchbudget erreicht: starte keine weiteren Such- oder Leseaufrufe. Antworte jetzt direkt \
     mit den bisherigen Ergebnissen (Schreib- und Zeigewerkzeuge bleiben bei Bedarf verfügbar).";
/// Character threshold for releasing `pruefe_weiter_block` buffering even before a sentence end.
const WEITER_BLOCK_FLUSH_ZEICHEN: usize = 160;
/// Minimum sentence length matching `lern_core::dialog::ist_wiederholung_mit_referenz`'s
/// substring repetition threshold, so short prefixes are not flushed prematurely.
const WEITER_BLOCK_SATZ_MIN_ZEICHEN: usize = 40;
/// Stands in for an answer the model left empty, on every connection.
pub const FREI_OHNE_ANTWORT: &str =
    "Ich bin zu keiner Antwort gekommen und habe abgebrochen. Frag bitte \
                            noch einmal, gern genauer.";

/// Closes an answer cut off at `max_tokens`: what came so far stays, and the learner knows it is
/// not all (test Z1 of 0.7: over the API that read "no answer at all").
pub const FREI_ZU_LANG: &str = "Meine Antwort wurde zu lang und brach hier ab. Schreib „weiter“, \
                                dann mache ich an dieser Stelle weiter, oder frag nach einem \
                                kleineren Teil.";
/// The same while a tool call was being written: the half written block never reached the
/// whiteboard.
pub const FREI_BLOCK_ZU_LANG: &str = "Meine Antwort wurde zu lang und brach ab, während ich einen \
                                      Block für das Whiteboard schrieb; er ist nicht angekommen. \
                                      Schreib „weiter“, dann versuche ich ihn kürzer, oder frag \
                                      nach einem kleineren Teil.";

/// What the model sees of an answer of its own that had no text.
const OHNE_ANTWORT_IM_VERLAUF: &str = "(Keine Antwort.)";

/// The conversation as it goes to a model, the same on every connection: the chat from the log, then
/// the question. The API rejects empty text. A question left without an answer still goes along, or
/// the next turn acts as if it was never asked.
pub fn gespraech(verlauf: &[Austausch], frage: &str) -> Vec<Nachricht> {
    let mut nachrichten = Vec::new();
    for a in verlauf.iter().filter(|a| !a.frage.trim().is_empty()) {
        nachrichten.push(Nachricht::nutzer(a.frage.clone()));
        nachrichten.push(Nachricht::modell(if a.antwort.trim().is_empty() {
            OHNE_ANTWORT_IM_VERLAUF.to_string()
        } else {
            a.antwort.clone()
        }));
    }
    nachrichten.push(Nachricht::nutzer(frage.trim()));
    nachrichten
}

/// A finished turn.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct FreiAntwort {
    pub text: String,
    /// The model declined; the panel says so calmly.
    pub abgelehnt: bool,
    pub kosten_usd: f64,
    /// Problems after a paid call; what is there is still valid.
    pub warnungen: Vec<String>,
    /// Rounds whose tool calls ran, refused ones too: each costs a call (0.8, S1).
    pub werkzeug_runden: u32,
    /// The model the connection reported for the last round (MA1); `None` when it reported none.
    pub modell: Option<String>,
    /// Each call of the model, in ms from the start of [`frei_zug`] (TW1).
    pub runden: Vec<Rundenzeit>,
    /// Concrete stop reason or abort cause when a turn ended abnormally or without text (VR1821).
    pub stop_grund: Option<String>,
    /// Productive G1–G6 accounting, prefix token bar, and steering verdicts of this turn (0.8.90, GB-02).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub assembler_bericht: Option<ZugAssemblerBericht>,
}

/// Every call needs an answer. A round may bring several calls (`Wahl::Parallel`, Gemini always);
/// they all run, in order (audit 0.6, finding 13).
pub(crate) fn ergebnisse<K: Werkzeugkasten>(
    kasten: &mut K,
    aufrufe: &[WerkzeugAufruf],
) -> Vec<Teil> {
    ergebnisse_gemessen(kasten, aufrufe).0
}

/// Shared wrapping and timing for one tool call: tool output from the vault is always data.
fn teil_gemessen(a: &WerkzeugAufruf, e: Ergebnis, dauer_ms: u32) -> (Teil, Werkzeugdauer) {
    let dauer = Werkzeugdauer {
        werkzeug: a.name.clone(),
        dauer_ms,
        abgelehnt: e.fehler,
    };
    let text = if e.fehler {
        e.text
    } else {
        datenblock("werkzeug", &e.text)
    };
    (
        Teil::Ergebnis {
            id: a.id.clone(),
            text,
            fehler: e.fehler,
        },
        dauer,
    )
}

/// [`ergebnisse`] with how long each tool ran (TW1).
fn ergebnisse_gemessen<K: Werkzeugkasten>(
    kasten: &mut K,
    aufrufe: &[WerkzeugAufruf],
) -> (Vec<Teil>, Vec<Werkzeugdauer>) {
    let mut dauern = Vec::with_capacity(aufrufe.len());
    let teile = aufrufe
        .iter()
        .map(|a| {
            let start = Instant::now();
            let e = kasten.ausfuehren(a);
            let (teil, dauer) = teil_gemessen(a, e, ms(start, Instant::now()));
            dauern.push(dauer);
            teil
        })
        .collect();
    (teile, dauern)
}

fn ms(von: Instant, bis: Instant) -> u32 {
    u32::try_from((bis - von).as_millis()).unwrap_or(u32::MAX)
}

/// A model answer as the message that goes back with the next call; `roh` keeps its raw blocks.
pub fn gesagt(zug: Zug) -> Nachricht {
    let mut teile = Vec::new();
    if !zug.text.is_empty() {
        teile.push(Teil::Text(zug.text));
    }
    teile.extend(zug.aufrufe.into_iter().map(Teil::Aufruf));
    Nachricht {
        rolle: Rolle::Modell,
        teile,
        roh: zug.roh,
    }
}

/// Added to the system prompt when `verlauf` is non-empty (Z4-K, Z-E6): `gespraech` sends only
/// the text of earlier turns, never their tool calls, which otherwise makes API models doubt and
/// retract blocks they (or the subscription) already drew.
const VERLAUF_HINWEIS: &str =
    "\n\nHinweis zum Chatverlauf: Frühere Runden enthalten hier nur deinen Text, nicht die dort \
     gelaufenen Werkzeugaufrufe (auch nach einem Wechsel der Verbindung). Was du dort gezeigt \
     oder erledigt hast und was im Stand des Bretts steht, ist wirklich gelaufen; widerrufe es \
     nicht.";

fn stop_name(stop: &Stop) -> String {
    match stop {
        Stop::Ende => "end_turn".into(),
        Stop::Werkzeug => "tool_use".into(),
        Stop::Laenge => "max_tokens".into(),
        Stop::Ablehnung => "refusal".into(),
        Stop::Anders(s) => s.clone(),
    }
}

fn diagnose_grund(
    letzter_stop: Option<&Stop>,
    abbruch: Option<&str>,
    runden: usize,
    werkzeug_runden: u32,
    geschrieben: bool,
) -> String {
    let mut teile = Vec::new();
    if let Some(a) = abbruch {
        teile.push(a.to_string());
    } else if let Some(s) = letzter_stop {
        teile.push(format!("stop_reason: {}", stop_name(s)));
    }
    teile.push(format!(
        "{runden} Runden, {werkzeug_runden} Werkzeug-Runden, geschrieben={geschrieben}"
    ));
    teile.join("; ")
}

/// Appends [`VORBEREITEN_PLAN_NACHFRAGE`] while preserving strict user/model role alternation.
fn plan_nachfrage_anhaengen(nachrichten: &mut Vec<Nachricht>) {
    if let Some(letzte) = nachrichten.last_mut().filter(|n| n.rolle == Rolle::Nutzer) {
        let schon = letzte
            .teile
            .iter()
            .any(|t| matches!(t, Teil::Text(s) if s == VORBEREITEN_PLAN_NACHFRAGE));
        if !schon {
            letzte
                .teile
                .push(Teil::Text(VORBEREITEN_PLAN_NACHFRAGE.into()));
            return;
        }
        nachrichten.push(Nachricht::modell(OHNE_ANTWORT_IM_VERLAUF));
    }
    nachrichten.push(Nachricht::nutzer(VORBEREITEN_PLAN_NACHFRAGE));
}

/// One question. Streams what the model says; cards and proposals stay in `kasten`.
///
/// A failed later round does not cost what the first ones brought: the turn ends with that and a
/// warning. Turns run one after another, like every paid call (`TutorPanel::belege`).
#[allow(clippy::too_many_arguments)]
pub async fn frei_zug<A: Anbieter, K: Werkzeugkasten + Send>(
    anbieter: &A,
    vault: &Vault,
    kasten: &mut K,
    wahl: &[Skill],
    kontext: &str,
    verlauf: &[Austausch],
    frage: &str,
    bild: Option<&Foto>,
    text: &mut (dyn FnMut(&str) + Send),
) -> Result<FreiAntwort, TutorFehler> {
    let bilder = bild.map(std::slice::from_ref).unwrap_or(&[]);
    frei_zug_mit_optionen(
        anbieter,
        vault,
        kasten,
        wahl,
        kontext,
        verlauf,
        frage,
        bilder,
        FreiOptionen::default(),
        text,
    )
    .await
}

/// Async extra tool executed directly inside [`frei_zug_mit_optionen`] (e.g. `denker_fragen`).
pub trait ZusatzWerkzeug: Send {
    fn def(&self) -> WerkzeugDef;
    fn ausfuehren<'a>(
        &'a mut self,
        eingabe: &'a serde_json::Value,
    ) -> Pin<Box<dyn Future<Output = (Ergebnis, f64)> + Send + 'a>>;
}

/// Optional per-turn overrides for [`frei_zug_mit_optionen`].
#[derive(Default)]
pub struct FreiOptionen<'a> {
    /// Per-turn reasoning effort (`low`, `medium`, `high`).
    pub aufwand: Option<&'a str>,
    /// Stable script context (e.g. TOC / notation delta) placed in `system` before the cache
    /// boundary so Anthropic, Gemini, and OpenAI cache it across follow-up turns.
    pub system_skript_kontext: &'a str,
    /// Short deterministic guardrails appended inside the cached system prompt.
    pub system_zusatz: &'a str,
    /// Optional guarded async tool exposed alongside `kasten` (e.g. `denker_fragen`).
    pub zusatz_werkzeug: Option<&'a mut (dyn ZusatzWerkzeug + Send)>,
    /// Optional guarded async `web_suche` fallback tool exposed alongside `kasten` (#3554).
    pub web_suche: Option<&'a mut (dyn ZusatzWerkzeug + Send)>,
    /// Optional deterministic didactic policy state (D1/D1b): appends `# Didaktik-Regie` last,
    /// logs output guardrail findings, and emits cleaned text on buffered turns.
    pub didaktik: Option<&'a DidaktikState>,
    /// Optional pre-collected productive candidates, script section, and verdicts (0.8.90, GB-02).
    pub assembler_vorlauf: Option<&'a AssemblerVorlauf>,
    /// Optional budget of pure read/search tool rounds before appending a one-shot
    /// `SUCH_STOPP_HINWEIS` to the tool result while keeping `werkzeuge` and `Wahl::Parallel`
    /// unchanged for prompt-cache stability.
    pub max_such_runden: Option<usize>,
}

fn sammle_werkzeuge<K: Werkzeugkasten>(kasten: &K, zusatz: &[WerkzeugDef]) -> Vec<WerkzeugDef> {
    let mut werkzeuge = kasten.werkzeuge();
    for def in zusatz {
        if !werkzeuge.iter().any(|w| w.name == def.name) {
            werkzeuge.push(def.clone());
        }
    }
    werkzeuge
}

/// Like [`frei_zug`], attaching all provided Vision images (#2458) and forwarding per-turn effort,
/// stable script context, system guardrails, and an optional async extra tool (such as
/// `denker_fragen`) into the free-tutor loop.
#[allow(clippy::too_many_arguments)]
pub async fn frei_zug_mit_optionen<A: Anbieter, K: Werkzeugkasten + Send>(
    anbieter: &A,
    vault: &Vault,
    kasten: &mut K,
    wahl: &[Skill],
    kontext: &str,
    verlauf: &[Austausch],
    frage: &str,
    bilder: &[Foto],
    optionen: FreiOptionen<'_>,
    text: &mut (dyn FnMut(&str) + Send),
) -> Result<FreiAntwort, TutorFehler> {
    frei_zug_innen(
        anbieter, vault, kasten, wahl, kontext, verlauf, frage, bilder, optionen, text, false,
    )
    .await
}

/// One preparation turn (`Zweck::Vorbereiten`, VR1821): like [`frei_zug_mit_optionen`], but if the
/// tool rounds finish with empty text (e.g. after writing `erklaer_bauen` tiles, hitting
/// `max_tokens`, or a thinking-only turn), pushes one final text-only round (`Wahl::Keine`) asking
/// for the numbered plan as plain text.
#[allow(clippy::too_many_arguments)]
pub async fn vorbereiten_zug_mit_optionen<A: Anbieter, K: Werkzeugkasten + Send>(
    anbieter: &A,
    vault: &Vault,
    kasten: &mut K,
    wahl: &[Skill],
    kontext: &str,
    verlauf: &[Austausch],
    frage: &str,
    bilder: &[Foto],
    optionen: FreiOptionen<'_>,
    text: &mut (dyn FnMut(&str) + Send),
) -> Result<FreiAntwort, TutorFehler> {
    frei_zug_innen(
        anbieter, vault, kasten, wahl, kontext, verlauf, frage, bilder, optionen, text, true,
    )
    .await
}

/// Short per-turn override appended behind the cached `system` prefix when
/// [`redemenge::witz_erlaubt`] triggers, keeping the system prompt byte-identical across turns.
const WITZ_HINWEIS: &str =
    "Abweichend von „diesmal keine Witze“ oben: beim Nachschauen darfst du diesmal eine kurze \
     lockere Bemerkung oder einen kleinen Witz zum Stoff machen, höchstens einen.";

pub(crate) fn witz_hinweis(wurf: u64) -> Option<&'static str> {
    redemenge::witz_erlaubt(wurf).then_some(WITZ_HINWEIS)
}

/// Scans `trimmed` for completed sentences outside math (`$..$`/`$$..$$`) and inline code
/// (`` `..` ``). Returns `(last_sentence_end_byte, has_unclosed_math_or_backtick)`.
fn scanne_saetze(trimmed: &str) -> (Option<usize>, bool) {
    const ABKUERZUNGEN: &[&str] = &[
        "z", "b", "d", "h", "u", "nr", "gl", "abb", "vgl", "ca", "bzw", "evtl", "usw", "bspw",
        "zzgl", "inkl",
    ];
    if trimmed.is_empty() {
        return (None, false);
    }
    let chars: Vec<(usize, char)> = trimmed.char_indices().collect();
    let mut i = 0usize;
    let mut bs = 0usize;
    let mut in_math: Option<usize> = None;
    let mut in_backtick: Option<usize> = None;
    let mut letzter_ende: Option<usize> = None;
    while i < chars.len() {
        let (pos, ch) = chars[i];
        if let Some(run) = in_backtick {
            if ch == '`' {
                let mut n = 0;
                while i + n < chars.len() && chars[i + n].1 == '`' {
                    n += 1;
                }
                if n == run {
                    in_backtick = None;
                }
                i += n;
                bs = 0;
                continue;
            }
            i += 1;
            continue;
        }
        if ch == '`' && bs.is_multiple_of(2) && in_math.is_none() {
            let mut n = 0;
            while i + n < chars.len() && chars[i + n].1 == '`' {
                n += 1;
            }
            in_backtick = Some(n);
            i += n;
            bs = 0;
            continue;
        }
        if ch == '$' && bs.is_multiple_of(2) {
            let doppel = chars.get(i + 1).is_some_and(|&(_, c)| c == '$');
            match in_math {
                None => {
                    let delim = if doppel { 2 } else { 1 };
                    in_math = Some(delim);
                    i += delim;
                    bs = 0;
                    continue;
                }
                Some(2) if doppel => {
                    in_math = None;
                    i += 2;
                    bs = 0;
                    continue;
                }
                Some(1) if !doppel => {
                    in_math = None;
                    i += 1;
                    bs = 0;
                    continue;
                }
                Some(1) if doppel => {
                    i += 2;
                    bs = 0;
                    continue;
                }
                _ => {}
            }
        }
        if in_math.is_none() && matches!(ch, '.' | '!' | '?' | '…') {
            let mut j = i + 1;
            while j < chars.len() && matches!(chars[j].1, '"' | '”' | '»' | ')' | ']' | '*' | '_')
            {
                j += 1;
            }
            if j >= chars.len() || chars[j].1.is_whitespace() {
                let satz_start = letzter_ende.unwrap_or(0);
                let vor_bereich = trimmed[satz_start..pos].trim();
                let ist_abk = ch == '.' && {
                    let ist_aufzaehlung =
                        !vor_bereich.is_empty() && vor_bereich.chars().all(|c| c.is_ascii_digit());
                    let vor = vor_bereich
                        .split(|c: char| !c.is_alphanumeric())
                        .next_back()
                        .unwrap_or("")
                        .to_lowercase();
                    let ist_u_a = vor == "a" && {
                        let k = vor_bereich.to_lowercase();
                        k.strip_suffix("u. a")
                            .or_else(|| k.strip_suffix("u.a"))
                            .is_some_and(|p| {
                                p.is_empty() || p.ends_with(|c: char| !c.is_alphanumeric())
                            })
                    };
                    ist_aufzaehlung
                        || ist_u_a
                        || (!vor.is_empty() && ABKUERZUNGEN.contains(&vor.as_str()))
                };
                if !ist_abk && !vor_bereich.is_empty() {
                    letzter_ende = Some(chars.get(j).map_or(trimmed.len(), |&(p, _)| p));
                }
            }
        }
        bs = if ch == '\\' { bs + 1 } else { 0 };
        i += 1;
    }
    (letzter_ende, in_math.is_some() || in_backtick.is_some())
}

fn norm_woerter(text: &str) -> String {
    text.split(|c: char| !c.is_alphanumeric() && !matches!(c, '|' | '⟨' | '⟩'))
        .map(|w| w.trim_matches('|').to_lowercase())
        .filter(|w| !w.is_empty())
        .collect::<Vec<_>>()
        .join(" ")
}

fn ist_wiederholung_oder_praefix(vorher_antwort: &str, formel_referenz: &str, text: &str) -> bool {
    if lern_core::dialog::ist_wiederholung_mit_referenz(vorher_antwort, formel_referenz, text) {
        return true;
    }
    // Streaming prefixes can miss a negation word from a later sentence of `vorher_antwort`,
    // making `ist_wiederholung_mit_referenz` bail out on polarity before its substring check.
    let n_norm = norm_woerter(text);
    if !n_norm.is_empty() && norm_woerter(vorher_antwort).contains(&n_norm) {
        return true;
    }
    // Guard against pure board-summary prefixes that become a meta wrap-up once a closing phrase
    // arrives in a later chunk.
    let probe = format!("{text}\n\nDas war es.");
    lern_core::dialog::ist_wiederholung_mit_referenz(vorher_antwort, formel_referenz, &probe)
}

/// Releases `pruefe_weiter_block` buffering early as soon as the first sentence or >= 160 chars
/// are provably not a repetition or meta wrap-up prefix, so live text streams before tool JSON.
fn weiter_block_bereit_zum_flushen(
    vorher_antwort: &str,
    formel_referenz: &str,
    entwurf: &str,
) -> bool {
    let t = entwurf.trim();
    let (letzter_ende, offene_spanne) = scanne_saetze(t);
    if offene_spanne {
        return false;
    }
    let zeichen = t.chars().count();
    if zeichen < WEITER_BLOCK_FLUSH_ZEICHEN
        && (zeichen < WEITER_BLOCK_SATZ_MIN_ZEICHEN || letzter_ende.is_none())
    {
        return false;
    }
    if ist_wiederholung_oder_praefix(vorher_antwort, formel_referenz, t) {
        return false;
    }
    // Keep buffering when a meta wrap-up / repetition prefix is followed by an incomplete sentence.
    if let Some(ende) = letzter_ende {
        if !t[ende..].trim().is_empty()
            && ist_wiederholung_oder_praefix(vorher_antwort, formel_referenz, &t[..ende])
        {
            return false;
        }
    }
    true
}

/// True for hard didactic violations that warrant one capped revision round.
fn hat_harten_didaktik_verstoss(bericht: &didaktik_policy::GuardrailBericht) -> bool {
    bericht.hat_nachbesserung()
        && bericht.befunde.iter().any(|b| {
            matches!(
                b,
                didaktik_policy::GuardrailBefund::FormelGateVerletzt { .. }
                    | didaktik_policy::GuardrailBefund::WortBudgetUeberschritten { .. }
            )
        })
}

/// Replaces the current round's suffix in `gesamt` (`gesamt[vor_runde..]`) with `neu`,
/// preserving the `\n\n` paragraph separator when earlier rounds already contributed text.
fn ersetze_runden_suffix(gesamt: &mut String, vor_runde: usize, neu: &str) {
    gesamt.truncate(vor_runde);
    if !neu.trim().is_empty() {
        if vor_runde > 0 {
            gesamt.push_str("\n\n");
        }
        gesamt.push_str(neu);
    }
}

#[allow(clippy::too_many_arguments)]
async fn frei_zug_innen<A: Anbieter, K: Werkzeugkasten + Send>(
    anbieter: &A,
    vault: &Vault,
    kasten: &mut K,
    wahl: &[Skill],
    kontext: &str,
    verlauf: &[Austausch],
    frage: &str,
    bilder: &[Foto],
    mut optionen: FreiOptionen<'_>,
    text: &mut (dyn FnMut(&str) + Send),
    vorbereiten: bool,
) -> Result<FreiAntwort, TutorFehler> {
    if frage.trim().is_empty() && bilder.is_empty() {
        return Err(TutorFehler::LeereFrage);
    }
    ki::geraet(vault)?;
    let frage_text = if frage.trim().is_empty() {
        "Schau dir das Bild an."
    } else {
        frage
    };
    let mut nachrichten = gespraech(verlauf, frage_text);
    if let Some(letzte) = nachrichten.last_mut() {
        for b in bilder {
            letzte.teile.push(Teil::Bild {
                medientyp: b.medientyp.clone(),
                daten: b.daten.clone(),
            });
        }
        // #2028 / BF-T01: attach volatile per-turn context (view, joke roll, didactic control)
        // once to this turn's user message instead of `system`, so `tools + system` stay
        // byte-identical across turns and tool rounds for prompt caching.
        if !kontext.trim().is_empty() {
            letzte.teile.push(Teil::Text(format!(
                "{}{}",
                skills::ANSICHT_KOPF.trim_start(),
                datenblock("ansicht", kontext.trim())
            )));
        }
        let wurf = chrono::Utc::now().timestamp_millis().unsigned_abs();
        if let Some(witz) = witz_hinweis(wurf) {
            letzte.teile.push(Teil::Text(witz.to_string()));
        }
        if let Some(didaktik) = optionen.didaktik {
            if !optionen.system_zusatz.contains(didaktik_policy::REGIE_KOPF) {
                letzte.teile.push(Teil::Text(didaktik.system_regie()));
            }
        }
    }
    let nutzer = skills::gemerkt_fuer_kontext(vault, kontext);
    let (mut system, mut asm_kandidaten, mut asm_verdicts) =
        skills::system_text_schichten_mit_bericht(wahl, "", &nutzer);
    // Keep the Redemenge block deterministic so prompt caches stay warm across turns.
    let redemenge_block = redemenge::lies(vault).abschnitt(false);
    if !redemenge_block.is_empty() {
        asm_kandidaten.push(KandidatEintrag {
            gedaechtnis: GedaechtnisId::G3,
            quelle: "redemenge".into(),
            titel: "Redemenge-Stil".into(),
            status: KandidatStatus::Geladen,
            tokens: schaetze_prompt_tokens(redemenge_block.len()),
            grund: None,
            detail: None,
        });
        system.push_str(&redemenge_block);
    }
    // Place stable script context before `system_zusatz` and before any cache split boundary.
    let skript_kontext = optionen.system_skript_kontext.trim();
    if !skript_kontext.is_empty() {
        if !system.is_empty() && !system.ends_with("\n\n") {
            system.push_str(if system.ends_with('\n') { "\n" } else { "\n\n" });
        }
        system.push_str(skript_kontext);
    }
    if !optionen.system_zusatz.is_empty() {
        system.push_str(optionen.system_zusatz);
    }
    // Always append statically from turn 1 (~50 tokens) so turn 1 -> turn 2 never busts the cache.
    system.push_str(VERLAUF_HINWEIS);
    if let Some(vorlauf) = optionen.assembler_vorlauf {
        asm_kandidaten.extend(vorlauf.kandidaten.iter().cloned());
        asm_verdicts.extend(vorlauf.verdicts.iter().cloned());
    }
    let (verlauf_hashes, verlauf_kand) = baue_verlauf_buchhaltung(
        verlauf
            .iter()
            .map(|a| (a.frage.as_str(), a.antwort.as_str())),
    );
    asm_kandidaten.extend(verlauf_kand);
    if let Some(didaktik) = optionen.didaktik {
        let regie = didaktik.system_regie();
        asm_kandidaten.push(KandidatEintrag {
            gedaechtnis: GedaechtnisId::G5,
            quelle: "didaktik_policy".into(),
            titel: format!(
                "Phase {}/5 ({})",
                didaktik.phase.nummer(),
                didaktik.phase.name()
            ),
            status: KandidatStatus::Geladen,
            tokens: schaetze_prompt_tokens(regie.len()),
            grund: None,
            detail: None,
        });
    }
    let zusatz_def = optionen.zusatz_werkzeug.as_ref().map(|z| z.def());
    let web_suche_def = optionen.web_suche.as_ref().map(|z| z.def());
    let zusatz_defs: Vec<WerkzeugDef> = zusatz_def
        .iter()
        .chain(web_suche_def.iter())
        .cloned()
        .collect();
    let mut bitte = Bitte {
        system,
        nachrichten,
        werkzeuge: sammle_werkzeuge(kasten, &zusatz_defs),
        wahl: Wahl::Parallel,
    };
    let skript_bytes: &[u8] = optionen
        .assembler_vorlauf
        .map(|v| v.skript_text.as_bytes())
        .unwrap_or(&[]);
    let anfang_verlauf_len = bitte.nachrichten.len().saturating_sub(1);
    let verlauf_bytes =
        serialisiere_nachrichten_fuer_praefix(&bitte.nachrichten[..anfang_verlauf_len]);
    let aktueller_zug_bytes = bitte
        .nachrichten
        .get(anfang_verlauf_len)
        .map(|n| serialisiere_nachrichten_fuer_praefix(std::slice::from_ref(n)))
        .unwrap_or_default();
    let initial_tools_bytes = serialisiere_werkzeuge_fuer_praefix(&bitte.werkzeuge);
    let mut praefix_balken = baue_praefix_balken(
        &initial_tools_bytes,
        bitte.system.as_bytes(),
        skript_bytes,
        &verlauf_bytes,
        &aktueller_zug_bytes,
    );
    let version = skills::version_von(wahl);
    let mut gesamt = String::new();
    let mut kosten_usd = 0.0;
    let mut warnungen = Vec::new();
    let mut modell = None;
    let mut abgelehnt = false;
    let mut geschrieben = false;
    let mut zu_lang = None;
    let mut letzter_stop = None;
    let mut runden_fehler = None;
    let mut abbruch = None;
    let mut runde = 0;
    let mut werkzeug_runden = 0;
    let mut such_runden = 0usize;
    let mut such_stopp_gesendet = false;
    let mut nachbessern = FREI_MAX_NACHBESSERN;
    let mut abschnitte = FREI_MAX_ABSCHNITT_RUNDEN;
    let mut kuerzer_versucht = false;
    let mut ansage = (!vorbereiten)
        .then(|| redemenge::ansage_zuschnitt(redemenge::lies(vault), frage))
        .flatten();
    let beginn = Instant::now();
    let mut runden = Vec::new();
    let mut warmer_praefix: u64 = 0;
    let mut vorher_schreibend_ok = false;
    let weiter_block = !vorbereiten && lern_core::dialog::ist_weiter_block_auftrag(frage_text);
    let vorher_antwort = if weiter_block {
        verlauf.last().map(|a| a.antwort.as_str()).unwrap_or("")
    } else {
        ""
    };
    let mut formel_referenz = if weiter_block {
        lern_core::dialog::brett_formel_referenz_aus_kontext(vault, kontext)
    } else {
        String::new()
    };
    let mut wiederholung_unterdrueckt = false;
    let didaktik_aktiv = !vorbereiten && optionen.didaktik.is_some();
    let mut didaktik_nachgebessert = false;
    let mut didaktik_ersatz_ab: Option<usize> = None;
    let mut didaktik_ersatz_gepuffert = false;
    while runde < FREI_MAX_RUNDEN {
        // PA3: a skill fetched in the round before brings its tools from this one on.
        // Changed tools invalidate the prompt cache prefix.
        let neue_werkzeuge = sammle_werkzeuge(kasten, &zusatz_defs);
        if neue_werkzeuge != bitte.werkzeuge {
            warmer_praefix = 0;
            let tools_bytes = serialisiere_werkzeuge_fuer_praefix(&neue_werkzeuge);
            praefix_balken = baue_praefix_balken(
                &tools_bytes,
                bitte.system.as_bytes(),
                skript_bytes,
                &verlauf_bytes,
                &aktueller_zug_bytes,
            );
        }
        bitte.werkzeuge = neue_werkzeuge;
        bitte.wahl = if runde + 1 == FREI_MAX_RUNDEN || didaktik_nachgebessert {
            Wahl::Keine
        } else {
            Wahl::Parallel
        };
        let pruefe_weiter_block = !didaktik_nachgebessert
            && runde == 0
            && werkzeug_runden == 0
            && gesamt.trim().is_empty()
            && !vorher_antwort.trim().is_empty();
        // Only buffer repetition checks and the single didactic revision round; clean turns stream live.
        let mut puffern = didaktik_nachgebessert
            || pruefe_weiter_block
            || (!vorbereiten
                && vorher_schreibend_ok
                && lern_core::dialog::ist_substantiell(&gesamt));
        let gesamt_vor_runde = gesamt.len();
        let mut runde_text = String::new();
        let mut neu = !gesamt.is_empty();
        let mut stueck = |d: &str| {
            if puffern {
                runde_text.push_str(d);
                if pruefe_weiter_block
                    && weiter_block_bereit_zum_flushen(
                        vorher_antwort,
                        &formel_referenz,
                        &runde_text,
                    )
                {
                    puffern = false;
                    let geprueft = std::mem::take(&mut runde_text);
                    let geprueft = if std::mem::take(&mut neu) {
                        format!("\n\n{geprueft}")
                    } else {
                        geprueft
                    };
                    let geprueft = match ansage.as_mut() {
                        Some(z) => z.stueck(&geprueft),
                        None => geprueft,
                    };
                    gesamt.push_str(&geprueft);
                    text(&geprueft);
                }
                return;
            }
            let d = if std::mem::take(&mut neu) {
                format!("\n\n{d}")
            } else {
                d.to_string()
            };
            // RM1: an action asked for gets its sentence, not a talk; the cut runs over all rounds.
            let d = match ansage.as_mut() {
                Some(z) => z.stueck(&d),
                None => d,
            };
            gesamt.push_str(&d);
            text(&d);
        };
        let start = Instant::now();
        let antwort = Box::pin(bezahlt_mit_kern(
            anbieter,
            vault,
            &mut OhneLektion::default(),
            "frei",
            version,
            None,
            &bitte,
            warmer_praefix,
            optionen.aufwand,
            &mut stueck,
            &mut warnungen,
        ))
        .await;
        drop(stueck);
        let (zug, k) = match antwort {
            Ok(a) => a,
            Err(e) if runden.is_empty() => return Err(budget_stopp(e)),
            Err(e) => {
                let grund = format!("Fehler in Runde {}: {e}", runden.len() + 1);
                lern_core::applog::schreibe(
                    vault,
                    "Tutor-Stream",
                    &format!("{grund} (nach {:.1} s)", start.elapsed().as_secs_f64()),
                );
                runden_fehler = Some(grund.clone());
                abbruch = Some(grund);
                warnungen.push(format!("Die nächste Runde ging nicht: {e}"));
                break;
            }
        };
        let ist_werkzeugrunde = zug.stop == Stop::Werkzeug && !zug.aufrufe.is_empty();
        let mut ausgabe_text: Option<String> = None;
        let mut runde_unterdrueckt = false;
        if puffern && !runde_text.trim().is_empty() {
            if didaktik_nachgebessert {
                ausgabe_text = Some(runde_text.clone());
            } else {
                let basis = if pruefe_weiter_block {
                    vorher_antwort
                } else {
                    gesamt.as_str()
                };
                if lern_core::dialog::ist_wiederholung_mit_referenz(
                    basis,
                    &formel_referenz,
                    &runde_text,
                ) {
                    wiederholung_unterdrueckt = true;
                    runde_unterdrueckt = true;
                } else {
                    ausgabe_text = Some(runde_text.clone());
                }
            }
        }
        let mut didaktik_hinweis: Option<String> = None;
        if !runde_unterdrueckt
            && !ist_werkzeugrunde
            && zug.stop != Stop::Ablehnung
            && zug.stop != Stop::Laenge
            && !zug.text.trim().is_empty()
        {
            if let Some(didaktik) = optionen.didaktik.filter(|_| didaktik_aktiv) {
                // Internal diagnostics: `warnungen` of the turn would show in the chat.
                let bericht = didaktik_policy::pruefe_ausgabe(&zug.text, didaktik);
                if !didaktik_nachgebessert && hat_harten_didaktik_verstoss(&bericht) {
                    didaktik_hinweis = bericht.nachbesserung_hinweis();
                }
                let bereinigt_anders = bericht.bereinigter_text != zug.text;
                let suffix_passt =
                    ausgabe_text.is_none() && gesamt[gesamt_vor_runde..].ends_with(&zug.text);
                let umgeschrieben = bereinigt_anders && (ausgabe_text.is_some() || suffix_passt);
                asm_verdicts.extend(verdicts_aus_didaktik_guardrail(
                    &zug.text,
                    &bericht,
                    didaktik,
                    umgeschrieben,
                ));
                for w in bericht.warnungen() {
                    lern_core::applog::schreibe(vault, "Didaktik-Guardrail", &w);
                }
                if umgeschrieben {
                    if ausgabe_text.is_some() {
                        ausgabe_text = (!bericht.bereinigter_text.trim().is_empty())
                            .then_some(bericht.bereinigter_text);
                    } else {
                        ersetze_runden_suffix(
                            &mut gesamt,
                            gesamt_vor_runde,
                            &bericht.bereinigter_text,
                        );
                    }
                }
            }
        }
        kosten_usd += k;
        let v = zug.verbrauch;
        warmer_praefix = v.tokens_cache_lesen.unwrap_or(0) + v.tokens_cache_schreiben.unwrap_or(0);
        runden.push(Rundenzeit {
            start_ms: ms(beginn, start),
            ende_ms: ms(beginn, Instant::now()),
            kontext_tokens: v.tokens_ein
                + v.tokens_cache_lesen.unwrap_or(0)
                + v.tokens_cache_schreiben.unwrap_or(0),
            aus_tokens: v.tokens_aus,
            cache_treffer: v.tokens_cache_lesen,
            thinking_tokens: v.tokens_denken,
            werkzeuge: Vec::new(),
        });
        // A round that names no model does not wipe out what an earlier one reported.
        modell = crate::gemeldet(&zug.modell).or(modell);
        letzter_stop = Some(zug.stop.clone());
        if let Some(hinweis) = didaktik_hinweis {
            didaktik_nachgebessert = true;
            didaktik_ersatz_ab = Some(gesamt_vor_runde);
            didaktik_ersatz_gepuffert = puffern;
            lern_core::applog::schreibe(
                vault,
                "Didaktik-Guardrail",
                "Harter Verstoß: starte einmalige Nachbesserungsrunde ohne Werkzeuge.",
            );
            bitte.nachrichten.push(gesagt(zug));
            bitte.nachrichten.push(Nachricht::nutzer(hinweis));
            continue;
        }
        if let Some(vor_runde) = didaktik_ersatz_ab.take() {
            if !didaktik_ersatz_gepuffert {
                // Silent replacement: `FreiAntwort.text` carries only the revision without
                // emitting duplicate text to the already-streamed UI/TTS callback.
                if let Some(a) = ausgabe_text.take() {
                    ansage = None;
                    ersetze_runden_suffix(&mut gesamt, vor_runde, &a);
                }
            }
        }
        if let Some(a) = ausgabe_text {
            let d = if gesamt.is_empty() {
                a
            } else {
                format!("\n\n{a}")
            };
            let d = match ansage.as_mut() {
                Some(z) => z.stueck(&d),
                None => d,
            };
            gesamt.push_str(&d);
            text(&d);
        }
        if zug.stop == Stop::Ablehnung {
            abgelehnt = true;
            abbruch = Some("stop_reason: refusal".into());
            break;
        }
        if zug.stop == Stop::Laenge {
            // A tool call cut off has half its input: never run it. Retry once with a shorter-tile
            // hint (LZ1) before giving up with `FREI_BLOCK_ZU_LANG`.
            if !zug.aufrufe.is_empty() && !kuerzer_versucht {
                kuerzer_versucht = true;
                let gesagt_text = if zug.text.trim().is_empty() {
                    "(Werkzeugaufruf abgebrochen: zu lang.)".to_string()
                } else {
                    zug.text
                };
                bitte.nachrichten.push(Nachricht::modell(gesagt_text));
                bitte
                    .nachrichten
                    .push(Nachricht::nutzer(BLOCK_KUERZER_HINWEIS));
                continue;
            }
            zu_lang = Some(if zug.aufrufe.is_empty() {
                FREI_ZU_LANG
            } else {
                FREI_BLOCK_ZU_LANG
            });
            abbruch = Some("stop_reason: max_tokens".into());
            break;
        }
        if zug.stop != Stop::Werkzeug || zug.aufrufe.is_empty() {
            if zug.stop == Stop::Werkzeug {
                abbruch = Some("stop_reason: tool_use ohne Werkzeugaufruf".into());
            } else if let Stop::Anders(ref s) = zug.stop {
                abbruch = Some(format!("stop_reason: {s}"));
            }
            break;
        }
        let (mut teile, dauern) = if optionen.zusatz_werkzeug.is_some()
            || optionen.web_suche.is_some()
        {
            let kasten_werkzeuge = kasten.werkzeuge();
            let mut teile = Vec::with_capacity(zug.aufrufe.len());
            let mut dauern = Vec::with_capacity(zug.aufrufe.len());
            for a in &zug.aufrufe {
                let start = Instant::now();
                let in_kasten = kasten_werkzeuge.iter().any(|w| w.name == a.name);
                let nutze_zusatz =
                    !in_kasten && zusatz_def.as_ref().is_some_and(|d| d.name == a.name);
                let nutze_web =
                    !in_kasten && web_suche_def.as_ref().is_some_and(|d| d.name == a.name);
                let e = if let Some(z) = optionen
                    .zusatz_werkzeug
                    .as_deref_mut()
                    .filter(|_| nutze_zusatz)
                {
                    let (e, k) = z.ausfuehren(&a.eingabe).await;
                    kosten_usd += k;
                    e
                } else if let Some(w) = optionen.web_suche.as_deref_mut().filter(|_| nutze_web) {
                    let (e, k) = w.ausfuehren(&a.eingabe).await;
                    kosten_usd += k;
                    e
                } else {
                    kasten.ausfuehren(a)
                };
                let (teil, dauer) = teil_gemessen(a, e, ms(start, Instant::now()));
                dauern.push(dauer);
                teile.push(teil);
            }
            (teile, dauern)
        } else {
            ergebnisse_gemessen(kasten, &zug.aufrufe)
        };
        if let Some(r) = runden.last_mut() {
            r.werkzeuge = dauern;
        }
        werkzeug_runden += 1;
        let gelungen =
            |i: usize| matches!(teile.get(i), Some(Teil::Ergebnis { fehler: false, .. }));
        geschrieben |= zug.aufrufe.iter().enumerate().any(|(i, a)| {
            gelungen(i) && skills::werkzeug(&a.name).is_some_and(|w| w.klasse != Klasse::Lesen)
        });
        // Only a round that brought nothing is mending.
        let abgewiesen = (0..teile.len()).all(|i| !gelungen(i))
            && zug.aufrufe.iter().any(|a| BLOCK.contains(&a.name.as_str()));
        let baut = zug
            .aufrufe
            .iter()
            .all(|a| ABSCHNITT.contains(&a.name.as_str()));
        if abgewiesen && nachbessern > 0 {
            nachbessern -= 1;
        } else if baut && abschnitte > 0 {
            abschnitte -= 1;
        } else {
            runde += 1;
        }
        let alle_gelungen = (0..teile.len()).all(gelungen);
        let nur_lesend = !baut
            && !zug.aufrufe.is_empty()
            && zug
                .aufrufe
                .iter()
                .all(|a| skills::werkzeug(&a.name).is_some_and(|w| w.klasse == Klasse::Lesen));
        if nur_lesend {
            such_runden += 1;
        }
        let nur_schreibend = zug
            .aufrufe
            .iter()
            .all(|a| skills::werkzeug(&a.name).is_some_and(|w| w.klasse != Klasse::Lesen));
        for (i, a) in zug.aufrufe.iter().enumerate() {
            if gelungen(i) && lern_core::dialog::ist_brett_schreibwerkzeug(&a.name) {
                let r = lern_core::dialog::json_formel_referenz(&a.eingabe);
                if !r.is_empty() {
                    if !formel_referenz.is_empty() {
                        formel_referenz.push('\0');
                    }
                    formel_referenz.push_str(&r);
                }
            }
        }
        vorher_schreibend_ok = alle_gelungen && !zug.aufrufe.is_empty() && nur_schreibend;
        if runde + 1 == FREI_MAX_RUNDEN {
            teile.push(Teil::Text(if vorbereiten {
                VORBEREITEN_PLAN_NACHFRAGE.into()
            } else if vorher_schreibend_ok && lern_core::dialog::ist_substantiell(&gesamt) {
                LETZTE_RUNDE_FOLGE.into()
            } else {
                LETZTE_RUNDE.into()
            }));
        } else if nur_lesend
            && !such_stopp_gesendet
            && optionen
                .max_such_runden
                .is_some_and(|max| such_runden >= max)
        {
            such_stopp_gesendet = true;
            teile.push(Teil::Text(SUCH_STOPP_HINWEIS.into()));
        }
        bitte.nachrichten.push(gesagt(zug));
        bitte.nachrichten.push(Nachricht {
            rolle: Rolle::Nutzer,
            teile,
            roh: None,
        });
    }
    if runde >= FREI_MAX_RUNDEN && abbruch.is_none() {
        abbruch = Some(format!("Rundenlimit erreicht ({FREI_MAX_RUNDEN} Runden)"));
    }
    // VR1821: a preparation turn that ended without text (e.g. after `erklaer_bauen`, `max_tokens`
    // or a thinking-only turn) gets one mandatory text-only round with `Wahl::Keine` while all
    // tool results are still in context.
    if vorbereiten && gesamt.trim().is_empty() && !abgelehnt && runden_fehler.is_none() {
        let vor_grund = diagnose_grund(
            letzter_stop.as_ref(),
            abbruch.as_deref(),
            runden.len(),
            werkzeug_runden,
            geschrieben,
        );
        lern_core::applog::schreibe(
            vault,
            "Vorbereiten",
            &format!(
                "Kein Text nach Werkzeugrunden ({vor_grund}); fordere Plan ohne Werkzeuge nach."
            ),
        );
        let neue_werkzeuge = sammle_werkzeuge(kasten, &zusatz_defs);
        if neue_werkzeuge != bitte.werkzeuge {
            warmer_praefix = 0;
        }
        bitte.werkzeuge = neue_werkzeuge;
        bitte.wahl = Wahl::Keine;
        plan_nachfrage_anhaengen(&mut bitte.nachrichten);
        let mut stueck = |d: &str| {
            gesamt.push_str(d);
            text(d);
        };
        let start = Instant::now();
        match Box::pin(bezahlt_mit_kern(
            anbieter,
            vault,
            &mut OhneLektion::default(),
            "frei",
            version,
            None,
            &bitte,
            warmer_praefix,
            optionen.aufwand,
            &mut stueck,
            &mut warnungen,
        ))
        .await
        {
            Ok((zug, k)) => {
                kosten_usd += k;
                let v = zug.verbrauch;
                runden.push(Rundenzeit {
                    start_ms: ms(beginn, start),
                    ende_ms: ms(beginn, Instant::now()),
                    kontext_tokens: v.tokens_ein
                        + v.tokens_cache_lesen.unwrap_or(0)
                        + v.tokens_cache_schreiben.unwrap_or(0),
                    aus_tokens: v.tokens_aus,
                    cache_treffer: v.tokens_cache_lesen,
                    thinking_tokens: v.tokens_denken,
                    werkzeuge: Vec::new(),
                });
                modell = crate::gemeldet(&zug.modell).or(modell);
                letzter_stop = Some(zug.stop.clone());
                if !gesamt.trim().is_empty() {
                    zu_lang = (zug.stop == Stop::Laenge).then_some(FREI_ZU_LANG);
                    abbruch = (zug.stop == Stop::Laenge).then(|| "stop_reason: max_tokens".into());
                } else {
                    zu_lang = (zug.stop == Stop::Laenge).then_some(FREI_ZU_LANG);
                    if zug.stop == Stop::Ablehnung {
                        abgelehnt = true;
                    }
                    abbruch = Some(format!(
                        "Finale Text-Runde ohne Text (stop_reason: {})",
                        stop_name(&zug.stop)
                    ));
                }
            }
            Err(e) => {
                warnungen.push(format!("Die finale Plan-Runde ging nicht: {e}"));
                abbruch = Some(format!("Fehler in finaler Text-Runde: {e}"));
            }
        }
    }
    if let Some(z) = ansage {
        let (_, rest) = z.ende();
        gesamt.push_str(&rest);
        text(&rest);
    }
    if let Some(s) = zu_lang {
        if !vorbereiten || !gesamt.trim().is_empty() {
            let trenner = if gesamt.is_empty() { "" } else { "\n\n" };
            gesamt.push_str(trenner);
            gesamt.push_str(s);
            text(trenner);
            text(s);
        }
    }
    // The model may end a turn without a word, even the last round without tools; a blank answer
    // would look finished with nothing on the screen. A turn that wrote something (a block on the
    // whiteboard needs no sentence) is no break; a turn that only looked is.
    if !vorbereiten
        && gesamt.trim().is_empty()
        && !abgelehnt
        && !geschrieben
        && !wiederholung_unterdrueckt
    {
        gesamt = FREI_OHNE_ANTWORT.to_string();
        text(FREI_OHNE_ANTWORT);
        for v in &mut asm_verdicts {
            if v.regel == "didaktik:pseudofrage_entfernt" && v.nachher.as_deref() == Some("") {
                v.nachher = Some(FREI_OHNE_ANTWORT.to_string());
            }
        }
    }
    let stop_grund = if (vorbereiten && gesamt.trim().is_empty()) || abbruch.is_some() {
        let grund = diagnose_grund(
            letzter_stop.as_ref(),
            abbruch.as_deref(),
            runden.len(),
            werkzeug_runden,
            geschrieben,
        );
        lern_core::applog::schreibe(
            vault,
            if vorbereiten {
                "Vorbereiten"
            } else {
                "Tutor-Zug"
            },
            &grund,
        );
        Some(grund)
    } else {
        None
    };
    if !asm_verdicts
        .iter()
        .any(|v| v.quelle == SteuerungsQuelle::DidaktikPhasenGate)
    {
        let grund = if vorbereiten {
            "Vorbereitungs-Zug — Didaktik-Phasen-Gate inaktiv."
        } else if optionen.didaktik.is_none() {
            "In diesem Modus/Schnellpfad inaktiv."
        } else {
            "Keine textliche Endrunde für Didaktik-Prüfung."
        };
        asm_verdicts.push(verdict_didaktik_inaktiv(grund));
    }
    if vorbereiten {
        asm_verdicts.push(verdict_no_spoiler_inaktiv(
            "no_spoiler:vorbereiten",
            "Vorbereitungs-Zug — Spoiler-Prüfung inaktiv.",
        ));
    } else if gesamt.trim().is_empty() {
        asm_verdicts.push(verdict_no_spoiler_inaktiv(
            "no_spoiler:ohne_text",
            "Kein Antworttext (Werkzeug-Zug) — Spoiler-Prüfung nicht nötig.",
        ));
    } else {
        let vorlauf = optionen.assembler_vorlauf;
        let no_spoiler_ctx = TutorKontext {
            fach: vorlauf.map(|v| v.fach.clone()).unwrap_or_default(),
            modus: vorlauf
                .and_then(|v| v.no_spoiler_modus)
                .unwrap_or(Modus::Erklaeren),
            sprachmodus: vorlauf.is_some_and(|v| v.sprachmodus),
            letzter_nutzerzug: frage_text.to_string(),
            werkzeuge: bitte.werkzeuge.iter().map(|w| w.name.clone()).collect(),
            loesung_freigegeben: vorlauf.is_some_and(|v| v.loesung_freigegeben),
            endergebnis: vorlauf.and_then(|v| v.endergebnis.clone()),
            hinweis_stufe: vorlauf.map_or(0, |v| v.hinweis_stufe),
        };
        asm_verdicts.push(verdict_aus_no_spoiler(&no_spoiler_ctx, &gesamt));
    }
    let assembler_bericht = Some(ZugAssemblerBericht {
        gedaechtnisse: buchhaltung_aus_kandidaten(asm_kandidaten),
        praefix_balken,
        verlauf_hashes,
        verdicts: asm_verdicts,
        cache_diff: None,
    });
    Ok(FreiAntwort {
        text: gesamt,
        abgelehnt,
        kosten_usd,
        warnungen,
        werkzeug_runden,
        modell,
        runden,
        stop_grund,
        assembler_bericht,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn witz_hinweis_follows_redemenge_dice_roll() {
        let mit = (0..200u64)
            .find(|&w| redemenge::witz_erlaubt(w))
            .expect("WITZ_JEDE hits within 200 rolls");
        let ohne = (0..200u64)
            .find(|&w| !redemenge::witz_erlaubt(w))
            .expect("WITZ_JEDE misses within 200 rolls");
        assert_eq!(witz_hinweis(mit), Some(WITZ_HINWEIS));
        assert_eq!(witz_hinweis(ohne), None);
    }

    #[tokio::test]
    async fn frei_zug_mit_optionen_emits_cleaned_didaktik_text_on_buffered_turn() {
        use lern_core::dialog::WEITER_BLOCK_AUFTRAG;
        use lern_core::didaktik_policy::{FormelGate, LernProfil, ZugEreignis};
        use lern_core::ki::Verbrauch;
        use std::sync::{Arc, Mutex};

        struct DummyKasten;
        impl Werkzeugkasten for DummyKasten {
            fn werkzeuge(&self) -> Vec<WerkzeugDef> {
                Vec::new()
            }
            fn ausfuehren(&mut self, _: &WerkzeugAufruf) -> Ergebnis {
                Ergebnis::gut("ok")
            }
        }

        struct ChunkSpion {
            chunks: Vec<String>,
        }

        impl Anbieter for ChunkSpion {
            fn modell_name(&self) -> &str {
                "test-didaktik"
            }
            fn antwort_grenze(&self) -> u32 {
                1024
            }
            fn schaetze_bitte(&self, _: &Bitte) -> u64 {
                100
            }
            fn sende_bitte(
                &self,
                _: &Bitte,
                text: &mut (dyn FnMut(&str) + Send),
            ) -> impl Future<Output = Result<Zug, crate::HttpFehler>> + Send {
                let mut voll = String::new();
                for teil in &self.chunks {
                    text(teil);
                    voll.push_str(teil);
                }
                async move {
                    Ok(Zug {
                        modell: "test-didaktik".into(),
                        text: voll,
                        aufrufe: Vec::new(),
                        stop: Stop::Ende,
                        verbrauch: Verbrauch::default(),
                        roh: None,
                    })
                }
            }
        }

        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let wahl = skills::waehle(&["frei"]);
        let mut kasten = DummyKasten;
        let verlauf = vec![Austausch {
            frage: "Starte mit Impuls.".into(),
            antwort: "Ein bewegter Körper trägt Impuls mit sich.".into(),
        }];

        let mut state = DidaktikState::neu(
            "Impuls",
            &LernProfil {
                vortest_quote: Some(0.2),
                cortex_beherrschung: Some(0.2),
                ..LernProfil::default()
            },
        );
        state.schritt(&ZugEreignis::default()); // Phase 1, Locked
        assert_eq!(state.formel_gate, FormelGate::Locked);

        // Buffered turn via `WEITER_BLOCK_AUFTRAG`: cleaned text must reach caller & return value.
        let empfangen = Arc::new(Mutex::new(Vec::<String>::new()));
        let empfangen_cb = Arc::clone(&empfangen);
        let spion = ChunkSpion {
            chunks: vec!["Es gilt $$F = m a$$. ".into(), "Alles klar?".into()],
        };
        let r = frei_zug_mit_optionen(
            &spion,
            &v,
            &mut kasten,
            &wahl,
            "",
            &verlauf,
            WEITER_BLOCK_AUFTRAG,
            &[],
            FreiOptionen {
                didaktik: Some(&state),
                ..FreiOptionen::default()
            },
            &mut move |d| empfangen_cb.lock().unwrap().push(d.to_string()),
        )
        .await
        .unwrap();

        assert_eq!(r.text, "Es gilt $$F = m a$$.");
        assert_eq!(*empfangen.lock().unwrap(), vec!["Es gilt $$F = m a$$."]);
        let asm = r
            .assembler_bericht
            .as_ref()
            .expect("productive FreiAntwort must carry ZugAssemblerBericht");
        assert_eq!(asm.gedaechtnisse.len(), 6);
        assert_eq!(asm.praefix_balken.len(), 5);
        assert_eq!(
            asm.praefix_balken.iter().map(|b| b.id).collect::<Vec<_>>(),
            vec![
                lern_core::assembler_abgleich::PraefixAbschnittId::Tools,
                lern_core::assembler_abgleich::PraefixAbschnittId::System,
                lern_core::assembler_abgleich::PraefixAbschnittId::Skript,
                lern_core::assembler_abgleich::PraefixAbschnittId::Verlauf,
                lern_core::assembler_abgleich::PraefixAbschnittId::AktuellerZug,
            ]
        );
        assert!(asm.verdicts.iter().any(|v| {
            v.aktion == lern_core::assembler_abgleich::SteuerungsAktion::Rewrite
                && v.vorher.as_deref() == Some("Es gilt $$F = m a$$. Alles klar?")
                && v.nachher.as_deref() == Some("Es gilt $$F = m a$$.")
        }));
        assert!(asm.verdicts.iter().any(|v| {
            v.aktion == lern_core::assembler_abgleich::SteuerungsAktion::Block
                && v.regel == "didaktik:formel_gate_verletzt"
        }));
        assert!(asm.verdicts.iter().any(|v| {
            v.quelle == lern_core::assembler_abgleich::SteuerungsQuelle::NoSpoilerGuardrail
        }));
        let log = std::fs::read_to_string(lern_core::applog::pfad(&v)).unwrap();
        assert!(log.contains("Formel trotz gesperrtem Gate"), "{log}");
        assert!(log.contains("Pseudofrage entfernt"), "{log}");

        // Edge case: when cleaning removes the entire buffered draft, never emit the raw text.
        let empfangen_leer = Arc::new(Mutex::new(Vec::<String>::new()));
        let empfangen_leer_cb = Arc::clone(&empfangen_leer);
        let spion_leer = ChunkSpion {
            chunks: vec!["Alles klar?".into()],
        };
        let r_leer = frei_zug_mit_optionen(
            &spion_leer,
            &v,
            &mut kasten,
            &wahl,
            "",
            &verlauf,
            WEITER_BLOCK_AUFTRAG,
            &[],
            FreiOptionen {
                didaktik: Some(&state),
                ..FreiOptionen::default()
            },
            &mut move |d| empfangen_leer_cb.lock().unwrap().push(d.to_string()),
        )
        .await
        .unwrap();

        assert!(!r_leer.text.contains("Alles klar?"), "{}", r_leer.text);
        assert_eq!(r_leer.text, FREI_OHNE_ANTWORT);
        assert_eq!(*empfangen_leer.lock().unwrap(), vec![FREI_OHNE_ANTWORT]);
        let asm_leer = r_leer.assembler_bericht.as_ref().unwrap();
        assert!(asm_leer.verdicts.iter().any(|v| {
            v.aktion == lern_core::assembler_abgleich::SteuerungsAktion::Rewrite
                && v.regel == "didaktik:pseudofrage_entfernt"
                && v.vorher.as_deref() == Some("Alles klar?")
                && v.nachher.as_deref() == Some(FREI_OHNE_ANTWORT)
        }));

        // Unbuffered streaming turn: chunks stream live, and `FreiAntwort.text` strips pseudo-questions.
        let empfangen_stream = Arc::new(Mutex::new(Vec::<String>::new()));
        let empfangen_stream_cb = Arc::clone(&empfangen_stream);
        let spion_stream = ChunkSpion {
            chunks: vec!["Ein Körper trägt Impuls. ".into(), "Alles klar?".into()],
        };
        let r_stream = frei_zug_mit_optionen(
            &spion_stream,
            &v,
            &mut kasten,
            &wahl,
            "",
            &verlauf,
            "Erkläre mir Impuls kurz.",
            &[],
            FreiOptionen {
                didaktik: Some(&state),
                ..FreiOptionen::default()
            },
            &mut move |d| empfangen_stream_cb.lock().unwrap().push(d.to_string()),
        )
        .await
        .unwrap();
        assert_eq!(r_stream.text, "Ein Körper trägt Impuls.");
        assert_eq!(r_stream.runden.len(), 1);
        assert_eq!(
            *empfangen_stream.lock().unwrap(),
            vec!["Ein Körper trägt Impuls. ", "Alles klar?"]
        );
        let asm_stream = r_stream.assembler_bericht.as_ref().unwrap();
        assert!(asm_stream.verdicts.iter().any(|v| {
            v.aktion == lern_core::assembler_abgleich::SteuerungsAktion::Rewrite
                && v.regel == "didaktik:pseudofrage_entfernt"
                && v.vorher.as_deref() == Some("Ein Körper trägt Impuls. Alles klar?")
                && v.nachher.as_deref() == Some("Ein Körper trägt Impuls.")
        }));
    }

    #[tokio::test]
    async fn vorbereiten_zug_mit_optionen_forwards_aufwand_system_denker_and_didaktik() {
        use lern_core::didaktik_policy::{LernProfil, ZugEreignis, REGIE_KOPF};
        use lern_core::ki::Verbrauch;
        use serde_json::json;
        use std::sync::{Arc, Mutex};

        struct DummyKasten;
        impl Werkzeugkasten for DummyKasten {
            fn werkzeuge(&self) -> Vec<WerkzeugDef> {
                Vec::new()
            }
            fn ausfuehren(&mut self, _: &WerkzeugAufruf) -> Ergebnis {
                Ergebnis::gut("ok")
            }
        }

        struct DenkerSpion {
            aufrufe: Arc<Mutex<Vec<String>>>,
        }
        impl ZusatzWerkzeug for DenkerSpion {
            fn def(&self) -> WerkzeugDef {
                WerkzeugDef {
                    name: "denker_fragen".into(),
                    beschreibung: "Denker fragen".into(),
                    schema: json!({"type": "object"}),
                }
            }
            fn ausfuehren<'a>(
                &'a mut self,
                eingabe: &'a serde_json::Value,
            ) -> Pin<Box<dyn Future<Output = (Ergebnis, f64)> + Send + 'a>> {
                let aufrufe = Arc::clone(&self.aufrufe);
                let text = eingabe.to_string();
                Box::pin(async move {
                    aufrufe.lock().unwrap().push(text);
                    (Ergebnis::gut("Denker-Hinweis"), 0.02)
                })
            }
        }

        #[derive(Default)]
        struct Gesehen {
            aufwaende: Vec<Option<String>>,
            systeme: Vec<String>,
            nutzer_texte: Vec<String>,
            werkzeuge: Vec<Vec<String>>,
        }

        struct VorbereitenSpion {
            gesehen: Arc<Mutex<Gesehen>>,
        }
        impl Anbieter for VorbereitenSpion {
            fn modell_name(&self) -> &str {
                "test-vorbereiten"
            }
            fn antwort_grenze(&self) -> u32 {
                1024
            }
            fn schaetze_bitte(&self, _: &Bitte) -> u64 {
                100
            }
            fn sende_bitte(
                &self,
                bitte: &Bitte,
                text: &mut (dyn FnMut(&str) + Send),
            ) -> impl Future<Output = Result<Zug, crate::HttpFehler>> + Send {
                self.sende_bitte_mit_aufwand(bitte, None, text)
            }
            fn sende_bitte_mit_aufwand(
                &self,
                bitte: &Bitte,
                aufwand: Option<&str>,
                text: &mut (dyn FnMut(&str) + Send),
            ) -> impl Future<Output = Result<Zug, crate::HttpFehler>> + Send {
                let runde = {
                    let mut g = self.gesehen.lock().unwrap();
                    g.aufwaende.push(aufwand.map(str::to_string));
                    g.systeme.push(bitte.system.clone());
                    let nutzer = bitte
                        .nachrichten
                        .first()
                        .map(|m| {
                            m.teile
                                .iter()
                                .filter_map(|t| match t {
                                    Teil::Text(s) => Some(s.as_str()),
                                    _ => None,
                                })
                                .collect::<Vec<_>>()
                                .join("\n")
                        })
                        .unwrap_or_default();
                    g.nutzer_texte.push(nutzer);
                    g.werkzeuge
                        .push(bitte.werkzeuge.iter().map(|w| w.name.clone()).collect());
                    g.aufwaende.len()
                };
                let zug = match runde {
                    // Round 1: call `denker_fragen` without text.
                    1 => Zug {
                        modell: "test-vorbereiten".into(),
                        text: String::new(),
                        aufrufe: vec![WerkzeugAufruf {
                            id: "call_denker".into(),
                            name: "denker_fragen".into(),
                            eingabe: json!({"frage": "Herleitung pruefen"}),
                        }],
                        stop: Stop::Werkzeug,
                        verbrauch: Verbrauch::default(),
                        roh: None,
                    },
                    // Round 2: end without text so the mandatory final text-only plan round runs.
                    2 => Zug {
                        modell: "test-vorbereiten".into(),
                        text: String::new(),
                        aufrufe: Vec::new(),
                        stop: Stop::Ende,
                        verbrauch: Verbrauch::default(),
                        roh: None,
                    },
                    // Round 3: final text-only plan round.
                    _ => {
                        let plan = "1. Einstieg\n2. Herleitung";
                        text(plan);
                        Zug {
                            modell: "test-vorbereiten".into(),
                            text: plan.into(),
                            aufrufe: Vec::new(),
                            stop: Stop::Ende,
                            verbrauch: Verbrauch::default(),
                            roh: None,
                        }
                    }
                };
                async move { Ok(zug) }
            }
        }

        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let wahl = skills::waehle(&["frei"]);
        let mut kasten = DummyKasten;
        let denker_aufrufe = Arc::new(Mutex::new(Vec::new()));
        let mut denker = DenkerSpion {
            aufrufe: Arc::clone(&denker_aufrufe),
        };
        let gesehen = Arc::new(Mutex::new(Gesehen::default()));
        let spion = VorbereitenSpion {
            gesehen: Arc::clone(&gesehen),
        };
        let mut didaktik = DidaktikState::neu("Optik", &LernProfil::default());
        didaktik.schritt(&ZugEreignis::default());

        let antwort = vorbereiten_zug_mit_optionen(
            &spion,
            &v,
            &mut kasten,
            &wahl,
            "",
            &[],
            "Bereite eine Lektion zu Optik vor.",
            &[],
            FreiOptionen {
                aufwand: Some("high"),
                system_zusatz:
                    "\n\n# A/B-Wahlen\n<daten art=\"ab_wahlen\">\n- G2 optik: Variante A\n</daten>",
                zusatz_werkzeug: Some(&mut denker),
                didaktik: Some(&didaktik),
                ..FreiOptionen::default()
            },
            &mut |_| {},
        )
        .await
        .unwrap();

        assert_eq!(antwort.text, "1. Einstieg\n2. Herleitung");
        assert_eq!(denker_aufrufe.lock().unwrap().len(), 1);
        assert!(antwort.kosten_usd >= 0.02);

        let g = gesehen.lock().unwrap();
        assert_eq!(
            g.aufwaende.len(),
            3,
            "tool round + empty round + final plan round"
        );
        assert!(
            g.aufwaende.iter().all(|a| a.as_deref() == Some("high")),
            "aufwand must reach every round including final plan round: {:?}",
            g.aufwaende
        );
        for sys in &g.systeme {
            assert!(sys.contains("# A/B-Wahlen"), "system_zusatz missing: {sys}");
            assert!(
                !sys.contains(REGIE_KOPF),
                "didaktik must not be in system: {sys}"
            );
        }
        for u in &g.nutzer_texte {
            assert!(
                u.contains(REGIE_KOPF),
                "didaktik missing in user message: {u}"
            );
        }
        assert!(
            g.werkzeuge
                .iter()
                .all(|ws| ws.iter().any(|w| w == "denker_fragen")),
            "denker_fragen must be exposed: {:?}",
            g.werkzeuge
        );
        let asm = antwort
            .assembler_bericht
            .as_ref()
            .expect("vorbereiten turn must carry assembler_bericht");
        assert!(asm
            .verdicts
            .iter()
            .any(|v| v.quelle == SteuerungsQuelle::DidaktikPhasenGate
                && v.regel == "didaktik:inaktiv"));
        assert!(asm
            .verdicts
            .iter()
            .any(|v| v.quelle == SteuerungsQuelle::NoSpoilerGuardrail
                && v.regel == "no_spoiler:vorbereiten"));
    }
}
