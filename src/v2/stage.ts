import * as THREE from 'three';
import { SiteMode } from '../site.config';

/**
 * Version 2.0 — High-Craft WebGL2 Anime Studio Engine
 *  1. ANIME_BACKDROP_FRAG: Unified 45° Japanese screentone cleanly carved away around active subjects
 *     (model, monumental type, 3D arrows, orbital arc, profile trigger, and showcase editorial text),
 *     plus stage-aware living atmospheric fluid shading across BOTH brief and full description views.
 *  2. HERO_TYPE_FRAG: 4x RGSS supersampled mipmapped dual-channel CanvasTexture (JP in R, EN in G)
 *     rendered directly inside WebGL2 — ZERO DOM text pixelation or jagged italic stair-stepping!
 *     Shaded internally with flowing anime aurora currents, dynamic outfit/hair/skin palette lighting,
 *     cocoon proximity warmth, subtle alpha-gradient edge bevel, and differential 3D depth parallax.
 *  3. Frameless Magical Back-Half Cocoon (`THREE.BackSide`): Zero hard pill rim, silky domain-warped
 *     iridescence & 3 tapered helical ribbons (no blinding white bling blowouts).
 *  4. Two-Pass 3D Sleeping Crystal Wing-Chevron Arrows (`BackSide` inner tint + `FrontSide` Fresnel rim)
 *     with exact 8-corner `Box3` projected screen rects + `THREE.Raycaster` hit accuracy!
 */

const FULLSCREEN_VERT = /* glsl */ `
out vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

// Tight dual-quad vertex shader for Hero Typography: rasterizes ONLY the EN & JP wing rectangles (~20% of screen instead of 100%!),
// delivering bit-for-bit identical vUv & gl_FragCoord while eliminating ~80% of wasted fullscreen discard fragments on mobile TBDR & vertical 1440p/4K screens!
const HERO_TYPE_VERT = /* glsl */ `
in float aWing;
uniform vec4 uRectEn;
uniform vec4 uRectJp;
uniform float uWingMode;
out vec2 vUv;
void main() {
  if (aWing > 0.5 && uWingMode < 0.5) {
    vUv = vec2(0.0);
    gl_Position = vec4(-2.0, -2.0, 0.0, 1.0);
    return;
  }
  vec4 r = aWing < 0.5 ? uRectEn : uRectJp;
  vec2 pad = r.zw * 0.03 + vec2(0.008);
  vec2 sMin = max(vec2(0.0), r.xy - pad);
  vec2 sMax = min(vec2(1.0), r.xy + r.zw + pad);
  vec2 sUv = mix(sMin, sMax, uv);
  vUv = vec2(sUv.x, 1.0 - sUv.y);
  gl_Position = vec4(vUv * 2.0 - 1.0, 0.0, 1.0);
}
`;

const ANIME_BACKDROP_FRAG = /* glsl */ `
precision highp float;
in vec2 vUv;

uniform vec2 uResolution;
uniform float uTime;
uniform float uStage;
uniform float uStageVel;
uniform float uSwitchPulse;
uniform float uAudioLevel;
uniform float uHasChar;
uniform float uStandMix;
uniform float uTextSide;
uniform vec2 uPointer;
uniform vec2 uPointerVel;
uniform vec2 uCharCenter;
uniform vec2 uArrowL;
uniform vec2 uArrowR;
uniform float uFloatNorm;
uniform vec4 uRipples[4];   // x,y: screen uv (y=0 bottom), z: ageSec, w: strength
uniform vec4 uTimerCut;     // x,y: center uv (y=0 bottom), z,w: half-size (w=0 disables cutout)
uniform vec4 uArcBounds;    // top-down screen 0..1: x=cx, y=cy, z=rxRail, w=ryRail (z=0 disables arc cutout)
uniform float uHasLeftArc;  // 1.0 when twin mirrored left 6-slot arc is active
uniform vec4 uUiCut;        // x,y: center uv (y=0 bottom), z,w: half-size (w=0 uses default sheet cutout)
uniform vec4 uWingCutL;     // top-left outer English wordmark cutout (center GL uv + half-size)
uniform vec4 uWingCutR;     // bottom-right outer Japanese calligraphy cutout (center GL uv + half-size)
uniform vec3 uHoverTint;
uniform float uHoverMix;
uniform vec3 uAccentA;
uniform vec3 uAccentB;
uniform vec3 uAccentWarm;
uniform float uMotionScale;
uniform float uFastMode;

out vec4 fragColor;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

// Fast silky curl-wave field (2 crisp octaves on mobile GPUs to prevent thermal throttling, 3 on desktop)
float animeFlow(vec2 p, float t) {
  float v = 0.0;
  float a = 0.55;
  mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
  int octs = uFastMode > 0.5 ? 2 : 3;
  for (int i = 0; i < 3; i++) {
    if (i >= octs) break;
    vec2 q = p + vec2(sin(p.y * 1.4 - t * 0.72), cos(p.x * 1.2 + t * 0.48)) * 0.44;
    v += a * (0.5 + 0.5 * sin(q.x * 2.0 + sin(q.y * 1.75 - t * 0.98)));
    p = rot * p * 1.82 + vec2(0.0, -t * 0.38);
    a *= 0.48;
  }
  return uFastMode > 0.5 ? v * 1.14 : v;
}

// Unified 45° Japanese screentone that organically morphs dots -> crisp 4-point anime ink diamonds on energy crests!
float livingScreentone(vec2 fragPx, float pitch, float dotR, float starMorph) {
  if (dotR <= 0.012) return 0.0;
  float c = 0.70710678;
  vec2 rot = vec2(fragPx.x * c - fragPx.y * c, fragPx.x * c + fragPx.y * c) / pitch;
  vec2 f = fract(rot) - 0.5;
  float dCircle = length(f);
  vec2 af = abs(f);
  // Subtle concave 4-point manga ink star-diamond SDF
  float dDiamond = (af.x + af.y) * 0.76 + max(af.x, af.y) * 0.14 - sqrt(max(af.x * af.y, 0.0)) * 0.24;
  float d = mix(dCircle, dDiamond, clamp(starMorph, 0.0, 1.0));
  float aa = max(0.055, 1.12 / pitch);
  return 1.0 - smoothstep(dotR - aa, dotR + aa, d);
}

void main() {
  vec2 uv = vUv;
  float aspect = uResolution.x / max(uResolution.y, 1.0);
  vec2 p = (uv - 0.5) * vec2(aspect, 1.0);
  vec2 charP = (uCharCenter - 0.5) * vec2(aspect, 1.0);
  vec2 dp = p - charP;
  float t = uTime * uMotionScale;

  // 1) Deep nocturnal velvet canvas tinted delicately by the model's extracted outfit/hair hues
  vec3 tintDeep = mix(vec3(0.022, 0.024, 0.036), uAccentB * 0.085, 0.44);
  vec3 tintMid  = mix(vec3(0.044, 0.045, 0.068), mix(uAccentA, uAccentB, 0.52) * 0.145, 0.48);
  float radialDist = length(p * vec2(0.56, 0.82));
  vec3 col = mix(tintMid, tintDeep, smoothstep(0.08, 1.24, radialDist));

  // 2) Flowing atmospheric silk waves (subtly distinct across Brief, Profile, Form, Media & Links!)
  vec2 silkUv = p * 1.22 - uPointer * vec2(0.04, 0.028);
  float flow1 = animeFlow(silkUv + vec2(uStage * 0.35, -t * 0.16), t * 0.42);
  float flow2 = animeFlow(silkUv * 1.52 + vec2(3.1 - uStage * 0.25, -t * 0.25), t * 0.58);
  float silk = smoothstep(0.28, 0.84, flow1 * 0.62 + flow2 * 0.38);

  // Diagonal calm backlit silk gradient
  float diag = p.x * 0.40 - p.y * 0.91 + sin(t * 0.20 + flow1 * 1.5) * 0.13;
  float backSilk = exp(-pow(diag * 2.5, 2.0)) * (0.35 + 0.65 * flow2);

  // Stage-aware accents on full description pages (zero extra draw calls!)
  float isShowcase = 1.0 - uStandMix;
  float formMix = isShowcase * exp(-pow((uStage - 1.0) * 2.2, 2.0));

  // Soft wide halo centered behind the active character
  vec2 glowAnchor = mix(vec2(0.0, 0.02), charP, uHasChar);
  vec2 gd = p - glowAnchor;
  float haloTight = mix(2.05, 2.75, formMix);
  float centerBloom = exp(-dot(gd * vec2(1.05, 0.84), gd * vec2(1.05, 0.84)) * (haloTight - uAudioLevel * 0.42));

  // Rising organic etheric aurora plumes behind the character (skip entirely when no character is on stage — zero pixel diff!)
  float wA = 0.5;
  float plume = 0.0;
  if (uHasChar > 0.01) {
    vec2 plumeCoord = vec2((dp.x - uPointer.x * 0.035) * 2.05, dp.y * 1.62);
    wA = animeFlow(plumeCoord + vec2(0.0, -t * 0.36), t * 0.76);
    float wB = animeFlow(plumeCoord * 1.38 + vec2(2.2, -t * 0.52), t * 0.98);
    float sway = sin(dp.y * 3.6 - t * 1.35) * 0.055 + (wA - 0.5) * 0.17;
    float plumeW = mix(0.30, 0.25, uStandMix) * (1.0 - smoothstep(-0.22, 0.62, dp.y) * 0.42);
    float plumeEnv = exp(-pow((dp.x + sway) / max(0.09, plumeW), 2.0) * 1.55)
                   * smoothstep(-0.58, -0.06, dp.y)
                   * smoothstep(0.68, 0.06, dp.y);
    plume = smoothstep(0.16, 0.74, plumeEnv * (0.48 + 0.74 * wA * wB)) * uHasChar * (1.0 + uAudioLevel * 0.36 + uSwitchPulse * 0.40);
  }

  vec3 colA = mix(uAccentA, uAccentWarm, 0.10);
  vec3 colB = mix(uAccentB, vec3(0.64, 0.70, 0.90), 0.14);
  vec3 washTint = mix(colA, colB, 0.48 + 0.32 * sin(p.x * 1.2 + flow1));

  col += washTint * centerBloom * (0.19 + uAudioLevel * 0.07);
  col += mix(colB, colA, flow1) * (silk * 0.048 + backSilk * 0.056);
  col += mix(colA, uAccentWarm, smoothstep(-0.2, 0.55, dp.y) * 0.28 + formMix * 0.18) * plume * 0.19;

  // Gentle warm reading lift right beside the active editorial column on full-description views
  if (isShowcase > 0.05 && abs(uTextSide) > 0.5) {
    float sideX = uTextSide < 0.0 ? 0.26 : 0.74;
    vec2 td = (uv - vec2(sideX, 0.52)) * vec2(aspect, 1.0);
    float textDrift = exp(-dot(td * vec2(0.85, 1.15), td * vec2(0.85, 1.15)) * 2.4) * (0.55 + 0.45 * silk);
    col += mix(colB, colA, 0.35) * textDrift * 0.065 * isShowcase;
  }

  // 3) LIVING REACTIVE 45° SCREENTONE PATTERN (Cleanly feathered around active subjects, alive with aura, clicks & wind!)
  float emptyMask = 1.0;
  float dModel = 2.0;
  float modAng = 0.0;

  if (uHasChar > 0.01) {
    vec2 modD = (uv - uCharCenter) * vec2(aspect, 1.0);
    float warp = (wA - 0.5) * 0.044;
    dModel = length(modD / vec2(0.275, 0.515)) + warp;
    modAng = atan(modD.y, modD.x);
    emptyMask *= mix(1.0, smoothstep(0.80, 1.18, dModel), uHasChar);
  }

  if (uStandMix > 0.01) {
    // Names now live artistically in the outer wings -> clear the screentone smoothly around BOTH wing lockups!
    float cutWingL = 1.0;
    float cutWingR = 1.0;
    if (uWingCutL.w > 0.005) {
      vec2 wLD = max(abs(uv - uWingCutL.xy) - uWingCutL.zw, vec2(0.0)) * vec2(aspect, 1.0);
      cutWingL = smoothstep(0.006, 0.072, length(wLD));
    }
    if (uWingCutR.w > 0.005) {
      vec2 wRD = max(abs(uv - uWingCutR.xy) - uWingCutR.zw, vec2(0.0)) * vec2(aspect, 1.0);
      cutWingR = smoothstep(0.006, 0.072, length(wRD));
    }

    vec2 aL = vec2(uArrowL.x, 1.0 - uArrowL.y);
    vec2 aR = vec2(uArrowR.x, 1.0 - uArrowR.y);
    float dAL = length((uv - aL) * vec2(aspect, 1.0) / vec2(0.070, 0.060));
    float dAR = length((uv - aR) * vec2(aspect, 1.0) / vec2(0.070, 0.060));
    float cutArrows = smoothstep(0.72, 1.25, min(dAL, dAR));

    float cutArc = 1.0;
    float cutCta = 1.0;
    float cutNav = 1.0;
    if (aspect > 0.95) {
      if (uArcBounds.z > 0.04 && uArcBounds.w > 0.04) {
        // Exact curved annular-band cutout wrapping around all 6 right AND 6 left thick gamey blade-teeth!
        float rxMid = uArcBounds.z + 0.036;
        float ryMid = uArcBounds.w + 0.046;
        vec2 rel = vec2((uv.x - 0.5) / max(rxMid, 0.05), (uv.y - 0.5) / max(ryMid, 0.05));
        float elDist = length(rel);
        float angAbs = abs(atan(rel.y, max(0.001, abs(rel.x))));
        float inSpan = smoothstep(1.12, 0.88, angAbs);
        float bandCut = smoothstep(0.18, 0.37, abs(elDist - 1.0));
        float rightBand = uv.x >= 0.5 ? mix(1.0, bandCut, inSpan) : 1.0;
        float leftBand  = (uHasLeftArc > 0.5 && uv.x < 0.5) ? mix(1.0, bandCut, inSpan) : 1.0;
        cutArc = rightBand * leftBand;
      } else {
        vec2 arcD = (uv - vec2(0.745, 0.50)) * vec2(aspect, 1.0);
        cutArc = smoothstep(0.74, 1.18, length(arcD / vec2(0.145, 0.37)));
      }
      // Clean cutout around bottom-right VIEW PROFILE blade button
      vec2 ctaD = (uv - vec2(0.885, 0.072)) * vec2(aspect, 1.0);
      cutCta = smoothstep(0.62, 1.20, length(ctaD / vec2(0.175, 0.072)));
      // Subtle breathing fade behind top-right navigation plates
      vec2 navD = (uv - vec2(0.84, 0.955)) * vec2(aspect, 1.0);
      cutNav = smoothstep(0.65, 1.25, length(navD / vec2(0.24, 0.065)));
    }
    emptyMask *= mix(1.0, cutWingL * cutWingR * cutArrows * cutArc * cutCta * cutNav, uStandMix);
  } else {
    if (uTextSide < -0.5) {
      float cutLeft = smoothstep(0.40, 0.58, uv.x) + smoothstep(0.20, 0.04, uv.y) * 0.45 + smoothstep(0.82, 0.96, uv.y) * 0.45;
      emptyMask *= clamp(cutLeft, 0.0, 1.0);
    } else if (uTextSide > 0.5) {
      float cutRight = smoothstep(0.60, 0.42, uv.x) + smoothstep(0.20, 0.04, uv.y) * 0.45 + smoothstep(0.82, 0.96, uv.y) * 0.45;
      emptyMask *= clamp(cutRight, 0.0, 1.0);
    } else if (uUiCut.w > 0.005) {
      vec2 dBox = max(abs(uv - uUiCut.xy) - uUiCut.zw, vec2(0.0)) * vec2(aspect, 1.0);
      emptyMask *= smoothstep(0.008, 0.082, length(dBox));
    } else {
      vec2 sheetD = abs(uv - 0.5);
      emptyMask *= smoothstep(0.88, 1.12, max(sheetD.x / 0.44, sheetD.y / 0.37));
    }
  }

  // Clean cutout around the grand Pre-Debut countdown timer in whatever open corner it occupies
  if (uTimerCut.w > 0.005) {
    vec2 tmD = (uv - uTimerCut.xy) * vec2(aspect, 1.0);
    float cutTm = smoothstep(0.68, 1.18, length(tmD / max(uTimerCut.zw * vec2(aspect, 1.0), vec2(0.01))));
    emptyMask *= cutTm;
  }

  // (a) Tactile local click ripples radiating smoothly across ALL modes & stages!
  vec2 dispPx = vec2(0.0);
  float rippleCrest = 0.0;
  for (int i = 0; i < 4; i++) {
    vec4 rp = uRipples[i];
    if (rp.w > 0.004 && rp.z < 0.62) {
      vec2 rVec = (uv - rp.xy) * vec2(aspect, 1.0);
      float rDist = length(rVec);
      if (rDist < 0.32) {
        float prog = rp.z / 0.58;
        float rad = 0.018 + (1.0 - pow(1.0 - min(prog, 1.0), 2.35)) * 0.195;
        float env = exp(-rp.z * 5.2) * smoothstep(0.62, 0.30, rp.z) * smoothstep(0.30, 0.05, rDist) * rp.w;
        float band = exp(-pow((rDist - rad) * 28.0, 2.0)) * env;
        vec2 rDir = rDist > 0.002 ? rVec / rDist : vec2(0.0);
        dispPx -= rDir * (band * 4.0) * uMotionScale;
        rippleCrest += band;
        col += mix(colA, uAccentWarm, 0.40) * band * 0.058;
      }
    }
  }
  rippleCrest = clamp(rippleCrest, 0.0, 1.35);

  // (b) Model cocoon aura wake, helical ribbon coupling & universal VOICE acoustic halftone star-ripples (skip when idle without char!)
  float auraBelt = 0.0;
  float helixWake = 0.0;
  float voiceAmt = clamp(uAudioLevel * 1.55, 0.0, 1.55);
  float dRipple = 2.0;
  float voiceBurst = 0.0;
  float auraPulse = 0.0;
  if (uHasChar > 0.01 || voiceAmt > 0.005) {
    auraBelt = exp(-pow(max(0.0, dModel - 1.05) * 1.45, 2.0)) * uHasChar;
    float auraWave = 0.5 + 0.5 * sin(dModel * 9.5 - t * 2.15 + uFloatNorm * 1.15);
    helixWake = 0.5 + 0.5 * cos(modAng * 2.0 - t * 1.32 + dModel * 5.2 + sin(dp.y * 4.0 - t * 1.4) * 0.6);
    vec2 ripOrigin = uHasChar > 0.01 ? uCharCenter : vec2(0.5, 0.48);
    vec2 ripVec = (uv - ripOrigin) * vec2(aspect, 1.0);
    dRipple = uHasChar > 0.01 ? dModel : length(ripVec) * 2.35;
    float voiceRings = (0.5 + 0.5 * sin(dRipple * 17.5 - t * 7.8)) * exp(-max(0.0, dRipple - 0.55) * 0.58) * voiceAmt;
    voiceBurst = smoothstep(0.14, 0.92, voiceRings);
    auraPulse = auraBelt * (auraWave * 0.56 + helixWake * 0.44) * (0.72 + voiceAmt * 0.92 + uSwitchPulse * 0.85) + voiceBurst * 1.08;
    vec2 fromCharDir = length(ripVec) > 0.003 ? normalize(ripVec) : vec2(0.0, 1.0);
    dispPx -= fromCharDir * (auraPulse * 2.3 + voiceBurst * 6.8 + uSwitchPulse * auraBelt * 3.0) * uMotionScale;
    col += mix(colA, uAccentWarm, 0.50) * voiceRings * 0.095;
  }

  // (c) Velocity-sensitive magnetic ink cursor eddy (early-skip far pixels where exp(-d^2*14.5) < 0.002 — identical pixels, faster ALU!)
  vec2 ptrUv = uPointer * 0.5 + 0.5;
  vec2 mVec = (uv - ptrUv) * vec2(aspect, 1.0);
  float mDist2 = dot(mVec, mVec);
  float cursorWake = 0.0;
  if (mDist2 < 0.42) {
    float mDist = sqrt(mDist2);
    float pSpeed = clamp(length(uPointerVel) * 0.42, 0.0, 1.25);
    float mEnv = exp(-mDist2 * 14.5);
    vec2 mDir = mDist > 0.002 ? mVec / mDist : vec2(0.0);
    vec2 mTan = vec2(-mDir.y, mDir.x);
    dispPx += (mDir * (1.8 + pSpeed * 4.2) + mTan * (pSpeed * 2.4 * sign(uPointerVel.x + 0.0001))) * mEnv * uMotionScale;
    cursorWake = mEnv * (0.28 + pSpeed * 0.95);
  }

  // (d) Live2D-synced ambient studio breeze silk bands rolling subtly across the print lattice!
  float breezePhase = sin(t * 0.82) * 0.58 + sin(t * 1.95 + 0.7) * 0.28;
  float windBand = 0.5 + 0.5 * sin(p.x * 4.2 - p.y * 2.1 - t * 0.75 + breezePhase * 0.85 + flow1 * 1.6);
  dispPx += vec2(breezePhase * 0.9, sin(p.x * 2.8 + t * 0.5) * 0.55) * windBand * uMotionScale;

  // Subtle right-flank hue preview breath when hovering another talent in the gacha orbital arc!
  float flankZone = smoothstep(0.46, 0.84, uv.x) * smoothstep(0.06, 0.45, uv.y) * smoothstep(0.96, 0.55, uv.y) * uStandMix;
  float hoverGlow = flankZone * uHoverMix;
  col += uHoverTint * hoverGlow * (0.045 + 0.03 * silk);

  // Feather dot radius smoothly along cutouts AND let voice/click halftone star-ripples breathe visibly across ALL modes!
  float rippleMask = clamp(max(emptyMask, max(voiceBurst * 0.52 * smoothstep(0.35, 1.05, dRipple), rippleCrest * 0.56)), 0.0, 1.0);
  float energyBoost = auraPulse * 0.095 + voiceBurst * 0.165 + rippleCrest * 0.16 + cursorWake * 0.065 + (windBand - 0.5) * 0.032 + hoverGlow * 0.045;
  float baseR = 0.225 + energyBoost;
  float dotRadius = clamp(baseR, 0.06, 0.45) * smoothstep(0.02, 0.92, rippleMask);
  if (dotRadius > 0.012) {
    // Morph circular dots into crisp 4-point anime ink diamonds right along high-energy & voice-sample crests!
    float starMorph = smoothstep(0.24, 0.86, auraPulse * 0.82 + voiceBurst * 1.38 + rippleCrest * 1.25 + cursorWake * 0.65);
    float dots = livingScreentone(gl_FragCoord.xy + dispPx, 9.0, dotRadius, starMorph);
    if (dots > 0.001) {
      vec3 dotTint = mix(mix(colB, vec3(0.80, 0.82, 0.92), 0.38), mix(colA, uAccentWarm, voiceBurst * 0.62), clamp(0.30 + 0.28 * silk + auraPulse * 0.42 + voiceBurst * 0.48, 0.0, 1.0));
      dotTint = mix(dotTint, uHoverTint, clamp(hoverGlow * 0.68, 0.0, 0.7));
      dotTint = mix(dotTint, uAccentWarm, clamp(rippleCrest * 0.56 + cursorWake * 0.28 + helixWake * auraBelt * 0.24, 0.0, 0.68));
      float dotAlpha = 0.056 + 0.024 * silk + auraPulse * 0.068 + voiceBurst * 0.065 + rippleCrest * 0.125 + cursorWake * 0.045 + hoverGlow * 0.042;
      col += dotTint * dots * rippleMask * dotAlpha;
    }
  }

  // Whisper-thin anime concentric ripple echo rings pulsing organically outside the character cocoon across all modes
  if (uHasChar > 0.05 && (uStandMix > 0.05 || voiceAmt > 0.04)) {
    float spd = mix(0.18, 0.48, clamp(voiceAmt, 0.0, 1.0));
    float phA = fract(t * spd);
    float echoA = exp(-pow((dModel - (1.06 + phA * 0.92)) * 24.0, 2.0)) * (1.0 - phA);
    float echoMask = smoothstep(0.10, 0.82, rippleMask) * (0.45 + 0.55 * helixWake);
    float vis = max(uStandMix * 0.042, voiceAmt * 0.088) + uSwitchPulse * 0.08 * uStandMix;
    col += mix(colA, mix(colB, uAccentWarm, voiceBurst * 0.55), helixWake) * echoA * echoMask * vis;
  }

  // Subtle calm colored tide wave on stage/talent switch (no harsh white flash!)
  float wipeAmt = clamp(abs(uStageVel) * 0.12 + uSwitchPulse * 0.32, 0.0, 0.38);
  if (wipeAmt > 0.008) {
    float waveY = -0.65 + (1.0 - uSwitchPulse) * 1.38 + sin(p.x * 4.0 + t * 2.0) * 0.06;
    float sweep = exp(-abs(p.y - waveY) * 6.0);
    col += mix(colA, colB, 0.45) * sweep * wipeAmt * 0.26;
  }

  // Soft directional editorial contrast veil on text pages
  if (uTextSide < -0.5) {
    col *= (1.0 - smoothstep(0.58, 0.04, uv.x) * 0.32);
  } else if (uTextSide > 0.5) {
    col *= (1.0 - smoothstep(0.42, 0.96, uv.x) * 0.32);
  } else if (uStandMix < 0.5) {
    col *= 0.86;
  }

  float vig = smoothstep(1.66, mix(0.32, 0.24, formMix), radialDist);
  col *= mix(mix(0.68, 0.54, formMix), 1.0, vig);

  float dither = (hash12(gl_FragCoord.xy + fract(uTime) * 17.0) - 0.5) / 255.0;
  col = clamp(col + dither, 0.0, 1.0);
  fragColor = vec4(col, 1.0);
}
`;

// 4x RGSS Supersampled Tri-Channel WebGL2 Outer-Wing Editorial Typography Shader
// Desktop places monumental shaded EN (G) in the top-left negative-space wing and monumental JP calligraphy (R)
// in the diagonal bottom-right wing above VIEW PROFILE (with graphic accent strokes in B) — ZERO model occlusion, ZERO box seams!
const HERO_TYPE_FRAG = /* glsl */ `
precision highp float;
in vec2 vUv;

