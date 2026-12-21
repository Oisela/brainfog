import { describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { updateSichern } from "./sicherung";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

describe("update/sicherung", () => {
  it("resolves with the backup metadata when all changes are committed", async () => {
    const antwort = { tag: "vor-update-0.8.58", pfad: "/tmp/sicherung.bundle", ohne_stand: null };
    vi.mocked(invoke).mockResolvedValueOnce(antwort);

    await expect(updateSichern("0.8.58")).resolves.toEqual(antwort);
    expect(invoke).toHaveBeenCalledWith("update_sichern", { version: "0.8.58" });
  });

  it("rejects when uncommitted changes are missing from the backup", async () => {
    vi.mocked(invoke).mockResolvedValueOnce({
      tag: "vor-update-0.8.58",
      pfad: "/tmp/sicherung.bundle",
      ohne_stand: "2 geänderte Dateien",
    });

    await expect(updateSichern("0.8.58")).rejects.toBe(
      "Nicht committete Änderungen fehlen in der Sicherung: 2 geänderte Dateien",
    );
  });
});
