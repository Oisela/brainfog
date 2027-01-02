//! The tools of the bridge, free of any protocol, and the server around them. Every rule of what
//! may be read and written stands here and in `lern-core`, once: the MCP server and the tutor of
//! the app (`tutor`) go through the same way.

mod abfragen;
mod abschliessen;
mod anleitung;
mod archiv;
mod bauen;
mod begleitung;
mod bretter;
mod cortex_regeln;
mod cortex_zettel;
mod dateien;
mod einstieg;
mod erfahrungen;
mod erklaer;
mod fragen;
mod handschrift;
mod kartenstimme;
mod loesungsblatt;
mod plan;
mod plots;
/// Also without `server`: the subscription tutor of the app gets the same lesson-hour text.
pub mod prompts;
mod regeln;
mod rueckweg;
mod schreiben;
pub mod schrittpruefung;
mod tafeln;
pub mod tutor;
mod uebung;
mod vorlagen;
mod vorlesungen;
mod vorschlaege;
mod werkzeuge;
mod zettel;
mod zwischen;

#[cfg(feature = "server")]
mod http;
#[cfg(feature = "server")]
mod server;

#[cfg(test)]
mod testhilfe;

pub use schrittpruefung::{pruefe_rechenschritt_pflicht, PruefSiegel};
pub use werkzeuge::{index_cache_schliessen, Werkzeuge};

/// A nested parameter as the schema says, or the same as JSON text: claude.ai sometimes sends the
/// object of `markiere` as a string (2. 12.). The schema still shows the object. Here, not in
/// `server`, because the app's tutor reads `markiere` by the same rule (L9, #1109).
pub(crate) fn oder_als_text<'de, D, T>(d: D) -> std::result::Result<T, D::Error>
where
    D: serde::Deserializer<'de>,
    T: serde::de::DeserializeOwned,
{
    match <serde_json::Value as serde::Deserialize>::deserialize(d)? {
        serde_json::Value::String(s) => serde_json::from_str(&s),
        v => serde_json::from_value(v),
    }
    .map_err(serde::de::Error::custom)
}

#[cfg(feature = "server")]
pub use http::{pruefe as http_pruefe, serve as http_serve, Einstellungen as HttpEinstellungen};
#[cfg(feature = "server")]
pub use server::LernServer;
