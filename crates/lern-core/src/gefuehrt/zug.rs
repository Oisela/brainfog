//! One turn of the model, as far as the core decides it: whether it may happen at
//! all, which prompt, which tools and which part of the session it sees, and what a
//! tool call changes. Moving the bytes is up to `lern-ki-http`.

use serde_json::{json, Value};

use crate::ki::{self, Prompt};
use crate::Id;

use super::{
    gehirnbild, gesperrt, inhalte, knoten, seite, Result, TutorModus, TutorPhase, TutorRolle,
    TutorSitzung, TutorTeil, MAX_HINWEISE, MAX_PLAN_SCHRITTE, MAX_PROBE, MIN_PLAN_SCHRITTE,
};

pub(super) const BASIS: &str = include_str!("../ki/gefuehrt-basis.md");
pub(super) const PROBE: &str = include_str!("../ki/gefuehrt-probe.md");
pub(super) const PLAN: &str = include_str!("../ki/gefuehrt-plan.md");
pub(super) const VORHERSAGEN: &str = include_str!("../ki/gefuehrt-vorhersagen.md");
pub(super) const ERKLAEREN: &str = include_str!("../ki/gefuehrt-erklaeren.md");
pub(super) const PRUEFEN: &str = include_str!("../ki/gefuehrt-pruefen.md");
pub(super) const UEBEN: &str = include_str!("../ki/gefuehrt-ueben.md");
pub(super) const AUFGABE: &str = include_str!("../ki/gefuehrt-aufgabe.md");
pub(super) const KNOTEN: &str = include_str!("../ki/gefuehrt-knoten.md");
pub(super) const BEGLEITEN: &str = include_str!("../ki/gefuehrt-begleiten.md");
pub(super) const HINWEIS: &str = include_str!("../ki/gefuehrt-hinweis.md");
pub(super) const LOESUNG: &str = include_str!("../ki/gefuehrt-loesung.md");
pub(super) const QUELLE: &str = include_str!("../ki/gefuehrt-quelle.md");
pub(super) const SEITE: &str = include_str!("../ki/gefuehrt-seite.md");

pub const WERKZEUG_PLAN: &str = "plan_setzen";
pub const WERKZEUG_SCHRITT: &str = "schritt_fertig";
pub const WERKZEUG_BEWERTUNG: &str = "versuch_bewerten";
pub const WERKZEUG_AUFGABE: &str = "aufgabe_stellen";
pub const WERKZEUG_KNOTEN: &str = "knoten_vorschlagen";
pub const WERKZEUG_MATERIAL: &str = "material_anbieten";
pub const WERKZEUG_SEITE: &str = "seite_abgeben";

/// Older turns drop out of what is sent; the plan and the state stay in the context.
const MAX_NACHRICHTEN: usize = 16;

/// What the learner's click asks for. There is no other way to a paid call.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Zugart {
    /// The tutor's answer that is due now.
    Weiter,
    NeueAufgabe,
    Vorschlaege,
    /// The next rung of a task without a prepared ladder.
    Hinweis,
    /// A solution for a task that has none.
    Loesung,
    /// The page of the session for the notes.
    Seite,
}

/// Where the answer of a turn goes.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Ablage {
    Nachricht,
    /// Into the ladder of the task, not into the conversation.
    Hinweis,
    /// Under the task, as its solution.
    Loesung,
}

/// Everything a turn needs; built before any money is spent.
#[derive(Debug, Clone, PartialEq)]
pub struct Zugplan {
    pub prompt: Prompt,
    /// The state of the session the model may see.
    pub kontext: String,
    /// (is the learner, text), oldest first; the last one is always the learner's.
    pub nachrichten: Vec<(bool, String)>,
    pub werkzeuge: Option<Value>,
    pub max_saetze: usize,
    pub max_zeichen: usize,
    /// Whether the model's text may reach the learner while it is written. Off where
    /// it knows a solution or where its text may be replaced: the stream cannot be
    /// taken back, so the answer then only goes out once it is final.
    pub streamen: bool,
    /// The probe is used up: this turn ends with a plan, from the model or, failing
    /// that, from [`TutorSitzung::plan_ersatz`]. `tool_choice` cannot force the call,
    /// the current models refuse a forced tool.
    pub plan_pflicht: bool,
    pub ablage: Ablage,
}

