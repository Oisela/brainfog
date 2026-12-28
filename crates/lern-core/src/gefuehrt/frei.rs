//! Free chats in the log. A chat is a session of the kind `frei`: `tutor_start` and `tutor_nachricht`
//! like any other, so it can be continued on every device and nothing is stored twice. It has no
//! phases and no tasks, and no guided action reaches it: [`TutorSitzung::lade`] does not open one.
//!
//! What the model may see and do stays where it was, in `lern_mcp::tutor`. A chat only remembers the
//! words that already came back from there.

use serde_json::json;

use super::{gesperrt, GefuehrtFehler, Result, TutorModus, TutorRolle, TutorSitzung};
use chrono::{DateTime, FixedOffset};

use crate::modellmeldung::{self, Modellmeldung};
use crate::{ki, Id, Vault};

/// Length of a title. The list is one line, the question stays whole in the chat.
pub const MAX_TITEL_ZEICHEN: usize = 80;
/// Stands where a picture was. Bytes stay out of the log, whatever a text carries (`FORMAT.md`, rule 9).
const ANHANG: &str = "[Anhang]";
const BASE64: &str = ";base64,";
/// `data:` plus what a media type may take; further away the marker belongs to some other text.
const MAX_DATA_KOPF: usize = 100;
/// A wrapped base64 line at least this long, without spaces, is no word of the text.
const MIN_B64_ZEILE: usize = 16;

/// One question and its answer. The answer is empty if the model said nothing or a crash came
/// between the two lines.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ChatAustausch {
    pub frage: String,
    pub antwort: String,
    /// Which model answered, as the log of the chat says (MA2); none for a line from before it.
    pub meldung: Option<Modellmeldung>,
}

/// What a saved answer says of its model: only a line that carries `gemeldet` does (MA2); an older
/// line does not, and is not called "unknown" for that.
fn meldung_von(n: &super::TutorNachricht) -> Option<Modellmeldung> {
    let gemeldet = n.gemeldet.as_deref()?;
    Some(modellmeldung::aus_log(
        n.modell.as_deref()?,
        n.aufwand.as_deref().unwrap_or(""),
        Some(gemeldet),
    ))
}

/// How an answer went (0.8, S1): what its `tutor_nachricht` carries, so the log shows where the
/// time of a turn goes.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Messung {
    /// The numbers below were measured (a turn of the free tutor); false for an answer that only
    /// names its model (the live mode, which times nothing here).
    pub zeiten: bool,
    /// The model the connection reported (MA2); `Some("")` when it reported none. Not `None`
    /// is what makes the line say so, so an old line (no field) is told from "reported nothing".
    pub gemeldet: Option<String>,
    /// From the start of the turn to the saved answer.
    pub dauer_ms: u32,
    /// From the start of the turn to its first word; none when it said nothing.
    pub erstes_wort_ms: Option<u32>,
    pub werkzeug_runden: u32,
    /// Its tool calls in order (0.8, N3); empty where the connection does not see them as they come.
    pub aufrufe: Vec<Aufrufzeit>,
    /// Each call of the model in the turn (TW1); empty where the connection does not see its rounds.
    pub runden: Vec<Rundenzeit>,
    /// From the start of the turn until its first tile stood on the board (TW2); none without one.
    pub erste_kachel_ms: Option<u32>,
    /// From the start of the turn until context/prompt assembly finished (#2342); none if unmeasured.
    pub kontext_ms: Option<u32>,
    /// Prompt-cache read tokens across this turn's model calls (#2342), if reported by the provider.
    pub cache_treffer: Option<u64>,
    /// Thinking/reasoning tokens across this turn's model calls (#2342), if reported by the provider.
    pub thinking_tokens: Option<u64>,
}

/// One call of the model within a turn (TW1), in ms from the start of the turn like `dauer_ms`:
/// shows whether the wait goes to the model (and how much it read and wrote) or to the tools.
#[derive(Debug, Clone, Default, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct Rundenzeit {
    pub start_ms: u32,
    pub ende_ms: u32,
    /// Input tokens of the call, cached ones included: the size of the context.
    pub kontext_tokens: u64,
    /// Output tokens, the reasoning included.
    pub aus_tokens: u64,
    /// Prompt-cache read tokens reported for this call (#2342).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cache_treffer: Option<u64>,
    /// Thinking/reasoning tokens reported for this call (#2342).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub thinking_tokens: Option<u64>,
    /// The tools this call asked for, run after it, in order.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub werkzeuge: Vec<Werkzeugdauer>,
}

/// One tool run after a call of the model (TW1).
#[derive(Debug, Clone, Default, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct Werkzeugdauer {
    pub werkzeug: String,
    pub dauer_ms: u32,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub abgelehnt: bool,
}

/// One tool call of a turn (0.8, N3), in ms from the start of the turn like `dauer_ms`: shows
/// whether the time before the first stroke and between strokes goes to the tutor or the playing.
#[derive(Debug, Clone, Default, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(default)]
pub struct Aufrufzeit {
    pub werkzeug: String,
    /// The model began writing the call.
    pub start_ms: u32,
    /// Its input was complete; none when the turn broke off before.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fertig_ms: Option<u32>,
    /// `brett_block`: when each step went to the app before the call was complete (Mitspielen).
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub vorab_ms: Vec<u32>,
    /// The tool refused it.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub abgelehnt: bool,
}

/// When the first tile of a turn stood on the board, from its calls as the subscription sees them
/// (TW2): the first step played ahead, else the end of the first `brett_block` not refused.
pub fn erste_kachel(aufrufe: &[Aufrufzeit]) -> Option<u32> {
    aufrufe
        .iter()
        .filter(|a| a.werkzeug == "brett_block")
        .find_map(|a| {
            a.vorab_ms
                .first()
                .copied()
                .or(a.fertig_ms.filter(|_| !a.abgelehnt))
        })
}

/// The first question as the title of a chat: one line, cut at a word if there is one.
pub fn chat_titel(frage: &str) -> String {
    let zeile = frage.split_whitespace().collect::<Vec<_>>().join(" ");
    if zeile.chars().count() <= MAX_TITEL_ZEICHEN {
        return zeile;
    }
    let schnitt: String = zeile.chars().take(MAX_TITEL_ZEICHEN - 1).collect();
    let schnitt = match schnitt.rfind(' ') {
        Some(i) if i >= MAX_TITEL_ZEICHEN / 2 => &schnitt[..i],
        _ => schnitt.as_str(),
    };
    format!("{}…", schnitt.trim_end())
}

/// A text without inline pictures or attachments (`data:…;base64,…`); the words around them stay.
fn ohne_binaer(text: &str) -> String {
    let mut aus = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(i) = rest.find("data:") {
        let kopf = &rest[i..];
        let marke = kopf
            .char_indices()
            .take(MAX_DATA_KOPF)
            .take_while(|(_, c)| !c.is_whitespace())
            .find(|(j, _)| kopf[*j..].starts_with(BASE64));
        let Some((j, _)) = marke else {
            aus.push_str(&rest[..i + "data:".len()]);
            rest = &rest[i + "data:".len()..];
            continue;
        };
        aus.push_str(&rest[..i]);
        aus.push_str(ANHANG);
        let daten = &kopf[j + BASE64.len()..];
        rest = &daten[base64_ende(daten)..];
    }
    aus.push_str(rest);
    aus
}

