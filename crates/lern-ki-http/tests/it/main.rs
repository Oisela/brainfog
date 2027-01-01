mod abruf;
mod bau;
mod chatgpt_abo;
mod eigener_server;
mod einordnen;
mod frei;
mod frei_laenge;
mod gefuehrt;
mod gemini;
mod gliederung;
mod korrektur;
mod matrix_canary;
mod openai;
mod panel;
mod probe;
mod schreiben;
mod server;
mod skript;
mod smoke;
mod vorlesung_abschnitte;

/// An address that refuses connections: the socket is bound but never listens,
/// so Linux and Windows answer with "refused", and while it lives no other
/// test can be handed the port (bind, drop and reuse could race into one).
fn geschlossener_port() -> (tokio::net::TcpSocket, String) {
    let sperre = tokio::net::TcpSocket::new_v4().unwrap();
    sperre.bind("127.0.0.1:0".parse().unwrap()).unwrap();
    let url = format!("http://{}", sperre.local_addr().unwrap());
    (sperre, url)
}