/// When a second, paid round follows a tool call.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Runde2 {
    Immer,
    /// Only if the first round brought no text.
    WennLeer,
    Nie,
}

/// What a tool call did.
#[derive(Debug, Clone, PartialEq)]
pub struct Werkzeugwirkung {
    /// Sent back as `tool_result`.
    pub text: String,
    pub fehler: bool,
    pub runde2: Runde2,
    /// Replaces the answer of the turn: after `aufgabe_stellen` nothing the model
    /// writes may be shown, it knows the solution there.
    pub fest: Option<String>,
}

impl Werkzeugwirkung {
    fn ok(text: &str, runde2: Runde2) -> Self {
        Werkzeugwirkung {
            text: text.to_string(),
            fehler: false,
            runde2,
            fest: None,
        }
    }

    fn fehler(text: &str) -> Self {
        Werkzeugwirkung {
            text: text.to_string(),
            fehler: true,
            runde2: Runde2::WennLeer,
            fest: None,
        }
    }
}

fn werkzeug_plan() -> Value {
    json!({
        "name": WERKZEUG_PLAN,
        "description": "Legt den Lernplan fest oder ersetzt ihn als Ganzes. Beendet die Probe.",
        "input_schema": {
            "type": "object",
            "properties": {
                "stand": {"type": "string", "description": "Ein Satz: was er schon sicher kann und wo es endet."},
                "schritte": {
                    "type": "array",
                    "minItems": MIN_PLAN_SCHRITTE,
                    "maxItems": MAX_PLAN_SCHRITTE,
                    "items": {
                        "type": "object",
                        "properties": {
                            "titel": {"type": "string"},
                            "ziel": {"type": "string", "description": "Was er danach kann, ein kurzer Satz."},
                        },
                        "required": ["titel", "ziel"],
                    },
                },
            },
            "required": ["stand", "schritte"],
        },
    })
}

fn werkzeug_schritt() -> Value {
    json!({
        "name": WERKZEUG_SCHRITT,
        "description": "Der Lernende hat die Kontrollfrage dieses Schritts richtig beantwortet. Führt zum nächsten Schritt.",
        "input_schema": {"type": "object", "properties": {}},
    })
}

fn werkzeug_bewertung() -> Value {
    json!({
        "name": WERKZEUG_BEWERTUNG,
        "description": "Hält das Urteil über den letzten Versuch zur aktuellen Aufgabe fest.",
        "input_schema": {
            "type": "object",
            "properties": {"ergebnis": {"type": "string", "enum": ["richtig", "teilweise", "falsch"]}},
            "required": ["ergebnis"],
        },
    })
}

fn werkzeug_aufgabe() -> Value {
    json!({
        "name": WERKZEUG_AUFGABE,
        "description": "Stellt eine neue Aufgabe. Die Lösung und die drei Hinweise legst du jetzt fest; der Lernende sieht sie erst nach seinem Versuch.",
        "input_schema": {
            "type": "object",
            "properties": {
                "aufgabe": {"type": "string"},
                "loesung": {"type": "string"},
                "hinweise": {
                    "type": "array",
                    "minItems": 3,
                    "maxItems": 3,
                    "items": {"type": "string"},
                    "description": "Vom sanften Anstoß bis zum fast fertigen Zug.",
                },
            },
            "required": ["aufgabe", "loesung", "hinweise"],
        },
    })
}

fn werkzeug_knoten() -> Value {
    json!({
        "name": WERKZEUG_KNOTEN,
        "description": "Legt Knoten-Vorschläge in den Eingang. Bestätigt werden sie vom Lernenden.",
        "input_schema": {
            "type": "object",
            "properties": {
                "knoten": {
                    "type": "array",
                    "minItems": 1,
                    "maxItems": knoten::MAX_VORSCHLAEGE,
                    "items": {
                        "type": "object",
                        "properties": {
                            "titel": {"type": "string"},
                            "aussage": {"type": "string", "description": "Eine wahre Aussage in einem Satz, ohne Bezug auf den Lernenden."},
                            "art": {"type": "string", "enum": ["aussage", "formel", "begriff", "methode", "groessenordnung"]},
                        },
                        "required": ["titel", "aussage", "art"],
                    },
                },
            },
            "required": ["knoten"],
        },
    })
}

