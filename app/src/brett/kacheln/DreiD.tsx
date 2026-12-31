import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { createRoot, type Root } from "react-dom/client";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { CSS2DObject, CSS2DRenderer } from "three/examples/jsm/renderers/CSS2DRenderer.js";
import type { BrettElement } from "../../../../typen/BrettElement";
import type { BrettRegler } from "../../../../typen/BrettRegler";
import type { Farbe } from "../../../../typen/Farbe";
import { useWebglSlot } from "../../applet/webgl";
import { uebersetze, useAppSprache } from "../../einstellungen/appSprache";
import { Text } from "../karten";
import { registriereDreid } from "./dreid-orte";
import { baueDreidSzene, type Punkt3, type SzenePfeil } from "./dreid-szene";
import "./dreid.css";

type Dreid = Extract<BrettElement, { art: "dreid" }>;

const PUNKT_HALB = 12;

/** Projects `[x, y, z]` via `camera` onto `box`, or `null` behind the camera or outside. */
export function dreidRechteck(punkt: readonly number[], camera: THREE.Camera, box: DOMRect): DOMRect | null {
  if (punkt.length < 3 || box.width <= 0 || box.height <= 0) return null;
  const [x, y, z] = punkt;
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return null;
  const v = new THREE.Vector3(x, y, z).project(camera);
  if (!Number.isFinite(v.x) || !Number.isFinite(v.y) || !Number.isFinite(v.z)) return null;
  if (Math.abs(v.x) > 1 || Math.abs(v.y) > 1 || Math.abs(v.z) > 1) return null;
  const px = box.left + ((v.x + 1) / 2) * box.width;
  const py = box.top + ((1 - v.y) / 2) * box.height;
  return new DOMRect(px - PUNKT_HALB, py - PUNKT_HALB, PUNKT_HALB * 2, PUNKT_HALB * 2);
}

const FARB_TOKEN: Record<Farbe, string> = {
  accent: "--accent",
  gruen: "--x2",
  orange: "--x3",
  pink: "--x4",
  rot: "--bad",
  ink: "--ink",
  muted: "--muted",
  gelb: "--sk-gelb",
  blau: "--sk-blau",
  himmelblau: "--sk-himmelblau",
  tuerkis: "--sk-tuerkis",
  hellgruen: "--sk-hellgruen",
  mint: "--sk-mint",
  sand: "--sk-sand",
  pfirsich: "--sk-pfirsich",
  rosa: "--sk-rosa",
  lila: "--sk-lila",
  lavendel: "--sk-lavendel",
};

const FARB_FALLBACK: Record<Farbe, string> = {
  accent: "#4a5d4e",
  gruen: "#2a6661",
  orange: "#855715",
  pink: "#8a4a3a",
  rot: "#a3402f",
  ink: "#1a1d23",
  muted: "#5c636e",
  gelb: "#766117",
  blau: "#44668f",
  himmelblau: "#366a86",
  tuerkis: "#2d6d64",
  hellgruen: "#436e2d",
  mint: "#366e55",
  sand: "#766245",
  pfirsich: "#905438",
  rosa: "#934d66",
  lila: "#765787",
  lavendel: "#625e96",
};

function leseStil(el: Element): CSSStyleDeclaration | null {
  return typeof getComputedStyle === "function" ? getComputedStyle(el) : null;
}

function tokenAusStil(stil: CSSStyleDeclaration | null, token: string, fallback: string): string {
  return stil?.getPropertyValue(token).trim() || fallback;
}

function macheFarbAufloeser(stil: CSSStyleDeclaration | null): (farbe: Farbe) => string {
  const cache = new Map<Farbe, string>();
  return (farbe: Farbe) => {
    let wert = cache.get(farbe);
    if (wert === undefined) {
      wert = tokenAusStil(stil, FARB_TOKEN[farbe], FARB_FALLBACK[farbe]);
      cache.set(farbe, wert);
    }
    return wert;
  };
}

function initWerte(regler?: BrettRegler[]): Record<string, number> {
  const w: Record<string, number> = {};
  for (const r of regler ?? []) w[r.name] = r.wert;
  return w;
}

function formatiereWert(v: number): string {
  return Number.isInteger(v) ? String(v) : String(Number(v.toPrecision(4)));
}

function disposeGruppe(gruppe: THREE.Group, roots: Root[]) {
  for (const r of roots) r.unmount();
  roots.length = 0;
  gruppe.traverse((obj) => {
    if (obj instanceof THREE.ArrowHelper) {
      obj.dispose();
      return;
    }
    const mitGeo = obj as { geometry?: THREE.BufferGeometry; material?: THREE.Material | THREE.Material[] };
    mitGeo.geometry?.dispose();
    if (Array.isArray(mitGeo.material)) {
      for (const m of mitGeo.material) m.dispose();
    } else {
      mitGeo.material?.dispose();
    }
  });
  gruppe.clear();
}

