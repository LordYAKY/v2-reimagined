import * as THREE from 'three';
import { buildGlyph, computeNameLayout, ROW_Y, type BuiltGlyph } from './font';
import {
  createBackdropMaterial,
  createDust,
  createLetterMaterial,
  createTrailMaterial,
  createWrappingSeaMaterial,
  type GlyphUniforms,
  type SharedUniforms,
} from './shaders';
import { LetterTrails } from './trails';
import { PromoUI, type Rect } from './ui';

/**
 * Yaki Fuyumi — promo loop for the Contra featured slot.
 * 12 s seamless loop. Direct hardware MSAA rendering (no post-blit flicker).
 * An artistic wave-sea wraps around the floating 3D name in the center, while
 * a cursor walks through six letters with a live React prop tag locked to each.
 */

const LOOP = 12.0;
const OMEGA = (Math.PI * 2) / LOOP;
const PICKS = [1, 8, 2, 5, 0, 4]; // A, M, K, U, Y, F
const SEG = LOOP / PICKS.length;
const CLICK_AT = 0.8;
const ROLE = 'WEBGL & 3D CREATIVE DEVELOPER';

const canvas = document.getElementById('promo-canvas') as HTMLCanvasElement;
const uiCanvas = document.getElementById('ui-canvas') as HTMLCanvasElement;
const recDot = document.getElementById('rec-dot') as HTMLDivElement;
const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---------------------------------------------------------------------------
// Native Hardware MSAA Renderer (crisp edges, zero half-float composer flicker)
// ---------------------------------------------------------------------------
const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  powerPreference: 'high-performance',
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
scene.background = new THREE.Color('#141519');

const camera = new THREE.PerspectiveCamera(
  34,
  window.innerWidth / window.innerHeight,
  0.1,
  240
);

// ---------------------------------------------------------------------------
// Soft studio environment
// ---------------------------------------------------------------------------
function buildEnvironment(): THREE.Texture {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const env = new THREE.Scene();
  env.background = new THREE.Color('#141519');
  const g = new THREE.PlaneGeometry(1, 1);
  const panel = (
    c: string,
    i: number,
    p: [number, number, number],
    r: [number, number, number],
    s: [number, number, number]
  ) => {
    const m = new THREE.Mesh(
      g,
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(c).multiplyScalar(i),
        side: THREE.DoubleSide,
      })
    );
    m.position.set(...p);
    m.rotation.set(...r);
    m.scale.set(...s);
    env.add(m);
  };
  panel('#fff8f2', 3.4, [0, 12, 6], [Math.PI / 2.3, 0, 0], [26, 6, 1]);
  panel('#ffe6da', 1.7, [-15, 2, 5], [0, Math.PI / 2.4, 0], [14, 8, 1]);
  panel('#e4e8f0', 1.5, [15, 2, 5], [0, -Math.PI / 2.4, 0], [14, 8, 1]);
  panel('#ffffff', 1.2, [0, 3, -14], [0, 0, 0], [20, 4, 1]);
  const tex = pmrem.fromScene(env, 0.06).texture;
  g.dispose();
  pmrem.dispose();
  return tex;
}
const envMap = buildEnvironment();

const hemi = new THREE.HemisphereLight('#fff4ec', '#1a1a1f', 0.55);
scene.add(hemi);
const key = new THREE.DirectionalLight('#fff6ef', 2.1);
key.position.set(5, 9, 12);
scene.add(key);
const fill = new THREE.DirectionalLight('#d6dcff', 0.55);
fill.position.set(-10, 2, 6);
scene.add(fill);
const warmKick = new THREE.PointLight('#ff7a55', 10, 18, 1.8);
scene.add(warmKick);

// ---------------------------------------------------------------------------
// Shared uniforms
// ---------------------------------------------------------------------------
const shared: SharedUniforms = {
  uTime: { value: 0 },
  uPhase: { value: 0 },
  uViewportH: { value: renderer.getDrawingBufferSize(new THREE.Vector2()).y },
  uPixelRatio: { value: Math.min(window.devicePixelRatio, 2) },
};