fn ist_base64(c: char) -> bool {
    c.is_ascii_alphanumeric() || matches!(c, '+' | '/' | '=')
}

/// Where a base64 run ends. MIME and PEM wrap it every 64 or 76 characters, so a line break belongs
/// to the run if the next line is padded, or base64 to its end and long enough that it is no word
/// of the text. Padding ends the data, and so does a line shorter than the one before: that was the
/// last one. A short unpadded last line stays as text; it carries a few bytes at most.
fn base64_ende(daten: &str) -> usize {
    let lauf = |s: &str| s.find(|c: char| !ist_base64(c)).unwrap_or(s.len());
    let mut anfang = 0;
    let mut ende = lauf(daten);
    // The first line shares its width with `data:…`, so only wrapped lines set it.
    let mut breite: Option<usize> = None;
    loop {
        let zeile = &daten[anfang..ende];
        if zeile.is_empty() || zeile.contains('=') || breite.is_some_and(|b| zeile.len() < b) {
            return ende;
        }
        let danach = &daten[ende..];
        let umbruch = if danach.starts_with("\r\n") {
            2
        } else if danach.starts_with('\n') {
            1
        } else {
            return ende;
        };
        let naechste = &danach[umbruch..];
        let n = lauf(naechste);
        let bis_zeilenende = matches!(naechste[n..].chars().next(), None | Some('\r' | '\n'));
        // Padding closes the data, so text may follow it on the same line.
        let gepolstert = naechste[..n].ends_with('=');
        if !gepolstert && !(bis_zeilenende && n >= MIN_B64_ZEILE) {
            return ende;
        }
        if anfang > 0 {
            breite = Some(zeile.len());
        }
        anfang = ende + umbruch;
        ende = anfang + n;
    }
}

/// Sums optional token counts, returning `None` when no call reported a value.
pub fn summe_opt(werte: impl IntoIterator<Item = Option<u64>>) -> Option<u64> {
    werte.into_iter().flatten().reduce(u64::saturating_add)
}

/// A measured turn as one line of the app log (TW1), seconds with one decimal.
fn zug_zeile(m: &Messung, modell: &str) -> String {
    let s = |ms: u32| format!("{:.1} s", f64::from(ms) / 1000.0);
    let mut t = format!("{} gesamt", s(m.dauer_ms));
    if let Some(ms) = m.kontext_ms {
        t.push_str(&format!(", Kontext {}", s(ms)));
    }
    if let Some(ms) = m.erstes_wort_ms {
        t.push_str(&format!(", erstes Wort {}", s(ms)));
    }
    if let Some(ms) = m.erste_kachel_ms {
        t.push_str(&format!(", erste Kachel {}", s(ms)));
    }
    if let Some(n) = m.cache_treffer {
        t.push_str(&format!(", Cache {n}"));
    }
    if let Some(n) = m.thinking_tokens {
        t.push_str(&format!(", Denken {n}"));
    }
    t.push_str(&format!(", {} Werkzeugrunden", m.werkzeug_runden));
    for (i, r) in m.runden.iter().enumerate() {
        t.push_str(&format!(
            ", Aufruf {} {} ({} Kontext, {} aus)",
            i + 1,
            s(r.ende_ms.saturating_sub(r.start_ms)),
            r.kontext_tokens,
            r.aus_tokens
        ));
        for w in &r.werkzeuge {
            let nein = if w.abgelehnt { " abgelehnt" } else { "" };
            t.push_str(&format!(", {} {}{nein}", w.werkzeug, s(w.dauer_ms)));
        }
    }
    format!("{t}, {modell}")
}

impl TutorSitzung {
    /// Writes the start of a chat, with the whiteboard it belongs to. The title comes from the
    /// question, no call is made.
    fn chat_anlegen(
        vault: &Vault,
        frage: &str,
        modell: &str,
        aufwand: &str,
        brett: Option<&str>,
    ) -> Result<Self> {
        ki::geraet(vault)?;
        let mut s = Self::leer(vault, Id::new());
        let mut start = json!({
            "thema": chat_titel(&ohne_binaer(frage)),
            "modus": TutorModus::Frei,
            "modell": modell,
            "aufwand": aufwand,
            "lektionen": [],
        });
        if let Some(b) = brett {
            start["brett"] = b.into();
        }
        s.schreibe("tutor_start", start)?;
        Ok(s)
    }

    /// One exchange. An answer that is empty leaves no line: the reader takes it as "no answer".
    /// The answer names the model and effort that gave it (0.7, K8). Both lines are written in one
    /// batch so a partial write cannot duplicate the learner's question on retry.
    fn chat_anhaengen(
        &mut self,
        a: &ChatAustausch,
        modell: &str,
        aufwand: &str,
        messung: Option<&Messung>,
    ) -> Result<()> {
        let baue = |felder: serde_json::Value| {
            let serde_json::Value::Object(mut e) = felder else {
                unreachable!("events are built as objects");
            };
            e.insert("art".into(), "tutor_nachricht".into());
            e.insert("sitzung".into(), self.id.to_string().into());
            e
        };
        let mut paket = vec![baue(
            json!({"rolle": "lernender", "text": ohne_binaer(&a.frage)}),
        )];
        if !a.antwort.trim().is_empty() {
            let mut felder = json!({"rolle": "tutor", "text": ohne_binaer(&a.antwort), "modell": modell, "aufwand": aufwand});
            if let Some(m) = messung {
                if let Some(g) = &m.gemeldet {
                    felder["gemeldet"] = json!(g.trim());
                }
                if m.zeiten {
                    felder["dauer_ms"] = m.dauer_ms.into();
                    felder["werkzeug_runden"] = m.werkzeug_runden.into();
                    if let Some(ms) = m.erstes_wort_ms {
                        felder["erstes_wort_ms"] = ms.into();
                    }
                    // Always there (TE4), so a line without data reads as "this connection reported
                    // none" and not as an old line: empty `aufrufe`, `kontext_tokens` null.
                    felder["aufrufe"] = json!(m.aufrufe);
                    felder["kontext_tokens"] =
                        json!(m.runden.iter().map(|r| r.kontext_tokens).max());
                    if !m.runden.is_empty() {
                        felder["runden"] = json!(m.runden);
                    }
                    if let Some(ms) = m.erste_kachel_ms {
                        felder["erste_kachel_ms"] = ms.into();
                    }
                    if let Some(ms) = m.kontext_ms {
                        felder["kontext_ms"] = ms.into();
                    }
                    if let Some(n) = m.cache_treffer {
                        felder["cache_treffer"] = n.into();
                    }
                    if let Some(n) = m.thinking_tokens {
                        felder["thinking_tokens"] = n.into();
                    }
                    crate::applog::schreibe(&self.vault, "Tutor-Zug", &zug_zeile(m, modell));
                }
            }
            paket.push(baue(felder));
        }
        let geraet = ki::geraet(&self.vault)?;
        if !self.trocken {
            crate::log::append_many(&self.vault.path(super::ORDNER), &geraet, paket.clone())?;
        }
        for e in &paket {
            self.anwenden(e);
        }
        Ok(())
    }