function bodyGeometrie(form: "kugel" | "quader" | "zylinder"): THREE.BufferGeometry {
  if (form === "kugel") return new THREE.SphereGeometry(0.5, 24, 16);
  if (form === "zylinder") {
    const geo = new THREE.CylinderGeometry(0.5, 0.5, 1, 24);
    // Three.js cylinders stand along Y; model coordinates have Z up.
    geo.rotateX(Math.PI / 2);
    return geo;
  }
  return new THREE.BoxGeometry(1, 1, 1);
}

interface FeldPfeilEintrag {
  gruppe: THREE.Group;
  schaft: THREE.Line;
  kopf: THREE.Mesh;
}

interface FeldPfeilPool {
  gruppe: THREE.Group;
  schaftGeo: THREE.BufferGeometry;
  kopfGeo: THREE.ConeGeometry;
  materialien: Map<Farbe, { schaft: THREE.LineBasicMaterial; kopf: THREE.MeshBasicMaterial }>;
  eintraege: FeldPfeilEintrag[];
}

const SCRATCH_DELTA = new THREE.Vector3();
const SCRATCH_ACHSE = new THREE.Vector3();

function erstelleFeldPool(): FeldPfeilPool {
  const schaftGeo = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0, 1, 0),
  ]);
  const kopfGeo = new THREE.ConeGeometry(0.5, 1, 5, 1);
  // Tip sits at y = 0, base at y = -1 so placing at y = len aligns tip with `nach`.
  kopfGeo.translate(0, -0.5, 0);
  return {
    gruppe: new THREE.Group(),
    schaftGeo,
    kopfGeo,
    materialien: new Map(),
    eintraege: [],
  };
}

function holePoolMaterial(
  pool: FeldPfeilPool,
  farbe: Farbe,
  hex: string,
): { schaft: THREE.LineBasicMaterial; kopf: THREE.MeshBasicMaterial } {
  let mats = pool.materialien.get(farbe);
  if (!mats) {
    mats = {
      schaft: new THREE.LineBasicMaterial({ color: hex }),
      kopf: new THREE.MeshBasicMaterial({ color: hex }),
    };
    pool.materialien.set(farbe, mats);
  } else {
    mats.schaft.color.set(hex);
    mats.kopf.color.set(hex);
  }
  return mats;
}

function aktualisiereFeldPool(
  pool: FeldPfeilPool,
  pfeile: readonly SzenePfeil[],
  b: number,
  holeFarbe: (farbe: Farbe) => string,
) {
  const aktualisierteFarben = new Set<Farbe>();
  let aktiv = 0;

  for (const p of pfeile) {
    SCRATCH_DELTA.set(p.nach[0] - p.von[0], p.nach[1] - p.von[1], p.nach[2] - p.von[2]);
    const len = SCRATCH_DELTA.length();
    if (len <= 0) continue;
    SCRATCH_DELTA.divideScalar(len);

    let mats = pool.materialien.get(p.farbe);
    if (!mats || !aktualisierteFarben.has(p.farbe)) {
      mats = holePoolMaterial(pool, p.farbe, holeFarbe(p.farbe));
      aktualisierteFarben.add(p.farbe);
    }

    let eintrag = pool.eintraege[aktiv];
    if (!eintrag) {
      const gruppe = new THREE.Group();
      const schaft = new THREE.Line(pool.schaftGeo, mats.schaft);
      const kopf = new THREE.Mesh(pool.kopfGeo, mats.kopf);
      gruppe.add(schaft, kopf);
      pool.gruppe.add(gruppe);
      eintrag = { gruppe, schaft, kopf };
      pool.eintraege.push(eintrag);
    } else if (eintrag.schaft.material !== mats.schaft) {
      eintrag.schaft.material = mats.schaft;
      eintrag.kopf.material = mats.kopf;
    }

    eintrag.gruppe.visible = true;
    eintrag.gruppe.position.set(p.von[0], p.von[1], p.von[2]);
    if (SCRATCH_DELTA.y > 0.99999) {
      eintrag.gruppe.quaternion.set(0, 0, 0, 1);
    } else if (SCRATCH_DELTA.y < -0.99999) {
      eintrag.gruppe.quaternion.set(1, 0, 0, 0);
    } else {
      SCRATCH_ACHSE.set(SCRATCH_DELTA.z, 0, -SCRATCH_DELTA.x).normalize();
      eintrag.gruppe.quaternion.setFromAxisAngle(SCRATCH_ACHSE, Math.acos(SCRATCH_DELTA.y));
    }

    const kopfLen = Math.min(len * 0.28, b * 0.14 * 0.7);
    const kopfBreite = kopfLen * 0.45;
    eintrag.schaft.scale.set(1, Math.max(0.0001, len - kopfLen), 1);
    eintrag.kopf.position.set(0, len, 0);
    eintrag.kopf.scale.set(kopfBreite, kopfLen, kopfBreite);
    aktiv++;
  }

  for (let i = aktiv; i < pool.eintraege.length; i++) {
    pool.eintraege[i]!.gruppe.visible = false;
  }
}

