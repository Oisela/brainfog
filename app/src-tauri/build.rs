fn main() {
    // tauri-build links its manifest (Common Controls v6) into binaries only; the unit tests of
    // the library then fail to start on Windows (STATUS_ENTRYPOINT_NOT_FOUND). The linker embeds
    // the same manifest into every target instead.
    let mut windows = tauri_build::WindowsAttributes::new();
    let target_os = std::env::var("CARGO_CFG_TARGET_OS").ok();
    let target_env = std::env::var("CARGO_CFG_TARGET_ENV").ok();
    if target_os.as_deref() == Some("windows") {
        // Windows defaults to a 1–2 MB main thread stack; 16 MB prevents native 0xc00000fd stack
        // overflows on deep async/Tauri IPC frames without invoking the Rust panic hook (#2627).
        match target_env.as_deref() {
            Some("msvc") => println!("cargo:rustc-link-arg=/STACK:16777216"),
            Some("gnu") => println!("cargo:rustc-link-arg=-Wl,--stack,16777216"),
            _ => {}
        }
    }
    if target_env.as_deref() == Some("msvc") {
        windows = tauri_build::WindowsAttributes::new_without_app_manifest();
        let manifest =
            std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("windows/app.manifest");
        println!("cargo:rerun-if-changed={}", manifest.display());
        println!("cargo:rustc-link-arg=/MANIFEST:EMBED");
        println!("cargo:rustc-link-arg=/MANIFESTINPUT:{}", manifest.display());
    }
    if let Err(e) =
        tauri_build::try_build(tauri_build::Attributes::new().windows_attributes(windows))
    {
        panic!("{e:#}");
    }
}
