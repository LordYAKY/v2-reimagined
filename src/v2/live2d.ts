import {
  Application,
  Assets,
  CanvasSource,
  Container,
  defaultFilterVert,
  extensions,
  Filter,
  ImageSource,
  Rectangle,
  Sprite,
  Texture,
  Ticker
} from 'pixi.js';
import type { CapsuleScreenBounds } from './stage';
import {
  mountPakForSlot,
  registerLive2DPakMiddleware
} from '../pakLoader';
import { attachFastCubismRenderer, FastCubismController } from '../fastCubismRenderer';
import {
  encodeAssetPath,
  ExpressionCategory,
  resolveCleanExpressionLabel,
  SITE_CONFIG,
  TalentProfile
} from '../site.config';

export interface ParsedExpParam {
  idx: number;
  value: number;
  blend: string;
}

export interface ResolvedExpression {
  id: string;
  label: string;
  fileUrl: string;
  category?: ExpressionCategory;
}

export interface ExpRegion {
  cxLocal: number;
  cyLocal: number;
  spanLocal: number;
}

interface RawCubismModel {
  parameters: {
    ids: string[];
    values: Float32Array;
    minimumValues: Float32Array;
    maximumValues: Float32Array;
    defaultValues: Float32Array;
  };
  drawables?: {
    count: number;
    opacities: Float32Array;
    vertexCounts: Int32Array;
    vertexPositions: Float32Array[];
    dynamicFlags: Uint8Array;
  };
  canvasinfo?: {
    CanvasWidth?: number;
    CanvasHeight?: number;
    PixelsPerUnit?: number;
    CanvasOriginX?: number;
    CanvasOriginY?: number;
    canvasWidth?: number;
    canvasHeight?: number;
    pixelsPerUnit?: number;
    canvasOriginX?: number;
    canvasOriginY?: number;
  };
  update: () => void;
}

export interface V2ModelSlot {
  talentId: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  model: any | null;
  pakCleanup: (() => void) | null;
  fastCtrl: FastCubismController | null;
  resolvedExpressions: ResolvedExpression[];
  expressionDefs: Map<string, ParsedExpParam[]>;
  expressionWeights: Map<string, number>;
  activeExpSet: Set<string>;
  lastToggledExpId: string;
  expRegionMap: Map<string, ExpRegion>;
  ensureExpRegion: ((expId: string) => ExpRegion | undefined) | null;
  applyOverridesNow: (() => void) | null;
  rawUpdateClean: (() => void) | null;
  neutralParams: Float32Array | null;
  origWidth: number;
  origHeight: number;
  baseScale: number;
  headTopFrac: number;
  feetBotFrac: number;
  bodySpanFrac: number;
  bodyCenterXFrac: number;
  widthAspect: number;
  isHeavyRig: boolean;
  accentA: string;
  accentB: string;
  accentWarm: string;
}

export interface DynamicPalette {
  accentA: string;
  accentB: string;
  accentWarm: string;
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) * 0.5;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return [h / 6, s, l];
}

function hslToHex(h: number, s: number, l: number): string {
  const hn = ((h % 1) + 1) % 1;
  const hue2rgb = (p: number, q: number, t: number) => {
    let tn = t;
    if (tn < 0) tn += 1;
    if (tn > 1) tn -= 1;
    if (tn < 1 / 6) return p + (q - p) * 6 * tn;
    if (tn < 1 / 2) return q;
    if (tn < 2 / 3) return p + (q - p) * (2 / 3 - tn) * 6;
    return p;
  };
  let r: number, g: number, b: number;
  if (s <= 0.001) {
    r = g = b = l;
  } else {
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    r = hue2rgb(p, q, hn + 1 / 3);
    g = hue2rgb(p, q, hn);
    b = hue2rgb(p, q, hn - 1 / 3);
  }
  const toHex = (v: number) => Math.round(Math.max(0, Math.min(255, v * 255))).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

/** Extract dominant clothes/hair/eye signature colors AND soft skin/porcelain highlight directly from a model texture or portrait */
export async function extractDynamicModelPalette(
  imgUrl: string,
  fallbackA = '#c8373b',
  fallbackB = '#9fa4c4'
): Promise<DynamicPalette> {
  const fallback: DynamicPalette = { accentA: fallbackA, accentB: fallbackB, accentWarm: '#f3e7dc' };
  if (!imgUrl) return fallback;
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.crossOrigin = 'anonymous';
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = imgUrl;
    });
    const sz = 72;
    const c = document.createElement('canvas');
    c.width = sz;
    c.height = sz;
    const ctx = c.getContext('2d');
    if (!ctx) return fallback;
    ctx.drawImage(img, 0, 0, sz, sz);
    const data = ctx.getImageData(0, 0, sz, sz).data;

    const BINS = 24;
    const weight = new Float32Array(BINS);
    const sumCos = new Float32Array(BINS);
    const sumSin = new Float32Array(BINS);
    const sumS = new Float32Array(BINS);
    const sumL = new Float32Array(BINS);

    let skinW = 0;
    let skinR = 0;
    let skinG = 0;
    let skinB = 0;

    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 140) continue;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      // Skip pure white portrait backgrounds so they never skew palette
      if (r > 246 && g > 246 && b > 246) continue;
      const [h, s, l] = rgbToHsl(r, g, b);

      // Capture character's authentic skin / porcelain highlight tone separately for harmonious warm iridescence!
      if (l >= 0.68 && l <= 0.94 && s >= 0.04 && s <= 0.42) {
        const sw = (1.0 - Math.abs(l - 0.82) * 3.2) * (0.4 + s);
        if (sw > 0) {
          skinW += sw;
          skinR += r * sw;
          skinG += g * sw;
          skinB += b * sw;
        }
      }

      // Outfit / hair / eye color buckets (include rich dark jewel tones like deep plum/navy clothes!)
      if (s < 0.14 || l < 0.10 || l > 0.88) continue;
      const isSkin = h > 0.015 && h < 0.115 && l > 0.64 && s < 0.46;
      const satBoost = Math.pow(s, 1.55);
      const lumWeight = 1.0 - Math.abs(l - 0.46) * 1.15;
      const w = (isSkin ? 0.14 : 1.0) * satBoost * Math.max(0.15, lumWeight);
      if (w <= 0) continue;

      const bin = Math.min(BINS - 1, Math.floor(h * BINS));
      const rad = h * Math.PI * 2;
      weight[bin] += w;
      sumCos[bin] += Math.cos(rad) * w;
      sumSin[bin] += Math.sin(rad) * w;
      sumS[bin] += s * w;
      sumL[bin] += l * w;
    }

    let bestA = -1;
    for (let b = 0; b < BINS; b++) {
      if (weight[b] > 0.20 && (bestA < 0 || weight[b] > weight[bestA])) bestA = b;
    }
    if (bestA < 0) return fallback;

    let bestB = -1;
    for (let b = 0; b < BINS; b++) {
      const dist = Math.min(Math.abs(b - bestA), BINS - Math.abs(b - bestA));
      if (dist >= 3 && weight[b] > 0.14 && (bestB < 0 || weight[b] > weight[bestB])) {
        bestB = b;
      }
    }

    const binHue = (idx: number) => ((Math.atan2(sumSin[idx], sumCos[idx]) / (Math.PI * 2)) + 1) % 1;
    const hA = binHue(bestA);
    const sA = Math.min(0.68, Math.max(0.36, (sumS[bestA] / weight[bestA]) * 0.94));
    const lA = Math.min(0.68, Math.max(0.54, sumL[bestA] / weight[bestA] + 0.08));
    const colA = hslToHex(hA, sA, lA);

    const colB =
      bestB >= 0
        ? hslToHex(
            binHue(bestB),
            Math.min(0.62, Math.max(0.30, (sumS[bestB] / weight[bestB]) * 0.88)),
            Math.min(0.70, Math.max(0.50, sumL[bestB] / weight[bestB] + 0.08))
          )
        : hslToHex((hA + 0.14) % 1, Math.max(0.28, sA * 0.72), 0.64);

    let colWarm = '#f3e7dc';
    if (skinW > 0.5) {
      const [sh, ss] = rgbToHsl(skinR / skinW, skinG / skinW, skinB / skinW);
      colWarm = hslToHex(sh, Math.min(0.36, Math.max(0.10, ss * 0.85)), 0.88);
    }

    return { accentA: colA, accentB: colB, accentWarm: colWarm };
  } catch {
    return fallback;
  }
}

const PREDEBUT_SILHOUETTE_FRAG = /* glsl */ `precision highp float;
in vec2 vTextureCoord;
out vec4 finalColor;

uniform sampler2D uTexture;
uniform float uTime;
uniform vec3 uAccentA;
uniform vec3 uAccentB;
uniform vec3 uAccentWarm;
uniform vec2 uTexelSize;

void main() {
  vec4 tex = texture(uTexture, vTextureCoord);
  if (tex.a < 0.015) {
    finalColor = vec4(0.0);
    return;
  }

  // Tight 8-direction micro-edge sampling so thin details (crowns, wings, hair tips, legs) get the
  // exact same jewel-fine consistent rim weight as wide dresses — ZERO thick chalky neon blowout!
  vec2 s1 = uTexelSize * 1.45;
  vec2 sd = s1 * 0.70710678;
  float aL  = texture(uTexture, clamp(vTextureCoord - vec2(s1.x, 0.0), vec2(0.0), vec2(1.0))).a;
  float aR  = texture(uTexture, clamp(vTextureCoord + vec2(s1.x, 0.0), vec2(0.0), vec2(1.0))).a;
  float aU  = texture(uTexture, clamp(vTextureCoord - vec2(0.0, s1.y), vec2(0.0), vec2(1.0))).a;
  float aD  = texture(uTexture, clamp(vTextureCoord + vec2(0.0, s1.y), vec2(0.0), vec2(1.0))).a;
  float aUL = texture(uTexture, clamp(vTextureCoord + vec2(-sd.x, -sd.y), vec2(0.0), vec2(1.0))).a;
  float aUR = texture(uTexture, clamp(vTextureCoord + vec2( sd.x, -sd.y), vec2(0.0), vec2(1.0))).a;
  float aDL = texture(uTexture, clamp(vTextureCoord + vec2(-sd.x,  sd.y), vec2(0.0), vec2(1.0))).a;
  float aDR = texture(uTexture, clamp(vTextureCoord + vec2( sd.x,  sd.y), vec2(0.0), vec2(1.0))).a;

  float min1 = min(min(min(aL, aR), min(aU, aD)), min(min(aUL, aUR), min(aDL, aDR)));

  // Soft directional normal from alpha gradient -> real top-left studio anime rim weighting!
  vec2 grad = vec2((aL - aR) + (aUL + aDL - aUR - aDR) * 0.5, (aU - aD) + (aUL + aUR - aDL - aDR) * 0.5);
  float gLen = length(grad);
  vec2 n2 = gLen > 0.001 ? grad / gLen : vec2(0.0, -1.0);
  float keyRimDir = clamp(dot(n2, normalize(vec2(-0.48, -0.88))) * 0.5 + 0.5, 0.0, 1.0);
  float counterDir = clamp(dot(n2, normalize(vec2(0.65, 0.45))) * 0.5 + 0.5, 0.0, 1.0);

  // Subtle second ring (only 2.7px) purely for soft inner falloff on wider forms
  vec2 s2 = uTexelSize * 2.7;
  float bMin = min(
    min(texture(uTexture, clamp(vTextureCoord - vec2(s2.x, 0.0), vec2(0.0), vec2(1.0))).a,
        texture(uTexture, clamp(vTextureCoord + vec2(s2.x, 0.0), vec2(0.0), vec2(1.0))).a),
    min(texture(uTexture, clamp(vTextureCoord - vec2(0.0, s2.y), vec2(0.0), vec2(1.0))).a,
        texture(uTexture, clamp(vTextureCoord + vec2(0.0, s2.y), vec2(0.0), vec2(1.0))).a)
  );

  // Crisp consistent razor rim on outer contour only (never floods inside skinny legs/wings!)
  float rimSharp = smoothstep(0.55, 0.02, min1) * smoothstep(0.18, 0.62, tex.a);
  float rimSoft  = smoothstep(0.68, 0.05, bMin) * smoothstep(0.25, 0.72, tex.a) * (1.0 - rimSharp * 0.45);
  float interior = smoothstep(0.42, 0.78, min1) * smoothstep(0.22, 0.58, tex.a);
  float outAlpha = mix(tex.a, 1.0, interior);

  // Rich velvet mystery interior fill (vertical depth + slow internal etheric drift + faint 45° screentone grain!)
  float smoke1 = sin(vTextureCoord.y * 14.0 + uTime * 0.95 + sin(vTextureCoord.x * 10.0 - uTime * 0.65) * 1.1);
  float smoke2 = cos(vTextureCoord.y * 23.0 + uTime * 1.40 - vTextureCoord.x * 13.0);
  float innerMist = 0.5 + 0.5 * (smoke1 * 0.60 + smoke2 * 0.40);

  float rotC = 0.70710678;
  vec2 htP = vec2(gl_FragCoord.x * rotC - gl_FragCoord.y * rotC, gl_FragCoord.x * rotC + gl_FragCoord.y * rotC) / 6.0;
  float htDot = 1.0 - smoothstep(0.12, 0.28, length(fract(htP) - 0.5));

  float yFrac = clamp(vTextureCoord.y, 0.0, 1.0);
  vec3 coreInk = mix(vec3(0.036, 0.038, 0.062), uAccentB * 0.16, 0.42);
  vec3 midVelvet = mix(coreInk, uAccentA * 0.24 + vec3(0.03, 0.03, 0.05), innerMist * 0.55 + yFrac * 0.28);
  // Subtle internal screentone texture visible gently inside the mystery fill
  midVelvet += mix(uAccentB, uAccentA, 0.5) * htDot * interior * (0.022 + 0.018 * innerMist);
  // Faint sculpted inner crown/edge ambient bounce
  midVelvet += mix(uAccentA, uAccentB, counterDir) * rimSoft * (0.14 + 0.16 * keyRimDir);

  // Balanced, refined anime contour rim (modulated gracefully by key light + slow breath)
  float wave = 0.84 + 0.16 * sin(vTextureCoord.y * 12.0 + uTime * 1.55 + vTextureCoord.x * 6.0);
  vec3 rimKeyCol = mix(uAccentA, uAccentWarm, 0.48 * keyRimDir);
  vec3 rimBackCol = mix(uAccentB, uAccentA, 0.45);
  vec3 rimCol = mix(rimBackCol, rimKeyCol, keyRimDir);
  float rimStrength = mix(0.28, 0.74, keyRimDir) * wave;

  vec3 col = midVelvet + rimCol * rimSharp * rimStrength;
  finalColor = vec4(col * outAlpha, outAlpha);
}
`;