function disposeFeldPool(pool: FeldPfeilPool) {
  pool.gruppe.clear();
  pool.eintraege.length = 0;
  pool.schaftGeo.dispose();
  pool.kopfGeo.dispose();
  for (const mats of pool.materialien.values()) {
    mats.schaft.dispose();
    mats.kopf.dispose();
  }
  pool.materialien.clear();
}

interface GlKontext {
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  statischGruppe: THREE.Group;
  elementeGruppe: THREE.Group;
  feldPool: FeldPfeilPool;
  rahmenMat: THREE.LineBasicMaterial | null;
  achsenMat: THREE.LineBasicMaterial | null;
  roots: Root[];
  renderNow: () => void;
  dom: HTMLCanvasElement;
  bereichKey: string;
  elementeKey: string;
}

function startKameraPosition(b: number, host: HTMLElement): THREE.Vector3 {
  const richtung = new THREE.Vector3(1.8, 1.3, 1.1).normalize();
  const aspekt = host.clientWidth > 0 && host.clientHeight > 0 ? host.clientWidth / host.clientHeight : 1;
  const abstand = (4.5 * b) / Math.min(1, Math.max(0.4, aspekt));
  return richtung.multiplyScalar(abstand);
}

/**
 * Interactive 3D tile (0.6, I2): draws bodies, vector arrows and vector fields with three.js,
 * z pointing up, orbit rotation without pan/zoom, and local slider state.
 */
