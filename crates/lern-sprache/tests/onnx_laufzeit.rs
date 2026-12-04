//! Nothing uses `ort` yet, so without this test the fetched ONNX Runtime would never be linked
//! and a platform it does not link on would only show up in the piece that needs Parakeet.
#![cfg(feature = "parakeet")]

#[test]
fn onnx_laufzeit_ist_eingebunden() {
    ort::init().build().expect("ONNX Runtime starts");
}