    fn chat_verlauf(&self) -> Vec<ChatAustausch> {
        let mut verlauf: Vec<ChatAustausch> = Vec::new();
        for n in &self.nachrichten {
            match (n.rolle, verlauf.last_mut()) {
                (TutorRolle::Lernender, _) => verlauf.push(ChatAustausch {
                    frage: n.text.clone(),
                    antwort: String::new(),
                    meldung: None,
                }),
                (TutorRolle::Tutor, Some(a)) if a.antwort.is_empty() => {
                    a.antwort.clone_from(&n.text);
                    a.meldung = meldung_von(n);
                }
                // Two devices at the same second can cross; nothing gets lost for that.
                (TutorRolle::Tutor, _) => verlauf.push(ChatAustausch {
                    frage: String::new(),
                    antwort: n.text.clone(),
                    meldung: meldung_von(n),
                }),
            }
        }
        verlauf
    }
}

/// The running chat. Every exchange goes to the log right after its answer, and what could not be
/// written stays marked, so the next answer or leaving the chat tries again.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct FreiChat {
    id: Option<Id>,
    /// The whiteboard a new chat belongs to (0.6, K1), written into its `tutor_start`.
    brett: Option<String>,
    verlauf: Vec<ChatAustausch>,
    /// Exchanges of `verlauf` that are in the log.
    gesichert: usize,
    /// Skills the tutor fetched in this chat (`faehigkeit_holen`, PA6): they stay for its next
    /// turns, so he need not fetch them again. Only here: a chat opened again starts without.
    geholt: Vec<String>,
}

impl FreiChat {
    /// A chat from the logs of all devices.
    pub fn oeffne(vault: &Vault, id: Id) -> Result<Self> {
        let s = TutorSitzung::lies(vault, id)?;
        if s.modus != TutorModus::Frei || s.geloescht {
            return Err(GefuehrtFehler::Unbekannt);
        }
        let verlauf = s.chat_verlauf();
        Ok(FreiChat {
            id: Some(id),
            brett: s.brett,
            gesichert: verlauf.len(),
            verlauf,
            geholt: Vec::new(),
        })
    }

    /// An empty chat that will belong to `brett` (UE7: an exercise starts again, its talk with it).
    pub fn leer_zum_brett(brett: &str) -> Self {
        FreiChat {
            brett: Some(brett.to_string()),
            ..Self::default()
        }
    }

    /// The chat of a whiteboard (0.6, K1): the last one started on it that is not deleted, else a
    /// new one that will belong to it. Opening a whiteboard goes on with its talk.
    pub fn zum_brett(vault: &Vault, brett: &str) -> Result<Self> {
        let gelesen = crate::log::read_shared(&vault.path(super::ORDNER))?;
        for e in gelesen.events.iter().rev() {
            let text = |k: &str| e.get(k).and_then(serde_json::Value::as_str);
            if !matches!(text("art"), Some("tutor_start" | "tutor_brett"))
                || text("brett") != Some(brett)
            {
                continue;
            }
            match text("sitzung")
                .and_then(|s| s.parse().ok())
                .map(|id| Self::oeffne(vault, id))
            {
                Some(Ok(chat)) => {
                    return Ok(FreiChat {
                        brett: Some(brett.to_string()),
                        ..chat
                    })
                }
                Some(Err(GefuehrtFehler::Unbekannt)) | None => {}
                Some(Err(e)) => return Err(e),
            }
        }
        Ok(FreiChat {
            brett: Some(brett.to_string()),
            ..Self::default()
        })
    }

    /// He just started writing, without „+“ (test point 11): the whiteboard the tutor made since
    /// `seit` (the start of the round) becomes the one of this chat, so opening it goes on with
    /// this talk. A chat that has a whiteboard keeps it. Before the first saved exchange the
    /// `tutor_start` will name it, after that `tutor_brett` does.
    pub fn zum_neuen_whiteboard(
        &mut self,
        vault: &Vault,
        seit: DateTime<FixedOffset>,
    ) -> Result<()> {
        if self.brett.is_some() {
            return Ok(());
        }
        let seit = seit.timestamp_millis();
        let neu = crate::bretter::whiteboards::liste(vault)?
            .into_iter()
            .filter(|k| {
                k.id.parse::<Id>()
                    .is_ok_and(|id| i64::try_from(id.ms()).is_ok_and(|ms| ms >= seit))
            })
            .map(|k| k.id)
            .max();
        let Some(brett) = neu else {
            return Ok(());
        };
        if let Some(id) = self.id {
            TutorSitzung::leer(vault, id).schreibe("tutor_brett", json!({ "brett": brett }))?;
        }
        self.brett = Some(brett);
        Ok(())
    }

    pub fn id(&self) -> Option<Id> {
        self.id
    }

    /// The whiteboard this chat belongs to, if any.
    pub fn brett(&self) -> Option<&str> {
        self.brett.as_deref()
    }

    /// All exchanges, oldest first. How many of them go to the model is the caller's limit.
    pub fn verlauf(&self) -> &[ChatAustausch] {
        &self.verlauf
    }

    /// The skills fetched in this chat so far.
    pub fn geholt(&self) -> &[String] {
        &self.geholt
    }

    /// Keeps what a turn fetched, each once.
    pub fn merke_geholt(&mut self, namen: &[String]) {
        for n in namen {
            if !self.geholt.contains(n) {
                self.geholt.push(n.clone());
            }
        }
    }

    /// Takes a finished exchange and saves it at once. The answer stays in the chat if that fails.
    pub fn antwort(
        &mut self,
        vault: &Vault,
        frage: &str,
        antwort: &str,
        modell: &str,
        aufwand: &str,
        messung: Option<&Messung>,
    ) -> Result<()> {
        let meldung = messung
            .and_then(|m| m.gemeldet.as_deref())
            .filter(|_| !antwort.trim().is_empty())
            .map(|g| modellmeldung::aus_log(modell, aufwand, Some(g)));
        self.verlauf.push(ChatAustausch {
            frage: frage.trim().to_string(),
            antwort: antwort.to_string(),
            meldung,
        });
        self.schreibe_offene(vault, modell, aufwand, messung)
    }

    /// Writes what is not in the log yet.
    pub fn sichere(&mut self, vault: &Vault, modell: &str, aufwand: &str) -> Result<()> {
        self.schreibe_offene(vault, modell, aufwand, None)
    }

    /// `messung` belongs to the newest exchange only; one left over from a failed write has none.
    fn schreibe_offene(
        &mut self,
        vault: &Vault,
        modell: &str,
        aufwand: &str,
        messung: Option<&Messung>,
    ) -> Result<()> {
        let Some(erste) = self.verlauf.get(self.gesichert) else {
            return Ok(());
        };
        let mut sitzung = match self.id {
            Some(id) => TutorSitzung::leer(vault, id),
            None => {
                let s = TutorSitzung::chat_anlegen(
                    vault,
                    &erste.frage,
                    modell,
                    aufwand,
                    self.brett.as_deref(),
                )?;
                self.id = Some(s.id);
                s
            }
        };
        // shortcut: an answer whose write failed earlier gets the model of the call that saves it;
        // keep the model per exchange if failed writes turn out to matter.
        while let Some(a) = self.verlauf.get(self.gesichert) {
            let m = messung.filter(|_| self.gesichert + 1 == self.verlauf.len());
            sitzung.chat_anhaengen(a, modell, aufwand, m)?;
            self.gesichert += 1;
        }
        Ok(())
    }