export function DreidKachel({ el, style }: { el: Dreid; style: CSSProperties }) {
  const [sprache] = useAppSprache();
  const [werte, setWerte] = useState<Record<string, number>>(() => initWerte(el.regler));
  const reglerKey = JSON.stringify(el.regler ?? []);
  useEffect(() => {
    setWerte(initWerte(el.regler));
  }, [el.id, reglerKey]);

  // Bound to what the scene is drawn from, not to `el`: moving the tile or a new state with the
  // same content must not rebuild it (audit 0.6, finding 2).
  const daten = JSON.stringify([el.bereich, el.koerper, el.pfeile, el.feld, el.regler]);
  const szene = useMemo(() => baueDreidSzene(el, werte), [daten, werte]);
  const szeneHost = useRef<HTMLDivElement>(null);
  const glRef = useRef<GlKontext | null>(null);
  const lastView = useRef<{ key: string; position: THREE.Vector3 } | null>(null);
  const [inView, setInView] = useState(false);
  const [glFehler, setGlFehler] = useState(false);
  const [themaTakt, setThemaTakt] = useState(0);
  const webgl = useWebglSlot(inView, true);

  useEffect(() => {
    if (typeof MutationObserver === "undefined" || typeof document === "undefined") return;
    const observer = new MutationObserver(() => setThemaTakt((n) => n + 1));
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme", "data-grund-hell", "data-grund-dunkel", "data-akzent"],
    });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const host = szeneHost.current;
    if (!host) return;
    if (typeof IntersectionObserver === "undefined") return setInView(true);
    const observer = new IntersectionObserver(([entry]) => setInView(entry.isIntersecting));
    observer.observe(host);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    const host = szeneHost.current;
    if (!host || !webgl) return;

    const canvas = document.createElement("canvas");
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
      setGlFehler(false);
    } catch {
      canvas.getContext("webgl2")?.getExtension("WEBGL_lose_context")?.loseContext();
      setGlFehler(true);
      return;
    }

    const labelRenderer = new CSS2DRenderer();
    labelRenderer.domElement.style.position = "absolute";
    labelRenderer.domElement.style.inset = "0";
    labelRenderer.domElement.style.pointerEvents = "none";
    host.appendChild(renderer.domElement);
    host.appendChild(labelRenderer.domElement);

    const scene = new THREE.Scene();
    const statischGruppe = new THREE.Group();
    const elementeGruppe = new THREE.Group();
    const feldPool = erstelleFeldPool();
    scene.add(statischGruppe, elementeGruppe, feldPool.gruppe);
    scene.add(new THREE.AmbientLight(0xffffff, 0.8));
    const licht1 = new THREE.DirectionalLight(0xffffff, 0.85);
    licht1.position.set(4, 3, 6);
    scene.add(licht1);
    const licht2 = new THREE.DirectionalLight(0xffffff, 0.3);
    licht2.position.set(-4, -3, -2);
    scene.add(licht2);

    const camera = new THREE.PerspectiveCamera(42, 1, 0.05, 1000);
    // Must be set before OrbitControls reads camera.up in its constructor.
    camera.up.set(0, 0, 1);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableZoom = false;
    controls.enablePan = false;
    controls.enableDamping = false;
    controls.target.set(0, 0, 0);

    const roots: Root[] = [];
    const renderNow = () => {
      renderer.render(scene, camera);
      labelRenderer.render(scene, camera);
    };
    controls.addEventListener("change", renderNow);

    const resize = () => {
      const w = host.clientWidth;
      const h = host.clientHeight;
      if (w <= 0 || h <= 0) return;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(w, h);
      labelRenderer.setSize(w, h);
      renderNow();
    };
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(resize) : null;
    observer?.observe(host);

    const gl: GlKontext = {
      camera,
      controls,
      statischGruppe,
      elementeGruppe,
      feldPool,
      rahmenMat: null,
      achsenMat: null,
      roots,
      renderNow,
      dom: renderer.domElement,
      bereichKey: "",
      elementeKey: "",
    };
    glRef.current = gl;
    resize();

    return () => {
      lastView.current = { key: gl.bereichKey, position: camera.position.clone() };
      observer?.disconnect();
      controls.removeEventListener("change", renderNow);
      controls.dispose();
      disposeGruppe(statischGruppe, []);
      disposeGruppe(elementeGruppe, roots);
      disposeFeldPool(feldPool);
      renderer.forceContextLoss();
      renderer.dispose();
      renderer.domElement.remove();
      labelRenderer.domElement.remove();
      glRef.current = null;
    };
  }, [webgl]);

  useEffect(() => {
    const gl = glRef.current;
    if (!gl) return;
    return registriereDreid(el.id, (p) => {
      gl.camera.updateMatrixWorld();
      return dreidRechteck(p, gl.camera, gl.dom.getBoundingClientRect());
    });
  }, [el.id, webgl]);

  useEffect(() => {
    const gl = glRef.current;
    const host = szeneHost.current;
    if (!gl || !host) return;

    const stil = leseStil(host);
    const holeFarbe = macheFarbAufloeser(stil);
    const rahmenFarbe = tokenAusStil(stil, "--rule", "#cdd1d5");
    const achsenFarbe = tokenAusStil(stil, "--muted", "#5c636e");
    const b = szene.bereich;
    const schluessel = `${el.id}:${b}`;

    if (gl.bereichKey !== schluessel) {
      gl.bereichKey = schluessel;
      const position = lastView.current?.key === schluessel ? lastView.current.position : startKameraPosition(b, host);
      gl.camera.position.copy(position);
      gl.camera.near = b * 0.02;
      gl.camera.far = b * 40;
      gl.camera.updateProjectionMatrix();
      gl.controls.target.set(0, 0, 0);
      gl.controls.update();

      disposeGruppe(gl.statischGruppe, []);
      const boxGeo = new THREE.BoxGeometry(2 * b, 2 * b, 2 * b);
      const kantenGeo = new THREE.EdgesGeometry(boxGeo);
      boxGeo.dispose();
      const rahmenMat = new THREE.LineBasicMaterial({
        color: rahmenFarbe,
        transparent: true,
        opacity: 0.75,
      });
      gl.rahmenMat = rahmenMat;
      gl.statischGruppe.add(new THREE.LineSegments(kantenGeo, rahmenMat));

      const achsenMat = new THREE.LineBasicMaterial({
        color: achsenFarbe,
        transparent: true,
        opacity: 0.55,
      });
      gl.achsenMat = achsenMat;
      const achsen: [string, Punkt3, Punkt3, Punkt3][] = [
        ["x", [-b, 0, 0], [b, 0, 0], [b * 1.08, 0, 0]],
        ["y", [0, -b, 0], [0, b, 0], [0, b * 1.08, 0]],
        ["z", [0, 0, -b], [0, 0, b], [0, 0, b * 1.08]],
      ];
      for (const [name, von, nach, ort] of achsen) {
        const geo = new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(...von),
          new THREE.Vector3(...nach),
        ]);
        gl.statischGruppe.add(new THREE.Line(geo, achsenMat));
        const div = document.createElement("div");
        div.className = "brett-dreid-achse";
        div.textContent = name;
        const label = new CSS2DObject(div);
        label.position.set(...ort);
        gl.statischGruppe.add(label);
      }
    } else {
      gl.rahmenMat?.color.set(rahmenFarbe);
      gl.achsenMat?.color.set(achsenFarbe);
    }

    const elementeKey = JSON.stringify([schluessel, themaTakt, szene.koerper, szene.pfeile]);
    if (gl.elementeKey !== elementeKey) {
      gl.elementeKey = elementeKey;
      disposeGruppe(gl.elementeGruppe, gl.roots);

      for (const k of szene.koerper) {
        const mat = new THREE.MeshStandardMaterial({
          color: holeFarbe(k.farbe),
          roughness: 0.85,
          metalness: 0,
          transparent: true,
          opacity: 0.38,
          // Keep enclosed arrows visible regardless of draw order.
          depthWrite: false,
        });
        const mesh = new THREE.Mesh(bodyGeometrie(k.form), mat);
        mesh.position.set(...k.ort);
        mesh.scale.set(...k.mass);
        gl.elementeGruppe.add(mesh);
      }

      for (const p of szene.pfeile) {
        const delta = new THREE.Vector3(p.nach[0] - p.von[0], p.nach[1] - p.von[1], p.nach[2] - p.von[2]);
        const len = delta.length();
        if (len <= 0) continue;
        const dir = delta.divideScalar(len);
        const origin = new THREE.Vector3(...p.von);
        const kopfLen = Math.min(len * 0.28, b * 0.14);
        const pfeil = new THREE.ArrowHelper(dir, origin, len, holeFarbe(p.farbe), kopfLen, kopfLen * 0.45);
        gl.elementeGruppe.add(pfeil);

        if (p.text) {
          const div = document.createElement("div");
          div.className = "brett-dreid-text";
          const root = createRoot(div);
          root.render(<Text text={p.text} />);
          gl.roots.push(root);
          const label = new CSS2DObject(div);
          // Past the head, not on it (test Z1: "E" and "+q" covered their arrow heads).
          label.position.copy(new THREE.Vector3(...p.nach).addScaledVector(dir, kopfLen * 1.2));
          gl.elementeGruppe.add(label);
        }
      }
    }

    aktualisiereFeldPool(gl.feldPool, szene.feldPfeile, b, holeFarbe);
    gl.renderNow();
  }, [szene, el.id, webgl, themaTakt]);

  return (
    <div className="brett-el brett-dreid" data-id={el.id} style={style}>
      <div className="brett-dreid-titel">
        <Text text={el.titel ?? "3D"} />
        <button
          type="button"
          className="brett-dreid-zurueck"
          title={uebersetze(sprache, "3D-Ansicht und Regler auf den Anfangszustand zurücksetzen", "Reset 3D view and sliders to initial state")}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => {
            setWerte(initWerte(el.regler));
            lastView.current = null;
            const gl = glRef.current;
            const host = szeneHost.current;
            if (gl && host) {
              gl.camera.position.copy(startKameraPosition(szene.bereich, host));
              gl.controls.target.set(0, 0, 0);
              gl.controls.update();
              gl.renderNow();
            }
          }}
        >
          {uebersetze(sprache, "Zurück auf Anfang", "Reset")}
        </button>
      </div>
      <div className="brett-dreid-szene" ref={szeneHost} onPointerDown={(e) => e.stopPropagation()} />
      {(szene.fehler || glFehler) && (
        <p className="brett-dreid-fehler" role="status">
          {szene.fehler ?? uebersetze(sprache, "3D-Ansicht nicht verfügbar (kein WebGL).", "3D view unavailable (no WebGL).")}
        </p>
      )}
      {el.regler && el.regler.length > 0 && (
        <div className="brett-dreid-regler" onPointerDown={(e) => e.stopPropagation()}>
          {el.regler.map((r) => {
            const wert = werte[r.name] ?? r.wert;
            return (
              <label key={r.name} className="brett-dreid-regler-zeile">
                <span className="brett-dreid-regler-name">{r.name}</span>
                <input
                  type="range"
                  min={r.von}
                  max={r.bis}
                  step={r.schritt ?? "any"}
                  value={wert}
                  onChange={(e) => {
                    const neu = Number(e.target.value);
                    setWerte((alt) => ({ ...alt, [r.name]: neu }));
                  }}
                />
                <span className="brett-dreid-regler-wert">{formatiereWert(wert)}</span>
              </label>
            );
          })}
        </div>
      )}
    </div>
  );
}