fn werkzeug_seite() -> Value {
    json!({
        "name": WERKZEUG_SEITE,
        "description": "Gibt den Text der Seite ab, die in seinen Notizen landet.",
        "input_schema": {
            "type": "object",
            "properties": {
                "text": {
                    "type": "string",
                    "description": "Markdown mit LaTeX zwischen Dollarzeichen, Überschriften ab Ebene 2. Ohne Kernaussage und ohne Titel, die setzt die App.",
                },
            },
            "required": ["text"],
        },
    })
}

fn werkzeug_material(material: &[gehirnbild::TutorMaterial]) -> Value {
    let liste: Vec<String> = material
        .iter()
        .map(|m| format!("{} ({})", m.ziel, m.titel))
        .collect();
    let ziele: Vec<&str> = material.iter().map(|m| m.ziel.as_str()).collect();
    json!({
        "name": WERKZEUG_MATERIAL,
        "description": format!(
            "Bietet ihm vorhandenes Material aus seinem Vault als Knopf an, wenn ein Bild oder \
             ein Experiment jetzt beim Denken hilft. Nur dieses gibt es: {}.",
            liste.join(", ")
        ),
        "input_schema": {
            "type": "object",
            "properties": {"ziel": {"type": "string", "enum": ziele}},
            "required": ["ziel"],
        },
    })
}

impl TutorSitzung {
    fn prompt(&self, name: &str, standard: &str) -> Result<Prompt> {
        let basis = ki::lade_prompt_mit(&self.vault, "gefuehrt-basis", BASIS)?;
        let teil = ki::lade_prompt_mit(&self.vault, name, standard)?;
        // The turn is logged with the version of the part that changes per phase.
        Ok(Prompt {
            text: format!("{}\n\n{}", basis.text, teil.text),
            ..teil
        })
    }