    /// One answer of a model on any connection: the event `tutor` of every session, so the log
    /// of the chat says which model with which effort and which prompt answered (test point 50;
    /// Z2, Z-E8: the subscription's lacked the effort, the API's were missing). Tokens and cost of
    /// a paid call stay in `ausgaben/`. Before the first saved exchange there is no chat for it.
    pub fn aufruf_festhalten(
        &self,
        vault: &Vault,
        modell: &str,
        aufwand: &str,
        prompt_version: u32,
    ) -> Result<()> {
        let Some(id) = self.id else {
            return Ok(());
        };
        TutorSitzung::leer(vault, id).schreibe(
            "tutor",
            json!({"modell": modell, "aufwand": aufwand, "prompt_version": prompt_version}),
        )
    }
}

/// Takes a chat out of the list. The log keeps every line (`FORMAT.md`, rule 6): one more event says
/// it is gone, so an older app or a look into the file still finds the text.
pub fn chat_loeschen(vault: &Vault, id: Id) -> Result<()> {
    let mut s = TutorSitzung::lies(vault, id)?;
    if s.modus != TutorModus::Frei {
        return gesperrt("Nur freie Chats lassen sich löschen.");
    }
    if s.geloescht {
        return Ok(());
    }
    s.schreibe("tutor_geloescht", json!({}))
}

#[cfg(test)]
mod tests {
    use super::super::{fortschritt, liste, Start};
    use super::*;
    use crate::log;
    use crate::{gehirn, lernzeit};
    use chrono::{DateTime, Local};

    const MODELL: &str = "claude-opus-5-5";
    const AUFWAND: &str = "medium";

    fn vault() -> (tempfile::TempDir, Vault) {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("test").unwrap();
        (dir, v)
    }

    fn chat(v: &Vault, fragen: &[&str]) -> FreiChat {
        let mut c = FreiChat::default();
        for f in fragen {
            c.antwort(v, f, &format!("Antwort auf {f}"), MODELL, AUFWAND, None)
                .unwrap();
        }
        c
    }

    fn ereignisse(v: &Vault) -> Vec<log::Event> {
        log::read_all(&v.path("sitzungen")).unwrap().events
    }

    fn zeit(s: &str) -> DateTime<chrono::FixedOffset> {
        DateTime::parse_from_rfc3339(s).unwrap()
    }

    #[test]
    fn a_title_is_one_line_from_the_question_and_cut_at_a_word() {
        assert_eq!(
            chat_titel("  Was ist\n  ein Gitter? "),
            "Was ist ein Gitter?"
        );
        let lang = "Warum ".repeat(30);
        let t = chat_titel(&lang);
        assert!(t.chars().count() <= MAX_TITEL_ZEICHEN, "{t}");
        assert!(t.ends_with("Warum…"), "{t}");
        // Multi-byte text is cut between characters, even without a space to cut at.
        let ohne = "ä".repeat(200);
        assert_eq!(chat_titel(&ohne).chars().count(), MAX_TITEL_ZEICHEN);
    }

    #[test]
    fn every_answer_is_in_the_log_before_the_next_question() {
        let (_d, v) = vault();
        let mut c = chat(&v, &["Erste Frage"]);
        let id = c.id().unwrap();
        // Read from disk, nothing was closed or left: this is what a crash would find.
        assert_eq!(
            FreiChat::oeffne(&v, id).unwrap().verlauf(),
            [ChatAustausch {
                frage: "Erste Frage".into(),
                antwort: "Antwort auf Erste Frage".into(),
                meldung: None,
            }]
        );
        c.antwort(&v, "Zweite", "Ja.", MODELL, AUFWAND, None)
            .unwrap();
        assert_eq!(FreiChat::oeffne(&v, id).unwrap(), c);
        let start = &ereignisse(&v)[0];
        assert_eq!(start["art"], "tutor_start");
        assert_eq!(start["modus"], "frei");
        assert_eq!(start["thema"], "Erste Frage");
        assert_eq!(start["sitzung"], id.to_string());
    }

    #[test]
    fn every_answer_names_the_model_and_effort_that_gave_it() {
        let (_d, v) = vault();
        let mut c = FreiChat::default();
        c.antwort(&v, "Eins", "A", "m-1", "low", None).unwrap();
        c.antwort(&v, "Zwei", "B", "abo:m-2", "high", None).unwrap();
        let e = ereignisse(&v);
        let tutor: Vec<_> = e
            .iter()
            .filter(|z| z.get("rolle").and_then(|r| r.as_str()) == Some("tutor"))
            .map(|z| (z["modell"].clone(), z["aufwand"].clone()))
            .collect();
        assert_eq!(
            tutor,
            [
                (json!("m-1"), json!("low")),
                (json!("abo:m-2"), json!("high"))
            ]
        );
        let lernender = e
            .iter()
            .find(|z| z.get("rolle").and_then(|r| r.as_str()) == Some("lernender"))
            .unwrap();
        assert!(lernender.get("modell").is_none());
        assert_eq!(FreiChat::oeffne(&v, c.id().unwrap()).unwrap(), c);
    }

    /// 0.8, N3: the log says per call where the time of a drawing turn went.
    #[test]
    fn the_answer_lists_its_calls_with_their_times() {
        let (_d, v) = vault();
        let mut c = chat(&v, &[]);
        let m = Messung {
            zeiten: true,
            gemeldet: None,
            dauer_ms: 9_000,
            erstes_wort_ms: None,
            werkzeug_runden: 2,
            aufrufe: vec![
                Aufrufzeit {
                    werkzeug: "brett_block".into(),
                    start_ms: 2_100,
                    fertig_ms: Some(4_000),
                    abgelehnt: true,
                    ..Aufrufzeit::default()
                },
                Aufrufzeit {
                    werkzeug: "brett_block".into(),
                    start_ms: 5_000,
                    fertig_ms: None,
                    vorab_ms: vec![5_600, 5_600, 6_200],
                    abgelehnt: false,
                },
            ],
            runden: Vec::new(),
            erste_kachel_ms: None,
            ..Messung::default()
        };
        c.antwort(&v, "Feld?", "A", MODELL, AUFWAND, Some(&m))
            .unwrap();
        let tutor = ereignisse(&v)
            .into_iter()
            .find(|z| z.get("rolle").and_then(|r| r.as_str()) == Some("tutor"))
            .unwrap();
        assert_eq!(
            tutor["aufrufe"],
            json!([
                {"werkzeug": "brett_block", "start_ms": 2_100, "fertig_ms": 4_000, "abgelehnt": true},
                {"werkzeug": "brett_block", "start_ms": 5_000, "vorab_ms": [5_600, 5_600, 6_200]},
            ])
        );
    }

