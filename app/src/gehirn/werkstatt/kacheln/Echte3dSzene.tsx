import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";

function leseFarbe(el: Element, token: string, fallback: string): string {
  if (typeof getComputedStyle !== "function") return fallback;
  return getComputedStyle(el).getPropertyValue(token).trim() || fallback;
}

function dreiPfeil(
  dir: THREE.Vector3,
  origin: THREE.Vector3,
  length: number,
  color: THREE.ColorRepresentation,
  headLength = 0.22,
  headWidth = 0.11,
): THREE.ArrowHelper {
  return new THREE.ArrowHelper(dir.clone().normalize(), origin, length, color, headLength, headWidth);
}

function disposeObjekt(o: THREE.Object3D) {
  if (o instanceof THREE.ArrowHelper) {
    o.dispose();
    return;
  }
  const m = o as { geometry?: THREE.BufferGeometry; material?: THREE.Material | THREE.Material[] };
  m.geometry?.dispose();
  if (Array.isArray(m.material)) m.material.forEach((x) => x.dispose());
  else m.material?.dispose();
}

interface PunktProjektion {
  pos: THREE.Vector3;
  el: HTMLSpanElement | null;
}

function aktualisiereProjektionen(
  projektionen: readonly PunktProjektion[],
  camera: THREE.PerspectiveCamera,
  host: HTMLElement,
) {
  const w = host.clientWidth || 260;
  const h = host.clientHeight || 225;
  const PAD = 4;
  const GAP = 4;
  camera.updateMatrixWorld();

  const hudEl = host.querySelector<HTMLElement>(".cw-3d-hud-tip");
  const hudW = hudEl?.offsetWidth || 108;
  const hudH = hudEl?.offsetHeight || 20;
  const hudLeft = hudEl?.offsetWidth ? hudEl.offsetLeft : w - hudW - 8;
  const hudTop = hudEl?.offsetHeight ? hudEl.offsetTop : 6;
  const hud = { left: hudLeft, top: hudTop, right: hudLeft + hudW, bottom: hudTop + hudH };

  interface LabelBox {
    el: HTMLSpanElement;
    x: number;
    y: number;
    bw: number;
    bh: number;
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
  }

  const boxen: LabelBox[] = [];
  const v = new THREE.Vector3();
  for (const p of projektionen) {
    if (!p.el) continue;
    v.copy(p.pos).project(camera);
    if (v.z < -1 || v.z > 1) {
      p.el.style.opacity = "0";
      continue;
    }
    const bw = p.el.offsetWidth || Math.max(40, (p.el.textContent?.length ?? 4) * 6.8 + 12);
    const bh = p.el.offsetHeight || 18;
    const minX = Math.min(w * 0.5, bw * 0.5 + PAD);
    const maxX = Math.max(w * 0.5, w - bw * 0.5 - PAD);
    const minY = Math.min(h * 0.5, bh * 0.5 + PAD);
    const maxY = Math.max(h * 0.5, h - bh * 0.5 - PAD);
    const sx = Math.max(minX, Math.min(maxX, (v.x + 1) * 0.5 * w));
    const sy = Math.max(minY, Math.min(maxY, (-v.y + 1) * 0.5 * h));
    boxen.push({ el: p.el, x: sx, y: sy, bw, bh, minX, maxX, minY, maxY });
  }

  const weicheHudAus = (b: LabelBox) => {
    const l = b.x - b.bw * 0.5;
    const r = b.x + b.bw * 0.5;
    const t = b.y - b.bh * 0.5;
    const bt = b.y + b.bh * 0.5;
    if (r > hud.left - GAP && l < hud.right + GAP && bt > hud.top - GAP && t < hud.bottom + GAP) {
      const nachUnten = Math.min(b.maxY, hud.bottom + GAP + b.bh * 0.5);
      const nachLinks = hud.left - GAP - b.bw * 0.5;
      if (nachLinks >= b.minX && Math.abs(nachLinks - b.x) < Math.abs(nachUnten - b.y)) {
        b.x = nachLinks;
      } else {
        b.y = nachUnten;
      }
    }
  };

  for (let runde = 0; runde < 10; runde++) {
    for (const b of boxen) weicheHudAus(b);
    for (let i = 0; i < boxen.length; i++) {
      for (let j = i + 1; j < boxen.length; j++) {
        const a = boxen[i];
        const b = boxen[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const ox = (a.bw + b.bw) * 0.5 + GAP - Math.abs(dx);
        const oy = (a.bh + b.bh) * 0.5 + GAP - Math.abs(dy);
        if (ox > 0 && oy > 0) {
          if (oy <= ox) {
            const s = dy >= 0 ? 1 : -1;
            a.y = Math.max(a.minY, Math.min(a.maxY, a.y - s * oy * 0.5));
            b.y = Math.max(b.minY, Math.min(b.maxY, b.y + s * oy * 0.5));
          } else {
            const s = dx >= 0 ? 1 : -1;
            a.x = Math.max(a.minX, Math.min(a.maxX, a.x - s * ox * 0.5));
            b.x = Math.max(b.minX, Math.min(b.maxX, b.x + s * ox * 0.5));
          }
        }
      }
    }
    for (const b of boxen) weicheHudAus(b);
  }

  for (const b of boxen) {
    b.el.style.opacity = "1";
    b.el.style.left = `${b.x.toFixed(1)}px`;
    b.el.style.top = `${b.y.toFixed(1)}px`;
  }
}

/**
 * Real Three.js interactive 3D Bloch / Poincaré sphere with studio lighting, translucent shaded
 * glass shell, crisp equator/meridian rings, XYZ axes, glowing state vector + θ/φ arcs,
 * live-projected 3D axis labels, and smooth on-demand OrbitControls (0% idle CPU).
 */
export function EchteBloch3dBuehne({
  thetaDeg,
  phiDeg,
  modus,
}: {
  thetaDeg: number;
  phiDeg: number;
  modus: "bloch" | "poincare";
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const nordRef = useRef<HTMLSpanElement>(null);
  const suedRef = useRef<HTMLSpanElement>(null);
  const xRef = useRef<HTMLSpanElement>(null);
  const yRef = useRef<HTMLSpanElement>(null);
  const tipRef = useRef<HTMLSpanElement>(null);
  const tipPosRef = useRef<THREE.Vector3>(new THREE.Vector3(0.6, 0.6, 0.5));
  const [keinWebgl, setKeinWebgl] = useState(false);

  const szeneRef = useRef<{
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    controls: OrbitControls;
    vektorGruppe: THREE.Group;
    renderJetzt: () => void;
    farben: { accent: string; ok: string; due: string; muted: string; x1: string };
  } | null>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        preserveDrawingBuffer: true,
        powerPreference: "high-performance",
      });
      if (renderer.getContext?.()?.isContextLost?.()) {
        renderer.dispose();
        setKeinWebgl(true);
        return;
      }
    } catch {
      setKeinWebgl(true);
      return;
    }

    const w = Math.max(220, host.clientWidth || 260);
    const h = Math.max(200, host.clientHeight || 225);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(w, h, false);
    renderer.domElement.className = "cw-3d-canvas";
    host.appendChild(renderer.domElement);

    const accent = leseFarbe(host, "--accent", "#d4a853");
    const ok = leseFarbe(host, "--ok", "#3f9f6f");
    const due = leseFarbe(host, "--due", "#e09f3e");
    const rule = leseFarbe(host, "--rule-stark", "#6b7280");
    const muted = leseFarbe(host, "--muted", "#8b929e");
    const x1 = leseFarbe(host, "--x1", "#4b83d8");

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(35, w / h, 0.1, 40);
    camera.position.set(2.65, 1.75, 2.9);
    camera.lookAt(0, 0, 0);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = false;
    controls.enablePan = false;
    controls.minDistance = 2.4;
    controls.maxDistance = 6.2;

    scene.add(new THREE.AmbientLight(0xffffff, 0.92));
    const keyLight = new THREE.DirectionalLight(0xffffff, 1.25);
    keyLight.position.set(3.5, 4.5, 3.2);
    scene.add(keyLight);
    const fillLight = new THREE.DirectionalLight(new THREE.Color(x1), 0.45);
    fillLight.position.set(-3, 1.2, 2.5);
    scene.add(fillLight);
    const rimLight = new THREE.DirectionalLight(new THREE.Color(accent), 0.55);
    rimLight.position.set(-3, -2.5, -3);
    scene.add(rimLight);

    const kugelGeo = new THREE.SphereGeometry(1, 44, 30);
    const kugelMat = new THREE.MeshPhongMaterial({
      color: new THREE.Color(x1),
      transparent: true,
      opacity: 0.16,
      shininess: 85,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    scene.add(new THREE.Mesh(kugelGeo, kugelMat));

    const kreis = (rotX: number, rotY: number, col: string, opacity: number, radiusTube = 0.009) => {
      const geo = new THREE.TorusGeometry(1, radiusTube, 10, 72);
      const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(col), transparent: true, opacity });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.rotation.set(rotX, rotY, 0);
      return mesh;
    };
    scene.add(kreis(Math.PI / 2, 0, rule, 0.72, 0.01));
    scene.add(kreis(0, 0, rule, 0.36));
    scene.add(kreis(0, Math.PI / 2, rule, 0.36));

    const discGeo = new THREE.CircleGeometry(1, 48);
    const discMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(accent),
      transparent: true,
      opacity: 0.08,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const disc = new THREE.Mesh(discGeo, discMat);
    disc.rotation.x = -Math.PI / 2;
    scene.add(disc);

    const achse = (dir: THREE.Vector3, col: string) => {
      const pts = [dir.clone().multiplyScalar(-1.14), dir.clone().multiplyScalar(1.22)];
      const geo = new THREE.BufferGeometry().setFromPoints(pts);
      const mat = new THREE.LineBasicMaterial({ color: new THREE.Color(col), transparent: true, opacity: 0.65 });
      scene.add(new THREE.Line(geo, mat));
      scene.add(dreiPfeil(dir, dir.clone().multiplyScalar(1.08), 0.22, col, 0.15, 0.07));
    };
    achse(new THREE.Vector3(0, 1, 0), ok);
    achse(new THREE.Vector3(0, 0, 1), x1);
    achse(new THREE.Vector3(1, 0, 0), muted);

    const polGeo = new THREE.SphereGeometry(0.044, 16, 16);
    const polNord = new THREE.Mesh(polGeo, new THREE.MeshBasicMaterial({ color: new THREE.Color(ok) }));
    polNord.position.set(0, 1, 0);
    scene.add(polNord);
    const polSued = new THREE.Mesh(polGeo, new THREE.MeshBasicMaterial({ color: new THREE.Color(muted) }));
    polSued.position.set(0, -1, 0);
    scene.add(polSued);

    const vektorGruppe = new THREE.Group();
    scene.add(vektorGruppe);

    const renderJetzt = () => {
      renderer.render(scene, camera);
      aktualisiereProjektionen(
        [
          { pos: new THREE.Vector3(0, 1.3, 0), el: nordRef.current },
          { pos: new THREE.Vector3(0, -1.26, 0), el: suedRef.current },
          { pos: new THREE.Vector3(0, -0.06, 1.28), el: xRef.current },
          { pos: new THREE.Vector3(1.28, -0.06, 0), el: yRef.current },
          { pos: tipPosRef.current, el: tipRef.current },
        ],
        camera,
        host,
      );
    };
    controls.addEventListener("change", renderJetzt);

    const ro =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => {
            const nw = Math.max(200, host.clientWidth || 260);
            const nh = Math.max(190, host.clientHeight || 225);
            camera.aspect = nw / nh;
            camera.updateProjectionMatrix();
            renderer.setSize(nw, nh, false);
            renderJetzt();
          })
        : null;
    ro?.observe(host);

    szeneRef.current = {
      renderer,
      scene,
      camera,
      controls,
      vektorGruppe,
      renderJetzt,
      farben: { accent, ok, due, muted, x1 },
    };

    return () => {
      ro?.disconnect();
      controls.removeEventListener("change", renderJetzt);
      controls.dispose();
      scene.traverse(disposeObjekt);
      renderer.forceContextLoss?.();
      renderer.dispose();
      renderer.domElement.remove();
      szeneRef.current = null;
    };
  }, []);

  useEffect(() => {
    const s = szeneRef.current;
    if (!s) return;
    while (s.vektorGruppe.children.length > 0) {
      disposeObjekt(s.vektorGruppe.children.pop()!);
    }

    const th = (thetaDeg * Math.PI) / 180;
    const ph = (phiDeg * Math.PI) / 180;
    const px = Math.sin(th) * Math.cos(ph);
    const py = Math.sin(th) * Math.sin(ph);
    const pz = Math.cos(th);
    const tip = new THREE.Vector3(py, pz, px);
    const eq = new THREE.Vector3(py, 0, px);
    tipPosRef.current.copy(tip).multiplyScalar(1.16);

    const arrowCol = modus === "bloch" ? s.farben.accent : s.farben.ok;
    s.vektorGruppe.add(
      dreiPfeil(
        tip.lengthSq() > 1e-6 ? tip : new THREE.Vector3(0, 1, 0),
        new THREE.Vector3(0, 0, 0),
        0.99,
        arrowCol,
        0.2,
        0.1,
      ),
    );

    const tipMesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.065, 16, 16),
      new THREE.MeshStandardMaterial({
        color: new THREE.Color(arrowCol),
        emissive: new THREE.Color(arrowCol),
        emissiveIntensity: 0.45,
      }),
    );
    tipMesh.position.copy(tip);
    s.vektorGruppe.add(tipMesh);

    const dropGeo = new THREE.BufferGeometry().setFromPoints([tip, eq, new THREE.Vector3(0, 0, 0)]);
    const dropMat = new THREE.LineBasicMaterial({ color: new THREE.Color(s.farben.due), transparent: true, opacity: 0.85 });
    s.vektorGruppe.add(new THREE.Line(dropGeo, dropMat));

    if (th > 0.05) {
      const bogenPts: THREE.Vector3[] = [];
      for (let i = 0; i <= 20; i++) {
        const a = (i / 20) * th;
        bogenPts.push(new THREE.Vector3(0.42 * Math.sin(a) * Math.sin(ph), 0.42 * Math.cos(a), 0.42 * Math.sin(a) * Math.cos(ph)));
      }
      s.vektorGruppe.add(
        new THREE.Line(
          new THREE.BufferGeometry().setFromPoints(bogenPts),
          new THREE.LineBasicMaterial({ color: new THREE.Color(s.farben.due) }),
        ),
      );
    }

    if (ph > 0.05 && Math.sin(th) > 0.08) {
      const phiPts: THREE.Vector3[] = [];
      for (let i = 0; i <= 20; i++) {
        const a = (i / 20) * ph;
        phiPts.push(new THREE.Vector3(0.42 * Math.sin(a), 0, 0.42 * Math.cos(a)));
      }
      s.vektorGruppe.add(
        new THREE.Line(
          new THREE.BufferGeometry().setFromPoints(phiPts),
          new THREE.LineBasicMaterial({ color: new THREE.Color(s.farben.x1) }),
        ),
      );
    }

    s.renderJetzt();
  }, [thetaDeg, phiDeg, modus]);

  if (keinWebgl) {
    const cx = 130;
    const cy = 114;
    const R = 70;
    const th = (thetaDeg * Math.PI) / 180;
    const ph = (phiDeg * Math.PI) / 180;
    const proj = (x: number, y: number, z: number) => ({
      sx: cx + R * (y * 0.92 - x * 0.42),
      sy: cy - R * (z * 0.95 - x * 0.28 - y * 0.14),
    });
    const tip3 = { x: Math.sin(th) * Math.cos(ph), y: Math.sin(th) * Math.sin(ph), z: Math.cos(th) };
    const tip = proj(tip3.x, tip3.y, tip3.z);
    const eq = proj(tip3.x, tip3.y, 0);
    const pZ = proj(0, 0, 1.15);
    const pZm = proj(0, 0, -1.12);
    const pX = proj(1.15, 0, 0);
    const pY = proj(0, 1.15, 0);
    const arrowCol = modus === "bloch" ? "var(--accent)" : "var(--ok)";
    return (
      <div
        className="cw-3d-buehne"
        aria-label={`2D-Projektion der ${modus === "bloch" ? "Bloch" : "Poincaré"}-Kugel`}
      >
        <svg className="cw-3d-canvas" viewBox="0 0 260 225" role="img">
          <circle cx={cx} cy={cy} r={R} fill="color-mix(in srgb, var(--x1) 10%, var(--sheet))" stroke="var(--rule-stark)" strokeWidth="1.2" />
          <ellipse cx={cx} cy={cy} rx={R} ry={R * 0.3} fill="none" stroke="var(--rule-stark)" strokeWidth="1" strokeDasharray="4 3" />
          <line x1={pZm.sx} y1={pZm.sy} x2={pZ.sx} y2={pZ.sy} stroke="var(--ok)" strokeWidth="1.3" />
          <line x1={cx} y1={cy} x2={pX.sx} y2={pX.sy} stroke="var(--x1)" strokeWidth="1.3" />
          <line x1={cx} y1={cy} x2={pY.sx} y2={pY.sy} stroke="var(--muted)" strokeWidth="1.3" />
          <line x1={cx} y1={cy} x2={eq.sx} y2={eq.sy} stroke="var(--due)" strokeWidth="1.2" strokeDasharray="3 2" />
          <line x1={eq.sx} y1={eq.sy} x2={tip.sx} y2={tip.sy} stroke="var(--due)" strokeWidth="1.2" strokeDasharray="3 2" />
          <line x1={cx} y1={cy} x2={tip.sx} y2={tip.sy} stroke={arrowCol} strokeWidth="2.6" />
          <circle cx={tip.sx} cy={tip.sy} r="4.5" fill={arrowCol} />
          <text x={pZ.sx + 6} y={pZ.sy + 4} fontSize="10" fontWeight="600" fill="var(--ok)">{modus === "bloch" ? "|0⟩ (+z)" : "R (+S₃)"}</text>
          <text x={pZm.sx + 6} y={pZm.sy + 4} fontSize="9.5" fill="var(--muted)">{modus === "bloch" ? "|1⟩ (−z)" : "L (−S₃)"}</text>
          <text x={pX.sx - 6} y={pX.sy + 12} textAnchor="end" fontSize="9.5" fill="var(--x1)">{modus === "bloch" ? "|+⟩ (x)" : "H (+S₁)"}</text>
          <text x={pY.sx + 4} y={pY.sy + 4} fontSize="9.5" fill="var(--muted)">{modus === "bloch" ? "|+i⟩ (y)" : "D (+S₂)"}</text>
          <text x={Math.min(242, Math.max(18, tip.sx + 8))} y={Math.max(16, tip.sy - 6)} fontSize="10.5" fontWeight="700" fill={arrowCol}>
            {modus === "bloch" ? "|ψ⟩" : "S⃗"}
          </text>
        </svg>
        <span className="cw-3d-hud-tip">2D-Projektion</span>
      </div>
    );
  }

  return (
    <div
      ref={hostRef}
      className="cw-3d-buehne"
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      aria-label={`Interaktive 3D-${modus === "bloch" ? "Bloch" : "Poincaré"}-Kugel (per Maus drehbar)`}
    >
      <div className="cw-3d-label-layer" aria-hidden="true">
        <span ref={nordRef} className="cw-3d-proj-tag ton-ok">{modus === "bloch" ? "|0⟩ (+z)" : "R (+S₃)"}</span>
        <span ref={suedRef} className="cw-3d-proj-tag">{modus === "bloch" ? "|1⟩ (−z)" : "L (−S₃)"}</span>
        <span ref={xRef} className="cw-3d-proj-tag ton-x1">{modus === "bloch" ? "|+⟩ (x)" : "H (+S₁)"}</span>
        <span ref={yRef} className="cw-3d-proj-tag">{modus === "bloch" ? "|+i⟩ (y)" : "D (+S₂)"}</span>
        <span ref={tipRef} className="cw-3d-proj-tag ton-accent">{modus === "bloch" ? "|ψ⟩" : "S⃗"}</span>
      </div>
      <span className="cw-3d-hud-tip">3D drehen · Zoom</span>
    </div>
  );
}