    /// Prompt, tools and context of a turn, or the rule that forbids it. Checked
    /// before anything is paid; the budget comes on top in `ki::reserviere`.
    pub fn zugplan(&self, art: Zugart) -> Result<Zugplan> {
        let (name, standard, mut werkzeuge, max_saetze, max_zeichen) = match art {
            Zugart::Weiter => {
                if !self.zug_offen() {
                    return gesperrt("Gerade ist keine Antwort des Tutors fällig.");
                }
                match (self.phase, self.teil) {
                    (TutorPhase::Probe, _) => {
                        ("gefuehrt-probe", PROBE, vec![werkzeug_plan()], 3, 600)
                    }
                    (TutorPhase::Plan, _) => ("gefuehrt-plan", PLAN, vec![werkzeug_plan()], 4, 800),
                    (TutorPhase::Schritt, TutorTeil::Vorhersagen) => {
                        ("gefuehrt-vorhersagen", VORHERSAGEN, vec![], 3, 600)
                    }
                    (TutorPhase::Schritt, TutorTeil::Erklaeren) => {
                        ("gefuehrt-erklaeren", ERKLAEREN, vec![], 6, 1400)
                    }
                    (TutorPhase::Schritt, TutorTeil::Pruefen) => (
                        "gefuehrt-pruefen",
                        PRUEFEN,
                        vec![werkzeug_schritt()],
                        4,
                        900,
                    ),
                    (TutorPhase::Ueben, _) if self.modus == TutorModus::Begleiten => (
                        "gefuehrt-begleiten",
                        BEGLEITEN,
                        vec![werkzeug_bewertung()],
                        4,
                        900,
                    ),
                    (TutorPhase::Ueben, _) => {
                        ("gefuehrt-ueben", UEBEN, vec![werkzeug_bewertung()], 4, 900)
                    }
                    (TutorPhase::Frage, _) => ("gefuehrt-quelle", QUELLE, vec![], 6, 1400),
                    (TutorPhase::Rueckblick | TutorPhase::Ende, _) => {
                        return gesperrt("In dieser Phase antwortet der Tutor nicht mehr.");
                    }
                }
            }
            Zugart::NeueAufgabe => {
                if self.phase != TutorPhase::Ueben || self.modus != TutorModus::Ueben {
                    return gesperrt("Aufgaben gibt es nur beim Üben.");
                }
                if self.offene_aufgabe().is_some() {
                    return gesperrt("Es ist noch eine Aufgabe offen.");
                }
                (
                    "gefuehrt-aufgabe",
                    AUFGABE,
                    vec![werkzeug_aufgabe()],
                    2,
                    300,
                )
            }
            Zugart::Vorschlaege => {
                if self.phase != TutorPhase::Ende {
                    return gesperrt("Vorschläge gibt es am Ende der Sitzung.");
                }
                if !self.vorschlaege.is_empty() {
                    return gesperrt("Diese Sitzung hat schon Vorschläge.");
                }
                ("gefuehrt-knoten", KNOTEN, vec![werkzeug_knoten()], 2, 300)
            }
            Zugart::Hinweis => {
                if !self.aktuelle_aufgabe().is_some_and(|a| a.hinweis_live()) {
                    return gesperrt("Hinweise gibt es erst nach einem eigenen Versuch.");
                }
                ("gefuehrt-hinweis", HINWEIS, vec![], 2, 350)
            }
            Zugart::Loesung => {
                if !self.aktuelle_aufgabe().is_some_and(|a| a.loesung_live()) {
                    return gesperrt("Die Lösung gibt es erst nach einem eigenen Versuch.");
                }
                ("gefuehrt-loesung", LOESUNG, vec![], 14, 3000)
            }
            Zugart::Seite => {
                if self.phase != TutorPhase::Ende {
                    return gesperrt("Die Seite entsteht am Ende der Sitzung.");
                }
                if self.seite.is_some() {
                    return gesperrt("Diese Sitzung hat schon eine Seite.");
                }
                ("gefuehrt-seite", SEITE, vec![werkzeug_seite()], 2, 300)
            }
        };
        // Only where the step is explained or checked: a picture before a prediction or an
        // attempt would answer what the learner is meant to work out.
        let material_erlaubt = art == Zugart::Weiter
            && self.phase == TutorPhase::Schritt
            && self.teil != TutorTeil::Vorhersagen;
        if material_erlaubt {
            let material = self.material();
            if !material.is_empty() {
                werkzeuge.push(werkzeug_material(&material));
            }
        }
        let auftrag = match art {
            Zugart::Weiter => None,
            Zugart::NeueAufgabe => Some("Stell mir jetzt die nächste Aufgabe."),
            Zugart::Vorschlaege => Some("Schlag jetzt die Knoten aus dieser Sitzung vor."),
            Zugart::Hinweis => Some("Gib mir den nächsten Hinweis."),
            Zugart::Loesung => Some("Zeig mir jetzt die Lösung."),
            Zugart::Seite => Some("Schreib jetzt die Seite zu dieser Sitzung."),
        };
        let plan_pflicht = art == Zugart::Weiter && self.probe_ausgeschoepft();
        let ablage = match art {
            Zugart::Hinweis => Ablage::Hinweis,
            Zugart::Loesung => Ablage::Loesung,
            _ => Ablage::Nachricht,
        };
        Ok(Zugplan {
            prompt: self.prompt(name, standard)?,
            kontext: self.stand_text(),
            nachrichten: self.nachrichten_fuer_modell(auftrag),
            werkzeuge: (!werkzeuge.is_empty()).then_some(Value::Array(werkzeuge)),
            max_saetze,
            max_zeichen,
            streamen: matches!(art, Zugart::Weiter | Zugart::Hinweis | Zugart::Loesung)
                && !plan_pflicht,
            plan_pflicht,
            ablage,
        })
    }

    /// What of the vault fits this session; a broken applets folder only costs the offer.
    fn material(&self) -> Vec<gehirnbild::TutorMaterial> {
        gehirnbild::gehirnbild(&self.vault, &self.thema, &self.lektionen, jetzt())
            .map(|b| b.material)
            .unwrap_or_default()
    }

    fn probe_ausgeschoepft(&self) -> bool {
        self.phase == TutorPhase::Probe && self.probe_antworten >= MAX_PROBE
    }