uniform sampler2D uTypeTex;
uniform vec2 uTexSize;
uniform vec2 uResolution;
uniform vec4 uRectEn;      // x: left, y: top, z: width, w: height (normalized screen 0..1, y=0 TOP)
uniform vec4 uRectJp;      // x: left, y: top, z: width, w: height (normalized screen 0..1, y=0 TOP)
uniform vec4 uEnLine;      // x: xStart, y: xEnd1 (first name), z: xEnd2 (surname), w: isStacked (1 or 0)
uniform vec4 uJpLine;      // x: splitX (gutter), y: splitY (row seam), z: pocketX (left edge), w: layout mode (1=1+2, 2=2char, 3=grid)
uniform float uWingMode;   // 1.0 = outer desktop wings (EN top-left, JP bottom-right), 0.0 = portrait centered fallback
uniform float uLowPower;   // 1.0 = lightweight 1-tap mipmapped path for integrated/mobile GPUs (~3.5x less texture bandwidth!)
uniform float uTime;
uniform float uAlpha;
uniform float uMotionScale;
uniform float uAudioLevel;
uniform vec2 uPointer;
uniform vec4 uArcBounds;   // top-down screen 0..1: x=cx, y=cy, z=rxRail, w=ryRail
uniform float uHasLeftArc; // 1.0 when optional 2nd left 6-slot arc is active
uniform float uOuterPadX;  // outer tooth thickness normalized X for safety feather
uniform float uOuterPadY;  // outer tooth thickness normalized Y for safety feather
uniform vec3 uAccentA;
uniform vec3 uAccentB;
uniform vec3 uAccentWarm;

out vec4 fragColor;

float flow2d(vec2 p, float t) {
  float a = sin(p.x * 2.4 + sin(p.y * 2.1 - t * 0.92) * 0.82);
  float b = cos(p.y * 3.0 - t * 1.18 + sin(p.x * 2.5 + t * 0.62) * 0.72);
  return 0.5 + 0.5 * (a * 0.56 + b * 0.44);
}

// 4x Rotated Grid Supersampling with explicit textureLod() -> ZERO 2x2 quad-derivative mipmap seam box!
vec3 sampleRGSSLod(vec2 uv, vec2 duv, float lod) {
  vec3 s = vec3(0.0);
  s += textureLod(uTypeTex, uv + vec2(-0.375, -0.125) * duv, lod).rgb;
  s += textureLod(uTypeTex, uv + vec2( 0.375,  0.125) * duv, lod).rgb;
  s += textureLod(uTypeTex, uv + vec2( 0.125, -0.375) * duv, lod).rgb;
  s += textureLod(uTypeTex, uv + vec2(-0.125,  0.375) * duv, lod).rgb;
  return s * 0.25;
}

float softRectMask(vec2 uv) {
  vec2 e = smoothstep(vec2(0.004), vec2(0.032), uv) * smoothstep(vec2(0.996), vec2(0.968), uv);
  return e.x * e.y;
}

float wrapAngle(float a) {
  return mod(a + 3.14159265, 6.28318530) - 3.14159265;
}

// Analytic tilted elliptical crescent-blade & bowed inner harmonic silk chord (true pixel distance, zero ±PI wrap seam!)
// Returns vec4(mainBlade, innerHarmonic, softCorona, arcParamS)
vec4 evalOrbitalCrescent(
  vec2 pPx,
  vec2 centerPx,
  vec2 radPx,
  float rotRad,
  float aMid,
  float aHalf,
  float maxHwPx,
  float knotS,
  float knotEnv
) {
  float cr = cos(rotRad);
  float sr = sin(rotRad);
  vec2 d = pPx - centerPx;
  vec2 loc = vec2(cr * d.x + sr * d.y, -sr * d.x + cr * d.y);

  vec2 q = loc / max(radPx, vec2(12.0));
  float qLen = max(length(q), 1e-4);
  vec2 grad = loc / max(radPx * radPx, vec2(144.0));
  float gLen = max(length(grad) / qLen, 1e-4);
  float distPx = (qLen - 1.0) / gLen; // signed Euclidean distance in pixels (<0 inward, >0 outward)

  float theta = atan(q.y, q.x);
  float relA = wrapAngle(theta - aMid);
  float s = 0.5 + 0.5 * (relA / max(aHalf, 0.25));
  float inSpan = smoothstep(-0.03, 0.14, s) * smoothstep(1.03, 0.86, s);
  if (inSpan < 0.001) return vec4(0.0);

  float sc = clamp(s, 0.0, 1.0);
  float belly = pow(sin(sc * 3.14159265), 0.78);
  float kProx = exp(-pow((sc - knotS) * 4.0, 2.0)) * knotEnv;

  // Tapered main calligraphy crescent blade (vanishing razor needles at both ends, lush swell at belly + moving tide!)
  float hw = maxHwPx * belly + kProx * 0.58 * belly;
  float mainBlade = (1.0 - smoothstep(max(0.0, hw - 0.58), hw + 0.58, abs(distPx))) * inSpan;

  // Bowed secondary inner harmonic silk filament peeling gently inward off the belly (echoes the orbital stage arcs!)
  float bowInset = -7.2 * pow(sin(sc * 3.14159265), 1.15);
  float hwSub = 0.52 * pow(sin(sc * 3.14159265), 0.90);
  float innerHarm = (1.0 - smoothstep(max(0.0, hwSub - 0.52), hwSub + 0.52, abs(distPx - bowInset))) *
    smoothstep(0.06, 0.24, sc) * smoothstep(0.94, 0.76, sc);

  // Smooth, unclipped atmospheric corona hugging the crescent blade (zero hard edge step!)
  float corona = exp(-abs(distPx) * 0.115) * belly * inSpan * (0.26 + 0.56 * kProx);
  return vec4(mainBlade, innerHarm, corona, sc);
}