// ---------------------------------------------------------------------------
// Backdrop + Artistic Wrapping Wave-Sea + Sparse Dust
// ---------------------------------------------------------------------------
scene.add(new THREE.Mesh(new THREE.SphereGeometry(120, 40, 24), createBackdropMaterial()));

// Curved sculptural wave-sea sitting behind and wrapping cleanly around the center text
const seaGeo = new THREE.PlaneGeometry(54, 34, 180, 120);
const sea = new THREE.Mesh(seaGeo, createWrappingSeaMaterial(shared));
sea.position.set(0, 0.1, -4.6);
scene.add(sea);

const dust = createDust(shared);
scene.add(dust);

// ---------------------------------------------------------------------------
// Lockup: YAKI / FUYUMI + role line
// ---------------------------------------------------------------------------
interface Letter {
  char: string;
  row: number;
  col: number;
  index: number;
  base: THREE.Vector3;
  group: THREE.Group;
  glyph: BuiltGlyph;
  uniforms: GlyphUniforms;
  trails: LetterTrails;
  focus: number;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  rot: THREE.Vector3;
  rotVel: THREE.Vector3;
}

const lockup = new THREE.Group();
scene.add(lockup);

const { items, rowWidths } = computeNameLayout();
const glyphCache = new Map<string, BuiltGlyph>();
const trailMaterial = createTrailMaterial(shared);
const letters: Letter[] = [];

for (const it of items) {
  let glyph = glyphCache.get(it.char);
  if (!glyph) {
    glyph = buildGlyph(it.char);
    glyphCache.set(it.char, glyph);
  }
  const uniforms: GlyphUniforms = {
    uTwist: { value: 0 },
    uBend: { value: 0 },
    uFocus: { value: 0 },
  };
  const group = new THREE.Group();
  group.position.set(it.x, it.y, 0);
  group.add(
    new THREE.Mesh(glyph.geometry, createLetterMaterial(uniforms, envMap, glyph.frontZ))
  );

  const trails = new LetterTrails(glyph.contours, glyph.frontZ, trailMaterial, it.index + 1);
  group.add(trails.points);
  lockup.add(group);

  letters.push({
    char: it.char,
    row: it.row,
    col: it.col,
    index: it.index,
    base: new THREE.Vector3(it.x, it.y, 0),
    group,
    glyph,
    uniforms,
    trails,
    focus: 0,
    pos: new THREE.Vector3(),
    vel: new THREE.Vector3(),
    rot: new THREE.Vector3(),
    rotVel: new THREE.Vector3(),
  });
}

// Role line: justified to the exact width of FUYUMI as an integrated third row
const roleWidth = rowWidths[1];
const roleCanvas = document.createElement('canvas');
roleCanvas.width = 4096;
roleCanvas.height = 192;
const roleTex = new THREE.CanvasTexture(roleCanvas);
roleTex.colorSpace = THREE.SRGBColorSpace;
roleTex.anisotropy = renderer.capabilities.getMaxAnisotropy();
const roleMesh = new THREE.Mesh(
  new THREE.PlaneGeometry(roleWidth, roleWidth * (roleCanvas.height / roleCanvas.width)),
  new THREE.MeshBasicMaterial({
    map: roleTex,
    transparent: true,
    toneMapped: false,
    depthWrite: false,
  })
);
roleMesh.position.set(0, ROW_Y[1] - 2.15, 0.95);
lockup.add(roleMesh);

function drawRole() {
  const c = roleCanvas.getContext('2d')!;
  c.clearRect(0, 0, roleCanvas.width, roleCanvas.height);
  c.font = `500 96px Inter, -apple-system, sans-serif`;
  c.textBaseline = 'middle';
  c.fillStyle = 'rgba(236, 231, 224, 0.82)';
  const chars = ROLE.split('');
  const widths = chars.map((ch) => c.measureText(ch).width);
  const natural = widths.reduce((a, b) => a + b, 0);
  const tracking = (roleCanvas.width - 8 - natural) / (chars.length - 1);
  let x = 4;
  chars.forEach((ch, i) => {
    if (ch === '&') c.fillStyle = '#ff5a36';
    c.fillText(ch, x, roleCanvas.height / 2);
    c.fillStyle = 'rgba(236, 231, 224, 0.82)';
    x += widths[i] + tracking;
  });
  roleTex.needsUpdate = true;
}
drawRole();