    /// The topic opens the conversation, so it always starts with the learner, even
    /// when older turns dropped out. Two learner turns in a row are fine for the API.
    fn nachrichten_fuer_modell(&self, auftrag: Option<&str>) -> Vec<(bool, String)> {
        let mut out = vec![(true, format!("Mein Thema: {}", self.thema))];
        let start = self.nachrichten.len().saturating_sub(MAX_NACHRICHTEN);
        for n in &self.nachrichten[start..] {
            if n.text.trim().is_empty() {
                continue;
            }
            let lernender = n.rolle == TutorRolle::Lernender;
            let text = match n.sicherheit.filter(|_| lernender) {
                Some(s) => format!("{}\n\n(Meine Sicherheit: {s} %)", n.text),
                None => n.text.clone(),
            };
            out.push((lernender, text));
        }
        if let Some(a) = auftrag {
            out.push((true, a.to_string()));
        }
        out
    }

    /// What the model may know of the session right now. The solution of a task is
    /// only in here once the learner made an attempt, so before that it cannot leak.
    pub(super) fn stand_text(&self) -> String {
        let mut t = format!("Thema: {}\n", self.thema);
        if let Some(s) = &self.plan_stand {
            t.push_str(&format!("Stand aus der Probe: {s}\n"));
        }
        if self.probe_ausgeschoepft() {
            t.push_str("\nDie Probe ist ausgeschöpft: Ruf jetzt `plan_setzen` auf.\n");
        }
        // A topic the brain knows nothing about, or a broken file, only costs this section:
        // the session goes on as it did without it.
        if let Ok(b) = gehirnbild::gehirnbild(&self.vault, &self.thema, &self.lektionen, jetzt()) {
            let text = gehirnbild::als_text(&b);
            if !text.is_empty() {
                t.push_str(&format!("\n{text}"));
            }
        }
        if !self.plan.is_empty() {
            t.push_str("\n## Plan\n\n");
            for (i, (titel, ziel)) in self.plan.iter().enumerate() {
                let marke = if self.phase == TutorPhase::Schritt && i == self.schritt {
                    " (aktueller Schritt)"
                } else {
                    ""
                };
                t.push_str(&format!("{}. {titel}{marke}: {ziel}\n", i + 1));
            }
        }
        if let Some(a) = self.aktuelle_aufgabe() {
            t.push_str(&format!("\n## Aktuelle Aufgabe\n\n{}\n", a.text.trim()));
            if a.offene_hinweise > 0 {
                t.push_str("\nGeöffnete Hinweise:\n");
                for h in &a.hinweise[..a.offene_hinweise] {
                    t.push_str(&format!("- {}\n", h.trim()));
                }
            }
            if a.hinweis_live() {
                t.push_str(&format!(
                    "\nNächste Stufe der Hinweisleiter: {} von {MAX_HINWEISE}.\n",
                    a.hinweise.len() + 1
                ));
            }
            if a.versuche > 0 && !a.loesung.trim().is_empty() {
                t.push_str(&format!(
                    "\nFestgelegte Lösung (nur zum Vergleichen, nicht verraten):\n\n{}\n",
                    a.loesung.trim()
                ));
            } else if a.versuche > 0 {
                t.push_str(
                    "\nZu dieser Aufgabe gibt es keine festgelegte Lösung. Rechne sie selbst \
                     nach, bevor du urteilst, und sag, wenn du dir nicht sicher bist.\n",
                );
            } else {
                t.push_str("\nDer Lernende hat noch keinen Versuch gemacht.\n");
            }
        }
        if let Some(k) = &self.kernaussage {
            t.push_str(&format!("\n## Kernaussage in seinen Worten\n\n{k}\n"));
        }
        if self.phase == TutorPhase::Frage {
            if let Ok(seiten) = self.quell_seiten(None) {
                t.push_str(&format!(
                    "\n# Seiten aus der Quelle\n\n{}",
                    crate::quelltext::als_kontext(&seiten)
                ));
            }
        }
        if self.phase == TutorPhase::Ende {
            let knoten = gehirnbild::gehirnbild(&self.vault, &self.thema, &self.lektionen, jetzt())
                .map(|b| seite::verlinkbar(&b))
                .unwrap_or_default();
            if !knoten.is_empty() {
                t.push_str(&format!(
                    "\n## Knoten, die du verlinken darfst\n\n{knoten}\n"
                ));
            }
        }
        let inhalte = inhalte::kontext(&self.vault, &self.lektionen);
        if !inhalte.trim().is_empty() {
            t.push_str(&format!(
                "\n# Vorhandene Inhalte aus seinem Vault\n\n{inhalte}\n"
            ));
        }
        t
    }

