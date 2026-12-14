import {
  encodeAssetPath,
  ManifestModelEntry,
  resolveCleanExpressionLabel,
  ScheduleItem,
  SITE_CONFIG,
  SiteConfig,
  SiteMode,
  TalentProfile
} from '../site.config';
import { fetchPakCatalog, PakCatalog, prefetchPakBuffer } from '../pakLoader';
import { AnimeStudioStage } from './stage';
import { CalendarSurfaceShader, PopupHazeShader } from './panelShaders';
import {
  AtelierLive2DManager,
  DynamicPalette,
  extractDynamicModelPalette,
  isLowPowerDevice,
  isPortraitViewport,
  isUltraLowEndMobile,
  ResolvedExpression
} from './live2d';

type ResolvedPhase = 'predebut' | 'live';
type AgencyLayer = 'hub' | 'talent';

const stageCanvas = document.getElementById('v2-stage-canvas') as HTMLCanvasElement;
const live2dCanvas = document.getElementById('v2-live2d-canvas') as HTMLCanvasElement;
const loaderEl = document.getElementById('v2-model-loader') as HTMLDivElement;
const fxLayerEl = document.getElementById('v2-fx-layer') as HTMLDivElement;
const streamDialogEl = document.getElementById('v2-stream-dialog') as HTMLDialogElement;
const mediaDialogEl = document.getElementById('v2-media-dialog') as HTMLDialogElement;
const newsDialogEl = document.getElementById('v2-news-dialog') as HTMLDialogElement;
const gachaCanvasEl = document.getElementById('v2-gacha-canvas') as HTMLCanvasElement;
const cinemaScrimEl = document.getElementById('v2-cinema-scrim') as HTMLDivElement;
const bgTimerEl = document.getElementById('v2-bg-timer') as HTMLElement;
const standPrevBtn = document.getElementById('v2-stand-prev') as HTMLButtonElement;
const standNextBtn = document.getElementById('v2-stand-next') as HTMLButtonElement;
const arcDockEl = document.getElementById('v2-arc-dock') as HTMLDivElement;
const openProfileBtn = document.getElementById('v2-open-profile') as HTMLButtonElement;
const creatorEl = document.getElementById('v2-creator-credit') as HTMLDivElement;
const topnavEl = document.getElementById('v2-topnav') as HTMLElement;
const stageUiEl = document.getElementById('v2-stage-ui') as HTMLElement;
const rosterStripEl = document.getElementById('v2-roster-strip') as HTMLDivElement;
const previewDockEl = document.getElementById('v2-preview-dock') as HTMLDivElement;
const btnModeEl = document.getElementById('v2-btn-mode') as HTMLButtonElement;
const btnPhaseEl = document.getElementById('v2-btn-phase') as HTMLButtonElement;

const stageRenderer = new AnimeStudioStage(stageCanvas);
const live2d = new AtelierLive2DManager(live2dCanvas);
const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

// Cache of dynamically extracted outfit/hair/skin palettes per talent id
const dynamicPalettes = new Map<string, DynamicPalette>();

// Progressive multi-step mipmapped portrait bitmap cache (razor-sharp icons at EVERY screen size & DPR!)
const sharpIconCache = new Map<string, HTMLCanvasElement>();
const loadedIconImages = new Map<string, Promise<HTMLImageElement | null>>();

// Live smooth angular velocity engine for magical aura-flow buttons & gacha medallions (races 5x faster on hover!)
interface AuraTrackState {
  angle: number;
  speed: number;
  hovered: boolean;
}
const auraStateMap = new WeakMap<HTMLElement, AuraTrackState>();
const activeAuraEls = new Set<HTMLElement>();

function getAuraState(el: HTMLElement): AuraTrackState {
  let st = auraStateMap.get(el);
  if (!st) {
    st = { angle: (activeAuraEls.size * 57) % 360, speed: 32, hovered: false };
    auraStateMap.set(el, st);
  }
  return st;
}

function registerAuraElements(root: ParentNode = document): void {
  root.querySelectorAll<HTMLElement>('.v2-aura-btn, .v2-arc-node, .v2-duo-tooth, .v2-theater').forEach((el) => {
    activeAuraEls.add(el);
    getAuraState(el);
  });
}

interface PlayCrestSpinEntry {
  svg: SVGSVGElement;
  hostBtn: HTMLElement;
  outer: SVGGElement | null;
  mid: SVGGElement | null;
  angCw: number;
  angCcw: number;
  speed: number;
}
const playCrestMap = new WeakMap<SVGSVGElement, PlayCrestSpinEntry>();
const activePlayCrests = new Set<PlayCrestSpinEntry>();

function registerPlayCrests(root: ParentNode = document): void {
  root.querySelectorAll<SVGSVGElement>('.v2-play-crest-svg').forEach((svg) => {
    const existing = playCrestMap.get(svg);
    if (existing) {
      activePlayCrests.add(existing);
      return;
    }
    const hostBtn = svg.closest<HTMLElement>('.v2-theater-poster, .v2-vid-bigplay');
    if (!hostBtn) return;
    const entry: PlayCrestSpinEntry = {
      svg,
      hostBtn,
      outer: svg.querySelector<SVGGElement>('.v2-pc-outer'),
      mid: svg.querySelector<SVGGElement>('.v2-pc-mid'),
      angCw: 0,
      angCcw: 0,
      speed: 1
    };
    playCrestMap.set(svg, entry);
    activePlayCrests.add(entry);
  });
}

/** Continuously integrate Play Crest orbital angles so hovering smoothly accelerates in the EXACT same direction with ZERO jump! */
function stepPlayCrests(dt: number): void {
  if (reduceMotion || activePlayCrests.size === 0) return;
  const k = 1 - Math.exp(-dt * 6.5);
  for (const st of activePlayCrests) {
    if (!st.svg.isConnected) {
      activePlayCrests.delete(st);
      continue;
    }
    if (st.hostBtn.hidden) continue;
    const targetSpeed = st.hostBtn.matches(':hover, :focus-visible') ? 3.5 : 1.0;
    st.speed += (targetSpeed - st.speed) * k;
    st.angCw = (st.angCw + 22 * st.speed * dt) % 360;
    st.angCcw = (st.angCcw - 32 * st.speed * dt + 360) % 360;
    if (st.outer) st.outer.style.transform = `rotate(${st.angCw.toFixed(2)}deg)`;
    if (st.mid) st.mid.style.transform = `rotate(${st.angCcw.toFixed(2)}deg)`;
  }
}

let titleOrnSeq = 0;

interface TitleStarAnimEntry {
  mainOuter: SVGPathElement;
  mainCore: SVGPathElement;
  miniOuter: SVGPathElement;
  miniCore: SVGPathElement;
  tipX: number;
  tipY: number;
  miniX: number;
  miniY: number;
  phase: number;
  starScale: number;
}
const activeTitleStars = new Set<TitleStarAnimEntry>();

function buildAnimeStarPath(cx: number, cy: number, rOut: number, rIn: number, rotRad: number): string {
  const c = Math.cos(rotRad);
  const s = Math.sin(rotRad);
  const pts: Array<[number, number]> = [
    [0, -rOut],
    [rIn, -rIn],
    [rOut, 0],
    [rIn, rIn],
    [0, rOut],
    [-rIn, rIn],
    [-rOut, 0],
    [-rIn, -rIn]
  ];
  return (
    pts
      .map(([x, y], i) => {
        const rx = cx + x * c - y * s;
        const ry = cy + x * s + y * c;
        return `${i === 0 ? 'M' : 'L'} ${rx.toFixed(2)} ${ry.toFixed(2)}`;
      })
      .join(' ') + ' Z'
  );
}

let titleStarsLastMs = 0;

/** Re-builds crisp native-HiDPI vector star vertices at ~30Hz (ZERO CSS bitmap blur, cuts SVG re-tessellation by 50-80% on 60-240Hz screens!) */
function stepTitleStars(timeSec: number, nowMs: number): void {
  if (reduceMotion || activeTitleStars.size === 0 || stageUiEl.hidden) return;
  if (nowMs - titleStarsLastMs < 33) return;
  titleStarsLastMs = nowMs;
  for (const st of activeTitleStars) {
    if (!st.mainOuter.isConnected) {
      activeTitleStars.delete(st);
      continue;
    }
    const p1 = timeSec * 2.1 + st.phase;
    const pulse1 = 0.5 + 0.5 * Math.sin(p1);
    const flare1 = Math.pow(pulse1, 1.5);
    const rot1 = Math.sin(p1 * 0.5) * 0.24; // gentle ±14deg celestial shimmer
    const rOut1 = (9.2 + flare1 * 4.0) * st.starScale;
    const rIn1 = (1.9 + flare1 * 0.65) * st.starScale;
    st.mainOuter.setAttribute('d', buildAnimeStarPath(st.tipX, st.tipY, rOut1, rIn1, rot1));
    st.mainCore.setAttribute('d', buildAnimeStarPath(st.tipX, st.tipY, rOut1 * 0.56, rIn1 * 0.66, rot1));

    const p2 = timeSec * 2.6 + st.phase + 2.2;
    const pulse2 = 0.5 + 0.5 * Math.sin(p2);
    const flare2 = Math.pow(pulse2, 1.7);
    const rot2 = -Math.sin(p2 * 0.55) * 0.30;
    const rOut2 = (3.8 + flare2 * 2.7) * st.starScale;
    const rIn2 = (0.85 + flare2 * 0.42) * st.starScale;
    st.miniOuter.setAttribute('d', buildAnimeStarPath(st.miniX, st.miniY, rOut2, rIn2, rot2));
    st.miniCore.setAttribute('d', buildAnimeStarPath(st.miniX, st.miniY, rOut2 * 0.55, rIn2 * 0.65, rot2));
  }
}

/** Placeholder mount rendered right beside each title; hydrated to exact 1:1 CSS-pixel viewBox vector SVG */
function renderTitleOrnamentHtml(): string {
  return `<span class="v2-title-orn" data-v2-title-orn aria-hidden="true"></span>`;
}

/** Paint every visible title ornament at exact 1:1 pixel dimensions with stars placed cleanly in open air PAST the last letter! */
function hydrateTitleOrnaments(root: ParentNode = stageUiEl): void {
  activeTitleStars.clear();
  const portrait = isPortraitViewport();
  root.querySelectorAll<HTMLElement>('[data-v2-title-orn]').forEach((host, idx) => {
    const lockup = host.closest<HTMLElement>('.v2-title-lockup');
    const titleEl = lockup?.querySelector<HTMLElement>('.v2-title');
    const rawW = titleEl ? titleEl.getBoundingClientRect().width : host.getBoundingClientRect().width;
    const compact = portrait || rawW < 150;
    const starScale = compact ? 0.62 : 1.0;
    // Hug the real title width cleanly on phones instead of forcing a giant 180px desktop bar!
    const tailPad = compact ? Math.round(Math.max(22, Math.min(30, rawW * 0.24))) : 52;
    const W = Math.max(compact ? 74 : 160, Math.round(rawW + tailPad));
    const H = compact ? 22 : 38;
    const gidA = `v2TArcA${++titleOrnSeq}`;
    const gidB = `v2TArcB${titleOrnSeq}`;

    // Exact 1:1 pixel curve geometry: starts gently under the word, sweeps cleanly PAST the last letter into open air
    const tipX = W - (compact ? 15 : 26);
    const tipY = compact ? 10.5 : 17.5;
    const x0 = 2;
    const y0 = H - (compact ? 5.2 : 8.5);
    const ctrlX = W * 0.54;
    const ctrlY = H - (compact ? 1.2 : 2.0);

    const N = 30;
    const topPts: string[] = [];
    const botPts: string[] = [];
    for (let i = 0; i <= N; i++) {
      const t = i / N;
      const omt = 1 - t;
      const px = omt * omt * x0 + 2 * omt * t * ctrlX + t * t * tipX;
      const py = omt * omt * y0 + 2 * omt * t * ctrlY + t * t * tipY;
      const dx = 2 * omt * (ctrlX - x0) + 2 * t * (tipX - ctrlX);
      const dy = 2 * omt * (ctrlY - y0) + 2 * t * (tipY - ctrlY);
      const len = Math.hypot(dx, dy) || 1;
      const nx = -dy / len;
      const ny = dx / len;
      const halfW = (0.34 + 0.92 * Math.pow(t, 0.72) * (1 - 0.30 * Math.pow(t, 4))) * (compact ? 0.72 : 1.0);
      topPts.push(`${i === 0 ? 'M' : 'L'} ${(px + nx * halfW).toFixed(2)} ${(py + ny * halfW).toFixed(2)}`);
      botPts.push(`L ${(px - nx * halfW).toFixed(2)} ${(py - ny * halfW).toFixed(2)}`);
    }
    botPts.reverse();
    const ribbonPath = `${topPts.join(' ')} ${botPts.join(' ')} Z`;

    const subX0 = Math.round(W * 0.20);
    const subY0 = H - (compact ? 2.0 : 3.2);
    const subCtrlX = Math.round(W * 0.60);
    const subCtrlY = H + 0.1;
    const subEndX = tipX - (compact ? 12 : 20);
    const subEndY = tipY + (compact ? 5.2 : 8.5);

    // Companion mini star perched cleanly UP-AND-RIGHT of main star (100% open air, ZERO letter collision!)
    const miniX = tipX + (compact ? 8.2 : 13.5);
    const miniY = tipY - (compact ? 5.2 : 8.5);

    host.style.width = `${W}px`;
    host.style.height = `${H}px`;
    host.innerHTML = `<svg class="v2-title-arc" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" shape-rendering="geometricPrecision">
      <defs>
        <linearGradient id="${gidA}" x1="0" y1="${H}" x2="${W}" y2="0" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="var(--accent-a)" stop-opacity="0" />
          <stop offset="28%" stop-color="var(--accent-a)" stop-opacity="0.72" />
          <stop offset="72%" stop-color="var(--accent-warm)" stop-opacity="0.96" />
          <stop offset="100%" stop-color="#ffffff" stop-opacity="1" />
        </linearGradient>
        <linearGradient id="${gidB}" x1="${subX0}" y1="${H}" x2="${subEndX}" y2="${subEndY}" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="var(--accent-b)" stop-opacity="0" />
          <stop offset="40%" stop-color="var(--accent-b)" stop-opacity="0.62" />
          <stop offset="100%" stop-color="var(--accent-warm)" stop-opacity="0.76" />
        </linearGradient>
      </defs>
      <path fill="none" stroke="url(#${gidB})" stroke-width="${compact ? '0.95' : '1.25'}" stroke-linecap="round" d="M ${subX0} ${subY0} Q ${subCtrlX} ${subCtrlY} ${subEndX.toFixed(1)} ${subEndY.toFixed(1)}" />
      <path fill="url(#${gidA})" d="${ribbonPath}" />
      <path class="v2-ts-outer" data-ts="mo" d="${buildAnimeStarPath(tipX, tipY, 11.2 * starScale, 2.2 * starScale, 0)}" />
      <path class="v2-ts-core" data-ts="mc" d="${buildAnimeStarPath(tipX, tipY, 6.4 * starScale, 1.4 * starScale, 0)}" />
      <path class="v2-ts-outer" data-ts="so" d="${buildAnimeStarPath(miniX, miniY, 5.2 * starScale, 1.05 * starScale, 0)}" />
      <path class="v2-ts-core" data-ts="sc" d="${buildAnimeStarPath(miniX, miniY, 2.9 * starScale, 0.65 * starScale, 0)}" />
    </svg>`;

    const mainOuter = host.querySelector<SVGPathElement>('[data-ts="mo"]');
    const mainCore = host.querySelector<SVGPathElement>('[data-ts="mc"]');
    const miniOuter = host.querySelector<SVGPathElement>('[data-ts="so"]');
    const miniCore = host.querySelector<SVGPathElement>('[data-ts="sc"]');
    if (mainOuter && mainCore && miniOuter && miniCore) {
      activeTitleStars.add({ mainOuter, mainCore, miniOuter, miniCore, tipX, tipY, miniX, miniY, phase: idx * 1.4, starScale });
    }
  });
}

let auraIdleLastMs = 0;
let auraIdleDtAccum = 0;

function stepAuraElements(dt: number, nowMs: number): void {
  if (reduceMotion) return;
  const isTouchPhone = isLowPowerDevice && isPortraitViewport();
  auraIdleDtAccum += dt;
  const doIdleTick = nowMs - auraIdleLastMs >= (isTouchPhone ? 66 : 33);
  const idleDt = doIdleTick ? auraIdleDtAccum : 0;
  if (doIdleTick) {
    auraIdleLastMs = nowMs;
    auraIdleDtAccum = 0;
  }
  const kFast = 1 - Math.exp(-dt * 7.5);
  const kIdle = doIdleTick ? 1 - Math.exp(-idleDt * 7.5) : 0;
  for (const el of activeAuraEls) {
    if (!el.isConnected) {
      activeAuraEls.delete(el);
      continue;
    }
    if (el.hidden) continue;
    const st = getAuraState(el);
    const isPod = el.classList.contains('v2-arc-node') || el.classList.contains('v2-duo-tooth');
    const isTheater = el.classList.contains('v2-theater');
    const isHot =
      el.classList.contains('is-active') ||
      el.classList.contains('is-primary') ||
      el.classList.contains('is-playing') ||
      isTheater;
    // On phones, skip idle CSS custom-property mutations on non-active pods/buttons (eliminates continuous DOM style-recalc + GPU thermal buildup!)
    if (isTouchPhone && !st.hovered && !isHot) continue;
    const fastTrack = st.hovered || st.speed > 55;
    if (!fastTrack && !doIdleTick) continue;
    const stepDt = fastTrack ? dt : idleDt;
    const k = fastTrack ? kFast : kIdle;
    const targetSpeed = st.hovered ? (isPod ? 240 : isTheater ? 110 : 230) : isHot ? (isTheater ? 28 : 46) : isPod ? 22 : 14;
    st.speed += (targetSpeed - st.speed) * k;
    if (!st.hovered && !isHot && !isPod && st.speed < 15.5) continue;
    st.angle = (st.angle + st.speed * stepDt) % 360;
    el.style.setProperty('--aura-deg', `${st.angle.toFixed(1)}deg`);
  }
  if (doIdleTick && !bgTimerEl.hidden) {
    bgTimerEl.style.setProperty('--aura-deg', `${((elapsed * 26) % 360).toFixed(1)}deg`);
  }
}

/** Short, crisp local spark + shockwave burst strictly around clicked interactive controls (never full-screen!) */
function spawnAuraBurst(
  clientX: number,
  clientY: number,
  opts?: { accentA?: string; accentB?: string; accentWarm?: string; isCrest?: boolean; sparks?: number; scale?: number }
): void {
  const W = Math.max(1, window.innerWidth);
  const H = Math.max(1, window.innerHeight);
  stageRenderer.triggerRipple(clientX / W, clientY / H, opts?.isCrest ? 0.92 : 0.68);

  if (reduceMotion || !fxLayerEl) return;
  const pal = getActivePalette();
  const cA = opts?.accentA || pal.accentA;
  const cB = opts?.accentB || pal.accentB;
  const cW = opts?.accentWarm || pal.accentWarm;

  const frag = document.createDocumentFragment();
  const ring = document.createElement('span');
  ring.className = `v2-fx-ring${opts?.isCrest ? ' is-crest' : ''}`;
  ring.style.setProperty('--fx-x', `${clientX.toFixed(1)}px`);
  ring.style.setProperty('--fx-y', `${clientY.toFixed(1)}px`);
  ring.style.setProperty('--fx-a', cA);
  ring.style.setProperty('--fx-warm', cW);
  ring.style.setProperty('--fx-scale', String(opts?.scale ?? (opts?.isCrest ? 2.9 : 2.2)));
  frag.appendChild(ring);

  const count = opts?.sparks ?? (opts?.isCrest ? 8 : 6);
  const colors = [cA, cW, cB];
  const nodes: HTMLElement[] = [ring];
  for (let i = 0; i < count; i++) {
    const ang = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.40;
    const dist = (opts?.isCrest ? 26 : 18) + Math.random() * (opts?.isCrest ? 22 : 16);
    const sz = (opts?.isCrest ? 4.8 : 4.0) + Math.random() * 2.8;
    const dur = 0.28 + Math.random() * 0.12;
    const sp = document.createElement('span');
    sp.className = 'v2-fx-spark';
    sp.style.setProperty('--fx-x', `${clientX.toFixed(1)}px`);
    sp.style.setProperty('--fx-y', `${clientY.toFixed(1)}px`);
    sp.style.setProperty('--fx-a', cA);
    sp.style.setProperty('--sp-dx', `${(Math.cos(ang) * dist).toFixed(1)}px`);
    sp.style.setProperty('--sp-dy', `${(Math.sin(ang) * dist).toFixed(1)}px`);
    sp.style.setProperty('--sp-w', `${sz.toFixed(1)}px`);
    sp.style.setProperty('--sp-h', `${(sz * (0.78 + Math.random() * 0.55)).toFixed(1)}px`);
    sp.style.setProperty('--sp-rot', `${((ang * 180) / Math.PI).toFixed(0)}deg`);
    sp.style.setProperty('--sp-dur', `${dur.toFixed(2)}s`);
    sp.style.setProperty('--sp-col', colors[i % colors.length]);
    frag.appendChild(sp);
    nodes.push(sp);
  }

  fxLayerEl.appendChild(frag);
  window.setTimeout(() => {
    for (const n of nodes) n.remove();
  }, 440);
}

/** Load and cache an icon image once for progressive mipmap downscaling */
function fetchIconImage(url: string): Promise<HTMLImageElement | null> {
  const existing = loadedIconImages.get(url);
  if (existing) return existing;
  const p = new Promise<HTMLImageElement | null>((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
  loadedIconImages.set(url, p);
  return p;
}

/** Orbital total-eclipse + diffused real-portrait chroma mist renderer for Pre-Debut teeth:
 *  - Downsamples portrait to 12x12 duotone mist (100% spoiler-free, zero inverted hair/bangs flood-fill!)
 *  - Draws a sub-pixel anti-aliased lunar eclipse crescent aimed inward toward the central Live2D stage
 *  - Cached once per talent slot for negligible low-end GPU/CPU cost */
function paintSealedSilhouette(
  canvas: HTMLCanvasElement,
  url: string,
  cssW: number,
  cssH: number,
  accentA: string,
  accentB: string,
  accentWarm: string,
  dirAngle = Math.PI
): void {
  const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
  const bw = Math.max(96, Math.min(180, Math.round(cssW * dpr)));
  const bh = Math.max(96, Math.min(180, Math.round(cssH * dpr)));
  const angBucket = Math.round(dirAngle * 10);
  const key = `eclipse4:${url || 'none'}@${bw}x${bh}:${accentA}:${angBucket}`;

  const blit = (srcCanvas: HTMLCanvasElement) => {
    if (!canvas.isConnected) return;
    canvas.width = bw;
    canvas.height = bh;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, bw, bh);
    ctx.drawImage(srcCanvas, 0, 0, bw, bh);
    canvas.classList.add('is-painted');
  };

  const cached = sharpIconCache.get(key);
  if (cached) {
    blit(cached);
    return;
  }

  const parseHex = (h: string): [number, number, number] => {
    const c = (h || '#695fb4').replace('#', '').trim();
    const f = c.length === 3 ? c.split('').map((x) => x + x).join('') : c.padEnd(6, '8').slice(0, 6);
    const n = parseInt(f, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  };

  const renderEclipse = (img: HTMLImageElement | null) => {
    const [ar, ag, ab] = parseHex(accentA);
    const [br, bg, bb] = parseHex(accentB);
    const [wr, wg, wb] = parseHex(accentWarm);

    const out = document.createElement('canvas');
    out.width = bw;
    out.height = bh;
    const octx = out.getContext('2d');
    if (!octx) return;

    octx.fillStyle = '#070811';
    octx.fillRect(0, 0, bw, bh);

    // 1) Heavily diffused 12x12 duotone portrait light-field (unique organic mist per talent, zero face spoilers!)
    let biasX = 0;
    let biasY = 0;
    let microNebula: HTMLCanvasElement | null = null;
    if (img && img.naturalWidth > 0 && img.naturalHeight > 0) {
      const mw = 12;
      const mh = 12;
      const nw = img.naturalWidth;
      const nh = img.naturalHeight;
      const targetAsp = bw / bh;
      const srcAsp = nw / nh;
      let sx = 0, sy = 0, sw = nw, sh = nh;
      if (srcAsp > targetAsp) {
        sw = nh * targetAsp;
        sx = (nw - sw) * 0.5;
      } else {
        sh = nw / targetAsp;
        sy = (nh - sh) * 0.16;
      }
      const micro = document.createElement('canvas');
      micro.width = mw;
      micro.height = mh;
      const mctx = micro.getContext('2d');
      if (mctx) {
        mctx.imageSmoothingEnabled = true;
        mctx.imageSmoothingQuality = 'high';
        mctx.drawImage(img, sx, sy, sw, sh, 0, 0, mw, mh);
        try {
          const md = mctx.getImageData(0, 0, mw, mh);
          const px = md.data;
          let sumW = 0;
          let wx = 0;
          let wy = 0;
          for (let y = 0; y < mh; y++) {
            for (let x = 0; x < mw; x++) {
              const i = (y * mw + x) * 4;
              const a = (px[i + 3] ?? 255) / 255;
              const lum = ((px[i] * 0.299 + px[i + 1] * 0.587 + px[i + 2] * 0.114) / 255) * a;
              const w = lum * lum;
              sumW += w;
              wx += (x / (mw - 1) - 0.5) * w;
              wy += (y / (mh - 1) - 0.5) * w;
              // Map smooth luminance cleanly into obsidian -> accentB -> accentA -> hint of accentWarm
              const t1 = Math.min(1, lum * 1.45);
              const t2 = Math.max(0, (lum - 0.42) * 1.65);
              const t3 = Math.max(0, (lum - 0.78) * 2.2);
              px[i] = Math.min(255, Math.round(7 + br * t1 * 0.34 + ar * t2 * 0.48 + wr * t3 * 0.22));
              px[i + 1] = Math.min(255, Math.round(8 + bg * t1 * 0.34 + ag * t2 * 0.48 + wg * t3 * 0.22));
              px[i + 2] = Math.min(255, Math.round(16 + bb * t1 * 0.38 + ab * t2 * 0.52 + wb * t3 * 0.24));
              px[i + 3] = 255;
            }
          }
          if (sumW > 0.001) {
            biasX = Math.max(-0.22, Math.min(0.22, wx / sumW));
            biasY = Math.max(-0.22, Math.min(0.22, wy / sumW));
          }
          mctx.putImageData(md, 0, 0);
          microNebula = micro;
          octx.save();
          octx.imageSmoothingEnabled = true;
          octx.imageSmoothingQuality = 'high';
          // Deep, rich low-alpha tint so idle teeth NEVER wash out to foggy gray!
          octx.globalAlpha = 0.28;
          octx.drawImage(micro, -bw * 0.08, -bh * 0.08, bw * 1.16, bh * 1.16);
          octx.restore();
        } catch {
          // Ignore tainted canvas if cross-origin prevents readback
        }
      }
    }
    void microNebula;

    // Deep saturated obsidian-noir vignette framing high-contrast eclipse light
    const vig = octx.createRadialGradient(bw * 0.5, bh * 0.40, bw * 0.08, bw * 0.5, bh * 0.46, bw * 0.72);
    vig.addColorStop(0, 'rgba(4, 5, 12, 0.14)');
    vig.addColorStop(0.55, 'rgba(4, 5, 11, 0.72)');
    vig.addColorStop(1, 'rgba(3, 4, 9, 0.97)');
    octx.fillStyle = vig;
    octx.fillRect(0, 0, bw, bh);

    // 2) Directional orbital total eclipse with 3D over/under tilted astrolabe ring & solar plasma corona plumes!
    const ang = dirAngle + biasX * 0.30 + biasY * 0.20;
    const dx = Math.cos(ang);
    const dy = Math.sin(ang);
    const tx = -dy;
    const ty = dx;
    const mx = bw * 0.50;
    const my = bh * 0.405;
    const r = Math.min(bw, bh) * 0.212;
    // Unique subtle orbital ring tilt per slot derived from direction + real portrait brightness centroid
    const ringTilt = -0.36 + biasX * 0.95 + Math.sin(dirAngle) * 0.24;
    const ringRx = r * 1.56;
    const ringRy = r * 0.36;

    // Punchy saturated talent-colored plasma corona strictly behind the stage-facing crescent limb
    const halo = octx.createRadialGradient(
      mx + dx * r * 0.62,
      my + dy * r * 0.62,
      r * 0.04,
      mx + dx * r * 0.26,
      my + dy * r * 0.26,
      r * 2.55
    );
    halo.addColorStop(0, `rgba(${wr},${wg},${wb},0.46)`);
    halo.addColorStop(0.22, `rgba(${ar},${ag},${ab},0.68)`);
    halo.addColorStop(0.52, `rgba(${br},${bg},${bb},0.28)`);
    halo.addColorStop(1, 'rgba(4,5,11,0)');
    octx.fillStyle = halo;
    octx.fillRect(0, 0, bw, bh);

    // Sweeping outer asymmetric corona plasma plume hugging the inward side
    const drawPlumeArc = (radMul: number, span: number, width: number, alpha: number, col: string) => {
      const pr = r * radMul;
      const pg = octx.createLinearGradient(
        mx + Math.cos(ang - span) * pr,
        my + Math.sin(ang - span) * pr,
        mx + Math.cos(ang + span) * pr,
        my + Math.sin(ang + span) * pr
      );
      pg.addColorStop(0, 'rgba(0,0,0,0)');
      pg.addColorStop(0.5, col.replace('ALPHA', alpha.toFixed(2)));
      pg.addColorStop(1, 'rgba(0,0,0,0)');
      octx.save();
      octx.strokeStyle = pg;
      octx.lineWidth = width;
      octx.beginPath();
      octx.arc(mx, my, pr, ang - span, ang + span);
      octx.stroke();
      octx.restore();
    };
    drawPlumeArc(1.24, 1.05, Math.max(1.8, bw * 0.016), 0.34, `rgba(${ar},${ag},${ab},ALPHA)`);
    drawPlumeArc(1.42, 0.78, Math.max(0.85, bw * 0.0065), 0.54, `rgba(${wr},${wg},${wb},ALPHA)`);

    // BACK HALF of tilted 3D orbital halo ring (upper arc, tucked behind the dark eclipse orb!)
    octx.save();
    octx.translate(mx, my);
    octx.rotate(ringTilt);
    const backRingG = octx.createLinearGradient(-ringRx, 0, ringRx, 0);
    backRingG.addColorStop(0, `rgba(${wr},${wg},${wb},0.55)`);
    backRingG.addColorStop(0.5, `rgba(${ar},${ag},${ab},0.22)`);
    backRingG.addColorStop(1, `rgba(${br},${bg},${bb},0.48)`);
    octx.strokeStyle = backRingG;
    octx.lineWidth = Math.max(0.9, bw * 0.007);
    octx.beginPath();
    octx.ellipse(0, 0, ringRx, ringRy, 0, Math.PI, Math.PI * 2);
    octx.stroke();
    octx.restore();

    // Tight blazing inner rim corona right behind the solar limb
    const rimBloom = octx.createRadialGradient(
      mx + dx * r * 0.46,
      my + dy * r * 0.46,
      r * 0.42,
      mx,
      my,
      r * 1.38
    );
    rimBloom.addColorStop(0, `rgba(255,255,255,0.62)`);
    rimBloom.addColorStop(0.42, `rgba(${ar},${ag},${ab},0.48)`);
    rimBloom.addColorStop(1, `rgba(${ar},${ag},${ab},0)`);
    octx.fillStyle = rimBloom;
    octx.beginPath();
    octx.arc(mx, my, r * 1.42, 0, Math.PI * 2);
    octx.fill();

    // Illuminated solar disc shaded sharply from pure white-pearl limb to rich accent edge
    const limbGrad = octx.createLinearGradient(
      mx + dx * r,
      my + dy * r,
      mx - dx * r,
      my - dy * r
    );
    limbGrad.addColorStop(0, 'rgba(255,255,255,1)');
    limbGrad.addColorStop(0.18, `rgba(${wr},${wg},${wb},0.96)`);
    limbGrad.addColorStop(0.50, `rgba(${ar},${ag},${ab},0.72)`);
    limbGrad.addColorStop(1, `rgba(${br},${bg},${bb},0.16)`);
    octx.fillStyle = limbGrad;
    octx.beginPath();
    octx.arc(mx, my, r, 0, Math.PI * 2);
    octx.fill();

    // Pitch-obsidian abyssal occulting moon (crisp deep dark contrast — ZERO milky gray haze!)
    const ox = mx - dx * r * 0.175;
    const oy = my - dy * r * 0.175;
    const or = r * 0.96;
    octx.save();
    octx.beginPath();
    octx.arc(ox, oy, or, 0, Math.PI * 2);
    octx.clip();

    const moonGrad = octx.createRadialGradient(
      ox - dx * or * 0.25,
      oy - dy * or * 0.25,
      or * 0.04,
      ox,
      oy,
      or * 1.05
    );
    moonGrad.addColorStop(0, `rgb(${Math.round(7 + br * 0.05)},${Math.round(8 + bg * 0.05)},${Math.round(16 + bb * 0.08)})`);
    moonGrad.addColorStop(0.62, '#04050b');
    moonGrad.addColorStop(1, '#020308');
    octx.fillStyle = moonGrad;
    octx.fillRect(ox - or - 1, oy - or - 1, or * 2 + 2, or * 2 + 2);

    // Subtle crisp Rayleigh chromatic refraction strictly hugging the bright eclipsed edge (leaves core deep void!)
    const rayleigh = octx.createRadialGradient(
      mx + dx * r * 0.98,
      my + dy * r * 0.98,
      or * 0.02,
      mx + dx * r * 0.80,
      my + dy * r * 0.80,
      or * 0.56
    );
    rayleigh.addColorStop(0, `rgba(${ar},${ag},${ab},0.46)`);
    rayleigh.addColorStop(0.45, `rgba(${br},${bg},${bb},0.14)`);
    rayleigh.addColorStop(1, 'rgba(3,4,9,0)');
    octx.fillStyle = rayleigh;
    octx.fillRect(ox - or - 1, oy - or - 1, or * 2 + 2, or * 2 + 2);

    // Razor subtle dark-glass specular crescent on the far shadow rim for 3D obsidian polish
    const specR = or * 0.86;
    const specAng = ang + Math.PI;
    const specSpan = 0.68;
    const specG = octx.createLinearGradient(
      ox + Math.cos(specAng - specSpan) * specR,
      oy + Math.sin(specAng - specSpan) * specR,
      ox + Math.cos(specAng + specSpan) * specR,
      oy + Math.sin(specAng + specSpan) * specR
    );
    specG.addColorStop(0, 'rgba(255,255,255,0)');
    specG.addColorStop(0.5, `rgba(${ar},${ag},${ab},0.26)`);
    specG.addColorStop(1, 'rgba(255,255,255,0)');
    octx.strokeStyle = specG;
    octx.lineWidth = Math.max(0.75, bw * 0.006);
    octx.beginPath();
    octx.arc(ox, oy, specR, specAng - specSpan, specAng + specSpan);
    octx.stroke();
    octx.restore();

    // FRONT HALF of tilted 3D orbital halo ring slicing sharply IN FRONT of the pitch-black obsidian moon!
    octx.save();
    octx.translate(mx, my);
    octx.rotate(ringTilt);
    const frontRingG = octx.createLinearGradient(-ringRx, 0, ringRx, 0);
    frontRingG.addColorStop(0, 'rgba(255,255,255,0.92)');
    frontRingG.addColorStop(0.26, `rgba(${wr},${wg},${wb},0.82)`);
    frontRingG.addColorStop(0.60, `rgba(${ar},${ag},${ab},0.56)`);
    frontRingG.addColorStop(1, `rgba(${br},${bg},${bb},0.12)`);
    // Subtle dark shadow groove beneath front ring for razor 3D depth separation
    octx.strokeStyle = 'rgba(2,3,8,0.72)';
    octx.lineWidth = Math.max(2.4, bw * 0.020);
    octx.beginPath();
    octx.ellipse(0, 1.0, ringRx, ringRy, 0, 0.04, Math.PI - 0.04);
    octx.stroke();
    // Luminous front ring filament
    octx.strokeStyle = frontRingG;
    octx.lineWidth = Math.max(1.05, bw * 0.0085);
    octx.beginPath();
    octx.ellipse(0, 0, ringRx, ringRy, 0, 0, Math.PI);
    octx.stroke();
    // Tiny twin whisper-thin parallel ring echo on bright left shoulder
    octx.strokeStyle = `rgba(${wr},${wg},${wb},0.32)`;
    octx.lineWidth = Math.max(0.55, bw * 0.0042);
    octx.beginPath();
    octx.ellipse(0, 0, ringRx * 1.12, ringRy * 1.18, 0, Math.PI * 0.58, Math.PI * 0.96);
    octx.stroke();
    octx.restore();

    // 3) Razor anime diamond-ring flare on the brightest inward tangent
    const gx = mx + dx * (r * 0.97);
    const gy = my + dy * (r * 0.97);
    const glintCore = octx.createRadialGradient(gx, gy, 0, gx, gy, r * 0.44);
    glintCore.addColorStop(0, 'rgba(255,255,255,1)');
    glintCore.addColorStop(0.24, `rgba(${wr},${wg},${wb},0.72)`);
    glintCore.addColorStop(0.58, `rgba(${ar},${ag},${ab},0.24)`);
    glintCore.addColorStop(1, 'rgba(255,255,255,0)');
    octx.fillStyle = glintCore;
    octx.beginPath();
    octx.arc(gx, gy, r * 0.44, 0, Math.PI * 2);
    octx.fill();

    const drawNeedle = (vx: number, vy: number, halfLen: number, width: number, alpha: number) => {
      const ng = octx.createLinearGradient(
        gx - vx * halfLen,
        gy - vy * halfLen,
        gx + vx * halfLen,
        gy + vy * halfLen
      );
      ng.addColorStop(0, 'rgba(255,255,255,0)');
      ng.addColorStop(0.36, `rgba(${wr},${wg},${wb},${(alpha * 0.52).toFixed(2)})`);
      ng.addColorStop(0.5, `rgba(255,255,255,${alpha.toFixed(2)})`);
      ng.addColorStop(0.64, `rgba(${wr},${wg},${wb},${(alpha * 0.52).toFixed(2)})`);
      ng.addColorStop(1, 'rgba(255,255,255,0)');
      octx.strokeStyle = ng;
      octx.lineWidth = width;
      octx.beginPath();
      octx.moveTo(gx - vx * halfLen, gy - vy * halfLen);
      octx.lineTo(gx + vx * halfLen, gy + vy * halfLen);
      octx.stroke();
    };
    octx.save();
    drawNeedle(tx, ty, r * 0.98, Math.max(1.0, bw * 0.0085), 0.96);
    drawNeedle(dx, dy, r * 0.36, Math.max(0.7, bw * 0.0055), 0.68);
    octx.restore();

    // Clean deep obsidian floor strictly across bottom plinth for crisp borderless SEALED typography
    const plinth = octx.createLinearGradient(0, bh * 0.62, 0, bh);
    plinth.addColorStop(0, 'rgba(4,5,11,0)');
    plinth.addColorStop(0.48, 'rgba(3,4,10,0.58)');
    plinth.addColorStop(1, 'rgba(2,3,8,0.90)');
    octx.fillStyle = plinth;
    octx.fillRect(0, bh * 0.62, bw, bh * 0.38);

    sharpIconCache.set(key, out);
    blit(out);
  };

  if (!url) {
    renderEclipse(null);
    return;
  }
  void fetchIconImage(url).then((img) => renderEclipse(img));
}

/** Progressive multi-step box-mipmap cover-crop portrait renderer — eliminates thin anime lineart aliasing at ANY size! */
function paintSharpPortrait(canvas: HTMLCanvasElement, url: string, cssW: number, cssH: number): void {
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  const bw = Math.max(48, Math.round(cssW * dpr));
  const bh = Math.max(48, Math.round(cssH * dpr));
  const key = `${url}@${bw}x${bh}`;

  const blit = (srcCanvas: HTMLCanvasElement) => {
    if (!canvas.isConnected) return;
    canvas.width = bw;
    canvas.height = bh;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, bw, bh);
    ctx.drawImage(srcCanvas, 0, 0, bw, bh);
    canvas.classList.add('is-painted');
  };

  const cached = sharpIconCache.get(key);
  if (cached) {
    blit(cached);
    return;
  }

  void fetchIconImage(url).then((img) => {
    if (!img || !img.naturalWidth || !img.naturalHeight) return;
    const nw = img.naturalWidth;
    const nh = img.naturalHeight;
    // Object-fit: cover centered horizontally, anchored gently at 14% top for anime face framing
    const targetAsp = bw / bh;
    const srcAsp = nw / nh;
    let sx = 0, sy = 0, sw = nw, sh = nh;
    if (srcAsp > targetAsp) {
      sw = nh * targetAsp;
      sx = (nw - sw) * 0.5;
    } else {
      sh = nw / targetAsp;
      sy = (nh - sh) * 0.14;
    }

    // Step 1: Extract exact cover crop
    let cur = document.createElement('canvas');
    cur.width = Math.max(bw, Math.round(sw));
    cur.height = Math.max(bh, Math.round(sh));
    const c0 = cur.getContext('2d');
    if (!c0) return;
    c0.imageSmoothingEnabled = true;
    c0.imageSmoothingQuality = 'high';
    c0.drawImage(img, sx, sy, sw, sh, 0, 0, cur.width, cur.height);

    // Step 2: Halve progressively until within 1.5x of target backing pixels (eliminates bilinear shimmer on small icons!)
    while (cur.width * 0.52 > bw && cur.height * 0.52 > bh) {
      const next = document.createElement('canvas');
      next.width = Math.max(bw, Math.round(cur.width * 0.5));
      next.height = Math.max(bh, Math.round(cur.height * 0.5));
      const cn = next.getContext('2d');
      if (!cn) break;
      cn.imageSmoothingEnabled = true;
      cn.imageSmoothingQuality = 'high';
      cn.drawImage(cur, 0, 0, cur.width, cur.height, 0, 0, next.width, next.height);
      cur = next;
    }

    // Step 3: Final exact DPR canvas
    const out = document.createElement('canvas');
    out.width = bw;
    out.height = bh;
    const co = out.getContext('2d');
    if (!co) return;
    co.imageSmoothingEnabled = true;
    co.imageSmoothingQuality = 'high';
    co.drawImage(cur, 0, 0, cur.width, cur.height, 0, 0, bw, bh);

    if (sharpIconCache.size >= 40) {
      const firstKey = sharpIconCache.keys().next().value;
      if (firstKey) sharpIconCache.delete(firstKey);
    }
    sharpIconCache.set(key, out);
    blit(out);
  });
}

function getTalentPalette(tal: TalentProfile): DynamicPalette {
  const cached = dynamicPalettes.get(tal.id);
  if (cached) return cached;
  return {
    accentA: tal.accentA || '#695fb4',
    accentB: tal.accentB || '#ae5174',
    accentWarm: '#e8e2ec'
  };
}

function syncPodPaletteVars(talentId: string): void {
  const pal = dynamicPalettes.get(talentId);
  if (!pal) return;
  document.querySelectorAll<HTMLElement>(`[data-pod-talent="${CSS.escape(talentId)}"]`).forEach((el) => {
    el.style.setProperty('--pod-a', pal.accentA);
    el.style.setProperty('--pod-b', pal.accentB);
    el.style.setProperty('--pod-warm', pal.accentWarm);
  });
}

function setLoaderVisible(visible: boolean, xFrac = 0.5, yFrac = 0.49): void {
  if (!loaderEl) return;
  if (visible) {
    loaderEl.style.setProperty('--loader-x', `${(xFrac * 100).toFixed(1)}%`);
    loaderEl.style.setProperty('--loader-y', `${(yFrac * 100).toFixed(1)}%`);
    loaderEl.hidden = false;
  } else {
    loaderEl.hidden = true;
  }
}

function prefetchAdjacentTalents(): void {
  if (activeMode !== 'agency' || resolvedTalents.length <= 1) return;
  const compact = isPortraitViewport() || isLowPowerDevice || isUltraLowEndMobile;
  const neighbors = [
    resolvedTalents[(activeTalentIdx + 1) % resolvedTalents.length],
    resolvedTalents[(activeTalentIdx - 1 + resolvedTalents.length) % resolvedTalents.length]
  ];
  for (const tal of neighbors) {
    if (!tal || tal.id === activeTalent?.id) continue;
    const pak = (compact && tal.mobilePakUrl) || tal.pakUrl || '';
    if (pak) prefetchPakBuffer(encodeAssetPath(pak));
  }
}

/** Clean single-surface backlit eclipse seal with upright minimal English lettering (Duo Pre-Debut rail — zero double box or tape!) */
const REAL_SEAL_HTML = `<span class="v2-real-seal" aria-hidden="true"><span class="v2-eclipse-rule"></span><span class="v2-seal-word">SEALED</span></span>`;

let activeMode: SiteMode = SITE_CONFIG.mode;
let activePhase: ResolvedPhase = 'live';
let configuredPhase: 'auto' | 'predebut' | 'live' = SITE_CONFIG.phase;
let debutAutoUnlocked = false;
let agencyLayer: AgencyLayer = 'hub';
let targetStage = 0;
let smoothStage = 0;
let duoActiveIdx: 0 | 1 = 0;
let duoProfileView: 'shared' | 'member' = 'shared';
let profileSubTab: 'identity' | 'notes' = 'identity';
let broadcastCat = 'ALL';
let broadcastCalTalent = 'ALL';
let compactCalDay = '';
let activeCalSlotKey = '';
let activeCalCanvas: HTMLCanvasElement | null = null;
let calPtrX = 0.5;
let calPtrY = 0.5;
let calPtrActive = false;
let calLastDrawMs = 0;
let lastCopyAnnouncement = '';
const copyResetTimers = new WeakMap<HTMLButtonElement, number>();

// 100% STATIC single-surface empty slot (ZERO inner box, ZERO double background, ZERO animation!)
const VACANT_BAY_HTML = `
  <div class="v2-vacant-bay" aria-hidden="true">
    <span class="v2-vacant-q">?</span>
    <span class="v2-vacant-tag">OPEN</span>
  </div>`;

const COPY_BTN_ICONS = `
  <svg class="v2-ic-copy" viewBox="0 0 24 24" aria-hidden="true">
    <rect x="9" y="9" width="11" height="11" rx="2" />
    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
  </svg>
  <svg class="v2-ic-check" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M4 12.5 9.5 18 20 6" />
  </svg>`;

function legacyCopyText(text: string): boolean {
  const prev = document.activeElement as HTMLElement | null;
  const field = Object.assign(document.createElement('textarea'), { value: text });
  field.setAttribute('readonly', '');
  field.style.cssText = 'position:fixed;inset-block-start:0;opacity:0';
  document.body.append(field);
  field.select();
  try {
    return document.execCommand('copy');
  } finally {
    field.remove();
    prev?.focus?.({ preventScroll: true });
  }
}

function reportCopyState(button: HTMLButtonElement, ok: boolean): void {
  const tip = button.nextElementSibling as HTMLElement | null;
  const prevTimer = copyResetTimers.get(button);
  if (prevTimer) window.clearTimeout(prevTimer);
  button.removeAttribute('data-copied');
  button.removeAttribute('data-failed');
  let msg = ok ? 'Copied' : 'Copy failed';
  if (msg === lastCopyAnnouncement) msg += '\u00A0';
  lastCopyAnnouncement = msg;
  if (tip) tip.textContent = '';
  void button.offsetWidth;
  button.setAttribute(ok ? 'data-copied' : 'data-failed', '');
  if (tip) requestAnimationFrame(() => (tip.textContent = msg));
  copyResetTimers.set(
    button,
    window.setTimeout(() => {
      button.removeAttribute('data-copied');
      button.removeAttribute('data-failed');
      if (tip) tip.textContent = '';
    }, 2000)
  );
}

async function performCopyCommand(button: HTMLButtonElement, target: HTMLElement): Promise<void> {
  const text = target.matches('input, textarea')
    ? (target as HTMLInputElement | HTMLTextAreaElement).value.trim()
    : (target.innerText || target.textContent || '').trim();
  if (!text) return;
  try {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      if (!legacyCopyText(text)) throw new Error('Copy failed');
    }
    reportCopyState(button, true);
  } catch {
    reportCopyState(button, false);
  }
}

if ('CommandEvent' in window) {
  document.addEventListener(
    'command',
    (ev: Event) => {
      const ce = ev as Event & { command?: string; source?: Element | null };
      if (ce.command === '--copy' && ce.source instanceof HTMLButtonElement && ev.target instanceof HTMLElement) {
        void performCopyCommand(ce.source, ev.target);
      }
    },
    true
  );
} else {
  document.addEventListener('click', (ev) => {
    if (ev.defaultPrevented) return;
    const btn = (ev.target as HTMLElement | null)?.closest<HTMLButtonElement>('button[command="--copy"]');
    if (!btn) return;
    const targetId = btn.getAttribute('commandfor');
    const target = targetId ? document.getElementById(targetId) : null;
    if (target) void performCopyCommand(btn, target);
  });
}
let resolvedTalents: TalentProfile[] = SITE_CONFIG.agency.talents.map((t) => ({ ...t }));
let activeTalentIdx = 0;
let activeTalent: TalentProfile = resolvedTalents[0];
let bootReady = false;
let elapsed = 0;
let lastTime = performance.now();
let lastCountdownSec = -1;
let lastCharCenterX = 0.5;
let lastCharCenterY = 0.47;
let lastStandHeadFrac = 0.056;
let lastStandFeetFrac = 0.942;
let lastFloatNorm = 0;
let lastCharVisible = false;
let activePulseIdx = -1;
let hasLoadedFirstModel = false;
let loaderDelayTimer = 0;
let coldSwitchDebounceTimer = 0;
let prefetchTimer = 0;
let lastPortraitArcSig = '';
let inlineVideoPlaying = false;
let inlineVideoExpanded = false;
let inlineVideoContextKey = '';
let activeVideoEl: HTMLVideoElement | null = null;
let activeInlineTheaterCfg: {
  media: { youtubeId?: string; videoUrl?: string; videoTitle?: string; liveVideoTitle?: string };
  defaultTitle: string;
} | null = null;
let bgNeedsOnePaint = false;

// WebAudio voice sample analyzer for live mouth-sync
let audioCtx: AudioContext | null = null;
let analyser: AnalyserNode | null = null;
let freqBins = new Uint8Array(64);
let activeAudioEl: HTMLAudioElement | null = null;
let activeCueId = '';
let simCueTimer = 0;

const isHubView = (): boolean => activeMode === 'agency' && agencyLayer === 'hub';
const isAgencyStandView = (): boolean => isHubView() && targetStage === 0;
const maxStageForView = (): number => (isHubView() ? 2 : 3);

function esc(s: unknown): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getDuoPartners(): [TalentProfile, TalentProfile] {
  const a = resolvedTalents.find((t) => t.id === SITE_CONFIG.duo.partnerIds[0]) ?? resolvedTalents[0];
  const b = resolvedTalents.find((t) => t.id === SITE_CONFIG.duo.partnerIds[1]) ?? resolvedTalents[1] ?? a;
  return [a, b];
}

function getActiveTalent(): TalentProfile {
  if (activeMode === 'duo') return getDuoPartners()[duoActiveIdx];
  return activeTalent ?? resolvedTalents[0];
}

function getActiveSlot() {
  if (activeMode === 'duo' && duoActiveIdx === 1 && live2d.secondarySlot.model) return live2d.secondarySlot;
  return live2d.primarySlot;
}

function getActivePalette(): DynamicPalette {
  const cur = getActiveTalent();
  if (activeMode === 'duo' && duoProfileView === 'shared' && targetStage === 0) {
    const p1 = dynamicPalettes.get(getDuoPartners()[0].id);
    const p2 = dynamicPalettes.get(getDuoPartners()[1].id);
    return {
      accentA: p1?.accentA || SITE_CONFIG.duo.accentA || cur.accentA || '#c8373b',
      accentB: p2?.accentA || SITE_CONFIG.duo.accentB || cur.accentB || '#9fa4c4',
      accentWarm: p1?.accentWarm || '#f3e7dc'
    };
  }
  const slot = getActiveSlot();
  if (slot.model && slot.talentId === cur.id) {
    return { accentA: slot.accentA, accentB: slot.accentB, accentWarm: slot.accentWarm };
  }
  const cached = dynamicPalettes.get(cur.id);
  if (cached) return cached;
  return {
    accentA: cur.accentA || '#c8373b',
    accentB: cur.accentB || '#9fa4c4',
    accentWarm: '#f3e7dc'
  };
}

function syncAccentVars(): void {
  const pal = getActivePalette();
  const root = document.documentElement.style;
  root.setProperty('--accent-a', pal.accentA);
  root.setProperty('--accent-b', pal.accentB);
  root.setProperty('--accent-warm', pal.accentWarm);
}

// Persistent localStorage palette cache keyed by portrait/icon URL so repeat loads apply the model's real pixel colors in 0ms!
const PAL_CACHE_KEY = 'v2_model_pal_cache_v1';
let palettePrimed = false;
let duoSecondaryPromise: Promise<boolean> | null = null;
let duoSecondaryToken = 0;

function readCachedIconPalette(iconKey: string): DynamicPalette | null {
  if (!iconKey) return null;
  try {
    const raw = window.localStorage.getItem(PAL_CACHE_KEY);
    if (!raw) return null;
    const map = JSON.parse(raw) as Record<string, DynamicPalette>;
    const hit = map?.[iconKey];
    if (hit && hit.accentA && hit.accentB && hit.accentWarm) return hit;
  } catch {
    // Ignore storage errors
  }
  return null;
}

function writeCachedIconPalette(iconKey: string, pal: DynamicPalette): void {
  if (!iconKey) return;
  try {
    const raw = window.localStorage.getItem(PAL_CACHE_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, DynamicPalette>) : {};
    map[iconKey] = pal;
    const keys = Object.keys(map);
    if (keys.length > 24) delete map[keys[0]];
    window.localStorage.setItem(PAL_CACHE_KEY, JSON.stringify(map));
  } catch {
    // Ignore quota/storage errors
  }
}

/** Pre-extract fast initial palette directly from each talent's portrait pixels so colors match the model BEFORE .pak loads! */
function primeTalentPaletteFromIcon(tal: TalentProfile): Promise<DynamicPalette | null> {
  if (!tal) return Promise.resolve(null);
  const existing = dynamicPalettes.get(tal.id);
  if (existing) return Promise.resolve(existing);
  if (!tal.iconUrl) return Promise.resolve(null);

  const encUrl = encodeAssetPath(tal.iconUrl);
  const stored = readCachedIconPalette(encUrl);
  if (stored) {
    dynamicPalettes.set(tal.id, stored);
    syncPodPaletteVars(tal.id);
    if (getActiveTalent()?.id === tal.id) syncAccentVars();
    return Promise.resolve(stored);
  }

  return extractDynamicModelPalette(encUrl, tal.accentA || '#695fb4', tal.accentB || '#ae5174')
    .then((pal) => {
      if (!dynamicPalettes.has(tal.id)) {
        dynamicPalettes.set(tal.id, pal);
        writeCachedIconPalette(encUrl, pal);
        syncPodPaletteVars(tal.id);
        if (getActiveTalent()?.id === tal.id) syncAccentVars();
      }
      return dynamicPalettes.get(tal.id) ?? pal;
    })
    .catch(() => null);
}

function getActiveDebutTimestamp(): string {
  if (activeMode === 'duo') return SITE_CONFIG.duo.debutTimestamp || SITE_CONFIG.debutTimestamp;
  return activeTalent?.debutTimestamp || SITE_CONFIG.debutTimestamp;
}

function getDebutRemainingMs(): number {
  const iso = getActiveDebutTimestamp();
  if (!iso) return 0;
  const T = getTemporal();
  if (T) {
    try {
      const target = T.Instant.from(iso);
      const now = T.Now.instant();
      return Math.max(0, target.epochMilliseconds - now.epochMilliseconds);
    } catch {
      // Fallback below
    }
  }
  const targetMs = Date.parse(iso);
  return Number.isFinite(targetMs) ? Math.max(0, targetMs - Date.now()) : 0;
}

function getCountdownParts(): { d: string; h: string; m: string; s: string } {
  const rem = Math.floor(getDebutRemainingMs() / 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return {
    d: pad(Math.floor(rem / 86400)),
    h: pad(Math.floor((rem % 86400) / 3600)),
    m: pad(Math.floor((rem % 3600) / 60)),
    s: pad(rem % 60)
  };
}

function formatDebutWorldwide(): { localDate: string; localTime: string; localTz: string; utcLabel: string; epochMs: number } | null {
  const iso = getActiveDebutTimestamp();
  const ms = Date.parse(iso || '');
  if (!Number.isFinite(ms)) return null;
  const d = new Date(ms);
  const visitorTz = getVisitorTimeZone();
  const localDate = new Intl.DateTimeFormat(undefined, {
    timeZone: visitorTz,
    weekday: 'short',
    month: 'short',
    day: '2-digit',
    year: 'numeric'
  })
    .format(d)
    .toUpperCase();
  const localTime = new Intl.DateTimeFormat(undefined, {
    timeZone: visitorTz,
    ...getClockFormatOpts()
  }).format(d);
  const localTz = getTimeZoneShortAt(ms, visitorTz);
  const utcLabel = `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')} UTC`;
  return { localDate, localTime, localTz, utcLabel, epochMs: ms };
}

function downloadDebutIcs(): void {
  const info = formatDebutWorldwide();
  if (!info) return;
  const startUtc = new Date(info.epochMs);
  const endUtc = new Date(info.epochMs + 2 * 3600 * 1000);
  const fmt = (d: Date) =>
    `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}T${String(
      d.getUTCHours()
    ).padStart(2, '0')}${String(d.getUTCMinutes()).padStart(2, '0')}00Z`;
  const who =
    activeMode === 'agency' && isHubView()
      ? SITE_CONFIG.agency.name
      : activeMode === 'duo'
      ? `${SITE_CONFIG.duo.unitFirst} ${SITE_CONFIG.duo.unitLast}`.trim()
      : `${getActiveTalent().firstName} ${getActiveTalent().lastName}`.trim();
  const clean = (s: string) => s.replace(/[\r\n]+/g, ' ').replace(/([,;\\])/g, '\\$1');
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//VTuber Stage v2//Official Debut//EN',
    'BEGIN:VEVENT',
    `UID:debut-${info.epochMs}@vtuber-stage-v2`,
    `DTSTAMP:${fmt(new Date())}`,
    `DTSTART:${fmt(startUtc)}`,
    `DTEND:${fmt(endUtc)}`,
    `SUMMARY:${clean(`${who} — Official Debut Stream`)}`,
    `DESCRIPTION:${clean(`Official live debut showcase for ${who}. Weekly schedule and full showcase unlock live.`)}`,
    'END:VEVENT',
    'END:VCALENDAR'
  ].join('\r\n');
  const blob = new Blob([lines], { type: 'text/calendar;charset=utf-8' });
  const href = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = href;
  a.download = `${who.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-debut.ics`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(href), 2500);
}

function renderPredebutScheduleHtml(compact: boolean): string {
  const info = formatDebutWorldwide();
  const whenHtml = info
    ? `<div class="v2-pd-sched-meta">
         <div class="v2-pd-sched-stat"><span class="v2-spec-lbl">DEBUT DATE</span><span class="v2-pd-sched-val">${esc(info.localDate)}</span></div>
         <div class="v2-pd-sched-stat"><span class="v2-spec-lbl">YOUR LOCAL TIME</span><span class="v2-pd-sched-val is-hi">${esc(info.localTime)} <small>${esc(info.localTz)}</small></span></div>
         <div class="v2-pd-sched-stat"><span class="v2-spec-lbl">WORLDWIDE</span><span class="v2-pd-sched-val">${esc(info.utcLabel)}</span></div>
       </div>`
    : '';
  return `
    <section class="v2-pd-sched ${compact ? 'is-compact' : ''}" aria-label="Pre-debut schedule status">
      <div class="v2-pd-sched-head">
        <div class="v2-pd-sched-copy">
          <span class="v2-pd-sched-kicker">PRE-DEBUT SCHEDULE LOCK</span>
          <h3 class="v2-pd-sched-title">WEEKLY SCHEDULE UNLOCKS AT DEBUT</h3>
          <p class="v2-pd-sched-sub">Full weekly streams reveal automatically when the debut countdown finishes.</p>
        </div>
        ${
          info
            ? `<button type="button" class="v2-action-link v2-aura-btn is-primary v2-pd-ics-btn" data-v2-debut-ics>SAVE DEBUT DATE</button>`
            : ''
        }
      </div>
      ${whenHtml}
    </section>`;
}

/** Automatically unlock the entire site from Pre-Debut -> Live the exact second the countdown hits 00:00:00:00! */
function unlockDebutLiveNow(): void {
  if (debutAutoUnlocked || activePhase === 'live') return;
  debutAutoUnlocked = true;
  activePhase = 'live';
  bgTimerEl.hidden = true;
  stageRenderer.setTimerCutout(0, 0, 0, 0);
  const pal = getActivePalette();
  stageRenderer.triggerRipple(0.5, 0.48, 1.35);
  spawnAuraBurst(window.innerWidth * 0.5, window.innerHeight * 0.48, {
    accentA: pal.accentA,
    accentB: pal.accentB,
    accentWarm: pal.accentWarm,
    sparks: 16,
    scale: 3.4,
    isCrest: true
  });
  renderTopBar();
  renderOrbitalArc();
  renderRosterStrip();
  syncHeroBackgroundType(true);
  renderStageUi(true);
}

function renderCountdownUnitsHtml(parts = getCountdownParts()): string {
  return `
    <div class="v2-bg-timer-row">
      <div class="v2-bg-timer-unit"><span class="v2-bg-timer-num">${parts.d}</span><span class="v2-bg-timer-lbl">DAYS</span></div>
      <span class="v2-bg-timer-sep" aria-hidden="true"></span>
      <div class="v2-bg-timer-unit"><span class="v2-bg-timer-num">${parts.h}</span><span class="v2-bg-timer-lbl">HRS</span></div>
      <span class="v2-bg-timer-sep" aria-hidden="true"></span>
      <div class="v2-bg-timer-unit"><span class="v2-bg-timer-num">${parts.m}</span><span class="v2-bg-timer-lbl">MIN</span></div>
      <span class="v2-bg-timer-sep" aria-hidden="true"></span>
      <div class="v2-bg-timer-unit"><span class="v2-bg-timer-num">${parts.s}</span><span class="v2-bg-timer-lbl">SEC</span></div>
    </div>`;
}

/** Position the grand shader-styled Pre-Debut countdown inside the open empty space of the current section */
function syncPredebutTimerPlacement(forcePaint = false): void {
  const portrait = isPortraitViewport();
  const hideOnForm = !isHubView() && targetStage === 1; // FORM already shows the huge hero inline countdown
  const inlineHubHeader = isHubView() && targetStage > 0; // Broadcast & Agency host countdown right inside their header!
  const hideOnCinema = inlineVideoExpanded;
  const showOverlay = activePhase === 'predebut' && !hideOnForm && !inlineHubHeader && !hideOnCinema;
  stageRenderer.setPortraitTopTimer(Boolean(showOverlay && portrait && isAgencyStandView()));

  const sec = Math.floor(Date.now() / 1000);
  const shouldTick = activePhase === 'predebut' && (forcePaint || sec !== lastCountdownSec || !bgTimerEl.firstElementChild);
  if (shouldTick) {
    lastCountdownSec = sec;
    // In `auto` phase, unlock Live mode automatically the instant the worldwide debut countdown reaches zero!
    if (configuredPhase === 'auto' && getDebutRemainingMs() <= 0) {
      unlockDebutLiveNow();
      return;
    }
    const parts = getCountdownParts();
    const units = renderCountdownUnitsHtml(parts);
    const cdInline = document.getElementById('v2-live-countdown');
    if (cdInline) cdInline.innerHTML = units;
    const cdHub = document.getElementById('v2-hub-inline-timer');
    if (cdHub) cdHub.innerHTML = `<span class="v2-bg-timer-kicker">DEBUT COUNTDOWN</span>${units}`;
    if (showOverlay) {
      bgTimerEl.innerHTML = `<span class="v2-bg-timer-glow" aria-hidden="true"></span><span class="v2-bg-timer-kicker">DEBUT COUNTDOWN</span>${units}`;
    }
  }

  if (!showOverlay) {
    if (!bgTimerEl.hidden) bgTimerEl.hidden = true;
    stageRenderer.setTimerCutout(0, 0, 0, 0);
    return;
  }

  const hasRail = !portrait && activeMode === 'duo' && !isHubView();
  let pos: 'hub-left' | 'bottom-right' | 'bottom-left' = 'hub-left';
  let compact = false;

  if (isAgencyStandView()) {
    pos = 'hub-left';
    compact = false;
  } else if (isHubView()) {
    pos = 'bottom-right';
    compact = true;
  } else if (targetStage === 3) {
    pos = 'bottom-left';
    compact = true;
  } else {
    pos = 'bottom-right';
    compact = true;
  }

  bgTimerEl.dataset.pos = pos;
  bgTimerEl.classList.toggle('is-compact', compact);
  bgTimerEl.classList.toggle('has-rail', pos === 'bottom-right' && hasRail);
  bgTimerEl.hidden = false;

  // Feed exact bounding cutout to WebGL2 halftone so dots feather neatly around the countdown!
  const r = bgTimerEl.getBoundingClientRect();
  const W = Math.max(1, window.innerWidth);
  const H = Math.max(1, window.innerHeight);
  if (r.width > 10 && r.height > 10) {
    stageRenderer.setTimerCutout(
      (r.left + r.width * 0.5) / W,
      (r.top + r.height * 0.5) / H,
      (r.width * 0.5 + 34) / W,
      (r.height * 0.5 + 24) / H
    );
  }
}

/* ==================== WORLDWIDE DST-SAFE TIMEZONE ENGINE (TEMPORAL + INTL) ==================== */
interface TemporalDurationLike {
  sign: number;
  years?: number;
  months?: number;
  weeks?: number;
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
  toLocaleString(locales?: string | string[], options?: Record<string, unknown>): string;
}

interface TemporalInstantLike {
  epochMilliseconds: number;
  until(other: TemporalInstantLike, options?: Record<string, unknown>): TemporalDurationLike;
  toZonedDateTimeISO(tz: string): TemporalZonedDateTimeLike;
}

interface TemporalZonedDateTimeLike {
  epochMilliseconds: number;
  year: number;
  month: number;
  day: number;
  dayOfWeek: number; // 1=Mon..7=Sun
  hour: number;
  minute: number;
  timeZoneId: string;
  add(duration: Record<string, number>): TemporalZonedDateTimeLike;
  subtract(duration: Record<string, number>): TemporalZonedDateTimeLike;
  withPlainTime(time: { hour: number; minute: number; second?: number }, options?: Record<string, unknown>): TemporalZonedDateTimeLike;
  withTimeZone(tz: string): TemporalZonedDateTimeLike;
  until(other: TemporalZonedDateTimeLike, options?: Record<string, unknown>): TemporalDurationLike;
  toLocaleString(locales?: string | string[], options?: Intl.DateTimeFormatOptions): string;
}

interface TemporalLike {
  Now: {
    instant(): TemporalInstantLike;
    zonedDateTimeISO(tz?: string): TemporalZonedDateTimeLike;
    timeZoneId(): string;
  };
  Instant: {
    from(iso: string): TemporalInstantLike;
    fromEpochMilliseconds(ms: number): TemporalInstantLike;
  };
  ZonedDateTime: {
    from(input: string | Record<string, unknown>, options?: Record<string, unknown>): TemporalZonedDateTimeLike;
  };
  Duration: {
    from(input: Record<string, number>): TemporalDurationLike;
  };
}

interface V2ScheduleSettings {
  enableSpecials: boolean;
  autoDetectSpecials: boolean;
  specialDays: string[];
  sourceTimeZone: string;
  clockFormat: 'auto' | '12h' | '24h';
  showScheduleInPredebut: boolean;
}

const v2ScheduleSettings: V2ScheduleSettings = {
  enableSpecials: true,
  autoDetectSpecials: true,
  specialDays: [],
  sourceTimeZone: 'UTC',
  clockFormat: 'auto',
  showScheduleInPredebut: false
};

function getTemporal(): TemporalLike | null {
  return (globalThis as unknown as { Temporal?: TemporalLike }).Temporal ?? null;
}

function getVisitorTimeZone(): string {
  try {
    const T = getTemporal();
    if (T) return T.Now.timeZoneId();
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

function readHtmlScheduleOverrides(): void {
  const ds = document.body?.dataset;
  if (!ds) return;
  const flag = (ds.specialStreams || '').trim().toLowerCase();
  if (flag === 'off' || flag === 'false' || flag === '0') {
    v2ScheduleSettings.enableSpecials = false;
  } else if (flag === 'on' || flag === 'true' || flag === '1') {
    v2ScheduleSettings.enableSpecials = true;
  }
  const daysRaw = (ds.specialDays || '').trim();
  if (daysRaw) {
    v2ScheduleSettings.specialDays = daysRaw
      .split(/[\s,;|]+/)
      .map((s) => s.trim().toUpperCase().slice(0, 3))
      .filter((k) => k in DAY_ORDER);
  }
  const pdSched = (ds.predebutSchedule || '').trim().toLowerCase();
  if (pdSched === 'on' || pdSched === 'true' || pdSched === '1') {
    v2ScheduleSettings.showScheduleInPredebut = true;
  } else if (pdSched === 'off' || pdSched === 'false' || pdSched === '0') {
    v2ScheduleSettings.showScheduleInPredebut = false;
  }
}

let temporalLoadStarted = false;
function ensureTemporalSupport(): void {
  if (temporalLoadStarted || getTemporal()) return;
  temporalLoadStarted = true;
  void (async () => {
    try {
      const polyUrl = 'https://esm.sh/temporal-polyfill';
      const mod = (await import(/* @vite-ignore */ polyUrl)) as {
        Temporal?: TemporalLike;
        toTemporalInstant?: unknown;
      };
      if (mod?.Temporal) {
        (globalThis as unknown as { Temporal?: TemporalLike }).Temporal = mod.Temporal;
        if (mod.toTemporalInstant && !(Date.prototype as unknown as { toTemporalInstant?: unknown }).toTemporalInstant) {
          (Date.prototype as unknown as { toTemporalInstant?: unknown }).toTemporalInstant = mod.toTemporalInstant;
        }
        if (bootReady && !stageUiEl.hidden) {
          syncPredebutTimerPlacement(true);
          refreshCalendarSectionInPlace();
        }
      }
    } catch {
      // Offline / restricted CSP safely uses native Intl IANA timezone math below
    }
  })();
}

function getClockFormatOpts(): Intl.DateTimeFormatOptions {
  if (v2ScheduleSettings.clockFormat === '12h') return { hour: 'numeric', minute: '2-digit', hour12: true };
  if (v2ScheduleSettings.clockFormat === '24h') return { hour: '2-digit', minute: '2-digit', hour12: false };
  return { hour: 'numeric', minute: '2-digit' };
}

function getTimeZoneShortAt(epochMs: number, tz = getVisitorTimeZone()): string {
  try {
    const parts = new Intl.DateTimeFormat(undefined, { timeZone: tz, timeZoneName: 'short' }).formatToParts(new Date(epochMs));
    return parts.find((p) => p.type === 'timeZoneName')?.value || 'LOCAL';
  } catch {
    return 'LOCAL';
  }
}

function getLocalTzShort(): string {
  return getTimeZoneShortAt(Date.now());
}

/**
 * Converts a recurring weekly schedule entry (authored in UTC or any IANA timezone)
 * to the visitor's own local timezone, handling DST transitions AND midnight day-rollover!
 */
function resolveWeeklyStreamOccurrence(opts: {
  sourceDay: string;
  hour: number;
  minute: number;
  sourceTz: string;
  isoStart?: string;
}): {
  startEpochMs: number;
  localDay: string;
  localDayIndex: number;
  localTimeLabel: string;
  localDateLabel: string;
  localTzShort: string;
  utcDay: string;
  utcTimeLabel: string;
  shiftedDay: boolean;
} {
  const visitorTz = getVisitorTimeZone();
  const srcDayIdx = DAY_ORDER[opts.sourceDay] ?? 0;
  const srcTz = opts.sourceTz || 'UTC';
  const T = getTemporal();

  let startEpochMs = Date.now();
  let localDayIdx = srcDayIdx;
  let localTimeLabel = '';
  let localDateLabel = '';
  let localTzShort = getLocalTzShort();
  let utcDay = opts.sourceDay;
  let utcTimeLabel = formatUtcRef(opts.hour, opts.minute);

  if (T) {
    try {
      let zdtSource: TemporalZonedDateTimeLike;
      if (opts.isoStart) {
        zdtSource = T.Instant.from(opts.isoStart).toZonedDateTimeISO(srcTz);
      } else {
        const nowInSrc = T.Now.zonedDateTimeISO(srcTz);
        const mondayInSrc = nowInSrc.subtract({ days: nowInSrc.dayOfWeek - 1 });
        const targetDayInSrc = mondayInSrc.add({ days: srcDayIdx });
        zdtSource = targetDayInSrc.withPlainTime(
          { hour: opts.hour, minute: opts.minute, second: 0 },
          { disambiguation: 'compatible' }
        );
      }
      const zdtLocal = zdtSource.withTimeZone(visitorTz);
      const zdtUtc = zdtSource.withTimeZone('UTC');
      startEpochMs = zdtLocal.epochMilliseconds;
      localDayIdx = (zdtLocal.dayOfWeek - 1 + 7) % 7;
      localTimeLabel = zdtLocal.toLocaleString(undefined, getClockFormatOpts());
      localDateLabel = zdtLocal.toLocaleString(undefined, { weekday: 'short', month: 'short', day: '2-digit' }).toUpperCase();
      localTzShort = getTimeZoneShortAt(startEpochMs, visitorTz);
      utcDay = WEEK_META[(zdtUtc.dayOfWeek - 1 + 7) % 7]?.key || opts.sourceDay;
      utcTimeLabel = `${String(zdtUtc.hour).padStart(2, '0')}:${String(zdtUtc.minute).padStart(2, '0')} UTC`;
      const localDay = WEEK_META[localDayIdx]?.key || opts.sourceDay;
      return {
        startEpochMs,
        localDay,
        localDayIndex: localDayIdx,
        localTimeLabel,
        localDateLabel,
        localTzShort,
        utcDay,
        utcTimeLabel,
        shiftedDay: localDay !== utcDay
      };
    } catch {
      // Fall through to Intl IANA fallback
    }
  }

  // Accurate Intl IANA fallback (works synchronously before polyfill finishes or when offline)
  const computeEpochForSourceTz = (): number => {
    if (opts.isoStart) {
      const parsed = Date.parse(opts.isoStart);
      if (Number.isFinite(parsed)) return parsed;
    }
    const now = new Date();
    const getPartsInTz = (ms: number, tz: string) => {
      const ps = new Intl.DateTimeFormat('en-US', {
        timeZone: tz,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        weekday: 'short',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23'
      }).formatToParts(new Date(ms));
      const g = (tp: string) => ps.find((p) => p.type === tp)?.value || '';
      return {
        year: Number(g('year')),
        month: Number(g('month')),
        day: Number(g('day')),
        weekday: g('weekday').toUpperCase().slice(0, 3),
        hour: Number(g('hour')) % 24,
        minute: Number(g('minute'))
      };
    };
    const curSrc = getPartsInTz(now.getTime(), srcTz);
    const curSrcDayIdx = DAY_ORDER[curSrc.weekday] ?? 0;
    const baseDayUtc = Date.UTC(curSrc.year, curSrc.month - 1, curSrc.day + (srcDayIdx - curSrcDayIdx), opts.hour, opts.minute, 0);
    if (srcTz.toUpperCase() === 'UTC' || srcTz.toUpperCase() === 'GMT') return baseDayUtc;
    // Two-pass fixed-point offset solve handles DST transitions accurately in any IANA zone
    let guess = baseDayUtc;
    for (let i = 0; i < 2; i++) {
      const sp = getPartsInTz(guess, srcTz);
      const renderedUtc = Date.UTC(sp.year, sp.month - 1, sp.day, sp.hour, sp.minute, 0);
      guess += baseDayUtc - renderedUtc;
    }
    return guess;
  };

  startEpochMs = computeEpochForSourceTz();
  const evDate = new Date(startEpochMs);
  const wdLocal = new Intl.DateTimeFormat('en-US', { timeZone: visitorTz, weekday: 'short' }).format(evDate).toUpperCase().slice(0, 3);
  localDayIdx = DAY_ORDER[wdLocal] ?? srcDayIdx;
  localTimeLabel = new Intl.DateTimeFormat(undefined, { timeZone: visitorTz, ...getClockFormatOpts() }).format(evDate);
  localDateLabel = new Intl.DateTimeFormat(undefined, {
    timeZone: visitorTz,
    weekday: 'short',
    month: 'short',
    day: '2-digit'
  })
    .format(evDate)
    .toUpperCase();
  localTzShort = getTimeZoneShortAt(startEpochMs, visitorTz);
  const wdUtc = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short' }).format(evDate).toUpperCase().slice(0, 3);
  utcDay = wdUtc in DAY_ORDER ? wdUtc : opts.sourceDay;
  utcTimeLabel = `${String(evDate.getUTCHours()).padStart(2, '0')}:${String(evDate.getUTCMinutes()).padStart(2, '0')} UTC`;
  const localDay = WEEK_META[localDayIdx]?.key || opts.sourceDay;
  return {
    startEpochMs,
    localDay,
    localDayIndex: localDayIdx,
    localTimeLabel,
    localDateLabel,
    localTzShort,
    utcDay,
    utcTimeLabel,
    shiftedDay: localDay !== utcDay
  };
}

function getBroadcastCategories(): string[] {
  const seen = new Set<string>(['ALL']);
  const out = ['ALL'];
  for (const n of SITE_CONFIG.agency.news ?? []) {
    const c = String(n.category || '').trim().toUpperCase();
    if (c && !seen.has(c)) {
      seen.add(c);
      out.push(c);
    }
  }
  return out;
}

type V2ScheduleInput = ScheduleItem & {
  special?: boolean;
  featured?: boolean;
  tier?: 'special' | 'normal';
  tag?: string;
  badge?: string;
  category?: string;
  description?: string;
  duration?: string;
  url?: string;
  platform?: string;
  collab?: string[];
  timeZone?: string;
  hour?: number;
  minute?: number;
  isoStart?: string;
};

interface CalendarEventItem {
  key: string;
  day: string;
  dayIndex: number;
  sourceDay: string;
  startEpochMs: number;
  utcHour: number;
  utcMinute: number;
  localTimeLabel: string;
  localDateLabel: string;
  localTzShort: string;
  utcDay: string;
  utcTimeLabel: string;
  shiftedDay: boolean;
  show: string;
  talent: string;
  talentFullName: string;
  talentId: string;
  talentIdx: number;
  iconUrl: string;
  accentA: string;
  accentB: string;
  accentWarm: string;
  isSpecial: boolean;
  specialBadge: string;
  category: string;
  summary: string;
  duration: string;
  watchUrl: string;
  watchLabel: string;
  collab: string[];
}

const WEEK_META = [
  { key: 'MON', full: 'Monday', jp: '月' },
  { key: 'TUE', full: 'Tuesday', jp: '火' },
  { key: 'WED', full: 'Wednesday', jp: '水' },
  { key: 'THU', full: 'Thursday', jp: '木' },
  { key: 'FRI', full: 'Friday', jp: '金' },
  { key: 'SAT', full: 'Saturday', jp: '土' },
  { key: 'SUN', full: 'Sunday', jp: '日' }
] as const;

const DAY_ORDER: Record<string, number> = { MON: 0, TUE: 1, WED: 2, THU: 3, FRI: 4, SAT: 5, SUN: 6 };

const MARQUEE_RE =
  /unarchived|premiere|debut|concert|3d|showcase|birthday|anniversary|milestone|tournament|special|original\s*song|cover\s*release|marathon|finale|boss|relay|late\s*night\s*karaoke|variety\s*co-?op|outfit\s*reveal/i;

function resolvePrimaryWatchChannel(links?: Array<{ label: string; url: string }>): { url: string; label: string } {
  const list = Array.isArray(links) ? links.filter((l) => l && l.url && /^https?:\/\//i.test(l.url.trim())) : [];
  const preferred =
    list.find((l) => /youtube|youtu\.be/i.test(`${l.label} ${l.url}`)) ||
    list.find((l) => /twitch/i.test(`${l.label} ${l.url}`)) ||
    list.find((l) => /bilibili/i.test(`${l.label} ${l.url}`)) ||
    list[0];
  if (!preferred) return { url: '', label: 'OFFICIAL CHANNEL' };
  const hay = `${preferred.label} ${preferred.url}`.toLowerCase();
  const label = /youtube|youtu\.be/.test(hay)
    ? 'WATCH ON YOUTUBE'
    : /twitch/.test(hay)
    ? 'WATCH ON TWITCH'
    : /bilibili/.test(hay)
    ? 'WATCH ON BILIBILI'
    : `OPEN ${preferred.label.toUpperCase()}`;
  return { url: preferred.url.trim(), label };
}

function enrichScheduleItem(
  rawIn: ScheduleItem,
  opts: {
    key: string;
    talent: string;
    talentFullName: string;
    talentId: string;
    talentIdx: number;
    iconUrl: string;
    accentA: string;
    accentB: string;
    accentWarm: string;
    links?: Array<{ label: string; url: string }>;
  }
): CalendarEventItem {
  const raw = rawIn as V2ScheduleInput;
  const sourceDay = String(raw.day || '').trim().toUpperCase().slice(0, 3);
  const title = String(raw.show || 'STREAM').trim();
  const low = title.toLowerCase();

  const sourceTz = (raw.timeZone || v2ScheduleSettings.sourceTimeZone || 'UTC').trim() || 'UTC';
  const srcHour = typeof raw.hour === 'number' ? raw.hour : raw.utcHour;
  const srcMinute = typeof raw.minute === 'number' ? raw.minute : raw.utcMinute;
  const occ = resolveWeeklyStreamOccurrence({
    sourceDay,
    hour: srcHour,
    minute: srcMinute,
    sourceTz,
    isoStart: raw.isoStart
  });

  const explicitOff = raw.special === false || raw.featured === false || raw.tier === 'normal';
  const explicitOn = raw.special === true || raw.featured === true || raw.tier === 'special';
  const dayOverrideOn =
    v2ScheduleSettings.specialDays.length > 0 &&
    (v2ScheduleSettings.specialDays.includes(sourceDay) || v2ScheduleSettings.specialDays.includes(occ.localDay));
  const autoMatch = v2ScheduleSettings.autoDetectSpecials && MARQUEE_RE.test(title);
  const isSpecial = !v2ScheduleSettings.enableSpecials
    ? false
    : explicitOff
    ? false
    : explicitOn || dayOverrideOn || autoMatch;

  let category = raw.category?.trim().toUpperCase() || 'LIVESTREAM';
  let specialBadge = (raw.badge || raw.tag || '').trim().toUpperCase();
  let duration = raw.duration?.trim().toUpperCase() || '~2 HRS';
  let summary = raw.description?.trim() || '';

  if (/unarchived/.test(low)) {
    category = raw.category?.trim().toUpperCase() || 'SINGING';
    if (!specialBadge) specialBadge = 'UNARCHIVED';
    if (!raw.duration) duration = '~2.5 HRS';
    if (!summary) summary = `Live singing session with ${opts.talent}. No replay will be saved after the stream ends.`;
  } else if (/karaoke|sing|acoustic|concert/.test(low)) {
    category = raw.category?.trim().toUpperCase() || 'MUSIC';
    if (!specialBadge && isSpecial) specialBadge = 'SPECIAL';
    if (!raw.duration) duration = '~2 HRS';
    if (!summary) summary = `Live singing and song requests with ${opts.talent}.`;
  } else if (/co-?op|collab|relay|party/.test(low)) {
    category = raw.category?.trim().toUpperCase() || 'COLLAB';
    if (!specialBadge && isSpecial) specialBadge = 'COLLAB';
    if (!raw.duration) duration = '~3 HRS';
    if (!summary) summary = `Group multiplayer stream hosted by ${opts.talent}.`;
  } else if (/horror|spooky|ghost/.test(low)) {
    category = raw.category?.trim().toUpperCase() || 'HORROR';
    if (!specialBadge && isSpecial) specialBadge = 'SPECIAL';
    if (!raw.duration) duration = '~2.5 HRS';
    if (!summary) summary = `Late-night indie horror game playthrough with ${opts.talent}.`;
  } else if (/fps|ranked|valorant|apex|tournament/.test(low)) {
    category = raw.category?.trim().toUpperCase() || 'GAMING';
    if (!specialBadge && isSpecial) specialBadge = 'TOURNAMENT';
    if (!raw.duration) duration = '~3 HRS';
    if (!summary) summary = `Ranked matches with ${opts.talent}.`;
  } else if (/rpg|story|playthrough|adventure/.test(low)) {
    category = raw.category?.trim().toUpperCase() || 'STORY GAME';
    if (!specialBadge && isSpecial) specialBadge = 'SPECIAL';
    if (!raw.duration) duration = '~3 HRS';
    if (!summary) summary = `Story playthrough with ${opts.talent}. Please keep chat spoiler-free.`;
  } else if (/draw|art|sketch|review/.test(low)) {
    category = raw.category?.trim().toUpperCase() || 'ART';
    if (!specialBadge && isSpecial) specialBadge = 'SPECIAL';
    if (!raw.duration) duration = '~2 HRS';
    if (!summary) summary = `Drawing and fan art hangout with ${opts.talent}.`;
  } else if (/watchalong|movie|anime/.test(low)) {
    category = raw.category?.trim().toUpperCase() || 'WATCHALONG';
    if (!specialBadge && isSpecial) specialBadge = 'WATCHALONG';
    if (!raw.duration) duration = '~2 HRS';
    if (!summary) summary = `Watchalong with ${opts.talent}. Sync your player to the on-screen timer.`;
  } else if (/talk|chat|q&a|zatsu|morning|sunday/.test(low)) {
    category = raw.category?.trim().toUpperCase() || 'CHATTING';
    if (!raw.duration) duration = '~1.5 HRS';
    if (!summary) summary = `Casual chatting and Q&A with ${opts.talent}.`;
  } else {
    if (!specialBadge && isSpecial) specialBadge = 'SPECIAL';
    if (!summary) summary = `Live stream with ${opts.talent}.`;
  }

  if (isSpecial && !specialBadge) specialBadge = 'SPECIAL';

  const fallbackWatch = resolvePrimaryWatchChannel(opts.links);
  const watchUrl = raw.url && /^https?:\/\//i.test(raw.url.trim()) ? raw.url.trim() : fallbackWatch.url;
  const watchLabel = raw.platform?.trim()
    ? `WATCH ON ${raw.platform.trim().toUpperCase()}`
    : fallbackWatch.label;

  return {
    key: opts.key,
    day: occ.localDay,
    dayIndex: occ.localDayIndex,
    sourceDay,
    startEpochMs: occ.startEpochMs,
    utcHour: raw.utcHour,
    utcMinute: raw.utcMinute,
    localTimeLabel: occ.localTimeLabel,
    localDateLabel: occ.localDateLabel,
    localTzShort: occ.localTzShort,
    utcDay: occ.utcDay,
    utcTimeLabel: occ.utcTimeLabel,
    shiftedDay: occ.shiftedDay,
    show: title,
    talent: opts.talent,
    talentFullName: opts.talentFullName,
    talentId: opts.talentId,
    talentIdx: opts.talentIdx,
    iconUrl: opts.iconUrl,
    accentA: opts.accentA,
    accentB: opts.accentB,
    accentWarm: opts.accentWarm,
    isSpecial,
    specialBadge,
    category,
    summary,
    duration,
    watchUrl,
    watchLabel,
    collab: Array.isArray(raw.collab) ? raw.collab.filter(Boolean) : []
  };
}

function splitCleanTokens(raw: string): string[] {
  return String(raw || '')
    .split(/\s*(?:\/|\||•|·)\s*/)
    .map((s) => s.trim())
    .filter(Boolean);
}

interface V2NewsGalleryItem {
  url: string;
  caption?: string;
}

interface V2NewsArticle {
  id?: string;
  date: string;
  category: string;
  headline: string;
  summary?: string;
  body?: string | string[];
  imageUrl?: string;
  images?: Array<string | V2NewsGalleryItem>;
  galleryPosition?: 'left' | 'right' | 'top';
  mobileGalleryPosition?: 'top' | 'bottom';
  url?: string;
  ctaLabel?: string;
  allowReactions?: boolean;
  seedReactions?: Record<string, number>;
}

const NEWS_MONTHS_SHORT = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const NEWS_MONTHS_FULL = [
  'JANUARY', 'FEBRUARY', 'MARCH', 'APRIL', 'MAY', 'JUNE',
  'JULY', 'AUGUST', 'SEPTEMBER', 'OCTOBER', 'NOVEMBER', 'DECEMBER'
];

function parseFullNewsDate(raw: string): { mon: string; day: string; year: string; full: string } {
  const s = String(raw || '').trim();
  const fallbackYear = String(new Date().getFullYear());
  if (!s) return { mon: 'NEWS', day: '01', year: fallbackYear, full: `NEWS ${fallbackYear}` };

  // ISO or dotted/slashed YYYY-MM-DD
  const iso = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (iso) {
    const yr = iso[1];
    const mIdx = Math.max(0, Math.min(11, Number(iso[2]) - 1));
    const day = String(Number(iso[3])).padStart(2, '0');
    return { mon: NEWS_MONTHS_SHORT[mIdx], day, year: yr, full: `${NEWS_MONTHS_FULL[mIdx]} ${Number(iso[3])}, ${yr}` };
  }

  // Named month formats: "DEC 22, 2026" | "DEC 22 2026" | "DECEMBER 22" | "22 DEC 2026"
  const yrMatch = s.match(/\b(20\d{2})\b/);
  const yr = yrMatch ? yrMatch[1] : fallbackYear;
  const monMatch = s.toUpperCase().match(/\b(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)[A-Z]*\b/);
  const dayMatch = s.replace(/\b20\d{2}\b/, '').match(/\b(\d{1,2})\b/);
  if (monMatch) {
    const mIdx = NEWS_MONTHS_SHORT.indexOf(monMatch[1].slice(0, 3));
    const dayNum = dayMatch ? Number(dayMatch[1]) : 1;
    const day = String(dayNum).padStart(2, '0');
    if (mIdx >= 0) {
      return { mon: NEWS_MONTHS_SHORT[mIdx], day, year: yr, full: `${NEWS_MONTHS_FULL[mIdx]} ${dayNum}, ${yr}` };
    }
  }

  const parsed = new Date(s);
  if (!Number.isNaN(parsed.getTime())) {
    const mIdx = parsed.getMonth();
    const dayNum = parsed.getDate();
    const py = String(parsed.getFullYear());
    return {
      mon: NEWS_MONTHS_SHORT[mIdx],
      day: String(dayNum).padStart(2, '0'),
      year: py,
      full: `${NEWS_MONTHS_FULL[mIdx]} ${dayNum}, ${py}`
    };
  }

  const parts = s.split(/\s+/);
  const mon = (parts[0] || 'NEWS').toUpperCase().slice(0, 4);
  const day = (parts[1] || '01').replace(/[^0-9]/g, '').padStart(2, '0');
  return { mon, day, year: yr, full: `${mon} ${day}, ${yr}` };
}

const NEWS_REACTIONS = [
  { key: 'fire', label: 'Hype', emoji: '🔥' },
  { key: 'heart', label: 'Love', emoji: '❤️' },
  { key: 'sparkle', label: 'Sparkle', emoji: '✨' },
  { key: 'party', label: 'Celebrate', emoji: '🎉' },
  { key: 'eyes', label: 'Watching', emoji: '👀' }
] as const;

/* Standard rich platform emojis (Discord-style) instead of flat SVG shapes */
function renderReactionIconSvg(key: string, cls = 'v2-rx-emoji'): string {
  const found = NEWS_REACTIONS.find((r) => r.key === key);
  const glyph = found ? found.emoji : '👀';
  return `<span class="${cls}" aria-hidden="true">${glyph}</span>`;
}

function getArticleGallery(item: V2NewsArticle): V2NewsGalleryItem[] {
  const out: V2NewsGalleryItem[] = [];
  const seen = new Set<string>();
  const add = (urlRaw: string, caption?: string) => {
    const url = String(urlRaw || '').trim();
    if (!url || seen.has(url)) return;
    seen.add(url);
    out.push({ url, caption: caption ? String(caption).trim() : '' });
  };
  if (Array.isArray(item.images)) {
    for (const entry of item.images) {
      if (typeof entry === 'string') add(entry);
      else if (entry && typeof entry === 'object' && entry.url) add(entry.url, entry.caption);
    }
  }
  if (item.imageUrl) add(item.imageUrl);
  return out;
}

const NEWS_RX_STORAGE_KEY = 'v2_news_reactions_v1';

interface NewsReactionStore {
  mine: Record<string, string>;
  totals: Record<string, Record<string, number>>;
}

let newsRxCache: NewsReactionStore | null = null;
let newsServerHydrated = false;
let resolvedReactionsApi: string | null = null;
let autoProbePromise: Promise<string | null> | null = null;
let openNewsArticleId = '';

const NEWS_RX_VID_KEY = 'v2_news_rx_vid_v1';

function getAnonymousVisitorId(): string {
  try {
    let vid = localStorage.getItem(NEWS_RX_VID_KEY) || '';
    if (vid.length >= 12) return vid;
    const arr = new Uint8Array(12);
    crypto.getRandomValues(arr);
    vid = Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
    localStorage.setItem(NEWS_RX_VID_KEY, vid);
    return vid;
  } catch {
    return '';
  }
}
let activeNewsShader: PopupHazeShader | null = null;

function disposeNewsShader(): void {
  if (activeNewsShader) {
    activeNewsShader.dispose();
    activeNewsShader = null;
  }
}

function getNewsArticleId(n: V2NewsArticle, fallbackIdx: number): string {
  if (n.id && String(n.id).trim()) return String(n.id).trim();
  const slug = `${n.date || ''}-${n.headline || fallbackIdx}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return slug || `post-${fallbackIdx}`;
}

function loadNewsReactions(): NewsReactionStore {
  if (newsRxCache) return newsRxCache;
  try {
    const raw = localStorage.getItem(NEWS_RX_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<NewsReactionStore>;
      newsRxCache = {
        mine: parsed.mine && typeof parsed.mine === 'object' ? { ...parsed.mine } : {},
        totals: parsed.totals && typeof parsed.totals === 'object' ? { ...parsed.totals } : {}
      };
      return newsRxCache;
    }
  } catch {
    // Storage unavailable (private mode)
  }
  newsRxCache = { mine: {}, totals: {} };
  return newsRxCache;
}

function saveNewsReactions(store: NewsReactionStore): void {
  newsRxCache = store;
  try {
    localStorage.setItem(NEWS_RX_STORAGE_KEY, JSON.stringify(store));
  } catch {
    // Ignore storage quota errors
  }
}

function getArticleReactionSnapshot(articleId: string, seed?: Record<string, number>): {
  mine: string;
  counts: Record<string, number>;
  total: number;
  topKeys: string[];
} {
  const store = loadNewsReactions();
  const mine = store.mine[articleId] || '';
  const stored = store.totals[articleId] || {};
  const counts: Record<string, number> = {};
  let total = 0;
  for (const r of NEWS_REACTIONS) {
    const base = typeof seed?.[r.key] === 'number' ? Math.max(0, Math.floor(seed[r.key])) : 0;
    const val = Math.max(0, (typeof stored[r.key] === 'number' ? stored[r.key] : base));
    counts[r.key] = val;
    total += val;
  }
  if (mine && counts[mine] === 0) {
    counts[mine] = 1;
    total += 1;
  }
  const topKeys = NEWS_REACTIONS
    .filter((r) => counts[r.key] > 0)
    .sort((a, b) => counts[b.key] - counts[a.key])
    .slice(0, 3)
    .map((r) => r.key);
  return { mine, counts, total, topKeys };
}

function getConfiguredReactionsApi(): string {
  const cfg = SITE_CONFIG.agency as unknown as { reactionsApiUrl?: string };
  return typeof cfg?.reactionsApiUrl === 'string' ? cfg.reactionsApiUrl.trim() : '';
}

function buildReactionsGetUrl(baseUrl: string): string {
  const vid = getAnonymousVisitorId();
  if (!vid) return baseUrl;
  const sep = baseUrl.includes('?') ? '&' : '?';
  return `${baseUrl}${sep}vid=${encodeURIComponent(vid)}`;
}

async function resolveReactionsApiEndpoint(): Promise<string | null> {
  const configured = getConfiguredReactionsApi();
  if (configured) {
    resolvedReactionsApi = configured;
    return configured;
  }
  if (resolvedReactionsApi !== null) return resolvedReactionsApi || null;
  if (window.location.protocol === 'file:') {
    resolvedReactionsApi = '';
    return null;
  }
  if (!autoProbePromise) {
    autoProbePromise = (async () => {
      // Auto-detect plug-and-play PHP endpoint on custom hosts (Hostinger, Namecheap, cPanel, VPS, etc.)
      const probeUrl = `${import.meta.env.BASE_URL}api/news-react.php`;
      try {
        const res = await fetch(buildReactionsGetUrl(probeUrl), { cache: 'no-store' });
        const ct = res.headers.get('content-type') || '';
        if (res.ok && ct.includes('application/json')) {
          const data = (await res.json()) as {
            ok?: boolean;
            totals?: Record<string, Record<string, number>>;
            mine?: Record<string, string>;
          } | null;
          if (data && data.ok === true && data.totals && typeof data.totals === 'object') {
            resolvedReactionsApi = probeUrl;
            applyServerReactionsPayload(data);
            return probeUrl;
          }
        }
      } catch {
        // Static-only host (GitHub Pages / Netlify / Vercel without backend): fall back cleanly to localStorage
      }
      resolvedReactionsApi = '';
      return null;
    })();
  }
  return autoProbePromise;
}

function syncOpenNewsDialogReactionsInPlace(): void {
  if (!newsDialogEl?.open || !openNewsArticleId) return;
  const allNews = (SITE_CONFIG.agency.news ?? []) as V2NewsArticle[];
  const item = allNews.find((n, idx) => getNewsArticleId(n, idx) === openNewsArticleId);
  const snap = getArticleReactionSnapshot(openNewsArticleId, item?.seedReactions);
  newsDialogEl.querySelectorAll<HTMLButtonElement>('[data-rx-key]').forEach((x) => {
    const rk = x.dataset.rxKey || '';
    const act = snap.mine === rk;
    x.classList.toggle('is-active', act);
    x.setAttribute('aria-pressed', String(act));
    const cntEl = x.querySelector('.v2-rx-cnt');
    if (cntEl) cntEl.textContent = snap.counts[rk] > 0 ? String(snap.counts[rk]) : '';
  });
}

function applyServerReactionsPayload(
  data: { totals?: Record<string, Record<string, number>>; mine?: Record<string, string> } | null
): void {
  if (!data) return;
  const store = loadNewsReactions();
  if (data.totals && typeof data.totals === 'object') {
    for (const [aid, map] of Object.entries(data.totals)) {
      if (map && typeof map === 'object') {
        store.totals[aid] = { ...(store.totals[aid] || {}), ...map };
      }
    }
  }
  if (data.mine && typeof data.mine === 'object') {
    for (const [aid, key] of Object.entries(data.mine)) {
      if (key) store.mine[aid] = key;
    }
  }
  saveNewsReactions(store);
  syncNewsListReactionsInPlace();
  syncOpenNewsDialogReactionsInPlace();
}

function hydrateServerReactionsOnce(forceRefresh = false): void {
  if (newsServerHydrated && !forceRefresh) return;
  newsServerHydrated = true;
  void resolveReactionsApiEndpoint().then((api) => {
    if (!api) return;
    // If initial auto-probe just hydrated on first pass, skip duplicate immediate fetch unless forced
    if (!forceRefresh && !getConfiguredReactionsApi() && autoProbePromise) return;
    fetch(buildReactionsGetUrl(api), { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => applyServerReactionsPayload(data))
      .catch(() => undefined);
  });
}

function toggleArticleReaction(articleId: string, emojiKey: string, seed?: Record<string, number>): {
  mine: string;
  counts: Record<string, number>;
  total: number;
  activated: boolean;
} {
  const store = loadNewsReactions();
  const prev = store.mine[articleId] || '';
  const curCounts: Record<string, number> = {};
  for (const r of NEWS_REACTIONS) {
    const base = typeof seed?.[r.key] === 'number' ? Math.max(0, Math.floor(seed[r.key])) : 0;
    const ex = store.totals[articleId]?.[r.key];
    curCounts[r.key] = Math.max(0, typeof ex === 'number' ? ex : base);
  }
  let nextMine = '';
  let activated = false;
  if (prev === emojiKey) {
    curCounts[emojiKey] = Math.max(0, (curCounts[emojiKey] || 0) - 1);
    delete store.mine[articleId];
  } else {
    if (prev && curCounts[prev] > 0) curCounts[prev] = Math.max(0, curCounts[prev] - 1);
    curCounts[emojiKey] = (curCounts[emojiKey] || 0) + 1;
    store.mine[articleId] = emojiKey;
    nextMine = emojiKey;
    activated = true;
  }
  store.totals[articleId] = curCounts;
  saveNewsReactions(store);

  void resolveReactionsApiEndpoint().then((api) => {
    if (!api) return;
    fetch(api, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        articleId,
        reaction: nextMine || null,
        visitorId: getAnonymousVisitorId()
      })
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((res: { counts?: Record<string, number>; mine?: string | null } | null) => {
        if (!res?.counts) return;
        const st = loadNewsReactions();
        st.totals[articleId] = { ...curCounts, ...res.counts };
        if (res.mine) st.mine[articleId] = res.mine;
        else delete st.mine[articleId];
        saveNewsReactions(st);
        syncNewsListReactionsInPlace();
        syncOpenNewsDialogReactionsInPlace();
      })
      .catch(() => undefined);
  });

  const total = Object.values(curCounts).reduce((a, b) => a + b, 0);
  return { mine: nextMine, counts: curCounts, total, activated };
}

function spawnEmojiBurst(cardEl: HTMLElement, btnEl: HTMLElement, rxKey: string): void {
  if (reduceMotion) return;
  const cRect = cardEl.getBoundingClientRect();
  const bRect = btnEl.getBoundingClientRect();
  const host = document.createElement('span');
  host.className = 'v2-emoji-burst';
  host.style.left = `${(bRect.left - cRect.left + bRect.width * 0.5).toFixed(1)}px`;
  host.style.top = `${(bRect.top - cRect.top + bRect.height * 0.35).toFixed(1)}px`;
  const count = isLowPowerDevice ? 4 : 7;
  const svgMarkup = renderReactionIconSvg(rxKey, 'v2-rx-burst-svg');
  for (let i = 0; i < count; i++) {
    const mote = document.createElement('span');
    mote.className = 'v2-emoji-mote';
    mote.innerHTML = svgMarkup;
    const spread = ((i / Math.max(1, count - 1)) - 0.5) * 96 + (Math.random() - 0.5) * 18;
    const lift = -46 - Math.random() * 48;
    const rot = (Math.random() - 0.5) * 32;
    mote.style.setProperty('--ex', `${spread.toFixed(1)}px`);
    mote.style.setProperty('--ey', `${lift.toFixed(1)}px`);
    mote.style.setProperty('--er', `${rot.toFixed(1)}deg`);
    mote.style.setProperty('--ed', `${(i * 28).toFixed(0)}ms`);
    host.appendChild(mote);
  }
  cardEl.appendChild(host);
  window.setTimeout(() => host.remove(), 950);
}

function renderNewsReactionSummaryHtml(articleId: string, seed?: Record<string, number>, allowReactions = true): string {
  if (!allowReactions) return '';
  const snap = getArticleReactionSnapshot(articleId, seed);
  if (snap.total <= 0) return '';
  const icons = snap.topKeys.map((k) => renderReactionIconSvg(k, 'v2-rx-mini-svg')).join('');
  return `<span class="v2-news-rx-stat ${snap.mine ? 'has-mine' : ''}" data-news-rx="${esc(articleId)}"><span class="v2-news-rx-icons">${icons}</span><span class="v2-news-rx-num">${snap.total}</span></span>`;
}

function syncNewsListReactionsInPlace(): void {
  const allNews = (SITE_CONFIG.agency.news ?? []) as V2NewsArticle[];
  stageUiEl.querySelectorAll<HTMLElement>('[data-news-id]').forEach((row) => {
    const aid = row.dataset.newsId || '';
    const idx = Number(row.dataset.newsGlobalIdx ?? 0);
    const item = allNews[idx];
    const tail = row.querySelector<HTMLElement>('.v2-bcast-news-tail');
    if (!tail || !item) return;
    const allow = item.allowReactions !== false;
    const existing = tail.querySelector<HTMLElement>('.v2-news-rx-stat');
    const html = renderNewsReactionSummaryHtml(aid, item.seedReactions, allow);
    if (!html) {
      existing?.remove();
    } else if (existing) {
      existing.outerHTML = html;
    } else {
      tail.insertAdjacentHTML('afterbegin', html);
    }
  });
}

function openNewsArticleDialog(articles: V2NewsArticle[], startIdx: number): void {
  if (!newsDialogEl || articles.length === 0) return;
  const clampedStart = Math.max(0, Math.min(articles.length - 1, startIdx));
  const picked = articles[clampedStart];
  const pickedCat = String(picked?.category || '').trim().toUpperCase();
  // Scope PREVIOUS / NEXT and article count strictly to articles in the same category!
  const scoped = articles.filter((a) => String(a.category || '').trim().toUpperCase() === pickedCat);
  const navList = scoped.length > 0 ? scoped : [picked];
  let curIdx = Math.max(0, navList.indexOf(picked));
  const pal = getActivePalette();

  const renderArticle = (animateSwap = false) => {
    disposeNewsShader();
    const item = navList[curIdx];
    const allNews = (SITE_CONFIG.agency.news ?? []) as V2NewsArticle[];
    const globalIdx = Math.max(0, allNews.indexOf(item));
    const articleId = getNewsArticleId(item, globalIdx);
    openNewsArticleId = articleId;
    const ds = parseFullNewsDate(item.date);
    const allowRx = item.allowReactions !== false;
    const snap = getArticleReactionSnapshot(articleId, item.seedReactions);
    const gallery = getArticleGallery(item);
    const galPos = item.galleryPosition === 'left' ? 'left' : item.galleryPosition === 'top' ? 'top' : 'right';
    const mobGalPos = item.mobileGalleryPosition === 'bottom' ? 'bottom' : 'top';
    let galIdx = 0;

    const paragraphs: string[] = [];
    if (Array.isArray(item.body)) {
      item.body.forEach((p) => { const t = String(p || '').trim(); if (t) paragraphs.push(t); });
    } else if (typeof item.body === 'string' && item.body.trim()) {
      item.body.split(/\n{2,}/).forEach((p) => { const t = p.trim(); if (t) paragraphs.push(t); });
    }
    if (paragraphs.length === 0 && item.summary && item.summary.trim()) {
      paragraphs.push(item.summary.trim());
    }
    if (paragraphs.length === 0) {
      paragraphs.push(
        `Official ${String(item.category || 'agency').toLowerCase()} update from ${SITE_CONFIG.agency.name}. Full details and follow-up dates will be shared across our official channels.`
      );
    }

    const galleryHtml = gallery.length > 0
      ? `<aside class="v2-nd-gallery" aria-label="Article image gallery">
           <div class="v2-nd-stage-frame">
             <img data-nd-gal-img src="${esc(encodeAssetPath(gallery[0].url))}" alt="${esc(gallery[0].caption || item.headline)}" decoding="async" />
             ${
               gallery.length > 1
                 ? `<button type="button" class="v2-nd-gal-arrow is-prev" data-nd-gal-prev aria-label="Previous photo">
                      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15.4 5.4 8.8 12l6.6 6.6-1.4 1.4L6 12l8-8z"/></svg>
                    </button>
                    <button type="button" class="v2-nd-gal-arrow is-next" data-nd-gal-next aria-label="Next photo">
                      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8.6 18.6 15.2 12 8.6 5.4 10 4l8 8-8 8z"/></svg>
                    </button>
                    <span class="v2-nd-gal-count" data-nd-gal-count>1 / ${gallery.length}</span>`
                 : ''
             }
           </div>
           <p class="v2-nd-gal-cap" data-nd-gal-cap ${gallery[0].caption ? '' : 'hidden'}>${esc(gallery[0].caption || '')}</p>
           ${
             gallery.length > 1
               ? `<div class="v2-nd-thumbs" role="tablist" aria-label="Gallery thumbnails">
                    ${gallery
                      .map(
                        (g, gi) => `<button type="button" role="tab" aria-selected="${gi === 0}" class="v2-nd-thumb ${gi === 0 ? 'is-active' : ''}" data-nd-thumb="${gi}" aria-label="View image ${gi + 1}">
                          <img src="${esc(encodeAssetPath(g.url))}" alt="" loading="lazy" decoding="async" />
                        </button>`
                      )
                      .join('')}
                  </div>`
               : ''
           }
         </aside>`
      : '';

    const ctaUrl = (item.url || '').trim();
    const ctaHtml = ctaUrl
      ? `<a class="v2-sd-btn is-primary is-sm" href="${esc(ctaUrl)}" target="_blank" rel="noopener noreferrer"><span>${esc((item.ctaLabel || 'OPEN LINK').toUpperCase())}</span></a>`
      : '';

    const reactionsHtml = allowRx
      ? `<section class="v2-nd-reacts" aria-label="Article reactions">
           <div class="v2-nd-react-row">
             ${NEWS_REACTIONS.map((r) => {
               const active = snap.mine === r.key;
               const cnt = snap.counts[r.key] || 0;
               return `<button type="button" class="v2-rx-btn ${active ? 'is-active' : ''}" data-rx-key="${r.key}" aria-pressed="${active}" aria-label="${esc(r.label)}" title="${esc(r.label)}">
                 <span class="v2-rx-ico" aria-hidden="true">${renderReactionIconSvg(r.key)}</span>
                 <span class="v2-rx-cnt">${cnt > 0 ? cnt : ''}</span>
               </button>`;
             }).join('')}
           </div>
         </section>`
      : '';

    const layoutCls =
      gallery.length > 0
        ? `v2-nd-layout has-gallery is-gal-${galPos} is-mob-gal-${mobGalPos}`
        : 'v2-nd-layout';
    newsDialogEl.classList.toggle('has-gallery', gallery.length > 0);
    newsDialogEl.style.setProperty('--sd-a', pal.accentA);
    newsDialogEl.style.setProperty('--sd-b', pal.accentB);
    newsDialogEl.style.setProperty('--sd-warm', pal.accentWarm);

    newsDialogEl.innerHTML = `
      <div class="v2-sd-stage">
        <article class="v2-sd-card v2-nd-card ${animateSwap ? 'is-swap' : ''}" data-nd-card>
          <canvas class="v2-sd-shader" aria-hidden="true"></canvas>
          <header class="v2-sd-topbar">
            <div class="v2-nd-meta">
              <span class="v2-nd-cat">${esc(item.category || 'NEWS')}</span>
              <span class="v2-nd-meta-sep" aria-hidden="true"></span>
              <span class="v2-nd-date">${esc(ds.full)}</span>
            </div>
            <button type="button" class="v2-dialog-close" data-nd-close aria-label="Close announcement">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18.3 5.7 12 12l6.3 6.3-1.4 1.4L10.6 13.4 4.3 19.7 2.9 18.3 9.2 12 2.9 5.7 4.3 4.3l6.3 6.3 6.3-6.3z"/></svg>
            </button>
          </header>

          <div class="${layoutCls}">
            <div class="v2-nd-article">
              <h2 id="v2-nd-title" class="v2-nd-title">${esc(item.headline)}</h2>
              <div class="v2-nd-body">${paragraphs.map((p) => `<p>${esc(p)}</p>`).join('')}</div>
            </div>
            ${galleryHtml}
          </div>

          ${reactionsHtml}

          <footer class="v2-nd-foot">
            <div class="v2-nd-nav">
              <button type="button" class="v2-sd-btn is-soft is-sm" data-nd-prev ${curIdx <= 0 ? 'disabled' : ''}>PREVIOUS</button>
              <span class="v2-nd-pos">${curIdx + 1} OF ${navList.length}</span>
              <button type="button" class="v2-sd-btn is-soft is-sm" data-nd-next ${curIdx >= navList.length - 1 ? 'disabled' : ''}>NEXT</button>
            </div>
            ${ctaHtml}
          </footer>
        </article>
      </div>
    `;

    const shCanvas = newsDialogEl.querySelector<HTMLCanvasElement>('canvas.v2-sd-shader');
    if (shCanvas) {
      activeNewsShader = new PopupHazeShader(shCanvas);
      activeNewsShader.start({
        accentA: pal.accentA,
        accentB: pal.accentB,
        accentWarm: pal.accentWarm,
        isSpecial: false,
        lowPower: isLowPowerDevice,
        reduceMotion
      });
    }

    if (gallery.length > 1) {
      const imgEl = newsDialogEl.querySelector<HTMLImageElement>('[data-nd-gal-img]');
      const capEl = newsDialogEl.querySelector<HTMLElement>('[data-nd-gal-cap]');
      const cntEl = newsDialogEl.querySelector<HTMLElement>('[data-nd-gal-count]');
      const setGal = (nextIdx: number) => {
        galIdx = (nextIdx + gallery.length) % gallery.length;
        const g = gallery[galIdx];
        if (imgEl) {
          imgEl.src = encodeAssetPath(g.url);
          imgEl.alt = g.caption || item.headline;
        }
        if (capEl) {
          capEl.textContent = g.caption || '';
          capEl.hidden = !g.caption;
        }
        if (cntEl) cntEl.textContent = `${galIdx + 1} / ${gallery.length}`;
        newsDialogEl.querySelectorAll<HTMLButtonElement>('[data-nd-thumb]').forEach((tb) => {
          const hit = Number(tb.dataset.ndThumb) === galIdx;
          tb.classList.toggle('is-active', hit);
          tb.setAttribute('aria-selected', String(hit));
        });
      };
      newsDialogEl.querySelector('[data-nd-gal-prev]')?.addEventListener('click', () => setGal(galIdx - 1));
      newsDialogEl.querySelector('[data-nd-gal-next]')?.addEventListener('click', () => setGal(galIdx + 1));
      newsDialogEl.querySelectorAll<HTMLButtonElement>('[data-nd-thumb]').forEach((tb) => {
        tb.addEventListener('click', () => setGal(Number(tb.dataset.ndThumb ?? 0)));
      });
    }

    newsDialogEl.querySelector<HTMLButtonElement>('[data-nd-close]')?.addEventListener('click', () => {
      void closeTopLayer(newsDialogEl);
    });
    newsDialogEl.querySelector<HTMLButtonElement>('[data-nd-prev]')?.addEventListener('click', () => {
      if (curIdx > 0) { curIdx -= 1; renderArticle(true); }
    });
    newsDialogEl.querySelector<HTMLButtonElement>('[data-nd-next]')?.addEventListener('click', () => {
      if (curIdx < navList.length - 1) { curIdx += 1; renderArticle(true); }
    });

    const cardEl = newsDialogEl.querySelector<HTMLElement>('[data-nd-card]');
    newsDialogEl.querySelectorAll<HTMLButtonElement>('[data-rx-key]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.rxKey || '';
        const res = toggleArticleReaction(articleId, key, item.seedReactions);
        newsDialogEl.querySelectorAll<HTMLButtonElement>('[data-rx-key]').forEach((x) => {
          const rk = x.dataset.rxKey || '';
          const act = res.mine === rk;
          x.classList.toggle('is-active', act);
          x.setAttribute('aria-pressed', String(act));
          const cntEl = x.querySelector('.v2-rx-cnt');
          if (cntEl) cntEl.textContent = res.counts[rk] > 0 ? String(res.counts[rk]) : '';
        });
        if (res.activated && cardEl) {
          spawnEmojiBurst(cardEl, btn, key);
        }
        syncNewsListReactionsInPlace();
      });
    });
    requestAnimationFrame(() => fitNearSingleLineHeadings(newsDialogEl));
  };

  renderArticle(false);
  newsDialogEl.removeAttribute('data-closing');
  if (!newsDialogEl.open) newsDialogEl.showModal();
  hydrateServerReactionsOnce(true);
  requestAnimationFrame(() => fitNearSingleLineHeadings(newsDialogEl));
}

function getCurrentWeekInfo(): {
  days: Array<{ key: string; full: string; jp: string; dateNum: string; monthShort: string; dateObj: Date; isToday: boolean }>;
  rangeLabel: string;
  todayIdx: number;
} {
  const now = new Date();
  const jsDay = now.getDay(); // 0=Sun..6=Sat
  const todayIdx = jsDay === 0 ? 6 : jsDay - 1; // 0=Mon..6=Sun
  const mon = new Date(now.getFullYear(), now.getMonth(), now.getDate() - todayIdx);
  const monFmt = new Intl.DateTimeFormat('en-US', { month: 'short' });
  const days = WEEK_META.map((m, i) => {
    const d = new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + i);
    return {
      key: m.key,
      full: m.full,
      jp: m.jp,
      dateNum: String(d.getDate()).padStart(2, '0'),
      monthShort: monFmt.format(d).toUpperCase(),
      dateObj: d,
      isToday: i === todayIdx
    };
  });
  const first = days[0];
  const last = days[6];
  const rangeLabel =
    first.monthShort === last.monthShort
      ? `${first.monthShort} ${first.dateNum} – ${last.dateNum}`
      : `${first.monthShort} ${first.dateNum} – ${last.monthShort} ${last.dateNum}`;
  return { days, rangeLabel, todayIdx };
}

function formatUtcRef(utcHour: number, utcMinute: number): string {
  return `${String(utcHour).padStart(2, '0')}:${String(utcMinute).padStart(2, '0')} UTC`;
}

function computeStreamTiming(ev: CalendarEventItem): { startUtc: Date; status: string; isLive: boolean; isPast: boolean } {
  const startUtc = new Date(ev.startEpochMs);
  const nowMs = Date.now();
  const diffMs = ev.startEpochMs - nowMs;
  if (diffMs <= 0 && diffMs > -2.5 * 3600 * 1000) {
    return { startUtc, status: 'LIVE NOW', isLive: true, isPast: false };
  }
  if (diffMs <= -2.5 * 3600 * 1000) {
    return { startUtc, status: 'ENDED', isLive: false, isPast: true };
  }

  const T = getTemporal();
  const visitorTz = getVisitorTimeZone();
  if (T) {
    try {
      const nowZ = T.Now.zonedDateTimeISO(visitorTz);
      const evZ = T.Instant.fromEpochMilliseconds(ev.startEpochMs).toZonedDateTimeISO(visitorTz);
      const dur = nowZ.until(evZ, { largestUnit: 'day', smallestUnit: 'minute' });
      if (dur.sign <= 0) return { startUtc, status: 'LIVE NOW', isLive: true, isPast: false };
      const IntlDur = (Intl as unknown as { DurationFormat?: new (l?: string, o?: Record<string, string>) => { format(d: Record<string, number>): string } })
        .DurationFormat;
      if (IntlDur) {
        const parts: Record<string, number> = {};
        if (dur.days > 0) {
          parts.days = dur.days;
          if (dur.hours > 0) parts.hours = dur.hours;
        } else if (dur.hours > 0) {
          parts.hours = dur.hours;
          if (dur.minutes > 0) parts.minutes = dur.minutes;
        } else {
          parts.minutes = Math.max(1, dur.minutes);
        }
        return {
          startUtc,
          status: `IN ${new IntlDur(undefined, { style: 'short' }).format(parts).toUpperCase()}`,
          isLive: false,
          isPast: false
        };
      }
    } catch {
      // Fall through cleanly
    }
  }

  const totalMin = Math.ceil(diffMs / 60000);
  const d = Math.floor(totalMin / 1440);
  const h = Math.floor((totalMin % 1440) / 60);
  const m = totalMin % 60;
  if (d > 0) return { startUtc, status: `IN ${d}D ${h}H`, isLive: false, isPast: false };
  if (h > 0) return { startUtc, status: `IN ${h}H ${m}M`, isLive: false, isPast: false };
  return { startUtc, status: `IN ${Math.max(1, m)}M`, isLive: false, isPast: false };
}

function downloadStreamIcs(ev: CalendarEventItem): void {
  const { startUtc } = computeStreamTiming(ev);
  const endUtc = new Date(startUtc.getTime() + 2 * 3600 * 1000);
  const fmt = (d: Date) =>
    `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}T${String(
      d.getUTCHours()
    ).padStart(2, '0')}${String(d.getUTCMinutes()).padStart(2, '0')}00Z`;
  const clean = (s: string) => s.replace(/[\r\n]+/g, ' ').replace(/([,;\\])/g, '\\$1');
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//VTuber Stage v2//Broadcast Schedule//EN',
    'BEGIN:VEVENT',
    `UID:${ev.key}@vtuber-stage-v2`,
    `DTSTAMP:${fmt(new Date())}`,
    `DTSTART:${fmt(startUtc)}`,
    `DTEND:${fmt(endUtc)}`,
    `SUMMARY:${clean(`${ev.talent} — ${ev.show}`)}`,
    `DESCRIPTION:${clean(ev.watchUrl ? `${ev.summary} Watch: ${ev.watchUrl}` : ev.summary)}`,
    ...(ev.watchUrl ? [`URL:${ev.watchUrl}`] : []),
    'END:VEVENT',
    'END:VCALENDAR'
  ].join('\r\n');
  const blob = new Blob([lines], { type: 'text/calendar;charset=utf-8' });
  const href = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = href;
  a.download = `${ev.talent.toLowerCase()}-${ev.day.toLowerCase()}-stream.ics`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(href), 2500);
}

/* ==================== TOP-LAYER DIALOG EXIT FALLBACK & LIGHT-DISMISS (MODERN WEB GUIDANCE) ==================== */
let supportsDisplayTransitionCache: boolean | undefined;
function canTransitionDisplay(): boolean {
  if (supportsDisplayTransitionCache !== undefined) return supportsDisplayTransitionCache;
  if (!window.CSS?.supports?.('transition-behavior', 'allow-discrete') || !document.body) {
    return false;
  }
  const probe = document.createElement('div');
  probe.style.cssText = 'transition: display 1s allow-discrete !important; display: block;';
  document.body.appendChild(probe);
  getComputedStyle(probe).display;
  probe.style.display = 'none';
  supportsDisplayTransitionCache = getComputedStyle(probe).display === 'block';
  probe.remove();
  return supportsDisplayTransitionCache;
}

function supportsTopLayerExit(): boolean {
  return Boolean(window.CSS?.supports?.('overlay', 'auto') && canTransitionDisplay());
}

async function closeTopLayer(element: HTMLDialogElement): Promise<void> {
  if (!element.open) return;
  if (!supportsTopLayerExit()) {
    if (element.hasAttribute('data-closing')) return;
    element.setAttribute('data-closing', '');
    const animations = element.getAnimations({ subtree: true });
    if (animations.length > 0) {
      await Promise.race([
        Promise.allSettled(animations.map((a) => a.finished)),
        new Promise((r) => window.setTimeout(r, 2000))
      ]);
    }
    if (!element.hasAttribute('data-closing')) return;
    element.removeAttribute('data-closing');
  }
  if (element.open) element.close();
}

function isAnyDialogOpen(): boolean {
  return Boolean(streamDialogEl?.open || mediaDialogEl?.open || newsDialogEl?.open);
}

function setupModalDialogBehavior(
  dialog: HTMLDialogElement,
  onAfterClose?: () => void,
  onStartClose?: () => void
): void {
  if (!dialog) return;
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    void closeTopLayer(dialog);
  });
  // Mandatory Safari light-dismiss fallback when `closedBy` is unsupported
  if (!('closedBy' in HTMLDialogElement.prototype)) {
    dialog.addEventListener('click', (event) => {
      if (event.target !== dialog) return;
      const rect = dialog.getBoundingClientRect();
      const isDialogContent =
        rect.top <= event.clientY &&
        event.clientY <= rect.top + rect.height &&
        rect.left <= event.clientX &&
        event.clientX <= rect.left + rect.width;
      if (isDialogContent) return;
      void closeTopLayer(dialog);
    });
  }
  dialog.addEventListener('close', () => {
    dialog.removeAttribute('data-closing');
    onStartClose?.();
    if (!onAfterClose) return;
    // Wait until allow-discrete exit fade completes before losing WebGL contexts or clearing innerHTML (eliminates 1-frame white flash!)
    const finish = () => {
      if (dialog.open) return;
      onAfterClose();
    };
    const anims = typeof dialog.getAnimations === 'function' ? dialog.getAnimations({ subtree: true }) : [];
    if (anims.length > 0) {
      void Promise.race([
        Promise.allSettled(anims.map((a) => a.finished)),
        new Promise<void>((r) => window.setTimeout(r, 520))
      ]).then(finish);
    } else {
      finish();
    }
  });
}

/* ==================== HIGH-LEVEL GACHA REVEAL FX ENGINE (TOP-LAYER CANVAS2D) ==================== */
interface GachaParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  rot: number;
  vrot: number;
  life: number;
  maxLife: number;
  kind: 'star4' | 'shard' | 'petal' | 'mote';
  color: string;
  phase: number;
}

let gachaRafId = 0;

function hideGachaLayer(): void {
  if (!gachaCanvasEl) return;
  const pop = gachaCanvasEl as HTMLCanvasElement & { hidePopover?: () => void };
  try {
    if (gachaCanvasEl.matches(':popover-open')) pop.hidePopover?.();
  } catch {
    // Ignore when Popover API is unavailable
  }
  gachaCanvasEl.classList.remove('is-fallback-open');
}

function stopGachaPopupFx(): void {
  if (gachaRafId) {
    cancelAnimationFrame(gachaRafId);
    gachaRafId = 0;
  }
  const ctx = gachaCanvasEl?.getContext('2d');
  if (ctx && gachaCanvasEl) ctx.clearRect(0, 0, gachaCanvasEl.width, gachaCanvasEl.height);
  hideGachaLayer();
  // Release full-viewport GPU 2D canvas backing store VRAM while idle (critical on phones & vertical 1440p/4K displays!)
  if (gachaCanvasEl && (gachaCanvasEl.width > 1 || gachaCanvasEl.height > 1)) {
    gachaCanvasEl.width = 1;
    gachaCanvasEl.height = 1;
  }
}

function drawFourPointStar(ctx: CanvasRenderingContext2D, rOuter: number, rInner: number): void {
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    const rad = i % 2 === 0 ? rOuter : rInner;
    const px = Math.cos(a) * rad;
    const py = Math.sin(a) * rad;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fill();
}

function playGachaPopupFx(
  originX: number,
  originY: number,
  accentA: string,
  accentWarm: string,
  isSpecial: boolean
): void {
  stopGachaPopupFx();
  if (!gachaCanvasEl || reduceMotion) return;

  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const low = isLowPowerDevice;
  const dpr = Math.min(window.devicePixelRatio || 1, low ? 1 : 1.75);
  gachaCanvasEl.width = Math.max(1, Math.round(vw * dpr));
  gachaCanvasEl.height = Math.max(1, Math.round(vh * dpr));
  const ctx = gachaCanvasEl.getContext('2d');
  if (!ctx) return;

  // Promote canvas into the top layer RIGHT ABOVE the newly opened modal dialog
  const pop = gachaCanvasEl as HTMLCanvasElement & { showPopover?: () => void };
  try {
    pop.showPopover?.();
  } catch {
    gachaCanvasEl.classList.add('is-fallback-open');
  }

  const cx = vw * 0.5;
  const cy = vh * 0.5;
  const ox = Number.isFinite(originX) && originX > 0 ? originX : vw * 0.16;
  const oy = Number.isFinite(originY) && originY > 0 ? originY : vh * 0.84;
  const totalDur = isSpecial ? 1.28 : 0.58;
  const burstAt = isSpecial ? 0.17 : 0.0;

  const palette = isSpecial
    ? ['#fff7db', '#ffe08a', '#f7be4f', accentWarm, accentA, '#ffffff']
    : ['#ffffff', accentWarm, accentA];

  const particles: GachaParticle[] = [];
  const pCount = isSpecial ? (low ? 20 : 48) : low ? 8 : 16;
  const baseRad = Math.min(vw, vh);

  for (let i = 0; i < pCount; i++) {
    const ang = (i / pCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.42;
    const spd = isSpecial
      ? (0.28 + Math.random() * 0.92) * baseRad * 1.15
      : (0.16 + Math.random() * 0.48) * baseRad * 0.85;
    const roll = Math.random();
    const kind: GachaParticle['kind'] =
      roll < 0.34 ? 'star4' : roll < 0.64 ? 'shard' : roll < 0.86 ? 'petal' : 'mote';
    particles.push({
      x: cx + Math.cos(ang) * (isSpecial ? 14 : 42),
      y: cy + Math.sin(ang) * (isSpecial ? 14 : 32),
      vx: Math.cos(ang) * spd,
      vy: Math.sin(ang) * spd - (isSpecial ? 40 * Math.random() : 25),
      size: isSpecial ? 4 + Math.random() * 12 : 3 + Math.random() * 7,
      rot: ang + Math.random() * Math.PI,
      vrot: (Math.random() - 0.5) * (isSpecial ? 8 : 4),
      life: 0,
      maxLife: isSpecial ? 0.58 + Math.random() * 0.52 : 0.36 + Math.random() * 0.22,
      kind,
      color: palette[i % palette.length],
      phase: Math.random() * Math.PI * 2
    });
  }

  // Precompute golden anime speed-line rays for special 5-star gacha impact
  const rayCount = isSpecial ? (low ? 12 : 24) : 0;
  const rays = Array.from({ length: rayCount }, (_, i) => ({
    ang: (i / Math.max(1, rayCount)) * Math.PI * 2 + (Math.random() - 0.5) * 0.14,
    inner: baseRad * (0.20 + Math.random() * 0.16),
    len: baseRad * (0.36 + Math.random() * 0.44),
    width: 1 + Math.random() * 2.2,
    gold: i % 3 !== 0
  }));

  const startMs = performance.now();
  let prevMs = startMs;
  let burstSpawned = false;

  const step = (now: number) => {
    const el = (now - startMs) / 1000;
    const dt = Math.min(0.05, Math.max(0.001, (now - prevMs) / 1000));
    prevMs = now;

    if (el >= totalDur || !streamDialogEl?.open) {
      stopGachaPopupFx();
      return;
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, vw, vh);
    ctx.globalCompositeOperation = 'lighter';

    // Phase 1 (Special only): arcing golden meteor streak converging from clicked slot into center!
    if (isSpecial && el < burstAt + 0.08) {
      const p = Math.min(1, el / burstAt);
      const ease = 1 - Math.pow(1 - p, 2.2);
      const ctrlX = (ox + cx) * 0.5 + (oy > cy ? -110 : 110);
      const ctrlY = Math.min(oy, cy) - 90;
      const bez = (u: number) => {
        const inv = 1 - u;
        return {
          x: inv * inv * ox + 2 * inv * u * ctrlX + u * u * cx,
          y: inv * inv * oy + 2 * inv * u * ctrlY + u * u * cy
        };
      };
      const head = bez(ease);
      const tail = bez(Math.max(0, ease - 0.42));
      const fade = el > burstAt ? Math.max(0, 1 - (el - burstAt) / 0.08) : 1;

      const sg = ctx.createLinearGradient(tail.x, tail.y, head.x, head.y);
      sg.addColorStop(0, 'rgba(255, 224, 138, 0)');
      sg.addColorStop(0.55, hexToRgbaStr(accentWarm, 0.55 * fade));
      sg.addColorStop(1, `rgba(255, 250, 232, ${(0.96 * fade).toFixed(3)})`);
      ctx.strokeStyle = sg;
      ctx.lineWidth = 4.5 * fade + 1.5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(tail.x, tail.y);
      ctx.quadraticCurveTo(bez(Math.max(0, ease - 0.18)).x, bez(Math.max(0, ease - 0.18)).y, head.x, head.y);
      ctx.stroke();

      const hg = ctx.createRadialGradient(head.x, head.y, 1, head.x, head.y, 38);
      hg.addColorStop(0, `rgba(255,255,255,${(0.95 * fade).toFixed(3)})`);
      hg.addColorStop(0.35, `rgba(255,214,112,${(0.65 * fade).toFixed(3)})`);
      hg.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = hg;
      ctx.beginPath();
      ctx.arc(head.x, head.y, 38, 0, Math.PI * 2);
      ctx.fill();
    }

    // Phase 2: Impact shockwaves, tilted orbital astrolabe ring & anamorphic lens flare!
    if (el >= burstAt) {
      if (!burstSpawned) {
        burstSpawned = true;
        stageRenderer.triggerRipple(0.5, 0.5, isSpecial ? 1.0 : 0.72);
      }
      const bt = el - burstAt;

      if (isSpecial) {
        // Warm golden-pearl eclipse ignition bloom (short & crisp so card stays razor-legible!)
        const flashA = Math.exp(-bt * 9.5) * 0.52;
        if (flashA > 0.008) {
          const fg = ctx.createRadialGradient(cx, cy, 4, cx, cy, baseRad * 0.85);
          fg.addColorStop(0, `rgba(255, 252, 238, ${Math.min(1, flashA * 1.45).toFixed(3)})`);
          fg.addColorStop(0.26, `rgba(255, 214, 114, ${(flashA * 0.85).toFixed(3)})`);
          fg.addColorStop(0.58, hexToRgbaStr(accentA, flashA * 0.45));
          fg.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = fg;
          ctx.fillRect(0, 0, vw, vh);
        }

        // Razor diagonal speed-lines flaring around perimeter
        const rayA = Math.exp(-bt * 4.8) * Math.min(1, bt / 0.04) * 0.55;
        if (rayA > 0.01) {
          const push = bt * baseRad * 0.45;
          for (const r of rays) {
            const r0 = r.inner + push * 0.55;
            const r1 = r0 + r.len * (0.7 + bt * 0.8);
            const x0 = cx + Math.cos(r.ang) * r0;
            const y0 = cy + Math.sin(r.ang) * r0;
            const x1 = cx + Math.cos(r.ang) * r1;
            const y1 = cy + Math.sin(r.ang) * r1;
            const rg = ctx.createLinearGradient(x0, y0, x1, y1);
            rg.addColorStop(0, 'rgba(255,255,255,0)');
            rg.addColorStop(0.32, r.gold ? `rgba(255,230,152,${rayA.toFixed(3)})` : hexToRgbaStr(accentWarm, rayA * 0.9));
            rg.addColorStop(1, 'rgba(0,0,0,0)');
            ctx.strokeStyle = rg;
            ctx.lineWidth = r.width;
            ctx.beginPath();
            ctx.moveTo(x0, y0);
            ctx.lineTo(x1, y1);
            ctx.stroke();
          }
        }

        // Dual expanding shockwave rings (outer gold + inner tilted 3D astrolabe ellipse!)
        const rp = Math.min(1, bt / 0.62);
        const re = 1 - Math.pow(1 - rp, 3.0);
        const ringA = (1 - rp) * (1 - rp) * 0.85;
        if (ringA > 0.01) {
          ctx.strokeStyle = `rgba(255, 226, 140, ${ringA.toFixed(3)})`;
          ctx.lineWidth = Math.max(1, (1 - rp) * 5.2);
          ctx.beginPath();
          ctx.arc(cx, cy, 32 + re * baseRad * 0.68, 0, Math.PI * 2);
          ctx.stroke();

          ctx.save();
          ctx.translate(cx, cy);
          ctx.rotate(-0.28 + bt * 0.35);
          ctx.strokeStyle = hexToRgbaStr(accentWarm, ringA * 0.9);
          ctx.lineWidth = Math.max(0.8, (1 - rp) * 3.0);
          ctx.beginPath();
          ctx.ellipse(0, 0, 56 + re * baseRad * 0.78, (56 + re * baseRad * 0.78) * 0.32, 0, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }

        // Wide anamorphic horizontal anime lens flare + cathedral 4-point starburst
        const flareA = Math.exp(-bt * 6.2) * 0.92;
        if (flareA > 0.012) {
          const fw = vw * (0.48 + (1 - Math.exp(-bt * 12)) * 0.48);
          const lg = ctx.createLinearGradient(cx - fw * 0.5, cy, cx + fw * 0.5, cy);
          lg.addColorStop(0, 'rgba(255,255,255,0)');
          lg.addColorStop(0.28, hexToRgbaStr(accentA, flareA * 0.45));
          lg.addColorStop(0.5, `rgba(255,248,224,${flareA.toFixed(3)})`);
          lg.addColorStop(0.72, `rgba(255,212,110,${(flareA * 0.55).toFixed(3)})`);
          lg.addColorStop(1, 'rgba(255,255,255,0)');
          ctx.fillStyle = lg;
          const fh = Math.max(2, 11 * Math.exp(-bt * 4.5));
          ctx.fillRect(cx - fw * 0.5, cy - fh * 0.5, fw, fh);

          ctx.save();
          ctx.translate(cx, cy);
          ctx.rotate(bt * 0.42);
          ctx.fillStyle = `rgba(255, 249, 226, ${(flareA * 0.75).toFixed(3)})`;
          const sr = baseRad * (0.16 + bt * 0.28);
          drawFourPointStar(ctx, sr, sr * 0.065);
          ctx.restore();
        }
      } else {
        // Sleek refined anime radial bloom for regular streams
        const rp = Math.min(1, bt / 0.46);
        const re = 1 - Math.pow(1 - rp, 2.8);
        const ringA = (1 - rp) * (1 - rp) * 0.52;
        if (ringA > 0.01) {
          ctx.strokeStyle = hexToRgbaStr(accentWarm, ringA);
          ctx.lineWidth = Math.max(0.8, (1 - rp) * 2.6);
          ctx.beginPath();
          ctx.arc(cx, cy, 48 + re * baseRad * 0.42, 0, Math.PI * 2);
          ctx.stroke();
        }
      }

      // Phase 3: Physics-driven crystalline shards, 4-point star glints & petals
      const drag = Math.exp(-dt * (isSpecial ? 2.85 : 3.6));
      for (const pt of particles) {
        pt.life += dt;
        if (pt.life >= pt.maxLife) continue;
        pt.vx *= drag;
        pt.vy = pt.vy * drag + (pt.kind === 'petal' ? 28 : 14) * dt;
        pt.x += pt.vx * dt;
        pt.y += pt.vy * dt;
        pt.rot += pt.vrot * dt;

        const u = pt.life / pt.maxLife;
        const twinkle = 0.65 + 0.35 * Math.sin(el * 22 + pt.phase);
        const alpha = Math.min(1, u / 0.08) * Math.pow(1 - u, 1.55) * twinkle;
        if (alpha <= 0.01) continue;

        ctx.save();
        ctx.translate(pt.x, pt.y);
        ctx.rotate(pt.rot);
        ctx.globalAlpha = alpha;
        ctx.fillStyle = pt.color;
        const s = pt.size * (1 - u * 0.32);

        if (pt.kind === 'star4') {
          drawFourPointStar(ctx, s * 1.45, s * 0.24);
        } else if (pt.kind === 'shard') {
          ctx.beginPath();
          ctx.moveTo(0, -s * 1.5);
          ctx.lineTo(s * 0.45, 0);
          ctx.lineTo(0, s * 1.1);
          ctx.lineTo(-s * 0.45, 0);
          ctx.closePath();
          ctx.fill();
        } else if (pt.kind === 'petal') {
          ctx.beginPath();
          ctx.ellipse(0, 0, s * 1.15, s * 0.38, 0, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.beginPath();
          ctx.arc(0, 0, s * 0.42, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }
    }

    gachaRafId = requestAnimationFrame(step);
  };

  gachaRafId = requestAnimationFrame(step);
}

/* ==================== STREAM DETAIL POPUP WITH LIVE DEFORMING ANIME HAZE SHADER ==================== */
let activePopupShader: PopupHazeShader | null = null;
let activeCalShader: CalendarSurfaceShader | null = null;
let currentCalItems: CalendarEventItem[] = [];
let currentCalMode: 'full' | 'compact' = 'full';

function disposePopupShader(): void {
  if (activePopupShader) {
    activePopupShader.dispose();
    activePopupShader = null;
  }
}

function disposeCalendarShader(): void {
  if (activeCalShader) {
    activeCalShader.dispose();
    activeCalShader = null;
  }
}

function openStreamDetailDialog(
  ev: CalendarEventItem,
  dayGroup: CalendarEventItem[],
  origin?: { x: number; y: number }
): void {
  if (!streamDialogEl) return;
  const sealed = activePhase === 'predebut';
  const { days } = getCurrentWeekInfo();
  const group = dayGroup.length > 0 ? dayGroup : [ev];

  const renderPopupBody = (cur: CalendarEventItem, animateSwap = false) => {
    disposePopupShader();
    const dMeta = days[cur.dayIndex] || days.find((d) => d.key === cur.day) || days[0];
    const timing = computeStreamTiming(cur);
    const utcDisplay = cur.shiftedDay ? `${cur.utcDay} ${cur.utcTimeLabel}` : cur.utcTimeLabel;
    const showMeetTalent = activeMode === 'agency' && agencyLayer === 'hub' && cur.talentIdx >= 0;

    streamDialogEl.style.setProperty('--sd-a', cur.accentA);
    streamDialogEl.style.setProperty('--sd-b', cur.accentB);
    streamDialogEl.style.setProperty('--sd-warm', cur.accentWarm);
    streamDialogEl.classList.toggle('is-special', cur.isSpecial);

    const avatarHtml =
      !sealed && cur.iconUrl
        ? `<span class="v2-sd-ava"><img src="${esc(cur.iconUrl)}" alt="${esc(cur.talentFullName)}" decoding="async" /></span>`
        : `<span class="v2-sd-ava is-sealed"><span class="v2-mini-eclipse" style="--rm-a:${esc(cur.accentA)};--rm-w:${esc(cur.accentWarm)}" aria-hidden="true"></span></span>`;

    const starSvg = `<svg class="v2-star4-svg" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 1.5 L14.4 9.6 L22.5 12 L14.4 14.4 L12 22.5 L9.6 14.4 L1.5 12 L9.6 9.6 Z"/></svg>`;

    const switcherHtml =
      group.length > 1
        ? `<div class="v2-sd-siblings" role="tablist" aria-label="Streams on ${esc(dMeta.full)}">
            ${group
              .map(
                (item) => `<button type="button" role="tab" aria-selected="${item.key === cur.key}" class="v2-sd-sib ${
                  item.key === cur.key ? 'is-active' : ''
                } ${item.isSpecial ? 'is-special' : ''}" data-sd-pick="${esc(item.key)}" style="--sib-a:${esc(item.accentA)}">
                  ${item.isSpecial ? starSvg : ''}
                  <span>${esc(item.localTimeLabel)}</span>
                  <span class="v2-sd-sib-who">${esc(item.talent)}</span>
                </button>`
              )
              .join('')}
          </div>`
        : '';

    const collabHtml =
      cur.collab.length > 0
        ? `<div class="v2-sd-collab"><span class="v2-sd-meta-lbl">WITH</span><span class="v2-sd-collab-names">${esc(
            cur.collab.join('   ')
          )}</span></div>`
        : '';

    const primaryAction = cur.watchUrl
      ? `<a class="v2-sd-btn is-primary ${cur.isSpecial ? 'is-special' : ''}" href="${esc(cur.watchUrl)}" target="_blank" rel="noopener noreferrer">
           <span>${esc(cur.watchLabel)}</span>
         </a>`
      : '';

    const meetAction = showMeetTalent
      ? `<button type="button" class="v2-sd-btn is-soft" data-sd-talent="${cur.talentIdx}">
           <span>VIEW ${esc(cur.talent)}</span>
         </button>`
      : '';

    streamDialogEl.innerHTML = `
      <div class="v2-sd-stage ${cur.isSpecial ? 'is-special' : ''}">
        ${cur.isSpecial ? '<span class="v2-sd-haze-aura" aria-hidden="true"></span>' : ''}
        <article class="v2-sd-card ${cur.isSpecial ? 'is-special' : ''} ${animateSwap ? 'is-swap' : ''}" data-sd-card>
          <canvas class="v2-sd-shader" aria-hidden="true"></canvas>
          <span class="v2-sd-jp-vert" aria-hidden="true">${cur.isSpecial ? '特別配信' : '配信予定'}</span>
          <span class="v2-sd-kanji-wm" aria-hidden="true">${esc(dMeta.jp)}</span>

          <header class="v2-sd-topbar">
            <div class="v2-sd-badges">
              ${
                cur.isSpecial
                  ? `<span class="v2-sd-tier is-special">${starSvg}<span>${esc(cur.specialBadge)}</span></span>`
                  : `<span class="v2-sd-tier">${esc(cur.category)}</span>`
              }
              ${cur.isSpecial ? `<span class="v2-sd-cat">${esc(cur.category)}</span>` : ''}
              <span class="v2-sd-countdown ${timing.isLive ? 'is-live' : ''} ${timing.isPast ? 'is-past' : ''}">${esc(
      timing.status
    )}</span>
            </div>
            <button type="button" class="v2-dialog-close" data-sd-close aria-label="Close stream details">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18.3 5.7 12 12l6.3 6.3-1.4 1.4L10.6 13.4 4.3 19.7 2.9 18.3 9.2 12 2.9 5.7 4.3 4.3l6.3 6.3 6.3-6.3z"/></svg>
            </button>
          </header>

          ${switcherHtml}

          <div class="v2-sd-hero">
            ${avatarHtml}
            <div class="v2-sd-hero-copy">
              <div class="v2-sd-host">${esc(cur.talentFullName)}</div>
              <h2 id="v2-sd-title" class="v2-sd-title">${esc(cur.show)}</h2>
            </div>
          </div>

          <div class="v2-sd-metrics">
            <div class="v2-sd-metric">
              <span class="v2-sd-meta-lbl">DATE</span>
              <span class="v2-sd-meta-val">${esc(dMeta.key)} ${esc(dMeta.monthShort)} ${esc(dMeta.dateNum)}</span>
            </div>
            <div class="v2-sd-metric">
              <span class="v2-sd-meta-lbl">YOUR TIME</span>
              <span class="v2-sd-meta-val is-hi">${esc(cur.localTimeLabel)} <small>${esc(cur.localTzShort)}</small></span>
            </div>
            <div class="v2-sd-metric">
              <span class="v2-sd-meta-lbl">UTC TIME</span>
              <span class="v2-sd-meta-val">${esc(utcDisplay)}</span>
            </div>
            <div class="v2-sd-metric">
              <span class="v2-sd-meta-lbl">LENGTH</span>
              <span class="v2-sd-meta-val">${esc(cur.duration)}</span>
            </div>
          </div>

          ${cur.summary ? `<p class="v2-sd-summary">${esc(cur.summary)}</p>` : ''}
          ${collabHtml}

          <footer class="v2-sd-actions">
            ${primaryAction}
            <button type="button" class="v2-sd-btn is-soft" data-sd-ics>
              <span>ADD TO CALENDAR</span>
            </button>
            ${meetAction}
          </footer>
        </article>
      </div>
    `;

    const shCanvas = streamDialogEl.querySelector<HTMLCanvasElement>('canvas.v2-sd-shader');
    if (shCanvas) {
      activePopupShader = new PopupHazeShader(shCanvas);
      activePopupShader.start({
        accentA: cur.accentA,
        accentB: cur.accentB,
        accentWarm: cur.accentWarm,
        isSpecial: cur.isSpecial,
        lowPower: isLowPowerDevice,
        reduceMotion
      });
    }

    streamDialogEl.querySelector<HTMLButtonElement>('[data-sd-close]')?.addEventListener('click', () => {
      void closeTopLayer(streamDialogEl);
    });
    streamDialogEl.querySelector<HTMLButtonElement>('[data-sd-ics]')?.addEventListener('click', (ce) => {
      downloadStreamIcs(cur);
      const btn = ce.currentTarget as HTMLButtonElement;
      const lbl = btn.querySelector('span');
      if (lbl) {
        lbl.textContent = 'SAVED';
        window.setTimeout(() => {
          lbl.textContent = 'ADD TO CALENDAR';
        }, 1800);
      }
    });
    streamDialogEl.querySelector<HTMLButtonElement>('[data-sd-talent]')?.addEventListener('click', () => {
      const idx = cur.talentIdx;
      void closeTopLayer(streamDialogEl).then(() => {
        if (idx >= 0) void enterAgencyTalent(idx);
      });
    });
    streamDialogEl.querySelectorAll<HTMLButtonElement>('[data-sd-pick]').forEach((btn) => {
      btn.addEventListener('click', (pe) => {
        const next = group.find((g) => g.key === btn.dataset.sdPick);
        if (!next || next.key === cur.key) return;
        renderPopupBody(next, true);
        if (next.isSpecial) {
          const br = btn.getBoundingClientRect();
          playGachaPopupFx(pe.clientX || br.left + br.width * 0.5, pe.clientY || br.top + br.height * 0.5, next.accentA, next.accentWarm, true);
        }
      });
    });
    requestAnimationFrame(() => fitNearSingleLineHeadings(streamDialogEl));
  };

  renderPopupBody(ev, false);
  streamDialogEl.removeAttribute('data-closing');
  if (!streamDialogEl.open) {
    streamDialogEl.showModal();
  }
  requestAnimationFrame(() => fitNearSingleLineHeadings(streamDialogEl));
  playGachaPopupFx(
    origin?.x ?? window.innerWidth * 0.5,
    origin?.y ?? window.innerHeight * 0.5,
    ev.accentA,
    ev.accentWarm,
    ev.isSpecial
  );
}

/* ==================== 10 DISTINCT BESPOKE VOICE SAMPLE SVG SIGILS (WORD-BOUNDARY SAFE, ZERO DUPLICATION!) ==================== */
const VOICE_ICON_KEYS = [
  'greet',
  'laugh',
  'whisper',
  'music',
  'love',
  'hype',
  'sleepy',
  'tease',
  'angry',
  'sparkle'
] as const;

type VoiceIconKey = (typeof VOICE_ICON_KEYS)[number];

function resolveVoiceIconKey(id: string, label: string, iconHint?: string, idx = 0): VoiceIconKey {
  const explicit = String(iconHint || '').trim().toLowerCase() as VoiceIconKey;
  if (explicit && (VOICE_ICON_KEYS as readonly string[]).includes(explicit)) return explicit;

  const hay = `${id} ${label}`.toLowerCase();
  if (/\b(whisper|secret|asmr|soft|breath|hush)\b/.test(hay)) return 'whisper';
  if (/\b(greet|greeting|hello|hi|hey|intro|welcome|morning|ohayo)\b/.test(hay)) return 'greet';
  if (/\b(laugh|giggle|chuckle|smile|cheer|happy|joy|haha)\b/.test(hay)) return 'laugh';
  if (/\b(sing|song|music|hum|melody|karaoke|chorus|vocal)\b/.test(hay)) return 'music';
  if (/\b(love|heart|kiss|sweet|confess|darling|cute|blush|tsundere)\b/.test(hay)) return 'love';
  if (/\b(sleep|sleepy|yawn|lullaby|goodnight|night|oyasumi|dream)\b/.test(hay)) return 'sleepy';
  if (/\b(tease|smug|wink|playful|mischief|cheeky|ara)\b/.test(hay)) return 'tease';
  if (/\b(angry|mad|pout|scold|baka|tsun|bonk|rage)\b/.test(hay)) return 'angry';
  if (/\b(hype|battle|shout|ult|cool|letsgo|epic|finish|spell)\b/.test(hay)) return 'hype';
  if (/\b(sparkle|magic|star|wish|chime|special|encore)\b/.test(hay)) return 'sparkle';
  return VOICE_ICON_KEYS[Math.abs(idx) % VOICE_ICON_KEYS.length];
}

function renderVoiceCueSigilSvg(
  id: string,
  label: string,
  isPlaying: boolean,
  iconHint?: string,
  idx = 0
): string {
  const key = resolveVoiceIconKey(id, label, iconHint, idx);
  const orbitRing = isPlaying
    ? '<path class="v2-sig-orbit is-a" d="M 5 18 A 13 13 0 0 1 28 9.5"/><path class="v2-sig-orbit is-b" d="M 31 18 A 13 13 0 0 1 8 26.5"/>'
    : '<path class="v2-sig-orbit is-idle" d="M 7 18 A 11 11 0 0 1 26.5 11"/>';

  let body = '';
  switch (key) {
    case 'greet':
      // Welcome Sunburst Chime: bright 4-point star embraced by welcoming crescent arc
      body = `<path class="v2-sig-stroke" d="M 11.2 23.8 A 9.2 9.2 0 0 1 21.2 9.4" />
        <path class="v2-sig-fill" d="M 20.4 12.2 L 22.1 17.0 L 26.8 18.7 L 22.1 20.4 L 20.4 25.2 L 18.7 20.4 L 14.0 18.7 L 18.7 17.0 Z" />
        <circle class="v2-sig-accent" cx="12.4" cy="12.2" r="1.5" />`;
      break;
    case 'laugh':
      // Joyful Twin Smiles: cheerful curved eye-arcs with buoyant sparkle dots
      body = `<path class="v2-sig-stroke" d="M 10.6 17.8 Q 13.8 12.6 17.0 17.8" />
        <path class="v2-sig-stroke" d="M 19.0 17.8 Q 22.2 12.6 25.4 17.8" />
        <path class="v2-sig-fill is-soft" d="M 13.4 21.2 Q 18.0 26.8 22.6 21.2 Z" />
        <circle class="v2-sig-accent" cx="25.8" cy="11.6" r="1.4" />`;
      break;
    case 'whisper':
      // Veiled Lunar Whisper: crisp crescent moon + twin delicate breath wisps
      body = `<path class="v2-sig-fill" d="M 18.2 10.6 A 7.6 7.6 0 1 0 18.2 25.4 A 5.6 5.6 0 1 1 18.2 10.6 Z" />
        <path class="v2-sig-stroke" d="M 19.6 15.8 Q 23.6 13.8 26.4 16.0" />
        <path class="v2-sig-stroke is-thin" d="M 20.6 20.6 Q 24.4 19.0 26.8 20.8" />`;
      break;
    case 'music':
      // Beamed Eighth Note: crisp musical note with luminous accent star
      body = `<path class="v2-sig-stroke" d="M 15.5 23.2 V 12.4 L 24.6 10.4 V 21.0" />
        <circle class="v2-sig-fill" cx="13.2" cy="23.4" r="2.7" />
        <circle class="v2-sig-fill is-soft" cx="22.3" cy="21.2" r="2.7" />`;
      break;
    case 'love':
      // Faceted Heart Gem: anime crystal heart with highlight glint
      body = `<path class="v2-sig-fill" d="M 18 25.8 L 11.4 19.2 A 4.4 4.4 0 0 1 18 13.6 A 4.4 4.4 0 0 1 24.6 19.2 Z" />
        <circle class="v2-sig-accent" cx="14.4" cy="14.2" r="1.4" />`;
      break;
    case 'hype':
      // Sharp Lightning Crest: dynamic diagonal energy bolt
      body = `<path class="v2-sig-fill" d="M 20.4 9.6 L 12.6 19.2 H 18.2 L 15.6 26.4 L 23.6 16.8 H 18.0 Z" />
        <circle class="v2-sig-accent" cx="24.2" cy="11.6" r="1.3" />`;
      break;
    case 'sleepy':
      // Drifting Dream Cloud & Star: soft floating pillow-cloud with tiny Z-star
      body = `<path class="v2-sig-fill is-soft" d="M 12.4 23.4 H 24.0 A 3.6 3.6 0 0 0 24.4 16.3 A 5.0 5.0 0 0 0 14.8 14.8 A 4.2 4.2 0 0 0 12.4 23.4 Z" />
        <path class="v2-sig-stroke is-thin" d="M 21.6 10.2 H 26.0 L 21.8 14.2 H 26.2" />`;
      break;
    case 'tease':
      // Playful Cat-Grin Diamond: mischievous tilted twin-sparkle mask
      body = `<path class="v2-sig-stroke" d="M 11.4 15.4 L 15.6 17.0 L 11.4 18.6" />
        <circle class="v2-sig-fill" cx="22.4" cy="16.8" r="2.1" />
        <path class="v2-sig-stroke" d="M 12.8 22.0 Q 15.6 24.8 18.0 21.8 Q 20.4 24.8 23.2 22.0" />`;
      break;
    case 'angry':
      // Anime Cross-Vein Emote: iconic four-corner pop mark!
      body = `<path class="v2-sig-stroke" d="M 12.2 15.6 Q 15.6 15.6 15.6 12.2" />
        <path class="v2-sig-stroke" d="M 23.8 15.6 Q 20.4 15.6 20.4 12.2" />
        <path class="v2-sig-stroke" d="M 12.2 20.4 Q 15.6 20.4 15.6 23.8" />
        <path class="v2-sig-stroke" d="M 23.8 20.4 Q 20.4 20.4 20.4 23.8" />`;
      break;
    default:
      // Twin Celestial Sparkles
      body = `<path class="v2-sig-fill" d="M 16.4 10.0 L 18.2 15.8 L 24.0 17.6 L 18.2 19.4 L 16.4 25.2 L 14.6 19.4 L 8.8 17.6 L 14.6 15.8 Z" />
        <path class="v2-sig-fill is-soft" d="M 24.2 10.6 L 25.1 13.1 L 27.6 14.0 L 25.1 14.9 L 24.2 17.4 L 23.3 14.9 L 20.8 14.0 L 23.3 13.1 Z" />`;
      break;
  }
  return `<svg class="v2-cue-svg" viewBox="0 0 36 36" aria-hidden="true">${orbitRing}${body}</svg>`;
}

function getAgencyWeeklySchedule(): CalendarEventItem[] {
  const rows: CalendarEventItem[] = [];
  resolvedTalents.forEach((tal, talIdx) => {
    const pal = getTalentPalette(tal);
    (tal.schedule ?? []).forEach((r, idx) => {
      const dayKey = String(r.day || '').trim().toUpperCase().slice(0, 3);
      rows.push(
        enrichScheduleItem(r, {
          key: `${tal.id}-${dayKey}-${r.utcHour}-${r.utcMinute}-${idx}`,
          talent: tal.firstName,
          talentFullName: `${tal.firstName} ${tal.lastName}`.trim(),
          talentId: tal.id,
          talentIdx: talIdx,
          iconUrl: tal.iconUrl ? encodeAssetPath(tal.iconUrl) : '',
          accentA: pal.accentA,
          accentB: pal.accentB,
          accentWarm: pal.accentWarm,
          links: tal.links
        })
      );
    });
  });
  rows.sort((a, b) => a.dayIndex - b.dayIndex || a.utcHour * 60 + a.utcMinute - (b.utcHour * 60 + b.utcMinute));
  return rows;
}

function renderCalendarFullBodyHtml(items: CalendarEventItem[]): {
  colsHtml: string;
  focusHtml: string;
  specialCols: string;
  visibleItems: CalendarEventItem[];
} {
  const { days } = getCurrentWeekInfo();
  const tz = getLocalTzShort();
  const sealed = activePhase === 'predebut';
  const filtered =
    broadcastCalTalent !== 'ALL'
      ? items.filter((it) => it.talentId === broadcastCalTalent)
      : items;

  const byDay = new Map<string, CalendarEventItem[]>();
  for (const d of days) byDay.set(d.key, []);
  for (const it of filtered) {
    const list = byDay.get(it.day);
    if (list) list.push(it);
  }

  const specialCols = days
    .map((d, idx) => ((byDay.get(d.key) ?? []).some((e) => e.isSpecial) ? idx : -1))
    .filter((i) => i >= 0)
    .join(',');

  const starSvg = `<svg class="v2-star4-svg" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 1.5 L14.4 9.6 L22.5 12 L14.4 14.4 L12 22.5 L9.6 14.4 L1.5 12 L9.6 9.6 Z"/></svg>`;
  const selected = filtered.find((it) => it.key === activeCalSlotKey) || filtered.find((it) => it.isSpecial) || filtered[0] || null;
  if (selected) activeCalSlotKey = selected.key;

  const colsHtml = days
    .map((d) => {
      const list = byDay.get(d.key) ?? [];
      const isRest = list.length === 0;
      const hasSpecial = list.some((e) => e.isSpecial);
      const headInner = `
        <span class="v2-cal-day-name-wrap">
          <span class="v2-cal-day-en">${esc(d.key)}</span>
          <span class="v2-cal-day-jp">${esc(d.jp)}</span>
        </span>
        <span class="v2-cal-day-num">${esc(d.dateNum)}</span>
      `;
      const headHtml = isRest
        ? `<div class="v2-cal-day-head">${headInner}</div>`
        : `<button type="button" class="v2-cal-day-head is-clickable" data-cal-day-open="${esc(d.key)}" title="Open ${esc(d.full)} streams (${list.length})">${headInner}</button>`;

      const body = isRest
        ? `<div class="v2-cal-rest-mark"><span class="v2-cal-rest-kanji">休</span><span class="v2-cal-rest-lbl">DAY OFF</span></div>`
        : `<div class="v2-cal-slots">${list
            .map((ev) => {
              const isSel = selected?.key === ev.key;
              const ava =
                !sealed && ev.iconUrl
                  ? `<img class="v2-cal-ev-ava" src="${esc(ev.iconUrl)}" alt="" width="16" height="16" loading="lazy" decoding="async" />`
                  : '';
              return `<button type="button" class="v2-cal-event ${isSel ? 'is-selected' : ''} ${ev.isSpecial ? 'is-special' : ''}" data-cal-ev="${esc(ev.key)}" style="--ev-a:${esc(ev.accentA)};--ev-warm:${esc(ev.accentWarm)}" aria-haspopup="dialog">
                <span class="v2-cal-ev-top">
                  <span class="v2-cal-ev-time">${ev.isSpecial ? starSvg : ''}${esc(ev.localTimeLabel)}</span>
                  <span class="v2-cal-ev-who">${ava}${esc(ev.talent)}</span>
                </span>
                <span class="v2-cal-ev-show">${esc(ev.show)}</span>
                ${ev.isSpecial ? `<span class="v2-cal-ev-tag">${esc(ev.specialBadge)}</span>` : ''}
              </button>`;
            })
            .join('')}</div>`;
      return `<div class="v2-cal-day ${d.isToday ? 'is-today' : ''} ${isRest ? 'is-rest' : ''} ${hasSpecial ? 'has-special' : ''}">
        ${d.isToday ? '<div class="v2-cal-day-crown" aria-hidden="true"><span>TODAY</span><span class="v2-cal-crown-jp">今日</span></div>' : ''}
        ${headHtml}
        ${body}
      </div>`;
    })
    .join('');

  const selDay = selected ? days.find((d) => d.key === selected.day) : null;
  const focusHtml = selected
    ? `<button type="button" class="v2-cal-focus is-clickable ${selected.isSpecial ? 'is-special' : ''}" data-cal-focus data-cal-ev="${esc(selected.key)}" style="--ev-a:${esc(selected.accentA)};--ev-warm:${esc(selected.accentWarm)}" aria-haspopup="dialog">
        <span class="v2-cal-focus-left">
          <span class="v2-cal-focus-badge ${selected.isSpecial ? 'is-special' : ''}">${selected.isSpecial ? starSvg : ''}${esc(selected.talent)}</span>
          <span class="v2-cal-focus-text">${esc(selected.show)}</span>
        </span>
        <span class="v2-cal-focus-right">
          <span class="v2-cal-focus-time">${selDay?.isToday ? '<span class="v2-cal-today-word">TODAY</span> — ' : ''}${esc(selDay ? `${selDay.key} ${selDay.dateNum}` : selected.day)}  ${esc(selected.localTimeLabel)} ${esc(selected.localTzShort)}</span>
          <span class="v2-cal-focus-hint">DETAILS</span>
        </span>
      </button>`
    : `<div class="v2-cal-focus"><span class="v2-cal-focus-left">NO STREAMS THIS WEEK</span><span class="v2-cal-focus-time">${esc(tz)}</span></div>`;

  return { colsHtml, focusHtml, specialCols, visibleItems: filtered };
}

function renderCompactDayDetailHtml(items: CalendarEventItem[], dayKey: string): string {
  const { days, todayIdx } = getCurrentWeekInfo();
  const activeDayList = items.filter((it) => it.day === dayKey);
  const activeDayMeta = days.find((d) => d.key === dayKey) || days[todayIdx];
  const starSvg = `<svg class="v2-star4-svg" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 1.5 L14.4 9.6 L22.5 12 L14.4 14.4 L12 22.5 L9.6 14.4 L1.5 12 L9.6 9.6 Z"/></svg>`;

  const todayLead = activeDayMeta.isToday ? '<span class="v2-cal-today-word">TODAY</span> — ' : '';
  if (activeDayList.length === 0) {
    return `<div class="v2-cal-rest-row"><span class="v2-cal-rest-row-main">${todayLead}${esc(activeDayMeta.key)} ${esc(activeDayMeta.dateNum)}  NO STREAMS</span><span class="v2-cal-rest-row-sub">休  DAY OFF</span></div>`;
  }
  return activeDayList
    .map(
      (ev) => `<button type="button" class="v2-cal-event is-selected is-compact-card ${ev.isSpecial ? 'is-special' : ''}" data-cal-ev="${esc(ev.key)}" style="--ev-a:${esc(ev.accentA)};--ev-warm:${esc(ev.accentWarm)}" aria-haspopup="dialog">
        <span class="v2-cal-ev-top">
          <span class="v2-cal-ev-time">${todayLead}${ev.isSpecial ? starSvg : ''}${esc(activeDayMeta.key)} ${esc(activeDayMeta.dateNum)}  ${esc(ev.localTimeLabel)} ${esc(ev.localTzShort)}</span>
          <span class="v2-cal-ev-who">${ev.isSpecial ? esc(ev.specialBadge) : 'DETAILS'}</span>
        </span>
        <span class="v2-cal-ev-show">${esc(ev.show)}</span>
      </button>`
    )
    .join('');
}

function renderAnimeCalendarHtml(
  items: CalendarEventItem[],
  mode: 'full' | 'compact',
  showTalentFilters = false
): string {
  currentCalItems = items;
  currentCalMode = mode;
  const { days, rangeLabel, todayIdx } = getCurrentWeekInfo();
  const tz = getLocalTzShort();
  const starSvg = `<svg class="v2-star4-svg" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 1.5 L14.4 9.6 L22.5 12 L14.4 14.4 L12 22.5 L9.6 14.4 L1.5 12 L9.6 9.6 Z"/></svg>`;

  if (mode === 'full') {
    const filterIds = Array.from(new Set(items.map((it) => it.talentId)));
    const filtersHtml =
      showTalentFilters && filterIds.length > 1
        ? `<div class="v2-cal-filters" role="group" aria-label="Filter schedule by talent">
            <button type="button" class="v2-cal-fbtn ${broadcastCalTalent === 'ALL' ? 'is-active' : ''}" data-cal-tal="ALL">ALL</button>
            ${filterIds
              .map((id) => {
                const tal = resolvedTalents.find((t) => t.id === id);
                if (!tal) return '';
                const pal = getTalentPalette(tal);
                return `<button type="button" class="v2-cal-fbtn ${broadcastCalTalent === id ? 'is-active' : ''}" data-cal-tal="${esc(id)}" style="--flt-c:${esc(pal.accentA)}">${esc(tal.firstName)}</button>`;
              })
              .join('')}
          </div>`
        : '';

    const { colsHtml, focusHtml, specialCols } = renderCalendarFullBodyHtml(items);

    return `<section class="v2-cal-wrap" data-v2-cal data-today-col="${todayIdx}" data-special-cols="${esc(specialCols)}" aria-label="Weekly broadcast schedule">
      <canvas class="v2-cal-shader" aria-hidden="true"></canvas>
      <div class="v2-cal-inner">
        <div class="v2-cal-bar">
          <div class="v2-cal-title-grp">
            <span class="v2-cal-label">WEEKLY SCHEDULE</span>
            <span class="v2-cal-range">${esc(rangeLabel)}</span>
          </div>
          ${filtersHtml}
          <span class="v2-cal-tz">${esc(tz)}</span>
        </div>
        <div class="v2-cal-grid" data-cal-grid>${colsHtml}</div>
        <div data-cal-focus-slot>${focusHtml}</div>
      </div>
    </section>`;
  }

  // Compact 7-day interactive shader calendar strip for Talent / Duo MEDIA column
  const byDay = new Map<string, CalendarEventItem[]>();
  for (const d of days) byDay.set(d.key, []);
  for (const it of items) byDay.get(it.day)?.push(it);

  const specialCols = days
    .map((d, idx) => ((byDay.get(d.key) ?? []).some((e) => e.isSpecial) ? idx : -1))
    .filter((i) => i >= 0)
    .join(',');

  const todayMeta = days[todayIdx] || days[0];
  const todayKey = todayMeta?.key || 'MON';
  const defaultDay =
    (compactCalDay && days.some((d) => d.key === compactCalDay) && compactCalDay) ||
    ((byDay.get(todayKey)?.length ?? 0) > 0 ? todayKey : items[0]?.day || todayKey);
  compactCalDay = defaultDay;

  const stripHtml = days
    .map((d) => {
      const dayList = byDay.get(d.key) ?? [];
      const cnt = dayList.length;
      const hasSpecial = dayList.some((e) => e.isSpecial);
      const isSel = d.key === defaultDay;
      return `<button type="button" class="v2-cal-pill-day ${cnt > 0 ? 'has-show' : ''} ${hasSpecial ? 'is-special' : ''} ${d.isToday ? 'is-today' : ''} ${isSel ? 'is-selected' : ''}" data-cal-day="${esc(d.key)}" aria-pressed="${isSel}" ${cnt > 0 ? 'aria-haspopup="dialog"' : ''}>
        ${d.isToday ? '<span class="v2-cal-today-blade" aria-hidden="true">TODAY</span>' : ''}
        ${hasSpecial ? `<span class="v2-cal-pill-star" aria-hidden="true">${starSvg}</span>` : ''}
        <span class="v2-cal-pill-en">${esc(d.key)}</span>
        <span class="v2-cal-pill-num">${esc(d.dateNum)}</span>
        <span class="v2-cal-pill-jp" aria-hidden="true">${esc(d.jp)}</span>
      </button>`;
    })
    .join('');

  const detailHtml = renderCompactDayDetailHtml(items, defaultDay);

  // Vertical day-by-day broadcast agenda used strictly on portrait/phone viewports (full readable titles, zero cramped horizontal strips!)
  const mobAgendaHtml = days
    .map((d) => {
      const list = byDay.get(d.key) ?? [];
      const isRest = list.length === 0;
      const hasSpecial = list.some((e) => e.isSpecial);
      const headInner = `
        <span class="v2-cal-day-name-wrap">
          <span class="v2-cal-day-en">${esc(d.key)}</span>
          <span class="v2-cal-day-jp">${esc(d.jp)}</span>
        </span>
        <span class="v2-cal-day-num">${esc(d.dateNum)}</span>
      `;
      const headHtml = isRest
        ? `<div class="v2-cal-day-head">${headInner}</div>`
        : `<button type="button" class="v2-cal-day-head is-clickable" data-cal-day-open="${esc(d.key)}" title="Open ${esc(d.full)} streams (${list.length})">${headInner}</button>`;
      const body = isRest
        ? `<div class="v2-cal-rest-mark"><span class="v2-cal-rest-kanji">休</span><span class="v2-cal-rest-lbl">DAY OFF</span></div>`
        : `<div class="v2-cal-slots">${list
            .map(
              (ev) => `<button type="button" class="v2-cal-event ${ev.isSpecial ? 'is-special' : ''}" data-cal-ev="${esc(ev.key)}" style="--ev-a:${esc(ev.accentA)};--ev-warm:${esc(ev.accentWarm)}" aria-haspopup="dialog">
                <span class="v2-cal-ev-top">
                  <span class="v2-cal-ev-time">${ev.isSpecial ? starSvg : ''}${esc(ev.localTimeLabel)}</span>
                  <span class="v2-cal-ev-who">${ev.isSpecial ? esc(ev.specialBadge) : esc(ev.category)}</span>
                </span>
                <span class="v2-cal-ev-show">${esc(ev.show)}</span>
              </button>`
            )
            .join('')}</div>`;
      return `<div class="v2-cal-day ${d.isToday ? 'is-today' : ''} ${isRest ? 'is-rest' : ''} ${hasSpecial ? 'has-special' : ''}">
        ${d.isToday ? '<div class="v2-cal-day-crown" aria-hidden="true"><span>TODAY</span><span class="v2-cal-crown-jp">今日</span></div>' : ''}
        ${headHtml}
        ${body}
      </div>`;
    })
    .join('');

  return `<section class="v2-cal-wrap is-compact" data-v2-cal data-today-col="${todayIdx}" data-special-cols="${esc(specialCols)}" aria-label="Weekly stream calendar">
    <canvas class="v2-cal-shader" aria-hidden="true"></canvas>
    <div class="v2-cal-inner">
      <div class="v2-cal-bar">
        <div class="v2-cal-title-grp">
          <span class="v2-cal-label">WEEKLY CALENDAR</span>
          <span class="v2-cal-range">${esc(rangeLabel)}</span>
        </div>
        <span class="v2-cal-tz">${esc(tz)}</span>
      </div>
      <div class="v2-cal-strip">${stripHtml}</div>
      <div class="v2-cal-compact-detail" data-cal-compact-detail>${detailHtml}</div>
      <div class="v2-cal-mob-agenda">${mobAgendaHtml}</div>
    </div>
  </section>`;
}

function bindCalendarInteractiveSlots(wrap: HTMLElement, items: CalendarEventItem[]): void {
  const isCompact = wrap.classList.contains('is-compact');
  const visibleItems =
    !isCompact && broadcastCalTalent !== 'ALL'
      ? items.filter((it) => it.talentId === broadcastCalTalent)
      : items;

  wrap.querySelectorAll<HTMLButtonElement>('[data-cal-day-open]').forEach((b) => {
    b.addEventListener('click', (e) => {
      const dayKey = b.dataset.calDayOpen || '';
      const dayList = visibleItems.filter((it) => it.day === dayKey);
      if (dayList.length === 0) return;
      const br = b.getBoundingClientRect();
      const primary = dayList.find((d) => d.isSpecial) || dayList[0];
      activeCalSlotKey = primary.key;
      openStreamDetailDialog(primary, dayList, {
        x: e.clientX || br.left + br.width * 0.5,
        y: e.clientY || br.top + br.height * 0.5
      });
    });
  });

  wrap.querySelectorAll<HTMLButtonElement>('[data-cal-ev]').forEach((b) => {
    b.addEventListener('click', (e) => {
      const key = b.dataset.calEv || '';
      const ev = visibleItems.find((it) => it.key === key) || items.find((it) => it.key === key);
      if (!ev) return;
      activeCalSlotKey = key;
      wrap.querySelectorAll<HTMLButtonElement>('.v2-cal-event[data-cal-ev]').forEach((x) => {
        x.classList.toggle('is-selected', x.dataset.calEv === key);
      });
      const br = b.getBoundingClientRect();
      const dayList = visibleItems.filter((it) => it.day === ev.day);
      openStreamDetailDialog(ev, dayList.length > 0 ? dayList : [ev], {
        x: e.clientX || br.left + br.width * 0.5,
        y: e.clientY || br.top + br.height * 0.5
      });
    });
  });
}

function refreshCalendarSectionInPlace(): void {
  const wrap = stageUiEl.querySelector<HTMLElement>('[data-v2-cal]');
  if (!wrap) return;
  if (currentCalMode === 'full') {
    currentCalItems = getAgencyWeeklySchedule();
    const { colsHtml, focusHtml, specialCols } = renderCalendarFullBodyHtml(currentCalItems);
    wrap.dataset.specialCols = specialCols;
    const gridEl = wrap.querySelector<HTMLElement>('[data-cal-grid]');
    const focusSlot = wrap.querySelector<HTMLElement>('[data-cal-focus-slot]');
    if (gridEl) gridEl.innerHTML = colsHtml;
    if (focusSlot) focusSlot.innerHTML = focusHtml;
    bindCalendarInteractiveSlots(wrap, currentCalItems);
    stepCalendarShader(elapsed, true);
  }
}

function wireAnimeCalendar(items: CalendarEventItem[] = []): void {
  const wrap = stageUiEl.querySelector<HTMLElement>('[data-v2-cal]');
  const nextCanvas = wrap?.querySelector<HTMLCanvasElement>('canvas.v2-cal-shader') ?? null;
  if (!activeCalShader || !activeCalShader.isSameCanvas(nextCanvas)) {
    disposeCalendarShader();
    activeCalCanvas = nextCanvas;
    if (nextCanvas) activeCalShader = new CalendarSurfaceShader(nextCanvas);
  }
  calLastDrawMs = 0;
  if (!wrap) return;

  wrap.addEventListener(
    'pointermove',
    (e) => {
      const r = wrap.getBoundingClientRect();
      if (r.width > 1 && r.height > 1) {
        calPtrX = (e.clientX - r.left) / r.width;
        calPtrY = (e.clientY - r.top) / r.height;
        calPtrActive = true;
      }
    },
    { passive: true }
  );
  wrap.addEventListener('pointerleave', () => {
    calPtrActive = false;
  });

  // In-place talent filter switch — ZERO blink or shader canvas reset!
  wrap.querySelectorAll<HTMLButtonElement>('[data-cal-tal]').forEach((b) => {
    b.addEventListener('click', () => {
      const nextTal = b.dataset.calTal || 'ALL';
      if (broadcastCalTalent === nextTal) return;
      broadcastCalTalent = nextTal;
      activeCalSlotKey = '';
      wrap.querySelectorAll<HTMLButtonElement>('[data-cal-tal]').forEach((x) => {
        x.classList.toggle('is-active', x.dataset.calTal === nextTal);
      });
      const { colsHtml, focusHtml, specialCols } = renderCalendarFullBodyHtml(items);
      wrap.dataset.specialCols = specialCols;
      const gridEl = wrap.querySelector<HTMLElement>('[data-cal-grid]');
      const focusSlot = wrap.querySelector<HTMLElement>('[data-cal-focus-slot]');
      if (gridEl) gridEl.innerHTML = colsHtml;
      if (focusSlot) focusSlot.innerHTML = focusHtml;
      bindCalendarInteractiveSlots(wrap, items);
      stepCalendarShader(elapsed, true);
    });
  });

  // Compact MEDIA strip: update day selection & preview IN PLACE (zero page blink!) and open popup on stream days
  wrap.querySelectorAll<HTMLButtonElement>('[data-cal-day]').forEach((b) => {
    b.addEventListener('click', (e) => {
      const dayKey = b.dataset.calDay || '';
      const br = b.getBoundingClientRect();
      const ox = e.clientX || br.left + br.width * 0.5;
      const oy = e.clientY || br.top + br.height * 0.5;
      compactCalDay = dayKey;
      wrap.querySelectorAll<HTMLButtonElement>('[data-cal-day]').forEach((x) => {
        const hit = x.dataset.calDay === dayKey;
        x.classList.toggle('is-selected', hit);
        x.setAttribute('aria-pressed', String(hit));
      });
      const detailWrap = wrap.querySelector<HTMLElement>('[data-cal-compact-detail]');
      if (detailWrap) {
        detailWrap.innerHTML = renderCompactDayDetailHtml(items, dayKey);
        bindCalendarInteractiveSlots(wrap, items);
      }
      const dayList = items.filter((it) => it.day === dayKey);
      if (dayList.length > 0) {
        const primary = dayList.find((d) => d.isSpecial) || dayList[0];
        openStreamDetailDialog(primary, dayList, { x: ox, y: oy });
      } else {
        stageRenderer.triggerRipple(ox / Math.max(1, window.innerWidth), oy / Math.max(1, window.innerHeight), 0.55);
      }
    });
  });

  bindCalendarInteractiveSlots(wrap, items);
  stepCalendarShader(elapsed, true);
}

function hexToRgbaStr(hex: string, alpha: number): string {
  const clean = (hex || '#695fb4').replace('#', '').trim();
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean.padEnd(6, '8').slice(0, 6);
  const n = parseInt(full, 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return `rgba(${r},${g},${b},${alpha.toFixed(3)})`;
}

function stepCalendarShader(t: number, force = false): void {
  const cv = activeCalCanvas;
  if (!cv || !cv.isConnected || !activeCalShader || stageUiEl.hidden || inlineVideoExpanded || isAnyDialogOpen()) return;
  const nowMs = performance.now();
  const minInterval = isLowPowerDevice || isPortraitViewport() ? 66 : 45;
  if (!force && nowMs - calLastDrawMs < minInterval) return;
  calLastDrawMs = nowMs;

  const pal = getActivePalette();
  const todayCol = Number(cv.parentElement?.dataset.todayCol ?? -1);
  const specRaw = cv.parentElement?.dataset.specialCols || '';
  const specialCols = specRaw
    ? specRaw.split(',').map((s) => Number(s)).filter((n) => Number.isFinite(n) && n >= 0 && n < 7)
    : [];

  activeCalShader.render({
    time: t,
    accentA: pal.accentA,
    accentB: pal.accentB,
    accentWarm: pal.accentWarm,
    ptrX: calPtrX,
    ptrY: calPtrY,
    ptrActive: calPtrActive,
    todayCol,
    specialCols,
    lowPower: isLowPowerDevice,
    reduceMotion,
    vertical: isPortraitViewport()
  });
}

function renderChannelTileHtml(label: string, url: string, id = '', description = ''): string {
  const meta = renderPlatformMeta(label, url, id);
  const cleanUrl = (url || '').trim();
  const isMail = id.toLowerCase() === 'email' || cleanUrl.startsWith('mailto:') || (/^[^/\s@]+@[^/\s@]+\.[^/\s@]+$/.test(cleanUrl));
  const href = isMail && !cleanUrl.startsWith('mailto:') && cleanUrl ? `mailto:${cleanUrl}` : cleanUrl || '#';
  const targetAttr = isMail ? '' : ' target="_blank" rel="noopener noreferrer"';
  const subText = (description || '').trim() || meta.cta;
  const displayLabel = (label || '').trim() || meta.defaultLabel;
  return `<a class="v2-channel-tile" href="${esc(href)}"${targetAttr} style="--ch-brand:${meta.brand}">
    <span class="v2-ch-wm" aria-hidden="true">${meta.icon}</span>
    <span class="v2-ch-icon" aria-hidden="true">${meta.icon}</span>
    <span class="v2-ch-text">
      <span class="v2-ch-name">${esc(displayLabel)}</span>
      <span class="v2-ch-sub">${esc(subText)}</span>
    </span>
    <span class="v2-ch-flare" aria-hidden="true"></span>
  </a>`;
}

function renderPlatformMeta(label: string, url: string, id = ''): { icon: string; cta: string; brand: string; defaultLabel: string } {
  const key = (id || '').trim().toLowerCase();
  const hay = `${key} ${label} ${url}`.toLowerCase();
  if (key === 'youtube' || /youtube|youtu\.be/.test(hay)) {
    return {
      defaultLabel: 'YOUTUBE',
      brand: '#e64758',
      cta: 'WATCH CHANNEL',
      icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21.8 8s-.2-1.4-.8-2c-.8-.8-1.6-.8-2-.9C16.2 5 12 5 12 5s-4.2 0-7 .1c-.4.1-1.2.1-2 .9-.6.6-.8 2-.8 2S2 9.6 2 11.2v1.6C2 14.4 2.2 16 2.2 16s.2 1.4.8 2c.8.8 1.8.8 2.2.9 1.6.1 6.8.1 6.8.1s4.2 0 7-.1c.4-.1 1.2-.1 2-.9.6-.6.8-2 .8-2s.2-1.6.2-3.2v-1.6C22 9.6 21.8 8 21.8 8zM10 14.6V9.2l5.2 2.7L10 14.6z"/></svg>'
    };
  }
  if (key === 'twitch' || /twitch/.test(hay)) {
    return {
      defaultLabel: 'TWITCH',
      brand: '#9168ff',
      cta: 'LIVE STREAMS',
      icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 3h17v11l-5 5h-4l-3 3H6v-3H3V6l1-3zm15 10V5H6v10h3v3l3-3h4l3-2zm-8-6h2v5h-2V7zm4 0h2v5h-2V7z"/></svg>'
    };
  }
  if (key === 'kick' || /kick\.com|\bkick\b/.test(hay)) {
    return {
      defaultLabel: 'KICK',
      brand: '#53fc18',
      cta: 'LIVE STREAMS',
      icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 3h5.5v6h2.2V6h2.5V3H20v6h-2.8v2.5H15v1h2.2V15H20v6h-5.8v-3h-2.5v-3H9.5v6H4V3z"/></svg>'
    };
  }
  if (key === 'x' || key === 'twitter' || /twitter|x\.com|\bofficial x\b|\bx\b/.test(hay)) {
    return {
      defaultLabel: 'X',
      brand: '#d8dce6',
      cta: 'FOLLOW UPDATES',
      icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18.2 3h3l-6.6 7.5L22 21h-6.1l-4.8-6.3L5.6 21h-3l7-8L2 3h6.2l4.3 5.7L18.2 3zm-1 16.2h1.7L7.3 4.7H5.5l11.7 14.5z"/></svg>'
    };
  }
  if (key === 'discord' || /discord/.test(hay)) {
    return {
      defaultLabel: 'DISCORD',
      brand: '#6c7dff',
      cta: 'JOIN COMMUNITY',
      icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19.3 5.3A15.8 15.8 0 0 0 15.4 4l-.2.4a11 11 0 0 1 3.3 1.7 12.7 12.7 0 0 0-13 0A11 11 0 0 1 8.8 4.4L8.6 4a15.8 15.8 0 0 0-3.9 1.3C2.2 9.1 1.5 12.8 1.9 16.5a16 16 0 0 0 4.8 2.5l1-1.6a10 10 0 0 1-1.6-.8l.4-.3a11.3 11.3 0 0 0 11 0l.4.3c-.5.3-1 .6-1.6.8l1 1.6a16 16 0 0 0 4.8-2.5c.5-4.3-.7-8-2.8-11.2zM8.7 14.2c-.9 0-1.6-.8-1.6-1.8s.7-1.8 1.6-1.8 1.7.8 1.6 1.8c0 1-.7 1.8-1.6 1.8zm6.6 0c-.9 0-1.6-.8-1.6-1.8s.7-1.8 1.6-1.8 1.7.8 1.6 1.8c0 1-.7 1.8-1.6 1.8z"/></svg>'
    };
  }
  if (key === 'tiktok' || /tiktok/.test(hay)) {
    return {
      defaultLabel: 'TIKTOK',
      brand: '#ff4d7d',
      cta: 'SHORT CLIPS',
      icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16 3c.5 2 2 3.4 4 3.7v2.8a7 7 0 0 1-4-1.3V15a5.5 5.5 0 1 1-4.8-5.5v2.9a2.7 2.7 0 1 0 2 2.6V3H16z"/></svg>'
    };
  }
  if (key === 'instagram' || /instagram/.test(hay)) {
    return {
      defaultLabel: 'INSTAGRAM',
      brand: '#e85d99',
      cta: 'PHOTOS & REELS',
      icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7.5 3h9A4.5 4.5 0 0 1 21 7.5v9a4.5 4.5 0 0 1-4.5 4.5h-9A4.5 4.5 0 0 1 3 16.5v-9A4.5 4.5 0 0 1 7.5 3zm0 2A2.5 2.5 0 0 0 5 7.5v9A2.5 2.5 0 0 0 7.5 19h9a2.5 2.5 0 0 0 2.5-2.5v-9A2.5 2.5 0 0 0 16.5 5h-9zM12 7.5A4.5 4.5 0 1 1 7.5 12 4.5 4.5 0 0 1 12 7.5zm0 2A2.5 2.5 0 1 0 14.5 12 2.5 2.5 0 0 0 12 9.5zm4.8-3.4a1.1 1.1 0 1 1-1.1 1.1 1.1 1.1 0 0 1 1.1-1.1z"/></svg>'
    };
  }
  if (key === 'bluesky' || /bsky|bluesky/.test(hay)) {
    return {
      defaultLabel: 'BLUESKY',
      brand: '#3da6ff',
      cta: 'FOLLOW UPDATES',
      icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5.4 4.2C8 6.2 10.7 10.2 12 12.6c1.3-2.4 4-6.4 6.6-8.4 1.8-1.4 4.4-2.4 4.4 1 0 .7-.4 5.7-.6 6.5-.8 2.9-3.7 3.6-6.2 3.2 4.5.8 5.6 3.3 3.1 5.8-4.7 4.6-6.8-1.2-7.3-2.6-.1-.3-.1-.5-.1-.3 0-.2 0 0-.1.3-.5 1.4-2.6 7.2-7.3 2.6-2.5-2.5-1.4-5 3.1-5.8-2.5.4-5.4-.3-6.2-3.2C1.2 10.9.8 5.9.8 5.2c0-3.4 2.6-2.4 4.6-1z"/></svg>'
    };
  }
  if (key === 'threads' || /threads\.net|\bthreads\b/.test(hay)) {
    return {
      defaultLabel: 'THREADS',
      brand: '#d4d8e2',
      cta: 'JOIN CONVERSATION',
      icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12.2 3C7.2 3 4 6.6 4 12s3.2 9 8.2 9c3.8 0 6.5-1.8 7.5-4.8l-1.9-.7c-.7 2.2-2.6 3.5-5.6 3.5-3.8 0-6.2-2.7-6.2-7s2.4-7 6.2-7c3.4 0 5.6 2 5.9 5.3.1 1.5-.3 2.8-1.1 3.3-.6.4-1.4.2-1.7-.4-.2-.4-.2-1-.2-1.8V9.2h-2v1.1c-.6-.8-1.6-1.3-2.8-1.3-2.2 0-3.8 1.6-3.8 3.8s1.6 3.8 3.7 3.8c1.3 0 2.4-.5 3.1-1.5.5 1.1 1.5 1.7 2.7 1.7 2.1 0 3.5-1.7 3.5-4.6C20 6.2 16.9 3 12.2 3zm-.7 11.7c-1.1 0-1.9-.8-1.9-1.9s.8-1.9 1.9-1.9 1.9.8 1.9 1.9-.8 1.9-1.9 1.9z"/></svg>'
    };
  }
  if (key === 'bilibili' || /bilibili/.test(hay)) {
    return {
      defaultLabel: 'BILIBILI',
      brand: '#47b8e8',
      cta: 'STREAM ARCHIVES',
      icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7.6 4.1 9.8 6.5h4.4l2.2-2.4 1.3 1.1-1.2 1.3H19a3 3 0 0 1 3 3v7a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3v-7a3 3 0 0 1 3-3h2.5L6.3 5.2l1.3-1.1zM5 8.5a1 1 0 0 0-1 1v7a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7a1 1 0 0 0-1-1H5zm3.5 3 1.5 1-1.5 1v-2zm7 0v2l-1.5-1 1.5-1z"/></svg>'
    };
  }
  if (key === 'niconico' || /nicovideo|niconico/.test(hay)) {
    return {
      defaultLabel: 'NICONICO',
      brand: '#c7cdd8',
      cta: 'VIDEO ARCHIVES',
      icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7.2 3.6 10.6 7h2.8l3.4-3.4 1.4 1.4L16.2 7H19a2.5 2.5 0 0 1 2.5 2.5v8A2.5 2.5 0 0 1 19 20h-1.4l1 1.8h-2.2l-1-1.8H8.6l-1 1.8H5.4l1-1.8H5a2.5 2.5 0 0 1-2.5-2.5v-8A2.5 2.5 0 0 1 5 7h2.8L5.8 5l1.4-1.4zM5 9.5v8h14v-8H5z"/></svg>'
    };
  }
  if (key === 'spotify' || /spotify/.test(hay)) {
    return {
      defaultLabel: 'SPOTIFY',
      brand: '#4ad496',
      cta: 'LISTEN NOW',
      icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2zm4.6 14.4a.8.8 0 0 1-1.1.3c-3-1.8-6.7-2.2-11.1-1.2a.8.8 0 1 1-.4-1.5c4.8-1.1 9-.6 12.3 1.4a.8.8 0 0 1 .3 1zm1.2-2.7a1 1 0 0 1-1.4.3c-3.4-2.1-8.5-2.7-12.5-1.5a1 1 0 1 1-.6-1.9c4.6-1.4 10.2-.7 14.1 1.7a1 1 0 0 1 .4 1.4zm.1-2.8C13.8 8.5 7.1 8.3 3.2 9.5a1.2 1.2 0 1 1-.7-2.3c4.5-1.4 11.9-1.1 16.6 1.7a1.2 1.2 0 0 1-1.2 2z"/></svg>'
    };
  }
  if (key === 'applemusic' || /music\.apple|apple\s*music/.test(hay)) {
    return {
      defaultLabel: 'APPLE MUSIC',
      brand: '#fa586a',
      cta: 'LISTEN NOW',
      icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 3.5v11.2a3.3 3.3 0 1 1-2-3V7.3l-8 1.6v8.3a3.3 3.3 0 1 1-2-3V6.1L19 3.5z"/></svg>'
    };
  }
  if (key === 'soundcloud' || /soundcloud/.test(hay)) {
    return {
      defaultLabel: 'SOUNDCLOUD',
      brand: '#ff7733',
      cta: 'AUDIO TRACKS',
      icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 8.2a5.2 5.2 0 0 1 9.8 1.9 3.6 3.6 0 0 1-.4 7.2H11V8.2zm-2 1.6h1.2v7.5H9V9.8zm-2.4 1.3h1.2v6.2H6.6v-6.2zM4.2 12.5h1.2v4.8H4.2v-4.8zM2 14h1.1v3.3H2V14z"/></svg>'
    };
  }
  if (key === 'throne' || /throne/.test(hay)) {
    return {
      defaultLabel: 'THRONE',
      brand: '#b47bff',
      cta: 'WISHLIST GIFTS',
      icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 17 2.5 7.5 7.5 11 12 5l4.5 6 5-3.5L20 17H4zm1 2h14v2H5v-2z"/></svg>'
    };
  }
  if (key === 'patreon' || /patreon/.test(hay)) {
    return {
      defaultLabel: 'PATREON',
      brand: '#ff6b52',
      cta: 'SUPPORT CREATOR',
      icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4h3.4v16H4V4zm10.5 0a6 6 0 1 1 0 12 6 6 0 0 1 0-12z"/></svg>'
    };
  }
  if (key === 'kofi' || /ko-fi|kofi/.test(hay)) {
    return {
      defaultLabel: 'KO-FI',
      brand: '#4cc3ff',
      cta: 'TIP & SUPPORT',
      icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h12a4 4 0 0 1 0 8h-1v2a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V6zm12 6a2 2 0 0 0 0-4h-1v4h1zm-6.5 2.4 2.5-2.3a1.8 1.8 0 0 0-2.5-2.5 1.8 1.8 0 0 0-2.5 2.5l2.5 2.3z"/></svg>'
    };
  }
  if (key === 'fanbox' || /fanbox/.test(hay)) {
    return {
      defaultLabel: 'FANBOX',
      brand: '#f0c05a',
      cta: 'FAN CLUB',
      icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7.5 12 3l8 4.5v9L12 21l-8-4.5v-9zm8 2.3 5.2-2.9L12 5.2 6.8 6.9 12 9.8zm-6 1.5v4.3l5 2.8v-4.4l-5-2.7zm7 7.1 5-2.8v-4.3l-5 2.7v4.4z"/></svg>'
    };
  }
  if (key === 'pixiv' || /pixiv/.test(hay)) {
    return {
      defaultLabel: 'PIXIV',
      brand: '#38a5ff',
      cta: 'ART GALLERY',
      icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 4.5h6.1c3.8 0 6.4 2.3 6.4 5.7s-2.6 5.8-6.4 5.8H9.5V20h-3V4.5zm3 2.7v6.1h3c2.1 0 3.4-1.2 3.4-3.1s-1.3-3-3.4-3h-3z"/></svg>'
    };
  }
  if (key === 'marshmallow' || /marshmallow/.test(hay)) {
    return {
      defaultLabel: 'MARSHMALLOW',
      brand: '#f49bb8',
      cta: 'ASK QUESTIONS',
      icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 7.5C5 5.6 8.1 4 12 4s7 1.6 7 3.5v9c0 1.9-3.1 3.5-7 3.5s-7-1.6-7-3.5v-9zm7-1.5c-2.8 0-5 .9-5 1.5S9.2 9 12 9s5-.9 5-1.5S14.8 6 12 6z"/></svg>'
    };
  }
  if (key === 'vgen' || /vgen/.test(hay)) {
    return {
      defaultLabel: 'VGEN',
      brand: '#5ce0a8',
      cta: 'COMMISSIONS',
      icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3.5 5h4.2l4.3 10.6L16.3 5h4.2L13.8 20h-3.6L3.5 5z"/></svg>'
    };
  }
  if (key === 'reddit' || /reddit/.test(hay)) {
    return {
      defaultLabel: 'REDDIT',
      brand: '#ff6338',
      cta: 'COMMUNITY',
      icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19.8 11.7a1.8 1.8 0 0 0-3-1.3 8.8 8.8 0 0 0-4.4-1.3l.8-3.6 2.6.6a1.4 1.4 0 1 0 .2-1.1l-3.2-.7a.6.6 0 0 0-.7.4l-.9 4.3a8.8 8.8 0 0 0-4.4 1.3 1.8 1.8 0 1 0-2 2.9 3.6 3.6 0 0 0 0 .8c0 3 3.2 5.4 7.2 5.4s7.2-2.4 7.2-5.4a3.6 3.6 0 0 0 0-.8 1.8 1.8 0 0 0 .6-1.5zM9 13.5a1.2 1.2 0 1 1 1.2 1.2A1.2 1.2 0 0 1 9 13.5zm6 3.2a4.6 4.6 0 0 1-6 0 .5.5 0 0 1 .7-.7 3.6 3.6 0 0 0 4.6 0 .5.5 0 0 1 .7.7zm-.2-2a1.2 1.2 0 1 1 1.2-1.2 1.2 1.2 0 0 1-1.2 1.2z"/></svg>'
    };
  }
  if (key === 'booth' || /store|shop|merch|booth|goods/.test(hay)) {
    return {
      defaultLabel: 'OFFICIAL STORE',
      brand: '#e86f7a',
      cta: 'OFFICIAL GOODS',
      icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7V6a5 5 0 0 1 10 0v1h3l-1 13a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2L4 7h3zm2 0h6V6a3 3 0 0 0-6 0v1z"/></svg>'
    };
  }
  if (key === 'email' || /^mailto:|@/.test(url) || /\b(email|mail|contact|business|inquiry)\b/.test(hay)) {
    return {
      defaultLabel: 'BUSINESS EMAIL',
      brand: '#e6be78',
      cta: 'DIRECT CONTACT',
      icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zm0 2v.4l8 5.2 8-5.2V7H4zm16 10V9.7l-7.4 4.8a1.1 1.1 0 0 1-1.2 0L4 9.7V17h16z"/></svg>'
    };
  }
  return {
    defaultLabel: 'WEBSITE',
    brand: 'var(--accent-a)',
    cta: 'OPEN LINK',
    icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 4h6v6h-2V7.4l-7.3 7.3-1.4-1.4L16.6 6H14V4zM5 5h6v2H7v10h10v-4h2v6H5V5z"/></svg>'
  };
}

function syncUiSheetCutout(): void {
  const portrait = isPortraitViewport();
  if (portrait || !isHubView() || targetStage === 0 || stageUiEl.hidden) {
    stageRenderer.setUiCutout(0.5, 0.5, 0.44, 0);
    return;
  }
  const shell = stageUiEl.querySelector<HTMLElement>('.v2-bcast-shell, .v2-agency-shell');
  if (!shell) {
    stageRenderer.setUiCutout(0.5, 0.5, 0.44, 0);
    return;
  }
  const r = shell.getBoundingClientRect();
  const W = Math.max(1, window.innerWidth);
  const H = Math.max(1, window.innerHeight);
  if (r.width > 40 && r.height > 40) {
    stageRenderer.setUiCutout(
      (r.left + r.width * 0.5) / W,
      (r.top + r.height * 0.5) / H,
      Math.min(0.49, (r.width * 0.5 + 28) / W),
      Math.min(0.47, (r.height * 0.5 + 22) / H)
    );
  }
}

function categorizeExpressions(list: ResolvedExpression[]): Array<{ title: string; items: ResolvedExpression[] }> {
  const buckets: Record<'FACE' | 'EYES' | 'OUTFIT', ResolvedExpression[]> = { FACE: [], EYES: [], OUTFIT: [] };
  for (const item of list) {
    if (item.category === 'eyes') buckets.EYES.push(item);
    else if (item.category === 'outfit') buckets.OUTFIT.push(item);
    else if (item.category === 'face') buckets.FACE.push(item);
    else if (/EYE|STAR|HEART|BLINK|WINK|SQUINT|SHINE|HOLLOW|DARK|CRIMSON|DIZZY/i.test(item.label)) buckets.EYES.push(item);
    else if (/HAT|COAT|ROBE|MANTLE|GLASSES|SHADES|RIBBON|CHARM|TALISMAN|FAMILIAR|SCARF|GLOVE|CROWN|HAIRPIN|OUTFIT/i.test(item.label))
      buckets.OUTFIT.push(item);
    else buckets.FACE.push(item);
  }
  return (['FACE', 'EYES', 'OUTFIT'] as const)
    .filter((k) => buckets[k].length > 0)
    .map((k) => ({ title: k, items: buckets[k] }));
}

function syncHeroBackgroundType(animate = false): void {
  // Single clean position for JP names: monumental GPU JP+EN lockup behind Agency Stage 0;
  // full description pages (Solo, Duo, Agency Layer 2) show JP cleanly beside the English title (no redundant/squished background kanji!)
  const standHero = isAgencyStandView();
  const cur = getActiveTalent();
  const jp = `${cur.nativeFirst || ''}${cur.nativeLast || ''}`;
  const en = `${cur.firstName || ''} ${cur.lastName || ''}`.trim();
  stageRenderer.setHeroTypography(jp, en, standHero, standHero, false, animate);
}

/** Stationary 6-per-side angular gamey blade-teeth orbital selector fused along sculpted tapered vernier arcs (12 slots total).
 *  Sharp chamfered double-bevel armor silhouettes (NOT rounded pills!), zero tooth movement across hover/active,
 *  spoiler-free backlit silhouette split-shutters for Pre-Debut, and 100% static debossed '?' cartridge bays for vacant slots! */
interface ArcToothGeom {
  globalD: string;
  localD: string;
  crownD: string;
  minX: number;
  minY: number;
  boxW: number;
  boxH: number;
  centX: number;
  centY: number;
  labelX: number;
  labelY: number;
  mediaW: number;
  mediaH: number;
  innerSegD: string;
  claspD: string;
}

function buildTaperedSpine(
  ccx: number,
  ccy: number,
  rx: number,
  ry: number,
  uStart: number,
  uEnd: number,
  toAngle: (u: number) => number,
  wMax: number,
  wTip: number,
  steps = 56,
  focusU: number | null = null,
  swellPx = 0
): { fillD: string; centerD: string; tipA: [number, number, number]; tipB: [number, number, number] } {
  const outerPts: string[] = [];
  const innerPts: string[] = [];
  const midPts: string[] = [];
  let tipA: [number, number, number] = [0, 0, 0];
  let tipB: [number, number, number] = [0, 0, 0];

  for (let i = 0; i <= steps; i++) {
    const f = i / steps;
    const u = uStart + (uEnd - uStart) * f;
    const th = toAngle(u);
    const cs = Math.cos(th);
    const sn = Math.sin(th);
    const nxR = cs / rx;
    const nyR = sn / ry;
    const nLen = Math.hypot(nxR, nyR) || 1;
    const nx = nxR / nLen;
    const ny = nyR / nLen;
    const bx = ccx + cs * rx;
    const by = ccy + sn * ry;
    const bell = Math.pow(Math.sin(f * Math.PI), 0.72);
    const activeSwell = focusU !== null && swellPx > 0 ? Math.exp(-Math.pow((u - focusU) / 0.28, 2)) * swellPx * bell : 0;
    const hw = (wTip + (wMax - wTip) * bell + activeSwell) * 0.5;
    outerPts.push(`${i === 0 ? 'M' : 'L'}${(bx + nx * hw).toFixed(2)} ${(by + ny * hw).toFixed(2)}`);
    innerPts.push(`L${(bx - nx * hw).toFixed(2)} ${(by - ny * hw).toFixed(2)}`);
    midPts.push(`${i === 0 ? 'M' : 'L'}${bx.toFixed(2)} ${by.toFixed(2)}`);
    if (i === 0) tipA = [bx, by, th];
    if (i === steps) tipB = [bx, by, th];
  }
  innerPts.reverse();
  return { fillD: `${outerPts.join(' ')} ${innerPts.join(' ')} Z`, centerD: midPts.join(' '), tipA, tipB };
}

function buildHarmonicRibbon(
  ccx: number,
  ccy: number,
  rx: number,
  ry: number,
  uSpineStart: number,
  uSpineEnd: number,
  uChordStart: number,
  uChordEnd: number,
  toAngle: (u: number) => number,
  baseBow: number,
  peakBow: number,
  focusU: number | null,
  steps = 56
): { chordD: string; luneD: string; detourD: string } {
  const chordOut: string[] = [];
  const chordIn: string[] = [];
  const luneSpine: string[] = [];
  const luneChord: string[] = [];
  const detourPts: string[] = [];

  const evalSpine = (u: number): [number, number, number, number] => {
    const th = toAngle(u);
    const cs = Math.cos(th);
    const sn = Math.sin(th);
    const nxR = cs / rx;
    const nyR = sn / ry;
    const nLen = Math.hypot(nxR, nyR) || 1;
    return [ccx + cs * rx, ccy + sn * ry, nxR / nLen, nyR / nLen];
  };

  const entrySteps = 10;
  for (let i = 0; i < entrySteps; i++) {
    const u = uSpineStart + (uChordStart - uSpineStart) * (i / entrySteps);
    const [bx, by] = evalSpine(u);
    detourPts.push(`${i === 0 ? 'M' : 'L'}${bx.toFixed(2)} ${by.toFixed(2)}`);
  }

  for (let i = 0; i <= steps; i++) {
    const f = i / steps;
    const u = uChordStart + (uChordEnd - uChordStart) * f;
    const [bx, by, nx, ny] = evalSpine(u);
    const arch = Math.pow(Math.sin(f * Math.PI), 1.45);
    const pull = focusU !== null ? Math.exp(-Math.pow((u - focusU) / 0.42, 2)) : 0;
    const inset = arch * (baseBow + peakBow * pull);
    const cxP = bx - nx * inset;
    const cyP = by - ny * inset;
    const hw = (0.14 + (0.76 + 0.36 * pull) * Math.pow(Math.sin(f * Math.PI), 0.9)) * 0.5;

    chordOut.push(`${i === 0 ? 'M' : 'L'}${(cxP + nx * hw).toFixed(2)} ${(cyP + ny * hw).toFixed(2)}`);
    chordIn.push(`L${(cxP - nx * hw).toFixed(2)} ${(cyP - ny * hw).toFixed(2)}`);
    luneSpine.push(`${i === 0 ? 'M' : 'L'}${bx.toFixed(2)} ${by.toFixed(2)}`);
    luneChord.push(`L${cxP.toFixed(2)} ${cyP.toFixed(2)}`);
    detourPts.push(`L${cxP.toFixed(2)} ${cyP.toFixed(2)}`);
  }

  const exitSteps = 10;
  for (let i = 1; i <= exitSteps; i++) {
    const u = uChordEnd + (uSpineEnd - uChordEnd) * (i / exitSteps);
    const [bx, by] = evalSpine(u);
    detourPts.push(`L${bx.toFixed(2)} ${by.toFixed(2)}`);
  }

  chordIn.reverse();
  luneChord.reverse();
  return {
    chordD: `${chordOut.join(' ')} ${chordIn.join(' ')} Z`,
    luneD: `${luneSpine.join(' ')} ${luneChord.join(' ')} Z`,
    detourD: detourPts.join(' ')
  };
}

function buildArcFinial(px: number, py: number, tx: number, ty: number, len = 17, hw = 1.65): string {
  const tL = Math.hypot(tx, ty) || 1;
  const ux = tx / tL;
  const uy = ty / tL;
  const nx = -uy;
  const ny = ux;
  return `M${(px + ux * len).toFixed(1)} ${(py + uy * len).toFixed(1)} L${(px + nx * hw).toFixed(1)} ${(py + ny * hw).toFixed(1)} L${(px - ux * len * 0.52).toFixed(1)} ${(py - uy * len * 0.52).toFixed(1)} L${(px - nx * hw).toFixed(1)} ${(py - ny * hw).toFixed(1)} Z`;
}

function makeArcLut(
  ccx: number,
  ccy: number,
  rx: number,
  ry: number,
  railGap: number,
  uStart: number,
  uEnd: number,
  toAngle: (u: number) => number
) {
  const N = 160;
  const us = new Float64Array(N + 1);
  const cum = new Float64Array(N + 1);
  const evalNormalPt = (u: number, off: number): [number, number] => {
    const th = toAngle(u);
    const cs = Math.cos(th);
    const sn = Math.sin(th);
    const nxR = cs / rx;
    const nyR = sn / ry;
    const nLen = Math.hypot(nxR, nyR) || 1;
    return [ccx + cs * rx + (nxR / nLen) * off, ccy + sn * ry + (nyR / nLen) * off];
  };
  let px = 0;
  let py = 0;
  for (let i = 0; i <= N; i++) {
    const u = uStart + (uEnd - uStart) * (i / N);
    us[i] = u;
    const [x, y] = evalNormalPt(u, railGap);
    if (i > 0) cum[i] = cum[i - 1] + Math.hypot(x - px, y - py);
    px = x;
    py = y;
  }
  const totalLen = cum[N] || 1;
  const uAtS = (s: number): number => {
    const target = Math.max(0, Math.min(totalLen, s));
    let lo = 0;
    let hi = N;
    while (lo < hi - 1) {
      const mid = (lo + hi) >> 1;
      if (cum[mid] <= target) lo = mid;
      else hi = mid;
    }
    const span = cum[hi] - cum[lo];
    const frac = span > 1e-6 ? (target - cum[lo]) / span : 0;
    return us[lo] + (us[hi] - us[lo]) * frac;
  };
  const evalS = (s: number, off: number): [number, number] => evalNormalPt(uAtS(s), off);
  return { totalLen, uAtS, evalS };
}

function buildCurvedTooth(
  lut: ReturnType<typeof makeArcLut>,
  s0: number,
  s1: number,
  railGap: number,
  thick: number,
  labelPad: number,
  isPortraitBar = false
): ArcToothGeom {
  const segIn = Math.max(14, s1 - s0);
  const cIn = Math.min(5.5, segIn * 0.08, thick * 0.08);
  const ch0Radial = isPortraitBar ? thick * 0.24 : Math.min(thick * 0.29, 25);
  const ch0Arc = isPortraitBar ? segIn * 0.16 : segIn * 0.175;
  const ch1Radial = isPortraitBar ? thick * 0.24 : Math.min(thick * 0.165, 14);
  const ch1Arc = isPortraitBar ? segIn * 0.16 : segIn * 0.11;
  const finLift = isPortraitBar ? 3.5 : 5.0;
  const finRamp = segIn * 0.055;
  const finA = s0 + ch0Arc + segIn * 0.075;
  const finB = s1 - ch1Arc - segIn * 0.075;

  const pts: Array<[number, number]> = [];
  const push = (p: [number, number]) => {
    pts.push(p);
    return p;
  };

  push(lut.evalS(s0, railGap + cIn));
  const inSteps = 12;
  for (let i = 0; i <= inSteps; i++) {
    const s = s0 + cIn + ((segIn - cIn * 2) * i) / inSteps;
    push(lut.evalS(s, railGap));
  }
  push(lut.evalS(s1, railGap + cIn));

  const crownPts: Array<[number, number]> = [];
  crownPts.push(push(lut.evalS(s1, railGap + thick - ch1Radial)));
  crownPts.push(push(lut.evalS(s1 - ch1Arc, railGap + thick)));

  if (finB - finA > finRamp * 2.4) {
    crownPts.push(push(lut.evalS(finB, railGap + thick)));
    crownPts.push(push(lut.evalS(finB - finRamp, railGap + thick + finLift)));
    const finSteps = 7;
    for (let i = 1; i < finSteps; i++) {
      const s = finB - finRamp - ((finB - finA - finRamp * 2) * i) / finSteps;
      crownPts.push(push(lut.evalS(s, railGap + thick + finLift)));
    }
    crownPts.push(push(lut.evalS(finA + finRamp, railGap + thick + finLift)));
    crownPts.push(push(lut.evalS(finA, railGap + thick)));
  } else {
    const midSteps = 6;
    for (let i = 1; i < midSteps; i++) {
      const s = s1 - ch1Arc - ((segIn - ch0Arc - ch1Arc) * i) / midSteps;
      crownPts.push(push(lut.evalS(s, railGap + thick)));
    }
  }

  crownPts.push(push(lut.evalS(s0 + ch0Arc, railGap + thick)));
  crownPts.push(push(lut.evalS(s0, railGap + thick - ch0Radial)));

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [bx, by] of pts) {
    if (bx < minX) minX = bx;
    if (by < minY) minY = by;
    if (bx > maxX) maxX = bx;
    if (by > maxY) maxY = by;
  }
  const pad = 1;
  minX = Math.floor(minX - pad);
  minY = Math.floor(minY - pad);
  const boxW = Math.ceil(maxX + pad - minX);
  const boxH = Math.ceil(maxY + pad - minY);

  const fmtPoly = (arr: Array<[number, number]>, ox: number, oy: number, close: boolean) =>
    arr.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${(x - ox).toFixed(2)} ${(y - oy).toFixed(2)}`).join(' ') + (close ? ' Z' : '');

  const sMid = (s0 + s1) * 0.5;
  const [centX, centY] = lut.evalS(sMid, railGap + thick * 0.50);
  const [labelX, labelY] = lut.evalS(sMid, railGap + thick + finLift + labelPad);

  const segPts: string[] = [];
  const claspOuter: string[] = [];
  const claspInner: string[] = [];
  const cSteps = 14;
  for (let i = 0; i <= cSteps; i++) {
    const f = i / cSteps;
    const s = s0 + segIn * f;
    const [rxP, ryP] = lut.evalS(s, 0);
    segPts.push(`${i === 0 ? 'M' : 'L'}${rxP.toFixed(2)} ${ryP.toFixed(2)}`);
    const endStep = f < 0.08 || f > 0.92 ? 1.2 : 3.4;
    const [ox, oy] = lut.evalS(s, endStep * 0.55);
    const [ix, iy] = lut.evalS(s, -endStep);
    claspOuter.push(`${i === 0 ? 'M' : 'L'}${ox.toFixed(2)} ${oy.toFixed(2)}`);
    claspInner.push(`L${ix.toFixed(2)} ${iy.toFixed(2)}`);
  }
  claspInner.reverse();

  const mediaW = Math.ceil(Math.max(boxW, thick * 1.20));
  const mediaH = Math.ceil(Math.max(boxH, thick * 1.20));

  return {
    globalD: fmtPoly(pts, 0, 0, true),
    localD: fmtPoly(pts, minX, minY, true),
    crownD: fmtPoly(crownPts, 0, 0, false),
    minX,
    minY,
    boxW,
    boxH,
    centX,
    centY,
    labelX,
    labelY,
    mediaW,
    mediaH,
    innerSegD: segPts.join(' '),
    claspD: `${claspOuter.join(' ')} ${claspInner.join(' ')} Z`
  };
}

function renderOrbitalArc(): void {
  const show = isAgencyStandView();
  arcDockEl.hidden = !show;
  openProfileBtn.hidden = !show;
  const showArrows = show && resolvedTalents.length > 1;
  standPrevBtn.hidden = !showArrows;
  standNextBtn.hidden = !showArrows;
  if (!show) {
    lastPortraitArcSig = '';
    stageRenderer.setHoverTint(null);
    stageRenderer.setArcLayout(0, 0, false);
    return;
  }

  const MAX_PER_SIDE = 6;
  const W = Math.max(1, window.innerWidth);
  const H = Math.max(1, window.innerHeight);
  const portrait = isPortraitViewport();
  const n = resolvedTalents.length;
  const sealed = activePhase === 'predebut';

  // Fast in-place active-slot sync on portrait picker: avoids destroying/rebuilding SVG + 6 canvases when spamming fast talent switches!
  const portraitSig = portrait ? `${W}x${H}|${n}|${sealed ? 1 : 0}` : '';
  if (portrait && portraitSig === lastPortraitArcSig && arcDockEl.querySelector('.v2-arc-node')) {
    arcDockEl.querySelectorAll<HTMLElement>('.v2-arc-node[data-pod-idx]').forEach((node) => {
      const idx = Number(node.dataset.podIdx ?? -1);
      const isAct = idx === activeTalentIdx;
      node.classList.toggle('is-active', isAct);
      node.querySelector<HTMLButtonElement>('.v2-arc-pod')?.setAttribute('aria-pressed', String(isAct));
    });
    arcDockEl.querySelectorAll<SVGElement>('[data-tooth-clasp]').forEach((el) => {
      el.style.display = Number(el.getAttribute('data-tooth-clasp') ?? -1) === activeTalentIdx ? '' : 'none';
    });
    arcDockEl.querySelectorAll<SVGElement>('[data-tooth-glow]').forEach((el) => {
      el.classList.toggle('is-active', Number(el.getAttribute('data-tooth-glow') ?? -1) === activeTalentIdx);
    });
    arcDockEl.querySelectorAll<SVGElement>('[data-tooth-fx]').forEach((el) => {
      const idx = Number(el.getAttribute('data-tooth-fx') ?? -1);
      el.classList.toggle('is-active', idx === activeTalentIdx);
      el.classList.toggle('is-pulse', idx === activePulseIdx);
    });
    return;
  }
  lastPortraitArcSig = portraitSig;

  const backSvgParts: string[] = [];
  const frontSvgParts: string[] = [];
  const defsExtra: string[] = [];

  interface ToothNode {
    item: TalentProfile | null;
    idx: number;
    isLeft: boolean;
    geom: ArcToothGeom;
    thick: number;
  }

  const nodes: ToothNode[] = [];
  const cx = W * 0.50;

  if (portrait) {
    stageRenderer.setArcLayout(0, 0, false);
    const thick = Math.max(42, Math.min(58, Math.round(Math.min(W * 0.125, H * 0.070))));
    const railGap = 4.5;
    const spread = 1.24;
    const sideMargin = Math.max(14, W * 0.045);
    const maxRxRail = (W * 0.5 - sideMargin) / Math.sin(spread) - (thick + railGap + 4);
    const rxRail = Math.max(82, Math.min(maxRxRail, Math.min(W * 0.37, 176)));
    const ryRail = Math.min(H * 0.275, Math.max(rxRail * 1.38, 165));
    const arcBottomY = H - Math.max(108, H * 0.135);
    const cy = arcBottomY - (ryRail + railGap + thick);
    const toAngle = (u: number) => Math.PI * 0.5 - u;

    const spine = buildTaperedSpine(cx, cy, rxRail, ryRail, -spread - 0.10, spread + 0.10, toAngle, 2.4, 0.4, 48);
    backSvgParts.push(`<path class="v2-arc-rail-glow" d="${spine.centerD}" />`);
    backSvgParts.push(`<path class="v2-arc-spine" d="${spine.fillD}" />`);

    const lut = makeArcLut(cx, cy, rxRail, ryRail, railGap, -spread, spread, toAngle);
    const gapPx = 5;
    const slotLen = (lut.totalLen - gapPx * (MAX_PER_SIDE - 1)) / MAX_PER_SIDE;

    for (let slotIdx = 0; slotIdx < MAX_PER_SIDE; slotIdx++) {
      const s0 = slotIdx * (slotLen + gapPx);
      const s1 = s0 + slotLen;
      const geom = buildCurvedTooth(lut, s0, s1, railGap, thick, 10, true);
      const item = slotIdx < n ? resolvedTalents[slotIdx] : null;
      nodes.push({ item, idx: item ? slotIdx : -1, isLeft: false, geom, thick });
    }
  } else {
    const cy = H * 0.50;
    const rxRail = Math.min(W * 0.244, Math.max(256, H * 0.352));
    const ryRail = Math.min(H * 0.425, 412);
    const thick = Math.max(68, Math.min(96, Math.round(Math.min(W * 0.064, H * 0.102))));
    const railGap = 5.5;
    const spread = 0.92;

    const rightItems = resolvedTalents.slice(0, MAX_PER_SIDE).map((item, idx) => ({ item, idx }));
    const leftItems = resolvedTalents.slice(MAX_PER_SIDE, MAX_PER_SIDE * 2).map((item, k) => ({ item, idx: k + MAX_PER_SIDE }));
    // Main picker displays the primary 6-slot arc on the right; 2nd left arc (slots 7–12) is optional or auto-enabled when >6 talents exist.
    const showLeftArc = Boolean(SITE_CONFIG.agency.showSecondArc) || leftItems.length > 0;

    stageRenderer.setArcLayout(rxRail / W, ryRail / H, showLeftArc);

    const buildSide = (side: 'right' | 'left', items: Array<{ item: TalentProfile; idx: number }>) => {
      const isLeft = side === 'left';
      const hasPlayable = items.length > 0;
      const hasActiveHere = items.some((e) => e.idx === activeTalentIdx);
      const toAngle = (u: number) => (isLeft ? Math.PI - u : u);
      const ext = 0.14;
      const uSpineA = -spread - ext;
      const uSpineB = spread + ext;
      // Start & end the bowed inner chord slightly inside the spine tips (~62px lead-in/lead-out on main arc!)
      const uChordA = -spread + 0.04;
      const uChordB = spread - 0.04;

      const activeLocalSlot = items.findIndex((e) => e.idx === activeTalentIdx);
      const focusU =
        activeLocalSlot >= 0 ? -spread + ((activeLocalSlot + 0.5) / MAX_PER_SIDE) * (spread * 2) : null;

      // Flowing double-tapered crescent blade-spine + bowed silk harmonic chord (swells gracefully near active talent, ZERO clock ticks!)
      const spine = buildTaperedSpine(
        cx,
        cy,
        rxRail,
        ryRail,
        uSpineA,
        uSpineB,
        toAngle,
        hasPlayable ? 2.5 : 1.75,
        0.22,
        60,
        focusU,
        hasActiveHere ? 1.55 : 0
      );
      const ribbon = buildHarmonicRibbon(
        cx,
        cy,
        rxRail,
        ryRail,
        uSpineA,
        uSpineB,
        uChordA,
        uChordB,
        toAngle,
        hasPlayable ? 5.6 : 4.2,
        hasActiveHere ? 9.0 : 0,
        focusU,
        56
      );
      const quietCls = hasPlayable ? '' : ' is-quiet';
      backSvgParts.push(`<path class="v2-arc-rail-glow${quietCls}" d="${spine.centerD}" />`);
      if (hasActiveHere) {
        backSvgParts.push(`<path class="v2-arc-lune" d="${ribbon.luneD}" />`);
      }
      backSvgParts.push(`<path class="v2-arc-spine${quietCls}" d="${spine.fillD}" />`);
      backSvgParts.push(`<path class="v2-arc-subtrack${quietCls}" d="${ribbon.chordD}" />`);
      if (hasActiveHere) {
        // Traveling filament enters on the main spine, switches onto the bowed inner effect chord, and exits back onto the main spine!
        backSvgParts.push(`<path class="v2-arc-pulse-wave" d="${ribbon.detourD}" />`);
      }

      // Swept calligraphy feather-quill finials crowning top & bottom arc tips
      const tDirA = [-Math.sin(spine.tipA[2]) * rxRail, Math.cos(spine.tipA[2]) * ryRail];
      const tDirB = [-Math.sin(spine.tipB[2]) * rxRail, Math.cos(spine.tipB[2]) * ryRail];
      const sgn = isLeft ? 1 : -1;
      backSvgParts.push(`<path class="v2-arc-finial${quietCls}" d="${buildArcFinial(spine.tipA[0], spine.tipA[1], tDirA[0] * sgn, tDirA[1] * sgn, 17, 1.65)}" />`);
      backSvgParts.push(`<path class="v2-arc-finial${quietCls}" d="${buildArcFinial(spine.tipB[0], spine.tipB[1], -tDirB[0] * sgn, -tDirB[1] * sgn, 17, 1.65)}" />`);

      const lut = makeArcLut(cx, cy, rxRail, ryRail, railGap, -spread, spread, toAngle);
      const gapPx = Math.max(7, Math.min(10, Math.round(H * 0.010)));
      const slotLen = (lut.totalLen - gapPx * (MAX_PER_SIDE - 1)) / MAX_PER_SIDE;

      for (let slotIdx = 0; slotIdx < MAX_PER_SIDE; slotIdx++) {
        const s0 = slotIdx * (slotLen + gapPx);
        const s1 = s0 + slotLen;

        // Subtle tangent silk seam-sliver tucked along playable inter-tooth curves (flows WITH the arc — zero radial clock dashes!)
        if (hasPlayable && slotIdx > 0) {
          const sGap = s0 - gapPx * 0.5;
          const prox = activeLocalSlot >= 0 ? Math.max(0.18, 1 - Math.abs(slotIdx - 0.5 - activeLocalSlot) * 0.34) : 0.25;
          const [pA0, pA1] = lut.evalS(sGap - 4.8, 0);
          const [pB0, pB1] = lut.evalS(sGap + 4.8, 0);
          const [pO0, pO1] = lut.evalS(sGap, 1.9);
          const [pI0, pI1] = lut.evalS(sGap, -1.9);
          backSvgParts.push(
            `<path class="v2-arc-seam" style="opacity:${(0.20 + prox * 0.52).toFixed(2)}" d="M${pA0.toFixed(1)} ${pA1.toFixed(1)} L${pO0.toFixed(1)} ${pO1.toFixed(1)} L${pB0.toFixed(1)} ${pB1.toFixed(1)} L${pI0.toFixed(1)} ${pI1.toFixed(1)} Z" />`
          );
        }

        const geom = buildCurvedTooth(lut, s0, s1, railGap, thick, 13, false);
        const entry = items[slotIdx];
        nodes.push({
          item: entry ? entry.item : null,
          idx: entry ? entry.idx : -1,
          isLeft,
          geom,
          thick
        });
      }
    };

    buildSide('right', rightItems);
    if (showLeftArc) {
      buildSide('left', leftItems);
    }
  }

  // Build crisp angular vector SVG rims & stationary opaque HTML blade-teeth (z: 21 — wings pass cleanly BEHIND!)
  const nodesHtml = nodes
    .map(({ item, idx, isLeft, geom, thick }) => {
      const localCx = (geom.centX - geom.minX).toFixed(1);
      const localCy = (geom.centY - geom.minY).toFixed(1);
      const sealSz = Math.round(thick * 0.90);

      if (!item) {
        frontSvgParts.push(`<path class="v2-tooth-rim is-mystery" d="${geom.globalD}" />`);
        frontSvgParts.push(`<path class="v2-tooth-crown is-mystery" d="${geom.crownD}" />`);
        return `
          <div class="v2-arc-node is-mystery ${isLeft ? 'is-left-side' : ''}"
               aria-hidden="true"
               style="left:${geom.minX}px;top:${geom.minY}px;width:${geom.boxW}px;height:${geom.boxH}px;--pod-w:${sealSz}px;--pod-h:${sealSz}px;">
            <div class="v2-arc-pod is-empty" style="clip-path:path('${geom.localD}');">
              <div class="v2-tooth-center is-bay-fill" style="left:${localCx}px;top:${localCy}px;width:${geom.mediaW}px;height:${geom.mediaH}px;">
                ${VACANT_BAY_HTML}
              </div>
            </div>
          </div>`;
      }

      const isAct = idx === activeTalentIdx;
      const isPulse = idx === activePulseIdx;
      const pal = getTalentPalette(item);
      const iconSrc = item.iconUrl ? encodeAssetPath(item.iconUrl) : '';
      const gradId = `v2ToothGrad${idx}`;
      defsExtra.push(`
        <linearGradient id="${gradId}" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="${esc(pal.accentWarm)}" />
          <stop offset="50%" stop-color="${esc(pal.accentA)}" />
          <stop offset="100%" stop-color="${esc(pal.accentB)}" />
        </linearGradient>`);

      backSvgParts.push(
        `<path class="v2-arc-clasp" data-tooth-clasp="${idx}" d="${geom.claspD}" style="fill:url(#${gradId});filter:drop-shadow(0 0 7px ${esc(pal.accentA)});${isAct ? '' : 'display:none;'}" />`
      );
      backSvgParts.push(
        `<path class="v2-tooth-glow ${isAct ? 'is-active' : ''}" data-tooth-glow="${idx}" d="${geom.globalD}" style="stroke:${esc(pal.accentA)}" />`
      );
      frontSvgParts.push(`
        <g class="v2-tooth-fx ${isAct ? 'is-active' : ''} ${isPulse ? 'is-pulse' : ''}" data-tooth-fx="${idx}" style="--pod-a:${esc(pal.accentA)};--pod-b:${esc(pal.accentB)};--pod-warm:${esc(pal.accentWarm)};">
          <path class="v2-tooth-rim" d="${geom.globalD}" />
          <path class="v2-tooth-crown" d="${geom.crownD}" stroke="url(#${gradId})" />
          <path class="v2-tooth-base-lit" d="${geom.innerSegD}" stroke="url(#${gradId})" />
          <path class="v2-tooth-pulse" d="${geom.globalD}" />
        </g>`);

      // Pre-Debut sealed tooth: single-surface orbital total eclipse + diffused talent chroma mist aimed inward at the stage!
      const focusY = portrait ? H * 0.43 : H * 0.50;
      const dirAng = Math.atan2(focusY - geom.centY, W * 0.50 - geom.centX);
      const inner = sealed
        ? `<div class="v2-eclipse-vault" style="left:${localCx}px;top:${localCy}px;width:${geom.mediaW}px;height:${geom.mediaH}px;">
             <canvas class="v2-sealed-sil" data-sil-src="${esc(iconSrc)}" data-sil-w="${geom.mediaW}" data-sil-h="${geom.mediaH}" data-sil-a="${esc(pal.accentA)}" data-sil-b="${esc(pal.accentB)}" data-sil-warm="${esc(pal.accentWarm)}" data-sil-ang="${dirAng.toFixed(3)}" aria-hidden="true"></canvas>
             <span class="v2-eclipse-veil" aria-hidden="true"></span>
             <span class="v2-eclipse-label" aria-hidden="true">SEALED</span>
           </div>`
        : iconSrc
        ? `<div class="v2-tooth-media" style="left:${localCx}px;top:${localCy}px;width:${geom.mediaW}px;height:${geom.mediaH}px;">
             <img src="${esc(iconSrc)}" alt="${esc(item.firstName)}" width="${geom.mediaW}" height="${geom.mediaH}" decoding="async"${isAct ? ' fetchpriority="high"' : ''} />
             <canvas class="v2-pod-hiq" data-hiq-src="${esc(iconSrc)}" data-hiq-w="${geom.mediaW}" data-hiq-h="${geom.mediaH}" aria-hidden="true"></canvas>
           </div>`
        : `<div class="v2-tooth-center" style="left:${localCx}px;top:${localCy}px;width:${sealSz}px;height:${sealSz}px;"><span class="v2-card-fallback">${esc(item.nativeFirst || item.firstName.slice(0, 1))}</span></div>`;

      const jpTag = `${item.nativeFirst || ''}${item.nativeLast || ''}`;
      const aria = sealed
        ? `Sealed talent ${idx + 1}`
        : isAct
        ? `${item.firstName} ${item.lastName} (click again to view profile)`
        : `${item.firstName} ${item.lastName}`;
      const lblOffX = (geom.labelX - geom.minX).toFixed(1);
      const lblOffY = (geom.labelY - geom.minY).toFixed(1);

      // In Pre-Debut, shutter stamp already reads SEALED cleanly -> suppress duplicate floating hover tooltip!
      const metaHtml = sealed
        ? ''
        : `<div class="v2-arc-meta" style="left:${lblOffX}px;top:${lblOffY}px;">
             <span class="v2-arc-name">${esc(item.firstName)}</span>
             ${jpTag ? `<span class="v2-arc-jp">${esc(jpTag)}</span>` : ''}
           </div>`;

      return `
        <div class="v2-arc-node ${isAct ? 'is-active' : ''} ${isLeft ? 'is-left-side' : ''}"
             data-pod-talent="${esc(item.id)}"
             data-pod-idx="${idx}"
             style="left:${geom.minX}px;top:${geom.minY}px;width:${geom.boxW}px;height:${geom.boxH}px;--pod-w:${sealSz}px;--pod-h:${sealSz}px;--pod-a:${esc(pal.accentA)};--pod-b:${esc(pal.accentB)};--pod-warm:${esc(pal.accentWarm)};">
          <button type="button" class="v2-arc-pod ${sealed ? 'is-sealed' : ''}" data-arc-pick="${idx}" aria-label="${esc(aria)}" aria-pressed="${isAct}" style="clip-path:path('${geom.localD}');">
            ${inner}
          </button>
          ${metaHtml}
        </div>`;
    })
    .join('');

  const gradCoords = portrait ? 'x1="0%" y1="0%" x2="100%" y2="0%"' : 'x1="0%" y1="0%" x2="0%" y2="100%"';
  const backSvg = `
    <svg class="v2-arc-svg is-back" viewBox="0 0 ${W} ${H}" aria-hidden="true">
      <defs>
        <linearGradient id="v2ArcGrad" ${gradCoords}>
          <stop offset="0%" stop-color="var(--accent-b)" stop-opacity="0" />
          <stop offset="12%" stop-color="var(--accent-b)" stop-opacity="0.65" />
          <stop offset="50%" stop-color="var(--accent-a)" stop-opacity="0.96" />
          <stop offset="88%" stop-color="var(--accent-a)" stop-opacity="0.65" />
          <stop offset="100%" stop-color="var(--accent-b)" stop-opacity="0" />
        </linearGradient>
        ${defsExtra.join('')}
      </defs>
      ${backSvgParts.join('')}
    </svg>`;
  const frontSvg = `
    <svg class="v2-arc-svg is-front" viewBox="0 0 ${W} ${H}" aria-hidden="true">
      ${frontSvgParts.join('')}
    </svg>`;

  arcDockEl.innerHTML = `${backSvg}${nodesHtml}${frontSvg}`;

  // Exact SVG user-unit pulse wave math (immune to pathLength normalization quirks & round-cap dual-end wrapping!)
  arcDockEl.querySelectorAll<SVGPathElement>('.v2-arc-pulse-wave').forEach((p) => {
    try {
      const len = p.getTotalLength();
      if (len > 20) {
        const dash = Math.max(28, Math.min(92, len * 0.135));
        const gap = len + dash + 72;
        p.style.strokeDasharray = `${dash.toFixed(1)} ${gap.toFixed(1)}`;
        p.style.setProperty('--arc-from', `${(dash + 12).toFixed(1)}`);
        p.style.setProperty('--arc-to', `${-(len + 12).toFixed(1)}`);
      }
    } catch {
      // Fallback CSS dash values apply automatically
    }
  });

  if (sealed) {
    arcDockEl.querySelectorAll<HTMLCanvasElement>('canvas.v2-sealed-sil').forEach((cv) => {
      const src = cv.dataset.silSrc || '';
      const pw = Number(cv.dataset.silW || 96);
      const ph = Number(cv.dataset.silH || 96);
      const ca = cv.dataset.silA || '#695fb4';
      const cb = cv.dataset.silB || '#ae5174';
      const cw = cv.dataset.silWarm || '#e1dde3';
      const ang = Number(cv.dataset.silAng ?? Math.PI);
      paintSealedSilhouette(cv, src, pw, ph, ca, cb, cw, Number.isFinite(ang) ? ang : Math.PI);
    });
  } else {
    arcDockEl.querySelectorAll<HTMLCanvasElement>('canvas.v2-pod-hiq').forEach((cv) => {
      const src = cv.dataset.hiqSrc || '';
      const pw = Number(cv.dataset.hiqW || 96);
      const ph = Number(cv.dataset.hiqH || 96);
      if (src) paintSharpPortrait(cv, src, pw, ph);
    });
  }

  const setToothHover = (idx: number, on: boolean) => {
    arcDockEl.querySelector<SVGElement>(`[data-tooth-fx="${idx}"]`)?.classList.toggle('is-hovered', on);
    arcDockEl.querySelector<SVGElement>(`[data-tooth-glow="${idx}"]`)?.classList.toggle('is-hovered', on);
  };

  arcDockEl.querySelectorAll<HTMLButtonElement>('[data-arc-pick]').forEach((b) => {
    const idx = Number(b.dataset.arcPick);
    const tal = resolvedTalents[idx];
    b.addEventListener('pointerenter', () => {
      if (tal) stageRenderer.setHoverTint(getTalentPalette(tal).accentA);
      setToothHover(idx, true);
    });
    b.addEventListener('pointerleave', () => {
      stageRenderer.setHoverTint(null);
      setToothHover(idx, false);
    });
    b.addEventListener('focus', () => {
      if (b.matches(':focus-visible')) setToothHover(idx, true);
    });
    b.addEventListener('blur', () => setToothHover(idx, false));
    b.addEventListener('click', (e) => {
      // Agency roster icons ONLY select the model — clicking twice / double-clicking never opens the identity card (only VIEW PROFILE does!)
      if (idx === activeTalentIdx) return;
      const rect = b.getBoundingClientRect();
      const bx = e.clientX || rect.left + rect.width * 0.5;
      const by = e.clientY || rect.top + rect.height * 0.5;
      const pal = tal ? getTalentPalette(tal) : getActivePalette();
      spawnAuraBurst(bx, by, {
        accentA: pal.accentA,
        accentB: pal.accentB,
        accentWarm: pal.accentWarm,
        isCrest: true
      });
      activePulseIdx = idx;
      void switchAgencyTalent(idx);
    });
  });
}

function parseUrlOverrides(): { mode: SiteMode | null; phase: ResolvedPhase | null } {
  const qp = new URLSearchParams(window.location.search);
  const rawHash = (window.location.hash || '').replace(/^#\/?/, '').trim().toLowerCase();
  let mode: SiteMode | null = null;
  let phase: ResolvedPhase | null = null;
  if (rawHash) {
    for (const tk of rawHash.split(/[-/_&=]+/).filter(Boolean)) {
      if (!mode && (tk === 'solo' || tk === 'duo' || tk === 'agency')) mode = tk;
      else if (!phase && (tk === 'live' || tk === 'predebut')) phase = tk;
    }
  }
  const qm = (qp.get('mode') || '').trim().toLowerCase();
  const qpPh = (qp.get('phase') || '').trim().toLowerCase();
  if (!mode && (qm === 'solo' || qm === 'duo' || qm === 'agency')) mode = qm;
  if (!phase && (qpPh === 'live' || qpPh === 'predebut')) phase = qpPh;
  return { mode, phase };
}

async function loadSiteDataAndCatalog(): Promise<PakCatalog | null> {
  const [siteRes, catalog] = await Promise.all([
    fetch('/site-data.json', { cache: 'no-cache' })
      .then((r) => (r.ok ? (r.json() as Promise<Partial<SiteConfig>>) : null))
      .catch(() => null),
    fetchPakCatalog('/paks/catalog.pak')
  ]);

  if (siteRes) {
    const metaRes = siteRes as Partial<SiteConfig> & { siteTitle?: string; siteDescription?: string };
    if (typeof metaRes.siteTitle === 'string' && metaRes.siteTitle.trim()) {
      document.title = metaRes.siteTitle.trim();
    }
    if (typeof metaRes.siteDescription === 'string' && metaRes.siteDescription.trim()) {
      const md = document.querySelector<HTMLMetaElement>('meta[name="description"]');
      if (md) md.content = metaRes.siteDescription.trim();
    }
    if (siteRes.mode) SITE_CONFIG.mode = siteRes.mode;
    if (typeof siteRes.showModePreviewToggle === 'boolean') SITE_CONFIG.showModePreviewToggle = siteRes.showModePreviewToggle;
    if (siteRes.phase) SITE_CONFIG.phase = siteRes.phase;
    if (typeof siteRes.showPhasePreviewToggle === 'boolean') SITE_CONFIG.showPhasePreviewToggle = siteRes.showPhasePreviewToggle;
    if (siteRes.debutTimestamp) SITE_CONFIG.debutTimestamp = siteRes.debutTimestamp;
    if (siteRes.mobile) SITE_CONFIG.mobile = { ...SITE_CONFIG.mobile, ...siteRes.mobile };
    if (siteRes.creator) SITE_CONFIG.creator = { ...SITE_CONFIG.creator, ...siteRes.creator };
    if (siteRes.talent) {
      SITE_CONFIG.talent = {
        ...SITE_CONFIG.talent,
        ...siteRes.talent,
        affiliation: { ...SITE_CONFIG.talent.affiliation, ...(siteRes.talent.affiliation ?? {}) }
      };
    }
    if (siteRes.duo) {
      SITE_CONFIG.duo = {
        ...SITE_CONFIG.duo,
        ...siteRes.duo,
        media: { ...SITE_CONFIG.duo.media, ...(siteRes.duo.media ?? {}) }
      };
    }
    if (siteRes.agency) {
      SITE_CONFIG.agency = {
        ...SITE_CONFIG.agency,
        ...siteRes.agency,
        media: { ...SITE_CONFIG.agency.media, ...(siteRes.agency.media ?? {}) },
        talents:
          Array.isArray(siteRes.agency.talents) && siteRes.agency.talents.length > 0
            ? siteRes.agency.talents
            : SITE_CONFIG.agency.talents
      };
    }
    const rawSchedCfg = (siteRes as Partial<SiteConfig> & { scheduleSettings?: Partial<V2ScheduleSettings> }).scheduleSettings;
    if (rawSchedCfg && typeof rawSchedCfg === 'object') {
      if (typeof rawSchedCfg.enableSpecials === 'boolean') v2ScheduleSettings.enableSpecials = rawSchedCfg.enableSpecials;
      if (typeof rawSchedCfg.autoDetectSpecials === 'boolean') v2ScheduleSettings.autoDetectSpecials = rawSchedCfg.autoDetectSpecials;
      if (Array.isArray(rawSchedCfg.specialDays)) {
        v2ScheduleSettings.specialDays = rawSchedCfg.specialDays
          .map((d) => String(d || '').trim().toUpperCase().slice(0, 3))
          .filter((k) => k in DAY_ORDER);
      }
      if (typeof rawSchedCfg.sourceTimeZone === 'string' && rawSchedCfg.sourceTimeZone.trim()) {
        v2ScheduleSettings.sourceTimeZone = rawSchedCfg.sourceTimeZone.trim();
      }
      if (rawSchedCfg.clockFormat === 'auto' || rawSchedCfg.clockFormat === '12h' || rawSchedCfg.clockFormat === '24h') {
        v2ScheduleSettings.clockFormat = rawSchedCfg.clockFormat;
      }
      if (typeof rawSchedCfg.showScheduleInPredebut === 'boolean') {
        v2ScheduleSettings.showScheduleInPredebut = rawSchedCfg.showScheduleInPredebut;
      }
    }
  }
  readHtmlScheduleOverrides();
  ensureTemporalSupport();

  const ov = parseUrlOverrides();
  const ssMode = window.sessionStorage.getItem('v2_preview_mode') as SiteMode | null;
  const ssPhase = window.sessionStorage.getItem('v2_preview_phase') as ResolvedPhase | null;

  if (SITE_CONFIG.showModePreviewToggle && (ov.mode || ssMode)) {
    SITE_CONFIG.mode = (ov.mode || ssMode) as SiteMode;
  }
  if (SITE_CONFIG.showPhasePreviewToggle && (ov.phase || ssPhase)) {
    SITE_CONFIG.phase = (ov.phase || ssPhase) as ResolvedPhase;
  }

  activeMode = SITE_CONFIG.mode;
  agencyLayer = activeMode === 'agency' ? 'hub' : 'talent';
  configuredPhase = SITE_CONFIG.phase;
  debutAutoUnlocked = false;
  if (configuredPhase === 'auto') {
    activePhase = getDebutRemainingMs() > 0 ? 'predebut' : 'live';
  } else {
    activePhase = configuredPhase;
  }

  if (catalog && catalog.models.length > 0) {
    const entries: ManifestModelEntry[] = catalog.models;
    const used = new Set<number>();
    const merged: TalentProfile[] = [];
    for (const tpl of SITE_CONFIG.agency.talents) {
      const idx = entries.findIndex((e, i) => {
        if (used.has(i)) return false;
        const hay = `${e.id ?? ''} ${e.folder ?? ''} ${e.name ?? ''} ${e.pakUrl ?? ''}`.toLowerCase();
        if (e.id && e.id.toLowerCase() === tpl.id.toLowerCase()) return true;
        return Boolean(tpl.folderMatch && hay.includes(tpl.folderMatch.toLowerCase()));
      });
      if (idx < 0) continue;
      used.add(idx);
      const e = entries[idx];
      const ovById = new Map(tpl.expressions.map((x) => [x.id.toLowerCase(), x]));
      const exps =
        Array.isArray(e.expressions) && e.expressions.length > 0
          ? e.expressions.map((ex, k) => {
              const rawId = typeof ex === 'string' ? ex : ex.id || ex.name || ex.Name || `expr_${k}`;
              const cleanId = rawId.replace(/\.exp3\.json$/i, '');
              const o = ovById.get(cleanId.toLowerCase());
              return {
                id: cleanId,
                label: o?.label ? o.label.toUpperCase() : resolveCleanExpressionLabel(cleanId, tpl.expressions, k),
                category: o?.category,
                file: typeof ex === 'string' ? o?.file : ex.file || ex.File || o?.file
              };
            })
          : tpl.expressions;
      merged.push({
        ...tpl,
        pakUrl: e.pakUrl ? encodeAssetPath(e.pakUrl) : tpl.pakUrl,
        mobilePakUrl: e.mobilePakUrl ? encodeAssetPath(e.mobilePakUrl) : tpl.mobilePakUrl,
        modelUrl: encodeAssetPath(e.pakUrl || e.modelUrl || tpl.modelUrl),
        iconUrl: encodeAssetPath(e.iconUrl || tpl.iconUrl),
        expressions: exps
      });
    }
    const hidden = new Set(SITE_CONFIG.agency.hiddenModelIds ?? []);
    const visible = merged.filter((m) => !hidden.has(m.id));
    if (visible.length > 0) {
      resolvedTalents = visible;
      activeTalentIdx = 0;
      activeTalent = resolvedTalents[0];
    }
  }

  // Kick off instant background portrait palette extraction for every talent
  for (const tal of resolvedTalents) primeTalentPaletteFromIcon(tal);

  return catalog;
}

function renderTopBar(): void {
  const cr = SITE_CONFIG.creator as SiteConfig['creator'] & {
    label?: string;
    name?: string;
    ctaLabel?: string;
    ctaUrl?: string;
  };
  if (cr?.showCreatorNotch !== false) {
    const name = `${cr.nameFirst || ''} ${cr.nameLast || ''}`.trim() || (cr.name || '').trim();
    const prefix = cr.creditPrefix || cr.label || 'CREATED BY';
    const ctaHref = cr.commissionUrl || cr.portfolioUrl || cr.ctaUrl || '';
    const ctaText = cr.commissionLabel || cr.ctaLabel || 'COMMISSION';
    const link = ctaHref
      ? `<a class="v2-aura-btn is-subtle" href="${esc(ctaHref)}" target="_blank" rel="noopener noreferrer">${esc(ctaText)}</a>`
      : '';
    creatorEl.innerHTML = `<span>${esc(prefix)} <strong>${esc(name)}</strong></span>${link}`;
  } else {
    creatorEl.innerHTML = `<strong>${esc(activeMode === 'agency' ? SITE_CONFIG.agency.name : getActiveTalent().firstName)}</strong>`;
  }

  const navItems: Array<{ label: string; stage: number; isBack?: boolean }> = isHubView()
    ? [
        { label: 'TALENTS', stage: 0 },
        { label: 'BROADCAST', stage: 1 },
        { label: 'AGENCY', stage: 2 }
      ]
    : [
        ...(activeMode === 'agency' ? [{ label: 'ALL TALENTS', stage: -1, isBack: true }] : []),
        { label: 'PROFILE', stage: 0 },
        { label: 'FORM', stage: 1 },
        { label: 'MEDIA', stage: 2 },
        { label: 'LINKS', stage: 3 }
      ];

  topnavEl.classList.toggle('has-back', !isHubView() && activeMode === 'agency');
  topnavEl.innerHTML = navItems
    .map((it) => {
      const innerLabel = it.isBack
        ? `<span class="v2-back-prefix">ALL </span>TALENTS`
        : esc(it.label);
      return `<button type="button" class="v2-nav-btn v2-aura-btn ${it.isBack ? 'is-back' : ''} ${!it.isBack && targetStage === it.stage ? 'is-active' : ''}" data-nav-stage="${it.stage}"><span class="v2-aura-label">${innerLabel}</span></button>`;
    })
    .join('');
  registerAuraElements(creatorEl);
  registerAuraElements(topnavEl);

  topnavEl.querySelectorAll<HTMLButtonElement>('[data-nav-stage]').forEach((b) => {
    b.addEventListener('click', () => {
      const s = Number(b.dataset.navStage);
      if (s === -1) {
        void returnToAgencyHub();
      } else {
        goToStage(s);
      }
    });
  });

  const showDock = SITE_CONFIG.showModePreviewToggle || SITE_CONFIG.showPhasePreviewToggle;
  previewDockEl.hidden = !showDock;
  btnModeEl.hidden = !SITE_CONFIG.showModePreviewToggle;
  btnPhaseEl.hidden = !SITE_CONFIG.showPhasePreviewToggle;
  btnModeEl.textContent = `MODE  ${activeMode.toUpperCase()}`;
  btnPhaseEl.textContent = `PHASE  ${activePhase === 'predebut' ? 'PRE-DEBUT' : 'LIVE'}`;
}

function ensureDuoSecondaryLoaded(token: number): Promise<boolean> {
  const [p1, p2] = getDuoPartners();
  if (!p2 || p2.id === p1.id) return Promise.resolve(false);
  if (live2d.secondarySlot.model && live2d.secondarySlot.talentId === p2.id) {
    return Promise.resolve(true);
  }
  if (duoSecondaryPromise && duoSecondaryToken === token) {
    return duoSecondaryPromise;
  }
  duoSecondaryToken = token;
  duoSecondaryPromise = live2d.loadSlot(live2d.secondarySlot, p2, token, false).then((ok2) => {
    if (duoSecondaryToken === token) duoSecondaryPromise = null;
    if (!ok2 || token !== live2d.loadToken) return false;
    dynamicPalettes.set(p2.id, {
      accentA: live2d.secondarySlot.accentA,
      accentB: live2d.secondarySlot.accentB,
      accentWarm: live2d.secondarySlot.accentWarm
    });
    syncPodPaletteVars(p2.id);
    if (activeMode === 'duo' && duoActiveIdx === 1) {
      window.clearTimeout(loaderDelayTimer);
      setLoaderVisible(false);
      live2d.revealActiveSlot(1);
      live2d.triggerSwitchBounce();
      syncAccentVars();
      if (targetStage === 1 && !isHubView()) renderStageUi(false);
    } else {
      syncAccentVars();
    }
    return true;
  });
  return duoSecondaryPromise;
}

function renderRosterStrip(): void {
  const showDuo = activeMode === 'duo' && !isHubView();
  rosterStripEl.hidden = !showDuo;
  if (!showDuo) return;

  // Strictly 2 partner slots — runs the EXACT Agency Stage 0 curved blade-teeth & tapered calligraphy arc engine!
  const list = getDuoPartners().slice(0, 2);
  const sealed = activePhase === 'predebut';
  const portrait = isPortraitViewport();
  const activePal = getActivePalette();
  const W = Math.max(1, window.innerWidth);
  const H = Math.max(1, window.innerHeight);

  rosterStripEl.classList.toggle('is-duo-bar', portrait);
  rosterStripEl.classList.toggle('is-duo-arc', !portrait);
  rosterStripEl.style.setProperty('--duo-a', activePal.accentA);
  rosterStripEl.style.setProperty('--duo-b', activePal.accentB);
  rosterStripEl.style.setProperty('--duo-warm', activePal.accentWarm);

  const isCompactPhone = portrait && W <= 480;
  const boxW = portrait ? (isCompactPhone ? 142 : 168) : 158;
  const boxH = portrait ? (isCompactPhone ? 76 : 86) : 316;
  rosterStripEl.style.width = `${boxW}px`;
  rosterStripEl.style.height = `${boxH}px`;

  const backSvgParts: string[] = [];
  const frontSvgParts: string[] = [];
  const defsExtra: string[] = [];
  const geoms: Array<{ tal: TalentProfile; idx: number; geom: ArcToothGeom; thick: number }> = [];

  if (portrait) {
    const cx = boxW * 0.50;
    const cy = isCompactPhone ? -96 : -114;
    const rxRail = isCompactPhone ? 116 : 138;
    const ryRail = isCompactPhone ? 110 : 132;
    const thick = isCompactPhone ? 46 : 54;
    const railGap = 4.5;
    const spread = 0.43;
    const toAngle = (u: number) => Math.PI * 0.5 - u;
    const focusU = -spread + ((duoActiveIdx + 0.5) / 2) * (spread * 2);

    const spine = buildTaperedSpine(cx, cy, rxRail, ryRail, -spread - 0.12, spread + 0.12, toAngle, 2.3, 0.35, 36, focusU, 1.1);
    backSvgParts.push(`<path class="v2-arc-rail-glow" d="${spine.centerD}" />`);
    backSvgParts.push(`<path class="v2-arc-spine" style="fill:url(#v2DuoArcGrad)" d="${spine.fillD}" />`);

    const lut = makeArcLut(cx, cy, rxRail, ryRail, railGap, -spread, spread, toAngle);
    const gapPx = 6;
    const slotLen = (lut.totalLen - gapPx) / 2;
    list.forEach((tal, idx) => {
      const s0 = idx * (slotLen + gapPx);
      const geom = buildCurvedTooth(lut, s0, s0 + slotLen, railGap, thick, 8, true);
      geoms.push({ tal, idx, geom, thick });
    });
  } else {
    const cx = -212;
    const cy = boxH * 0.50;
    const rxRail = 248;
    const ryRail = 252;
    const thick = Math.max(76, Math.min(96, Math.round(Math.min(W * 0.064, H * 0.102))));
    const railGap = 5.5;
    const spread = 0.43;
    const toAngle = (u: number) => u;
    const ext = 0.14;
    const uSpineA = -spread - ext;
    const uSpineB = spread + ext;
    const uChordA = -spread + 0.03;
    const uChordB = spread - 0.03;
    const focusU = -spread + ((duoActiveIdx + 0.5) / 2) * (spread * 2);

    const spine = buildTaperedSpine(cx, cy, rxRail, ryRail, uSpineA, uSpineB, toAngle, 2.5, 0.22, 48, focusU, 1.5);
    const ribbon = buildHarmonicRibbon(cx, cy, rxRail, ryRail, uSpineA, uSpineB, uChordA, uChordB, toAngle, 5.2, 8.2, focusU, 44);
    backSvgParts.push(`<path class="v2-arc-rail-glow" d="${spine.centerD}" />`);
    backSvgParts.push(`<path class="v2-arc-lune" style="fill:url(#v2DuoArcGrad)" d="${ribbon.luneD}" />`);
    backSvgParts.push(`<path class="v2-arc-spine" style="fill:url(#v2DuoArcGrad)" d="${spine.fillD}" />`);
    backSvgParts.push(`<path class="v2-arc-subtrack" style="fill:url(#v2DuoArcGrad)" d="${ribbon.chordD}" />`);
    backSvgParts.push(`<path class="v2-arc-pulse-wave" d="${ribbon.detourD}" />`);

    const tDirA = [-Math.sin(spine.tipA[2]) * rxRail, Math.cos(spine.tipA[2]) * ryRail];
    const tDirB = [-Math.sin(spine.tipB[2]) * rxRail, Math.cos(spine.tipB[2]) * ryRail];
    backSvgParts.push(`<path class="v2-arc-finial" d="${buildArcFinial(spine.tipA[0], spine.tipA[1], -tDirA[0], -tDirA[1], 16, 1.6)}" />`);
    backSvgParts.push(`<path class="v2-arc-finial" d="${buildArcFinial(spine.tipB[0], spine.tipB[1], tDirB[0], tDirB[1], 16, 1.6)}" />`);

    const lut = makeArcLut(cx, cy, rxRail, ryRail, railGap, -spread, spread, toAngle);
    const gapPx = 8;
    const slotLen = (lut.totalLen - gapPx) / 2;

    const sGap = slotLen + gapPx * 0.5;
    const [pA0, pA1] = lut.evalS(sGap - 4.8, 0);
    const [pB0, pB1] = lut.evalS(sGap + 4.8, 0);
    const [pO0, pO1] = lut.evalS(sGap, 1.9);
    const [pI0, pI1] = lut.evalS(sGap, -1.9);
    backSvgParts.push(
      `<path class="v2-arc-seam" style="opacity:0.62" d="M${pA0.toFixed(1)} ${pA1.toFixed(1)} L${pO0.toFixed(1)} ${pO1.toFixed(1)} L${pB0.toFixed(1)} ${pB1.toFixed(1)} L${pI0.toFixed(1)} ${pI1.toFixed(1)} Z" />`
    );

    list.forEach((tal, idx) => {
      const s0 = idx * (slotLen + gapPx);
      const geom = buildCurvedTooth(lut, s0, s0 + slotLen, railGap, thick, 12, false);
      geoms.push({ tal, idx, geom, thick });
    });
  }

  const nodesHtml = geoms
    .map(({ tal, idx, geom, thick }) => {
      const isAct = idx === duoActiveIdx;
      const pal = getTalentPalette(tal);
      const iconSrc = tal.iconUrl ? encodeAssetPath(tal.iconUrl) : '';
      const localCx = (geom.centX - geom.minX).toFixed(1);
      const localCy = (geom.centY - geom.minY).toFixed(1);
      const sealSz = Math.round(thick * 0.90);
      const gradId = `v2DuoToothGrad${idx}`;

      defsExtra.push(`
        <linearGradient id="${gradId}" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="${esc(pal.accentWarm)}" />
          <stop offset="50%" stop-color="${esc(pal.accentA)}" />
          <stop offset="100%" stop-color="${esc(pal.accentB)}" />
        </linearGradient>`);

      backSvgParts.push(
        `<path class="v2-arc-clasp" data-tooth-clasp="${idx}" d="${geom.claspD}" style="fill:url(#${gradId});filter:drop-shadow(0 0 7px ${esc(pal.accentA)});${isAct ? '' : 'display:none;'}" />`
      );
      backSvgParts.push(
        `<path class="v2-tooth-glow ${isAct ? 'is-active' : ''}" data-duo-glow="${idx}" d="${geom.globalD}" style="stroke:${esc(pal.accentA)}" />`
      );
      frontSvgParts.push(`
        <g class="v2-tooth-fx ${isAct ? 'is-active' : ''}" data-duo-fx="${idx}" style="--pod-a:${esc(pal.accentA)};--pod-b:${esc(pal.accentB)};--pod-warm:${esc(pal.accentWarm)};">
          <path class="v2-tooth-rim" d="${geom.globalD}" />
          <path class="v2-tooth-crown" d="${geom.crownD}" stroke="url(#${gradId})" />
          <path class="v2-tooth-base-lit" d="${geom.innerSegD}" stroke="url(#${gradId})" />
          <path class="v2-tooth-pulse" d="${geom.globalD}" />
        </g>`);

      const inner = sealed
        ? `<div class="v2-eclipse-vault" style="left:${localCx}px;top:${localCy}px;width:${geom.mediaW}px;height:${geom.mediaH}px;">
             <canvas class="v2-sealed-sil" data-sil-src="${esc(iconSrc)}" data-sil-w="${geom.mediaW}" data-sil-h="${geom.mediaH}" data-sil-a="${esc(pal.accentA)}" data-sil-b="${esc(pal.accentB)}" data-sil-warm="${esc(pal.accentWarm)}" data-sil-ang="${Math.PI.toFixed(3)}" aria-hidden="true"></canvas>
             <span class="v2-eclipse-veil" aria-hidden="true"></span>
             <span class="v2-eclipse-label" aria-hidden="true">SEALED</span>
           </div>`
        : iconSrc
        ? `<div class="v2-tooth-media" style="left:${localCx}px;top:${localCy}px;width:${geom.mediaW}px;height:${geom.mediaH}px;">
             <img src="${esc(iconSrc)}" alt="${esc(tal.firstName)}" width="${geom.mediaW}" height="${geom.mediaH}" decoding="async"${isAct ? ' fetchpriority="high"' : ''} />
             <canvas class="v2-pod-hiq" data-hiq-src="${esc(iconSrc)}" data-hiq-w="${geom.mediaW}" data-hiq-h="${geom.mediaH}" aria-hidden="true"></canvas>
           </div>`
        : `<div class="v2-tooth-center" style="left:${localCx}px;top:${localCy}px;width:${sealSz}px;height:${sealSz}px;"><span class="v2-card-fallback">${esc(tal.nativeFirst || tal.firstName.slice(0, 1))}</span></div>`;

      const aria = sealed ? `Sealed partner ${idx + 1}` : `${tal.firstName} ${tal.lastName}`.trim();
      const tagHtml = !portrait && !sealed ? `<span class="v2-duo-node-tag" aria-hidden="true">${esc(tal.firstName)}</span>` : '';

      return `
        <div class="v2-arc-node is-duo-node ${isAct ? 'is-active' : ''}"
             data-pod-talent="${esc(tal.id)}"
             data-duo-idx="${idx}"
             style="left:${geom.minX}px;top:${geom.minY}px;width:${geom.boxW}px;height:${geom.boxH}px;--pod-w:${sealSz}px;--pod-h:${sealSz}px;--pod-a:${esc(pal.accentA)};--pod-b:${esc(pal.accentB)};--pod-warm:${esc(pal.accentWarm)};">
          <button type="button" class="v2-arc-pod ${sealed ? 'is-sealed' : ''}" data-pick-idx="${idx}" aria-label="${esc(aria)}" aria-pressed="${isAct}" style="clip-path:path('${geom.localD}');">
            ${inner}
          </button>
          ${tagHtml}
        </div>`;
    })
    .join('');

  const gradCoords = portrait ? 'x1="0%" y1="0%" x2="100%" y2="0%"' : 'x1="0%" y1="0%" x2="0%" y2="100%"';
  const backSvg = `
    <svg class="v2-arc-svg is-back" viewBox="0 0 ${boxW} ${boxH}" aria-hidden="true">
      <defs>
        <linearGradient id="v2DuoArcGrad" ${gradCoords}>
          <stop offset="0%" stop-color="var(--duo-b, var(--accent-b))" stop-opacity="0" />
          <stop offset="14%" stop-color="var(--duo-b, var(--accent-b))" stop-opacity="0.72" />
          <stop offset="50%" stop-color="var(--duo-a, var(--accent-a))" stop-opacity="0.98" />
          <stop offset="86%" stop-color="var(--duo-a, var(--accent-a))" stop-opacity="0.72" />
          <stop offset="100%" stop-color="var(--duo-b, var(--accent-b))" stop-opacity="0" />
        </linearGradient>
        ${defsExtra.join('')}
      </defs>
      ${backSvgParts.join('')}
    </svg>`;
  const frontSvg = `
    <svg class="v2-arc-svg is-front" viewBox="0 0 ${boxW} ${boxH}" aria-hidden="true">
      ${frontSvgParts.join('')}
    </svg>`;

  rosterStripEl.innerHTML = `${backSvg}${nodesHtml}${frontSvg}`;
  registerAuraElements(rosterStripEl);

  rosterStripEl.querySelectorAll<SVGPathElement>('.v2-arc-pulse-wave').forEach((p) => {
    try {
      const len = p.getTotalLength();
      if (len > 20) {
        const dash = Math.max(22, Math.min(64, len * 0.16));
        const gap = len + dash + 56;
        p.style.strokeDasharray = `${dash.toFixed(1)} ${gap.toFixed(1)}`;
        p.style.setProperty('--arc-from', `${(dash + 10).toFixed(1)}`);
        p.style.setProperty('--arc-to', `${-(len + 10).toFixed(1)}`);
      }
    } catch {
      // Fallback CSS dash values apply
    }
  });

  if (sealed) {
    rosterStripEl.querySelectorAll<HTMLCanvasElement>('canvas.v2-sealed-sil').forEach((cv) => {
      paintSealedSilhouette(
        cv,
        cv.dataset.silSrc || '',
        Number(cv.dataset.silW || 96),
        Number(cv.dataset.silH || 96),
        cv.dataset.silA || activePal.accentA,
        cv.dataset.silB || activePal.accentB,
        cv.dataset.silWarm || activePal.accentWarm,
        Number(cv.dataset.silAng ?? Math.PI)
      );
    });
  } else {
    rosterStripEl.querySelectorAll<HTMLCanvasElement>('canvas.v2-pod-hiq').forEach((cv) => {
      const src = cv.dataset.hiqSrc || '';
      if (src) paintSharpPortrait(cv, src, Number(cv.dataset.hiqW || 96), Number(cv.dataset.hiqH || 96));
    });
  }

  rosterStripEl.querySelectorAll<HTMLButtonElement>('[data-pick-idx]').forEach((b) => {
    const idx = Number(b.dataset.pickIdx);
    const fxG = rosterStripEl.querySelector<SVGGElement>(`[data-duo-fx="${idx}"]`);
    const glowP = rosterStripEl.querySelector<SVGPathElement>(`[data-duo-glow="${idx}"]`);
    const setHov = (on: boolean) => {
      fxG?.classList.toggle('is-hovered', on);
      glowP?.classList.toggle('is-hovered', on);
    };
    b.addEventListener('pointerenter', () => setHov(true));
    b.addEventListener('pointerleave', () => setHov(false));
    b.addEventListener('focus', () => setHov(true));
    b.addEventListener('blur', () => setHov(false));

    b.addEventListener('click', (e) => {
      const rect = b.getBoundingClientRect();
      const tal = list[idx];
      const pal = tal ? getTalentPalette(tal) : getActivePalette();
      spawnAuraBurst(e.clientX || rect.left + rect.width * 0.5, e.clientY || rect.top + rect.height * 0.5, {
        accentA: pal.accentA,
        accentB: pal.accentB,
        accentWarm: pal.accentWarm,
        isCrest: true
      });
      if (idx === duoActiveIdx) return;

      const nextIdx: 0 | 1 = idx === 1 ? 1 : 0;
      const dir: -1 | 1 = nextIdx === 1 ? 1 : -1;
      duoActiveIdx = nextIdx;
      live2d.resetAllExpressions(true);
      stopVoiceCue();
      // Immediately clear/hide outgoing partner so the 1st model vanishes cleanly while the 2nd loads or slides in!
      live2d.beginModelSwitch(dir);
      stageRenderer.triggerStandSwitch(dir);
      syncAccentVars();
      syncHeroBackgroundType(true);
      renderRosterStrip();
      renderStageUi(true);

      const targetSlot = nextIdx === 1 ? live2d.secondarySlot : live2d.primarySlot;
      if (targetSlot.model && (!tal || targetSlot.talentId === tal.id)) {
        window.clearTimeout(loaderDelayTimer);
        setLoaderVisible(false);
        live2d.revealActiveSlot(dir);
        live2d.triggerSwitchBounce();
      } else {
        const isPort = isPortraitViewport();
        const loaderX = isPort ? 0.5 : targetStage === 1 || targetStage === 3 ? 0.275 : 0.665;
        const loaderY = isPort ? 0.30 : 0.48;
        window.clearTimeout(loaderDelayTimer);
        setLoaderVisible(true, loaderX, loaderY);
        if (nextIdx === 1) {
          void ensureDuoSecondaryLoaded(live2d.loadToken);
        }
      }
    });
  });
}

interface ResolvedVideoSource {
  kind: 'iframe' | 'html5' | 'empty';
  src: string;
  provider: string;
  poster?: string;
  externalUrl?: string;
}

function parseYouTubeStartSec(raw: string | null): number {
  if (!raw) return 0;
  if (/^\d+$/.test(raw)) return Number(raw);
  const m = raw.match(/(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?/i);
  if (!m) return 0;
  return (Number(m[1] || 0) * 3600) + (Number(m[2] || 0) * 60) + Number(m[3] || 0);
}

/** Universal safe video link parser supporting YouTube, Twitch, Vimeo, Bilibili, Streamable, Dailymotion, TikTok, Niconico, Drive & HTML5 files */
function resolveVideoSource(youtubeId?: string, videoUrl?: string, accentHex = '#695fb4'): ResolvedVideoSource {
  const cleanAccent = accentHex.replace(/[^0-9a-fA-F]/g, '').slice(0, 6) || '695fb4';
  const rawYt = (youtubeId || '').trim();
  const rawUrl = (videoUrl || '').trim();
  const candidate = rawUrl || rawYt;
  if (!candidate) return { kind: 'empty', src: '', provider: 'UNSET' };

  // Raw 11-char YouTube ID shortcut
  if (/^[a-zA-Z0-9_-]{11}$/.test(rawYt) && !rawUrl) {
    return {
      kind: 'iframe',
      src: `https://www.youtube-nocookie.com/embed/${rawYt}?autoplay=1&rel=0&modestbranding=1&playsinline=1&color=white`,
      provider: 'YOUTUBE',
      poster: `https://i.ytimg.com/vi/${rawYt}/hqdefault.jpg`,
      externalUrl: `https://www.youtube.com/watch?v=${rawYt}`
    };
  }

  // Relative local media path or blob URL -> direct custom HTML5 anime player
  if (candidate.startsWith('/') || candidate.startsWith('blob:') || candidate.startsWith('./')) {
    return {
      kind: 'html5',
      src: candidate.startsWith('blob:') ? candidate : encodeAssetPath(candidate),
      provider: 'VIDEO'
    };
  }

  let parsed: URL | null = null;
  try {
    parsed = new URL(/^https?:\/\//i.test(candidate) ? candidate : `https://${candidate}`);
  } catch {
    return { kind: 'empty', src: '', provider: 'INVALID LINK' };
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { kind: 'empty', src: '', provider: 'UNSUPPORTED' };
  }

  const host = parsed.hostname.replace(/^www\./i, '').toLowerCase();
  const path = parsed.pathname;

  // Direct HTML5 video files
  if (/\.(mp4|webm|mov|m4v|ogv|ogg)(\?|$)/i.test(path)) {
    return { kind: 'html5', src: parsed.href, provider: 'DIRECT VIDEO', externalUrl: parsed.href };
  }

  // YouTube (watch, youtu.be, shorts, live, embed, youtube-nocookie)
  if (host === 'youtu.be' || host.endsWith('youtube.com') || host.endsWith('youtube-nocookie.com')) {
    let id = '';
    if (host === 'youtu.be') {
      id = path.split('/').filter(Boolean)[0] || '';
    } else if (parsed.searchParams.get('v')) {
      id = parsed.searchParams.get('v') || '';
    } else {
      const m = path.match(/^\/(?:embed|shorts|live|v)\/([a-zA-Z0-9_-]{11})/);
      if (m) id = m[1];
    }
    if (/^[a-zA-Z0-9_-]{11}$/.test(id)) {
      const start = parseYouTubeStartSec(parsed.searchParams.get('t') || parsed.searchParams.get('start'));
      const startQ = start > 0 ? `&start=${start}` : '';
      return {
        kind: 'iframe',
        src: `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0&modestbranding=1&playsinline=1&color=white${startQ}`,
        provider: 'YOUTUBE',
        poster: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
        externalUrl: `https://www.youtube.com/watch?v=${id}`
      };
    }
  }

  // Twitch (clips, VODs, live channels)
  const parentHost = encodeURIComponent(window.location.hostname || 'localhost');
  if (host === 'clips.twitch.tv') {
    const slug = path.split('/').filter(Boolean)[0] || '';
    if (slug) {
      return {
        kind: 'iframe',
        src: `https://clips.twitch.tv/embed?clip=${encodeURIComponent(slug)}&parent=${parentHost}&autoplay=true`,
        provider: 'TWITCH CLIP',
        externalUrl: parsed.href
      };
    }
  }
  if (host === 'twitch.tv' || host === 'm.twitch.tv') {
    const clipM = path.match(/^\/[^/]+\/clip\/([a-zA-Z0-9_-]+)/);
    if (clipM) {
      return {
        kind: 'iframe',
        src: `https://clips.twitch.tv/embed?clip=${encodeURIComponent(clipM[1])}&parent=${parentHost}&autoplay=true`,
        provider: 'TWITCH CLIP',
        externalUrl: parsed.href
      };
    }
    const vodM = path.match(/^\/videos\/(\d+)/);
    if (vodM) {
      return {
        kind: 'iframe',
        src: `https://player.twitch.tv/?video=${vodM[1]}&parent=${parentHost}&autoplay=true`,
        provider: 'TWITCH VOD',
        externalUrl: parsed.href
      };
    }
    const chan = path.split('/').filter(Boolean)[0] || '';
    if (chan && /^[a-zA-Z0-9_]+$/.test(chan)) {
      return {
        kind: 'iframe',
        src: `https://player.twitch.tv/?channel=${encodeURIComponent(chan)}&parent=${parentHost}&autoplay=true`,
        provider: 'TWITCH',
        externalUrl: parsed.href
      };
    }
  }

  // Vimeo (uses model's dynamic accent color!)
  if (host === 'vimeo.com' || host === 'player.vimeo.com') {
    const m = path.match(/\/(?:video\/)?(\d+)/);
    if (m) {
      return {
        kind: 'iframe',
        src: `https://player.vimeo.com/video/${m[1]}?autoplay=1&dnt=1&color=${cleanAccent}`,
        provider: 'VIMEO',
        externalUrl: `https://vimeo.com/${m[1]}`
      };
    }
  }

  // Bilibili
  if (host.endsWith('bilibili.com')) {
    const bv = path.match(/\/video\/(BV[0-9A-Za-z]+)/i);
    if (bv) {
      return {
        kind: 'iframe',
        src: `https://player.bilibili.com/player.html?bvid=${encodeURIComponent(bv[1])}&autoplay=1&high_quality=1&danmaku=0`,
        provider: 'BILIBILI',
        externalUrl: parsed.href
      };
    }
    const av = path.match(/\/video\/av(\d+)/i);
    if (av) {
      return {
        kind: 'iframe',
        src: `https://player.bilibili.com/player.html?aid=${av[1]}&autoplay=1&high_quality=1&danmaku=0`,
        provider: 'BILIBILI',
        externalUrl: parsed.href
      };
    }
  }

  // Streamable
  if (host === 'streamable.com') {
    const slug = path.replace(/^\/e\//, '/').split('/').filter(Boolean)[0] || '';
    if (slug) {
      return {
        kind: 'iframe',
        src: `https://streamable.com/e/${encodeURIComponent(slug)}?autoplay=1`,
        provider: 'STREAMABLE',
        externalUrl: parsed.href
      };
    }
  }

  // Dailymotion
  if (host === 'dailymotion.com' || host === 'dai.ly') {
    const id = host === 'dai.ly' ? path.split('/').filter(Boolean)[0] : path.match(/\/video\/([a-zA-Z0-9]+)/)?.[1];
    if (id) {
      return {
        kind: 'iframe',
        src: `https://www.dailymotion.com/embed/video/${encodeURIComponent(id)}?autoplay=1`,
        provider: 'DAILYMOTION',
        externalUrl: parsed.href
      };
    }
  }

  // TikTok
  if (host.endsWith('tiktok.com')) {
    const id = path.match(/\/video\/(\d+)/)?.[1];
    if (id) {
      return {
        kind: 'iframe',
        src: `https://www.tiktok.com/embed/v2/${id}`,
        provider: 'TIKTOK',
        externalUrl: parsed.href
      };
    }
  }

  // Niconico
  if (host.endsWith('nicovideo.jp')) {
    const id = path.match(/\/watch\/([a-z]{2}\d+)/i)?.[1];
    if (id) {
      return {
        kind: 'iframe',
        src: `https://embed.nicovideo.jp/watch/${encodeURIComponent(id)}`,
        provider: 'NICONICO',
        externalUrl: parsed.href
      };
    }
  }

  // Google Drive preview
  if (host === 'drive.google.com') {
    const id = path.match(/\/file\/d\/([a-zA-Z0-9_-]+)/)?.[1];
    if (id) {
      return {
        kind: 'iframe',
        src: `https://drive.google.com/file/d/${encodeURIComponent(id)}/preview`,
        provider: 'DRIVE VIDEO',
        externalUrl: parsed.href
      };
    }
  }

  // Raw YouTube ID fallback
  if (/^[a-zA-Z0-9_-]{11}$/.test(rawYt)) {
    return {
      kind: 'iframe',
      src: `https://www.youtube-nocookie.com/embed/${rawYt}?autoplay=1&rel=0&modestbranding=1&playsinline=1&color=white`,
      provider: 'YOUTUBE',
      poster: `https://i.ytimg.com/vi/${rawYt}/hqdefault.jpg`,
      externalUrl: `https://www.youtube.com/watch?v=${rawYt}`
    };
  }

  // Safe generic HTTPS embed fallback
  return { kind: 'iframe', src: parsed.href, provider: 'STREAM', externalUrl: parsed.href };
}

function getCurrentVideoKey(): string {
  return `${activeMode}:${agencyLayer}:${targetStage}:${getActiveTalent().id}:${activePhase}`;
}

/** Collapse ONLY the inline media theater back to its idle poster in-place (zero section blink, zero WebGL calendar rebuild!) */
function collapseInlineTheaterInPlace(): boolean {
  const existing = stageUiEl.querySelector<HTMLElement>('[data-v2-theater]');
  if (!existing || !activeInlineTheaterCfg) return false;
  const host = document.createElement('div');
  host.innerHTML = renderInlineTheaterHtml(activeInlineTheaterCfg.media, activeInlineTheaterCfg.defaultTitle, false).trim();
  const replacement = host.firstElementChild as HTMLElement | null;
  if (!replacement) return false;
  existing.replaceWith(replacement);
  registerAuraElements(replacement);
  wireInlineTheater(replacement);
  return true;
}

function stopInlineVideo(rerender = false): void {
  if (activeVideoEl) {
    activeVideoEl.pause();
    activeVideoEl.removeAttribute('src');
    activeVideoEl.load();
    activeVideoEl = null;
  }
  const hasOpenTheaterDom = Boolean(stageUiEl.querySelector('.v2-theater.is-playing'));
  const wasActive = inlineVideoPlaying || inlineVideoExpanded || hasOpenTheaterDom;
  inlineVideoPlaying = false;
  inlineVideoExpanded = false;
  cinemaScrimEl.hidden = true;
  stageUiEl.classList.remove('is-cinema');
  syncPredebutTimerPlacement(false);
  if (rerender && wasActive) {
    if (!collapseInlineTheaterInPlace()) renderStageUi(false);
  }
}

function formatMediaClock(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const total = Math.floor(sec);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function renderStandbyReelHtml(title: string): string {
  return `
    <div class="v2-theater-standby">
      <span class="v2-standby-aura" aria-hidden="true"></span>
      <span class="v2-standby-bars" aria-hidden="true"></span>
      <svg class="v2-standby-ring" viewBox="0 0 180 180" aria-hidden="true">
        <defs>
          <linearGradient id="v2StGradA" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stop-color="var(--accent-warm)" stop-opacity="0.96"/>
            <stop offset="55%" stop-color="var(--accent-a)" stop-opacity="0.72"/>
            <stop offset="100%" stop-color="var(--accent-b)" stop-opacity="0"/>
          </linearGradient>
          <linearGradient id="v2StGradB" x1="100%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stop-color="#ffffff" stop-opacity="0.88"/>
            <stop offset="50%" stop-color="var(--accent-b)" stop-opacity="0.58"/>
            <stop offset="100%" stop-color="var(--accent-a)" stop-opacity="0"/>
          </linearGradient>
        </defs>
        <g class="v2-st-tilt-back">
          <ellipse class="v2-st-halo" cx="90" cy="90" rx="74" ry="20" />
        </g>
        <path class="v2-st-arc is-a" d="M 28 90 A 62 62 0 0 1 142 56" stroke="url(#v2StGradA)" />
        <path class="v2-st-arc is-b" d="M 152 90 A 62 62 0 0 1 38 124" stroke="url(#v2StGradB)" />
        <path class="v2-st-arc is-c" d="M 48 90 A 42 42 0 1 1 122 118" />
        <circle class="v2-st-limb" cx="87" cy="90" r="30" />
        <circle class="v2-st-core" cx="93" cy="90" r="27" />
        <path class="v2-st-glint is-1" d="M 55 83 L 57.2 88.2 L 62.4 90.4 L 57.2 92.6 L 55 97.8 L 52.8 92.6 L 47.6 90.4 L 52.8 88.2 Z" />
        <path class="v2-st-glint is-2" d="M 134 52 L 135.4 55.6 L 139 57 L 135.4 58.4 L 134 62 L 132.6 58.4 L 129 57 L 132.6 55.6 Z" />
      </svg>
      <div class="v2-standby-copy">
        <span class="v2-standby-title">${esc(title)}</span>
        <span class="v2-standby-sub">VIDEO COMING SOON</span>
      </div>
    </div>`;
}

/* Bespoke animated Anime Eclipse-Crest Play Emblem — mathematically dead-center viewBox(0..100), ZERO drift! */
function renderAnimePlayCrestSvg(cls = 'v2-play-crest-svg'): string {
  return `<svg class="${cls}" viewBox="0 0 100 100" shape-rendering="geometricPrecision" aria-hidden="true">
    <g class="v2-pc-outer">
      <circle class="v2-pc-ring-outer" cx="50" cy="50" r="43" stroke-dasharray="86 49.09" />
      <path class="v2-pc-star" d="M 50 3.2 L 51.6 6.4 L 54.8 8.0 L 51.6 9.6 L 50 12.8 L 48.4 9.6 L 45.2 8.0 L 48.4 6.4 Z" />
      <path class="v2-pc-star is-b" d="M 50 87.2 L 51.6 90.4 L 54.8 92.0 L 51.6 93.6 L 50 96.8 L 48.4 93.6 L 45.2 92.0 L 48.4 90.4 Z" />
    </g>
    <g class="v2-pc-mid">
      <circle class="v2-pc-ring-mid" cx="50" cy="50" r="34" stroke-dasharray="48 23.21" />
    </g>
    <circle class="v2-pc-core" cx="50" cy="50" r="25" />
    <path class="v2-pc-crescent" d="M 46.5 26.2 A 24 24 0 0 0 46.5 73.8 A 20.5 20.5 0 0 1 46.5 26.2 Z" />
    <g class="v2-pc-tri-wrap">
      <path class="v2-pc-tri" d="M 43.2 38.6 Q 43.2 36.2 45.4 37.4 L 62.6 48.6 Q 64.8 50.0 62.6 51.4 L 45.4 62.6 Q 43.2 63.8 43.2 61.4 Z" />
      <path class="v2-pc-tri-facet" d="M 45.4 40.6 L 58.8 49.6 L 45.4 51.4 Z" />
    </g>
  </svg>`;
}

function renderTheaterMediaBodyHtml(
  media: { youtubeId?: string; videoUrl?: string; videoTitle?: string; liveVideoTitle?: string },
  defaultTitle: string
): { title: string; hasRealMedia: boolean; provider: string; bodyHtml: string } {
  const pal = getActivePalette();
  const title = (activePhase === 'predebut' ? media.videoTitle : media.liveVideoTitle || media.videoTitle) || defaultTitle;
  const resolved = resolveVideoSource(media.youtubeId, media.videoUrl, pal.accentA);
  const hasRealMedia = resolved.kind === 'iframe' || resolved.kind === 'html5';
  let bodyHtml = '';
  if (resolved.kind === 'iframe') {
    bodyHtml = `
      <div class="v2-theater-media">
        <iframe src="${esc(resolved.src)}" title="${esc(title)}" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>
      </div>`;
  } else if (resolved.kind === 'html5') {
    bodyHtml = `
      <div class="v2-theater-media" data-v2-h5-wrap>
        <video src="${esc(resolved.src)}" autoplay playsinline preload="metadata" data-v2-h5-vid></video>
        <button type="button" class="v2-vid-bigplay" data-v2-h5-bigplay aria-label="Play video" hidden>
          <span class="v2-pc-halo" aria-hidden="true"></span>
          ${renderAnimePlayCrestSvg()}
        </button>
        <div class="v2-vid-controls" data-v2-h5-ctrl>
          <div class="v2-vid-seek" data-v2-h5-seek role="slider" aria-label="Seek timeline" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" tabindex="0">
            <div class="v2-vid-seek-track">
              <div class="v2-vid-seek-buf" data-v2-h5-buf></div>
              <div class="v2-vid-seek-fill" data-v2-h5-fill></div>
            </div>
          </div>
          <div class="v2-vid-row">
            <div class="v2-vid-grp">
              <button type="button" class="v2-vid-btn" data-v2-h5-toggle aria-label="Play or pause">PAUSE</button>
              <button type="button" class="v2-vid-btn" data-v2-h5-mute aria-label="Mute or unmute">SOUND</button>
              <input type="range" class="v2-vid-vol" data-v2-h5-vol min="0" max="1" step="0.05" value="1" aria-label="Volume" />
              <span class="v2-vid-time"><span data-v2-h5-cur>0:00</span><span data-v2-h5-dur>0:00</span></span>
            </div>
            <div class="v2-vid-grp">
              <button type="button" class="v2-vid-btn" data-v2-h5-fs aria-label="Fullscreen">FULL</button>
            </div>
          </div>
        </div>
      </div>`;
  } else {
    bodyHtml = renderStandbyReelHtml(title);
  }
  return { title, hasRealMedia, provider: resolved.provider, bodyHtml };
}

function openMediaTheaterDialog(
  media: { youtubeId?: string; videoUrl?: string; videoTitle?: string; liveVideoTitle?: string },
  defaultTitle: string
): void {
  if (!mediaDialogEl) return;
  stopVoiceCue();
  stopInlineVideo(true);
  const { title, hasRealMedia, bodyHtml } = renderTheaterMediaBodyHtml(media, defaultTitle);
  mediaDialogEl.innerHTML = `
    <div class="v2-md-shell ${hasRealMedia ? 'has-media' : 'is-standby'}">
      <h2 id="v2-md-title" class="v2-sr-only">${esc(title)}</h2>
      <div class="v2-md-screen">
        ${bodyHtml}
        <div class="v2-md-head-float">
          <button type="button" class="v2-dialog-close" data-md-close aria-label="Close video player">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18.3 5.7 12 12l6.3 6.3-1.4 1.4L10.6 13.4 4.3 19.7 2.9 18.3 9.2 12 2.9 5.7 4.3 4.3l6.3 6.3 6.3-6.3z"/></svg>
          </button>
        </div>
      </div>
    </div>
  `;
  mediaDialogEl.querySelector<HTMLButtonElement>('[data-md-close]')?.addEventListener('click', () => {
    void closeTopLayer(mediaDialogEl);
  });
  mediaDialogEl.removeAttribute('data-closing');
  if (!mediaDialogEl.open) mediaDialogEl.showModal();
  if (hasRealMedia) wireInlineTheater(mediaDialogEl);
}

function renderInlineTheaterHtml(
  media: { youtubeId?: string; videoUrl?: string; videoTitle?: string; liveVideoTitle?: string },
  defaultTitle: string,
  openInModal = false
): string {
  const ctxKey = getCurrentVideoKey();
  if (!openInModal) {
    activeInlineTheaterCfg = { media, defaultTitle };
  }
  if (inlineVideoContextKey !== ctxKey) {
    inlineVideoPlaying = false;
    inlineVideoExpanded = false;
    cinemaScrimEl.hidden = true;
    stageUiEl.classList.remove('is-cinema');
    inlineVideoContextKey = ctxKey;
  }
  const pal = getActivePalette();
  const title = (activePhase === 'predebut' ? media.videoTitle : media.liveVideoTitle || media.videoTitle) || defaultTitle;
  const resolved = resolveVideoSource(media.youtubeId, media.videoUrl, pal.accentA);
  const hasPoster = Boolean(resolved.poster);

  const apertureSvg = renderAnimePlayCrestSvg();

  if (!inlineVideoPlaying || openInModal) {
    const subLabel = resolved.kind === 'empty' ? 'COMING SOON' : `WATCH ON ${resolved.provider}`;
    return `
      <div class="v2-theater" data-v2-theater>
        <div class="v2-theater-screen">
          <button type="button" class="v2-theater-poster ${hasPoster ? 'has-thumb' : ''}" data-v2-act="play-inline" ${openInModal ? 'aria-haspopup="dialog"' : ''} aria-label="Play ${esc(title)}">
            ${hasPoster ? `<img class="v2-theater-thumb" src="${esc(resolved.poster)}" alt="" decoding="async" />` : '<span class="v2-theater-reel-bg" aria-hidden="true"></span>'}
            <span class="v2-theater-poster-veil" aria-hidden="true"></span>
            <span class="v2-theater-orb" aria-hidden="true"></span>
            <span class="v2-theater-sweep" aria-hidden="true"></span>
            <div class="v2-theater-copy">
              <div class="v2-pv-title">${esc(title)}</div>
              <div class="v2-pv-sub">${esc(subLabel)}</div>
            </div>
            <span class="v2-theater-aperture" aria-hidden="true">
              <span class="v2-pc-halo" aria-hidden="true"></span>
              <span class="v2-pc-shock" aria-hidden="true"></span>
              ${apertureSvg}
            </span>
          </button>
        </div>
      </div>`;
  }

  const { hasRealMedia, bodyHtml } = renderTheaterMediaBodyHtml(media, defaultTitle);

  const expandBtn = hasRealMedia
    ? `<button type="button" class="v2-th-pill" data-v2-act="toggle-cinema" aria-label="${inlineVideoExpanded ? 'Exit cinema view' : 'Expand cinema view'}" title="${inlineVideoExpanded ? 'Compact' : 'Cinema'}">
         <svg viewBox="0 0 24 24" aria-hidden="true"><path d="${inlineVideoExpanded ? 'M9 9H4V7h3V4h2v5zm6 0V4h2v3h3v2h-5zm-6 6v5H7v-3H4v-2h5zm6 0h5v2h-3v3h-2v-5z' : 'M4 9V4h5v2H6v3H4zm16 0h-2V6h-3V4h5v5zM4 15h2v3h3v2H4v-5zm16 0v5h-5v-2h3v-3h2z'}"/></svg>
       </button>`
    : '';

  return `
    <div class="v2-theater is-playing ${hasRealMedia ? 'has-media' : 'is-standby'} ${inlineVideoExpanded ? 'is-expanded' : ''}" data-v2-theater>
      <div class="v2-theater-screen">
        ${bodyHtml}
        <div class="v2-th-float">
          ${expandBtn}
          <button type="button" class="v2-th-pill" data-v2-act="close-inline" aria-label="Close player" title="Close">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18.3 5.7 12 12l6.3 6.3-1.4 1.4L10.6 13.4 4.3 19.7 2.9 18.3 9.2 12 2.9 5.7 4.3 4.3l6.3 6.3 6.3-6.3z"/></svg>
          </button>
        </div>
      </div>
    </div>`;
}

function wireInlineTheater(
  root: HTMLElement = stageUiEl,
  modalCfg?: { media: { youtubeId?: string; videoUrl?: string; videoTitle?: string; liveVideoTitle?: string }; defaultTitle: string }
): void {
  registerPlayCrests(root);
  const playBtn = root.querySelector<HTMLButtonElement>('[data-v2-act="play-inline"]');
  if (playBtn) {
    playBtn.addEventListener('click', (e) => {
      const r = playBtn.getBoundingClientRect();
      spawnAuraBurst(e.clientX || r.left + r.width * 0.5, e.clientY || r.top + r.height * 0.5, { sparks: 7, scale: 2.5 });
      stopVoiceCue();
      if (modalCfg) {
        openMediaTheaterDialog(modalCfg.media, modalCfg.defaultTitle);
        return;
      }
      inlineVideoContextKey = getCurrentVideoKey();
      inlineVideoPlaying = true;
      renderStageUi(false);
    });
  }

  const cinemaBtn = root.querySelector<HTMLButtonElement>('[data-v2-act="toggle-cinema"]');
  if (cinemaBtn) {
    cinemaBtn.addEventListener('click', () => {
      inlineVideoExpanded = !inlineVideoExpanded;
      cinemaScrimEl.hidden = !inlineVideoExpanded;
      stageUiEl.classList.toggle('is-cinema', inlineVideoExpanded);
      const theater = stageUiEl.querySelector<HTMLElement>('[data-v2-theater]');
      theater?.classList.toggle('is-expanded', inlineVideoExpanded);
      cinemaBtn.setAttribute('aria-label', inlineVideoExpanded ? 'Exit cinema view' : 'Expand cinema view');
      cinemaBtn.setAttribute('title', inlineVideoExpanded ? 'Compact' : 'Cinema');
      const path = cinemaBtn.querySelector('path');
      if (path) {
        path.setAttribute(
          'd',
          inlineVideoExpanded
            ? 'M9 9H4V7h3V4h2v5zm6 0V4h2v3h3v2h-5zm-6 6v5H7v-3H4v-2h5zm6 0h5v2h-3v3h-2v-5z'
            : 'M4 9V4h5v2H6v3H4zm16 0h-2V6h-3V4h5v5zM4 15h2v3h3v2H4v-5zm16 0v5h-5v-2h3v-3h2z'
        );
      }
      syncPredebutTimerPlacement(false);
    });
  }

  const closeBtn = root.querySelector<HTMLButtonElement>('[data-v2-act="close-inline"]');
  if (closeBtn) {
    closeBtn.addEventListener('click', () => stopInlineVideo(true));
  }

  // Bind custom anime HTML5 video controls cleanly (works both inline AND inside cinema modal!)
  const wrap = root.querySelector<HTMLElement>('[data-v2-h5-wrap]');
  const vid = root.querySelector<HTMLVideoElement>('[data-v2-h5-vid]');
  if (wrap && vid) {
    activeVideoEl = vid;
    const toggleBtn = wrap.querySelector<HTMLButtonElement>('[data-v2-h5-toggle]');
    const bigPlayBtn = wrap.querySelector<HTMLButtonElement>('[data-v2-h5-bigplay]');
    const muteBtn = wrap.querySelector<HTMLButtonElement>('[data-v2-h5-mute]');
    const volInp = wrap.querySelector<HTMLInputElement>('[data-v2-h5-vol]');
    const rateBtn = wrap.querySelector<HTMLButtonElement>('[data-v2-h5-rate]');
    const fsBtn = wrap.querySelector<HTMLButtonElement>('[data-v2-h5-fs]');
    const seekEl = wrap.querySelector<HTMLElement>('[data-v2-h5-seek]');
    const fillEl = wrap.querySelector<HTMLElement>('[data-v2-h5-fill]');
    const bufEl = wrap.querySelector<HTMLElement>('[data-v2-h5-buf]');
    const curEl = wrap.querySelector<HTMLElement>('[data-v2-h5-cur]');
    const durEl = wrap.querySelector<HTMLElement>('[data-v2-h5-dur]');
    const rates = [1, 1.25, 1.5, 0.75];
    let idleTimer = 0;

    const bumpControls = () => {
      wrap.classList.remove('is-idle');
      window.clearTimeout(idleTimer);
      if (!vid.paused) {
        idleTimer = window.setTimeout(() => {
          if (!vid.paused && wrap.isConnected) wrap.classList.add('is-idle');
        }, 2200);
      }
    };

    const syncToggle = () => {
      if (toggleBtn) toggleBtn.textContent = vid.paused ? 'PLAY' : 'PAUSE';
      if (bigPlayBtn) bigPlayBtn.hidden = !vid.paused;
      bumpControls();
    };

    const togglePlay = () => {
      if (vid.paused) void vid.play().catch(() => undefined);
      else vid.pause();
    };

    vid.addEventListener('click', togglePlay);
    bigPlayBtn?.addEventListener('click', togglePlay);
    syncToggle();
    vid.addEventListener('play', syncToggle);
    vid.addEventListener('pause', syncToggle);
    vid.addEventListener('loadedmetadata', () => {
      if (durEl) durEl.textContent = formatMediaClock(vid.duration);
    });
    vid.addEventListener('timeupdate', () => {
      const dur = vid.duration || 0;
      const pct = dur > 0 ? Math.min(100, (vid.currentTime / dur) * 100) : 0;
      if (fillEl) fillEl.style.width = `${pct.toFixed(2)}%`;
      if (curEl) curEl.textContent = formatMediaClock(vid.currentTime);
      if (seekEl) seekEl.setAttribute('aria-valuenow', String(Math.round(pct)));
    });
    vid.addEventListener('progress', () => {
      if (vid.buffered.length > 0 && vid.duration > 0 && bufEl) {
        const end = vid.buffered.end(vid.buffered.length - 1);
        bufEl.style.width = `${Math.min(100, (end / vid.duration) * 100).toFixed(2)}%`;
      }
    });

    toggleBtn?.addEventListener('click', togglePlay);
    muteBtn?.addEventListener('click', () => {
      vid.muted = !vid.muted;
      if (muteBtn) muteBtn.textContent = vid.muted || vid.volume === 0 ? 'MUTED' : 'SOUND';
      if (volInp) volInp.value = vid.muted ? '0' : String(vid.volume);
    });
    volInp?.addEventListener('input', () => {
      const v = Number(volInp.value);
      vid.volume = v;
      vid.muted = v === 0;
      if (muteBtn) muteBtn.textContent = vid.muted ? 'MUTED' : 'SOUND';
    });
    rateBtn?.addEventListener('click', () => {
      const next = rates[(rates.indexOf(vid.playbackRate) + 1) % rates.length];
      vid.playbackRate = next;
      rateBtn.textContent = `${next}X`;
    });
    fsBtn?.addEventListener('click', () => {
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
      else void wrap.requestFullscreen?.().catch(() => undefined);
    });
    seekEl?.addEventListener('pointerdown', (e) => {
      const seekAt = (clientX: number) => {
        const rect = seekEl.getBoundingClientRect();
        if (rect.width <= 0 || !vid.duration) return;
        const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
        vid.currentTime = ratio * vid.duration;
      };
      seekAt(e.clientX);
      const onMove = (ev: PointerEvent) => seekAt(ev.clientX);
      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    });
    wrap.addEventListener('pointermove', bumpControls, { passive: true });
    bumpControls();
  }
}

function stopVoiceCue(): void {
  if (activeAudioEl) {
    activeAudioEl.pause();
    activeAudioEl = null;
  }
  activeCueId = '';
  simCueTimer = 0;
}

function syncVoiceCueButtonsInPlace(): void {
  stageUiEl.querySelectorAll<HTMLButtonElement>('.v2-cue[data-cue]').forEach((btn) => {
    const id = btn.dataset.cue || '';
    const isPl = Boolean(activeCueId && activeCueId === id);
    btn.classList.toggle('is-playing', isPl);
    btn.setAttribute('aria-pressed', String(isPl));
    if (!isPl) {
      btn.style.setProperty('--cue-prog', '0%');
      btn.style.setProperty('--audio-lvl', '0');
    }
    const label = btn.querySelector('.v2-cue-label')?.textContent || id;
    const iconHint = btn.dataset.cueIcon || '';
    const idx = Number(btn.dataset.cueIdx ?? 0);
    const sigilEl = btn.querySelector('.v2-cue-sigil');
    if (sigilEl) sigilEl.innerHTML = renderVoiceCueSigilSvg(id, label, isPl, iconHint, idx);
    const stateEl = btn.querySelector('.v2-cue-state');
    if (stateEl) stateEl.textContent = isPl ? 'PLAYING' : 'VOICE';
  });
}

function triggerVoiceCue(cueId: string, audioUrl?: string): void {
  if (activeCueId === cueId) {
    stopVoiceCue();
    syncVoiceCueButtonsInPlace();
    return;
  }
  if (inlineVideoPlaying || inlineVideoExpanded || stageUiEl.querySelector('.v2-theater.is-playing')) {
    stopInlineVideo(true);
  }
  stopVoiceCue();
  activeCueId = cueId;
  stageRenderer.triggerRipple(isPortraitViewport() ? 0.5 : 0.69, 0.48, 0.94);
  const cleanUrl = (audioUrl || '').trim();
  if (cleanUrl) {
    try {
      if (!audioCtx) audioCtx = new AudioContext();
      if (audioCtx.state === 'suspended') void audioCtx.resume();
      const el = new Audio(encodeAssetPath(cleanUrl));
      el.crossOrigin = 'anonymous';
      const src = audioCtx.createMediaElementSource(el);
      if (!analyser) {
        analyser = audioCtx.createAnalyser();
        analyser.fftSize = 128;
        freqBins = new Uint8Array(analyser.frequencyBinCount);
      }
      src.connect(analyser);
      analyser.connect(audioCtx.destination);
      el.onended = () => {
        activeAudioEl = null;
        activeCueId = '';
        syncVoiceCueButtonsInPlace();
      };
      activeAudioEl = el;
      void el.play().catch(() => {
        simCueTimer = 2.8;
      });
    } catch {
      simCueTimer = 2.8;
    }
  } else {
    simCueTimer = 2.8;
  }
  syncVoiceCueButtonsInPlace();
}

function buildFilteredExtraCredits(
  specs: Array<{ label: string }>,
  credits?: Array<{ role: string; creator: string }>
): Array<{ role: string; creator: string }> {
  if (!Array.isArray(credits) || credits.length === 0) return [];
  const norm = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]+/g, '');
  const labels = new Set(specs.map((s) => norm(s.label)));
  const hasDesign = specs.some((s) => /DESIGN|ILLUST|ART|MAMA/i.test(s.label));
  const hasRig = specs.some((s) => /RIG|LIVE2D|PAPA/i.test(s.label));
  return credits.filter((cr) => {
    const r = String(cr.role || '').trim();
    if (!r) return false;
    if (labels.has(norm(r))) return false;
    if (hasDesign && /DESIGN|ILLUST|ART|MAMA/i.test(r)) return false;
    if (hasRig && /RIG|LIVE2D|PAPA/i.test(r)) return false;
    return true;
  });
}

function renderSpecsHtml(
  specs: Array<{ label: string; value: string; featured?: boolean; revealPhase?: string }>,
  colsClass = ''
): string {
  const autoCols = colsClass || (specs.length >= 9 ? 'is-3' : '');
  const items = specs
    .map((sp) => {
      const locked = activePhase === 'predebut' && sp.revealPhase === 'live';
      if (locked) {
        return `<div class="v2-spec"><span class="v2-spec-lbl">${esc(sp.label)}</span><span class="v2-spec-val is-sealed">SEALED</span></div>`;
      }
      const rawVal = String(sp.value || '').trim();
      const parts = rawVal.split(/\s*(?:,|\/|\||•|·)\s*/).map((s) => s.trim()).filter(Boolean);
      // Only use crisp restrained tags where multiple comma/slash items genuinely benefit from separation (no pill spam!)
      if (parts.length > 1) {
        const tags = parts.map((p) => `<span class="v2-spec-tag">${esc(p)}</span>`).join('');
        return `<div class="v2-spec"><span class="v2-spec-lbl">${esc(sp.label)}</span><div class="v2-spec-tags">${tags}</div></div>`;
      }
      return `<div class="v2-spec"><span class="v2-spec-lbl">${esc(sp.label)}</span><span class="v2-spec-val ${sp.featured ? 'is-featured' : ''}">${esc(rawVal)}</span></div>`;
    })
    .join('');
  return `<div class="v2-specs ${autoCols}">${items}</div>`;
}

function renderNotesHtml(
  traits: Array<{ label: string; value: string; revealPhase?: string }>,
  tags: Array<{ label: string; tag: string }>,
  extraCredits: Array<{ role: string; creator: string }>
): string {
  const traitsHtml = traits
    .map((tr) => {
      const locked = activePhase === 'predebut' && tr.revealPhase === 'live';
      return `<div class="v2-list-item"><span class="v2-spec-lbl">${esc(tr.label)}</span><div class="v2-list-body">${esc(locked ? 'SEALED UNTIL DEBUT' : tr.value)}</div></div>`;
    })
    .join('');
  const tagsHtml = tags.length
    ? `<div class="v2-tag-grid">${tags
        .map((ht, i) => {
          const tid = `v2-htag-${i}`;
          return `<span class="v2-copy-wrap v2-tag-wrap">
            <button type="button" class="v2-tag-blade" command="--copy" commandfor="${tid}" aria-label="${esc(`Copy ${ht.label} tag ${ht.tag}`)}">
              <span class="v2-tag-lbl">${esc(ht.label)}</span>
              <span id="${tid}" class="v2-tag-val">${esc(ht.tag)}</span>
            </button>
            <span class="v2-copy-tip" role="status"></span>
          </span>`;
        })
        .join('')}</div>`
    : '';
  const creditsHtml = extraCredits.length
    ? `<div class="v2-specs">${extraCredits
        .map((cr) => `<div class="v2-spec"><span class="v2-spec-lbl">${esc(cr.role)}</span><span class="v2-spec-val">${esc(cr.creator)}</span></div>`)
        .join('')}</div>`
    : '';
  return `${traitsHtml ? `<div class="v2-list">${traitsHtml}</div>` : ''}${tagsHtml}${creditsHtml}`;
}

/**
 * Dynamically prevents awkward 1-letter / short-word overflows onto a 2nd line across all viewports.
 * If a heading wraps to 2 lines only because it's within ~24% of fitting on 1 line, scales font-size
 * cleanly so the phrase fits on 1 crisp line; longer multi-line phrases wrap naturally edge-to-edge.
 */
function fitNearSingleLineHeadings(root: ParentNode): void {
  const els = root.querySelectorAll<HTMLElement>(
    '.v2-bcast-news-head, .v2-pillar-val, .v2-nd-title, .v2-sd-title, .v2-aud-title, .v2-ag-fact-val, .v2-title-lockup .v2-title'
  );
  els.forEach((el) => {
    const isMainTitle = el.classList.contains('v2-title');
    const plate = isMainTitle ? el.parentElement?.querySelector<HTMLElement>('.v2-title-plate') : null;
    el.style.fontSize = '';
    if (plate) plate.style.fontSize = '';

    const rect = el.getBoundingClientRect();
    if (rect.width < 40 || rect.height < 10) return;

    const cs = getComputedStyle(el);
    const basePx = parseFloat(cs.fontSize);
    if (!Number.isFinite(basePx) || basePx <= 0) return;
    const lh = parseFloat(cs.lineHeight) || basePx * 1.18;

    // Only intervene when wrapping produces an awkward 2-line split
    if (rect.height <= lh * 1.38 || rect.height >= lh * 2.65) return;

    const availW = isMainTitle
      ? Math.min(el.parentElement?.clientWidth || rect.width, window.innerWidth - 32)
      : el.clientWidth || rect.width;
    if (availW < 40) return;

    const prevWs = el.style.whiteSpace;
    el.style.whiteSpace = 'nowrap';
    const singleW = el.scrollWidth;
    el.style.whiteSpace = prevWs;

    const ratio = singleW / availW;
    if (ratio > 1.005 && ratio <= 1.24) {
      const fittedPx = Math.max(basePx * 0.78, (basePx / ratio) * 0.985);
      const val = `${fittedPx.toFixed(2)}px`;
      el.style.fontSize = val;
      if (plate) plate.style.fontSize = val;
    }
  });
}

function renderStageUi(animateSwitch = false): void {
  const portrait = isPortraitViewport();
  const compactDeck = portrait && SITE_CONFIG.mobile?.deckSize === 'compact';
  stageUiEl.classList.toggle('is-compact-deck', compactDeck);

  const standPicker = isAgencyStandView();
  renderOrbitalArc();
  syncHeroBackgroundType(animateSwitch);

  // On Agency Stage 0, bottom-center is 100% empty! Names live in the shaded background & icons curve along the orbital arc!
  stageUiEl.hidden = standPicker;
  if (standPicker) {
    disposeCalendarShader();
    stageUiEl.innerHTML = '';
    activeCalCanvas = null;
    syncUiSheetCutout();
    return;
  }

  const isRightCol = !portrait && !isHubView() && (targetStage === 1 || targetStage === 3);
  const hasRail = !portrait && activeMode === 'duo' && !isHubView();
  const isHubSheet = isHubView() && targetStage > 0;
  const isWide = !portrait && isHubSheet;
  const isFormStage = !isHubView() && targetStage === 1;

  stageUiEl.classList.remove('is-picker');
  stageUiEl.classList.toggle('is-right', isRightCol);
  stageUiEl.classList.toggle('has-rail', isRightCol && hasRail);
  stageUiEl.classList.toggle('is-wide', isWide);
  stageUiEl.classList.toggle('is-hub', isHubSheet);
  stageUiEl.classList.toggle('is-form-stage', isFormStage);

  const paint = () => {
    activeCalCanvas = null;
    if (isHubView()) {
      const hubTimerSlot =
        activePhase === 'predebut'
          ? `<div class="v2-hub-inline-timer" id="v2-hub-inline-timer"><span class="v2-bg-timer-kicker">DEBUT COUNTDOWN</span>${renderCountdownUnitsHtml(getCountdownParts())}</div>`
          : '';

      if (targetStage === 1) {
        hydrateServerReactionsOnce();
        const cats = getBroadcastCategories();
        if (!cats.includes(broadcastCat)) broadcastCat = 'ALL';
        const allNews = (SITE_CONFIG.agency.news ?? []) as V2NewsArticle[];
        const getFilteredNews = (cat: string) =>
          allNews.filter((n) => cat === 'ALL' || String(n.category || '').trim().toUpperCase() === cat);

        const buildBroadcastNewsHtml = (cat: string) => {
          const news = getFilteredNews(cat);
          const rows = news
            .map((n, localIdx) => {
              const globalIdx = allNews.indexOf(n);
              const aid = getNewsArticleId(n, globalIdx);
              const ds = parseFullNewsDate(n.date);
              const rxBadge = renderNewsReactionSummaryHtml(aid, n.seedReactions, n.allowReactions !== false);
              return `
              <button type="button" class="v2-bcast-news-item" data-news-idx="${localIdx}" data-news-global-idx="${globalIdx}" data-news-id="${esc(aid)}">
                <span class="v2-bcast-date-stamp">
                  <span class="v2-bcast-date-mon">${esc(ds.mon)} ${esc(ds.day)}</span>
                  <span class="v2-bcast-date-yr">${esc(ds.year)}</span>
                </span>
                <span class="v2-bcast-news-main">
                  <span class="v2-bcast-news-cat">${esc(n.category)}</span>
                  <span class="v2-bcast-news-head">${esc(n.headline)}</span>
                </span>
                <span class="v2-bcast-news-tail">
                  ${rxBadge}
                  <span class="v2-news-read-hint">READ</span>
                </span>
              </button>`;
            })
            .join('');
          return rows || '<p class="v2-bio">No announcements in this category yet.</p>';
        };

        const bindNewsRows = (cat: string) => {
          const list = getFilteredNews(cat);
          const cntEl = stageUiEl.querySelector<HTMLElement>('[data-v2-news-count]');
          if (cntEl) cntEl.textContent = `${list.length} ${list.length === 1 ? 'POST' : 'POSTS'}`;
          stageUiEl.querySelectorAll<HTMLButtonElement>('[data-news-idx]').forEach((btn) => {
            btn.addEventListener('click', () => {
              const idx = Number(btn.dataset.newsIdx ?? 0);
              openNewsArticleDialog(list, idx);
            });
          });
        };

        const initialFiltered = getFilteredNews(broadcastCat);
        const newsHtml = buildBroadcastNewsHtml(broadcastCat);
        const showSchedNow = activePhase === 'live' || v2ScheduleSettings.showScheduleInPredebut;
        const allSched = showSchedNow ? getAgencyWeeklySchedule() : [];
        const calHtml = showSchedNow ? renderAnimeCalendarHtml(allSched, 'full', true) : renderPredebutScheduleHtml(false);
        const theaterHtml = renderInlineTheaterHtml(SITE_CONFIG.agency.media, 'OFFICIAL TRAILER', true);
        const audUrl = (SITE_CONFIG.agency.auditionUrl || '').trim();
        const roleTokens = splitCleanTokens(SITE_CONFIG.agency.auditionRoles || '');
        const audHtml = SITE_CONFIG.agency.auditionTitle
          ? `<section class="v2-bcast-aud-card" aria-label="Auditions">
               <div class="v2-bcast-aud-head">
                 <span class="v2-aud-status">APPLICATIONS OPEN</span>
                 <h2 class="v2-aud-title">${esc(SITE_CONFIG.agency.auditionTitle)}</h2>
               </div>
               <p class="v2-aud-body">${esc(SITE_CONFIG.agency.auditionBody || '')}</p>
               <div class="v2-bcast-aud-foot">
                 ${
                   roleTokens.length
                     ? `<div class="v2-aud-roles">${roleTokens.map((t) => `<span class="v2-aud-role">${esc(t)}</span>`).join('<span class="v2-fact-sep" aria-hidden="true"></span>')}</div>`
                     : '<span></span>'
                 }
                 ${
                   audUrl
                     ? `<a class="v2-action-link v2-aura-btn is-primary v2-aud-cta" href="${esc(audUrl)}" target="_blank" rel="noopener noreferrer">${esc((SITE_CONFIG.agency.auditionCtaLabel || 'APPLY NOW').toUpperCase())}</a>`
                     : ''
                 }
               </div>
             </section>`
          : '';

        stageUiEl.innerHTML = `
          <div class="v2-bcast-shell">
            <header class="v2-hub-head">
              <div class="v2-hub-head-left">
                <div class="v2-kicker">${esc(SITE_CONFIG.agency.name)}</div>
                <div class="v2-title-lockup">
                  <span class="v2-title-plate v2-hub-title" aria-hidden="true">Broadcast</span>
                  <h1 class="v2-title v2-hub-title">Broad<span class="v2-title-accent">cast</span></h1>
                  ${renderTitleOrnamentHtml()}
                </div>
              </div>
              <div class="v2-hub-head-right">
                ${hubTimerSlot}
              </div>
            </header>
            <div class="v2-bcast-upper">
              <div class="v2-bcast-media-col">
                ${theaterHtml}
                ${audHtml}
              </div>
              <div class="v2-bcast-news-col">
                <div class="v2-news-bar">
                  <div class="v2-tabs" role="tablist" aria-label="Broadcast news categories">
                    ${cats.map((c) => `<button type="button" role="tab" aria-selected="${broadcastCat === c}" class="v2-tab ${broadcastCat === c ? 'is-active' : ''}" data-bcat="${esc(c)}">${esc(c)}</button>`).join('')}
                  </div>
                  <span class="v2-news-count" data-v2-news-count>${initialFiltered.length} ${initialFiltered.length === 1 ? 'POST' : 'POSTS'}</span>
                </div>
                <div class="v2-bcast-news-feed" data-v2-news-feed>${newsHtml}</div>
              </div>
            </div>
            ${calHtml}
          </div>
        `;
        bindNewsRows(broadcastCat);
        stageUiEl.querySelectorAll<HTMLButtonElement>('[data-bcat]').forEach((b) => {
          b.addEventListener('click', () => {
            const nextCat = b.dataset.bcat || 'ALL';
            if (broadcastCat === nextCat) return;
            broadcastCat = nextCat;
            stageUiEl.querySelectorAll<HTMLButtonElement>('[data-bcat]').forEach((x) => {
              const hit = x.dataset.bcat === nextCat;
              x.classList.toggle('is-active', hit);
              x.setAttribute('aria-selected', String(hit));
            });
            const feedEl = stageUiEl.querySelector<HTMLElement>('[data-v2-news-feed]');
            if (feedEl) {
              feedEl.innerHTML = buildBroadcastNewsHtml(nextCat);
              bindNewsRows(nextCat);
            }
          });
        });
        wireInlineTheater(stageUiEl, { media: SITE_CONFIG.agency.media, defaultTitle: 'OFFICIAL TRAILER' });
        if (showSchedNow) {
          wireAnimeCalendar(allSched);
        } else {
          disposeCalendarShader();
          stageUiEl.querySelector<HTMLButtonElement>('[data-v2-debut-ics]')?.addEventListener('click', downloadDebutIcs);
        }
      } else {
        const ag = SITE_CONFIG.agency;
        const defaultPillarColors = ['#6ca8ff', '#e874bc', '#f0b85c', '#5ed6b8', '#a98bff'];
        const pillarsHtml = (ag.pillars ?? [])
          .map((p, idx) => {
            const pCol =
              typeof p.color === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(p.color.trim())
                ? p.color.trim()
                : defaultPillarColors[idx % defaultPillarColors.length];
            return `
              <div class="v2-pillar-card" style="--pillar-c:${esc(pCol)}">
                <span class="v2-pillar-lbl">${esc(p.label)}</span>
                <div class="v2-pillar-val">${esc(p.value)}</div>
              </div>`;
          })
          .join('');

        const specs = (ag.overviewSpecs ?? []).map((sp) => ({
          ...sp,
          value: sp.label === 'TALENTS' ? `${resolvedTalents.length} ACTIVE` : sp.value
        }));
        const factsHtml = specs
          .map((sp) => {
            const toks = splitCleanTokens(sp.value);
            const valHtml =
              toks.length > 1
                ? toks.map((t) => `<span>${esc(t)}</span>`).join('<span class="v2-fact-sep" aria-hidden="true"></span>')
                : esc(sp.value);
            return `<div class="v2-ag-fact"><span class="v2-spec-lbl">${esc(sp.label)}</span><div class="v2-ag-fact-val ${sp.featured ? 'is-featured' : ''}">${valHtml}</div></div>`;
          })
          .join('');

        const sealed = activePhase === 'predebut';
        const curTalent = resolvedTalents[activeTalentIdx] || resolvedTalents[0];
        const rosterMiniHtml = resolvedTalents
          .map((tal, idx) => {
            const pal = getTalentPalette(tal);
            const isAct = idx === activeTalentIdx;
            const iconSrc = tal.iconUrl ? encodeAssetPath(tal.iconUrl) : '';
            const inner = sealed
              ? '<span class="v2-mini-eclipse" aria-hidden="true"></span>'
              : iconSrc
              ? `<img src="${esc(iconSrc)}" alt="${esc(tal.firstName)}" width="40" height="42" loading="lazy" decoding="async" />`
              : `<span class="v2-roster-mini-seal">${esc(tal.firstName.slice(0, 1))}</span>`;
            const lbl = sealed ? `View sealed talent ${idx + 1}` : `Switch to ${tal.firstName} ${tal.lastName}`;
            return `<button type="button" class="v2-roster-mini-btn ${isAct ? 'is-active' : ''}" data-agency-pick="${idx}" style="--rm-a:${esc(pal.accentA)};--rm-b:${esc(pal.accentB)};--rm-w:${esc(pal.accentWarm)}" aria-label="${esc(lbl)}" title="${esc(sealed ? 'Sealed' : tal.firstName)}">${inner}</button>`;
          })
          .join('');

        const inquiriesHtml = (ag.inquiries ?? [])
          .map((iq, idx) => {
            const rawContact = (iq.contact || '').trim();
            const isEmail = rawContact.includes('@');
            const url = (iq.url || (isEmail ? `mailto:${rawContact}` : '')).trim();
            const valId = `v2-inq-val-${idx}`;
            const addrHtml = rawContact
              ? `<div class="v2-inq-line">
                  ${
                    url
                      ? `<a id="${valId}" class="v2-inq-addr" href="${esc(url)}"${isEmail ? '' : ' target="_blank" rel="noopener noreferrer"'}>${esc(rawContact)}</a>`
                      : `<span id="${valId}" class="v2-inq-addr">${esc(rawContact)}</span>`
                  }
                  <span class="v2-copy-wrap">
                    <button type="button" class="v2-copy-btn" command="--copy" commandfor="${valId}" aria-label="${esc(`Copy ${iq.title} contact`)}">${COPY_BTN_ICONS}<span class="v2-copy-lbl">COPY</span></button>
                    <span class="v2-copy-tip" role="status"></span>
                  </span>
                </div>`
              : '';
            return `<div class="v2-inq-card">
              <div class="v2-inq-main">
                <span class="v2-inq-title">${esc(iq.title)}</span>
                <p class="v2-inq-body">${esc(iq.body)}</p>
                ${addrHtml}
              </div>
            </div>`;
          })
          .join('');

        const linksHtml = (ag.officialLinks ?? [])
          .map((l) => renderChannelTileHtml(l.label, l.url, l.id, l.description))
          .join('');

        stageUiEl.innerHTML = `
          <div class="v2-agency-shell">
            <header class="v2-hub-head">
              <div class="v2-hub-head-left">
                <div class="v2-kicker">${esc(ag.introSubtitle || 'OFFICIAL VTUBER AGENCY')}</div>
                <div class="v2-title-lockup">
                  <span class="v2-title-plate v2-hub-title" aria-hidden="true">${esc(ag.name)}</span>
                  <h1 class="v2-title v2-hub-title">${esc(ag.name)}</h1>
                  ${renderTitleOrnamentHtml()}
                </div>
              </div>
              <div class="v2-hub-head-right">
                <div class="v2-ag-head-pills">
                  ${activePhase === 'live' ? `<span class="v2-hub-meta-chip">${resolvedTalents.length} ACTIVE TALENTS</span>` : `<span class="v2-hub-meta-chip">PRE-DEBUT ROSTER</span>`}
                </div>
                ${hubTimerSlot}
              </div>
            </header>
            <div class="v2-agency-grid">
              <div class="v2-agency-col">
                <section class="v2-ag-about-card">
                  ${ag.overviewHeading ? `<div class="v2-sec-label">${esc(ag.overviewHeading)}</div>` : ''}
                  <p class="v2-bio">${esc((ag.introSummary ?? []).join(' '))}</p>
                  ${factsHtml ? `<div class="v2-ag-facts">${factsHtml}</div>` : ''}
                </section>
                ${pillarsHtml ? `<div class="v2-pillars-row">${pillarsHtml}</div>` : ''}
                <div class="v2-roster-dock">
                  <div class="v2-roster-dock-head">
                    <span class="v2-spec-lbl">ROSTER LINEUP</span>
                    ${curTalent ? `<span class="v2-roster-dock-active">${esc(sealed ? 'SEALED' : `${curTalent.firstName} ${curTalent.lastName}`.trim())}</span>` : ''}
                  </div>
                  <div class="v2-roster-mini">${rosterMiniHtml}</div>
                </div>
              </div>
              <div class="v2-agency-col">
                ${inquiriesHtml ? `<div><div class="v2-sec-label">DIRECT INQUIRIES</div><div class="v2-inq-list">${inquiriesHtml}</div></div>` : ''}
                ${linksHtml ? `<div><div class="v2-sec-label">OFFICIAL CHANNELS</div><div class="v2-links is-balanced">${linksHtml}</div></div>` : ''}
              </div>
            </div>
          </div>
        `;
        stageUiEl.querySelectorAll<HTMLButtonElement>('[data-agency-pick]').forEach((b) => {
          b.addEventListener('click', () => {
            const idx = Number(b.dataset.agencyPick ?? 0);
            void enterAgencyTalent(idx);
          });
        });
      }
      return;
    }

    // TALENT LAYER (Solo, Duo, or Agency Talent Profile)
    const curP = getActiveTalent();
    const isDuoShared = activeMode === 'duo' && duoProfileView === 'shared';

    if (targetStage === 0) {
      const first = isDuoShared ? SITE_CONFIG.duo.unitFirst : curP.firstName;
      const last = isDuoShared ? SITE_CONFIG.duo.unitLast : curP.lastName;
      const nativeStr = isDuoShared
        ? `${SITE_CONFIG.duo.nativeFirst || ''}${SITE_CONFIG.duo.nativeLast || ''}`
        : `${curP.nativeFirst || ''}${curP.nativeLast || ''}`;
      const kicker = isDuoShared
        ? SITE_CONFIG.duo.unitTitle || 'OFFICIAL DUO'
        : activeMode === 'agency'
        ? curP.unitTitle || SITE_CONFIG.agency.name
        : activePhase === 'predebut'
        ? SITE_CONFIG.talent.affiliation.predebutTitle
        : SITE_CONFIG.talent.affiliation.independentTitle;

      const bio = isDuoShared ? SITE_CONFIG.duo.bio : curP.bio;
      const specs = isDuoShared ? SITE_CONFIG.duo.specs : curP.specs;
      const traits = isDuoShared ? SITE_CONFIG.duo.traits : curP.traits;
      const tags = isDuoShared ? SITE_CONFIG.duo.hashtags : curP.hashtags;

      const buildProfileBodyHtml = (tab: 'identity' | 'notes') =>
        tab === 'identity'
          ? `${bio?.length ? `<p class="v2-bio">${esc(bio.join(' '))}</p>` : ''}${renderSpecsHtml(specs ?? [])}`
          : renderNotesHtml(traits ?? [], tags ?? [], isDuoShared ? [] : buildFilteredExtraCredits(specs ?? [], curP.credits));

      stageUiEl.innerHTML = `
        <header class="v2-prof-head">
          <div class="v2-kicker">${esc(kicker)}</div>
          <div class="v2-title-row is-profile">
            <div class="v2-title-lockup">
              <h1 class="v2-title is-profile-name">
                <span class="v2-title-part is-first"><span class="v2-title-plate is-first" aria-hidden="true">${esc(first)}</span><span class="v2-title-first">${esc(first)}</span></span>${last ? `<span class="v2-title-part is-last"><span class="v2-title-plate is-last" aria-hidden="true">${esc(last)}</span><span class="v2-title-last">${esc(last)}</span></span>` : ''}
              </h1>
              ${renderTitleOrnamentHtml()}
            </div>
            ${nativeStr ? `<span class="v2-native-inline">${esc(nativeStr)}</span>` : ''}
          </div>
        </header>
        <div class="v2-prof-controls">
          ${
            activeMode === 'duo'
              ? `<div class="v2-duo-switch" role="group" aria-label="Profile scope">
                   <button type="button" class="v2-duo-sw-btn ${duoProfileView === 'shared' ? 'is-active' : ''}" data-duo-v="shared" aria-pressed="${duoProfileView === 'shared'}">UNIT</button>
                   <button type="button" class="v2-duo-sw-btn ${duoProfileView === 'member' ? 'is-active' : ''}" data-duo-v="member" aria-pressed="${duoProfileView === 'member'}">${esc(curP.firstName)}</button>
                 </div>`
              : ''
          }
          <div class="v2-tabs" role="tablist" aria-label="Profile sections">
            <button type="button" role="tab" aria-selected="${profileSubTab === 'identity'}" class="v2-tab ${profileSubTab === 'identity' ? 'is-active' : ''}" data-ptab="identity">IDENTITY</button>
            <button type="button" role="tab" aria-selected="${profileSubTab === 'notes'}" class="v2-tab ${profileSubTab === 'notes' ? 'is-active' : ''}" data-ptab="notes">TAGS &amp; NOTES</button>
          </div>
        </div>
        <div class="v2-prof-body" data-v2-prof-body>${buildProfileBodyHtml(profileSubTab)}</div>
      `;
      stageUiEl.querySelectorAll<HTMLButtonElement>('[data-ptab]').forEach((b) => {
        b.addEventListener('click', () => {
          const nextTab = b.dataset.ptab === 'notes' ? 'notes' : 'identity';
          if (profileSubTab === nextTab) return;
          profileSubTab = nextTab;
          stageUiEl.querySelectorAll<HTMLButtonElement>('[data-ptab]').forEach((x) => {
            x.classList.toggle('is-active', (x.dataset.ptab === 'notes' ? 'notes' : 'identity') === nextTab);
          });
          const bodyEl = stageUiEl.querySelector<HTMLElement>('[data-v2-prof-body]');
          if (bodyEl) bodyEl.innerHTML = buildProfileBodyHtml(nextTab);
        });
      });
      stageUiEl.querySelectorAll<HTMLButtonElement>('[data-duo-v]').forEach((b) => {
        b.addEventListener('click', () => {
          duoProfileView = b.dataset.duoV === 'member' ? 'member' : 'shared';
          syncAccentVars();
          syncHeroBackgroundType(false);
          renderStageUi(false);
        });
      });
    } else if (targetStage === 1) {
      if (activePhase === 'predebut') {
        const line = activeMode === 'duo' ? SITE_CONFIG.duo.predebutLine : curP.predebutLine;
        stageUiEl.innerHTML = `
          <div class="v2-kicker">DEBUT COUNTDOWN</div>
          <div class="v2-title-row"><div class="v2-title-lockup"><span class="v2-title-plate" aria-hidden="true">Form</span><h1 class="v2-title">Form</h1>${renderTitleOrnamentHtml()}</div></div>
          <div class="v2-countdown-inline" id="v2-live-countdown">${renderCountdownUnitsHtml()}</div>
          <p class="v2-bio">${esc(line || 'Expressions unlock at debut.')}</p>
        `;
      } else {
        const slot = getActiveSlot();
        const groups = categorizeExpressions(slot.resolvedExpressions);
        const groupsHtml = groups
          .map(
            (g) => `
            <div>
              <div class="v2-exp-cat">${esc(g.title)}</div>
              <div class="v2-exp-grid">
                ${g.items
                  .map(
                    (it) =>
                      `<button type="button" class="v2-exp-btn v2-aura-btn ${slot.activeExpSet.has(it.id) ? 'is-active' : ''}" data-exp="${esc(it.id)}">${esc(it.label)}</button>`
                  )
                  .join('')}
              </div>
            </div>`
          )
          .join('');
        const hasActiveExp = slot.activeExpSet.size > 0;
        stageUiEl.innerHTML = `
          <div class="v2-kicker">EXPRESSIONS</div>
          <div class="v2-title-row is-between">
            <div class="v2-title-lockup"><span class="v2-title-plate" aria-hidden="true">Form</span><h1 class="v2-title is-section">Form</h1>${renderTitleOrnamentHtml()}</div>
            <button type="button" class="v2-reset-exp-btn v2-aura-btn" data-exp-reset ${hasActiveExp ? '' : 'hidden'}>RESET</button>
          </div>
          <div class="v2-exp-groups">${groupsHtml || '<p class="v2-bio">No expression toggles found on this model.</p>'}</div>
        `;
        const syncExpUi = () => {
          const resetBtn = stageUiEl.querySelector<HTMLButtonElement>('[data-exp-reset]');
          if (resetBtn) resetBtn.hidden = slot.activeExpSet.size === 0;
          stageUiEl.querySelectorAll<HTMLButtonElement>('[data-exp]').forEach((x) => {
            x.classList.toggle('is-active', slot.activeExpSet.has(x.dataset.exp || ''));
          });
        };
        stageUiEl.querySelector<HTMLButtonElement>('[data-exp-reset]')?.addEventListener('click', () => {
          live2d.resetExpressions(slot, false);
          syncExpUi();
        });
        stageUiEl.querySelectorAll<HTMLButtonElement>('[data-exp]').forEach((b) => {
          b.addEventListener('click', () => {
            const expId = b.dataset.exp || '';
            live2d.toggleExpression(slot, expId);
            syncExpUi();
          });
        });
      }
    } else if (targetStage === 2) {
      const media = activeMode === 'duo' ? SITE_CONFIG.duo.media : curP.media;
      const sched: ScheduleItem[] = activeMode === 'duo' ? SITE_CONFIG.duo.schedule : curP.schedule;
      // On phones/portrait, open the video in the clean full-width Cinema Modal so it never gets cut inside the bottom sheet!
      const theaterHtml = renderInlineTheaterHtml(media, 'DEBUT TEASER', portrait);
      const cuesList = (media.voiceCues ?? []) as Array<{ id: string; label: string; audioUrl?: string; icon?: string }>;
      const cuesCls = cuesList.length >= 7 ? 'is-scroll' : cuesList.length >= 5 ? 'is-many' : cuesList.length === 4 ? 'is-4' : '';
      const cuesHtml =
        activePhase === 'predebut'
          ? `<div class="v2-spec-lbl">VOICE SAMPLES UNLOCK AT DEBUT</div>`
          : `<div class="v2-cues ${cuesCls}" role="group" aria-label="Voice samples">${cuesList
              .map((c, idx) => {
                const isPl = activeCueId === c.id;
                const glyph = renderVoiceCueSigilSvg(c.id, c.label, isPl, c.icon, idx);
                return `<button type="button" class="v2-cue ${isPl ? 'is-playing' : ''}" data-cue="${esc(c.id)}" data-cue-icon="${esc(c.icon || '')}" data-cue-idx="${idx}" data-audio="${esc(c.audioUrl || '')}" aria-pressed="${isPl}">
                  <span class="v2-cue-tide" aria-hidden="true"></span>
                  <span class="v2-cue-sigil" aria-hidden="true">${glyph}</span>
                  <span class="v2-cue-meta">
                    <span class="v2-cue-label">${esc(c.label)}</span>
                    <span class="v2-cue-state">${isPl ? 'PLAYING' : 'VOICE'}</span>
                  </span>
                </button>`;
              })
              .join('')}</div>`;
      const showSchedNow = activePhase === 'live' || v2ScheduleSettings.showScheduleInPredebut;
      const activePal = getActivePalette();
      const rawSched = sched ?? [];
      const talIdx = resolvedTalents.findIndex((t) => t.id === curP.id);
      const calItems: CalendarEventItem[] = showSchedNow
        ? rawSched.map((r, idx) =>
            enrichScheduleItem(r, {
              key: `m-${curP.id}-${idx}-${r.day}-${r.utcHour}`,
              talent: activeMode === 'duo' ? SITE_CONFIG.duo.unitFirst : curP.firstName,
              talentFullName:
                activeMode === 'duo'
                  ? `${SITE_CONFIG.duo.unitFirst} ${SITE_CONFIG.duo.unitLast}`.trim()
                  : `${curP.firstName} ${curP.lastName}`.trim(),
              talentId: curP.id,
              talentIdx: talIdx,
              iconUrl: curP.iconUrl ? encodeAssetPath(curP.iconUrl) : '',
              accentA: activePal.accentA,
              accentB: activePal.accentB,
              accentWarm: activePal.accentWarm,
              links: activeMode === 'duo' ? SITE_CONFIG.duo.links : curP.links
            })
          )
        : [];
      const calHtml = showSchedNow ? renderAnimeCalendarHtml(calItems, 'compact', false) : renderPredebutScheduleHtml(true);
      stageUiEl.innerHTML = `
        <div class="v2-kicker">VOICE &amp; SCHEDULE</div>
        <div class="v2-title-row"><div class="v2-title-lockup"><span class="v2-title-plate" aria-hidden="true">Media</span><h1 class="v2-title">Media</h1>${renderTitleOrnamentHtml()}</div></div>
        ${theaterHtml}
        ${cuesHtml}
        ${calHtml}
      `;
      wireInlineTheater(stageUiEl, portrait ? { media, defaultTitle: 'DEBUT TEASER' } : undefined);
      if (showSchedNow) {
        wireAnimeCalendar(calItems);
      } else {
        disposeCalendarShader();
        stageUiEl.querySelector<HTMLButtonElement>('[data-v2-debut-ics]')?.addEventListener('click', downloadDebutIcs);
      }
      stageUiEl.querySelectorAll<HTMLButtonElement>('[data-cue]').forEach((b) => {
        b.addEventListener('click', (e) => {
          const r = b.getBoundingClientRect();
          spawnAuraBurst(e.clientX || r.left + r.width * 0.5, e.clientY || r.top + r.height * 0.5, { sparks: 5, scale: 1.9 });
          triggerVoiceCue(b.dataset.cue || '', b.dataset.audio || '');
        });
      });
    } else {
      const links = activeMode === 'duo' ? SITE_CONFIG.duo.links : curP.links;
      const linksHtml = (links ?? [])
        .map((l) => renderChannelTileHtml(l.label, l.url, l.id, l.description))
        .join('');
      stageUiEl.innerHTML = `
        <div class="v2-kicker">OFFICIAL LINKS</div>
        <div class="v2-title-row"><div class="v2-title-lockup"><span class="v2-title-plate" aria-hidden="true">Links</span><h1 class="v2-title is-section">Links</h1>${renderTitleOrnamentHtml()}</div></div>
        <div class="v2-links is-balanced is-showcase">${linksHtml}</div>
      `;
    }
  };

  // Animate entrance ONLY on genuine page/talent switches — NEVER blink on inner clicks!
  if (animateSwitch) {
    stageUiEl.classList.remove('is-entering');
    void stageUiEl.offsetWidth;
    stageUiEl.classList.add('is-entering');
  } else {
    stageUiEl.classList.remove('is-entering');
  }
  paint();
  hydrateTitleOrnaments(stageUiEl);
  if (animateSwitch) stageUiEl.scrollTop = 0;
  stageUiEl.classList.remove('is-switching');
  registerAuraElements(stageUiEl);
  syncPredebutTimerPlacement(true);
  syncUiSheetCutout();
  requestAnimationFrame(() => fitNearSingleLineHeadings(stageUiEl));
}

function goToStage(next: number): void {
  const clamped = Math.max(0, Math.min(maxStageForView(), next));
  if (clamped === targetStage) return;
  const prevStage = targetStage;
  stopInlineVideo(false);
  // Reset Live2D expressions whenever leaving FORM so toggles never carry over or break other screens/rigs!
  if (!isHubView() && prevStage === 1 && clamped !== 1) {
    live2d.resetAllExpressions(true);
  }
  if (!isHubView() && prevStage === 2 && clamped !== 2) {
    stopVoiceCue();
  }
  targetStage = clamped;
  // Snap smoothStage cleanly when entering/leaving Agency Hub Stage 0 so the TALENTS model never lingers half-faded behind Broadcast/Agency!
  if (isHubView() && (prevStage === 0 || clamped === 0)) {
    smoothStage = clamped;
  }
  const standNow = isAgencyStandView() ? 1 : 0;
  stageRenderer.snapStageTransition(standNow, standNow);
  renderTopBar();
  renderRosterStrip();
  renderStageUi(false);
  stageUiEl.scrollTop = 0;
  syncPredebutTimerPlacement(true);
}

async function mountModelsForMode(slideDir: -1 | 1 = 1): Promise<void> {
  const token = ++live2d.loadToken;
  window.clearTimeout(loaderDelayTimer);
  window.clearTimeout(coldSwitchDebounceTimer);
  window.clearTimeout(prefetchTimer);

  const hubNow = isHubView();
  const targetTal = activeMode === 'duo' ? getDuoPartners()[0] : activeTalent ?? resolvedTalents[0];
  const isWarmPooled = Boolean(targetTal && live2d.hasPooledModel(targetTal.id));

  // Immediately clear/hide the outgoing live model (parked alive in LRU pool, NOT destroyed!) so two models NEVER overlap!
  if (hasLoadedFirstModel) {
    live2d.beginModelSwitch(slideDir);
  }

  // Only reveal the crisp circular anime loader on cold downloads (pooled switches resolve in 0ms with zero spinner!)
  if (!isWarmPooled) {
    const loaderX = hubNow || isPortraitViewport() ? 0.5 : targetStage === 1 || targetStage === 3 ? 0.295 : 0.705;
    const loaderY = hubNow ? (isPortraitViewport() ? 0.42 : 0.49) : isPortraitViewport() ? 0.30 : 0.48;
    loaderDelayTimer = window.setTimeout(() => {
      if (token === live2d.loadToken) {
        setLoaderVisible(true, loaderX, loaderY);
      }
    }, hasLoadedFirstModel ? 95 : 140);
  } else {
    setLoaderVisible(false);
  }

  // Debounce cold (uncached) model downloads slightly during rapid switch spamming so intermediate rigs/textures never choke mobile GPU/CPU!
  if (hasLoadedFirstModel && !isWarmPooled && activeMode === 'agency') {
    await new Promise<void>((resolve) => {
      coldSwitchDebounceTimer = window.setTimeout(resolve, 135);
    });
    if (token !== live2d.loadToken) return;
  }

  const finishLoadingUi = () => {
    window.clearTimeout(loaderDelayTimer);
    setLoaderVisible(false);
    hasLoadedFirstModel = true;
    live2dCanvas.classList.add('is-ready');

    // Silently prefetch adjacent agency .pak buffers in background for fast first visits
    prefetchTimer = window.setTimeout(() => {
      if (token === live2d.loadToken) prefetchAdjacentTalents();
    }, 850);
  };

  if (activeMode === 'duo') {
    const [p1, p2] = getDuoPartners();
    duoSecondaryPromise = null;
    duoSecondaryToken = 0;
    const ok1 = await live2d.loadSlot(live2d.primarySlot, p1, token, duoActiveIdx === 0);
    if (!ok1 || token !== live2d.loadToken) return;
    dynamicPalettes.set(p1.id, {
      accentA: live2d.primarySlot.accentA,
      accentB: live2d.primarySlot.accentB,
      accentWarm: live2d.primarySlot.accentWarm
    });
    syncPodPaletteVars(p1.id);
    syncAccentVars();
    if (duoActiveIdx === 0) finishLoadingUi();
    if (p2 && p2.id !== p1.id) {
      void ensureDuoSecondaryLoaded(token);
    }
  } else {
    live2d.destroySlot(live2d.secondarySlot);
    const tal = activeTalent ?? resolvedTalents[0];
    if (tal) {
      const ok = await live2d.loadSlot(live2d.primarySlot, tal, token);
      if (!ok || token !== live2d.loadToken) return;
      dynamicPalettes.set(tal.id, {
        accentA: live2d.primarySlot.accentA,
        accentB: live2d.primarySlot.accentB,
        accentWarm: live2d.primarySlot.accentWarm
      });
      syncPodPaletteVars(tal.id);
      syncAccentVars();
      finishLoadingUi();
    } else {
      window.clearTimeout(loaderDelayTimer);
      setLoaderVisible(false);
    }
  }
  if (targetStage === 1 && !isHubView()) renderStageUi(false);
}

async function switchAgencyTalent(idx: number): Promise<void> {
  if (resolvedTalents.length === 0) return;
  const wrapped = ((idx % resolvedTalents.length) + resolvedTalents.length) % resolvedTalents.length;
  if (wrapped === activeTalentIdx) return;
  const dir: -1 | 1 =
    (wrapped > activeTalentIdx && !(activeTalentIdx === 0 && wrapped === resolvedTalents.length - 1)) ||
    (activeTalentIdx === resolvedTalents.length - 1 && wrapped === 0)
      ? 1
      : -1;
  activeTalentIdx = wrapped;
  activeTalent = resolvedTalents[wrapped];
  activePulseIdx = wrapped;
  live2d.resetAllExpressions(true);
  stopVoiceCue();
  stageRenderer.triggerStandSwitch(dir);
  syncAccentVars();
  renderStageUi(true);
  syncPredebutTimerPlacement(true);
  await mountModelsForMode(dir);
  live2d.triggerSwitchBounce();
  activePulseIdx = -1;
}

async function enterAgencyTalent(idx: number): Promise<void> {
  stopInlineVideo(false);
  stopVoiceCue();
  live2d.resetAllExpressions(true);
  activeTalentIdx = idx;
  activeTalent = resolvedTalents[idx];
  agencyLayer = 'talent';
  targetStage = 0;
  smoothStage = 0;
  profileSubTab = 'identity';
  stageRenderer.snapStageTransition(0, 0);
  stageRenderer.triggerStandSwitch(1);
  syncAccentVars();
  renderTopBar();
  renderRosterStrip();
  renderStageUi(false);
  syncPredebutTimerPlacement(true);
  if (live2d.primarySlot.talentId !== activeTalent.id) {
    await mountModelsForMode(1);
  }
}

async function returnToAgencyHub(): Promise<void> {
  stopVoiceCue();
  stopInlineVideo(false);
  live2d.resetAllExpressions(true);
  agencyLayer = 'hub';
  targetStage = 0;
  smoothStage = 0;
  stageRenderer.snapStageTransition(1, 1);
  stageRenderer.triggerStandSwitch(-1);
  live2d.triggerSwitchBounce();
  renderTopBar();
  renderRosterStrip();
  renderStageUi(false);
  syncPredebutTimerPlacement(true);
}

function reloadPreview(nextMode: SiteMode, nextPhase: ResolvedPhase): void {
  try {
    window.sessionStorage.setItem('v2_preview_mode', nextMode);
    window.sessionStorage.setItem('v2_preview_phase', nextPhase);
  } catch {
    // Ignore storage error
  }
  const hasHash = Boolean(window.location.hash);
  const nextUrl = `${window.location.origin}${window.location.pathname}${window.location.search}${hasHash ? `#${nextMode}-${nextPhase}` : ''}`;
  window.location.replace(nextUrl);
  if (hasHash) window.location.reload();
}

// Clicking the soft cinema scrim collapses expanded video cleanly back inline (without stopping playback!)
cinemaScrimEl.addEventListener('click', () => {
  if (!inlineVideoExpanded) return;
  inlineVideoExpanded = false;
  cinemaScrimEl.hidden = true;
  stageUiEl.classList.remove('is-cinema');
  const theater = stageUiEl.querySelector<HTMLElement>('[data-v2-theater]');
  theater?.classList.remove('is-expanded');
  const btn = stageUiEl.querySelector<HTMLButtonElement>('[data-v2-act="toggle-cinema"]');
  if (btn) btn.textContent = 'CINEMA';
  syncPredebutTimerPlacement(false);
});

// Wire 3D sleeping crystal shard arrow hit targets — only honor KEYBOARD :focus-visible so mouse clicks NEVER leave arrows stuck enlarged!
const isKbFocused = (el: HTMLElement): boolean => {
  try {
    return el.matches(':focus-visible');
  } catch {
    return false;
  }
};

standPrevBtn.addEventListener('pointerenter', () => stageRenderer.setArrowHover('prev', true));
standPrevBtn.addEventListener('pointerleave', () => {
  arrowFocusL = isKbFocused(standPrevBtn);
  stageRenderer.setArrowHover('prev', arrowFocusL);
});
standPrevBtn.addEventListener('focus', () => {
  arrowFocusL = isKbFocused(standPrevBtn);
  if (arrowFocusL) stageRenderer.setArrowHover('prev', true);
});
standPrevBtn.addEventListener('blur', () => {
  arrowFocusL = false;
  stageRenderer.setArrowHover('prev', false);
});
standPrevBtn.addEventListener('click', (e) => {
  // Release pointer-triggered focus immediately so the crystal shard returns cleanly to resting size
  if (e.detail > 0) {
    standPrevBtn.blur();
    arrowFocusL = false;
  }
  stageRenderer.triggerArrowPress('prev');
  const r = standPrevBtn.getBoundingClientRect();
  spawnAuraBurst(e.clientX || r.left + r.width * 0.5, e.clientY || r.top + r.height * 0.5, { sparks: 6, scale: 2.3 });
  void switchAgencyTalent(activeTalentIdx - 1);
});

standNextBtn.addEventListener('pointerenter', () => stageRenderer.setArrowHover('next', true));
standNextBtn.addEventListener('pointerleave', () => {
  arrowFocusR = isKbFocused(standNextBtn);
  stageRenderer.setArrowHover('next', arrowFocusR);
});
standNextBtn.addEventListener('focus', () => {
  arrowFocusR = isKbFocused(standNextBtn);
  if (arrowFocusR) stageRenderer.setArrowHover('next', true);
});
standNextBtn.addEventListener('blur', () => {
  arrowFocusR = false;
  stageRenderer.setArrowHover('next', false);
});
standNextBtn.addEventListener('click', (e) => {
  if (e.detail > 0) {
    standNextBtn.blur();
    arrowFocusR = false;
  }
  stageRenderer.triggerArrowPress('next');
  const r = standNextBtn.getBoundingClientRect();
  spawnAuraBurst(e.clientX || r.left + r.width * 0.5, e.clientY || r.top + r.height * 0.5, { sparks: 6, scale: 2.3 });
  void switchAgencyTalent(activeTalentIdx + 1);
});

openProfileBtn.addEventListener('click', () => {
  void enterAgencyTalent(activeTalentIdx);
});

// Delegated magical aura hover speed boost + cursor mist tracking + short local click bursts on CLICKABLE controls ONLY!
document.addEventListener('pointerover', (e) => {
  const el = (e.target as HTMLElement | null)?.closest<HTMLElement>('.v2-aura-btn, .v2-arc-node, .v2-duo-tooth, .v2-theater');
  if (el) {
    activeAuraEls.add(el);
    getAuraState(el).hovered = true;
  }
});

document.addEventListener('pointerout', (e) => {
  const el = (e.target as HTMLElement | null)?.closest<HTMLElement>('.v2-aura-btn, .v2-arc-node, .v2-duo-tooth, .v2-theater');
  const rel = e.relatedTarget as Node | null;
  if (el && (!rel || !el.contains(rel))) {
    getAuraState(el).hovered = false;
  }
});

document.addEventListener(
  'pointermove',
  (e) => {
    const btn = (e.target as HTMLElement | null)?.closest<HTMLElement>('.v2-aura-btn');
    if (!btn) return;
    const r = btn.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) {
      btn.style.setProperty('--mx', `${(((e.clientX - r.left) / r.width) * 100).toFixed(1)}%`);
      btn.style.setProperty('--my', `${(((e.clientY - r.top) / r.height) * 100).toFixed(1)}%`);
    }
  },
  { passive: true }
);

document.addEventListener('click', (e) => {
  const btn = (e.target as HTMLElement | null)?.closest<HTMLElement>('.v2-aura-btn');
  if (!btn) return;
  const r = btn.getBoundingClientRect();
  const x = e.clientX || r.left + r.width * 0.5;
  const y = e.clientY || r.top + r.height * 0.5;
  const isPrimary = btn.classList.contains('is-primary');
  spawnAuraBurst(x, y, { sparks: isPrimary ? 9 : 6, scale: isPrimary ? 2.8 : 2.1 });
});

// Input navigation (Wheel, Keyboard, Touch Swipe, Pointer Tracking)
let wheelAccum = 0;
let wheelCooldown = 0;
window.addEventListener(
  'wheel',
  (e) => {
    if (inlineVideoExpanded || isAnyDialogOpen() || !bootReady) return;
    const tgt = e.target as HTMLElement | null;
    // Convenient gacha wheel: scrolling directly over the orbital character arc cycles talents!
    if (isAgencyStandView() && resolvedTalents.length > 1 && tgt?.closest('#v2-arc-dock')) {
      const now = performance.now();
      if (now < wheelCooldown) return;
      wheelAccum += e.deltaY;
      if (Math.abs(wheelAccum) >= 42) {
        const dir = wheelAccum > 0 ? 1 : -1;
        stageRenderer.triggerArrowPress(dir > 0 ? 'next' : 'prev');
        void switchAgencyTalent(activeTalentIdx + dir);
        wheelAccum = 0;
        wheelCooldown = now + 260;
      }
      return;
    }
    // Only switch sections when scrolling on EMPTY stage space OUTSIDE UI objects/cards!
    // Scrolling inside any UI panel or long section simply scrolls that section and stops at its ends (never jumps!).
    const overUiObject = Boolean(
      tgt &&
        (tgt.closest('#v2-roster-strip, .v2-topbar, .v2-preview-dock, #v2-open-profile, #v2-stand-prev, #v2-stand-next') ||
          (!isAgencyStandView() &&
            tgt.closest('#v2-stage-ui') &&
            (tgt !== stageUiEl || stageUiEl.scrollHeight > stageUiEl.clientHeight + 4)))
    );
    if (overUiObject) {
      wheelAccum = 0;
      return;
    }
    const now = performance.now();
    if (now < wheelCooldown) return;
    wheelAccum += e.deltaY;
    if (Math.abs(wheelAccum) >= 56) {
      goToStage(targetStage + (wheelAccum > 0 ? 1 : -1));
      wheelAccum = 0;
      wheelCooldown = now + 380;
    }
  },
  { passive: true }
);

setupModalDialogBehavior(
  streamDialogEl,
  () => {
    disposePopupShader();
    stopGachaPopupFx();
  },
  () => {
    activePopupShader?.stop();
    stopGachaPopupFx();
  }
);
setupModalDialogBehavior(
  mediaDialogEl,
  () => {
    stopInlineVideo(false);
    mediaDialogEl.innerHTML = '';
  },
  () => {
    stopInlineVideo(false);
  }
);
setupModalDialogBehavior(
  newsDialogEl,
  () => {
    disposeNewsShader();
    newsDialogEl.innerHTML = '';
  },
  () => {
    activeNewsShader?.stop();
  }
);

window.addEventListener('keydown', (e) => {
  if (!bootReady || isAnyDialogOpen()) return;
  if (e.key === 'Escape' && inlineVideoExpanded) {
    cinemaScrimEl.click();
    return;
  }
  if (e.key === 'Escape' && (inlineVideoPlaying || stageUiEl.querySelector('.v2-theater.is-playing'))) {
    stopInlineVideo(true);
    return;
  }
  if (inlineVideoExpanded) return;
  if (e.key === 'Escape' && activeMode === 'agency' && agencyLayer === 'talent') {
    void returnToAgencyHub();
  } else if (isAgencyStandView() && (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A')) {
    stageRenderer.triggerArrowPress('prev');
    void switchAgencyTalent(activeTalentIdx - 1);
  } else if (isAgencyStandView() && (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D')) {
    stageRenderer.triggerArrowPress('next');
    void switchAgencyTalent(activeTalentIdx + 1);
  } else if (isAgencyStandView() && e.key === 'Enter' && document.activeElement === document.body) {
    void enterAgencyTalent(activeTalentIdx);
  } else if (e.key === 'ArrowDown' || e.key === 'PageDown' || (!isAgencyStandView() && e.key === 'ArrowRight')) {
    goToStage(targetStage + 1);
  } else if (e.key === 'ArrowUp' || e.key === 'PageUp' || (!isAgencyStandView() && e.key === 'ArrowLeft')) {
    goToStage(targetStage - 1);
  } else if (e.key >= '1' && e.key <= '4') {
    const idx = Number(e.key) - 1;
    if (idx <= maxStageForView()) goToStage(idx);
  }
});

let touchStartY = 0;
let touchStartX = 0;
window.addEventListener(
  'touchstart',
  (e) => {
    if (e.touches.length === 1) {
      touchStartY = e.touches[0].clientY;
      touchStartX = e.touches[0].clientX;
    }
  },
  { passive: true }
);
window.addEventListener(
  'touchend',
  (e) => {
    if (!bootReady || inlineVideoExpanded || isAnyDialogOpen() || e.changedTouches.length !== 1) return;
    const tgt = e.target as HTMLElement | null;
    if (tgt?.closest('#v2-stage-ui') || tgt?.closest('#v2-roster-strip') || tgt?.closest('#v2-arc-dock')) return;
    const dy = e.changedTouches[0].clientY - touchStartY;
    const dx = e.changedTouches[0].clientX - touchStartX;
    if (isAgencyStandView() && Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.2) {
      void switchAgencyTalent(activeTalentIdx + (dx < 0 ? 1 : -1));
      return;
    }
    if (Math.abs(dy) > 54 && Math.abs(dy) > Math.abs(dx) * 1.4) {
      goToStage(targetStage + (dy < 0 ? 1 : -1));
    }
  },
  { passive: true }
);

let ptrX = 0;
let ptrY = 0;
let arrowFocusL = false;
let arrowFocusR = false;
window.addEventListener(
  'pointermove',
  (e) => {
    if (isPortraitViewport()) return;
    ptrX = (e.clientX / Math.max(1, window.innerWidth)) * 2 - 1;
    ptrY = -((e.clientY / Math.max(1, window.innerHeight)) * 2 - 1);
    live2d.setPointer(ptrX, ptrY);
    // Subtle pointer mist tracking on chamfered channel tiles
    const chTile = (e.target as HTMLElement | null)?.closest<HTMLElement>('.v2-channel-tile');
    if (chTile) {
      const r = chTile.getBoundingClientRect();
      if (r.width > 1 && r.height > 1) {
        chTile.style.setProperty('--mx', `${(((e.clientX - r.left) / r.width) * 100).toFixed(1)}%`);
        chTile.style.setProperty('--my', `${(((e.clientY - r.top) / r.height) * 100).toFixed(1)}%`);
      }
    }
    // Exact 3D Raycaster check on the sleeping crystal wing-chevrons!
    if (isAgencyStandView() && resolvedTalents.length > 1) {
      const hit = stageRenderer.hitTestArrow(e.clientX, e.clientY);
      const tgt = e.target as HTMLElement | null;
      stageRenderer.setArrowHover('prev', arrowFocusL || hit === 'prev' || tgt === standPrevBtn);
      stageRenderer.setArrowHover('next', arrowFocusR || hit === 'next' || tgt === standNextBtn);
    }
  },
  { passive: true }
);

window.addEventListener('resize', () => {
  stageRenderer.resize(window.innerWidth, window.innerHeight);
  live2d.resize();
  bgNeedsOnePaint = true;
  renderTopBar();
  renderRosterStrip();
  renderStageUi(false);
  syncPredebutTimerPlacement(false);
  syncUiSheetCutout();
  requestAnimationFrame(() => {
    if (newsDialogEl?.open) fitNearSingleLineHeadings(newsDialogEl);
    if (streamDialogEl?.open) fitNearSingleLineHeadings(streamDialogEl);
  });
});

btnModeEl.addEventListener('click', () => {
  const order: SiteMode[] = ['solo', 'duo', 'agency'];
  reloadPreview(order[(order.indexOf(activeMode) + 1) % order.length], activePhase);
});
btnPhaseEl.addEventListener('click', () => {
  reloadPreview(activeMode, activePhase === 'predebut' ? 'live' : 'predebut');
});

window.addEventListener('hashchange', () => {
  if (!SITE_CONFIG.showModePreviewToggle) return;
  const ov = parseUrlOverrides();
  if (ov.mode && (ov.mode !== activeMode || (ov.phase && ov.phase !== activePhase))) {
    reloadPreview(ov.mode, ov.phase ?? activePhase);
  }
});

// Unified Hardware-VSync Animation Loop
function tick(now: number): void {
  requestAnimationFrame(tick);
  if (document.hidden) {
    lastTime = now;
    return;
  }
  const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
  lastTime = now;
  if (!palettePrimed) return;
  elapsed += dt;

  // Pause background WebGL2 Stage, Live2D & UI loops while a fullscreen modal dialog or Cinema video covers the stage (~85-90% GPU drop, ZERO visual change!)
  const stageOccluded = isAnyDialogOpen() || inlineVideoExpanded;
  if (stageOccluded && !bgNeedsOnePaint) {
    if (mediaDialogEl?.open || inlineVideoExpanded) {
      stepPlayCrests(dt);
    }
    if (activePhase === 'predebut') {
      const sec = Math.floor(Date.now() / 1000);
      if (sec !== lastCountdownSec) syncPredebutTimerPlacement(true);
    }
    return;
  }
  bgNeedsOnePaint = false;

  // Advance smooth angular velocity on active/hovered magical aura buttons, play crests, title stars & gacha crests
  stepAuraElements(dt, now);
  stepPlayCrests(dt);
  stepTitleStars(elapsed, now);
  stepCalendarShader(elapsed);

  const prevSmooth = smoothStage;
  smoothStage += (targetStage - smoothStage) * (1 - Math.exp(-dt * 18.0));
  if (Math.abs(targetStage - smoothStage) < 0.002) smoothStage = targetStage;
  const stageVel = (smoothStage - prevSmooth) / Math.max(0.001, dt);

  let audioLvl = 0;
  let cueProg = 0;
  if (activeAudioEl && analyser) {
    analyser.getByteFrequencyData(freqBins);
    let sum = 0;
    for (let i = 2; i <= 18; i++) sum += (freqBins[i] ?? 0) / 255;
    audioLvl = Math.min(1, (sum / 16) * 2.4);
    const dur = activeAudioEl.duration || 0;
    cueProg = dur > 0 ? Math.max(0, Math.min(1, activeAudioEl.currentTime / dur)) : 0;
  } else if (simCueTimer > 0) {
    simCueTimer = Math.max(0, simCueTimer - dt);
    cueProg = 1 - simCueTimer / 2.8;
    // Expressive syllable cadence envelope driving lip-sync AND background halftone star-ripples!
    const phrase = Math.sin(cueProg * Math.PI);
    const syll = Math.max(0, Math.sin(elapsed * 13.5) * 0.62 + Math.sin(elapsed * 7.2 + 0.8) * 0.38);
    audioLvl = Math.min(1, phrase * (0.28 + 0.88 * syll));
    if (simCueTimer === 0 && activeCueId) {
      activeCueId = '';
      syncVoiceCueButtonsInPlace();
    }
  }
  if (activeCueId) {
    const activeCueBtn = stageUiEl.querySelector<HTMLElement>('.v2-cue.is-playing');
    if (activeCueBtn) {
      activeCueBtn.style.setProperty('--cue-prog', `${(cueProg * 100).toFixed(1)}%`);
      activeCueBtn.style.setProperty('--audio-lvl', audioLvl.toFixed(3));
    }
  }
  live2d.setAudioLevel(audioLvl);

  // Keep the grand shader-styled Pre-Debut countdown ticking cleanly inside open negative space
  if (activePhase === 'predebut') {
    const sec = Math.floor(Date.now() / 1000);
    if (sec !== lastCountdownSec) {
      syncPredebutTimerPlacement(true);
    }
  } else if (!bgTimerEl.hidden) {
    bgTimerEl.hidden = true;
    stageRenderer.setTimerCutout(0, 0, 0, 0);
  }

  const pal = getActivePalette();
  // Instant target standMix & character cutout position so screentone patterns & cutouts respond immediately on scroll/tab switch (ZERO lag!)
  const standMix = isAgencyStandView() ? 1 : 0;
  const portraitNow = isPortraitViewport();
  const textSide: -1 | 0 | 1 =
    portraitNow || isHubView()
      ? 0
      : targetStage === 1 || targetStage === 3
      ? 1
      : -1;
  const hasCharCut = isHubView() ? targetStage === 0 : lastCharVisible;
  const charCutX = isHubView()
    ? 0.5
    : portraitNow
    ? lastCharCenterX
    : textSide === -1
    ? 0.69
    : textSide === 1
    ? 0.31
    : lastCharCenterX;

  // 1) Render Background Screentone (with exact instant subject cutouts) + Frameless Back Cocoon + 3D Sleeping Glass Arrows
  const capBounds = stageRenderer.render({
    time: elapsed,
    dt,
    stage: targetStage,
    stageVel,
    mode: activeMode,
    audioLevel: audioLvl,
    pointerX: ptrX,
    pointerY: ptrY,
    charCenterX: charCutX,
    charCenterY: lastCharCenterY,
    hasChar: hasCharCut,
    standMix,
    showArrows: resolvedTalents.length > 1,
    standHeadFrac: lastStandHeadFrac,
    standFeetFrac: lastStandFeetFrac,
    floatNorm: lastFloatNorm,
    textSide,
    accentA: pal.accentA,
    accentB: pal.accentB,
    accentWarm: pal.accentWarm,
    settled: bootReady && Math.abs(smoothStage - targetStage) < 0.01 && audioLvl < 0.01 && standMix < 0.01
  });

  // Sync accessible button overlays to the EXACT projected 8-corner 3D bounding rectangles of both crystal arrows!
  if (!standPrevBtn.hidden) {
    const rL = capBounds.arrowLeft.rect;
    standPrevBtn.style.left = `${rL.left}px`;
    standPrevBtn.style.top = `${rL.top}px`;
    standPrevBtn.style.width = `${rL.width}px`;
    standPrevBtn.style.height = `${rL.height}px`;
    const rR = capBounds.arrowRight.rect;
    standNextBtn.style.left = `${rR.left}px`;
    standNextBtn.style.top = `${rR.top}px`;
    standNextBtn.style.width = `${rR.width}px`;
    standNextBtn.style.height = `${rR.height}px`;
  }

  // 2) Render Levitating Live2D Character (with live Cubism wind breeze!) + Frameless Front Cocoon
  const l2dRes = bootReady
    ? live2d.renderFrame({
        dt,
        elapsed,
        mode: activeMode,
        isHub: isHubView(),
        stage: targetStage,
        smoothStage,
        stageVel,
        duoActiveIdx,
        phase: activePhase,
        accentA: pal.accentA,
        accentB: pal.accentB,
        accentWarm: pal.accentWarm,
        capsuleBounds: capBounds
      })
    : {
        charCenterX: isHubView() ? 0.5 : 0.67,
        charCenterY: 0.47,
        standHeadFrac: portraitNow ? 0.115 : 0.056,
        standFeetFrac: portraitNow ? 0.725 : 0.942,
        floatNorm: 0,
        visible: false
      };

  lastCharCenterX = l2dRes.charCenterX;
  lastCharCenterY = l2dRes.charCenterY;
  lastStandHeadFrac = l2dRes.standHeadFrac;
  lastStandFeetFrac = l2dRes.standFeetFrac;
  lastFloatNorm = l2dRes.floatNorm;
  lastCharVisible = l2dRes.visible;
}

async function boot(): Promise<void> {
  const pixiP = live2d.init();
  await loadSiteDataAndCatalog();

  const initialTargets = activeMode === 'duo' ? getDuoPartners() : activeTalent ? [activeTalent] : [];
  const firstTal = initialTargets[0];
  if (firstTal) {
    const compact = isPortraitViewport() || isLowPowerDevice || isUltraLowEndMobile;
    const pakCandidate = (compact && firstTal.mobilePakUrl) || firstTal.pakUrl || '';
    if (pakCandidate) prefetchPakBuffer(encodeAssetPath(pakCandidate));
  }

  // Extract & apply the active model's real pixel palette BEFORE painting frame 0 or showing the loader (0ms on cached visits, capped at 450ms cold!)
  if (initialTargets.length > 0) {
    await Promise.race([
      Promise.all(initialTargets.map((t) => primeTalentPaletteFromIcon(t))),
      new Promise<void>((r) => window.setTimeout(r, 450))
    ]);
  }
  const initPal = getActivePalette();
  stageRenderer.snapAccentColors(initPal.accentA, initPal.accentB, initPal.accentWarm);
  palettePrimed = true;

  syncAccentVars();
  registerAuraElements(document);
  renderTopBar();
  renderRosterStrip();
  renderStageUi(false);
  syncPredebutTimerPlacement(true);

  await pixiP;
  bootReady = true;
  lastTime = performance.now();
  await mountModelsForMode();
}

requestAnimationFrame(tick);
void boot();