    /// TW1: the log says per call of the model how long it took, how much it read and wrote, and
    /// how long each tool after it ran.
    #[test]
    fn the_answer_lists_its_rounds_with_context_and_tool_times() {
        let (_d, v) = vault();
        let mut c = chat(&v, &[]);
        let m = Messung {
            zeiten: true,
            dauer_ms: 20_000,
            werkzeug_runden: 1,
            runden: vec![
                Rundenzeit {
                    start_ms: 100,
                    ende_ms: 12_000,
                    kontext_tokens: 66_000,
                    aus_tokens: 990,
                    werkzeuge: vec![Werkzeugdauer {
                        werkzeug: "suche".into(),
                        dauer_ms: 7_000,
                        abgelehnt: false,
                    }],
                    ..Rundenzeit::default()
                },
                Rundenzeit {
                    start_ms: 19_000,
                    ende_ms: 20_000,
                    kontext_tokens: 68_000,
                    aus_tokens: 120,
                    werkzeuge: Vec::new(),
                    ..Rundenzeit::default()
                },
            ],
            erste_kachel_ms: Some(18_500),
            ..Messung::default()
        };
        c.antwort(&v, "Feld?", "A", MODELL, AUFWAND, Some(&m))
            .unwrap();
        let tutor = ereignisse(&v)
            .into_iter()
            .find(|z| z.get("rolle").and_then(|r| r.as_str()) == Some("tutor"))
            .unwrap();
        assert_eq!(
            tutor["runden"],
            json!([
                {"start_ms": 100, "ende_ms": 12_000, "kontext_tokens": 66_000, "aus_tokens": 990,
                 "werkzeuge": [{"werkzeug": "suche", "dauer_ms": 7_000}]},
                {"start_ms": 19_000, "ende_ms": 20_000, "kontext_tokens": 68_000, "aus_tokens": 120},
            ])
        );
        assert_eq!(tutor["aufrufe"], json!([]));
        assert_eq!(tutor["kontext_tokens"], 68_000);
        assert_eq!(tutor["erste_kachel_ms"], 18_500);
        // The same in the app log, to be sent from a release build.
        let zeile = crate::applog::letzte(&v, 1).pop().unwrap();
        assert!(
            zeile.contains(
                "Tutor-Zug: 20.0 s gesamt, erste Kachel 18.5 s, 1 Werkzeugrunden, \
                 Aufruf 1 11.9 s (66000 Kontext, 990 aus), suche 7.0 s, \
                 Aufruf 2 1.0 s (68000 Kontext, 120 aus)"
            ),
            "{zeile}"
        );
    }

    /// TE5: a staged turn of Gemini Live reaches the line of the chat with the same fields as the
    /// API and the subscription.
    #[test]
    fn a_gemini_live_turn_writes_aufrufe_and_kontext_tokens() {
        let (_d, v) = vault();
        let mut c = chat(&v, &[]);
        let mut z = super::super::LiveZug::default();
        z.werkzeuge(&["brett_lege".into()], 100, 700, &[false]);
        z.verbrauch(900, 52_000, 120, None, None);
        z.gesagt(950);
        c.antwort(
            &v,
            "Feld?",
            "A",
            "gemini-live",
            "",
            Some(&z.messung(1_000, "gemini-live")),
        )
        .unwrap();
        let tutor = ereignisse(&v)
            .into_iter()
            .find(|z| z.get("rolle").and_then(|r| r.as_str()) == Some("tutor"))
            .unwrap();
        assert_eq!(tutor["werkzeug_runden"], 1);
        assert_eq!(tutor["erstes_wort_ms"], 950);
        assert_eq!(tutor["aufrufe"][0]["werkzeug"], "brett_lege");
        assert_eq!(tutor["runden"][0]["kontext_tokens"], 52_000);
        let zeile = crate::applog::letzte(&v, 1).pop().unwrap();
        assert!(
            zeile.contains("Aufruf 1 0.9 s (52000 Kontext, 120 aus)"),
            "{zeile}"
        );
    }

    /// TE4: a connection that sees no rounds (Gemini, as the Abo) still leaves `aufrufe` and
    /// `kontext_tokens` in the line, empty and null, so "reported nothing" is told from an old line.
    #[test]
    fn a_turn_without_rounds_still_has_the_fields() {
        let (_d, v) = vault();
        let mut c = chat(&v, &[]);
        let m = Messung {
            zeiten: true,
            dauer_ms: 4_000,
            ..Messung::default()
        };
        c.antwort(&v, "Feld?", "A", MODELL, AUFWAND, Some(&m))
            .unwrap();
        let tutor = ereignisse(&v)
            .into_iter()
            .find(|z| z.get("rolle").and_then(|r| r.as_str()) == Some("tutor"))
            .unwrap();
        assert_eq!(tutor["aufrufe"], json!([]));
        assert!(tutor.get("kontext_tokens").is_some_and(|k| k.is_null()));
        assert!(tutor.get("runden").is_none());
    }

    /// TW2: the first tile over the subscription: played ahead, else the first block not refused.
    #[test]
    fn the_first_tile_is_the_first_step_ahead_or_the_first_block_that_held() {
        let block = |fertig: u32, vorab: Vec<u32>, abgelehnt: bool| Aufrufzeit {
            werkzeug: "brett_block".into(),
            start_ms: 1_000,
            fertig_ms: Some(fertig),
            vorab_ms: vorab,
            abgelehnt,
        };
        let suche = Aufrufzeit {
            werkzeug: "suche".into(),
            fertig_ms: Some(500),
            ..Aufrufzeit::default()
        };
        assert_eq!(erste_kachel(std::slice::from_ref(&suche)), None);
        assert_eq!(
            erste_kachel(&[suche, block(9_000, vec![4_000, 6_000], false)]),
            Some(4_000)
        );
        assert_eq!(
            erste_kachel(&[block(9_000, vec![], true), block(20_000, vec![], false)]),
            Some(20_000)
        );
    }

    /// MA2: the model the connection reported stays in the log, so every answer shows it again
    /// after a restart; a line from before has no field and shows nothing.
    #[test]
    fn the_reported_model_is_in_the_log_and_comes_back_with_each_answer() {
        let (_d, v) = vault();
        let mut c = chat(&v, &["Alt"]);
        let gemeldet = |g: &str| Messung {
            gemeldet: Some(g.into()),
            ..Messung::default()
        };
        c.antwort(
            &v,
            "Eins",
            "A",
            "abo:claude-opus-5-5",
            AUFWAND,
            Some(&gemeldet("claude-opus-5-5[1m]")),
        )
        .unwrap();
        c.antwort(
            &v,
            "Zwei",
            "B",
            MODELL,
            AUFWAND,
            Some(&gemeldet("claude-sonnet-5-5")),
        )
        .unwrap();
        c.antwort(&v, "Drei", "C", MODELL, AUFWAND, Some(&gemeldet("")))
            .unwrap();
        let tutor: Vec<_> = ereignisse(&v)
            .into_iter()
            .filter(|z| z.get("rolle").and_then(|r| r.as_str()) == Some("tutor"))
            .collect();
        assert!(tutor[0].get("gemeldet").is_none());
        assert_eq!(tutor[1]["gemeldet"], "claude-opus-5-5[1m]");
        // Only the model is named: no measurement was made.
        assert!(tutor[1].get("dauer_ms").is_none());
        let gelesen = FreiChat::oeffne(&v, c.id().unwrap()).unwrap();
        let m: Vec<_> = gelesen
            .verlauf()
            .iter()
            .map(|a| a.meldung.clone())
            .collect();
        assert_eq!(m[0], None, "a line from before says nothing");
        assert!(
            !m[1].as_ref().unwrap().weicht_ab,
            "[1m] and abo: are no difference"
        );
        assert!(m[2].as_ref().unwrap().weicht_ab);
        assert_eq!(
            m[3].as_ref().unwrap().gemeldet,
            None,
            "reported nothing: unknown"
        );
        assert_eq!(gelesen, c);
    }