    /// Applies a tool call of the model. A refused call changes nothing and tells
    /// the model why; only what fits the current phase has an effect.
    pub fn werkzeug(&mut self, name: &str, eingabe: &Value) -> Result<Werkzeugwirkung> {
        match name {
            WERKZEUG_PLAN => self.plan_setzen(eingabe),
            WERKZEUG_SCHRITT => self.schritt_fertig(),
            WERKZEUG_BEWERTUNG => self.bewerten(eingabe),
            WERKZEUG_AUFGABE => self.aufgabe_stellen(eingabe),
            WERKZEUG_KNOTEN => self.knoten_vorschlagen(eingabe),
            WERKZEUG_MATERIAL => self.material_anbieten(eingabe),
            WERKZEUG_SEITE => self.seite_abgeben(eingabe),
            _ => Ok(Werkzeugwirkung::fehler(
                "Dieses Werkzeug gibt es hier nicht.",
            )),
        }
    }

    fn plan_setzen(&mut self, eingabe: &Value) -> Result<Werkzeugwirkung> {
        if !matches!(self.phase, TutorPhase::Probe | TutorPhase::Plan) {
            return Ok(Werkzeugwirkung::fehler(
                "Der Plan steht schon, er lässt sich jetzt nicht mehr ersetzen.",
            ));
        }
        let schritte: Vec<Value> = eingabe["schritte"]
            .as_array()
            .map(|l| {
                l.iter()
                    .filter_map(|s| {
                        let titel = s["titel"].as_str()?.trim();
                        let ziel = s["ziel"].as_str().unwrap_or("").trim();
                        (!titel.is_empty()).then(|| json!({"titel": titel, "ziel": ziel}))
                    })
                    .collect()
            })
            .unwrap_or_default();
        if !(MIN_PLAN_SCHRITTE..=MAX_PLAN_SCHRITTE).contains(&schritte.len()) {
            return Ok(Werkzeugwirkung::fehler(&format!(
                "Der Plan braucht {MIN_PLAN_SCHRITTE} bis {MAX_PLAN_SCHRITTE} Schritte."
            )));
        }
        let mut felder = json!({"schritte": schritte});
        if let Some(stand) = eingabe["stand"].as_str().filter(|s| !s.trim().is_empty()) {
            felder["stand"] = stand.trim().into();
        }
        self.schreibe("tutor_plan", felder)?;
        Ok(Werkzeugwirkung::ok(
            "Der Plan steht sichtbar neben dem Gespräch. Stell ihn nicht noch einmal auf, \
             sag in einem Satz, wie du vorgehst, und frag, ob er so passt.",
            Runde2::WennLeer,
        ))
    }

    /// The model set no usable plan although the probe is used up. Three questions are
    /// the limit, so the session moves on with a plain plan instead of a further paid
    /// question; in the plan phase the learner can still have it replaced.
    pub fn plan_ersatz(&mut self) -> Result<String> {
        let schritte = json!([
            {"titel": format!("Grundidee: {}", self.thema), "ziel": "Du erklärst sie in eigenen Worten."},
            {"titel": "Anwenden", "ziel": "Du löst eine typische Aufgabe dazu."},
        ]);
        self.schreibe("tutor_plan", json!({"schritte": schritte}))?;
        Ok(
            "Für einen genauen Plan hat es nicht gereicht, darum ein einfacher Vorschlag. \
            Passt er so?"
                .to_string(),
        )
    }

    fn schritt_fertig(&mut self) -> Result<Werkzeugwirkung> {
        let beantwortet = self
            .nachrichten
            .last()
            .is_some_and(|n| n.rolle == TutorRolle::Lernender);
        if self.phase != TutorPhase::Schritt || self.teil != TutorTeil::Pruefen || !beantwortet {
            return Ok(Werkzeugwirkung::fehler(
                "Das geht erst, wenn er die Kontrollfrage beantwortet hat.",
            ));
        }
        self.schreibe("tutor_schritt_fertig", json!({"nr": self.schritt + 1}))?;
        Ok(match self.plan.get(self.schritt) {
            Some((titel, ziel)) => Werkzeugwirkung::ok(
                &format!(
                    "Weiter mit Schritt {}: {titel} ({ziel}). Bestätige kurz und stell dann \
                     eine Vorhersagefrage zu diesem Schritt. Erkläre noch nichts.",
                    self.schritt + 1
                ),
                Runde2::Immer,
            ),
            None => Werkzeugwirkung::ok(
                "Alle Schritte sind durch. Bestätige kurz und frag, was für ihn die \
                 Kernaussage ist.",
                Runde2::WennLeer,
            ),
        })
    }

