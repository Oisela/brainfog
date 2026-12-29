import { describe, expect, it } from "vitest";
import { devFrameCsp } from "../../vite.config";

type Middleware = (
  req: { url?: string },
  res: { setHeader(k: string, v: string): void; end(body: string): void },
  next: () => void,
) => void;

function erstelleAnfrage() {
  let middleware: Middleware | undefined;
  devFrameCsp().configureServer({
    middlewares: {
      use(fn) {
        middleware = fn;
      },
    },
  });
  expect(middleware).toBeDefined();

  return (url?: string) => {
    const headers: Record<string, string> = {};
    let body: string | undefined;
    let nextAufgerufen = false;
    middleware!(
      { url },
      {
        setHeader(k, v) {
          headers[k] = v;
        },
        end(b) {
          body = b;
        },
      },
      () => {
        nextAufgerufen = true;
      },
    );
    return { headers, body, nextAufgerufen };
  };
}

function leseMetaCsp(html: string): Record<string, string> {
  const treffer = html.match(/http-equiv="Content-Security-Policy"\s+content="([^"]+)"/);
  expect(treffer, "CSP meta tag missing").not.toBeNull();
  const direktiven: Record<string, string> = {};
  for (const teil of treffer![1].split(";")) {
    const getrimmt = teil.trim();
    if (!getrimmt) continue;
    const [name, ...werte] = getrimmt.split(/\s+/);
    direktiven[name] = werte.join(" ");
  }
  return direktiven;
}

describe("devFrameCsp (VX-14)", () => {
  const anfragen = erstelleAnfrage();

  it.each(["/applet/kachel.html", "/applet/tafel.html", "/applet/frame.html"])(
    "ergänzt http://localhost:1420 in script-src, style-src und font-src für %s",
    (pfad) => {
      const antwort = anfragen(`${pfad}?t=1`);
      expect(antwort.nextAufgerufen).toBe(false);
      expect(antwort.headers["Content-Type"]).toBe("text/html; charset=utf-8");
      expect(antwort.body).toBeDefined();

      const csp = leseMetaCsp(antwort.body!);
      expect(csp["script-src"]).toContain("http://localhost:1420");
      expect(csp["style-src"]).toContain("http://localhost:1420");
      expect(csp["font-src"]).toContain("http://localhost:1420");
      expect(csp["default-src"]).toBe("'none'");
      expect(csp["frame-src"]).toBe("'none'");
      expect(csp["child-src"]).toBe("'none'");
      expect(csp["worker-src"]).toBe("'none'");
    },
  );

  it("lässt connect-src 'none' in /applet/kachel.html unangetastet", () => {
    const antwort = anfragen("/applet/kachel.html");
    const csp = leseMetaCsp(antwort.body!);
    expect(csp["connect-src"]).toBe("'none'");
    expect(csp["script-src"]).toContain("'unsafe-inline'");
  });

  it("reicht andere Pfade unverändert an next() weiter", () => {
    const index = anfragen("/index.html");
    expect(index.nextAufgerufen).toBe(true);
    expect(index.body).toBeUndefined();

    const ohneUrl = anfragen(undefined);
    expect(ohneUrl.nextAufgerufen).toBe(true);
    expect(ohneUrl.body).toBeUndefined();
  });
});
