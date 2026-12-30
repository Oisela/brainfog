// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as api from "../api";
import { ChatGptAnmeldung } from "./ChatGptAnmeldung";

vi.mock("../api", async (original) => ({
  ...(await original<typeof import("../api")>()),
  chatgptStand: vi.fn(async () => ({ angemeldet: false, email: null })),
  chatgptAnmelden: vi.fn(async () => ({ angemeldet: true, email: null })),
  chatgptAbmelden: vi.fn(async () => undefined),
}));

async function zeige() {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const wurzel = document.createElement("div");
  document.body.appendChild(wurzel);
  const root = createRoot(wurzel);
  await act(async () => root.render(<ChatGptAnmeldung />));
  await act(async () => vi.waitFor(() => expect(api.chatgptStand).toHaveBeenCalled()));
  return {
    wurzel,
    unmount: async () => {
      await act(async () => root.unmount());
      wurzel.remove();
    },
  };
}

function knopf(w: HTMLElement, text: string) {
  return Array.from(w.querySelectorAll("button")).find((b) => b.textContent?.includes(text));
}

describe("ChatGptAnmeldung", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.chatgptStand).mockResolvedValue({ angemeldet: false, email: null });
    vi.mocked(api.chatgptAnmelden).mockResolvedValue({ angemeldet: true, email: "a@b.org" });
    vi.mocked(api.chatgptAbmelden).mockResolvedValue(undefined);
  });

  it("shows sign-in button, signs in to Angemeldet, and signs out via Abmelden", async () => {
    const { wurzel, unmount } = await zeige();
    const anmelden = knopf(wurzel, "Mit ChatGPT anmelden");
    expect(anmelden).toBeDefined();

    await act(async () => {
      anmelden!.click();
    });
    expect(api.chatgptAnmelden).toHaveBeenCalledTimes(1);
    await act(async () => vi.waitFor(() => expect(wurzel.textContent).toContain("Angemeldet als a@b.org")));

    const abmelden = knopf(wurzel, "Abmelden");
    expect(abmelden).toBeDefined();
    await act(async () => {
      abmelden!.click();
    });
    expect(api.chatgptAbmelden).toHaveBeenCalledTimes(1);
    await act(async () => vi.waitFor(() => expect(knopf(wurzel, "Mit ChatGPT anmelden")).toBeDefined()));

    await unmount();
  });

  it("shows a calm error sentence when sign-in fails", async () => {
    vi.mocked(api.chatgptAnmelden).mockRejectedValueOnce("Die Anmeldung schlug fehl.");
    const { wurzel, unmount } = await zeige();

    await act(async () => {
      knopf(wurzel, "Mit ChatGPT anmelden")!.click();
    });
    await act(async () => vi.waitFor(() => expect(wurzel.textContent).toContain("Die Anmeldung schlug fehl.")));

    await unmount();
  });

  it("renders English heading, buttons, and status when app language is EN (EN-06)", async () => {
    const { setzeAppSprache } = await import("../einstellungen/appSprache");
    setzeAppSprache("en");
    try {
      const { wurzel, unmount } = await zeige();
      expect(wurzel.textContent).toContain("ChatGPT Subscription");
      const signIn = knopf(wurzel, "Sign in with ChatGPT");
      expect(signIn).toBeDefined();

      await act(async () => {
        signIn!.click();
      });
      await act(async () => vi.waitFor(() => expect(wurzel.textContent).toContain("Signed in as a@b.org")));
      expect(knopf(wurzel, "Sign out")).toBeDefined();

      await unmount();
    } finally {
      setzeAppSprache("de");
    }
  });
});