    fn bewerten(&mut self, eingabe: &Value) -> Result<Werkzeugwirkung> {
        let ergebnis = eingabe["ergebnis"].as_str().unwrap_or("");
        if !["richtig", "teilweise", "falsch"].contains(&ergebnis) {
            return Ok(Werkzeugwirkung::fehler(
                "ergebnis ist richtig, teilweise oder falsch.",
            ));
        }
        let Some(a) = self.offene_aufgabe().filter(|a| a.versuche > 0) else {
            return Ok(Werkzeugwirkung::fehler("Es liegt kein Versuch vor."));
        };
        let felder = json!({"aufgabe": a.id, "ergebnis": ergebnis});
        self.schreibe("tutor_bewertung", felder)?;
        Ok(Werkzeugwirkung::ok(
            "Festgehalten. Sag ihm knapp, was trägt oder wo es bricht, ohne die Lösung zu \
             verraten, und frag nach seinem nächsten Zug.",
            Runde2::WennLeer,
        ))
    }

    fn aufgabe_stellen(&mut self, eingabe: &Value) -> Result<Werkzeugwirkung> {
        if self.phase != TutorPhase::Ueben || self.modus != TutorModus::Ueben {
            return Ok(Werkzeugwirkung::fehler("Aufgaben gibt es nur beim Üben."));
        }
        if self.offene_aufgabe().is_some() {
            return Ok(Werkzeugwirkung::fehler("Es ist noch eine Aufgabe offen."));
        }
        let abbruch = "Die Aufgabe kam unvollständig an. Soll ich es noch einmal versuchen?";
        let text = eingabe["aufgabe"].as_str().unwrap_or("").trim();
        let loesung = eingabe["loesung"].as_str().unwrap_or("").trim();
        let hinweise: Vec<&str> = eingabe["hinweise"]
            .as_array()
            .map(|l| {
                l.iter()
                    .filter_map(Value::as_str)
                    .map(str::trim)
                    .filter(|h| !h.is_empty())
                    .collect()
            })
            .unwrap_or_default();
        if text.is_empty() || loesung.is_empty() || hinweise.is_empty() {
            return Ok(Werkzeugwirkung {
                text: abbruch.to_string(),
                fehler: true,
                runde2: Runde2::Nie,
                fest: Some(abbruch.to_string()),
            });
        }
        self.schreibe(
            "tutor_aufgabe",
            json!({
                "aufgabe": Id::new().to_string(),
                "text": text,
                "loesung": loesung,
                "hinweise": hinweise,
                "quelle": "tutor",
                "geprueft": false,
            }),
        )?;
        let fest = "Die Aufgabe ist da, sie ist vom Tutor und ungeprüft. Wie gehst du sie an?";
        Ok(Werkzeugwirkung {
            text: "Die Aufgabe ist gestellt.".to_string(),
            fehler: false,
            runde2: Runde2::Nie,
            fest: Some(fest.to_string()),
        })
    }

    /// Only what the code found for this session can be offered: a made-up name or path never
    /// reaches the view, and nothing is generated.
    fn material_anbieten(&mut self, eingabe: &Value) -> Result<Werkzeugwirkung> {
        if self.phase != TutorPhase::Schritt
            || self.teil == TutorTeil::Vorhersagen
            || self.offene_aufgabe().is_some()
        {
            return Ok(Werkzeugwirkung::fehler(
                "Gerade nicht: Erst denkt er selbst. Frag ihn nach seinem Ansatz.",
            ));
        }
        let ziel = eingabe["ziel"].as_str().unwrap_or("");
        let Some(m) = self.material().into_iter().find(|m| m.ziel == ziel) else {
            return Ok(Werkzeugwirkung::fehler(
                "Das gibt es nicht. Biete nur Material aus der Liste an.",
            ));
        };
        self.schreibe(
            "tutor_angebot",
            json!({"angebot": m.art, "ziel": m.ziel, "titel": m.titel}),
        )?;
        Ok(Werkzeugwirkung::ok(
            "Er sieht jetzt einen Knopf dafür und öffnet es selbst, wenn er will. Frag ihn, was \
             er darin beobachten will.",
            Runde2::WennLeer,
        ))
    }