    #[test]
    fn the_newest_answer_carries_its_measurement_and_a_late_one_none() {
        let (d, v) = vault();
        let mut c = chat(&v, &["Eins"]);
        let m = Messung {
            zeiten: true,
            gemeldet: None,
            dauer_ms: 16_000,
            erstes_wort_ms: Some(4_200),
            werkzeug_runden: 2,
            aufrufe: Vec::new(),
            runden: Vec::new(),
            erste_kachel_ms: None,
            ..Messung::default()
        };
        // Its write fails: written later, it has no measurement of the call that saved it.
        let ordner = d.path().join("sitzungen");
        let weg = d.path().join("weg");
        std::fs::rename(&ordner, &weg).unwrap();
        std::fs::write(&ordner, "").unwrap();
        assert!(c
            .antwort(&v, "Zwei", "B", MODELL, AUFWAND, Some(&m))
            .is_err());
        std::fs::remove_file(&ordner).unwrap();
        std::fs::rename(&weg, &ordner).unwrap();
        let ohne_wort = Messung {
            erstes_wort_ms: None,
            ..m.clone()
        };
        c.antwort(&v, "Drei", "C", MODELL, AUFWAND, Some(&ohne_wort))
            .unwrap();
        let tutor: Vec<_> = ereignisse(&v)
            .into_iter()
            .filter(|z| z.get("rolle").and_then(|r| r.as_str()) == Some("tutor"))
            .collect();
        assert_eq!(tutor.len(), 3);
        for z in &tutor[..2] {
            assert!(z.get("dauer_ms").is_none() && z.get("werkzeug_runden").is_none());
        }
        assert_eq!(tutor[2]["dauer_ms"], 16_000);
        assert_eq!(tutor[2]["werkzeug_runden"], 2);
        assert!(tutor[2].get("erstes_wort_ms").is_none());
        assert!(tutor[2].get("kontext_ms").is_none());
        assert!(tutor[2].get("cache_treffer").is_none());
        assert!(tutor[2].get("thinking_tokens").is_none());
        assert_eq!(tutor[2]["aufrufe"], json!([]));
        // The core reads it back (G1).
        let s = TutorSitzung::lies(&v, c.id().unwrap()).unwrap();
        let n = s.nachrichten.last().unwrap();
        assert_eq!((n.dauer_ms, n.werkzeug_runden), (Some(16_000), Some(2)));
    }

    #[test]
    fn turn_log_writes_optional_kontext_cache_and_thinking_and_reads_legacy_runden() {
        let (_d, v) = vault();
        let mut c = chat(&v, &[]);
        let m = Messung {
            zeiten: true,
            dauer_ms: 4_200,
            erstes_wort_ms: Some(1_100),
            kontext_ms: Some(180),
            cache_treffer: Some(24_000),
            thinking_tokens: Some(450),
            runden: vec![Rundenzeit {
                start_ms: 180,
                ende_ms: 4_200,
                kontext_tokens: 30_000,
                aus_tokens: 600,
                cache_treffer: Some(24_000),
                thinking_tokens: Some(450),
                werkzeuge: Vec::new(),
            }],
            ..Messung::default()
        };
        c.antwort(&v, "Frage", "Antwort", MODELL, AUFWAND, Some(&m))
            .unwrap();
        let tutor = ereignisse(&v)
            .into_iter()
            .find(|z| z.get("rolle").and_then(|r| r.as_str()) == Some("tutor"))
            .unwrap();
        assert_eq!(tutor["kontext_ms"], 180);
        assert_eq!(tutor["cache_treffer"], 24_000);
        assert_eq!(tutor["thinking_tokens"], 450);
        assert_eq!(tutor["runden"][0]["cache_treffer"], 24_000);
        assert_eq!(tutor["runden"][0]["thinking_tokens"], 450);
        let zeile = crate::applog::letzte(&v, 1).pop().unwrap();
        assert!(zeile.contains("Kontext 0.2 s"), "{zeile}");
        assert!(zeile.contains("Cache 24000"), "{zeile}");
        assert!(zeile.contains("Denken 450"), "{zeile}");

        // Legacy Rundenzeit without cache_treffer / thinking_tokens must still deserialize.
        let alt: Rundenzeit = serde_json::from_str(
            r#"{"start_ms":100,"ende_ms":900,"kontext_tokens":12000,"aus_tokens":80}"#,
        )
        .unwrap();
        assert_eq!(alt.cache_treffer, None);
        assert_eq!(alt.thinking_tokens, None);
    }

    #[test]
    fn a_call_leaves_model_effort_and_prompt_version_in_the_chat() {
        let (_d, v) = vault();
        FreiChat::default()
            .aufruf_festhalten(&v, "abo:m", "low", 7)
            .unwrap();
        assert!(ereignisse(&v).is_empty(), "no chat, no line");
        let c = chat(&v, &["Eins"]);
        c.aufruf_festhalten(&v, "abo:m", "low", 7).unwrap();
        let e = ereignisse(&v);
        let zeile = e.last().unwrap();
        assert_eq!(zeile["art"], "tutor");
        assert_eq!(zeile["sitzung"], c.id().unwrap().to_string());
        assert_eq!(
            (
                &zeile["modell"],
                &zeile["aufwand"],
                &zeile["prompt_version"]
            ),
            (&json!("abo:m"), &json!("low"), &json!(7))
        );
        // The chat reads as before.
        assert_eq!(FreiChat::oeffne(&v, c.id().unwrap()).unwrap(), c);
    }

    #[test]
    fn a_chat_goes_on_where_it_was_left_under_its_own_id() {
        let (_d, v) = vault();
        let id = chat(&v, &["Eins", "Zwei"]).id().unwrap();
        let mut c = FreiChat::oeffne(&v, id).unwrap();
        c.antwort(&v, "Drei", "Ok", MODELL, AUFWAND, None).unwrap();
        assert_eq!(c.id(), Some(id));
        assert_eq!(FreiChat::oeffne(&v, id).unwrap().verlauf().len(), 3);
        // The first question stays the title.
        assert_eq!(liste(&v).unwrap()[0].thema, "Eins");
        assert_eq!(liste(&v).unwrap().len(), 1);
    }

    #[test]
    fn a_whiteboard_goes_on_with_its_last_chat_that_is_not_deleted() {
        let (_d, v) = vault();
        let brett = "01M7D4J9Z3F5P7B1S6E0Y4G8KC";
        let mut leer = FreiChat::zum_brett(&v, brett).unwrap();
        assert_eq!(leer.id(), None);
        leer.antwort(&v, "Gauß?", "Ja", MODELL, AUFWAND, None)
            .unwrap();
        chat(&v, &["Ohne Brett"]);
        let start = ereignisse(&v)
            .into_iter()
            .find(|e| e["art"] == "tutor_start")
            .unwrap();
        assert_eq!(start["brett"], brett);
        let wieder = FreiChat::zum_brett(&v, brett).unwrap();
        assert_eq!(wieder.id(), leer.id());
        assert_eq!(wieder.verlauf()[0].frage, "Gauß?");

        let mut zweiter = FreiChat::zum_brett(&v, "01M7D4J9Z3F5P7B1S6E0Y4G8KD").unwrap();
        zweiter
            .antwort(&v, "Anderes", "Ok", MODELL, AUFWAND, None)
            .unwrap();
        assert_ne!(zweiter.id(), leer.id());
        chat_loeschen(&v, leer.id().unwrap()).unwrap();
        assert_eq!(FreiChat::zum_brett(&v, brett).unwrap().id(), None);
    }