void main() {
  if (uAlpha < 0.004) discard;

  vec2 sUv = vec2(vUv.x, 1.0 - vUv.y);
  float t = uTime * uMotionScale;
  float aspect = uResolution.x / max(uResolution.y, 1.0);

  // Differential 3D multi-plane depth parallax between opposing editorial wings
  vec2 uvEn = (sUv - uRectEn.xy) / max(uRectEn.zw, vec2(0.001)) + vec2(uPointer.x * 0.011, uPointer.y * 0.010) * uMotionScale;
  vec2 uvJp = (sUv - uRectJp.xy) / max(uRectJp.zw, vec2(0.001)) + vec2(uPointer.x * -0.009, uPointer.y * -0.008) * uMotionScale;

  float mEn = softRectMask(uvEn);
  float mJp = softRectMask(uvJp);
  if (mEn < 0.001 && mJp < 0.001) discard;

  float rotC = 0.70710678;
  vec2 htP = vec2(gl_FragCoord.x * rotC - gl_FragCoord.y * rotC, gl_FragCoord.x * rotC + gl_FragCoord.y * rotC) / 5.8;
  float htDot = 1.0 - smoothstep(0.14, 0.31, length(fract(htP) - 0.5));

  float silkA = flow2d(vUv * vec2(aspect * 2.5, 2.5) + vec2(0.0, -t * 0.22), t * 0.70);
  float silkB = flow2d(vUv * vec2(aspect * 4.4, 4.4) + vec2(1.7, -t * 0.34), t * 0.90);
  float sheen = silkA * 0.62 + silkB * 0.38;
  float sweep = exp(-pow(sin((vUv.x * 1.65 - vUv.y * 0.92) * 3.2 - t * 0.48), 2.0) * 14.0);

  vec2 texStep = 1.25 / max(uTexSize, vec2(1.0));
  vec3 outRgb = vec3(0.0);
  float outA = 0.0;

  // 1) JAPANESE CALLIGRAPHY LOCKUP (R channel + asymmetric Orbital Eclipse Enso Crescent with 3D over/under interlock & cel-depth!)
  if (mJp > 0.001) {
    vec2 rectPxJ = max(uRectJp.zw * uResolution, vec2(1.0));
    vec2 tppJ = uTexSize / rectPxJ;
    float lodJ = clamp(log2(max(tppJ.x, tppJ.y)) - 0.55, 0.0, 2.2);
    vec2 gJp = vec2(clamp(uvJp.x, 0.0, 1.0), 1.0 - clamp(uvJp.y, 0.0, 1.0));
    vec3 sampJ = (uLowPower > 0.5 ? textureLod(uTypeTex, gJp, lodJ).rgb : sampleRGSSLod(gJp, 1.0 / rectPxJ, lodJ)) * mJp;
    float aJp = sampJ.r;

    float jpMode = uJpLine.w;
    float jpPocketX = uJpLine.z;
    // Seamless fade-in -> glide -> fade-out -> quiet rest window (ZERO abrupt jump when wrapping!)
    float jpCycle = fract(t * 0.088 + 0.34);
    float jpKnotS = mix(-0.34, 1.34, smoothstep(0.0, 0.84, jpCycle));
    float jpEnv = smoothstep(0.0, 0.16, jpCycle) * smoothstep(0.84, 0.62, jpCycle);
    vec4 cres = vec4(0.0);
    float cresOver = 0.0;
    float cresPulse = 0.0;
    vec3 cresCol = uAccentWarm;

    if (uWingMode > 0.5 && jpMode > 0.5) {
      // Subtle floating depth parallax relative to the kanji cel-plane
      vec2 uvArcJ = uvJp + vec2(uPointer.x * 0.0055, uPointer.y * 0.0045) * uMotionScale;
      vec2 pJ = uvArcJ * rectPxJ;
      float spanW = clamp(0.94 - jpPocketX, 0.34, 0.84);
      float cX = clamp(jpPocketX + spanW * 0.50, 0.36, 0.66);
      float cY = 0.515;
      float rX = min(spanW * 0.46, min(cX - 0.08, 0.93 - cX));
      float rY = 0.365;

      // Layout-aware asymmetric crescent sweep that cradles each name's natural negative-space ma pocket!
      float rotR = -0.20;
      float aMid = -2.38;   // mode 1 (1+2, e.g. 雫/星見, 霙/雪乃): lush belly sweeps through empty upper-left pocket!
      float aHalf = 1.62;
      if (jpMode > 1.5 && jpMode < 2.5) {
        // mode 2 (2-char staggered, e.g. 鈴/屍): cradles open lower-left pocket beneath 1st kanji, sweeps up to 2nd!
        rotR = 0.24;
        aMid = 2.18;
        aHalf = 1.66;
        cY = 0.505;
        rX = min(spanW * 0.48, min(cX - 0.07, 0.93 - cX));
      } else if (jpMode > 2.5) {
        // mode 3 (4+ char grid): wide sweeping diagonal moon crescent cradling left & bottom contours
        rotR = -0.18;
        aMid = 2.40;
        aHalf = 1.62;
      }
      aMid += (uPointer.x * 0.07 - uPointer.y * 0.05) * uMotionScale;

      cres = evalOrbitalCrescent(
        pJ,
        vec2(cX, cY) * rectPxJ,
        vec2(max(0.20, rX), rY) * rectPxJ,
        rotR,
        aMid,
        aHalf,
        2.15,
        jpKnotS,
        jpEnv
      );
      cresPulse = exp(-pow((cres.w - jpKnotS) * 4.0, 2.0)) * jpEnv;
      cresCol = mix(mix(uAccentA, uAccentB, 0.26), mix(uAccentWarm, vec3(1.0), 0.78), 0.44 + 0.56 * cresPulse);

      // Full orbital crescent stays strictly BEHIND the kanji and feathers cleanly where glyph ink meets it (ZERO letter clipping!)
      float jpBehindFade = 1.0 - smoothstep(0.04, 0.50, aJp) * 0.72;
      float backInk = max(cres.x, cres.y * 0.54) * mJp * jpBehindFade;
      float backGlow = cres.z * 0.48 * mJp * (0.45 + 0.55 * jpBehindFade);
      if (backInk > 0.003 || backGlow > 0.003) {
        vec3 bgCol = mix(uAccentA, cresCol, clamp(backInk / max(backInk + backGlow, 1e-4), 0.0, 1.0));
        outRgb = bgCol;
        outA = clamp(backInk * (0.64 + 0.34 * cresPulse + uAudioLevel * 0.12) + backGlow * 0.44, 0.0, 0.90);
      }

      // Delicate parallax 1px ghost-serif cel-contour echo peeking behind kanji near the crescent light (skipped on low-power GPUs)
      if (uLowPower < 0.5 && aJp < 0.92) {
        vec2 gOff = clamp(gJp + vec2(-0.011 - uPointer.x * 0.006, 0.014 + uPointer.y * 0.005), 0.0, 1.0);
        float gc = textureLod(uTypeTex, gOff, lodJ + 0.15).r;
        float gx = textureLod(uTypeTex, gOff + vec2(texStep.x * 1.4, 0.0), lodJ + 0.15).r;
        float gy = textureLod(uTypeTex, gOff + vec2(0.0, texStep.y * 1.4), lodJ + 0.15).r;
        float ghostRim = clamp(length(vec2(gc - gx, gc - gy)) * 1.35, 0.0, 1.0) * (1.0 - aJp) * mJp;
        float ghostVis = (0.14 + 0.34 * cres.z + 0.18 * sweep) * ghostRim;
        if (ghostVis > 0.006) {
          vec3 ghCol = mix(uAccentA, uAccentWarm, 0.55 + 0.35 * cresPulse);
          float inv = 1.0 - ghostVis;
          outRgb = (ghCol * ghostVis + outRgb * outA * inv) / max(ghostVis + outA * inv, 1e-4);
          outA = ghostVis + outA * inv;
        }
      }
    }

    if (uLowPower < 0.5) {
      float shJp = textureLod(uTypeTex, clamp(gJp + vec2(-0.0045, 0.012), 0.0, 1.0), lodJ + 0.7).r * mJp;
      if (shJp > 0.01) {
        float shA = shJp * 0.44;
        float inv = 1.0 - shA;
        outRgb = (vec3(0.012, 0.013, 0.026) * shA + outRgb * outA * inv) / max(shA + outA * inv, 1e-4);
        outA = shA + outA * inv;
      }
    }
    if (aJp > 0.004) {
      float jpBevel = 0.0;
      float jpEdge = 0.0;
      if (uLowPower < 0.5) {
        float jL = textureLod(uTypeTex, gJp - vec2(texStep.x, 0.0), lodJ).r;
        float jR = textureLod(uTypeTex, gJp + vec2(texStep.x, 0.0), lodJ).r;
        float jU = textureLod(uTypeTex, gJp + vec2(0.0, texStep.y), lodJ).r;
        float jD = textureLod(uTypeTex, gJp - vec2(0.0, texStep.y), lodJ).r;
        jpBevel = clamp((jD - jU) * 0.62 + (jR - jL) * 0.42, 0.0, 1.0);
        jpEdge = clamp(length(vec2(jR - jL, jU - jD)) * 0.80, 0.0, 1.0);
      }

      // Luminous sculpted Mincho satin-pearl shading + directional bounce-light caught from the orbiting eclipse crescent!
      float vGrad = smoothstep(0.98, 0.04, uvJp.y);
      float diagLit = clamp(0.45 + (1.0 - uvJp.y) * 0.42 + uvJp.x * 0.22 + (silkA - 0.5) * 0.26, 0.0, 1.0);
      vec3 jBase = mix(mix(uAccentB, uAccentA, 0.56), vec3(0.84, 0.86, 0.94), 0.16);
      vec3 jMid  = mix(uAccentA, uAccentWarm, 0.52);
      vec3 jHigh = mix(uAccentWarm, vec3(0.99, 0.98, 1.0), 0.56);
      vec3 jCol = mix(jBase, jMid, smoothstep(0.08, 0.60, diagLit));
      jCol = mix(jCol, jHigh, smoothstep(0.52, 0.98, diagLit) * 0.72);

      float rimKiss = cres.z * (0.45 + 0.75 * cresPulse);
      jCol += mix(uAccentWarm, vec3(1.0), 0.44) * (
        sweep * (0.13 + uAudioLevel * 0.14) +
        jpBevel * 0.44 +
        jpEdge * (0.10 + rimKiss * 0.55) +
        rimKiss * (0.34 + uAudioLevel * 0.16)
      );
      float htMask = smoothstep(0.62, 0.96, uvJp.y) * (1.0 - uLowPower);
      jCol = mix(jCol, jCol * (0.88 + 0.18 * htDot), htMask * 0.36);

      float jpAlpha = aJp * mix(0.78, mix(0.72, 0.95, uWingMode), vGrad * 0.64 + sheen * 0.36);
      float inv = 1.0 - jpAlpha;
      outRgb = (jCol * jpAlpha + outRgb * outA * inv) / max(jpAlpha + outA * inv, 1e-4);
      outA = jpAlpha + outA * inv;
    }
  }

  // 2) ENGLISH EDITORIAL LOCKUP (G channel + paired opposing Orbital Eclipse Crescent mirroring bottom-right JP Enso!)
  // ZERO wiggly water-ripple reflection, ZERO strikethrough dashes, pure razor-crisp paired anime typography!
  if (mEn > 0.001) {
    vec2 rectPxE = max(uRectEn.zw * uResolution, vec2(1.0));
    vec2 tppE = uTexSize / rectPxE;
    float lodE = clamp(log2(max(tppE.x, tppE.y)) - 0.55, 0.0, 2.2);
    vec2 gEn = vec2(clamp(uvEn.x, 0.0, 1.0), 1.0 - clamp(uvEn.y, 0.0, 1.0));
    vec3 sampE = (uLowPower > 0.5 ? textureLod(uTypeTex, gEn, lodE).rgb : sampleRGSSLod(gEn, 1.0 / rectPxE, lodE)) * mEn;
    float aEn = sampE.g;

    float ex0 = uEnLine.x;
    float ex1 = uEnLine.y;
    float ex2 = uEnLine.z;
    float isStack = uEnLine.w;
    float exSpan = max(ex1, ex2);

    // Seamless fade-in -> glide -> dissolve -> quiet rest window (ZERO abrupt snap back to start!)
    float enCycle = fract(t * 0.092);
    float enKnotS = mix(-0.34, 1.34, smoothstep(0.0, 0.84, enCycle));
    float enEnv = smoothstep(0.0, 0.16, enCycle) * smoothstep(0.84, 0.62, enCycle);
    vec4 eCres = vec4(0.0);
    float eCresOver = 0.0;
    float eCresPulse = 0.0;
    vec3 eCresCol = uAccentWarm;

    if (uWingMode > 0.5 && exSpan > 0.06) {
      // Opposing diagonal mirror counterpart to JP's upper-left Enso crescent: cradles EN's lower-right pocket facing the model!
      vec2 uvArcE = uvEn + vec2(uPointer.x * -0.0055, uPointer.y * -0.0045) * uMotionScale;
      vec2 pE = uvArcE * rectPxE;
      float spanW = clamp(exSpan - ex0, 0.28, 0.84);
      float cX = clamp(ex0 + spanW * 0.52, 0.30, 0.60);
      float cY = isStack > 0.5 ? 0.50 : 0.49;
      float rX = min(spanW * 0.48, min(cX - 0.06, 0.93 - cX));
      float rY = isStack > 0.5 ? 0.355 : 0.31;
      // Wide lower-right arc (+0.74 rad, exact opposing reflection of JP's -2.38 rad!) tilted softly to echo italic energy
      float aMidE = 0.74 + (-uPointer.x * 0.07 + uPointer.y * 0.05) * uMotionScale;
      eCres = evalOrbitalCrescent(
        pE,
        vec2(cX, cY) * rectPxE,
        vec2(max(0.20, rX), rY) * rectPxE,
        -0.16,
        aMidE,
        1.56,
        1.95,
        enKnotS,
        enEnv
      );
      eCresPulse = exp(-pow((eCres.w - enKnotS) * 4.0, 2.0)) * enEnv;
      eCresCol = mix(mix(uAccentB, uAccentA, 0.52), mix(uAccentWarm, vec3(1.0), 0.78), 0.44 + 0.56 * eCresPulse);

      // Full orbital crescent stays strictly BEHIND the English letters and fades gently behind solid glyphs (ZERO clipping on long names!)
      float enBehindFade = 1.0 - smoothstep(0.04, 0.50, aEn) * 0.72;
      float backInkE = max(eCres.x, eCres.y * 0.52) * mEn * enBehindFade;
      float backGlowE = eCres.z * 0.46 * mEn * (0.45 + 0.55 * enBehindFade);
      if (backInkE > 0.003 || backGlowE > 0.003) {
        vec3 bgColE = mix(uAccentA, eCresCol, clamp(backInkE / max(backInkE + backGlowE, 1e-4), 0.0, 1.0));
        float bgAE = clamp(backInkE * (0.62 + 0.34 * eCresPulse + uAudioLevel * 0.12) + backGlowE * 0.40, 0.0, 0.90);
        float inv = 1.0 - bgAE;
        outRgb = (bgColE * bgAE + outRgb * outA * inv) / max(bgAE + outA * inv, 1e-4);
        outA = bgAE + outA * inv;
      }

      // Crisp 1px parallax ghost-contour cel-plate twin behind FIRSTNAME (skipped on low-power GPUs)
      if (uLowPower < 0.5 && uvEn.y < 0.56 && aEn < 0.92) {
        vec2 gOffE = clamp(gEn + vec2(-0.009 - uPointer.x * 0.006, 0.013 + uPointer.y * 0.005), 0.0, 1.0);
        float ec = textureLod(uTypeTex, gOffE, lodE + 0.15).g;
        float ex = textureLod(uTypeTex, gOffE + vec2(texStep.x * 1.4, 0.0), lodE + 0.15).g;
        float ey = textureLod(uTypeTex, gOffE + vec2(0.0, texStep.y * 1.4), lodE + 0.15).g;
        float gRimE = clamp(length(vec2(ec - ex, ec - ey)) * 1.35, 0.0, 1.0) * (1.0 - aEn) * smoothstep(0.55, 0.44, uvEn.y) * mEn;
        float gVisE = gRimE * (0.12 + 0.32 * eCres.z + 0.14 * sweep);
        if (gVisE > 0.006) {
          vec3 geCol = mix(uAccentA, uAccentWarm, 0.50 + 0.42 * eCresPulse);
          float inv = 1.0 - gVisE;
          outRgb = (geCol * gVisE + outRgb * outA * inv) / max(gVisE + outA * inv, 1e-4);
          outA = gVisE + outA * inv;
        }
      }
    }

    if (uLowPower < 0.5) {
      float shEn = textureLod(uTypeTex, clamp(gEn + vec2(-0.004, 0.014), 0.0, 1.0), lodE + 0.7).g * mEn;
      if (shEn > 0.01) {
        float shA = shEn * 0.46;
        float inv = 1.0 - shA;
        outRgb = (vec3(0.010, 0.012, 0.025) * shA + outRgb * outA * inv) / max(shA + outA * inv, 1e-4);
        outA = shA + outA * inv;
      }
    }
    if (aEn > 0.004) {
      float enBevel = 0.0;
      float enEdge = 0.0;
      if (uLowPower < 0.5) {
        float eL = textureLod(uTypeTex, gEn - vec2(texStep.x, 0.0), lodE).g;
        float eR = textureLod(uTypeTex, gEn + vec2(texStep.x, 0.0), lodE).g;
        float eU = textureLod(uTypeTex, gEn + vec2(0.0, texStep.y), lodE).g;
        float eD = textureLod(uTypeTex, gEn - vec2(0.0, texStep.y), lodE).g;
        enBevel = clamp((eD - eU) * 0.65 + (eR - eL) * 0.45, 0.0, 1.0);
        enEdge = clamp(length(vec2(eR - eL, eU - eD)) * 0.80, 0.0, 1.0);
      }

      // Unified sculpted satin-pearl metallic gradient matching JP Enso harmony (crisp bright contrast across both rows!)
      float isUpper = 1.0 - smoothstep(0.49, 0.61, uvEn.y);
      float isLower = (1.0 - isUpper) * isStack;
      float diagLitE = clamp(0.44 + (1.0 - uvEn.y) * 0.38 + (1.0 - uvEn.x) * 0.20 + (silkA - 0.5) * 0.24, 0.0, 1.0);
      vec3 upperCol = mix(mix(uAccentA, vec3(0.92, 0.94, 0.99), 0.52), mix(uAccentWarm, vec3(1.0), 0.72), smoothstep(0.22, 0.90, diagLitE));

      // Smooth seamless horizontal sheen sweeping gracefully across the surname in tandem with the orbiting crescent
      float subS = (uvEn.x - ex0) / max(ex2 - ex0, 0.14);
      float subCyc = fract(t * 0.092 - 0.08);
      float subK = mix(-0.34, 1.34, smoothstep(0.0, 0.84, subCyc));
      float subEnv = smoothstep(0.0, 0.16, subCyc) * smoothstep(0.84, 0.62, subCyc);
      float subGlow = isLower * exp(-pow((clamp(subS, -0.35, 1.35) - subK) * 3.8, 2.0)) * subEnv * uWingMode;

      vec3 lowerBase = mix(mix(uAccentB, uAccentA, 0.58), mix(uAccentWarm, vec3(0.96, 0.97, 1.0), 0.52), 0.54 + 0.30 * silkB);
      vec3 lowerCol = mix(lowerBase, mix(uAccentWarm, vec3(1.0), 0.72), clamp(subGlow * 0.65, 0.0, 0.76));
      vec3 enCol = mix(lowerCol, upperCol, isUpper);

      float rimKissE = eCres.z * (0.42 + 0.72 * eCresPulse);
      enCol += mix(uAccentWarm, vec3(1.0), 0.46) * (
        sweep * (0.14 + uAudioLevel * 0.14) +
        enBevel * 0.42 +
        enEdge * (0.10 + rimKissE * 0.52 + subGlow * 0.36) +
        rimKissE * (0.30 + uAudioLevel * 0.16) +
        subGlow * (0.24 + uAudioLevel * 0.12)
      );
      float htMask = smoothstep(0.68, 0.94, uvEn.y) * (1.0 - uLowPower);
      enCol = mix(enCol, enCol * (0.90 + 0.16 * htDot), htMask * 0.24);

      float enAlpha = aEn * mix(0.86, mix(0.80, 0.97, uWingMode), max(isUpper * 0.68 + diagLitE * 0.32, subGlow * 0.72));
      float inv = 1.0 - enAlpha;
      outRgb = (enCol * enAlpha + outRgb * outA * inv) / max(enAlpha + outA * inv, 1e-4);
      outA = enAlpha + outA * inv;
    }
  }

  // Outer-Arc Safety Mask (desktop): gracefully dissolves any glyph tip only on sides that actually have an orbital arc!
  if (uWingMode > 0.5 && uArcBounds.z > 0.02 && uArcBounds.w > 0.02 && (sUv.x >= 0.5 || uHasLeftArc > 0.5)) {
    vec2 outerR = uArcBounds.zw + vec2(uOuterPadX, uOuterPadY);
    float dOut = length((sUv - uArcBounds.xy) / max(outerR, vec2(0.05)));
    float safeOut = smoothstep(0.99, 1.07, dOut);
    outA *= mix(0.35 + 0.65 * htDot, 1.0, safeOut) * safeOut;
  }

  float finalA = clamp(outA, 0.0, 0.94) * uAlpha;
  if (finalA < 0.003) discard;
  fragColor = vec4(outRgb, finalA);
}
`;

// FRAMELESS MAGICAL BACK-HALF COCOON (`THREE.BackSide`, behind Live2D!)
const BACK_COCOON_VERT = /* glsl */ `
uniform float uTime;
uniform float uHalfHeight;
uniform float uSwitchPulse;
uniform vec2 uPointer;
uniform float uMotionScale;