    fn seite_abgeben(&mut self, eingabe: &Value) -> Result<Werkzeugwirkung> {
        if self.phase != TutorPhase::Ende || self.seite.is_some() {
            return Ok(Werkzeugwirkung::fehler(
                "Die Seite gibt es einmal am Ende der Sitzung.",
            ));
        }
        let abbruch = "Die Seite kam leer an. Soll ich es noch einmal versuchen?";
        let text = eingabe["text"].as_str().unwrap_or("").trim();
        if text.is_empty() {
            return Ok(Werkzeugwirkung {
                text: abbruch.to_string(),
                fehler: true,
                runde2: Runde2::Nie,
                fest: Some(abbruch.to_string()),
            });
        }
        let notiz = seite::anlegen(self, text)?;
        let felder = json!({"notiz": notiz.id.to_string(), "titel": notiz.titel});
        self.schreibe("tutor_seite", felder)?;
        Ok(Werkzeugwirkung {
            text: "Erledigt.".to_string(),
            fehler: false,
            runde2: Runde2::Nie,
            fest: Some("Die Seite liegt in deinen Notizen. Stimmt sie so?".to_string()),
        })
    }

    fn knoten_vorschlagen(&mut self, eingabe: &Value) -> Result<Werkzeugwirkung> {
        if self.phase != TutorPhase::Ende || !self.vorschlaege.is_empty() {
            return Ok(Werkzeugwirkung::fehler(
                "Vorschläge gibt es einmal am Ende der Sitzung.",
            ));
        }
        let geschrieben = knoten::schreibe(&self.vault, self.id, &self.thema, eingabe)?;
        let n = geschrieben.len();
        if n > 0 {
            self.schreibe("tutor_vorschlaege", json!({"knoten": geschrieben}))?;
        }
        let fest = match n {
            0 => "Es gab nichts Neues für den Eingang. Fehlt dir etwas?".to_string(),
            1 => "Ein Vorschlag liegt im Eingang. Passt er so?".to_string(),
            n => format!("{n} Vorschläge liegen im Eingang. Welchen prüfst du zuerst?"),
        };
        Ok(Werkzeugwirkung {
            text: "Erledigt.".to_string(),
            fehler: false,
            runde2: Runde2::Nie,
            fest: Some(fest),
        })
    }

    /// The tutor's answer of a turn; only here the turn counts as done. On a source the pages
    /// it names are checked against the ones it was shown: only those count as a reference.
    pub fn antwort(&mut self, text: &str) -> Result<()> {
        if text.trim().is_empty() {
            return Ok(());
        }
        let mut felder = json!({"rolle": "tutor", "text": text});
        if self.phase == TutorPhase::Frage {
            let gezeigt = self.quell_seiten(None)?;
            felder["seiten"] = crate::quelltext::zitierte_seiten(text, &gezeigt).into();
        }
        self.schreibe("tutor_nachricht", felder)
    }

    /// Puts the answer of a turn where its plan says.
    pub fn ablegen(&mut self, ablage: Ablage, text: &str) -> Result<()> {
        let Some(a) = self
            .aktuelle_aufgabe()
            .filter(|_| ablage != Ablage::Nachricht)
        else {
            return self.antwort(text);
        };
        if text.trim().is_empty() {
            return Ok(());
        }
        let id = a.id.clone();
        match ablage {
            Ablage::Hinweis => {
                let stufe = a.hinweise.len() + 1;
                let felder = json!({"aufgabe": id, "stufe": stufe, "text": text.trim()});
                self.schreibe("tutor_hinweis", felder)
            }
            _ => self.schreibe("tutor_loesung", json!({"aufgabe": id, "text": text.trim()})),
        }
    }
}

fn jetzt() -> chrono::DateTime<chrono::FixedOffset> {
    chrono::Local::now().fixed_offset()
}