    /// A whiteboard in a Cortex `T3`, as the tutor makes one when he just starts writing.
    fn whiteboard(v: &Vault) -> (tempfile::TempDir, String) {
        use crate::dateien;
        let drive = tempfile::tempdir().unwrap();
        std::fs::create_dir(drive.path().join("T3")).unwrap();
        let vid = dateien::einrichten(v, drive.path()).unwrap().id;
        dateien::schalter_setzen(v, vid, "T3", dateien::Schalter::Cortex, true).unwrap();
        let jetzt = Local::now().fixed_offset();
        let id = crate::bretter::whiteboards::anlegen(v, "T3", jetzt)
            .unwrap()
            .id;
        (drive, id)
    }

    #[test]
    fn the_whiteboard_the_tutor_made_in_the_first_round_goes_on_with_this_chat() {
        let (_d, v) = vault();
        let seit = Local::now().fixed_offset();
        let mut c = FreiChat::default();
        let (_drive, brett) = whiteboard(&v);
        c.zum_neuen_whiteboard(&v, seit).unwrap();
        c.antwort(&v, "Gauß?", "Ja", MODELL, AUFWAND, None).unwrap();
        assert_eq!(ereignisse(&v)[0]["brett"], brett);
        let wieder = FreiChat::zum_brett(&v, &brett).unwrap();
        assert_eq!(wieder.id(), c.id());
        assert_eq!(wieder.verlauf()[0].frage, "Gauß?");
    }

    /// Nachtest 0.6, N2: one the tutor made without a Cortex is a whiteboard of the chat too.
    #[test]
    fn a_whiteboard_without_a_cortex_goes_on_with_this_chat() {
        let (_d, v) = vault();
        let seit = Local::now().fixed_offset();
        let mut c = FreiChat::default();
        let brett = crate::bretter::whiteboards::anlegen_frei(&v, "Wellen", None, seit)
            .unwrap()
            .id;
        c.zum_neuen_whiteboard(&v, seit).unwrap();
        c.antwort(&v, "Wellen?", "Ja", MODELL, AUFWAND, None)
            .unwrap();
        assert_eq!(FreiChat::zum_brett(&v, &brett).unwrap().id(), c.id());
    }

    #[test]
    fn a_chat_that_ran_before_is_bound_by_a_line_of_its_own_and_only_once() {
        let (_d, v) = vault();
        let mut c = chat(&v, &["Hallo"]);
        // A board of a lesson hour is no whiteboard, and an older whiteboard is not of this round.
        crate::bretter::anlegen(&v, "Brewster", None, None, None).unwrap();
        let (_alt, alt) = whiteboard(&v);
        std::thread::sleep(std::time::Duration::from_millis(2));
        let seit = Local::now().fixed_offset();
        c.zum_neuen_whiteboard(&v, seit).unwrap();
        assert_eq!(FreiChat::zum_brett(&v, &alt).unwrap().id(), None);

        let (_drive, brett) = whiteboard(&v);
        c.zum_neuen_whiteboard(&v, seit).unwrap();
        let e = ereignisse(&v);
        let zeile = e.last().unwrap();
        assert_eq!(zeile["art"], "tutor_brett");
        assert_eq!(zeile["brett"], brett);
        assert_eq!(FreiChat::zum_brett(&v, &brett).unwrap().id(), c.id());
        assert_eq!(
            FreiChat::oeffne(&v, c.id().unwrap())
                .unwrap()
                .verlauf()
                .len(),
            1
        );

        // It keeps its whiteboard: a second one of the same round is not taken, nor one made
        // after the chat was opened from its whiteboard.
        let (_d2, zweites) = whiteboard(&v);
        c.zum_neuen_whiteboard(&v, seit).unwrap();
        let mut wieder = FreiChat::zum_brett(&v, &brett).unwrap();
        wieder.zum_neuen_whiteboard(&v, seit).unwrap();
        assert_eq!(FreiChat::zum_brett(&v, &zweites).unwrap().id(), None);
        let zeilen = ereignisse(&v)
            .iter()
            .filter(|e| e["art"] == "tutor_brett")
            .count();
        assert_eq!(zeilen, 1);
    }

    #[test]
    fn a_new_chat_is_a_new_session_and_the_old_one_stays() {
        let (_d, v) = vault();
        let alt = chat(&v, &["Alt"]);
        let neu = chat(&v, &["Neu"]);
        assert_ne!(alt.id(), neu.id());
        let z = liste(&v).unwrap();
        assert_eq!(z.len(), 2);
        assert!(z.iter().all(|s| s.modus == TutorModus::Frei && !s.beendet));
        assert_eq!(FreiChat::oeffne(&v, alt.id().unwrap()).unwrap(), alt);
    }

    #[test]
    fn a_crash_between_the_two_lines_costs_the_answer_only() {
        let (_d, v) = vault();
        let mut s = TutorSitzung::chat_anlegen(&v, "Frage", MODELL, AUFWAND, None).unwrap();
        s.schreibe(
            "tutor_nachricht",
            json!({"rolle": "lernender", "text": "Frage"}),
        )
        .unwrap();
        let c = FreiChat::oeffne(&v, s.id).unwrap();
        assert_eq!(c.verlauf()[0].frage, "Frage");
        assert_eq!(c.verlauf()[0].antwort, "");
    }

    #[test]
    fn a_torn_last_line_loses_that_line_and_nothing_else() {
        use std::io::Write;
        let (_d, v) = vault();
        let id = chat(&v, &["Heil"]).id().unwrap();
        let datei = std::fs::read_dir(v.path("sitzungen"))
            .unwrap()
            .next()
            .unwrap()
            .unwrap()
            .path();
        let mut f = std::fs::OpenOptions::new()
            .append(true)
            .open(datei)
            .unwrap();
        f.write_all(b"{\"art\":\"tutor_nachricht\",\"text\":\"halb")
            .unwrap();
        drop(f);
        assert_eq!(FreiChat::oeffne(&v, id).unwrap().verlauf().len(), 1);
    }

    #[test]
    fn a_start_without_a_line_stays_out_of_the_list() {
        let (_d, v) = vault();
        TutorSitzung::chat_anlegen(&v, "Abgestürzt", MODELL, AUFWAND, None).unwrap();
        assert!(liste(&v).unwrap().is_empty());
    }

    #[test]
    fn what_could_not_be_written_is_written_with_the_next_answer() {
        let (d, v) = vault();
        let mut c = chat(&v, &["Eins"]);
        // The folder is a file now: appending fails, as with a full or locked disk.
        let ordner = d.path().join("sitzungen");
        let weg = d.path().join("weg");
        std::fs::rename(&ordner, &weg).unwrap();
        std::fs::write(&ordner, "").unwrap();
        assert!(c.antwort(&v, "Zwei", "B", MODELL, AUFWAND, None).is_err());
        assert_eq!(c.verlauf().len(), 2, "the answer stays in the chat");
        std::fs::remove_file(&ordner).unwrap();
        std::fs::rename(&weg, &ordner).unwrap();
        c.antwort(&v, "Drei", "C", MODELL, AUFWAND, None).unwrap();
        let geladen = FreiChat::oeffne(&v, c.id().unwrap()).unwrap();
        let fragen: Vec<_> = geladen.verlauf().iter().map(|a| a.frage.as_str()).collect();
        assert_eq!(fragen, ["Eins", "Zwei", "Drei"]);
    }