out vec3 vNormalW;
out vec3 vPosW;
out vec3 vLocalPos;

void main() {
  float t = uTime * uMotionScale;
  vec3 pos = position;
  float ny = clamp(pos.y / max(uHalfHeight, 0.01), -1.0, 1.0);
  float ang = atan(pos.z, pos.x);

  float w1 = sin(ny * 3.8 - t * 1.55 + ang * 2.0);
  float w2 = cos(ny * 6.4 - t * 2.30 - ang * 3.0);
  pos.xz *= (1.0 + (w1 * 0.044 + w2 * 0.022) * (1.0 + uSwitchPulse * 1.1));
  pos.x += sin(ny * 2.1 - t * 0.90) * 0.026 + uPointer.x * (ny + 0.4) * 0.032;

  vLocalPos = pos;
  vec4 wp = modelMatrix * vec4(pos, 1.0);
  vPosW = wp.xyz;
  vNormalW = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const BACK_COCOON_FRAG = /* glsl */ `
precision highp float;
in vec3 vNormalW;
in vec3 vPosW;
in vec3 vLocalPos;

uniform vec3 uAccentA;
uniform vec3 uAccentB;
uniform vec3 uAccentWarm;
uniform float uTime;
uniform float uAlpha;
uniform float uSwitchPulse;
uniform float uAudioLevel;
uniform float uHalfHeight;
uniform float uMotionScale;

out vec4 fragColor;

float fluidNoise(vec3 p, float t) {
  float a = atan(p.z, p.x);
  vec2 cs = vec2(cos(a), sin(a));
  float y = p.y;
  float f1 = sin(y * 2.9 - t * 1.45 + cs.x * 2.1 + cs.y * 1.7);
  float f2 = sin(y * 5.2 - t * 2.35 - cs.x * 3.2 + cs.y * 2.7 + f1 * 0.95);
  float f3 = cos(y * 8.6 - t * 3.15 + cs.x * 4.5 - cs.y * 4.0 + f2 * 0.78);
  return 0.5 + 0.5 * (f1 * 0.48 + f2 * 0.34 + f3 * 0.18);
}

void main() {
  vec3 N = normalize(vNormalW);
  vec3 V = normalize(cameraPosition - vPosW);
  float ndv = abs(dot(N, V));
  float t = uTime * uMotionScale;
  float ny = clamp(vLocalPos.y / max(uHalfHeight, 0.01), -1.0, 1.0);
  float ang = atan(vLocalPos.z, vLocalPos.x);

  float noFrameMask = smoothstep(0.02, 0.50, ndv) * smoothstep(0.95, 0.54, abs(ny));

  float f1 = fluidNoise(vLocalPos, t);
  float f2 = fluidNoise(vec3(-vLocalPos.x * 1.2, vLocalPos.y * 1.35 + 1.9, vLocalPos.z * 1.2), t * 1.12 + 2.4);
  float mist = f1 * 0.58 + f2 * 0.42;

  float auraShell = exp(-pow((ndv - 0.54) * 2.6, 2.0)) * (0.18 + 0.62 * mist);

  float h1 = sin(ang + ny * 3.0 - t * 1.32 + sin(ny * 4.2 - t * 1.65) * 0.34);
  float h2 = sin(ang - ny * 2.5 + t * 1.08 + 2.15 + cos(ny * 3.6 + t * 1.4) * 0.30);
  float h3 = sin(ang * 2.0 + ny * 2.2 - t * 0.88 + 4.0);
  float r1 = exp(-pow(h1 * mix(7.6, 4.4, f1), 2.0)) * (0.45 + 0.55 * f1) * smoothstep(-0.92, -0.42, ny) * smoothstep(0.92, 0.38, ny);
  float r2 = exp(-pow(h2 * mix(8.2, 4.8, f2), 2.0)) * (0.45 + 0.55 * f2) * smoothstep(-0.88, -0.35, ny) * smoothstep(0.88, 0.30, ny);
  float r3 = exp(-pow(h3 * 9.8, 2.0)) * f1 * f2 * 0.55 * smoothstep(-0.82, -0.20, ny) * smoothstep(0.82, 0.25, ny);

  // Subtle rich pearl-tint from model palette (NO cheap rainbow glare!)
  vec3 irid = 0.5 + 0.5 * cos(6.28318 * (ndv * 0.8 + mist * 0.36 + t * 0.06 + vec3(0.0, 0.28, 0.60)));
  vec3 colA = mix(uAccentA, mix(irid, uAccentWarm, 0.55), 0.16);
  vec3 colB = mix(uAccentB, mix(irid, uAccentWarm, 0.45), 0.18);

  float flareY = -1.1 + (1.0 - uSwitchPulse) * 2.25;
  float flare = exp(-pow((ny - flareY) * 3.8, 2.0)) * uSwitchPulse * (0.30 + 0.70 * mist);

  float pulse = 1.0 + uAudioLevel * 0.30 + uSwitchPulse * 0.42;
  vec3 col = mix(colA, colB, 0.5 + 0.4 * ny) * (auraShell * 0.25 + flare * 0.40);
  col += colA * r1 * 0.24;
  col += colB * r2 * 0.21;
  col += mix(uAccentWarm, colA, 0.55) * r3 * 0.22;
  col *= pulse * noFrameMask;

  float alpha = clamp((auraShell * 0.28 + r1 * 0.26 + r2 * 0.23 + r3 * 0.18 + flare * 0.34) * noFrameMask, 0.0, 0.56) * uAlpha;
  if (alpha < 0.003) discard;
  fragColor = vec4(col * alpha, alpha);
}
`;

// Soft Magical Floor Cloud & Height-Synced Contact Shadow
const AURA_FLOOR_VERT = /* glsl */ `
out vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const AURA_FLOOR_FRAG = /* glsl */ `
precision highp float;
in vec2 vUv;

uniform vec3 uAccentA;
uniform vec3 uAccentB;
uniform vec3 uAccentWarm;
uniform float uTime;
uniform float uAlpha;
uniform float uSwitchPulse;
uniform float uFloatNorm;
uniform float uMotionScale;

out vec4 fragColor;

void main() {
  vec2 q = (vUv - 0.5) * 2.0;
  float r = length(q);
  if (r > 1.0) discard;

  float t = uTime * uMotionScale;
  float ang = atan(q.y, q.x);

  float s1 = 0.5 + 0.5 * sin(ang * 3.0 - t * 1.15 + r * 4.6);
  float s2 = 0.5 + 0.5 * cos(ang * 5.0 + t * 0.88 - r * 5.8);
  float cloud = s1 * 0.56 + s2 * 0.44;

  float mist = exp(-r * r * (3.1 - uFloatNorm * 0.25)) * (0.36 + 0.58 * cloud);
  float swirlWisp = exp(-pow((r - (0.44 + (cloud - 0.5) * 0.20)) * 3.0, 2.0)) * cloud * 0.48;
  float outerFade =
    smoothstep(0.92, 0.22, r) *
    smoothstep(0.02, 0.24, vUv.y) *
    smoothstep(0.98, 0.76, vUv.y) *
    smoothstep(0.02, 0.24, vUv.x) *
    smoothstep(0.98, 0.76, vUv.x);

  float shScale = 1.0 + uFloatNorm * 0.20;
  vec2 sq = (q / shScale) * vec2(2.2, 3.2);
  float contactShadow = exp(-dot(sq, sq) * 3.2) * (0.74 - uFloatNorm * 0.14);

  vec3 auraCol = mix(uAccentA, uAccentB, s1 * 0.55) * (1.0 + uSwitchPulse * 0.65);
  vec3 col = auraCol * (mist * 0.42 + swirlWisp * 0.38) + uAccentWarm * smoothstep(0.68, 0.98, swirlWisp) * 0.16;
  col = mix(col, vec3(0.008, 0.009, 0.016), contactShadow * 0.88);

  float alpha = clamp(max(contactShadow * 0.68, (mist * 0.30 + swirlWisp * 0.26)), 0.0, 0.72) * outerFade * uAlpha;
  if (alpha < 0.003) discard;
  fragColor = vec4(col, alpha);
}
`;

// Sculpted Faceted Anime 3D Sleeping Crystal Shard Shader (Two-pass inner glass + analytic sub-pixel edge AA!)
const GLASS_ARROW_VERT = /* glsl */ `
in float aEdge;
out vec3 vNormalW;
out vec3 vPosW;
out vec3 vLocalPos;
out float vEdge;

void main() {
  vLocalPos = position;
  vEdge = aEdge;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vPosW = wp.xyz;
  vNormalW = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const GLASS_ARROW_FRAG = /* glsl */ `
precision highp float;
in vec3 vNormalW;
in vec3 vPosW;
in vec3 vLocalPos;
in float vEdge;

uniform vec3 uAccentA;
uniform vec3 uAccentB;
uniform vec3 uAccentWarm;
uniform float uTime;
uniform float uAlpha;
uniform float uHover;
uniform float uPress;
uniform float uPass; // 0.0 = BackSide inner crystal depth, 1.0 = FrontSide faceted frosted glass

out vec4 fragColor;

void main() {
  // Analytic sub-pixel anti-aliasing along razor perimeter edges (eliminates diagonal stair-stepping at any DPR!)
  float edgeFw = max(fwidth(vEdge), 0.0015);
  float edgeAA = smoothstep(0.0, edgeFw * 1.85, vEdge);

  // Blend analytic triangle facet normal with smooth vertex normal, softening right at silhouette perimeter to prevent 2x2 block jaggedness
  vec3 flatN = normalize(cross(dFdx(vPosW), dFdy(vPosW)));
  vec3 smoothN = normalize(vNormalW);
  if (dot(flatN, smoothN) < 0.0) flatN = -flatN;
  float facetAmt = 0.58 * smoothstep(0.02, 0.22, vEdge);
  vec3 N = normalize(mix(smoothN, flatN, facetAmt));
  if (uPass < 0.5) N = -N;

  vec3 V = normalize(cameraPosition - vPosW);
  float ndv = clamp(abs(dot(N, V)), 0.0, 1.0);

  vec3 Lkey = normalize(vec3(-0.34, 0.84, 0.58));
  vec3 Lrim = normalize(vec3(0.48, -0.52, 0.70));
  float keyDiff = max(dot(N, Lkey), 0.0);
  float rimDiff = max(dot(N, Lrim), 0.0);

  vec3 Hkey = normalize(Lkey + V);
  float facetSpec = pow(max(dot(N, Hkey), 0.0), 18.0);
  float fresnel = pow(1.0 - ndv, 1.65);

  // Subtle internal flow current sweeping faster when hovered (no glaring laser sweep!)
  float flowWave = 0.5 + 0.5 * sin(vLocalPos.x * 7.5 + uTime * (1.8 + uHover * 5.2) + abs(vLocalPos.y) * 3.0);
  float tipFocus = smoothstep(0.42, -0.56, vLocalPos.x);
  float spineGlow = exp(-abs(vLocalPos.z) * 1.5) * (0.45 + 0.55 * tipFocus);

  vec3 baseGlass = mix(uAccentB, uAccentA, 0.30 + 0.62 * tipFocus);
  vec3 edgeCol = mix(baseGlass, uAccentWarm, 0.46 + uHover * 0.28);
  float boost = 1.0 + uHover * 0.48 + uPress * 0.45;

  // Three.js AdditiveBlending already multiplies RGB by SRC_ALPHA (do NOT multiply col * a again!)
  if (uPass < 0.5) {
    vec3 col = mix(baseGlass, uAccentWarm, 0.14 + flowWave * 0.12) * (0.28 + 0.30 * tipFocus + 0.18 * rimDiff) * boost;
    float a = clamp((0.18 + fresnel * 0.18 + tipFocus * 0.10) * (1.0 + uHover * 0.34), 0.0, 0.52) * edgeAA * uAlpha;
    if (a < 0.002) discard;
    fragColor = vec4(col, a);
  } else {
    // Translucent frosted anime quartz facets: rich upper plane, soft rose/cool lower plane, crisp silky-AA rim!
    vec3 col = baseGlass * (0.24 + keyDiff * 0.48 + rimDiff * 0.22);
    col += mix(uAccentA, uAccentWarm, 0.38) * flowWave * (0.10 + uHover * 0.22) * spineGlow;
    col += edgeCol * (fresnel * 0.72 + pow(tipFocus, 2.2) * 0.20);
    col += mix(uAccentWarm, vec3(0.97, 0.97, 1.0), 0.28) * facetSpec * (0.32 + uHover * 0.24);
    col = clamp(col * boost, 0.0, 1.18);

    float a = clamp((0.28 + fresnel * 0.46 + keyDiff * 0.14 + facetSpec * 0.16 + uHover * 0.16), 0.0, 0.86) * edgeAA * uAlpha;
    if (a < 0.002) discard;
    fragColor = vec4(col, a);
  }
}
`;

export interface ScreenRectPx {
  left: number;
  top: number;
  width: number;
  height: number;
  cx: number;
  cy: number;
}

export interface CapsuleScreenBounds {
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  feetY: number;
  active: number;
  switchPulse: number;
  arrowLeft: { x: number; y: number; rect: ScreenRectPx };
  arrowRight: { x: number; y: number; rect: ScreenRectPx };
}

export interface AnimeStageState {
  time: number;
  dt: number;
  stage: number;
  stageVel: number;
  mode: SiteMode;
  audioLevel: number;
  pointerX: number;
  pointerY: number;
  charCenterX: number;
  charCenterY: number;
  hasChar: boolean;
  standMix: number;
  showArrows: boolean;
  standHeadFrac: number;
  standFeetFrac: number;
  floatNorm: number;
  textSide: -1 | 0 | 1;
  accentA: string;
  accentB: string;
  accentWarm: string;
  settled: boolean;
}

/** Build a razor-clean custom faceted 3D anime crystal chevron-shard pointing LEFT (-X) with ZERO self-intersecting ExtrudeGeometry bevel creases! */
function createCrystalShardGeometry(): THREE.BufferGeometry {
  // Hand-sculpted closed gem topology: raised front/back crystal spine ridges + slim tapered knife-edge perimeter
  const verts = new Float32Array([
    // Outer perimeter (z = 0, sleek feathered quartz blade edge)
    -0.58,  0.00,  0.00, // 0: sharp leading nose
     0.02,  0.34,  0.00, // 1: upper outer shoulder
     0.38,  0.42,  0.00, // 2: upper swept wingtip
     0.23,  0.22,  0.00, // 3: upper inner return
    -0.06,  0.00,  0.00, // 4: clean recessed inner notch (no bevel pinch!)
     0.23, -0.22,  0.00, // 5: lower inner return
     0.38, -0.42,  0.00, // 6: lower swept wingtip
     0.02, -0.34,  0.00, // 7: lower outer shoulder

    // Front (+Z) sculpted diamond ridge spine
    -0.31,  0.00,  0.145, // 8: front nose crest
     0.06,  0.22,  0.115, // 9: front upper wing crest
     0.25,  0.31,  0.055, // 10: front upper tip facet
     0.06, -0.22,  0.115, // 11: front lower wing crest
     0.25, -0.31,  0.055, // 12: front lower tip facet

    // Back (-Z) sculpted diamond ridge spine
    -0.31,  0.00, -0.145, // 13: back nose crest
     0.06,  0.22, -0.115, // 14: back upper wing crest
     0.25,  0.31, -0.055, // 15: back upper tip facet
     0.06, -0.22, -0.115, // 16: back lower wing crest
     0.25, -0.31, -0.055  // 17: back lower tip facet
  ]);

  const indices = [
    // Front (+Z) outward CCW faces
    0, 8, 1,
    1, 8, 9,
    1, 9, 2,
    2, 9, 10,
    2, 10, 3,
    3, 10, 9,
    3, 9, 4,
    4, 9, 8,
    0, 7, 8,
    7, 11, 8,
    7, 6, 11,
    6, 12, 11,
    6, 5, 12,
    5, 11, 12,
    5, 4, 11,
    4, 8, 11,

    // Back (-Z) outward CCW faces (reversed winding)
    0, 1, 13,
    1, 14, 13,
    1, 2, 14,
    2, 15, 14,
    2, 3, 15,
    3, 14, 15,
    3, 4, 14,
    4, 13, 14,
    0, 13, 7,
    7, 13, 16,
    7, 16, 6,
    6, 16, 17,
    6, 17, 5,
    5, 17, 16,
    5, 16, 4,
    4, 16, 13
  ];

  // Analytic edge distance: 0.0 on knife-edge perimeter (verts 0..7), 1.0 on raised spine crests (verts 8..17)
  const edges = new Float32Array([
    0, 0, 0, 0, 0, 0, 0, 0,
    1, 1, 1, 1, 1,
    1, 1, 1, 1, 1
  ]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
  geo.setAttribute('aEdge', new THREE.BufferAttribute(edges, 1));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  geo.computeBoundingBox();
  return geo;
}

/** Tiny companion floating diamond-prism suspended gracefully inside the crystal chevron notch */
function createMicroPrismGeometry(): THREE.BufferGeometry {
  const verts = new Float32Array([
    -0.14,  0.00,  0.00, // 0: front tip
     0.12,  0.00,  0.00, // 1: rear tail
     0.00,  0.085, 0.00, // 2: top
     0.00, -0.085, 0.00, // 3: bottom
     0.00,  0.00,  0.075,// 4: +Z
     0.00,  0.00, -0.075 // 5: -Z
  ]);
  const edges = new Float32Array([0, 0, 0, 0, 1, 1]);
  const indices = [
    0, 4, 2,  2, 4, 1,  1, 4, 3,  3, 4, 0,
    0, 2, 5,  2, 1, 5,  1, 3, 5,  3, 0, 5
  ];
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
  geo.setAttribute('aEdge', new THREE.BufferAttribute(edges, 1));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  geo.computeBoundingBox();
  return geo;
}

export class AnimeStudioStage {
  private renderer: THREE.WebGLRenderer;
  private orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private perspCam: THREE.PerspectiveCamera;
  private bgScene = new THREE.Scene();
  private typeScene = new THREE.Scene();
  private worldScene = new THREE.Scene();
  private bgMat: THREE.ShaderMaterial;
  private wingCutL = new THREE.Vector4(0.14, 0.76, 0.11, 0.0);
  private wingCutR = new THREE.Vector4(0.86, 0.27, 0.10, 0.0);

  // Dual-channel 4x RGSS mipmapped WebGL2 hero typography
  private typeCanvas: HTMLCanvasElement;
  private typeCtx: CanvasRenderingContext2D | null;
  private typeTex: THREE.CanvasTexture;
  private typeMat: THREE.ShaderMaterial;
  private typeKey = '';
  private typeTargetAlpha = 0;
  private typeSmoothAlpha = 0;
  private typeIsCenter = true;
  private typeIsStacked = false;
  private typeCharOnLeft = false;
  private lastTypeJp = '';
  private lastTypeEn = '';
  private loadedJpFonts = new Set<string>();
  private arcBounds = new THREE.Vector4(0.5, 0.5, 0.0, 0.0);
  private arcHasLeft = false;

  // Frameless magical back cocoon
  private capsuleMesh: THREE.Mesh;
  private floorMesh: THREE.Mesh;
  private capsuleMat: THREE.ShaderMaterial;
  private floorMat: THREE.ShaderMaterial;

  // Two-pass 3D sleeping faceted anime crystal shard arrows + companion micro-prisms + exact raycaster
  private arrowLeftGroup = new THREE.Group();
  private arrowRightGroup = new THREE.Group();
  private arrowPrismL = new THREE.Group();
  private arrowPrismR = new THREE.Group();
  private arrowLeftHitMesh: THREE.Mesh;
  private arrowRightHitMesh: THREE.Mesh;
  private arrowLocalBox: THREE.Box3;
  private arrowMatsL: [THREE.ShaderMaterial, THREE.ShaderMaterial];
  private arrowMatsR: [THREE.ShaderMaterial, THREE.ShaderMaterial];
  private raycaster = new THREE.Raycaster();
  private rayNdc = new THREE.Vector2();
  private boxCorners: THREE.Vector3[] = Array.from({ length: 8 }, () => new THREE.Vector3());

  // Interactive reactive backdrop state (zero per-frame allocations!)
  private ripples: THREE.Vector4[] = Array.from({ length: 4 }, () => new THREE.Vector4(0.5, 0.5, 9.0, 0.0));
  private timerCut = new THREE.Vector4(0.16, 0.16, 0.15, 0.0);
  private uiCut = new THREE.Vector4(0.5, 0.5, 0.44, 0.0);
  private rippleCursor = 0;
  private ptrVelX = 0;
  private ptrVelY = 0;
  private hoverTintCol = new THREE.Color('#695fb4');
  private targetHoverTintCol = new THREE.Color('#695fb4');
  private hoverTintTarget = 0;
  private hoverTintSmooth = 0;

  private arrowHoverL = false;
  private arrowHoverR = false;
  private smoothHoverL = 0;
  private smoothHoverR = 0;
  private pressPulseL = 0;
  private pressPulseR = 0;

  private colA = new THREE.Color('#695fb4');
  private colB = new THREE.Color('#ae5174');
  private colWarm = new THREE.Color('#e1dde3');
  private targetColA = new THREE.Color('#695fb4');
  private targetColB = new THREE.Color('#ae5174');
  private targetColWarm = new THREE.Color('#e1dde3');

  private smoothPtrX = 0;
  private smoothPtrY = 0;
  private switchPulse = 0;
  private smoothStandMix = 0;
  private lastHeadFrac = -1;
  private lastFeetFrac = -1;
  private capsuleCenterY = 0;
  private capsuleScaleXZ = 1;
  private capsuleScaleY = 1;
  private frameIdx = 0;
  private smoothDt = 0.0166;
  private isPortrait = false;
  private isLowPower = false;
  private viewW = window.innerWidth;
  private viewH = window.innerHeight;
  private reduceMotion = false;
  private isTouchMobile = false;
  private hasTopTimer = false;
  private cachedWings: { en: [number, number, number, number]; jp: [number, number, number, number]; padX: number; padY: number } | null = null;
  private tmpProj = new THREE.Vector3();

  public readonly capsuleBounds: CapsuleScreenBounds = {
    cx: 0.5,
    cy: 0.47,
    rx: 0.16,
    ry: 0.40,
    feetY: 0.84,
    active: 0,
    switchPulse: 0,
    arrowLeft: { x: 0.105, y: 0.51, rect: { left: 80, top: 360, width: 92, height: 68, cx: 126, cy: 394 } },
    arrowRight: { x: 0.895, y: 0.51, rect: { left: 1100, top: 360, width: 92, height: 68, cx: 1146, cy: 394 } }
  };

  constructor(canvas: HTMLCanvasElement) {
    this.reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    const navAny = navigator as Navigator & { deviceMemory?: number };
    this.isTouchMobile = Boolean(window.matchMedia?.('(pointer: coarse)').matches && (navigator.maxTouchPoints || 0) > 0);
    this.isLowPower = this.isTouchMobile || (navigator.hardwareConcurrency || 8) <= 4 || (navAny.deviceMemory ?? 8) <= 4;
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      // Disable 4x full-screen MSAA buffer on phones/low-power GPUs (Pass 1 & 2 use analytic AA — saves ~4x VRAM & tile resolve cost!)
      antialias: !this.isLowPower,
      powerPreference: this.isLowPower ? 'low-power' : 'high-performance'
    });
    this.renderer.autoClear = false;
    this.perspCam = new THREE.PerspectiveCamera(34, window.innerWidth / Math.max(1, window.innerHeight), 0.1, 30);
    this.perspCam.position.set(0, 0.36, 6.6);
    this.perspCam.lookAt(0, 0, 0);

    // 1) Backdrop shader
    this.bgMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: ANIME_BACKDROP_FRAG,
      depthWrite: false,
      depthTest: false,
      uniforms: {
        uResolution: { value: new THREE.Vector2(window.innerWidth, window.innerHeight) },
        uTime: { value: 0 },
        uStage: { value: 0 },
        uStageVel: { value: 0 },
        uSwitchPulse: { value: 0 },
        uAudioLevel: { value: 0 },
        uHasChar: { value: 1 },
        uStandMix: { value: 0 },
        uTextSide: { value: -1 },
        uPointer: { value: new THREE.Vector2(0, 0) },
        uPointerVel: { value: new THREE.Vector2(0, 0) },
        uCharCenter: { value: new THREE.Vector2(0.5, 0.5) },
        uArrowL: { value: new THREE.Vector2(0.085, 0.51) },
        uArrowR: { value: new THREE.Vector2(0.915, 0.51) },
        uFloatNorm: { value: 0 },
        uRipples: { value: this.ripples },
        uTimerCut: { value: this.timerCut },
        uArcBounds: { value: this.arcBounds },
        uHasLeftArc: { value: 0 },
        uUiCut: { value: this.uiCut },
        uWingCutL: { value: this.wingCutL },
        uWingCutR: { value: this.wingCutR },
        uHoverTint: { value: this.hoverTintCol.clone() },
        uHoverMix: { value: 0 },
        uAccentA: { value: this.colA.clone() },
        uAccentB: { value: this.colB.clone() },
        uAccentWarm: { value: this.colWarm.clone() },
        uMotionScale: { value: this.reduceMotion ? 0.15 : 1.0 },
        uFastMode: { value: 0.0 }
      }
    });
    this.bgScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.bgMat));

    // 2) Dual-channel 4x RGSS mipmapped GPU Hero Typography layer (clean power-of-two height = zero NPOT mip edge artifacts!)
    this.typeCanvas = document.createElement('canvas');
    this.typeCanvas.width = 2048;
    this.typeCanvas.height = 1024;
    this.typeCtx = this.typeCanvas.getContext('2d');
    this.typeTex = new THREE.CanvasTexture(this.typeCanvas);
    this.typeTex.premultiplyAlpha = false;
    this.typeTex.generateMipmaps = true;
    this.typeTex.minFilter = THREE.LinearMipmapLinearFilter;
    this.typeTex.magFilter = THREE.LinearFilter;
    this.typeTex.anisotropy = Math.min(4, this.renderer.capabilities.getMaxAnisotropy() || 4);
    this.typeTex.wrapS = THREE.ClampToEdgeWrapping;
    this.typeTex.wrapT = THREE.ClampToEdgeWrapping;

    this.typeMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: HERO_TYPE_VERT,
      fragmentShader: HERO_TYPE_FRAG,
      transparent: true,
      depthWrite: false,
      depthTest: false,
      side: THREE.DoubleSide,
      uniforms: {
        uTypeTex: { value: this.typeTex },
        uTexSize: { value: new THREE.Vector2(2048, 1024) },
        uResolution: { value: new THREE.Vector2(window.innerWidth, window.innerHeight) },
        uRectEn: { value: new THREE.Vector4(0.028, 0.095, 0.225, 0.275) },
        uRectJp: { value: new THREE.Vector4(0.752, 0.595, 0.220, 0.265) },
        uEnLine: { value: new THREE.Vector4(0.02, 0.78, 0.58, 1.0) },
        uJpLine: { value: new THREE.Vector4(0.56, 0.505, 0.20, 1.0) },
        uWingMode: { value: 1 },
        uLowPower: { value: this.isLowPower ? 1 : 0 },
        uTime: { value: 0 },
        uAlpha: { value: 0 },
        uMotionScale: { value: this.reduceMotion ? 0.15 : 1.0 },
        uAudioLevel: { value: 0 },
        uPointer: { value: new THREE.Vector2(0, 0) },
        uArcBounds: { value: this.arcBounds },
        uHasLeftArc: { value: 0 },
        uOuterPadX: { value: 0.070 },
        uOuterPadY: { value: 0.105 },
        uAccentA: { value: this.colA.clone() },
        uAccentB: { value: this.colB.clone() },
        uAccentWarm: { value: this.colWarm.clone() }
      }
    });
    const typeGeo = new THREE.BufferGeometry();
    typeGeo.setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array(24), 3)
    );
    typeGeo.setAttribute(
      'uv',
      new THREE.BufferAttribute(
        new Float32Array([0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1]),
        2
      )
    );
    typeGeo.setAttribute(
      'aWing',
      new THREE.BufferAttribute(new Float32Array([0, 0, 0, 0, 1, 1, 1, 1]), 1)
    );
    typeGeo.setIndex([0, 3, 2, 0, 2, 1, 4, 7, 6, 4, 6, 5]);
    const typeMesh = new THREE.Mesh(typeGeo, this.typeMat);
    typeMesh.frustumCulled = false;
    this.typeScene.add(typeMesh);

    // Re-bake razor-sharp typography automatically once Google Fonts (including Barlow Condensed weights) finish loading!
    if (document.fonts) {
      const rebake = () => {
        if (this.lastTypeJp || this.lastTypeEn) {
          this.typeKey = '';
          this.setHeroTypography(this.lastTypeJp, this.lastTypeEn, this.typeIsCenter, this.typeTargetAlpha > 0.5, this.typeCharOnLeft, false);
        }
      };
      void Promise.allSettled([
        document.fonts.ready,
        document.fonts.load('italic 800 64px "Barlow Condensed"', 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'),
        document.fonts.load('600 64px "Barlow Condensed"', 'ABCDEFGHIJKLMNOPQRSTUVWXYZ')
      ]).then(rebake);
    }

    // 3) Frameless magical back cocoon (`BackSide`)
    this.capsuleMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: BACK_COCOON_VERT,
      fragmentShader: BACK_COCOON_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.BackSide,
      uniforms: {
        uAccentA: { value: this.colA.clone() },
        uAccentB: { value: this.colB.clone() },
        uAccentWarm: { value: this.colWarm.clone() },
        uTime: { value: 0 },
        uAlpha: { value: 1 },
        uSwitchPulse: { value: 0 },
        uAudioLevel: { value: 0 },
        uHalfHeight: { value: 1.72 },
        uPointer: { value: new THREE.Vector2(0, 0) },
        uMotionScale: { value: this.reduceMotion ? 0.15 : 1.0 }
      }
    });
    this.capsuleMesh = new THREE.Mesh(new THREE.CapsuleGeometry(1.06, 1.32, 22, 48), this.capsuleMat);
    this.worldScene.add(this.capsuleMesh);

    this.floorMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: AURA_FLOOR_VERT,
      fragmentShader: AURA_FLOOR_FRAG,
      transparent: true,
      depthWrite: false,
      uniforms: {
        uAccentA: { value: this.colA.clone() },
        uAccentB: { value: this.colB.clone() },
        uAccentWarm: { value: this.colWarm.clone() },
        uTime: { value: 0 },
        uAlpha: { value: 1 },
        uSwitchPulse: { value: 0 },
        uFloatNorm: { value: 0 },
        uMotionScale: { value: this.reduceMotion ? 0.15 : 1.0 }
      }
    });
    const floorGeo = new THREE.PlaneGeometry(4.4, 4.4);
    floorGeo.rotateX(-Math.PI * 0.5);
    this.floorMesh = new THREE.Mesh(floorGeo, this.floorMat);
    this.worldScene.add(this.floorMesh);

    // 4) Two-pass 3D Sleeping Faceted Anime Crystal Shard Arrows + Floating Companion Micro-Prisms
    const arrowGeo = createCrystalShardGeometry();
    const prismGeo = createMicroPrismGeometry();
    this.arrowLocalBox = (arrowGeo.boundingBox ?? new THREE.Box3()).clone();
    const makePair = (): [THREE.ShaderMaterial, THREE.ShaderMaterial] => {
      const make = (pass: number, side: THREE.Side) =>
        new THREE.ShaderMaterial({
          glslVersion: THREE.GLSL3,
          vertexShader: GLASS_ARROW_VERT,
          fragmentShader: GLASS_ARROW_FRAG,
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          side,
          uniforms: {
            uAccentA: { value: this.colA.clone() },
            uAccentB: { value: this.colB.clone() },
            uAccentWarm: { value: this.colWarm.clone() },
            uTime: { value: 0 },
            uAlpha: { value: 1 },
            uHover: { value: 0 },
            uPress: { value: 0 },
            uPass: { value: pass }
          }
        });
      return [make(0, THREE.BackSide), make(1, THREE.FrontSide)];
    };

    this.arrowMatsL = makePair();
    this.arrowMatsR = makePair();

    const lBack = new THREE.Mesh(arrowGeo, this.arrowMatsL[0]);
    const lFront = new THREE.Mesh(arrowGeo, this.arrowMatsL[1]);
    lBack.renderOrder = 1;
    lFront.renderOrder = 2;
    const lpBack = new THREE.Mesh(prismGeo, this.arrowMatsL[0]);
    const lpFront = new THREE.Mesh(prismGeo, this.arrowMatsL[1]);
    lpBack.renderOrder = 1;
    lpFront.renderOrder = 2;
    this.arrowPrismL.add(lpBack, lpFront);
    this.arrowPrismL.position.set(0.24, 0, 0);
    this.arrowLeftGroup.add(lBack, lFront, this.arrowPrismL);
    this.arrowLeftHitMesh = lFront;

    const rBack = new THREE.Mesh(arrowGeo, this.arrowMatsR[0]);
    const rFront = new THREE.Mesh(arrowGeo, this.arrowMatsR[1]);
    rBack.renderOrder = 1;
    rFront.renderOrder = 2;
    const rpBack = new THREE.Mesh(prismGeo, this.arrowMatsR[0]);
    const rpFront = new THREE.Mesh(prismGeo, this.arrowMatsR[1]);
    rpBack.renderOrder = 1;
    rpFront.renderOrder = 2;
    this.arrowPrismR.add(rpBack, rpFront);
    this.arrowPrismR.position.set(0.24, 0, 0);
    this.arrowRightGroup.add(rBack, rFront, this.arrowPrismR);
    this.arrowRightHitMesh = rFront;

    this.worldScene.add(this.arrowLeftGroup, this.arrowRightGroup);
    this.resize(window.innerWidth, window.innerHeight);
  }

  /** Compute outer desktop negative-space wing rectangles (EN top-left, JP diagonal bottom-right above VIEW PROFILE) */
  private computeWingRects(): {
    en: [number, number, number, number];
    jp: [number, number, number, number];
    padX: number;
    padY: number;
  } {
    const W = Math.max(320, this.viewW);
    const H = Math.max(320, this.viewH);
    const toothThickPx = Math.max(68, Math.min(96, Math.round(Math.min(W * 0.064, H * 0.102))));
    const padX = (toothThickPx + 14) / W;
    const padY = (toothThickPx + 12) / H;

    if (this.isPortrait) {
      const asp = W / H;
      const wF = 0.88;
      // When Pre-Debut reveal countdown sits below the topbar on phones, shift the Hero Name cleanly underneath it (ZERO overlap!)
      const topY = this.hasTopTimer ? 0.132 : 0.066;
      const hF = this.hasTopTimer
        ? Math.min(0.185, Math.max(0.132, (wF * asp) / 2.65))
        : Math.min(0.24, Math.max(0.165, (wF * asp) / 2.25));
      const rect: [number, number, number, number] = [(1 - wF) * 0.5, topY, wF, hF];
      return { en: rect, jp: rect, padX, padY };
    }

    const rx = this.arcBounds.z > 0.04 ? this.arcBounds.z : 0.22;
    // Lock outer wing edges to exact same horizontal grid lines as CONCEPT BY (left) and VIEW PROFILE (right)!
    const edgePx = Math.max(28, Math.min(68, W * 0.036));
    const margin = edgePx / W;
    // Top-left open wing — enjoys wider breathing space when the optional 2nd left picker arc is off!
    const leftStop = this.arcHasLeft
      ? Math.max(0.225, 0.5 - rx * 0.68 - (toothThickPx + 28) / W)
      : Math.max(0.275, 0.5 - rx * 0.54);
    const enW = Math.max(0.205, Math.min(0.35, leftStop - margin));
    const enH = 0.34;
    const en: [number, number, number, number] = [margin, 0.098, enW, enH];

    // Diagonal bottom-right open wing flush-right directly above VIEW PROFILE (below right crystal arrow!)
    const rightStart = Math.min(0.755, 0.5 + rx * 0.68 + (toothThickPx + 18) / W);
    const jpW = Math.max(0.205, Math.min(0.33, 1 - margin - rightStart));
    const jpH = 0.33;
    const jp: [number, number, number, number] = [1 - margin - jpW, 0.535, jpW, jpH];

    return { en, jp, padX, padY };
  }

  /** Shift portrait hero typography cleanly beneath the Pre-Debut reveal countdown when active on phone */
  public setPortraitTopTimer(active: boolean): void {
    if (this.hasTopTimer === active) return;
    this.hasTopTimer = active;
    this.cachedWings = null;
    if (this.isPortrait && this.typeIsCenter && this.typeTargetAlpha > 0.5 && (this.lastTypeJp || this.lastTypeEn)) {
      this.typeKey = '';
      this.setHeroTypography(this.lastTypeJp, this.lastTypeEn, true, true, this.typeCharOnLeft, false);
    }
  }

  /** Sync the live orbital picker ellipse so outer-wing wordmarks, halftone cutouts & 3D crystal arrows never collide! */
  public setArcLayout(rxRailFrac: number, ryRailFrac: number, hasLeftArc: boolean): void {
    const prevRx = this.arcBounds.z;
    this.arcBounds.set(0.5, 0.5, Math.max(0, rxRailFrac), Math.max(0, ryRailFrac));
    this.arcHasLeft = hasLeftArc;
    this.cachedWings = null;
    // Re-bake center wordmark fit cleanly if sanctuary width shifted significantly (e.g., viewport resize)
    if (Math.abs(prevRx - this.arcBounds.z) > 0.012 && this.typeIsCenter && this.typeTargetAlpha > 0.5 && (this.lastTypeJp || this.lastTypeEn)) {
      this.typeKey = '';
      this.setHeroTypography(this.lastTypeJp, this.lastTypeEn, true, true, this.typeCharOnLeft, false);
    }
  }

  /** Bake JP (R), EN (G) & graphic accent rules (B) ONCE per talent switch into a permanent 2048x1024 POT WebGL2 texture
   *  with exact 1:1 aspect-compensated virtual coordinates so outer-wing typography NEVER stretches at any screen ratio! */
  public setHeroTypography(
    jpText: string,
    enText: string,
    isCenter: boolean,
    visible: boolean,
    charOnLeft: boolean,
    fadeRestart = true
  ): void {
    this.lastTypeJp = jpText;
    this.lastTypeEn = enText;
    this.typeIsCenter = isCenter;
    this.typeCharOnLeft = charOnLeft;
    const showGpu = visible && isCenter;
    this.typeTargetAlpha = showGpu ? 1.0 : 0.0;
    if (!showGpu) {
      this.wingCutL.w = 0;
      this.wingCutR.w = 0;
      return;
    }

    const wings = this.computeWingRects();
    const W = Math.max(320, this.viewW);
    const H = Math.max(320, this.viewH);
    const enAsp = (wings.en[2] * W) / Math.max(1, wings.en[3] * H);
    const jpAsp = (wings.jp[2] * W) / Math.max(1, wings.jp[3] * H);
    const key = `W|${jpText}|${enText.toUpperCase()}|${this.isPortrait ? 'P' : 'L'}|${Math.round(enAsp * 20)}|${Math.round(jpAsp * 20)}`;
    if (key === this.typeKey) return;
    this.typeKey = key;
    if (fadeRestart && !this.reduceMotion) this.typeSmoothAlpha = Math.min(this.typeSmoothAlpha, 0.14);

    const ctx = this.typeCtx;
    if (!ctx) return;

    // Permanent immutable 2048x1024 POT texture (zero WebGL2 texStorage2D resize bugs!)
    const tw = 2048;
    const th = 1024;
    const texAsp = tw / th;
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, tw, th);
    ctx.globalCompositeOperation = 'lighter';
    ctx.textBaseline = 'middle';

    const cleanJp = jpText.trim();
    const cleanEn = enText.trim().toUpperCase();
    const words = cleanEn.split(/\s+/).filter(Boolean);
    this.typeIsStacked = words.length >= 2;

    if (this.isPortrait) {
      // Aspect-compensated editorial header lockup cleanly framing above the character's crown (ZERO stretching or face collision!)
      const kx = texAsp / Math.max(0.4, enAsp);
      const vw = tw / kx;
      const maxEnW = vw * 0.88;
      const maxJpW = vw * 0.78;
      const drawTrackedCentered = (txt: string, sz: number, trackPx: number, yPx: number) => {
        ctx.font = `700 ${sz}px "Barlow Condensed", "M PLUS 1", sans-serif`;
        const chars = Array.from(txt);
        const ws = chars.map((ch) => ctx.measureText(ch).width);
        const tot = ws.reduce((a, b) => a + b, 0) + Math.max(0, chars.length - 1) * trackPx;
        let x = vw * 0.5 - tot * 0.5;
        ctx.textAlign = 'left';
        for (let i = 0; i < chars.length; i++) {
          ctx.fillText(chars[i], x, yPx);
          x += ws[i] + trackPx;
        }
      };

      ctx.save();
      ctx.scale(kx, 1);

      if (cleanJp) {
        let jSz = Math.round(th * 0.185);
        ctx.font = `700 ${jSz}px "Shippori Mincho B1", "Zen Kaku Gothic New", serif`;
        const mj = ctx.measureText(cleanJp).width;
        if (mj > maxJpW) {
          jSz = Math.max(48, Math.floor(jSz * (maxJpW / mj)));
          ctx.font = `700 ${jSz}px "Shippori Mincho B1", "Zen Kaku Gothic New", serif`;
        }
        ctx.textAlign = 'center';
        ctx.fillStyle = '#ff0000';
        ctx.fillText(cleanJp, vw * 0.5, th * (words.length >= 2 ? 0.16 : 0.22));
      }

      if (cleanEn) {
        ctx.fillStyle = '#00ff00';
        if (words.length >= 2) {
          const line1 = words[0];
          const line2 = words.slice(1).join(' ');
          let s1 = Math.round(th * 0.44);
          ctx.font = `italic 800 ${s1}px "Barlow Condensed", "M PLUS 1", sans-serif`;
          const m1 = ctx.measureText(line1).width;
          if (m1 > maxEnW) {
            s1 = Math.max(110, Math.floor(s1 * (maxEnW / m1)));
            ctx.font = `italic 800 ${s1}px "Barlow Condensed", "M PLUS 1", sans-serif`;
          }
          ctx.textAlign = 'center';
          ctx.fillText(line1, vw * 0.5, th * 0.51);

          let s2 = Math.round(th * 0.205);
          let trk = s2 * 0.34;
          ctx.font = `700 ${s2}px "Barlow Condensed", "M PLUS 1", sans-serif`;
          const chars2 = Array.from(line2);
          const w2 = chars2.reduce((acc, ch) => acc + ctx.measureText(ch).width, 0) + Math.max(0, chars2.length - 1) * trk;
          if (w2 > maxEnW * 0.84) {
            const sc = (maxEnW * 0.84) / w2;
            s2 = Math.max(54, Math.floor(s2 * sc));
            trk *= sc;
          }
          drawTrackedCentered(line2, s2, trk, th * 0.81);
        } else {
          let eSz = Math.round(th * 0.48);
          ctx.font = `italic 800 ${eSz}px "Barlow Condensed", "M PLUS 1", sans-serif`;
          const me = ctx.measureText(cleanEn).width;
          if (me > maxEnW) {
            eSz = Math.max(120, Math.floor(eSz * (maxEnW / me)));
            ctx.font = `italic 800 ${eSz}px "Barlow Condensed", "M PLUS 1", sans-serif`;
          }
          ctx.textAlign = 'center';
          ctx.fillText(cleanEn, vw * 0.5, th * 0.62);
        }
      }
      ctx.restore();

      (this.typeMat.uniforms.uEnLine.value as THREE.Vector4).set(0.08, 0.92, 0.92, words.length >= 2 ? 1.0 : 0.0);
      (this.typeMat.uniforms.uJpLine.value as THREE.Vector4).set(0.15, 0.15, 0.15, 0.0);
      // Feather background halftone dots cleanly around the portrait upper editorial header
      this.wingCutL.set(0.5, 1.0 - (wings.en[1] + wings.en[3] * 0.5), wings.en[2] * 0.48, wings.en[3] * 0.48);
      this.wingCutR.w = 0;
    } else {
      // 1) TOP-LEFT WING: Monumental flush-left italic FIRSTNAME + airy wide-tracked LASTNAME (paired with live analytic Katana weave!)
      if (cleanEn) {
        const kx = texAsp / Math.max(0.4, enAsp);
        const vw = tw / kx;
        const padL = vw * 0.024;
        const maxW1 = vw * 0.84;
        const maxW2 = vw * 0.67; // Clean safe air beside the 2nd left '?' tooth even for 8-letter surnames!

        ctx.save();
        ctx.scale(kx, 1);
        ctx.textAlign = 'left';
        ctx.fillStyle = '#00ff00';

        if (words.length >= 2) {
          const l1 = words[0];
          const l2 = words.slice(1).join(' ');
          let s1 = 468;
          ctx.font = `italic 800 ${s1}px "Barlow Condensed", "M PLUS 1", sans-serif`;
          let m1 = ctx.measureText(l1).width;
          if (m1 > maxW1 && m1 > 1) {
            s1 = Math.floor(s1 * (maxW1 / m1));
            ctx.font = `italic 800 ${s1}px "Barlow Condensed", "M PLUS 1", sans-serif`;
            m1 = ctx.measureText(l1).width;
          }
          ctx.fillText(l1, padL, th * 0.33);

          // High-craft typographic contrast: sleek lighter-weight wide-tracked surname under massive italic given name
          let s2 = Math.min(234, Math.round(s1 * 0.53));
          ctx.font = `600 ${s2}px "Barlow Condensed", "M PLUS 1", sans-serif`;
          const chars2 = Array.from(l2);
          const trackRatio = chars2.length <= 4 ? 0.34 : chars2.length <= 6 ? 0.20 : 0.11;
          const measureTracked = (sz: number) => {
            ctx.font = `600 ${sz}px "Barlow Condensed", "M PLUS 1", sans-serif`;
            const gap = sz * trackRatio;
            return chars2.reduce((acc, ch) => acc + ctx.measureText(ch).width, 0) + gap * Math.max(0, chars2.length - 1);
          };
          const tw2 = measureTracked(s2);
          if (tw2 > maxW2 && tw2 > 1) {
            s2 = Math.floor(s2 * (maxW2 / tw2));
            ctx.font = `600 ${s2}px "Barlow Condensed", "M PLUS 1", sans-serif`;
          }
          const gap2 = s2 * trackRatio;
          let cx2 = padL + 4;
          for (const ch of chars2) {
            ctx.fillText(ch, cx2, th * 0.725);
            cx2 += ctx.measureText(ch).width + gap2;
          }
          const actualW2 = Math.max(1, cx2 - gap2 - (padL + 4));
          // Feed exact normalized letter widths into analytic Katana horizon & glyph-weave shader!
          (this.typeMat.uniforms.uEnLine.value as THREE.Vector4).set(
            padL / vw,
            Math.min(0.95, (padL + m1 * 1.02) / vw),
            Math.min(0.95, (padL + 4 + actualW2) / vw),
            1.0
          );
        } else {
          let s1 = 480;
          ctx.font = `italic 800 ${s1}px "Barlow Condensed", "M PLUS 1", sans-serif`;
          let m1 = ctx.measureText(cleanEn).width;
          if (m1 > maxW1 && m1 > 1) {
            s1 = Math.floor(s1 * (maxW1 / m1));
            ctx.font = `italic 800 ${s1}px "Barlow Condensed", "M PLUS 1", sans-serif`;
            m1 = ctx.measureText(cleanEn).width;
          }
          ctx.fillText(cleanEn, padL, th * 0.48);
          (this.typeMat.uniforms.uEnLine.value as THREE.Vector4).set(
            padL / vw,
            Math.min(0.95, (padL + m1 * 1.02) / vw),
            0.0,
            0.0
          );
        }
        ctx.restore();
      } else {
        (this.typeMat.uniforms.uEnLine.value as THREE.Vector4).set(0, 0, 0, 0);
      }

      // 2) BOTTOM-RIGHT WING: Sculpted Shippori Mincho calligraphy (paired with live analytic Tategaki Sumi-Ink stream!)
      if (cleanJp) {
        // Trigger exact Google Fonts CJK unicode-range subset for offscreen Canvas2D & re-bake immediately once downloaded!
        if (!this.loadedJpFonts.has(cleanJp) && document.fonts?.load) {
          const targetJp = cleanJp;
          void document.fonts.load('800 64px "Shippori Mincho"', targetJp).then((faces) => {
            this.loadedJpFonts.add(targetJp);
            if (faces.length > 0 && this.lastTypeJp.trim() === targetJp && this.typeIsCenter && this.typeTargetAlpha > 0.5) {
              this.typeKey = '';
              this.setHeroTypography(this.lastTypeJp, this.lastTypeEn, this.typeIsCenter, true, this.typeCharOnLeft, false);
            }
          });
        }
        const kx = texAsp / Math.max(0.4, jpAsp);
        const vw = tw / kx;
        const padR = vw * 0.945;
        const chars = Array.from(cleanJp);
        const jpFont = (sz: number) => `800 ${sz}px "Shippori Mincho", "Zen Kaku Gothic New", serif`;

        ctx.save();
        ctx.scale(kx, 1);
        ctx.textAlign = 'right';
        ctx.fillStyle = '#ff0000';

        let jpSplitX = 0.54;
        let jpSplitY = 0.506;
        let jpPocketX = 0.16;
        let jpMode = 0.0;

        if (chars.length === 4) {
          const row1 = chars.slice(0, 2).join('');
          const row2 = chars.slice(2, 4).join('');
          let jSz = 415;
          ctx.font = jpFont(jSz);
          const maxRowW = vw * 0.84;
          let m = Math.max(ctx.measureText(row1).width, ctx.measureText(row2).width);
          if (m > maxRowW && m > 1) {
            jSz = Math.floor(jSz * (maxRowW / m));
            ctx.font = jpFont(jSz);
            m = Math.max(ctx.measureText(row1).width, ctx.measureText(row2).width);
          }
          ctx.fillText(row1, padR - vw * 0.025, th * 0.295);
          ctx.fillText(row2, padR, th * 0.72);
          const halfW = ctx.measureText(chars[3]).width;
          jpSplitX = Math.max(0.18, (padR - halfW * 1.02) / vw);
          jpSplitY = 0.508;
          jpPocketX = Math.max(0.05, (padR - m) / vw);
          jpMode = 3.0;
        } else if (chars.length === 3) {
          const r1 = chars[0];
          const r2 = chars.slice(1).join('');
          let jSz = 420;
          ctx.font = jpFont(jSz);
          const maxRowW = vw * 0.86;
          let m = ctx.measureText(r2).width;
          if (m > maxRowW && m > 1) {
            jSz = Math.floor(jSz * (maxRowW / m));
            ctx.font = jpFont(jSz);
            m = ctx.measureText(r2).width;
          }
          const cRightW = ctx.measureText(chars[2]).width;
          ctx.fillText(r1, padR - vw * 0.006, th * 0.292);
          ctx.fillText(r2, padR, th * 0.722);
          jpSplitX = Math.max(0.24, (padR - cRightW * 1.01) / vw);
          jpSplitY = 0.508;
          jpPocketX = Math.max(0.05, (padR - m) / vw);
          jpMode = 1.0;
        } else if (chars.length >= 5) {
          const mid = Math.ceil(chars.length / 2);
          const r1 = chars.slice(0, mid).join('');
          const r2 = chars.slice(mid).join('');
          let jSz = 340;
          ctx.font = jpFont(jSz);
          const maxRowW = vw * 0.88;
          let m = Math.max(ctx.measureText(r1).width, ctx.measureText(r2).width);
          if (m > maxRowW && m > 1) {
            jSz = Math.floor(jSz * (maxRowW / m));
            ctx.font = jpFont(jSz);
            m = Math.max(ctx.measureText(r1).width, ctx.measureText(r2).width);
          }
          ctx.fillText(r1, padR, th * 0.305);
          ctx.fillText(r2, padR, th * 0.715);
          jpSplitX = Math.max(0.22, (padR - m * 0.5) / vw);
          jpSplitY = 0.510;
          jpPocketX = Math.max(0.05, (padR - m) / vw);
          jpMode = 3.0;
        } else {
          let jSz = 560;
          ctx.font = jpFont(jSz);
          const maxRowW = vw * 0.88;
          let m = ctx.measureText(cleanJp).width;
          if (m > maxRowW && m > 1) {
            jSz = Math.floor(jSz * (maxRowW / m));
            ctx.font = jpFont(jSz);
            m = ctx.measureText(cleanJp).width;
          }
          if (chars.length === 2) {
            const w1 = ctx.measureText(chars[1]).width;
            const w0 = ctx.measureText(chars[0]).width;
            ctx.fillText(chars[1], padR, th * 0.65);
            ctx.fillText(chars[0], padR - w1 * 0.94, th * 0.38);
            jpSplitX = Math.max(0.22, (padR - w1 * 0.96) / vw);
            jpSplitY = 0.515;
            jpPocketX = Math.max(0.06, (padR - w1 * 0.94 - w0) / vw);
            jpMode = 2.0;
          } else {
            ctx.fillText(cleanJp, padR, th * 0.54);
            jpSplitX = Math.max(0.22, (padR - m * 0.5) / vw);
            jpSplitY = 0.54;
            jpPocketX = Math.max(0.06, (padR - m) / vw);
            jpMode = 3.0;
          }
        }
        (this.typeMat.uniforms.uJpLine.value as THREE.Vector4).set(jpSplitX, jpSplitY, jpPocketX, jpMode);
        ctx.restore();
      } else {
        (this.typeMat.uniforms.uJpLine.value as THREE.Vector4).set(0.5, 0.5, 0.2, 0.0);
      }

      // Sync smooth halftone dot cutouts for both outer wings
      this.wingCutL.set(wings.en[0] + wings.en[2] * 0.46, 1.0 - (wings.en[1] + wings.en[3] * 0.48), wings.en[2] * 0.48, wings.en[3] * 0.44);
      this.wingCutR.set(wings.jp[0] + wings.jp[2] * 0.54, 1.0 - (wings.jp[1] + wings.jp[3] * 0.52), wings.jp[2] * 0.48, wings.jp[3] * 0.44);
    }

    ctx.globalCompositeOperation = 'source-over';
    (this.typeMat.uniforms.uTexSize.value as THREE.Vector2).set(tw, th);
    this.typeTex.needsUpdate = true;
    this.frameIdx = 0;
  }

  /** True 3D Raycaster hit-test against the sculpted sleeping crystal shards & companion micro-prisms */
  public hitTestArrow(clientX: number, clientY: number): 'prev' | 'next' | null {
    if (!this.arrowLeftGroup.visible || this.smoothStandMix < 0.25) return null;
    const w = Math.max(1, this.viewW);
    const h = Math.max(1, this.viewH);
    this.rayNdc.set((clientX / w) * 2 - 1, -(clientY / h) * 2 + 1);
    this.raycaster.setFromCamera(this.rayNdc, this.perspCam);
    if (this.raycaster.intersectObject(this.arrowLeftGroup, true).length > 0) return 'prev';
    if (this.raycaster.intersectObject(this.arrowRightGroup, true).length > 0) return 'next';
    return null;
  }

  /** Trigger a smooth propagating halftone ripple wave across the background screentone from screen (nx, ny) */
  public triggerRipple(screenXFrac: number, screenYFrac: number, strength = 1.0): void {
    const slot = this.ripples[this.rippleCursor];
    this.rippleCursor = (this.rippleCursor + 1) % this.ripples.length;
    slot.set(
      Math.max(0, Math.min(1, screenXFrac)),
      Math.max(0, Math.min(1, 1.0 - screenYFrac)),
      0.0,
      Math.max(0.15, Math.min(1.4, strength))
    );
  }

  /** Gently preview a hovered talent's hue on the right-flank halftone pattern */
  public setHoverTint(hexColor: string | null): void {
    if (hexColor) {
      this.targetHoverTintCol.set(hexColor);
      this.hoverTintTarget = 1.0;
    } else {
      this.hoverTintTarget = 0.0;
    }
  }

  public setArrowHover(side: 'prev' | 'next', hovered: boolean): void {
    if (side === 'prev') this.arrowHoverL = hovered;
    else this.arrowHoverR = hovered;
  }

  /** Update smooth halftone cutout rectangle behind the Pre-Debut countdown (top-down normalized coords, pass 0 to disable) */
  public setTimerCutout(cx: number, cyTopDown: number, halfW: number, halfH: number): void {
    this.timerCut.set(cx, 1.0 - cyTopDown, halfW, halfH);
    this.frameIdx = 0;
  }

  /** Update exact halftone cutout behind wide editorial pages (Broadcast / Agency) synchronously with zero lag */
  public setUiCutout(cx: number, cyTopDown: number, halfW: number, halfH: number): void {
    this.uiCut.set(cx, 1.0 - cyTopDown, halfW, halfH);
    this.frameIdx = 0;
  }

  /** Snap stage cutout / stand-mix state immediately on tab or scroll switches so background patterns never lag behind! */
  public snapStageTransition(standMix: number, typeAlpha?: number, snapPalette = false): void {
    this.smoothStandMix = Math.max(0, Math.min(1, standMix));
    if (typeof typeAlpha === 'number') {
      this.typeSmoothAlpha = Math.max(0, Math.min(1, typeAlpha));
    }
    if (snapPalette) {
      this.colA.copy(this.targetColA);
      this.colB.copy(this.targetColB);
      this.colWarm.copy(this.targetColWarm);
    }
    this.frameIdx = 0;
  }

  public triggerArrowPress(side: 'prev' | 'next'): void {
    if (side === 'prev') {
      this.pressPulseL = 1.0;
      this.triggerRipple(this.capsuleBounds.arrowLeft.x, this.capsuleBounds.arrowLeft.y, 0.88);
    } else {
      this.pressPulseR = 1.0;
      this.triggerRipple(this.capsuleBounds.arrowRight.x, this.capsuleBounds.arrowRight.y, 0.88);
    }
  }

  public triggerStandSwitch(_direction: -1 | 1 = 1): void {
    this.switchPulse = 1.0;
  }

  private unprojectAtZ0(screenXFrac: number, screenYFrac: number): THREE.Vector3 {
    const ndcX = screenXFrac * 2.0 - 1.0;
    const ndcY = 1.0 - 2.0 * screenYFrac;
    const pNear = new THREE.Vector3(ndcX, ndcY, -1).unproject(this.perspCam);
    const pFar = new THREE.Vector3(ndcX, ndcY, 1).unproject(this.perspCam);
    const dir = pFar.sub(pNear);
    const t = Math.abs(dir.z) > 1e-5 ? -pNear.z / dir.z : 0;
    return pNear.addScaledVector(dir, t);
  }

  private projectMeshScreenRect(mesh: THREE.Mesh, padPx: number, out: ScreenRectPx): void {
    mesh.updateWorldMatrix(true, false);
    const { min, max } = this.arrowLocalBox;
    const c = this.boxCorners;
    c[0].set(min.x, min.y, min.z);
    c[1].set(min.x, min.y, max.z);
    c[2].set(min.x, max.y, min.z);
    c[3].set(min.x, max.y, max.z);
    c[4].set(max.x, min.y, min.z);
    c[5].set(max.x, min.y, max.z);
    c[6].set(max.x, max.y, min.z);
    c[7].set(max.x, max.y, max.z);

    let minX = 1e9;
    let maxX = -1e9;
    let minY = 1e9;
    let maxY = -1e9;
    for (let i = 0; i < 8; i++) {
      c[i].applyMatrix4(mesh.matrixWorld).project(this.perspCam);
      const sx = (0.5 + c[i].x * 0.5) * this.viewW;
      const sy = (0.5 - c[i].y * 0.5) * this.viewH;
      if (sx < minX) minX = sx;
      if (sx > maxX) maxX = sx;
      if (sy < minY) minY = sy;
      if (sy > maxY) maxY = sy;
    }
    out.left = Math.round(minX - padPx);
    out.top = Math.round(minY - padPx);
    out.width = Math.max(44, Math.round(maxX - minX + padPx * 2));
    out.height = Math.max(40, Math.round(maxY - minY + padPx * 2));
    out.cx = (minX + maxX) * 0.5;
    out.cy = (minY + maxY) * 0.5;
  }

  private alignWorldToCharacter(headFrac: number, feetFrac: number): void {
    this.lastHeadFrac = headFrac;
    this.lastFeetFrac = feetFrac;

    const baseCamZ = this.isPortrait ? 8.2 : 6.6;
    const baseCamY = this.isPortrait ? 0.42 : 0.36;
    this.perspCam.position.set(0, baseCamY, baseCamZ);
    this.perspCam.lookAt(0, 0, 0);
    this.perspCam.updateMatrixWorld();
    this.perspCam.updateProjectionMatrix();

    const topWorldY = this.unprojectAtZ0(0.5, Math.max(0.02, headFrac - 0.045)).y;
    const feetWorldY = this.unprojectAtZ0(0.5, Math.min(0.92, feetFrac + 0.014)).y;
    const botWorldY = this.unprojectAtZ0(0.5, Math.min(0.96, feetFrac + 0.045)).y;

    const spanH = Math.max(1.3, topWorldY - botWorldY);
    this.capsuleCenterY = (topWorldY + botWorldY) * 0.5;

    this.capsuleScaleY = spanH / 3.44;
    this.capsuleScaleXZ = this.capsuleScaleY * (this.isPortrait ? 0.96 : 1.15);

    this.capsuleMesh.position.set(0, this.capsuleCenterY, 0);
    this.capsuleMesh.scale.set(this.capsuleScaleXZ, this.capsuleScaleY, this.capsuleScaleXZ);

    this.floorMesh.position.set(0, feetWorldY, 0);
    this.floorMesh.scale.set(this.capsuleScaleXZ * 1.06, 1, this.capsuleScaleXZ * 1.06);
  }

  private updateArrowTransformsAndProjection(time: number, showArrows: boolean): void {
    const visible = showArrows && this.smoothStandMix > 0.01;
    this.arrowLeftGroup.visible = visible;
    this.arrowRightGroup.visible = visible;

    // Pull arrows comfortably inward from screen edges while keeping guaranteed clearance outside the orbital picker + nameplate!
    let arrowXFracL = 0.125;
    let arrowXFracR = 0.875;
    if (this.isPortrait) {
      arrowXFracL = 0.125;
      arrowXFracR = 0.875;
    } else {
      // Right crystal arrow stays cleanly outside the primary right 6-slot arc; left arrow hugs closer when optional 2nd left arc is off!
      const toothThickPx = Math.max(68, Math.min(96, Math.round(Math.min(this.viewW * 0.064, this.viewH * 0.102))));
      const outerArcFrac = this.arcBounds.z > 0.05 ? this.arcBounds.z + (toothThickPx + 14) / Math.max(960, this.viewW) : 0.31;
      const distR = Math.max(0.32, Math.min(0.402, outerArcFrac + 0.092));
      const distL = this.arcHasLeft ? distR : Math.max(0.24, Math.min(0.32, (this.arcBounds.z > 0.05 ? this.arcBounds.z : 0.22) + 0.065));
      arrowXFracL = 0.5 - distL;
      arrowXFracR = 0.5 + distR;
    }
    const arrowYFrac = this.isPortrait ? 0.42 : 0.50;

    if (!visible) return;

    const t = time * (this.reduceMotion ? 0.15 : 1.0);
    const posL = this.unprojectAtZ0(arrowXFracL, arrowYFrac);
    const posR = this.unprojectAtZ0(arrowXFracR, arrowYFrac);
    const bobL = Math.sin(t * 1.40) * 0.020;
    const bobR = Math.sin(t * 1.40 + 1.15) * 0.020;
    const sc = this.isPortrait ? 0.23 : 0.295;

    // Restrained hover glide & crisp subtle press recoil (zero jarring edge-jump or stuck enlargement!)
    const hL = this.smoothHoverL;
    const pL = this.pressPulseL;
    this.arrowLeftGroup.position.set(posL.x - hL * 0.022 - pL * 0.032, posL.y + bobL + hL * 0.008, 0.42 + hL * 0.05 - pL * 0.03);
    this.arrowLeftGroup.rotation.set(
      0.62 - hL * 0.055 + Math.sin(t * 0.90) * 0.026 + this.smoothPtrY * 0.05,
      0.22 - hL * 0.045 + this.smoothPtrX * 0.07,
      Math.cos(t * 1.05) * 0.016 - pL * 0.038
    );
    const scL = sc * (1 + hL * 0.045 - pL * 0.045);
    this.arrowLeftGroup.scale.set(scL * 1.10, scL * 0.92, scL * 1.05);
    this.arrowPrismL.position.set(0.24 + Math.sin(t * 2.0) * 0.018 + hL * 0.028 - pL * 0.042, 0, 0);
    this.arrowPrismL.rotation.set(t * 0.50, 0, 0);

    // RIGHT 3D sleeping faceted crystal shard — mirrored pointing RIGHT
    const hR = this.smoothHoverR;
    const pR = this.pressPulseR;
    this.arrowRightGroup.position.set(posR.x + hR * 0.022 + pR * 0.032, posR.y + bobR + hR * 0.008, 0.42 + hR * 0.05 - pR * 0.03);
    this.arrowRightGroup.rotation.set(
      0.62 - hR * 0.055 + Math.sin(t * 0.90 + 1.0) * 0.026 + this.smoothPtrY * 0.05,
      -0.22 + hR * 0.045 + this.smoothPtrX * 0.07,
      Math.PI + Math.cos(t * 1.05 + 0.7) * 0.016 + pR * 0.038
    );
    const scR = sc * (1 + hR * 0.045 - pR * 0.045);
    this.arrowRightGroup.scale.set(scR * 1.10, scR * 0.92, scR * 1.05);
    this.arrowPrismR.position.set(0.24 + Math.sin(t * 2.0 + 1.2) * 0.018 + hR * 0.028 - pR * 0.042, 0, 0);
    this.arrowPrismR.rotation.set(t * 0.50 + 0.8, 0, 0);

    // Exact 8-corner Box3 screen bounds with comfortable click padding so smaller shards stay effortless to hit!
    const pad = this.isPortrait ? 20 : 16;
    this.projectMeshScreenRect(this.arrowLeftHitMesh, pad, this.capsuleBounds.arrowLeft.rect);
    this.capsuleBounds.arrowLeft.x = this.capsuleBounds.arrowLeft.rect.cx / Math.max(1, this.viewW);
    this.capsuleBounds.arrowLeft.y = this.capsuleBounds.arrowLeft.rect.cy / Math.max(1, this.viewH);

    this.projectMeshScreenRect(this.arrowRightHitMesh, pad, this.capsuleBounds.arrowRight.rect);
    this.capsuleBounds.arrowRight.x = this.capsuleBounds.arrowRight.rect.cx / Math.max(1, this.viewW);
    this.capsuleBounds.arrowRight.y = this.capsuleBounds.arrowRight.rect.cy / Math.max(1, this.viewH);
  }

  private updateProjectedCapsuleBounds(feetFrac: number): void {
    const halfH = 1.72 * this.capsuleScaleY;
    const rad = 1.06 * this.capsuleScaleXZ;

    this.tmpProj.set(0, this.capsuleCenterY, 0).project(this.perspCam);
    const cx = 0.5 + this.tmpProj.x * 0.5;

    this.tmpProj.set(rad, this.capsuleCenterY, 0).project(this.perspCam);
    const rx = Math.max(0.06, Math.abs(0.5 + this.tmpProj.x * 0.5 - cx));

    this.tmpProj.set(0, this.capsuleCenterY + halfH, 0).project(this.perspCam);
    const topY = 0.5 - this.tmpProj.y * 0.5;
    this.tmpProj.set(0, this.capsuleCenterY - halfH, 0).project(this.perspCam);
    const botY = 0.5 - this.tmpProj.y * 0.5;
    const ry = Math.max(0.12, Math.abs(botY - topY) * 0.5);

    this.capsuleBounds.cx = cx;
    this.capsuleBounds.cy = (topY + botY) * 0.5;
    this.capsuleBounds.rx = rx;
    this.capsuleBounds.ry = ry;
    this.capsuleBounds.feetY = feetFrac;
    this.capsuleBounds.active = this.smoothStandMix;
    this.capsuleBounds.switchPulse = this.switchPulse;
  }

  /** Snap backdrop/typography/cocoon colors immediately (zero initial flash from default purple on boot!) */
  public snapAccentColors(accentA: string, accentB: string, accentWarm: string): void {
    this.targetColA.set(accentA || '#695fb4');
    this.targetColB.set(accentB || '#ae5174');
    this.targetColWarm.set(accentWarm || '#e1dde3');
    this.colA.copy(this.targetColA);
    this.colB.copy(this.targetColB);
    this.colWarm.copy(this.targetColWarm);
    this.frameIdx = 0;
  }

  public resize(width: number, height: number): void {
    const w = Math.max(1, width);
    const h = Math.max(1, height);
    this.viewW = w;
    this.viewH = h;
    this.isPortrait = w <= 860 || h > w * 1.08;
    const rawDpr = window.devicePixelRatio || 1;
    // Full crisp Retina DPR across desktop, vertical monitors & mobile phones (no low-quality mobile downgrade!)
    const maxDpr = this.isPortrait ? 1.75 : this.isLowPower ? 1.45 : 1.75;
    const maxPxW = this.isPortrait ? 1440 : this.isLowPower ? 1720 : 2560;
    const scale = Math.min(rawDpr, maxDpr, maxPxW / w);
    this.renderer.setPixelRatio(scale);
    this.renderer.setSize(w, h, false);
    this.perspCam.aspect = w / h;
    this.perspCam.updateProjectionMatrix();
    (this.bgMat.uniforms.uResolution.value as THREE.Vector2).set(w * scale, h * scale);
    this.bgMat.uniforms.uFastMode.value = 0.0;
    (this.typeMat.uniforms.uResolution.value as THREE.Vector2).set(w * scale, h * scale);
    this.lastHeadFrac = -1;
    this.lastFeetFrac = -1;
    this.cachedWings = null;
    this.frameIdx = 0;
  }

  public render(st: AnimeStageState): CapsuleScreenBounds {
    this.frameIdx++;
    this.smoothDt += (st.dt - this.smoothDt) * 0.08;

    const damp = 1 - Math.exp(-st.dt * 5.2);
    const prevPx = this.smoothPtrX;
    const prevPy = this.smoothPtrY;
    this.smoothPtrX += (st.pointerX - this.smoothPtrX) * damp;
    this.smoothPtrY += (st.pointerY - this.smoothPtrY) * damp;
    const vDamp = 1 - Math.exp(-st.dt * 6.5);
    const invDt = 1 / Math.max(0.008, st.dt);
    this.ptrVelX += (Math.max(-3.5, Math.min(3.5, (this.smoothPtrX - prevPx) * invDt)) - this.ptrVelX) * vDamp;
    this.ptrVelY += (Math.max(-3.5, Math.min(3.5, (this.smoothPtrY - prevPy) * invDt)) - this.ptrVelY) * vDamp;

    // Advance short local halftone ripples in-place (zero allocation)
    let hasActiveRipple = false;
    for (let i = 0; i < this.ripples.length; i++) {
      const rp = this.ripples[i];
      if (rp.w > 0.003) {
        rp.z += st.dt;
        if (rp.z > 0.54) rp.w = 0;
        else hasActiveRipple = true;
      }
    }
    this.hoverTintSmooth += (this.hoverTintTarget - this.hoverTintSmooth) * (1 - Math.exp(-st.dt * 6.0));
    this.hoverTintCol.lerp(this.targetHoverTintCol, 1 - Math.exp(-st.dt * 8.0));

    // Immediate stand-mix & typography response (zero sluggish lag when switching tabs or scrolling sections!)
    this.smoothStandMix = st.standMix;
    this.typeSmoothAlpha += (this.typeTargetAlpha - this.typeSmoothAlpha) * (1 - Math.exp(-st.dt * 20.0));
    if (Math.abs(this.typeTargetAlpha - this.typeSmoothAlpha) < 0.015) this.typeSmoothAlpha = this.typeTargetAlpha;
    this.switchPulse = Math.max(0, this.switchPulse - st.dt * 2.1);

    const hDamp = 1 - Math.exp(-st.dt * 10.5);
    this.smoothHoverL += ((this.arrowHoverL ? 1 : 0) - this.smoothHoverL) * hDamp;
    this.smoothHoverR += ((this.arrowHoverR ? 1 : 0) - this.smoothHoverR) * hDamp;
    this.pressPulseL = Math.max(0, this.pressPulseL - st.dt * 4.5);
    this.pressPulseR = Math.max(0, this.pressPulseR - st.dt * 4.5);

    if (this.smoothStandMix > 0.01) {
      if (Math.abs(this.lastHeadFrac - st.standHeadFrac) > 0.002 || Math.abs(this.lastFeetFrac - st.standFeetFrac) > 0.002) {
        this.alignWorldToCharacter(st.standHeadFrac, st.standFeetFrac);
      }
      const baseCamZ = this.isPortrait ? 8.2 : 6.6;
      const baseCamY = this.isPortrait ? 0.42 : 0.36;
      const px = this.isPortrait || this.reduceMotion ? 0 : this.smoothPtrX * 0.40;
      const py = this.isPortrait || this.reduceMotion ? 0 : this.smoothPtrY * 0.14;
      this.perspCam.position.set(px, baseCamY + py, baseCamZ);
      this.perspCam.lookAt(0, this.capsuleCenterY * 0.2, 0);
      this.perspCam.updateMatrixWorld();
      this.updateProjectedCapsuleBounds(st.standFeetFrac);
      this.updateArrowTransformsAndProjection(st.time, st.showArrows);
    } else {
      this.capsuleBounds.active = 0;
      this.capsuleBounds.switchPulse = this.switchPulse;
      this.arrowLeftGroup.visible = false;
      this.arrowRightGroup.visible = false;
    }

    // Smart high-refresh pacing: on >80Hz displays (120Hz phones, 144Hz/240Hz monitors), cap calm idle backdrop to ~60Hz;
    // 60Hz phones & desktops ALWAYS stay at smooth native 60fps (never halve to 30fps after loading!)
    const isCalmIdle =
      st.settled &&
      !hasActiveRipple &&
      Math.hypot(this.ptrVelX, this.ptrVelY) < 0.04 &&
      this.hoverTintSmooth < 0.01 &&
      Math.abs(st.stageVel) < 0.015 &&
      this.switchPulse < 0.01 &&
      Math.abs(this.typeSmoothAlpha - this.typeTargetAlpha) < 0.01 &&
      this.smoothHoverL < 0.01 &&
      this.smoothHoverR < 0.01;
    if (isCalmIdle && this.smoothDt < 0.0125 && (this.frameIdx & 1) === 1) {
      return this.capsuleBounds;
    }

    const colDamp = 1 - Math.exp(-st.dt * 11.5);
    this.targetColA.set(st.accentA || '#695fb4');
    this.targetColB.set(st.accentB || '#ae5174');
    this.targetColWarm.set(st.accentWarm || '#e1dde3');
    this.colA.lerp(this.targetColA, colDamp);
    this.colB.lerp(this.targetColB, colDamp);
    this.colWarm.lerp(this.targetColWarm, colDamp);

    // Pass 1: Background Screentone & Living Stage Atmosphere
    const bu = this.bgMat.uniforms;
    bu.uTime.value = st.time;
    bu.uStage.value = st.stage;
    bu.uStageVel.value = st.stageVel;
    bu.uSwitchPulse.value = this.switchPulse;
    bu.uAudioLevel.value = st.audioLevel;
    bu.uHasChar.value = st.hasChar ? 1.0 : 0.0;
    bu.uStandMix.value = this.smoothStandMix;
    bu.uHasLeftArc.value = this.arcHasLeft ? 1.0 : 0.0;
    bu.uTextSide.value = st.textSide;
    (bu.uPointer.value as THREE.Vector2).set(this.smoothPtrX, this.smoothPtrY);
    (bu.uPointerVel.value as THREE.Vector2).set(this.ptrVelX, this.ptrVelY);
    (bu.uCharCenter.value as THREE.Vector2).set(st.charCenterX, 1.0 - st.charCenterY);
    (bu.uArrowL.value as THREE.Vector2).set(this.capsuleBounds.arrowLeft.x, this.capsuleBounds.arrowLeft.y);
    (bu.uArrowR.value as THREE.Vector2).set(this.capsuleBounds.arrowRight.x, this.capsuleBounds.arrowRight.y);
    bu.uFloatNorm.value = st.floatNorm;
    (bu.uHoverTint.value as THREE.Color).copy(this.hoverTintCol);
    bu.uHoverMix.value = this.hoverTintSmooth;
    (bu.uAccentA.value as THREE.Color).copy(this.colA);
    (bu.uAccentB.value as THREE.Color).copy(this.colB);
    (bu.uAccentWarm.value as THREE.Color).copy(this.colWarm);

    this.renderer.clear();
    this.renderer.render(this.bgScene, this.orthoCam);

    // Pass 2: 4x RGSS Supersampled Outer-Wing Dual-Language Shaded Typography (EN top-left, JP bottom-right!)
    if (this.typeSmoothAlpha > 0.004 && this.typeIsCenter) {
      const tu = this.typeMat.uniforms;
      const wings = (this.cachedWings ??= this.computeWingRects());
      (tu.uRectEn.value as THREE.Vector4).set(wings.en[0], wings.en[1], wings.en[2], wings.en[3]);
      (tu.uRectJp.value as THREE.Vector4).set(wings.jp[0], wings.jp[1], wings.jp[2], wings.jp[3]);
      tu.uWingMode.value = this.isPortrait ? 0.0 : 1.0;
      tu.uLowPower.value = 0.0;
      tu.uHasLeftArc.value = this.arcHasLeft ? 1.0 : 0.0;
      tu.uOuterPadX.value = wings.padX;
      tu.uOuterPadY.value = wings.padY;
      tu.uTime.value = st.time;
      tu.uAlpha.value = this.typeSmoothAlpha;
      tu.uAudioLevel.value = st.audioLevel;
      (tu.uPointer.value as THREE.Vector2).set(this.smoothPtrX, this.smoothPtrY);
      (tu.uAccentA.value as THREE.Color).copy(this.colA);
      (tu.uAccentB.value as THREE.Color).copy(this.colB);
      (tu.uAccentWarm.value as THREE.Color).copy(this.colWarm);
      this.renderer.render(this.typeScene, this.orthoCam);
    }

    // Pass 3: Back-half magical cocoon + floor cloud + Two-pass 3D sleeping crystal arrows
    if (this.smoothStandMix > 0.01) {
      const a = this.smoothStandMix;
      const cu = this.capsuleMat.uniforms;
      (cu.uAccentA.value as THREE.Color).copy(this.colA);
      (cu.uAccentB.value as THREE.Color).copy(this.colB);
      (cu.uAccentWarm.value as THREE.Color).copy(this.colWarm);
      cu.uTime.value = st.time;
      cu.uAlpha.value = a;
      cu.uSwitchPulse.value = this.switchPulse;
      cu.uAudioLevel.value = st.audioLevel;
      (cu.uPointer.value as THREE.Vector2).set(this.smoothPtrX, this.smoothPtrY);

      const fu = this.floorMat.uniforms;
      (fu.uAccentA.value as THREE.Color).copy(this.colA);
      (fu.uAccentB.value as THREE.Color).copy(this.colB);
      (fu.uAccentWarm.value as THREE.Color).copy(this.colWarm);
      fu.uTime.value = st.time;
      fu.uAlpha.value = a;
      fu.uSwitchPulse.value = this.switchPulse;
      fu.uFloatNorm.value = st.floatNorm;

      if (this.arrowLeftGroup.visible) {
        for (const m of this.arrowMatsL) {
          (m.uniforms.uAccentA.value as THREE.Color).copy(this.colA);
          (m.uniforms.uAccentB.value as THREE.Color).copy(this.colB);
          (m.uniforms.uAccentWarm.value as THREE.Color).copy(this.colWarm);
          m.uniforms.uTime.value = st.time;
          m.uniforms.uAlpha.value = a;
          m.uniforms.uHover.value = this.smoothHoverL;
          m.uniforms.uPress.value = this.pressPulseL;
        }
        for (const m of this.arrowMatsR) {
          (m.uniforms.uAccentA.value as THREE.Color).copy(this.colA);
          (m.uniforms.uAccentB.value as THREE.Color).copy(this.colB);
          (m.uniforms.uAccentWarm.value as THREE.Color).copy(this.colWarm);
          m.uniforms.uTime.value = st.time;
          m.uniforms.uAlpha.value = a;
          m.uniforms.uHover.value = this.smoothHoverR;
          m.uniforms.uPress.value = this.pressPulseR;
        }
      }

      this.renderer.clearDepth();
      this.renderer.render(this.worldScene, this.perspCam);
    }

    return this.capsuleBounds;
  }
}