// Convex FRAMELESS MAGICAL FRONT-HALF COCOON — renders directly IN FRONT OF Live2D on the same PixiJS WebGL context!
// ZERO hard pill boundary or plastic tube line: fluid domain-warped mist, thin-film pearlescent iridescence,
// 3 tapered silky helical magic ribbons crossing visibly in front of the character (protecting face/eyes!),
// floating iridescent micro-stardust, and velvety ankle vapor!
const FRONT_CAPSULE_FRAG = /* glsl */ `precision highp float;
in vec2 vTextureCoord;
out vec4 finalColor;

uniform sampler2D uTexture;
uniform vec2 uViewport;
uniform vec4 uCapRect;    // x: cx, y: cy, z: rx, w: ry (normalized screen 0..1)
uniform float uFeetY;
uniform float uTime;
uniform float uAlpha;
uniform float uSwitchPulse;
uniform float uAudioLevel;
uniform float uMotionScale;
uniform vec2 uPointer;
uniform vec3 uAccentA;
uniform vec3 uAccentB;
uniform vec3 uAccentWarm;

float hash21(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.5);
  return fract(p.x * p.y);
}

void main() {
  if (uAlpha < 0.005) {
    finalColor = vec4(0.0);
    return;
  }

  vec2 uv = vec2(
    gl_FragCoord.x / max(uViewport.x, 1.0),
    1.0 - gl_FragCoord.y / max(uViewport.y, 1.0)
  );

  float rx = max(uCapRect.z, 0.02);
  float ry = max(uCapRect.w, 0.04);
  vec2 q = vec2((uv.x - uCapRect.x) / rx, (uCapRect.y - uv.y) / ry);

  // Soft elliptical-organic chamber space (extra generous margin + smooth boundary fade so ZERO horizontal seam ever clips near feet!)
  if (abs(q.x) > 1.85 || abs(q.y) > 1.65) {
    finalColor = vec4(0.0);
    return;
  }

  float t = uTime * uMotionScale;
  float aspectCap = (ry * uViewport.y) / max(rx * uViewport.x, 1.0);
  float bodyH = max(0.15, aspectCap - 1.0);
  float py = q.y * aspectCap;
  float cy = clamp(py, -bodyH, bodyH);
  float dy = py - cy;

  // Fluid multi-wave domain warp so NOTHING has a stiff geometric pill outline!
  float ny = clamp(q.y, -1.0, 1.0);
  float w1 = sin(ny * 4.4 - t * 1.65 + q.x * 2.8);
  float w2 = cos(ny * 7.6 - t * 2.55 - q.x * 3.9 + w1 * 0.7);
  float w3 = sin(ny * 11.2 - t * 3.4 + q.x * 5.2 - w2 * 0.6);
  float turb = 0.5 + 0.5 * (w1 * 0.50 + w2 * 0.34 + w3 * 0.16);
  float turb2 = 0.5 + 0.5 * (w2 * 0.58 - w3 * 0.42);

  vec2 warpedQ = q + vec2(w1 * 0.055 + w2 * 0.032, w2 * 0.024) * (0.7 + 0.6 * abs(q.x));
  float r2 = warpedQ.x * warpedQ.x + dy * dy;
  float rDist = sqrt(max(r2, 1e-6));

  // Completely soft, frameless organic dissipation (fades smoothly to 0 well before boundary — NO pill border!)
  float softField = exp(-pow(max(0.0, rDist - 0.58) * 1.95, 2.2)) * smoothstep(1.38, 0.78, rDist);
  float nz = sqrt(max(0.002, 1.0 - min(r2 * 0.82, 0.996)));
  float ang = atan(nz, warpedQ.x);

  // Face clarity protection so character's face & eyes always stay razor crisp inside the magic!
  vec2 faceD = vec2(q.x * 1.32, (ny - 0.44) * 1.72);
  float faceClear = 1.0 - 0.84 * exp(-dot(faceD, faceD) * 2.4);

  // 1) Thin-film pearlescent iridescence palette fused with the model's real extracted outfit/hair/skin colors
  float iridPhase = (1.0 - nz) * 1.05 + turb * 0.45 + uPointer.x * 0.18 + t * 0.09;
  vec3 irid = 0.5 + 0.5 * cos(6.28318 * (iridPhase + vec3(0.0, 0.30, 0.64)));
  vec3 colA = mix(uAccentA, mix(irid, uAccentWarm, 0.45), 0.25);
  vec3 colB = mix(uAccentB, mix(irid, vec3(0.92, 0.96, 1.0), 0.42), 0.28);
  vec3 pearl = mix(uAccentWarm, vec3(1.0, 0.99, 0.97), 0.55);

  // 2) 3 Silky Tapered Magical Spirit-Ribbons wrapping VISIBLY IN FRONT OF the character (pinch & flare organically!)
  float hWave1 = sin(ang + ny * 3.0 - t * 1.40 + sin(ny * 4.2 - t * 1.8) * 0.34);
  float hWave2 = sin(ang - ny * 2.5 + t * 1.15 + 2.15 + cos(ny * 3.6 + t * 1.5) * 0.30);
  float hWave3 = sin(ang * 2.0 + ny * 2.2 - t * 0.92 + 4.0 + w2 * 0.25);

  // Organic taper: ribbons pinch sharp and swell into dreamy silk trails instead of flat uniform tubes!
  float pinch1 = 0.55 + 0.45 * sin(ny * 3.5 - t * 1.7 + 0.5);
  float pinch2 = 0.55 + 0.45 * cos(ny * 4.0 + t * 1.4 - 0.8);
  float rib1 = exp(-pow(hWave1 * mix(9.5, 4.6, turb * pinch1), 2.0)) * (0.42 + 0.58 * turb) * pinch1;
  float rib2 = exp(-pow(hWave2 * mix(10.5, 5.2, turb2 * pinch2), 2.0)) * (0.42 + 0.58 * turb2) * pinch2;
  float rib3 = exp(-pow(hWave3 * 12.5, 2.0)) * turb * turb2 * 0.72;

  // Soft vertical end-taper so ribbons dissolve like spirit-smoke at top & bottom (never cut off!)
  float vFade1 = smoothstep(-0.94, -0.44, ny) * smoothstep(0.94, 0.34, ny);
  float vFade2 = smoothstep(-0.90, -0.36, ny) * smoothstep(0.90, 0.28, ny);
  float vFade3 = smoothstep(-0.84, -0.22, ny) * smoothstep(0.84, 0.24, ny);
  float wrapFade = smoothstep(1.12, 0.62, rDist) * faceClear;

  rib1 *= vFade1 * wrapFade;
  rib2 *= vFade2 * wrapFade;
  rib3 *= vFade3 * wrapFade;

  float filament1 = smoothstep(0.52, 0.94, rib1) * (0.5 + 0.5 * turb);
  float filament2 = smoothstep(0.56, 0.95, rib2) * (0.5 + 0.5 * turb2);

  // 3) Dreamy Frameless Aurora-Mist Flanks (NO rigid oval line — billowing soft optical caustics framing her sides!)
  float sideEnvelope = exp(-pow((rDist - 0.84) * 3.2, 2.0)) * (0.28 + 0.72 * turb * (0.6 + 0.4 * turb2));
  float mistLicks = exp(-pow((rDist - (0.80 + (turb - 0.5) * 0.22)) * 4.8, 2.0)) * smoothstep(0.32, 0.86, turb2);
  // Subtle whisper of curved prismatic optical sheen moving smoothly with the mouse cursor
  float shearX = q.x - uPointer.x * 0.24 + ny * 0.16 + (w1 * 0.06);
  float prismGlaze = exp(-pow((shearX + 0.54) * 4.5, 2.0)) * softField * smoothstep(-0.72, 0.0, ny) * smoothstep(0.84, 0.18, ny) * (0.045 + 0.055 * turb);
  float prismGlazeR = exp(-pow((shearX - 0.58) * 5.2, 2.0)) * softField * smoothstep(-0.66, 0.05, ny) * smoothstep(0.82, 0.22, ny) * (0.035 + 0.045 * turb2);

  // 4) Velvety Luminous Ankle Mist curling gently IN FRONT OF her levitating feet (dissolves to 0 well before early-out!)
  float footDist = (uv.y - uFeetY) / max(ry, 0.05);
  float ankleBand = exp(-pow((footDist + 0.015) * 5.2, 2.0)) * exp(-q.x * q.x * 2.1);
  float ankleWisp = 0.5 + 0.5 * sin(q.x * 5.4 - t * 1.45 + w2 * 1.2);
  float ankleBottomFade = smoothstep(1.36, 0.82, -q.y);
  float ankleMist = ankleBand * ankleBottomFade * (0.30 + 0.70 * ankleWisp) * 0.24;

  // 5) 7 Delicate Magical Micro-Stardust & Rising Prismatic Pollen Motes orbiting IN FRONT (varying sizes & bokeh!)
  float stardust = 0.0;
  float starCool = 0.0;
  for (int i = 0; i < 7; i++) {
    float fi = float(i);
    float orbAng = t * (0.48 + mod(fi, 3.0) * 0.16) * (mod(fi, 2.0) < 0.5 ? 1.0 : -0.85) + fi * 1.18;
    float zOrb = sin(orbAng);
    if (zOrb > 0.0) {
      float radOrb = 0.58 + 0.36 * fract(sin(fi * 17.3) * 437.5);
      float ex = cos(orbAng) * radOrb + sin(t * 0.9 + fi) * 0.04;
      float ey = fract(fi * 0.19 + t * (0.045 + mod(fi, 4.0) * 0.011)) * 1.72 - 0.88;
      vec2 ed = vec2(q.x - ex, (ny - ey) * aspectCap * 0.52);
      float d2 = dot(ed, ed);
      if (d2 < 0.22) {
        float tw = 0.40 + 0.60 * sin(t * (2.4 + fi * 0.45) + fi * 3.7);
        // Soft glowing orb core + tiny gentle star glint
        float core = exp(-d2 * mix(420.0, 160.0, zOrb));
        float halo = exp(-d2 * 45.0) * 0.22;
        float val = (core + halo) * zOrb * tw * smoothstep(0.95, 0.55, abs(ey)) * faceClear;
        if (mod(fi, 2.0) < 0.5) stardust += val;
        else starCool += val;
      }
    }
  }

  // 6) Ethereal Liquid-Prism Burst Wave on Talent Switch
  float waveY = -1.12 + (1.0 - uSwitchPulse) * 2.28 + w1 * 0.08;
  float switchWave = exp(-pow((ny - waveY) * 4.2, 2.0)) * uSwitchPulse * softField * (0.42 + 0.58 * turb);

  // Compose restrained, silky tinted magic veil (eliminates blinding white blowout / bling spots!)
  float boost = 1.0 + uAudioLevel * 0.28 + uSwitchPulse * 0.36;
  float sideT = clamp(0.5 + warpedQ.x * 0.55 + ny * 0.25, 0.0, 1.0);
  vec3 edgeTint = mix(colA, colB, sideT);

  vec3 col = vec3(0.0);
  col += edgeTint * (sideEnvelope * 0.16 + mistLicks * 0.19) * smoothstep(1.34, 0.86, rDist) * boost;
  col += mix(colA, uAccentWarm, 0.18) * prismGlaze * 0.65 + mix(colB, uAccentWarm, 0.18) * prismGlazeR * 0.65;
  col += colA * (rib1 * 0.40 + ankleMist * 0.55) * boost;
  col += colB * (rib2 * 0.36 + ankleMist * 0.30) * boost;
  col += mix(colA, colB, 0.5) * rib3 * 0.28 * boost;
  // Soft tinted filament crest instead of harsh blown-out white glare
  col += mix(edgeTint, pearl, 0.42) * (filament1 * 0.18 + filament2 * 0.14) * boost;
  col += mix(colA, pearl, 0.38) * stardust * 0.52;
  col += mix(colB, pearl, 0.38) * starCool * 0.50;
  col += mix(edgeTint, pearl, 0.32) * switchWave * 0.38;

  // Guaranteed zero-seam analytical boundary envelope across both axes & viewport bottom/top
  float boundFade =
    smoothstep(1.80, 1.18, abs(q.x)) *
    smoothstep(1.58, 0.96, abs(q.y)) *
    smoothstep(0.0, 0.05, uv.y) *
    smoothstep(1.0, 0.94, uv.y);
  col *= boundFade;

  float outA = clamp(max(max(col.r, col.g), col.b) * 0.78, 0.0, 0.62) * uAlpha;
  if (outA < 0.0025) {
    finalColor = vec4(0.0);
    return;
  }
  float dummy = texture(uTexture, vTextureCoord).a * 0.0;
  finalColor = vec4(col * uAlpha + dummy, outA);
}
`;