    #[test]
    fn pictures_leave_only_their_place_in_the_log() {
        let (_d, v) = vault();
        let bild = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUg+/==";
        let c = chat(&v, &[&format!("Schau: ![x]({bild}) und sag was")]);
        let geladen = FreiChat::oeffne(&v, c.id().unwrap()).unwrap();
        assert_eq!(
            geladen.verlauf()[0].frage,
            "Schau: ![x]([Anhang]) und sag was"
        );
        let roh = std::fs::read_to_string(
            std::fs::read_dir(v.path("sitzungen"))
                .unwrap()
                .next()
                .unwrap()
                .unwrap()
                .path(),
        )
        .unwrap();
        assert!(!roh.contains("iVBOR"), "{roh}");
    }

    #[test]
    fn plain_words_are_no_attachment() {
        for t in [
            "data: 3 Werte",
            "die data:Klasse",
            "base64 kodiert",
            "data:",
            "Metadata:x",
        ] {
            assert_eq!(ohne_binaer(t), t);
        }
        assert_eq!(ohne_binaer("data:;base64,QUJD"), "[Anhang]");
        assert_eq!(ohne_binaer("ä data:a/b;base64,QUJD ö"), "ä [Anhang] ö");
    }

    #[test]
    fn wrapped_base64_leaves_nothing_behind() {
        // 76 characters per line, as MIME wraps; the first is shorter, `data:…` stands on it.
        let voll = "iVBO".repeat(19);
        for u in ["\n", "\r\n"] {
            let erste = &voll[..40];
            let bild = format!("data:image/png;base64,{erste}{u}{voll}{u}{voll}{u}QUJDRA==");
            // Text after the picture, on the same line, the next one or after a blank, stays.
            for nach in [
                " und weiter".to_string(),
                format!("{u}Danke dir"),
                format!("{u}Danke"),
                format!("{u}{u}Neuer Absatz"),
            ] {
                let aus = ohne_binaer(&format!("Schau: {bild}{nach}"));
                assert_eq!(aus, format!("Schau: [Anhang]{nach}"));
            }
            // Unpadded: a word on its own line is text, a long shorter run was the last line.
            let t = format!("data:x/y;base64,{voll}{u}{voll}{u}Hallo{u}Welt");
            assert_eq!(ohne_binaer(&t), format!("[Anhang]{u}Hallo{u}Welt"));
            let t = format!("data:x/y;base64,{voll}{u}{voll}{u}{}{u}Text", &voll[..20]);
            assert_eq!(ohne_binaer(&t), format!("[Anhang]{u}Text"));
        }
    }

    #[test]
    fn deleting_appends_one_event_and_rewrites_nothing() {
        let (_d, v) = vault();
        let c = chat(&v, &["Weg damit"]);
        let id = c.id().unwrap();
        let vorher = ereignisse(&v);
        chat_loeschen(&v, id).unwrap();
        let nachher = ereignisse(&v);
        assert_eq!(nachher[..vorher.len()], vorher[..]);
        assert_eq!(nachher.len(), vorher.len() + 1);
        assert_eq!(nachher.last().unwrap()["art"], "tutor_geloescht");
        assert!(liste(&v).unwrap().is_empty());
        assert!(matches!(
            FreiChat::oeffne(&v, id),
            Err(GefuehrtFehler::Unbekannt)
        ));
        // A second click changes nothing.
        chat_loeschen(&v, id).unwrap();
        assert_eq!(ereignisse(&v).len(), nachher.len());
    }

    #[test]
    fn a_later_message_from_another_device_brings_a_chat_back() {
        let (_d, v) = vault();
        let mut c = chat(&v, &["Eins"]);
        chat_loeschen(&v, c.id().unwrap()).unwrap();
        c.antwort(&v, "Noch was", "Ja", MODELL, AUFWAND, None)
            .unwrap();
        assert_eq!(liste(&v).unwrap().len(), 1);
    }

    fn lehren(v: &Vault) -> TutorSitzung {
        TutorSitzung::starte(
            v,
            Start {
                thema: "Federpendel".into(),
                modus: TutorModus::Lehren,
                verbindung: None,
                modell: MODELL.into(),
                aufwand: AUFWAND.into(),
                lektionen: Vec::new(),
                quelle: None,
            },
        )
        .unwrap()
    }

    #[test]
    fn guided_sessions_cannot_be_deleted_or_opened_as_a_chat() {
        let (_d, v) = vault();
        let s = lehren(&v);
        assert!(chat_loeschen(&v, s.id).is_err());
        assert!(FreiChat::oeffne(&v, s.id).is_err());
        assert_eq!(liste(&v).unwrap().len(), 1);
    }

    #[test]
    fn no_guided_action_reaches_a_chat() {
        let (_d, v) = vault();
        let id = chat(&v, &["Frage"]).id().unwrap();
        assert!(matches!(
            TutorSitzung::lade(&v, id),
            Err(GefuehrtFehler::Unbekannt)
        ));
        let start = Start {
            thema: "x".into(),
            modus: TutorModus::Frei,
            verbindung: None,
            modell: MODELL.into(),
            aufwand: AUFWAND.into(),
            lektionen: Vec::new(),
            quelle: None,
        };
        assert!(TutorSitzung::starte(&v, start).is_err());
    }

    #[test]
    fn a_chat_adds_nothing_to_progress_learning_time_or_the_chronicle() {
        let (_d, v) = vault();
        chat(&v, &["Eins", "Zwei"]);
        assert_eq!(fortschritt(&v).unwrap(), Default::default());

        let jetzt = Local::now().fixed_offset();
        assert_eq!(lernzeit::lernzeit_heute(&v, jetzt).unwrap().minuten, 0);
        // Spread over minutes and days, as a chat continued later would be.
        let a = zeit("2026-11-20T10:00:00+01:00");
        let frei = |art: &str, t: &str| {
            json!({"art": art, "sitzung": "C", "modus": "frei", "t": t})
                .as_object()
                .unwrap()
                .clone()
        };
        let events = [
            frei("tutor_start", "2026-11-19T10:00:00+01:00"),
            frei("tutor_nachricht", "2026-11-20T09:55:00+01:00"),
            frei("tutor_nachricht", "2026-11-20T09:59:00+01:00"),
        ];
        assert_eq!(lernzeit::lernzeit_am(&events, a).num_minutes(), 0);

        let l = gehirn::chronik(&v, jetzt, 10).unwrap();
        assert!(l.is_empty(), "{l:?}");
    }

    #[test]
    fn guided_sessions_still_count_as_before() {
        let (_d, v) = vault();
        chat(&v, &["Eins"]);
        lehren(&v);
        assert_eq!(fortschritt(&v).unwrap().sitzungen, 1);
        let l = gehirn::chronik(&v, Local::now().fixed_offset(), 10).unwrap();
        assert_eq!(l.len(), 1);
    }

    #[test]
    fn opening_a_whiteboard_chat_by_id_keeps_its_board_binding() {
        let (_d, v) = vault();
        let brett = "01M7D4J9Z3F5P7B1S6E0Y4G8KC";
        let mut c = FreiChat::zum_brett(&v, brett).unwrap();
        c.antwort(&v, "Gauß?", "Ja", MODELL, AUFWAND, None).unwrap();
        let id = c.id().unwrap();

        let mut wieder = FreiChat::oeffne(&v, id).unwrap();
        assert_eq!(wieder.brett(), Some(brett));

        // A newly created whiteboard must not overwrite the existing binding.
        let seit = Local::now().fixed_offset();
        let _anderes = crate::bretter::whiteboards::anlegen_frei(&v, "Neu", None, seit).unwrap();
        wieder.zum_neuen_whiteboard(&v, seit).unwrap();
        assert_eq!(wieder.brett(), Some(brett));
    }
}
