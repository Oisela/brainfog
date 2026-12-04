// Builds lern-mcp and puts it where the bundler looks for it, under the name of this platform.
// The installer takes it from there (app/src-tauri/tauri.auslieferung.json, app/README.md).
// A separate step on purpose: with `externalBin` in tauri.conf.json itself, every `cargo test` and
// `tauri dev` of the shell would need this binary first.
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repo = dirname(dirname(fileURLToPath(import.meta.url)));
const ausfuehren = (befehl, argumente) => execFileSync(befehl, argumente, { cwd: repo, encoding: "utf8" });

const triple = /^host: (\S+)$/m.exec(ausfuehren("rustc", ["-vV"]))?.[1];
if (!triple) throw new Error("rustc nennt keine Plattform.");

execFileSync("cargo", ["build", "--release", "--locked", "-p", "lern-mcp"], { cwd: repo, stdio: "inherit" });

const { target_directory: ziel } = JSON.parse(ausfuehren("cargo", ["metadata", "--format-version", "1", "--no-deps"]));
const endung = process.platform === "win32" ? ".exe" : "";
const ordner = join(repo, "app", "src-tauri", "binaries");
mkdirSync(ordner, { recursive: true });
const datei = join(ordner, `lern-mcp-${triple}${endung}`);
copyFileSync(join(ziel, "release", `lern-mcp${endung}`), datei);
console.log(`lern-mcp liegt für den Installer bereit: ${datei}`);
