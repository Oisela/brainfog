import { describe, expect, it, vi } from "vitest";
const invoke = vi.fn(async () => undefined);
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a) => invoke(...a) }));
import { pdfSchreiben, pdfVersion } from "./api";
describe("pdfSchreiben", () => {
    it("sends the PDF raw and its name with umlauts as base64 in a header (audit 0.6, finding 30)", async () => {
        const daten = new Uint8Array([37, 80, 68, 70]);
        await pdfSchreiben("Optik/Störung.pdf", daten, "abc");
        // The shell decodes the same (`pruefungsbereich::kopf`, test with "Störung.pdf").
        expect(invoke).toHaveBeenCalledWith("pdf_schreiben", daten, { headers: { datei: btoa("Optik/StÃ¶rung.pdf"), stand: btoa("abc") } });
    });
    it("names the version as the core does, the SHA-256 in hex (0.7, C2)", async () => {
        // `pdf_anmerkungen::stand(b"%PDF")`, the same as `sha256sum`.
        expect(await pdfVersion(new Uint8Array([37, 80, 68, 70]))).toBe("315d429b7714cedb6ad04ac31240145257692630457f3c88253c5beceac76027");
    });
});