export function createEmptySlot(): V2ModelSlot {
  return {
    talentId: '',
    model: null,
    pakCleanup: null,
    fastCtrl: null,
    resolvedExpressions: [],
    expressionDefs: new Map(),
    expressionWeights: new Map(),
    activeExpSet: new Set(),
    lastToggledExpId: '',
    expRegionMap: new Map(),
    ensureExpRegion: null,
    applyOverridesNow: null,
    rawUpdateClean: null,
    neutralParams: null,
    origWidth: 2000,
    origHeight: 2800,
    baseScale: 0.25,
    headTopFrac: 0.04,
    feetBotFrac: 0.96,
    bodySpanFrac: 0.92,
    bodyCenterXFrac: 0.5,
    widthAspect: 0.72,
    isHeavyRig: false,
    accentA: '#9e2a2f',
    accentB: '#565b73',
    accentWarm: '#f3e7dc'
  };
}

export function isPortraitViewport(): boolean {
  return window.innerWidth <= 860 || window.innerHeight > window.innerWidth * 1.08;
}

const isTouchPrimary =
  typeof window !== 'undefined' &&
  (window.matchMedia?.('(pointer: coarse)').matches || navigator.maxTouchPoints > 0);
const isAppleMobile =
  typeof navigator !== 'undefined' &&
  (/iPad|iPhone|iPod/i.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));