// ---------------------------------------------------------------------------
// UI layer (selection outline + inline React prop tag + cursor only)
// ---------------------------------------------------------------------------
const ui = new PromoUI(uiCanvas);

Promise.all([
  document.fonts.load('500 96px Inter'),
  document.fonts.load('400 12px "JetBrains Mono"'),
])
  .then(drawRole)
  .catch(() => {});

// ---------------------------------------------------------------------------
// Pointer parallax (optional, subtle)
// ---------------------------------------------------------------------------
const pTarget = new THREE.Vector2();
const pSmooth = new THREE.Vector2();
let hideTimer = 0;
window.addEventListener('pointermove', (e) => {
  pTarget.set(
    (e.clientX / window.innerWidth) * 2 - 1,
    -((e.clientY / window.innerHeight) * 2 - 1)
  );
  document.body.classList.add('has-pointer');
  window.clearTimeout(hideTimer);
  hideTimer = window.setTimeout(() => {
    document.body.classList.remove('has-pointer');
    pTarget.set(0, 0);
  }, 2000);
});

// ---------------------------------------------------------------------------
// Recorder (Shift+R): composites WebGL + UI into one 12 s clip
// ---------------------------------------------------------------------------
let recorder: MediaRecorder | null = null;
let recordStop = -1;
let capCanvas: HTMLCanvasElement | null = null;
let capCtx: CanvasRenderingContext2D | null = null;