/**
 * Real Three.js 3D Gauß cylinder around a charged wire with radial electric field vectors E(r),
 * translucent end caps, mantle/lid normal vectors dA, radius line r, and live projected 3D labels.
 */
export function EchteGauss3dBuehne({ radius, laenge }: { radius: number; laenge: number }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const drahtRef = useRef<HTMLSpanElement>(null);
  const eRef = useRef<HTMLSpanElement>(null);
  const deckelRef = useRef<HTMLSpanElement>(null);
  const mantelRef = useRef<HTMLSpanElement>(null);
  const rLabelRef = useRef<HTMLSpanElement>(null);
  const dynAnkerRef = useRef<{
    ePos: THREE.Vector3;
    deckelPos: THREE.Vector3;
    mantelPos: THREE.Vector3;
    rPos: THREE.Vector3;
  }>({
    ePos: new THREE.Vector3(1.2, 0.4, 0),
    deckelPos: new THREE.Vector3(0.4, 1.3, 0),
    mantelPos: new THREE.Vector3(1.2, 0, 0),
    rPos: new THREE.Vector3(0.5, 0, 0.5),
  });
  const [keinWebgl, setKeinWebgl] = useState(false);

  const szeneRef = useRef<{
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    controls: OrbitControls;
    dynGruppe: THREE.Group;
    renderJetzt: () => void;
    farben: { accent: string; ok: string; due: string; bad: string; x1: string };
  } | null>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        preserveDrawingBuffer: true,
        powerPreference: "high-performance",
      });
      if (renderer.getContext?.()?.isContextLost?.()) {
        renderer.dispose();
        setKeinWebgl(true);
        return;
      }
    } catch {
      setKeinWebgl(true);
      return;
    }

    const w = Math.max(220, host.clientWidth || 260);
    const h = Math.max(200, host.clientHeight || 225);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(w, h, false);
    renderer.domElement.className = "cw-3d-canvas";
    host.appendChild(renderer.domElement);

    const accent = leseFarbe(host, "--accent", "#d4a853");
    const ok = leseFarbe(host, "--ok", "#3f9f6f");
    const due = leseFarbe(host, "--due", "#e09f3e");
    const bad = leseFarbe(host, "--bad", "#d64545");
    const x1 = leseFarbe(host, "--x1", "#4b83d8");

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(35, w / h, 0.1, 40);
    camera.position.set(3.5, 2.3, 3.75);
    camera.lookAt(0, 0, 0);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = false;
    controls.enablePan = false;
    controls.minDistance = 2.8;
    controls.maxDistance = 7.6;

    scene.add(new THREE.AmbientLight(0xffffff, 0.95));
    const key = new THREE.DirectionalLight(0xffffff, 1.2);
    key.position.set(4, 5, 3);
    scene.add(key);
    const fill = new THREE.DirectionalLight(new THREE.Color(x1), 0.45);
    fill.position.set(-3, 2, -2);
    scene.add(fill);

    const draht = new THREE.Mesh(
      new THREE.CylinderGeometry(0.052, 0.052, 3.2, 16),
      new THREE.MeshStandardMaterial({
        color: new THREE.Color(bad),
        emissive: new THREE.Color(bad),
        emissiveIntensity: 0.35,
      }),
    );
    scene.add(draht);

    const dynGruppe = new THREE.Group();
    scene.add(dynGruppe);

    const renderJetzt = () => {
      renderer.render(scene, camera);
      const a = dynAnkerRef.current;
      aktualisiereProjektionen(
        [
          { pos: new THREE.Vector3(0, 1.48, 0), el: drahtRef.current },
          { pos: a.ePos, el: eRef.current },
          { pos: a.deckelPos, el: deckelRef.current },
          { pos: a.mantelPos, el: mantelRef.current },
          { pos: a.rPos, el: rLabelRef.current },
        ],
        camera,
        host,
      );
    };
    controls.addEventListener("change", renderJetzt);

    const ro =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => {
            const nw = Math.max(200, host.clientWidth || 260);
            const nh = Math.max(190, host.clientHeight || 225);
            camera.aspect = nw / nh;
            camera.updateProjectionMatrix();
            renderer.setSize(nw, nh, false);
            renderJetzt();
          })
        : null;
    ro?.observe(host);

    szeneRef.current = {
      renderer,
      scene,
      camera,
      controls,
      dynGruppe,
      renderJetzt,
      farben: { accent, ok, due, bad, x1 },
    };

    return () => {
      ro?.disconnect();
      controls.removeEventListener("change", renderJetzt);
      controls.dispose();
      scene.traverse(disposeObjekt);
      renderer.forceContextLoss?.();
      renderer.dispose();
      renderer.domElement.remove();
      szeneRef.current = null;
    };
  }, []);

  useEffect(() => {
    const s = szeneRef.current;
    if (!s) return;
    while (s.dynGruppe.children.length > 0) {
      disposeObjekt(s.dynGruppe.children.pop()!);
    }

    const rVis = 0.42 + radius * 0.36;
    const hVis = 0.72 + laenge * 0.5;

    // Open translucent cylinder mantle
    const zylGeo = new THREE.CylinderGeometry(rVis, rVis, hVis, 40, 1, true);
    const zylMat = new THREE.MeshPhongMaterial({
      color: new THREE.Color(s.farben.accent),
      transparent: true,
      opacity: 0.2,
      shininess: 70,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    s.dynGruppe.add(new THREE.Mesh(zylGeo, zylMat));

    // Distinct translucent top & bottom lids (0 flux!)
    for (const yPos of [hVis / 2, -hVis / 2]) {
      const deckel = new THREE.Mesh(
        new THREE.CircleGeometry(rVis, 40),
        new THREE.MeshBasicMaterial({
          color: new THREE.Color(s.farben.x1),
          transparent: true,
          opacity: 0.14,
          side: THREE.DoubleSide,
          depthWrite: false,
        }),
      );
      deckel.rotation.x = -Math.PI / 2;
      deckel.position.y = yPos;
      s.dynGruppe.add(deckel);

      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(rVis, 0.013, 10, 48),
        new THREE.MeshBasicMaterial({ color: new THREE.Color(s.farben.accent) }),
      );
      ring.rotation.x = Math.PI / 2;
      ring.position.y = yPos;
      s.dynGruppe.add(ring);
    }

    // Radius line r on bottom cap
    const rPts = [new THREE.Vector3(0, -hVis / 2, 0), new THREE.Vector3(0, -hVis / 2, rVis)];
    s.dynGruppe.add(
      new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(rPts),
        new THREE.LineBasicMaterial({ color: new THREE.Color(s.farben.x1) }),
      ),
    );

    // Radial E-field arrows (length scales inversely with r)
    const pfeilLen = Math.max(0.32, Math.min(0.86, 0.72 / Math.max(0.5, radius)));
    for (const yPos of [-hVis * 0.28, hVis * 0.28]) {
      for (let i = 0; i < 6; i++) {
        const w = (i / 6) * Math.PI * 2;
        const dir = new THREE.Vector3(Math.cos(w), 0, Math.sin(w));
        const orig = new THREE.Vector3(Math.cos(w) * rVis, yPos, Math.sin(w) * rVis);
        s.dynGruppe.add(dreiPfeil(dir, orig, pfeilLen, s.farben.due, 0.16, 0.08));
      }
    }

    // Normal vector on lid (perpendicular to E -> Φ = 0), offset left on the lid to stay clear of the wire label
    s.dynGruppe.add(
      dreiPfeil(new THREE.Vector3(0, 1, 0), new THREE.Vector3(-rVis * 0.55, hVis / 2, rVis * 0.28), 0.5, s.farben.ok, 0.15, 0.07),
    );
    // Normal vector on mantle (parallel to E -> full flux)
    s.dynGruppe.add(
      dreiPfeil(new THREE.Vector3(1, 0, 0), new THREE.Vector3(rVis, 0, 0), 0.56, s.farben.ok, 0.15, 0.08),
    );

    dynAnkerRef.current = {
      ePos: new THREE.Vector3(Math.cos(Math.PI / 3) * (rVis + pfeilLen + 0.14), hVis * 0.28, Math.sin(Math.PI / 3) * (rVis + pfeilLen + 0.14)),
      deckelPos: new THREE.Vector3(-rVis * 0.55, hVis / 2 + 0.56, rVis * 0.28),
      mantelPos: new THREE.Vector3(rVis + 0.65, 0, 0),
      rPos: new THREE.Vector3(0, -hVis / 2 - 0.12, rVis * 0.55),
    };

    s.renderJetzt();
  }, [radius, laenge]);

  if (keinWebgl) {
    const cx = 130;
    const cy = 116;
    const rx = Math.round(28 + radius * 24);
    const ry = Math.round(rx * 0.3);
    const hh = Math.round(36 + laenge * 22);
    const eLen = Math.round(Math.max(20, Math.min(44, 38 / Math.max(0.5, radius))));
    return (
      <div className="cw-3d-buehne" aria-label="2D-Projektion des Gauß-Zylinders">
        <svg className="cw-3d-canvas" viewBox="0 0 260 225" role="img">
          <rect x={cx - rx} y={cy - hh} width={rx * 2} height={hh * 2} fill="color-mix(in srgb, var(--accent) 14%, transparent)" stroke="none" />
          <line x1={cx - rx} y1={cy - hh} x2={cx - rx} y2={cy + hh} stroke="var(--accent)" strokeWidth="1.5" />
          <line x1={cx + rx} y1={cy - hh} x2={cx + rx} y2={cy + hh} stroke="var(--accent)" strokeWidth="1.5" />
          <ellipse cx={cx} cy={cy - hh} rx={rx} ry={ry} fill="color-mix(in srgb, var(--x1) 14%, transparent)" stroke="var(--accent)" strokeWidth="1.4" />
          <ellipse cx={cx} cy={cy + hh} rx={rx} ry={ry} fill="color-mix(in srgb, var(--x1) 12%, transparent)" stroke="var(--accent)" strokeWidth="1.4" />
          <line x1={cx} y1={18} x2={cx} y2={208} stroke="var(--bad)" strokeWidth="3.2" />
          <line x1={cx} y1={cy + hh} x2={cx + rx} y2={cy + hh} stroke="var(--x1)" strokeWidth="1.5" />
          <line x1={cx + rx} y1={cy - 18} x2={cx + rx + eLen} y2={cy - 18} stroke="var(--due)" strokeWidth="2.2" />
          <line x1={cx - rx} y1={cy - 18} x2={cx - rx - eLen} y2={cy - 18} stroke="var(--due)" strokeWidth="2.2" />
          <line x1={cx + rx} y1={cy + 18} x2={cx + rx + eLen} y2={cy + 18} stroke="var(--due)" strokeWidth="2.2" />
          <line x1={cx - rx} y1={cy + 18} x2={cx - rx - eLen} y2={cy + 18} stroke="var(--due)" strokeWidth="2.2" />
          <line x1={cx - rx * 0.45} y1={cy - hh} x2={cx - rx * 0.45} y2={cy - hh - 28} stroke="var(--ok)" strokeWidth="2" />
          <line x1={cx + rx} y1={cy} x2={cx + rx + 26} y2={cy} stroke="var(--ok)" strokeWidth="2" />
          <text x={cx + 6} y={28} fontSize="10" fontWeight="600" fill="var(--bad)">+λ Draht</text>
          <text x={Math.min(246, cx + rx + eLen + 3)} y={cy - 14} fontSize="9.5" fontWeight="600" fill="var(--due)">E⃗(r)</text>
          <text x={cx - rx * 0.45 - 6} y={cy - hh - 30} textAnchor="end" fontSize="9" fontWeight="600" fill="var(--ok)">dA⃗_Deckel (⊥)</text>
          <text x={Math.min(252, cx + rx + 28)} y={cy + 4} fontSize="9" fontWeight="600" fill="var(--ok)">dA⃗ (∥)</text>
          <text x={cx + rx * 0.5} y={cy + hh + 14} textAnchor="middle" fontSize="9.5" fill="var(--x1)">r = {radius.toFixed(1)}</text>
        </svg>
        <span className="cw-3d-hud-tip">2D-Projektion</span>
      </div>
    );
  }

  return (
    <div
      ref={hostRef}
      className="cw-3d-buehne"
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      aria-label="Interaktiver 3D Gauß-Zylinder (per Maus drehbar)"
    >
      <div className="cw-3d-label-layer" aria-hidden="true">
        <span ref={drahtRef} className="cw-3d-proj-tag ton-bad">+λ Draht</span>
        <span ref={eRef} className="cw-3d-proj-tag ton-due">E⃗(r)</span>
        <span ref={deckelRef} className="cw-3d-proj-tag ton-ok">dA⃗_Deckel (⊥)</span>
        <span ref={mantelRef} className="cw-3d-proj-tag ton-ok">dA⃗_Mantel (∥)</span>
        <span ref={rLabelRef} className="cw-3d-proj-tag ton-x1">r = {radius.toFixed(1)}</span>
      </div>
      <span className="cw-3d-hud-tip">3D drehen · Zoom</span>
    </div>
  );
}