const hwCores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 8 : 8;
const devMem = typeof navigator !== 'undefined' ? (navigator as Navigator & { deviceMemory?: number }).deviceMemory || 8 : 8;
export const isUltraLowEndMobile = !isAppleMobile && (hwCores <= 4 || devMem <= 4);
export const isLowPowerDevice = isTouchPrimary || isUltraLowEndMobile || isPortraitViewport();

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export class AtelierLive2DManager {
  public pixiApp: Application | null = null;
  public mainLayer: Container | null = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  public cubismPkg: any = null;
  public primarySlot: V2ModelSlot = createEmptySlot();
  public secondarySlot: V2ModelSlot = createEmptySlot();
  public canvas: HTMLCanvasElement;
  public loadToken = 0;

  private silhouetteFilter: Filter;
  private frontCapsuleFilter: Filter;
  private frontCapsuleSprite: Sprite | null = null;
  private dpr = 1;
  private texCache = new Map<string, Texture>();
  private pointerX = 0;
  private pointerY = 0;
  private smoothPtrX = 0;
  private smoothPtrY = 0;
  private ptrVelX = 0;
  private audioLevel = 0;
  private elapsed = 0;
  private cubismDtAccum = 0;
  private expZoomBlend = 0;
  private focusLX = 0;
  private focusLY = -220;
  private focusSpan = 320;
  private focusInit = false;
  private floatNorm = 0;
  private floatVel = 0;
  private stageWindPush = 0;
  private switchBounceClock = 10;
  private inHubStand = false;
  private reduceMotion = false;
  private slotEntryAlpha = 1;
  private slotSlidePx = 0;
  private slotHiddenForSwitch = false;
  private pendingSlideDir: -1 | 1 = 1;
  // LRU Live2D rig pool: previously visited models are hidden & paused (NOT destroyed!) for instant 0ms switches & zero overlap!
  private modelPool = new Map<string, V2ModelSlot>();
  private readonly maxPooledModels = isUltraLowEndMobile ? 2 : isLowPowerDevice ? 3 : 5;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.reduceMotion = typeof window !== 'undefined' && (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false);
    this.dpr = this.computeLive2dDpr();
    this.silhouetteFilter = Filter.from({
      gl: { vertex: defaultFilterVert, fragment: PREDEBUT_SILHOUETTE_FRAG },
      resolution: this.dpr,
      antialias: 'off',
      resources: {
        silUniforms: {
          uTime: { value: 0, type: 'f32' },
          uAccentA: { value: new Float32Array([0.41, 0.37, 0.71]), type: 'vec3<f32>' },
          uAccentB: { value: new Float32Array([0.68, 0.32, 0.45]), type: 'vec3<f32>' },
          uAccentWarm: { value: new Float32Array([0.88, 0.87, 0.89]), type: 'vec3<f32>' },
          uTexelSize: { value: new Float32Array([1 / 1920, 1 / 1080]), type: 'vec2<f32>' }
        }
      }
    });
    this.frontCapsuleFilter = Filter.from({
      gl: { vertex: defaultFilterVert, fragment: FRONT_CAPSULE_FRAG },
      resolution: this.dpr,
      antialias: 'off',
      resources: {
        frontUniforms: {
          uViewport: { value: new Float32Array([1920, 1080]), type: 'vec2<f32>' },
          uCapRect: { value: new Float32Array([0.5, 0.42, 0.14, 0.34]), type: 'vec4<f32>' },
          uFeetY: { value: 0.72, type: 'f32' },
          uTime: { value: 0, type: 'f32' },
          uAlpha: { value: 0, type: 'f32' },
          uSwitchPulse: { value: 0, type: 'f32' },
          uAudioLevel: { value: 0, type: 'f32' },
          uMotionScale: { value: this.reduceMotion ? 0.15 : 1.0, type: 'f32' },
          uPointer: { value: new Float32Array([0, 0]), type: 'vec2<f32>' },
          uAccentA: { value: new Float32Array([0.78, 0.22, 0.23]), type: 'vec3<f32>' },
          uAccentB: { value: new Float32Array([0.62, 0.64, 0.77]), type: 'vec3<f32>' },
          uAccentWarm: { value: new Float32Array([0.95, 0.90, 0.86]), type: 'vec3<f32>' }
        }
      }
    });
  }

  /** Playful damped buoyancy spring bounce whenever a new character enters the mid-air capsule */
  public triggerSwitchBounce(): void {
    this.switchBounceClock = 0;
  }

  /** Check whether a talent's Live2D rig is already parked warm in the in-memory pool */
  public hasPooledModel(talentId: string): boolean {
    if (!talentId) return false;
    if (this.primarySlot.model && this.primarySlot.talentId === talentId) return true;
    return this.modelPool.has(talentId);
  }

  /** Immediately clear/hide the outgoing model on switch (keeping it parked alive, NOT destroyed!) so two models NEVER overlap! */
  public beginModelSwitch(direction: -1 | 1 = 1): void {
    this.pendingSlideDir = direction;
    this.slotHiddenForSwitch = true;
    this.slotEntryAlpha = 0;
    this.slotSlidePx = this.reduceMotion ? 0 : direction * 68;
    if (this.primarySlot.model) {
      this.primarySlot.model.visible = false;
      this.primarySlot.model.alpha = 0;
    }
    if (this.secondarySlot.model) {
      this.secondarySlot.model.visible = false;
      this.secondarySlot.model.alpha = 0;
    }
    // Kick a soft directional wind gust as the incoming character slides into the stage
    if (!this.reduceMotion) {
      this.stageWindPush = clamp(-direction * 0.85, -1, 1);
    }
  }

  /** Reveal an already-loaded slot (e.g. Duo partner switch) with the same smooth directional slide-in & fade! */
  public revealActiveSlot(direction: -1 | 1 = 1): void {
    this.pendingSlideDir = direction;
    this.slotHiddenForSwitch = false;
    this.slotEntryAlpha = 0;
    this.slotSlidePx = this.reduceMotion ? 0 : direction * 68;
    if (!this.reduceMotion) {
      this.stageWindPush = clamp(-direction * 0.72, -1, 1);
    }
  }

  /** Park a live slot into the paused LRU pool instead of destroying its Cubism rig & WebGL textures */
  private parkSlotInPool(slot: V2ModelSlot): void {
    if (!slot.model || !slot.talentId) return;
    const id = slot.talentId;
    slot.model.visible = false;
    slot.model.alpha = 0;
    // Clone slot descriptor into pool & detach active pointer (leaving model on mainLayer hidden = zero GPU upload next time!)
    if (this.modelPool.has(id)) {
      const prev = this.modelPool.get(id)!;
      if (prev.model !== slot.model) this.destroySlot(prev);
      this.modelPool.delete(id);
    }
    const parked: V2ModelSlot = { ...slot };
    this.modelPool.set(id, parked);

    // Clear active slot shell without destroying the parked rig
    const empty = createEmptySlot();
    Object.assign(slot, empty);

    // Enforce bounded VRAM cache (desktop holds up to 5 rigs; mobile evicts oldest LRU safely)
    while (this.modelPool.size > this.maxPooledModels) {
      const oldestKey = this.modelPool.keys().next().value;
      if (!oldestKey) break;
      const victim = this.modelPool.get(oldestKey);
      this.modelPool.delete(oldestKey);
      if (victim) this.destroySlot(victim);
    }
  }

  public computeLive2dDpr(): number {
    const rawDpr = window.devicePixelRatio || 1;
    const w = Math.max(1, window.innerWidth);
    const portrait = isPortraitViewport();
    const compact = isLowPowerDevice || portrait;
    const mQual = SITE_CONFIG.mobile?.quality ?? 'auto';
    // Crisp high-definition Retina rendering on phones (highp shaders eliminate fp16 pixelation!)
    const portraitCapDpr =
      mQual === 'high' ? 2.0 : mQual === 'balanced' ? 1.55 : mQual === 'saver' ? 1.25 : isUltraLowEndMobile ? 1.45 : 1.75;
    const portraitCapW =
      mQual === 'high' ? 1120 : mQual === 'balanced' ? 900 : mQual === 'saver' ? 680 : isUltraLowEndMobile ? 840 : 1080;
    return Math.max(
      1.0,
      Math.min(rawDpr, portrait ? portraitCapDpr : compact ? 1.15 : 1.25, (portrait ? portraitCapW : compact ? 1440 : 1920) / w)
    );
  }

  public async init(): Promise<void> {
    this.pixiApp = new Application();
    this.dpr = this.computeLive2dDpr();
    const initP = this.pixiApp.init({
      canvas: this.canvas,
      resizeTo: window,
      preference: 'webgl',
      backgroundAlpha: 0,
      autoDensity: true,
      resolution: this.dpr,
      antialias: false,
      preserveDrawingBuffer: false
    });
    const cubismP = import('untitled-pixi-live2d-engine/cubism');
    const [, cubismPkg] = await Promise.all([initP, cubismP]);
    this.cubismPkg = cubismPkg;
    // Lock filter resolutions strictly to renderer.resolution so PixiJS v8 renders straight to screen without 1x FBO downgrade!
    const actualRes = this.pixiApp.renderer?.resolution || this.dpr;
    this.dpr = actualRes;
    this.silhouetteFilter.resolution = actualRes;
    this.frontCapsuleFilter.resolution = actualRes;
    registerLive2DPakMiddleware(cubismPkg);

    this.pixiApp.ticker.stop();
    Ticker.shared.stop();

    this.mainLayer = new Container();
    this.mainLayer.filters = [];
    this.mainLayer.filterArea = new Rectangle(0, 0, window.innerWidth, window.innerHeight);
    this.pixiApp.stage.addChild(this.mainLayer);

    // Foreground convex glass + crossing spirit-aura ribbons layer drawn directly OVER Live2D (same WebGL context!)
    // Leave filterArea unset so PixiJS v8 uses exact global sprite bounds without double-applying worldTransform!
    this.frontCapsuleSprite = new Sprite(Texture.WHITE);
    this.frontCapsuleSprite.width = window.innerWidth;
    this.frontCapsuleSprite.height = window.innerHeight;
    this.frontCapsuleSprite.visible = false;
    this.frontCapsuleSprite.filters = [this.frontCapsuleFilter];
    this.pixiApp.stage.addChild(this.frontCapsuleSprite);

    extensions.add(cubismPkg.Live2DPlugin);
    cubismPkg.configureCubismSDK({ memorySizeMB: isLowPowerDevice || isPortraitViewport() ? 84 : 192 });
  }

  public setPointer(ndcX: number, ndcY: number): void {
    this.pointerX = clamp(ndcX, -1, 1);
    this.pointerY = clamp(ndcY, -1, 1);
  }

  public setAudioLevel(level: number): void {
    this.audioLevel = clamp(level, 0, 1);
  }

  public resize(): void {
    if (!this.pixiApp?.renderer) return;
    this.dpr = this.computeLive2dDpr();
    this.pixiApp.renderer.resolution = this.dpr;
    this.silhouetteFilter.resolution = this.dpr;
    this.frontCapsuleFilter.resolution = this.dpr;
    this.pixiApp.renderer.resize(window.innerWidth, window.innerHeight);
    if (this.mainLayer) {
      this.mainLayer.filterArea = new Rectangle(0, 0, window.innerWidth, window.innerHeight);
    }
    if (this.frontCapsuleSprite) {
      this.frontCapsuleSprite.x = 0;
      this.frontCapsuleSprite.y = 0;
      this.frontCapsuleSprite.width = window.innerWidth;
      this.frontCapsuleSprite.height = window.innerHeight;
    }
    for (const pooled of this.modelPool.values()) {
      this.fitSlotScale(pooled);
    }
    this.fitSlotScale(this.primarySlot);
    this.fitSlotScale(this.secondarySlot);
  }

  public destroySlot(slot: V2ModelSlot): void {
    slot.fastCtrl?.dispose();
    slot.fastCtrl = null;
    if (slot.model) {
      this.mainLayer?.removeChild(slot.model);
      if (typeof slot.model.destroy === 'function') {
        try {
          slot.model.destroy();
        } catch {
          // Ignore teardown errors
        }
      }
      slot.model = null;
    }
    slot.pakCleanup?.();
    slot.pakCleanup = null;
    slot.talentId = '';
    slot.resolvedExpressions = [];
    slot.expressionDefs.clear();
    slot.expressionWeights.clear();
    slot.activeExpSet.clear();
    slot.expRegionMap.clear();
    slot.lastToggledExpId = '';
    slot.ensureExpRegion = null;
    slot.applyOverridesNow = null;
  }

  private measureSlotBounds(slot: V2ModelSlot): void {
    if (!slot.model) return;
    const internal = slot.model.internalModel;
    const cw = Math.max(300, internal?.originalWidth || 2000);
    const ch = Math.max(300, internal?.originalHeight || 2800);
    slot.origWidth = cw;
    slot.origHeight = ch;
    slot.headTopFrac = 0.04;
    slot.feetBotFrac = 0.96;
    slot.bodySpanFrac = 0.92;
    slot.bodyCenterXFrac = 0.5;
    slot.widthAspect = clamp(cw / ch, 0.45, 1.35);

    try {
      const core = internal?.coreModel;
      const raw = (typeof core?.getModel === 'function' ? core.getModel() : core?._model) as RawCubismModel | undefined;
      const ci = raw?.canvasinfo;
      const drawables = raw?.drawables;
      const cWidth = ci?.CanvasWidth ?? ci?.canvasWidth ?? cw;
      const cHeight = ci?.CanvasHeight ?? ci?.canvasHeight ?? ch;
      const ppu = ci?.PixelsPerUnit ?? ci?.pixelsPerUnit ?? Math.max(cWidth, cHeight) * 0.5;
      if (drawables && drawables.count > 0 && cWidth > 0 && cHeight > 0 && ppu > 0) {
        let minX = 2.0, maxX = -2.0, minY = 2.0, maxY = -2.0;
        for (let i = 0; i < drawables.count; i++) {
          if ((drawables.opacities[i] ?? 0) < 0.05) continue;
          const vc = drawables.vertexCounts[i] || 0;
          const verts = drawables.vertexPositions[i];
          if (!verts || vc <= 0) continue;
          let dMinX = 4, dMaxX = -4, dMinY = 4, dMaxY = -4;
          for (let v = 0; v < vc * 2; v += 2) {
            const xf = 0.5 + (verts[v] * ppu) / cWidth;
            const yf = 0.5 - (verts[v + 1] * ppu) / cHeight;
            if (xf < dMinX) dMinX = xf;
            if (xf > dMaxX) dMaxX = xf;
            if (yf < dMinY) dMinY = yf;
            if (yf > dMaxY) dMaxY = yf;
          }
          if (dMaxX - dMinX > 0.94 && dMaxY - dMinY > 0.94) continue;
          if (dMinX < minX) minX = dMinX;
          if (dMaxX > maxX) maxX = dMaxX;
          if (dMinY < minY) minY = dMinY;
          if (dMaxY > maxY) maxY = dMaxY;
        }
        if (maxY > minY + 0.08 && maxX > minX + 0.05) {
          slot.headTopFrac = clamp(minY, -0.75, 1.45);
          slot.feetBotFrac = clamp(maxY, slot.headTopFrac + 0.1, 2.25);
          slot.bodySpanFrac = clamp(slot.feetBotFrac - slot.headTopFrac, 0.14, 1.4);
          slot.bodyCenterXFrac = clamp((minX + maxX) * 0.5, -0.25, 1.25);
          const spanW = Math.max(0.1, (maxX - minX) * cWidth);
          const spanH = Math.max(0.1, slot.bodySpanFrac * cHeight);
          slot.widthAspect = clamp(spanW / spanH, 0.4, 1.75);
        }
      }
    } catch {
      // Keep clean default bounds
    }
  }

  public fitSlotScale(slot: V2ModelSlot): void {
    if (!slot.model) return;
    slot.model.scale.set(1);
    const mh = slot.model.internalModel?.originalHeight || slot.model.height || 2800;
    slot.origHeight = Math.max(300, mh);
    const rawBoost = 0.88 / clamp(slot.bodySpanFrac, 0.2, 1.12);
    const canvasAspect = slot.origWidth / Math.max(1, slot.origHeight);
    const halfBodyCap = canvasAspect > 0.82 ? clamp(0.74 / canvasAspect, 0.62, 0.94) : 1.0;
    const wideCap = slot.widthAspect > 0.96 ? Math.max(0.64, 0.96 / slot.widthAspect) : 1.0;
    const normBoost = clamp(rawBoost * halfBodyCap * wideCap, 0.58, 2.35);
    slot.baseScale = (window.innerHeight / slot.origHeight) * normBoost;
  }

  public getSlotModelX(slot: V2ModelSlot, targetScreenX: number, scalePx: number): number {
    return targetScreenX - (slot.bodyCenterXFrac - 0.5) * (slot.origWidth * scalePx);
  }

  public getSlotModelYForHead(slot: V2ModelSlot, targetHeadScreenY: number, scalePx: number): number {
    return targetHeadScreenY - (slot.headTopFrac - 0.20) * (slot.origHeight * scalePx);
  }

  public async loadSlot(slot: V2ModelSlot, talent: TalentProfile, token: number, revealOnLoad = true): Promise<boolean> {
    if (!this.pixiApp || !this.cubismPkg) return false;

    const activateCommitted = () => {
      if (revealOnLoad) {
        this.slotHiddenForSwitch = false;
        this.slotEntryAlpha = 0.0;
        this.slotSlidePx = this.reduceMotion ? 0 : this.pendingSlideDir * 68;
      }
    };

    // Fast path 1: already active in this slot
    if (slot.model && slot.talentId === talent.id) {
      this.fitSlotScale(slot);
      activateCommitted();
      return true;
    }

    // Fast path 2: wake already-loaded rig straight from the paused LRU pool (0ms instant switch, zero re-download!)
    if (slot === this.primarySlot && this.modelPool.has(talent.id)) {
      const pooled = this.modelPool.get(talent.id)!;
      this.modelPool.delete(talent.id);
      if (slot.model && slot.talentId) {
        this.parkSlotInPool(slot);
      }
      Object.assign(slot, pooled);
      this.resetExpressions(slot, true);
      this.fitSlotScale(slot);
      // Warm 3 short steps so eyes/wind pick up smoothly from current elapsed clock
      if (slot.model) {
        slot.model.visible = true;
        for (let w = 0; w < 3; w++) {
          try {
            slot.model.update(16.6);
          } catch {
            break;
          }
        }
        slot.model.alpha = 0;
      }
      activateCommitted();
      return true;
    }

    // Park the outgoing primary model hidden & paused BEFORE cold network download so it NEVER lingers or overlaps!
    if (slot === this.primarySlot && slot.model && slot.talentId) {
      this.parkSlotInPool(slot);
    }

    // Build inside an isolated staging slot so the active rendered slot NEVER exposes an un-hooked,
    // un-scaled frame-0 T-pose (eliminates the 1-frame static/PNG flash completely!)
    const staged = createEmptySlot();
    const disposeStaged = () => {
      staged.fastCtrl?.dispose();
      staged.fastCtrl = null;
      if (staged.model && typeof staged.model.destroy === 'function') {
        try {
          staged.model.destroy();
        } catch {
          // Ignore teardown errors
        }
      }
      staged.model = null;
      staged.pakCleanup?.();
      staged.pakCleanup = null;
    };

    const portrait = isPortraitViewport();
    const useCompactPak = portrait || isLowPowerDevice || isUltraLowEndMobile;
    const rawPak =
      (useCompactPak && talent.mobilePakUrl) ||
      talent.pakUrl ||
      (/\.pak($|\?)/i.test(talent.modelUrl) ? talent.modelUrl : '');
    const selectedPakUrl = rawPak ? encodeAssetPath(rawPak) : '';
    const safeUrl = selectedPakUrl || encodeAssetPath(talent.modelUrl);
    const baseDir = safeUrl.slice(0, safeUrl.lastIndexOf('/') + 1);
    const overrideMap = new Map(talent.expressions.map((e) => [e.id.toLowerCase(), e]));

    let expList: ResolvedExpression[] = talent.expressions
      .filter((e) => e.category !== 'hidden')
      .map((e, i) => ({
        id: e.id,
        label: e.label ? e.label.toUpperCase() : resolveCleanExpressionLabel(e.id, talent.expressions, i),
        fileUrl: e.file || `expressions/${e.id}.exp3.json`,
        category: e.category
      }));

    let mountedPak: Awaited<ReturnType<typeof mountPakForSlot>> | null = null;
    if (selectedPakUrl) {
      mountedPak = await mountPakForSlot(selectedPakUrl, this.cubismPkg);
      if (token !== this.loadToken) {
        mountedPak.cleanup();
        return false;
      }
      const mExps = mountedPak.model3Json?.FileReferences?.Expressions;
      if (Array.isArray(mExps) && mExps.length > 0) {
        expList = mExps
          .map((e, i) => {
            const cleanId = (e.Name || `expr_${i}`).replace(/\.exp3\.json$/i, '');
            const ov = overrideMap.get(cleanId.toLowerCase());
            return {
              id: cleanId,
              label: ov?.label ? ov.label.toUpperCase() : resolveCleanExpressionLabel(cleanId, talent.expressions, i),
              fileUrl: e.File || `expressions/${cleanId}.exp3.json`,
              category: ov?.category
            };
          })
          .filter((e) => e.category !== 'hidden');
      }
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const model: any = await this.cubismPkg.Live2DModel.from(mountedPak ? mountedPak.settings : safeUrl, {
      autoUpdate: false,
      autoFocus: false,
      autoHitTest: false,
      useHighPrecisionMask: false,
      textureOptions: { lod: 'single-auto' }
    });
    if (token !== this.loadToken) {
      if (typeof model?.destroy === 'function') model.destroy();
      mountedPak?.cleanup();
      return false;
    }

    // Configure clipping masks + anisotropy + zero-loss batched highp WebGL2 renderer (Adreno + iOS Safari Metal!)
    if (model.internalModel?.renderer) {
      const mQual = SITE_CONFIG.mobile?.quality ?? 'auto';
      const maskSize = !portrait
        ? 1024
        : mQual === 'saver'
        ? 512
        : mQual === 'balanced'
        ? 768
        : mQual === 'high'
        ? 1024
        : isUltraLowEndMobile
        ? 768
        : 1024;
      try {
        model.internalModel.renderer.setClippingMaskBufferSize?.(maskSize);
        model.internalModel.renderer.setAnisotropy?.(4);
      } catch {
        // Ignore if unsupported
      }
    }
    staged.fastCtrl = attachFastCubismRenderer(model);

    // Enable hardware WebGL mipmaps + trilinear filtering + 4x anisotropy for razor-sharp lineart
    if (Array.isArray(model.textures)) {
      for (const tex of model.textures as Array<Texture | undefined>) {
        const src = tex?.source;
        if (!src) continue;
        src.autoGenerateMipmaps = true;
        if (src.style) {
          src.style.scaleMode = 'linear';
          src.style.mipmapFilter = 'linear';
          src.style.maxAnisotropy = 4;
        }
        if (typeof src.updateMipmaps === 'function') src.updateMipmaps();
        src.update();
      }
    }

    // Fallback runtime mobile texture cap (pre-baked _m.pak already ships 1536-2048px WebP)
    if ((portrait || isLowPowerDevice) && Array.isArray(model.textures)) {
      const maxMobileTex = isUltraLowEndMobile ? 1536 : 2048;
      for (let ti = 0; ti < model.textures.length; ti++) {
        const origTex = model.textures[ti] as Texture | undefined;
        const src = origTex?.source;
        const pw = src?.pixelWidth ?? 0;
        const ph = src?.pixelHeight ?? 0;
        const maxDim = Math.max(pw, ph);
        if (!origTex || !src || maxDim <= maxMobileTex || !src.resource) continue;
        const texKey = `${talent.id}:v2:${ti}`;
        const cached = this.texCache.get(texKey);
        if (cached && !cached.destroyed) {
          model.textures[ti] = cached;
          continue;
        }
        const ratio = maxMobileTex / maxDim;
        const tw = Math.max(64, Math.round(pw * ratio));
        const th = Math.max(64, Math.round(ph * ratio));
        try {
          let capped: Texture | null = null;
          if (typeof createImageBitmap === 'function') {
            const bmp = await createImageBitmap(src.resource as ImageBitmapSource, {
              resizeWidth: tw,
              resizeHeight: th,
              resizeQuality: 'high'
            });
            capped = new Texture({
              label: texKey,
              source: new ImageSource({
                resource: bmp,
                alphaMode: src.alphaMode,
                scaleMode: 'linear',
                autoGenerateMipmaps: true
              })
            });
          } else {
            const c = document.createElement('canvas');
            c.width = tw;
            c.height = th;
            const ctx2 = c.getContext('2d');
            if (ctx2) {
              ctx2.drawImage(src.resource as CanvasImageSource, 0, 0, pw, ph, 0, 0, tw, th);
              capped = new Texture({
                label: texKey,
                source: new CanvasSource({
                  resource: c,
                  width: tw,
                  height: th,
                  resolution: 1,
                  alphaMode: src.alphaMode,
                  scaleMode: 'linear',
                  autoGenerateMipmaps: true
                })
              });
            }
          }
          if (capped) {
            this.texCache.set(texKey, capped);
            model.textures[ti] = capped;
            if (!mountedPak && (texKey.startsWith('/') || texKey.startsWith('http'))) {
              void Assets.unload(texKey).catch(() => undefined);
            }
          }
        } catch {
          // Keep original texture
        }
      }
    }

    staged.talentId = talent.id;
    staged.model = model;
    staged.pakCleanup = mountedPak ? mountedPak.cleanup : null;
    staged.resolvedExpressions = expList;
    staged.accentA = talent.accentA || '#c8373b';
    staged.accentB = talent.accentB || '#9fa4c4';
    staged.accentWarm = '#f3e7dc';

    if (token !== this.loadToken) {
      disposeStaged();
      return false;
    }

    model.visible = false;
    model.alpha = 0;
    model.anchor.set(0.5, 0.20);
    model.filters = [];

    // Extract authentic dynamic colors from the loaded model's actual texture atlas (clothes + hair + skin!)
    const primaryTexUrl = mountedPak?.primaryTexBlobUrl || (talent.iconUrl ? encodeAssetPath(talent.iconUrl) : '');
    if (primaryTexUrl) {
      const pal = await extractDynamicModelPalette(primaryTexUrl, staged.accentA, staged.accentB);
      if (token !== this.loadToken) {
        disposeStaged();
        return false;
      }
      staged.accentA = pal.accentA;
      staged.accentB = pal.accentB;
      staged.accentWarm = pal.accentWarm;
    }

    try {
      void model.motion('Idle', 0);
    } catch {
      // Procedural idle handles sway & blink
    }

    const internal = model.internalModel;
    const core = internal?.coreModel;
    const raw = (typeof core?.getModel === 'function' ? core.getModel() : core?._model) as RawCubismModel | undefined;

    if (raw?.drawables) {
      let totalVerts = 0;
      for (let i = 0; i < raw.drawables.count; i++) totalVerts += raw.drawables.vertexCounts[i] || 0;
      staged.isHeavyRig = totalVerts > 42000;
    }

    if (raw?.parameters) {
      const pIds = Array.from(raw.parameters.ids, String);
      await Promise.all(
        expList.map(async (exp) => {
          staged.expressionWeights.set(exp.id, 0);
          try {
            let ej: { Parameters?: Array<{ Id: string; Value: number; Blend?: string }> } | null = null;
            if (mountedPak) {
              ej = mountedPak.readJson(exp.fileUrl);
            } else {
              const p =
                exp.fileUrl.startsWith('http') || exp.fileUrl.startsWith('/')
                  ? encodeAssetPath(exp.fileUrl)
                  : `${baseDir}${encodeAssetPath(exp.fileUrl)}`;
              const r = await fetch(p);
              if (r.ok) ej = await r.json();
            }
            if (!ej) return;
            const defs: ParsedExpParam[] = [];
            for (const prm of ej.Parameters ?? []) {
              const idx = pIds.indexOf(prm.Id);
              if (idx >= 0) defs.push({ idx, value: prm.Value, blend: prm.Blend ?? 'Add' });
            }
            staged.expressionDefs.set(exp.id, defs);
          } catch {
            // Skip missing expression file
          }
        })
      );
    }

    mountedPak?.releaseHeavyBuffers();
    if (token !== this.loadToken) {
      disposeStaged();
      return false;
    }

    this.hookModelParameters(staged, talent.initParams ?? {});
    this.measureSlotBounds(staged);
    this.fitSlotScale(staged);
    this.setupExpressionRegionProbe(staged);

    // Pre-warm Cubism hair/cloth physics + wind breeze headless so frame 1 enters ALREADY alive (zero stiff pop-in!)
    model.visible = true;
    for (let w = 0; w < 10; w++) {
      try {
        model.update(16.6);
      } catch {
        break;
      }
    }
    model.visible = false;

    if (token !== this.loadToken) {
      disposeStaged();
      return false;
    }

    // Atomic swap: park any residual slot (never destroy visited primary models on desktop!) and slide the warmed rig in!
    if (slot === this.primarySlot && slot.model && slot.talentId) {
      this.parkSlotInPool(slot);
    } else {
      this.destroySlot(slot);
    }
    Object.assign(slot, staged);
    (this.mainLayer ?? this.pixiApp.stage).addChild(model);
    if (revealOnLoad) {
      this.slotHiddenForSwitch = false;
      this.slotEntryAlpha = 0.0;
      this.slotSlidePx = this.reduceMotion ? 0 : this.pendingSlideDir * 68;
    }
    return true;
  }

  private hookModelParameters(slot: V2ModelSlot, initParams: Record<string, number>): void {
    const internal = slot.model?.internalModel;
    const core = internal?.coreModel;
    const raw = (typeof core?.getModel === 'function' ? core.getModel() : core?._model) as RawCubismModel | undefined;
    if (!raw?.parameters) return;

    const pIds = Array.from(raw.parameters.ids, String);
    const findP = (names: string[]) => {
      for (const n of names) {
        const i = pIds.indexOf(n);
        if (i >= 0) return i;
      }
      return -1;
    };

    const idxAngleX = findP(['ParamAngleX', 'PARAM_ANGLE_X']);
    const idxAngleY = findP(['ParamAngleY', 'PARAM_ANGLE_Y']);
    const idxAngleZ = findP(['ParamAngleZ', 'PARAM_ANGLE_Z']);
    const idxBodyX = findP(['ParamBodyAngleX', 'PARAM_BODY_ANGLE_X']);
    const idxEyeX = findP(['ParamEyeBallX', 'PARAM_EYE_BALL_X']);
    const idxEyeY = findP(['ParamEyeBallY', 'PARAM_EYE_BALL_Y']);
    const idxBreath = findP(['ParamBreath', 'PARAM_BREATH']);
    const idxMouth = findP(['ParamMouthOpenY', 'PARAM_MOUTH_OPEN_Y']);
    const idxEyeL = findP(['ParamEyeLOpen', 'PARAM_EYE_L_OPEN']);
    const idxEyeR = findP(['ParamEyeROpen', 'PARAM_EYE_R_OPEN']);

    const initOverrides: Array<{ idx: number; val: number }> = [];
    for (const [k, v] of Object.entries(initParams)) {
      const idx = pIds.indexOf(k);
      if (idx >= 0) initOverrides.push({ idx, val: v });
    }

    const origRawUpdate = raw.update.bind(raw);
    const vals = raw.parameters.values;
    const mins = raw.parameters.minimumValues;
    const maxs = raw.parameters.maximumValues;
    const defs = raw.parameters.defaultValues;

    // Build exact neutral baseline snapshot & unique expression-touched parameter list so additive/multiplicative
    // toggles NEVER accumulate across frames or stay stuck breaking the rig when untoggled or scrolled away!
    const neutral = new Float32Array(defs);
    for (const ov of initOverrides) {
      neutral[ov.idx] = clamp(ov.val, mins[ov.idx], maxs[ov.idx]);
    }
    const expParamSet = new Set<number>();
    for (const pList of slot.expressionDefs.values()) {
      for (const p of pList) {
        if (p.idx >= 0 && p.idx < vals.length) expParamSet.add(p.idx);
      }
    }
    const expBaselines: Array<{ idx: number; val: number }> = [];
    for (const idx of expParamSet) {
      expBaselines.push({ idx, val: neutral[idx] });
    }
    slot.rawUpdateClean = origRawUpdate;
    slot.neutralParams = neutral;

    const applyOverrides = () => {
      // Restore all expression-controlled parameters cleanly to their neutral default before re-blending active weights!
      for (const eb of expBaselines) vals[eb.idx] = eb.val;
      for (const ov of initOverrides) vals[ov.idx] = clamp(ov.val, mins[ov.idx], maxs[ov.idx]);

      const t = this.elapsed;
      const px = this.smoothPtrX;
      const py = this.smoothPtrY;
      // Continuous soft studio wind breeze (matches v1.0 alive hair/cloth feel across brief & profile!)
      const breezeA = Math.sin(t * 0.82) * 0.58 + Math.sin(t * 1.95 + 0.7) * 0.28 + Math.sin(t * 0.37) * 0.14;
      const breezeB = Math.cos(t * 0.68 + 0.5) * 0.65 + Math.sin(t * 1.55) * 0.35;
      const windGust = this.reduceMotion ? 0 : (this.inHubStand ? 0.52 : 0.34) * breezeA + this.stageWindPush * 0.65;
      const windLift = this.reduceMotion ? 0 : (this.inHubStand ? 0.18 : 0.10) * breezeB + this.floatVel * 0.12;

      // Drive real CubismPhysics._options.wind in-place (zero GC allocation!) so hair, sleeves, ribbons & skirts gently billow!
      const phys = internal?.physics as { _options?: { wind?: { x: number; y: number } } } | undefined;
      if (phys?._options?.wind) {
        phys._options.wind.x = windGust;
        phys._options.wind.y = windLift;
      }

      const bobY = this.inHubStand && !this.reduceMotion ? this.floatVel * 2.8 + this.stageWindPush * 4.5 : this.stageWindPush * 4.5;
      const bobZ = !this.reduceMotion
        ? (this.inHubStand ? Math.sin(t * 1.12 + 0.6) * 2.6 + breezeA * 1.8 : breezeA * 1.2) + this.ptrVelX * 3.6 + this.stageWindPush * 2.2
        : 0;

      if (idxAngleX >= 0) vals[idxAngleX] = clamp(px * 22 + Math.sin(t * 1.05) * 3.8 + breezeA * 1.6, mins[idxAngleX], maxs[idxAngleX]);
      if (idxAngleY >= 0) vals[idxAngleY] = clamp(py * 16 + Math.cos(t * 0.88) * 2.8 + bobY, mins[idxAngleY], maxs[idxAngleY]);
      if (idxAngleZ >= 0) vals[idxAngleZ] = clamp(-px * 6 + Math.sin(t * 0.74) * 2.2 + bobZ, mins[idxAngleZ], maxs[idxAngleZ]);
      if (idxBodyX >= 0) vals[idxBodyX] = clamp(px * 6 + Math.sin(t * 1.05 - 0.4) * 2.1 + breezeA * 1.1, mins[idxBodyX], maxs[idxBodyX]);
      if (idxEyeX >= 0) vals[idxEyeX] = clamp(px * 0.85, mins[idxEyeX], maxs[idxEyeX]);
      if (idxEyeY >= 0) vals[idxEyeY] = clamp(py * 0.72, mins[idxEyeY], maxs[idxEyeY]);
      if (idxBreath >= 0) vals[idxBreath] = 0.5 + 0.5 * Math.sin(t * 1.85);

      // Natural intermittent eye blink
      const blinkCycle = t % 4.6;
      let blinkOpen = 1.0;
      if (blinkCycle > 4.42) {
        const bp = (blinkCycle - 4.42) / 0.18;
        blinkOpen = Math.abs(Math.cos(bp * Math.PI));
      }
      if (idxEyeL >= 0) vals[idxEyeL] = Math.min(vals[idxEyeL], blinkOpen);
      if (idxEyeR >= 0) vals[idxEyeR] = Math.min(vals[idxEyeR], blinkOpen);

      if (idxMouth >= 0 && this.audioLevel > 0.01) {
        vals[idxMouth] = clamp(Math.max(vals[idxMouth], this.audioLevel * 0.95), mins[idxMouth], maxs[idxMouth]);
      }

      // Apply smooth expression weights
      for (const [expId, w] of slot.expressionWeights.entries()) {
        if (w <= 0.002) continue;
        const pList = slot.expressionDefs.get(expId);
        if (!pList) continue;
        for (const p of pList) {
          const cur = vals[p.idx];
          if (p.blend === 'Multiply') {
            vals[p.idx] = clamp(cur * lerp(1, p.value, w), mins[p.idx], maxs[p.idx]);
          } else if (p.blend === 'Overwrite') {
            vals[p.idx] = clamp(lerp(cur, p.value, w), mins[p.idx], maxs[p.idx]);
          } else {
            vals[p.idx] = clamp(cur + (p.value - defs[p.idx]) * w, mins[p.idx], maxs[p.idx]);
          }
        }
      }
    };

    let updatedInRaw = false;
    raw.update = () => {
      updatedInRaw = true;
      applyOverrides();
      origRawUpdate();
      slot.fastCtrl?.markPoseDirty();
    };

    if (internal && typeof internal.update === 'function') {
      const origInternalUpdate = internal.update.bind(internal);
      internal.update = (dtMs: number, nowMs: number) => {
        if (!slot.model?.visible) return;
        updatedInRaw = false;
        origInternalUpdate(dtMs, nowMs);
        if (!updatedInRaw) {
          applyOverrides();
          origRawUpdate();
          slot.fastCtrl?.markPoseDirty();
        }
      };
    }

    slot.applyOverridesNow = () => {
      applyOverrides();
      origRawUpdate();
      slot.fastCtrl?.markPoseDirty();
    };
    slot.applyOverridesNow();
  }

  private setupExpressionRegionProbe(slot: V2ModelSlot): void {
    const internal = slot.model?.internalModel;
    const core = internal?.coreModel;
    const raw = (typeof core?.getModel === 'function' ? core.getModel() : core?._model) as RawCubismModel | undefined;
    if (!raw?.drawables || !raw?.parameters) return;

    slot.ensureExpRegion = (expId: string): ExpRegion | undefined => {
      const cached = slot.expRegionMap.get(expId);
      if (cached) return cached;
      const defs = slot.expressionDefs.get(expId);
      if (!defs || defs.length === 0 || !raw.drawables) return undefined;

      const cw = slot.origWidth;
      const ch = slot.origHeight;
      const ci = raw.canvasinfo;
      const cWidth = ci?.CanvasWidth ?? ci?.canvasWidth ?? cw;
      const cHeight = ci?.CanvasHeight ?? ci?.canvasHeight ?? ch;
      const ppu = ci?.PixelsPerUnit ?? ci?.pixelsPerUnit ?? Math.max(cWidth, cHeight) * 0.5;
      const origXFrac = (ci?.CanvasOriginX ?? ci?.canvasOriginX ?? cWidth * 0.5) / Math.max(1, cWidth);
      const origYFrac = (ci?.CanvasOriginY ?? ci?.canvasOriginY ?? cHeight * 0.5) / Math.max(1, cHeight);
      const vals = raw.parameters.values;
      const mins = raw.parameters.minimumValues;
      const maxs = raw.parameters.maximumValues;
      const paramDefs = raw.parameters.defaultValues;
      const cleanUpdate = slot.rawUpdateClean ?? raw.update.bind(raw);
      const savedParams = new Float32Array(vals);

      // Probe strictly from exact neutral base pose (ZERO blink, head-angle, or prior expression contamination!)
      if (slot.neutralParams && slot.neutralParams.length === vals.length) {
        vals.set(slot.neutralParams);
      } else {
        vals.set(paramDefs);
      }
      cleanUpdate();

      const dCount = raw.drawables.count;
      const baseOp = new Float32Array(raw.drawables.opacities);
      // Snapshot neutral vertex coords so BOTH appearing meshes AND disappearing/deforming meshes measure accurately!
      const baseVerts: Array<Float32Array | null> = new Array(dCount);
      for (let i = 0; i < dCount; i++) {
        const vc = raw.drawables.vertexCounts[i] || 0;
        const vp = raw.drawables.vertexPositions[i];
        baseVerts[i] = vp && vc > 0 ? new Float32Array(vp.subarray(0, vc * 2)) : null;
      }

      // Apply target expression alone onto neutral baseline
      for (const p of defs) {
        const cur = vals[p.idx];
        if (p.blend === 'Multiply') vals[p.idx] = clamp(cur * p.value, mins[p.idx], maxs[p.idx]);
        else if (p.blend === 'Overwrite') vals[p.idx] = clamp(p.value, mins[p.idx], maxs[p.idx]);
        else vals[p.idx] = clamp(cur + (p.value - paramDefs[p.idx]), mins[p.idx], maxs[p.idx]);
      }
      cleanUpdate();

      const toLocalX = (vx: number) => (origXFrac + (vx * ppu) / cWidth - 0.5) * cw;
      const toLocalY = (vy: number) => (origYFrac - (vy * ppu) / cHeight - 0.20) * ch;
      const bodyW = Math.max(cw * 0.18, slot.widthAspect * slot.bodySpanFrac * ch);
      const bodyH = Math.max(ch * 0.18, slot.bodySpanFrac * ch);
      const moveThresh = Math.max(1.8, cHeight * 0.00085);

      const opX: number[] = [];
      const opY: number[] = [];
      const defX: number[] = [];
      const defY: number[] = [];
      const overlayX: number[] = [];
      const overlayY: number[] = [];

      for (let i = 0; i < dCount; i++) {
        const bOp = baseOp[i] ?? 0;
        const nOp = raw.drawables.opacities[i] ?? 0;
        const dOp = Math.abs(nOp - bOp);
        const vc = raw.drawables.vertexCounts[i] || 0;
        const nv = raw.drawables.vertexPositions[i];
        const bv = baseVerts[i];
        if (!nv || !bv || vc < 3) continue;

        if (dOp > 0.08) {
          // For disappearing meshes (e.g. hiding HAT/ROBE/TALISMAN), use neutral visible vertices so collapsed hidden rigs never pull focus to (0,0)!
          const src = nOp >= bOp ? nv : bv;
          let dMinX = 1e9, dMaxX = -1e9, dMinY = 1e9, dMaxY = -1e9;
          for (let v = 0; v < vc * 2; v += 2) {
            const lx = toLocalX(src[v]);
            const ly = toLocalY(src[v + 1]);
            if (lx < dMinX) dMinX = lx;
            if (lx > dMaxX) dMaxX = lx;
            if (ly < dMinY) dMinY = ly;
            if (ly > dMaxY) dMaxY = ly;
          }
          const spanX = dMaxX - dMinX;
          const spanY = dMaxY - dMinY;
          if (spanX < 1.5 && spanY < 1.5) continue;
          // Exclude giant full-canvas/full-body darken vignettes from hijacking tight face/prop zoom!
          const isGiantOverlay = spanX > bodyW * 0.88 && spanY > bodyH * 0.72;
          const step = Math.max(1, Math.floor(vc / 28)) * 2;
          const tx = isGiantOverlay ? overlayX : opX;
          const ty = isGiantOverlay ? overlayY : opY;
          for (let v = 0; v < vc * 2; v += step) {
            tx.push(toLocalX(src[v]));
            ty.push(toLocalY(src[v + 1]));
          }
        } else if (Math.max(bOp, nOp) > 0.12) {
          // Detect visible vertex-deformation expressions (ANGRY brows, SAD eyes, PLEADING mouth, SHY tilt!)
          const step = Math.max(1, Math.floor(vc / 32)) * 2;
          for (let v = 0; v < vc * 2; v += step) {
            const dx = (nv[v] - bv[v]) * ppu;
            const dy = (nv[v + 1] - bv[v + 1]) * ppu;
            if (Math.hypot(dx, dy) > moveThresh) {
              defX.push(toLocalX(nv[v]));
              defY.push(toLocalY(nv[v + 1]));
            }
          }
        }
      }

      vals.set(savedParams);
      cleanUpdate();
      slot.fastCtrl?.markPoseDirty();

      const buildTrimmed = (xs: number[], ys: number[]): ExpRegion | null => {
        if (xs.length < 2) return null;
        xs.sort((a, b) => a - b);
        ys.sort((a, b) => a - b);
        const trim = xs.length >= 24 ? Math.floor(xs.length * 0.04) : 0;
        const loX = xs[trim];
        const hiX = xs[xs.length - 1 - trim];
        const loY = ys[trim];
        const hiY = ys[ys.length - 1 - trim];
        const sxSpan = Math.max(1, hiX - loX);
        const sySpan = Math.max(1, hiY - loY);
        const rawSpan = Math.max(sxSpan * 0.92, sySpan * 1.08);
        return {
          cxLocal: clamp((loX + hiX) * 0.5, -cw * 0.42, cw * 0.42),
          cyLocal: clamp((loY + hiY) * 0.5, -ch * 0.55, ch * 0.72),
          spanLocal: clamp(rawSpan * 1.28, bodyH * 0.115, bodyH * 0.85)
        };
      };

      const headYLocal = (slot.headTopFrac + slot.bodySpanFrac * 0.155 - 0.20) * ch;
      const picked =
        buildTrimmed(opX, opY) ??
        buildTrimmed(defX, defY) ??
        buildTrimmed(overlayX, overlayY) ?? {
          cxLocal: (slot.bodyCenterXFrac - 0.5) * cw,
          cyLocal: headYLocal,
          spanLocal: bodyH * 0.21
        };
      slot.expRegionMap.set(expId, picked);
      return picked;
    };
  }

  public resetExpressions(slot: V2ModelSlot, immediate = false): void {
    slot.activeExpSet.clear();
    slot.lastToggledExpId = '';
    if (immediate) {
      for (const exp of slot.resolvedExpressions) {
        slot.expressionWeights.set(exp.id, 0);
      }
      if (slot === this.primarySlot || slot === this.secondarySlot) {
        this.expZoomBlend = 0;
        this.focusInit = false;
      }
      if (slot.model) {
        try {
          slot.applyOverridesNow?.();
        } catch {
          // Ignore disposed slot
        }
      }
    }
  }

  public resetAllExpressions(immediate = false): void {
    this.resetExpressions(this.primarySlot, immediate);
    this.resetExpressions(this.secondarySlot, immediate);
  }

  public toggleExpression(slot: V2ModelSlot, expId: string): boolean {
    if (slot.activeExpSet.has(expId)) {
      slot.activeExpSet.delete(expId);
      if (slot.lastToggledExpId === expId) {
        let next = '';
        for (const id of slot.activeExpSet) next = id;
        slot.lastToggledExpId = next;
      }
      return false;
    }
    const maxActive = isPortraitViewport() ? 3 : 4;
    while (slot.activeExpSet.size >= maxActive) {
      const oldest = slot.activeExpSet.values().next().value;
      if (oldest) slot.activeExpSet.delete(oldest);
      else break;
    }
    slot.ensureExpRegion?.(expId);
    slot.activeExpSet.add(expId);
    slot.lastToggledExpId = expId;
    return true;
  }

  private lastRenderedVisible = true;
  private lastSilHex = '';
  private lastFrontHex = '';
  private smoothDt = 0.0166;

  public renderFrame(opts: {
    dt: number;
    elapsed: number;
    mode: 'solo' | 'duo' | 'agency';
    isHub: boolean;
    stage: number;
    smoothStage: number;
    stageVel?: number;
    duoActiveIdx: 0 | 1;
    phase: 'predebut' | 'live';
    accentA: string;
    accentB: string;
    accentWarm: string;
    capsuleBounds?: CapsuleScreenBounds;
  }): { charCenterX: number; charCenterY: number; standHeadFrac: number; standFeetFrac: number; floatNorm: number; visible: boolean } {
    this.elapsed = opts.elapsed;
    const prevPtrX = this.smoothPtrX;
    const damp = 1 - Math.exp(-opts.dt * 7.5);
    this.smoothPtrX += (this.pointerX - this.smoothPtrX) * damp;
    this.smoothPtrY += (this.pointerY - this.smoothPtrY) * damp;
    const rawVelX = (this.smoothPtrX - prevPtrX) / Math.max(0.008, opts.dt);
    this.ptrVelX += (clamp(rawVelX, -2.5, 2.5) - this.ptrVelX) * (1 - Math.exp(-opts.dt * 6.0));
    const targetWindPush = this.reduceMotion ? 0 : clamp((opts.stageVel ?? 0) * 0.24, -1, 1);
    this.stageWindPush += (targetWindPush - this.stageWindPush) * (1 - Math.exp(-opts.dt * 6.5));

    // Smooth dual-harmonic mid-air suspension buoyancy + playful damped spring bounce on talent switch
    this.switchBounceClock = Math.min(10, this.switchBounceClock + opts.dt);
    const bounceSpring =
      !this.reduceMotion && this.switchBounceClock < 1.8
        ? Math.exp(-this.switchBounceClock * 4.6) * Math.sin(this.switchBounceClock * 10.4)
        : 0;
    const prevFloat = this.floatNorm;
    this.floatNorm = this.reduceMotion
      ? 0
      : Math.sin(opts.elapsed * 1.55) * 0.78 + Math.sin(opts.elapsed * 3.1 + 0.85) * 0.22 + bounceSpring * 1.35;
    this.floatVel = clamp((this.floatNorm - prevFloat) / Math.max(0.008, opts.dt), -3.0, 3.0);

    const portrait = isPortraitViewport();
    const W = Math.max(1, window.innerWidth);
    const H = Math.max(1, window.innerHeight);
    // Larger commanding full-body hero presence with strict top/bottom safe caps so tall rigs never clip!
    const hasTopTimer = portrait && opts.isHub && opts.phase === 'predebut';
    let standHeadFrac = portrait ? (hasTopTimer ? 0.155 : 0.115) : 0.056;
    let standFeetFrac = portrait ? 0.725 : 0.942;

    // Smooth zero-overlap directional slide-in & fade for the incoming model
    const fadeRate = this.reduceMotion ? 40 : 10.5;
    if (!this.slotHiddenForSwitch) {
      this.slotEntryAlpha += (1 - this.slotEntryAlpha) * (1 - Math.exp(-opts.dt * fadeRate));
      if (this.slotEntryAlpha > 0.996) this.slotEntryAlpha = 1;
      this.slotSlidePx *= Math.exp(-opts.dt * (this.reduceMotion ? 45 : 11.5));
      if (Math.abs(this.slotSlidePx) < 0.25) this.slotSlidePx = 0;
    } else {
      this.slotEntryAlpha = 0;
    }

    this.inHubStand = opts.isHub && Math.abs(opts.smoothStage) < 0.65;

    if (!this.pixiApp || !this.mainLayer) {
      return { charCenterX: opts.isHub ? 0.5 : 0.68, charCenterY: 0.46, standHeadFrac, standFeetFrac, floatNorm: this.floatNorm, visible: false };
    }

    // Smooth expression weights on active slots (snaps cleanly to 0/1 so untoggled expressions never linger!)
    for (const s of [this.primarySlot, this.secondarySlot]) {
      if (!s.model) continue;
      for (const exp of s.resolvedExpressions) {
        const cur = s.expressionWeights.get(exp.id) ?? 0;
        const target = s.activeExpSet.has(exp.id) ? 1 : 0;
        const diff = target - cur;
        if (Math.abs(diff) <= 0.002) {
          if (cur !== target) s.expressionWeights.set(exp.id, target);
        } else {
          const speed = target === 0 ? 12.5 : 9.5;
          s.expressionWeights.set(exp.id, cur + diff * Math.min(1, opts.dt * speed));
        }
      }
    }

    const showHubStand = this.inHubStand;
    const showAny = !opts.isHub || showHubStand;
    this.mainLayer.visible = showAny;

    if (!showAny) {
      if (this.frontCapsuleSprite) this.frontCapsuleSprite.visible = false;
      // Clear canvas ONCE when entering Broadcast/Agency; emit 0 WebGL draw calls while Live2D stays hidden!
      if (this.lastRenderedVisible) {
        this.pixiApp.render();
        this.lastRenderedVisible = false;
      }
      return { charCenterX: 0.5, charCenterY: 0.5, standHeadFrac, standFeetFrac, floatNorm: 0, visible: false };
    }
    const wasHidden = !this.lastRenderedVisible;
    this.lastRenderedVisible = true;
    this.smoothDt += (opts.dt - this.smoothDt) * 0.08;

    // Apply Pre-Debut Silhouette filter ONLY in Pre-Debut (zero offscreen FBO overhead in Live!)
    const wantSil = opts.phase === 'predebut';
    const hasSil = Boolean(this.mainLayer.filters && this.mainLayer.filters.length > 0);
    if (wantSil && !hasSil) {
      this.mainLayer.filters = [this.silhouetteFilter];
    } else if (!wantSil && hasSil) {
      this.mainLayer.filters = [];
    }
    if (wantSil) {
      const su = this.silhouetteFilter.resources.silUniforms.uniforms as {
        uTime: number;
        uAccentA: Float32Array;
        uAccentB: Float32Array;
        uAccentWarm: Float32Array;
        uTexelSize: Float32Array;
      };
      su.uTime = opts.elapsed;
      const silKey = `${opts.accentA}|${opts.accentB}|${opts.accentWarm}`;
      if (silKey !== this.lastSilHex) {
        this.lastSilHex = silKey;
        const writeHex = (dst: Float32Array, raw: string, def: string) => {
          const hex = (raw || def).replace('#', '');
          if (hex.length === 6) {
            dst[0] = parseInt(hex.slice(0, 2), 16) / 255;
            dst[1] = parseInt(hex.slice(2, 4), 16) / 255;
            dst[2] = parseInt(hex.slice(4, 6), 16) / 255;
          }
        };
        writeHex(su.uAccentA, opts.accentA, '#695fb4');
        writeHex(su.uAccentB, opts.accentB, '#ae5174');
        writeHex(su.uAccentWarm, opts.accentWarm, '#e1dde3');
      }
      su.uTexelSize[0] = 1 / Math.max(1, W * this.dpr);
      su.uTexelSize[1] = 1 / Math.max(1, H * this.dpr);
    }

    const activeSlot =
      opts.mode === 'duo' && !opts.isHub && opts.duoActiveIdx === 1
        ? this.secondarySlot
        : this.primarySlot;

    const hasDuoRail = opts.mode === 'duo' && !opts.isHub;
    const rightAnchor = hasDuoRail ? 0.665 : 0.705;
    const leftAnchor = hasDuoRail ? 0.275 : 0.295;
    const stageXDesk = [rightAnchor, leftAnchor, rightAnchor, leftAnchor];
    const sIdx = Math.min(2, Math.max(0, Math.floor(opts.smoothStage)));
    const sFrac = opts.smoothStage - sIdx;
    const smoothFrac = sFrac * sFrac * (3 - 2 * sFrac);
    const deskTargetXFrac = opts.isHub ? 0.50 : lerp(stageXDesk[sIdx], stageXDesk[sIdx + 1], smoothFrac);

    let charCenterX = portrait || opts.isHub ? 0.5 : deskTargetXFrac;
    let charCenterY = opts.isHub ? (portrait ? 0.38 : 0.44) : portrait ? 0.30 : 0.48;

    if (activeSlot.model && !this.slotHiddenForSwitch) {
      const liveAlpha = clamp(this.slotEntryAlpha, 0, 1);
      if (this.primarySlot.model) {
        this.primarySlot.model.visible = activeSlot === this.primarySlot && liveAlpha > 0.004;
        this.primarySlot.model.alpha = activeSlot === this.primarySlot ? liveAlpha : 0;
      }
      if (this.secondarySlot.model) {
        this.secondarySlot.model.visible = activeSlot === this.secondarySlot && liveAlpha > 0.004;
        this.secondarySlot.model.alpha = activeSlot === this.secondarySlot ? liveAlpha : 0;
      }

      if (opts.isHub) {
        // AGENCY SUSPENDED HOLLOW CAPSULE FRAMING (enlarged hero scale + mathematical tall/wide safe cap!):
        const floatAmpPx = this.reduceMotion ? 0 : clamp(H * 0.0095, 4.5, 11);
        const topSafeY = standHeadFrac * H + floatAmpPx;
        const botSafeY = standFeetFrac * H - floatAmpPx;
        const availH = Math.max(220, botSafeY - topSafeY);
        const spanPx = Math.max(200, activeSlot.bodySpanFrac * activeSlot.origHeight);
        let standScale = availH / spanPx;
        const maxWFrac = portrait ? 0.84 : 0.46;
        const maxScaleByW = (W * maxWFrac) / Math.max(200, activeSlot.widthAspect * spanPx);
        standScale = Math.min(standScale, maxScaleByW, activeSlot.baseScale * (portrait ? 1.38 : 1.56));

        // Gentle elastic micro-scale squash/stretch on talent switch + vertical zero-gravity levitation
        const floatOffsetY = -this.floatNorm * floatAmpPx; // positive floatNorm floats UPWARD!
        const driftX = this.reduceMotion ? 0 : Math.sin(opts.elapsed * 0.92) * 3.5 + this.ptrVelX * 5.0;
        const squash = this.reduceMotion ? 0 : clamp(bounceSpring * 0.015, -0.022, 0.022);
        const tiltRad = this.reduceMotion ? 0 : Math.sin(opts.elapsed * 1.15) * 0.010 + this.ptrVelX * 0.009;

        const renderedSpanH = spanPx * standScale;
        const midSafeY = (topSafeY + botSafeY) * 0.5;
        // Center shorter/wide models vertically inside safe band while locking tall models strictly inside [topSafeY, botSafeY]!
        let targetHeadY = midSafeY - renderedSpanH * 0.5 + floatOffsetY;
        const minHeadY = standHeadFrac * H * 0.68;
        const maxHeadY = H - renderedSpanH - Math.max(10, H * 0.022);
        targetHeadY = clamp(targetHeadY, minHeadY, Math.max(minHeadY, maxHeadY));

        const px = this.getSlotModelX(activeSlot, W * 0.50 + driftX + this.slotSlidePx, standScale);
        const py = targetHeadY - (activeSlot.headTopFrac - 0.20) * (activeSlot.origHeight * standScale);
        activeSlot.model.position.set(px, py);
        activeSlot.model.scale.set(standScale * (1 - squash * 0.55), standScale * (1 + squash));
        activeSlot.model.rotation = tiltRad;
        activeSlot.model.alpha = liveAlpha * clamp(1 - Math.abs(opts.smoothStage) * 1.85, 0, 1);

        // Report actual rendered crown/feet fractions so the 3D cocoon & ankle cloud hug tall AND wide rigs accurately!
        standHeadFrac = clamp((midSafeY - renderedSpanH * 0.5) / H, 0.04, 0.24);
        standFeetFrac = clamp((midSafeY + renderedSpanH * 0.5) / H, 0.62, 0.955);
        charCenterY = clamp((standHeadFrac + standFeetFrac) * 0.5 + floatOffsetY / Math.max(1, H), 0.26, 0.64);
        this.focusInit = false;
      } else {
        activeSlot.model.rotation = 0;
        const mobScale = SITE_CONFIG.mobile?.modelScale ?? 1.0;
        const mobOffY = SITE_CONFIG.mobile?.modelOffsetY ?? 0;
        const allowMobZoom = SITE_CONFIG.mobile?.expressionZoom !== false;

        const wideDeskTrim = !portrait && activeSlot.widthAspect > 0.90 ? clamp(0.90 / activeSlot.widthAspect, 0.80, 1.0) : 1.0;
        const isPortraitForm = portrait && Math.abs(opts.smoothStage - 1) < 0.35;
        const baseZoom = portrait
          ? (isPortraitForm ? 1.50 : 1.42) * mobScale
          : lerp(2.22, 1.82, Math.min(1, Math.abs(opts.smoothStage - 1))) * wideDeskTrim;
        const baseScalePx = activeSlot.baseScale * baseZoom;
        const baseX = this.getSlotModelX(activeSlot, W * (portrait ? 0.50 : deskTargetXFrac) + this.slotSlidePx, baseScalePx);
        const baseHeadY = portrait ? H * ((hasDuoRail ? 0.088 : isPortraitForm ? 0.066 : 0.072) + mobOffY) : H * 0.082;
        const baseY = this.getSlotModelYForHead(activeSlot, baseHeadY, baseScalePx);

        const wantExpZoom =
          opts.phase === 'live' &&
          Math.abs(opts.smoothStage - 1) < 0.35 &&
          activeSlot.activeExpSet.size > 0 &&
          (!portrait || allowMobZoom);

        this.expZoomBlend += ((wantExpZoom ? 1 : 0) - this.expZoomBlend) * (1 - Math.exp(-opts.dt * 6.5));

        if (wantExpZoom) {
          const expId = activeSlot.lastToggledExpId || Array.from(activeSlot.activeExpSet)[0];
          const reg = activeSlot.expRegionMap.get(expId) ?? activeSlot.ensureExpRegion?.(expId);
          if (reg) {
            if (!this.focusInit || this.expZoomBlend < 0.03) {
              this.focusLX = reg.cxLocal;
              this.focusLY = reg.cyLocal;
              this.focusSpan = reg.spanLocal;
              this.focusInit = true;
            } else {
              const fd = 1 - Math.exp(-opts.dt * 6.0);
              this.focusLX += (reg.cxLocal - this.focusLX) * fd;
              this.focusLY += (reg.cyLocal - this.focusLY) * fd;
              this.focusSpan += (reg.spanLocal - this.focusSpan) * fd;
            }
          }
        }

        if (this.expZoomBlend > 0.005) {
          // Dimensionally exact screen-space mesh span (fixes prior raw-4096/8192 Cubism unit mismatch!)
          const spanAtBasePx = Math.max(20, this.focusSpan * activeSlot.baseScale);
          const targetZoomF = portrait
            ? clamp((H * 0.34) / spanAtBasePx, 1.72, 3.40)
            : clamp((H * 0.50) / spanAtBasePx, 1.78, 5.15) * wideDeskTrim;
          const targetScalePx = activeSlot.baseScale * targetZoomF;
          const blendedScale = Math.exp(lerp(Math.log(Math.max(1e-5, baseScalePx)), Math.log(Math.max(1e-5, targetScalePx)), this.expZoomBlend));
          const focalX = W * (portrait ? 0.50 : leftAnchor);
          const focalY = H * (portrait ? 0.315 : 0.48);
          const headOffsetY = (activeSlot.headTopFrac - 0.20) * (activeSlot.origHeight * blendedScale);
          const rawZoomY = focalY - this.focusLY * blendedScale;
          // Prevent tiny upper-hat meshes from pushing the top of the model's head way down below viewport top
          const clampedZoomY = Math.min(rawZoomY, H * (portrait ? 0.24 : 0.28) - headOffsetY);
          const zoomX = focalX - this.focusLX * blendedScale;
          const px = lerp(baseX, zoomX, this.expZoomBlend);
          const py = lerp(baseY, clampedZoomY, this.expZoomBlend);
          activeSlot.model.position.set(px, py);
          activeSlot.model.scale.set(blendedScale);
          charCenterX = clamp(focalX / W, 0.16, 0.84);
          charCenterY = clamp(focalY / H, 0.16, 0.80);
        } else {
          this.focusInit = false;
          activeSlot.model.position.set(baseX, baseY);
          activeSlot.model.scale.set(baseScalePx);
        }
      }
    } else {
      if (this.primarySlot.model) this.primarySlot.model.visible = false;
      if (this.secondarySlot.model) this.secondarySlot.model.visible = false;
    }

    // Lock-step Cubism update (pace heavy rigs & >80Hz monitors/120Hz phones cleanly to native 60Hz Cubism physics!)
    const dtMs = opts.dt * 1000;
    this.cubismDtAccum += dtMs;
    const isHighRefresh = this.smoothDt < 0.0125;
    const minInterval = isHighRefresh ? 15.0 : 0;
    let cubismUpdated = false;
    if (wasHidden || minInterval <= 0 || this.cubismDtAccum >= minInterval) {
      const step = Math.min(80, this.cubismDtAccum);
      this.cubismDtAccum = 0;
      cubismUpdated = true;
      if (this.primarySlot.model?.visible) this.primarySlot.model.update(step);
      if (this.secondarySlot.model?.visible) this.secondarySlot.model.update(step);
    }

    // On >80Hz displays (120Hz phones, 144Hz/240Hz desktop & vertical monitors), skip redundant sub-frames when settled so Live2D runs at crisp 60fps instead of 144-240fps!
    const inTransition =
      wasHidden ||
      Math.abs(opts.stageVel ?? 0) > 0.02 ||
      this.slotEntryAlpha < 0.995 ||
      Math.abs(this.slotSlidePx) > 0.4 ||
      this.switchBounceClock < 1.2 ||
      (this.expZoomBlend > 0.005 && this.expZoomBlend < 0.995);
    if (isHighRefresh && !cubismUpdated && !inTransition) {
      return { charCenterX, charCenterY, standHeadFrac, standFeetFrac, floatNorm: this.floatNorm, visible: true };
    }

    // Sync foreground encapsulating glass + crossing spirit-aura ribbons layer directly over Live2D!
    const cb = opts.capsuleBounds;
    if (this.frontCapsuleSprite) {
      const showFront = Boolean(showHubStand && cb && cb.active > 0.01);
      this.frontCapsuleSprite.visible = showFront;
      if (showFront && cb) {
        // Stable tight cocoon sprite bounds (64px-quantized on static capsule center -> ZERO PixiJS TexturePool FBO churn while floating!)
        const padRx = Math.max(cb.rx, 0.02) * (portrait ? 1.42 : 1.88);
        const padRy = Math.max(cb.ry, 0.04) * (portrait ? 1.34 : 1.68);
        const fx0 = Math.max(0, Math.floor(((cb.cx - padRx) * W - 8) / 64) * 64);
        const fy0 = Math.max(0, Math.floor(((cb.cy - padRy) * H - 8) / 64) * 64);
        const fx1 = Math.min(W, Math.ceil(((cb.cx + padRx) * W + 8) / 64) * 64);
        const fy1 = Math.min(H, Math.ceil(((cb.cy + padRy) * H + 8) / 64) * 64);
        const fw = Math.max(1, fx1 - fx0);
        const fh = Math.max(1, fy1 - fy0);
        if (
          this.frontCapsuleSprite.x !== fx0 ||
          this.frontCapsuleSprite.y !== fy0 ||
          this.frontCapsuleSprite.width !== fw ||
          this.frontCapsuleSprite.height !== fh
        ) {
          this.frontCapsuleSprite.x = fx0;
          this.frontCapsuleSprite.y = fy0;
          this.frontCapsuleSprite.width = fw;
          this.frontCapsuleSprite.height = fh;
        }
        const fu = this.frontCapsuleFilter.resources.frontUniforms.uniforms as {
          uViewport: Float32Array;
          uCapRect: Float32Array;
          uFeetY: number;
          uTime: number;
          uAlpha: number;
          uSwitchPulse: number;
          uAudioLevel: number;
          uPointer: Float32Array;
          uAccentA: Float32Array;
          uAccentB: Float32Array;
          uAccentWarm: Float32Array;
        };
        fu.uViewport[0] = Math.max(1, W * this.dpr);
        fu.uViewport[1] = Math.max(1, H * this.dpr);
        fu.uCapRect[0] = cb.cx;
        fu.uCapRect[1] = cb.cy;
        fu.uCapRect[2] = cb.rx;
        fu.uCapRect[3] = cb.ry;
        fu.uFeetY = cb.feetY;
        fu.uTime = opts.elapsed;
        fu.uAlpha = cb.active;
        fu.uSwitchPulse = cb.switchPulse;
        fu.uAudioLevel = this.audioLevel;
        fu.uPointer[0] = this.smoothPtrX;
        fu.uPointer[1] = this.smoothPtrY;
        const frontKey = `${opts.accentA}|${opts.accentB}|${opts.accentWarm}`;
        if (frontKey !== this.lastFrontHex) {
          this.lastFrontHex = frontKey;
          const setHex = (dst: Float32Array, rawHex: string, def: string) => {
            const hex = (rawHex || def).replace('#', '');
            if (hex.length === 6) {
              dst[0] = parseInt(hex.slice(0, 2), 16) / 255;
              dst[1] = parseInt(hex.slice(2, 4), 16) / 255;
              dst[2] = parseInt(hex.slice(4, 6), 16) / 255;
            }
          };
          setHex(fu.uAccentA, opts.accentA, '#c8373b');
          setHex(fu.uAccentB, opts.accentB, '#9fa4c4');
          setHex(fu.uAccentWarm, opts.accentWarm, '#f3e7dc');
        }
      }
    }

    this.pixiApp.render();
    return { charCenterX, charCenterY, standHeadFrac, standFeetFrac, floatNorm: this.floatNorm, visible: true };
  }
}