function startRecording() {
  if (recorder && recorder.state === 'recording') return;
  capCanvas = document.createElement('canvas');
  capCanvas.width = canvas.width;
  capCanvas.height = canvas.height;
  capCtx = capCanvas.getContext('2d');

  const types = [
    'video/mp4;codecs=avc1.640028',
    'video/mp4',
    'video/webm;codecs=vp9',
    'video/webm',
  ];
  const mimeType = types.find((t) => MediaRecorder.isTypeSupported(t)) ?? '';
  const chunks: Blob[] = [];
  recorder = new MediaRecorder(capCanvas.captureStream(60), {
    ...(mimeType ? { mimeType } : {}),
    videoBitsPerSecond: 24_000_000,
  });
  recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  recorder.onstop = () => {
    recDot.classList.remove('is-recording');
    const blob = new Blob(chunks, { type: mimeType || 'video/webm' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `yaki-fuyumi-contra.${mimeType.includes('mp4') ? 'mp4' : 'webm'}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    capCanvas = null;
    capCtx = null;
  };
  resetTimeline();
  paused = false;
  recordStop = LOOP;
  recDot.classList.add('is-recording');
  recorder.start();
}

// ---------------------------------------------------------------------------
// Keys: Space pause · R restart · Shift+R record · F fullscreen
// ---------------------------------------------------------------------------
let simTime = 0;
let paused = false;

function resetTimeline() {
  simTime = 0;
  for (const l of letters) {
    l.pos.set(0, 0, 0);
    l.vel.set(0, 0, 0);
    l.rot.set(0, 0, 0);
    l.rotVel.set(0, 0, 0);
  }
}

window.addEventListener('keydown', (e) => {
  if (e.code === 'Space') {
    e.preventDefault();
    paused = !paused;
  } else if (e.code === 'KeyR' && e.shiftKey) {
    e.preventDefault();
    startRecording();
  } else if (e.code === 'KeyR') {
    resetTimeline();
  } else if (e.code === 'KeyF') {
    if (!document.fullscreenElement)
      document.documentElement.requestFullscreen?.().catch(() => {});
    else document.exitFullscreen?.().catch(() => {});
  }
});

// ---------------------------------------------------------------------------
// Framing
// ---------------------------------------------------------------------------
function baseDistance() {
  const aspect = window.innerWidth / Math.max(1, window.innerHeight);
  return aspect < 1.5 ? 22.8 * (1.5 / Math.max(0.7, aspect)) : 22.8;
}
let camDist = baseDistance();

window.addEventListener('resize', () => {
  const w = window.innerWidth;
  const h = window.innerHeight;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(w, h);
  shared.uViewportH.value = renderer.getDrawingBufferSize(new THREE.Vector2()).y;
  shared.uPixelRatio.value = Math.min(window.devicePixelRatio, 2);
  camDist = baseDistance();
  ui.resize();
});

// ---------------------------------------------------------------------------
// Screen-space projection helpers
// ---------------------------------------------------------------------------
const corner = new THREE.Vector3();
function projectLetter(l: Letter): Rect {
  const bb = l.glyph.geometry.boundingBox!;
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  for (let i = 0; i < 8; i++) {
    corner.set(
      i & 1 ? bb.max.x : bb.min.x,
      i & 2 ? bb.max.y : bb.min.y,
      i & 4 ? bb.max.z : bb.min.z
    );
    corner.applyMatrix4(l.group.matrixWorld).project(camera);
    const x = (corner.x * 0.5 + 0.5) * window.innerWidth;
    const y = (-corner.y * 0.5 + 0.5) * window.innerHeight;
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }
  const pad = 8;
  return {
    x: minX - pad,
    y: minY - pad,
    w: maxX - minX + pad * 2,
    h: maxY - minY + pad * 2,
  };
}

const ease = (t: number) =>
  t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
const selRect: Rect = { x: 0, y: 0, w: 0, h: 0 };
let selInit = false;

// ---------------------------------------------------------------------------
// Loop
// ---------------------------------------------------------------------------
let last = performance.now();

function frame(now: number) {
  requestAnimationFrame(frame);
  const rawDt = Math.min((now - last) / 1000, 0.05);
  last = now;
  const motion = reduced ? 0.3 : 1;

  if (!paused) {
    simTime += rawDt;
    if (recordStop > 0 && simTime >= recordStop) {
      recordStop = -1;
      if (recorder?.state === 'recording') recorder.stop();
    }
  }

  const loopT = simTime % LOOP;
  const phase = loopT * OMEGA;
  const loop01 = loopT / LOOP;

  shared.uTime.value = simTime;
  shared.uPhase.value = phase;

  const seg = Math.floor(loopT / SEG);
  const segT = loopT - seg * SEG;
  const target = PICKS[seg];
  const prev = PICKS[(seg + PICKS.length - 1) % PICKS.length];
  const selected = segT < CLICK_AT ? prev : target;
  const selSlot = segT < CLICK_AT ? (seg + PICKS.length - 1) % PICKS.length : seg;

  // Coupled spring-damper physics
  const dt = paused ? 0 : Math.min(rawDt, 0.033);
  const k = 16;
  const c = 6.2;

  for (let i = 0; i < letters.length; i++) {
    const l = letters[i];
    const isSel = l.index === selected ? 1 : 0;
    l.focus += (isSel - l.focus) * (1 - Math.exp(-dt * 7));

    const rowSign = l.row === 0 ? 1 : -1;
    const w = phase * 2 - l.col * 0.55 * rowSign + l.row * 1.2;

    const tx = 0;
    const ty = Math.sin(w) * 0.12 * motion + l.focus * 0.08;
    const tz = (Math.cos(w) * 0.32 + l.focus * 0.9) * motion;
    const tRy =
      (Math.sin(w) * 0.14 + l.focus * Math.sin(phase * 3 + l.index) * 0.22) *
      motion;
    const tRx = Math.cos(w) * 0.07 * motion;
    const tRz = Math.sin(w * 0.5) * 0.015 * motion;

    let cz = 0;
    let cry = 0;
    const left = letters[i - 1];
    const right = letters[i + 1];
    if (left && left.row === l.row) {
      cz += (left.pos.z - l.pos.z) * 3.5;
      cry += (left.rot.y - l.rot.y) * 2.5;
    }
    if (right && right.row === l.row) {
      cz += (right.pos.z - l.pos.z) * 3.5;
      cry += (right.rot.y - l.rot.y) * 2.5;
    }

    if (dt > 0) {
      l.vel.x += ((tx - l.pos.x) * k - l.vel.x * c) * dt;
      l.vel.y += ((ty - l.pos.y) * k - l.vel.y * c) * dt;
      l.vel.z += ((tz - l.pos.z) * k + cz - l.vel.z * c) * dt;
      l.pos.addScaledVector(l.vel, dt);
      l.rotVel.x += ((tRx - l.rot.x) * k - l.rotVel.x * c) * dt;
      l.rotVel.y += ((tRy - l.rot.y) * k + cry - l.rotVel.y * c) * dt;
      l.rotVel.z += ((tRz - l.rot.z) * k - l.rotVel.z * c) * dt;
      l.rot.addScaledVector(l.rotVel, dt);
    }

    l.group.position.copy(l.base).add(l.pos);
    l.group.rotation.set(l.rot.x, l.rot.y, l.rot.z);

    l.uniforms.uTwist.value = (Math.sin(w) * 0.025 + l.rotVel.y * 0.02) * motion;
    l.uniforms.uBend.value = l.vel.z * 0.03 * motion;
    l.uniforms.uFocus.value = l.focus;

    l.trails.update(loop01, 0.34 + l.focus * 0.66);
  }

  roleMesh.position.z = 0.95 + Math.cos(phase * 2 + 2.4) * 0.12 * motion;

  const selL = letters[selected];
  warmKick.position.set(selL.group.position.x, selL.group.position.y + 0.6, 3.2);

  // Camera
  pSmooth.lerp(pTarget, 0.045);
  camera.position.set(
    Math.sin(phase) * 2.0 * motion + pSmooth.x * 1.2,
    (0.35 + Math.sin(phase * 2) * 0.35) * motion + pSmooth.y * 0.7,
    camDist - Math.cos(phase) * 0.6 * motion
  );
  camera.lookAt(pSmooth.x * 0.2, 0.0 + pSmooth.y * 0.1, 0);

  scene.updateMatrixWorld();
  camera.updateMatrixWorld();

  // Tightly track the selected letter in screen space
  const rTarget = projectLetter(letters[selected]);
  if (!selInit) {
    Object.assign(selRect, rTarget);
    selInit = true;
  }
  const sf = 1 - Math.exp(-rawDt * 40);
  selRect.x += (rTarget.x - selRect.x) * sf;
  selRect.y += (rTarget.y - selRect.y) * sf;
  selRect.w += (rTarget.w - selRect.w) * sf;
  selRect.h += (rTarget.h - selRect.h) * sf;

  const anchor = (r: Rect) => ({ x: r.x + r.w * 0.62, y: r.y + r.h * 0.66 });
  const a0 = anchor(projectLetter(letters[prev]));
  const a1 = anchor(projectLetter(letters[target]));
  const mt = ease(Math.min(1, segT / (CLICK_AT - 0.1)));
  const arc = Math.sin(mt * Math.PI) * -40;
  const cursor = {
    x: a0.x + (a1.x - a0.x) * mt,
    y: a0.y + (a1.y - a0.y) * mt + arc,
  };
  const clickP = (segT - CLICK_AT) / 0.55;

  const sl = letters[selected];
  ui.draw({
    loopT,
    loopDur: LOOP,
    time: simTime,
    selection: selRect,
    selChar: sl.char,
    selRow: sl.row,
    selIndex: selSlot,
    props: {
      z: sl.pos.z,
      rotY: THREE.MathUtils.radToDeg(sl.rot.y),
      twist: sl.uniforms.uTwist.value,
    },
    cursor,
    click: clickP >= 0 && clickP <= 1 ? clickP : -1,
    markers: PICKS.map((_, i) => (i * SEG + CLICK_AT) / LOOP),
  });

  renderer.render(scene, camera);

  if (capCtx && capCanvas && recorder?.state === 'recording') {
    capCtx.drawImage(canvas, 0, 0, capCanvas.width, capCanvas.height);
    capCtx.drawImage(uiCanvas, 0, 0, capCanvas.width, capCanvas.height);
  }
}

requestAnimationFrame(frame);
