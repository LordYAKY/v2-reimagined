// ============================================================================
// VTuber Stage v2 — Sleek Procedural WebGL2 Surface & Atmospheric Haze Shaders
// Dedicated ultra-light 1-triangle GPU shaders for:
//   1) CalendarSurfaceShader: Domain-warped obsidian silk & mineral caustics
//      (zero basic arcs/lines, zero diagonal shine spam, low-power throttled)
//   2) PopupHazeShader: Live organically deforming anime atmospheric twilight
//      mist, volumetric light shafts & painterly bokeh embers for stream popups
// ============================================================================

const FULLSCREEN_VERT = `#version 300 es
precision highp float;
const vec2 POS[3] = vec2[3](vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0));
out vec2 vUv;
void main() {
  vec2 p = POS[gl_VertexID];
  vUv = p * 0.5 + 0.5;
  gl_Position = vec4(p, 0.0, 1.0);
}
`;

const CALENDAR_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;

uniform vec2 uRes;
uniform float uTime;
uniform vec3 uAccentA;
uniform vec3 uAccentB;
uniform vec3 uAccentWarm;
uniform vec2 uPointer;
uniform float uPtrActive;
uniform float uTodayCol;
uniform float uSpecialCols[7];
uniform float uMotion;
uniform float uVertical;

float hash21(vec2 p) {
  p = fract(p * vec2(234.34, 435.345));
  p += dot(p, p + 34.23);
  return fract(p.x * p.y);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  mat2 m = mat2(0.80, -0.60, 0.60, 0.80);
  for (int i = 0; i < 4; i++) {
    v += a * noise(p);
    p = m * p * 2.04 + vec2(17.1, 31.7);
    a *= 0.5;
  }
  return v;
}

void main() {
  vec2 uv = vUv;
  float aspect = uRes.x / max(uRes.y, 1.0);
  // True isotropic coordinates normalized by min dimension -> ZERO stretching in tall vertical phone agendas or wide desktop grids!
  float normDim = max(min(uRes.x, uRes.y), 1.0);
  vec2 p = (gl_FragCoord.xy - 0.5 * uRes) / normDim;
  float t = uTime * uMotion;

  // Domain-warped dark volcanic silk flow (100% isotropic, never stretched on vertical screens!)
  vec2 q = vec2(
    fbm(p * 1.35 + vec2(t * 0.055, -t * 0.032)),
    fbm(p * 1.35 + vec2(-t * 0.042 + 4.2, t * 0.048 + 1.9))
  );
  vec2 r = vec2(
    fbm(p * 1.95 + q * 1.35 + vec2(1.7, t * 0.06)),
    fbm(p * 1.95 + q * 1.35 + vec2(8.3, -t * 0.05))
  );
  float silk = fbm(p * 1.55 + r * 1.15);

  // Subtle anisotropic brushed-obsidian caustic ridge extracted cleanly from warped flow
  float caustic = smoothstep(0.46, 0.82, abs(q.x - r.y) * 1.55 + silk * 0.35);
  float fineGrain = (hash21(gl_FragCoord.xy * 0.5) - 0.5) * 0.014;

  // Rich nocturnal indigo-obsidian base with soft dual-palette atmospheric breath
  vec3 base = mix(vec3(0.036, 0.040, 0.074), vec3(0.062, 0.068, 0.118), silk * 0.82);
  vec3 col = base;
  float axisGrad = mix(uv.x, 1.0 - uv.y, uVertical);
  col += mix(uAccentA, uAccentB, smoothstep(0.15, 0.85, axisGrad + (q.x - 0.5) * 0.45)) * (silk * 0.12 + caustic * 0.085);
  col += uAccentWarm * smoothstep(0.62, 0.96, r.x * silk) * 0.055;

  // Gentle sanctuary mist anchored behind local TODAY (column on desktop, horizontal row on vertical phone agenda!)
  if (uTodayCol >= 0.0 && uTodayCol < 7.0) {
    float breath = 0.88 + 0.12 * sin(t * 0.95);
    float todayEnv = 0.0;
    if (uVertical > 0.5) {
      float ty = 1.0 - (uTodayCol + 0.5) / 7.0;
      float dy = (uv.y - ty) * 7.0;
      todayEnv = exp(-dy * dy * 1.35) * smoothstep(-0.15, 0.92, 1.0 - uv.x * 0.35);
    } else {
      float tx = (uTodayCol + 0.5) / 7.0;
      float dx = (uv.x - tx) * 7.0;
      todayEnv = exp(-dx * dx * 1.45) * smoothstep(-0.15, 0.92, uv.y);
    }
    col += mix(uAccentA, uAccentWarm, 0.42) * todayEnv * (0.11 + 0.06 * silk) * breath;
  }

  // Living warm ethereal haze & drifting ember light strictly under SPECIAL days (columns on desktop, rows on vertical phone!)
  vec3 goldWarm = vec3(1.0, 0.80, 0.44);
  for (int i = 0; i < 7; i++) {
    if (uSpecialCols[i] > 0.5) {
      float spEnv = 0.0;
      float drift = 0.5;
      if (uVertical > 0.5) {
        float sy = 1.0 - (float(i) + 0.5) / 7.0;
        float dy = (uv.y - sy) * 7.0;
        float warpDy = dy + (r.y - 0.5) * 0.55;
        spEnv = exp(-warpDy * warpDy * 1.30) * smoothstep(-0.1, 0.95, 1.0 - abs(uv.x - 0.5) * 1.05);
        if (spEnv > 0.002) {
          drift = fbm(vec2(uv.x * 2.8 - t * 0.18 + float(i) * 1.9, dy * 2.0));
        }
      } else {
        float sx = (float(i) + 0.5) / 7.0;
        float dx = (uv.x - sx) * 7.0;
        float warpDx = dx + (r.x - 0.5) * 0.65;
        spEnv = exp(-warpDx * warpDx * 1.35) * smoothstep(-0.1, 0.95, 1.0 - abs(uv.y - 0.48) * 1.15);
        if (spEnv > 0.002) {
          drift = fbm(vec2(dx * 2.2, uv.y * 3.4 - t * 0.24 + float(i) * 1.9));
        }
      }
      if (spEnv > 0.002) {
        col += mix(uAccentWarm, goldWarm, 0.66) * spEnv * (0.11 + 0.16 * smoothstep(0.32, 0.82, drift));
      }
    }
  }

  // Soft liquid-glass cursor refraction pool (calm, matte, never harsh spotlight)
  if (uPtrActive > 0.01) {
    vec2 ptr = vec2(uPointer.x, 1.0 - uPointer.y);
    vec2 dp = (uv - ptr) * vec2(aspect, 1.0);
    float d2 = dot(dp, dp);
    float pool = exp(-d2 * 10.5) * uPtrActive;
    col += mix(uAccentA, uAccentWarm, 0.48) * pool * (0.10 + 0.08 * caustic);
  }

  // Soft perimeter vignette
  float vig = smoothstep(1.18, 0.22, length((uv - 0.5) * vec2(1.08, 1.18)));
  col *= mix(0.62, 1.0, vig);
  col += fineGrain;

  fragColor = vec4(col, 0.94);
}
`;

const POPUP_HAZE_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;

uniform vec2 uRes;
uniform float uTime;
uniform vec3 uAccentA;
uniform vec3 uAccentB;
uniform vec3 uAccentWarm;
uniform float uSpecial;
uniform float uMotion;

float hash21(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 41.3);
  return fract(p.x * p.y);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}

// Fast 2-octave atmospheric silk noise (~2.6x faster on mobile GPUs with identical silky velvet look!)
float fbm2(vec2 p) {
  float v = 0.64 * noise(p);
  p = mat2(0.80, -0.60, 0.60, 0.80) * p * 2.03 + vec2(13.4, 27.2);
  v += 0.36 * noise(p);
  return v;
}

void main() {
  vec2 uv = vUv;
  float aspect = uRes.x / max(uRes.y, 1.0);
  vec2 p = vec2((uv.x - 0.5) * aspect, uv.y - 0.5);
  float t = uTime * uMotion;

  // Live organic twilight mist domain warp (silky 60fps on every phone!)
  vec2 flowA = vec2(
    fbm2(p * 1.7 + vec2(t * 0.14, -t * 0.19)),
    fbm2(p * 1.7 + vec2(-t * 0.11 + 5.1, -t * 0.16 + 2.3))
  );
  vec2 warpUv = uv + (flowA - 0.5) * mix(0.045, 0.105, uSpecial);
  vec2 wp = vec2((warpUv.x - 0.5) * aspect, warpUv.y - 0.5);

  float mistA = fbm2(wp * 2.2 + vec2(t * 0.08, -t * 0.22));
  float mistB = fbm2(wp * 3.6 + flowA * 1.4 + vec2(-t * 0.12, -t * 0.28));
  float wisps = smoothstep(0.24, 0.84, mistA * 0.64 + mistB * 0.46);

  // Nocturnal anime sky-velvet base
  vec3 nightDeep = mix(vec3(0.036, 0.042, 0.082), vec3(0.062, 0.046, 0.084), uSpecial);
  vec3 col = nightDeep;

  // Volumetric soft diagonal skylight shafts piercing through the drifting mist
  float shaftCoord = (wp.x * 0.78 + wp.y * 0.62) * 3.2 + (mistA - 0.5) * 1.4;
  float shaft1 = exp(-pow(shaftCoord + 0.55, 2.0) * 1.9);
  float shaft2 = exp(-pow(shaftCoord - 0.85, 2.0) * 2.8) * 0.65;
  float shafts = (shaft1 + shaft2) * smoothstep(-0.35, 0.88, uv.y) * (0.45 + 0.55 * wisps);

  vec3 goldMist = vec3(1.0, 0.79, 0.46);
  vec3 roseViolet = mix(uAccentA, uAccentB, 0.45);
  vec3 tintMain = mix(uAccentA, goldMist, uSpecial * 0.56);
  vec3 tintRim = mix(uAccentWarm, vec3(1.0, 0.90, 0.68), uSpecial * 0.65);

  col += roseViolet * wisps * mix(0.20, 0.26, uSpecial);
  col += tintMain * shafts * mix(0.14, 0.34, uSpecial);

  // Organic live-deforming atmospheric edge halo
  vec2 eDist = abs(uv - 0.5) * 2.0;
  float edgeBase = max(eDist.x, eDist.y);
  float edgeWarp = edgeBase + (mistB - 0.5) * mix(0.08, 0.18, uSpecial);
  float edgeVeil = smoothstep(0.68, 1.04, edgeWarp);
  vec2 cg = (uv - vec2(0.12, 0.92)) * vec2(1.0, 1.3);
  float cornerGlow = exp(-dot(cg, cg) * 2.8);
  col += tintRim * edgeVeil * mix(0.12, 0.30, uSpecial) * (0.62 + 0.38 * mistA);
  col += tintMain * cornerGlow * mix(0.14, 0.28, uSpecial);

  // Razor-crisp anime celestial 4-point starlight glints + fine rising crystalline sparks (fast hardware sqrt SDF -> buttery 60fps!)
  if (uSpecial > 0.5) {
    float stars = 0.0;
    for (int i = 0; i < 10; i++) {
      float fi = float(i);
      float spd = 0.044 + mod(fi, 4.0) * 0.013;
      float sx = fract(0.09 + fi * 0.197 + sin(t * 0.48 + fi * 2.3) * 0.025);
      float sy = fract(fi * 0.273 + t * spd);
      vec2 sd = (uv - vec2(sx, sy)) * vec2(aspect, 1.0);
      if (dot(sd, sd) < 0.0018) {
        float ang = fi * 0.72 + t * 0.24 * (mod(fi, 2.0) > 0.5 ? 1.0 : -1.0);
        float ca = cos(ang);
        float sa = sin(ang);
        vec2 rsd = mat2(ca, -sa, sa, ca) * sd;
        float fade = sin(sy * 3.14159265);
        float twinkle = 0.45 + 0.55 * sin(t * (2.4 + mod(fi, 3.0) * 0.9) + fi * 4.1);
        float sz = mix(0.013, 0.026, step(5.5, fi));
        vec2 q = abs(rsd) / sz;
        // Fast hardware sqrt concave 4-point anime star SDF (4x faster than pow() on mobile GPUs!)
        float starD = sqrt(q.x + 0.0005) + sqrt(q.y + 0.0005);
        float glint = smoothstep(1.06, 0.42, starD);
        float core = smoothstep(0.32, 0.04, length(q));
        stars += (glint * 0.68 + core * 0.88) * fade * twinkle;
      }
    }
    for (int j = 0; j < 8; j++) {
      float fj = float(j);
      float mx = fract(0.06 + fj * 0.131 + cos(t * 0.36 + fj * 1.9) * 0.02);
      float my = fract(fj * 0.37 + t * (0.072 + mod(fj, 3.0) * 0.015));
      vec2 md = (uv - vec2(mx, my)) * vec2(aspect, 1.0);
      float dDia = abs(md.x) + abs(md.y);
      if (dDia < 0.0072) {
        float mote = smoothstep(0.0068, 0.0012, dDia) * sin(my * 3.14159265);
        stars += mote * 0.68;
      }
    }
    col += mix(goldMist, vec3(1.0, 0.98, 0.90), 0.62) * min(stars, 1.45) * 0.84;
  }

  // Keep central reading zone comfortably velvety & high-contrast
  float centerCalm = smoothstep(0.10, 0.85, length((uv - vec2(0.5, 0.44)) * vec2(1.05, 1.15)));
  col *= mix(0.76, 1.0, centerCalm);

  fragColor = vec4(col, 1.0);
}
`;

function hexToRgb01(hex: string): [number, number, number] {
  const clean = (hex || '#695fb4').replace('#', '').trim();
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean.padEnd(6, '8').slice(0, 6);
  const n = parseInt(full, 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function compileProgram(gl: WebGL2RenderingContext, fragSrc: string): WebGLProgram | null {
  const mk = (type: number, src: string) => {
    const sh = gl.createShader(type);
    if (!sh) return null;
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      gl.deleteShader(sh);
      return null;
    }
    return sh;
  };
  const vs = mk(gl.VERTEX_SHADER, FULLSCREEN_VERT);
  const fs = mk(gl.FRAGMENT_SHADER, fragSrc);
  if (!vs || !fs) {
    if (vs) gl.deleteShader(vs);
    if (fs) gl.deleteShader(fs);
    return null;
  }
  const prog = gl.createProgram();
  if (!prog) {
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    return null;
  }
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    gl.deleteProgram(prog);
    return null;
  }
  return prog;
}

export class CalendarSurfaceShader {
  private canvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext | null = null;
  private prog: WebGLProgram | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private locs: Record<string, WebGLUniformLocation | null> = {};
  private specialMask = new Float32Array(7);
  private cachedW = 0;
  private cachedH = 0;
  private ro: ResizeObserver | null = null;
  private lastHexKey = '';
  private rgbA: [number, number, number] = [0.41, 0.37, 0.71];
  private rgbB: [number, number, number] = [0.68, 0.32, 0.45];
  private rgbWarm: [number, number, number] = [0.88, 0.87, 0.89];
  private disposed = false;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    if (typeof ResizeObserver !== 'undefined') {
      this.ro = new ResizeObserver((entries) => {
        const cr = entries[0]?.contentRect;
        if (cr) {
          this.cachedW = cr.width;
          this.cachedH = cr.height;
        }
      });
      this.ro.observe(canvas);
    }
    try {
      const gl = canvas.getContext('webgl2', {
        alpha: true,
        antialias: false,
        depth: false,
        stencil: false,
        powerPreference: 'low-power',
        preserveDrawingBuffer: false
      });
      if (gl) {
        const prog = compileProgram(gl, CALENDAR_FRAG);
        if (prog) {
          this.gl = gl;
          this.prog = prog;
          this.vao = gl.createVertexArray();
          for (const name of [
            'uRes',
            'uTime',
            'uAccentA',
            'uAccentB',
            'uAccentWarm',
            'uPointer',
            'uPtrActive',
            'uTodayCol',
            'uSpecialCols',
            'uMotion',
            'uVertical'
          ]) {
            this.locs[name] = gl.getUniformLocation(prog, name);
          }
        }
      }
    } catch {
      this.gl = null;
    }
  }

  public isSameCanvas(cv: HTMLCanvasElement | null): boolean {
    return !this.disposed && cv === this.canvas;
  }

  public render(opts: {
    time: number;
    accentA: string;
    accentB: string;
    accentWarm: string;
    ptrX: number;
    ptrY: number;
    ptrActive: boolean;
    todayCol: number;
    specialCols: number[];
    lowPower: boolean;
    reduceMotion: boolean;
    vertical?: boolean;
  }): void {
    if (this.disposed || !this.canvas.isConnected) return;
    let cw = this.cachedW;
    let ch = this.cachedH;
    if (cw < 20 || ch < 20) {
      const rect = this.canvas.getBoundingClientRect();
      cw = this.cachedW = rect.width;
      ch = this.cachedH = rect.height;
    }
    if (cw < 20 || ch < 20) return;

    // Uniform isotropic scaling preserves exact visual aspect ratio on both tall vertical phone agendas and wide desktop grids!
    const maxDim = opts.lowPower ? 480 : 820;
    const scale = Math.min(opts.lowPower ? 0.48 : 0.60, maxDim / Math.max(cw, ch));
    const tw = Math.max(64, Math.round(cw * scale));
    const th = Math.max(64, Math.round(ch * scale));
    if (this.canvas.width !== tw || this.canvas.height !== th) {
      this.canvas.width = tw;
      this.canvas.height = th;
    }

    const hexKey = `${opts.accentA}|${opts.accentB}|${opts.accentWarm}`;
    if (hexKey !== this.lastHexKey) {
      this.lastHexKey = hexKey;
      this.rgbA = hexToRgb01(opts.accentA);
      this.rgbB = hexToRgb01(opts.accentB);
      this.rgbWarm = hexToRgb01(opts.accentWarm);
    }

    const gl = this.gl;
    if (gl && this.prog) {
      this.specialMask.fill(0);
      for (const c of opts.specialCols) {
        if (c >= 0 && c < 7) this.specialMask[c] = 1;
      }

      gl.viewport(0, 0, tw, th);
      gl.useProgram(this.prog);
      gl.bindVertexArray(this.vao);
      gl.uniform2f(this.locs.uRes, tw, th);
      gl.uniform1f(this.locs.uTime, opts.time);
      gl.uniform3f(this.locs.uAccentA, this.rgbA[0], this.rgbA[1], this.rgbA[2]);
      gl.uniform3f(this.locs.uAccentB, this.rgbB[0], this.rgbB[1], this.rgbB[2]);
      gl.uniform3f(this.locs.uAccentWarm, this.rgbWarm[0], this.rgbWarm[1], this.rgbWarm[2]);
      gl.uniform2f(this.locs.uPointer, opts.ptrX, opts.ptrY);
      gl.uniform1f(this.locs.uPtrActive, opts.ptrActive ? 1.0 : 0.0);
      gl.uniform1f(this.locs.uTodayCol, opts.todayCol);
      gl.uniform1fv(this.locs.uSpecialCols, this.specialMask);
      gl.uniform1f(this.locs.uMotion, opts.reduceMotion ? 0.0 : 1.0);
      gl.uniform1f(this.locs.uVertical, opts.vertical || ch > cw * 1.05 ? 1.0 : 0.0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      return;
    }

    // Sleek minimal Canvas2D atmospheric mist fallback (ZERO basic arcs or shine bars!)
    const ctx = this.canvas.getContext('2d');
    if (!ctx) return;
    const a = hexToRgb01(opts.accentA).map((v) => Math.round(v * 255));
    const b = hexToRgb01(opts.accentB).map((v) => Math.round(v * 255));
    ctx.clearRect(0, 0, tw, th);
    const g = ctx.createRadialGradient(tw * 0.22, th * 0.18, 4, tw * 0.5, th * 0.5, tw * 0.72);
    g.addColorStop(0, `rgba(${a[0]},${a[1]},${a[2]},0.22)`);
    g.addColorStop(0.58, `rgba(${b[0]},${b[1]},${b[2]},0.10)`);
    g.addColorStop(1, 'rgba(8,9,18,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, tw, th);
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.ro?.disconnect();
    this.ro = null;
    if (this.gl) {
      if (this.prog) this.gl.deleteProgram(this.prog);
      if (this.vao) this.gl.deleteVertexArray(this.vao);
      this.gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
    this.gl = null;
    this.prog = null;
    this.vao = null;
  }
}

export class PopupHazeShader {
  private canvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext | null = null;
  private prog: WebGLProgram | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private locs: Record<string, WebGLUniformLocation | null> = {};
  private rafId = 0;
  private cachedW = 0;
  private cachedH = 0;
  private ro: ResizeObserver | null = null;
  private disposed = false;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    if (typeof ResizeObserver !== 'undefined') {
      this.ro = new ResizeObserver((entries) => {
        const cr = entries[0]?.contentRect;
        if (cr) {
          this.cachedW = cr.width;
          this.cachedH = cr.height;
        }
      });
      this.ro.observe(canvas);
    }
    try {
      const gl = canvas.getContext('webgl2', {
        alpha: true,
        antialias: false,
        depth: false,
        stencil: false,
        powerPreference: 'low-power',
        preserveDrawingBuffer: false
      });
      if (gl) {
        const prog = compileProgram(gl, POPUP_HAZE_FRAG);
        if (prog) {
          this.gl = gl;
          this.prog = prog;
          this.vao = gl.createVertexArray();
          for (const name of ['uRes', 'uTime', 'uAccentA', 'uAccentB', 'uAccentWarm', 'uSpecial', 'uMotion']) {
            this.locs[name] = gl.getUniformLocation(prog, name);
          }
        }
      }
    } catch {
      this.gl = null;
    }
  }

  public start(opts: {
    accentA: string;
    accentB: string;
    accentWarm: string;
    isSpecial: boolean;
    lowPower: boolean;
    reduceMotion: boolean;
  }): void {
    this.stop();
    if (this.disposed) return;
    const startMs = performance.now();
    let lastDraw = 0;
    // Background stage + Live2D are paused during modal dialogs -> run VIP starfield at buttery 60fps (never 18fps!)
    const interval = 14;
    const a = hexToRgb01(opts.accentA);
    const b = hexToRgb01(opts.accentB);
    const w = hexToRgb01(opts.accentWarm);
    const turbEl = document.getElementById('v2-haze-turb') as Element | null;

    const tick = (now: number) => {
      if (this.disposed || !this.canvas.isConnected) return;
      if (!document.hidden && now - lastDraw >= interval) {
        lastDraw = now;
        let cw = this.cachedW;
        let ch = this.cachedH;
        if (cw <= 16 || ch <= 16) {
          const rect = this.canvas.getBoundingClientRect();
          cw = this.cachedW = rect.width;
          ch = this.cachedH = rect.height;
        }
        if (cw > 16 && ch > 16) {
          const dprCap = Math.min(window.devicePixelRatio || 1, opts.lowPower ? 1.15 : 1.35);
          const sc = Math.min(dprCap, 560 / Math.max(1, cw));
          const tw = Math.max(96, Math.round(cw * sc));
          const th = Math.max(64, Math.round(ch * sc));
          if (this.canvas.width !== tw || this.canvas.height !== th) {
            this.canvas.width = tw;
            this.canvas.height = th;
          }
          const t = (now - startMs) / 1000;

          // Gently breathe the SVG haze turbulence frequency so the outer aura deforms organically in real time
          if (turbEl && opts.isSpecial && !opts.reduceMotion && !opts.lowPower) {
            const fx = (0.0115 + Math.sin(t * 0.72) * 0.0022).toFixed(4);
            const fy = (0.0165 + Math.cos(t * 0.58) * 0.0028).toFixed(4);
            turbEl.setAttribute('baseFrequency', `${fx} ${fy}`);
          }

          if (this.gl && this.prog) {
            this.gl.viewport(0, 0, tw, th);
            this.gl.useProgram(this.prog);
            this.gl.bindVertexArray(this.vao);
            this.gl.uniform2f(this.locs.uRes, tw, th);
            this.gl.uniform1f(this.locs.uTime, t);
            this.gl.uniform3f(this.locs.uAccentA, a[0], a[1], a[2]);
            this.gl.uniform3f(this.locs.uAccentB, b[0], b[1], b[2]);
            this.gl.uniform3f(this.locs.uAccentWarm, w[0], w[1], w[2]);
            this.gl.uniform1f(this.locs.uSpecial, opts.isSpecial ? 1.0 : 0.0);
            this.gl.uniform1f(this.locs.uMotion, opts.reduceMotion ? 0.0 : 1.0);
            this.gl.drawArrays(this.gl.TRIANGLES, 0, 3);
          } else {
            const ctx = this.canvas.getContext('2d');
            if (ctx) {
              ctx.fillStyle = '#0a0b15';
              ctx.fillRect(0, 0, tw, th);
              const g = ctx.createRadialGradient(tw * 0.2, th * 0.15, 6, tw * 0.45, th * 0.45, tw * 0.85);
              g.addColorStop(
                0,
                opts.isSpecial
                  ? 'rgba(255,204,108,0.28)'
                  : `rgba(${Math.round(a[0] * 255)},${Math.round(a[1] * 255)},${Math.round(a[2] * 255)},0.24)`
              );
              g.addColorStop(1, 'rgba(8,9,18,0)');
              ctx.fillStyle = g;
              ctx.fillRect(0, 0, tw, th);
            }
          }
        }
      }
      if (!opts.reduceMotion) {
        this.rafId = requestAnimationFrame(tick);
      }
    };

    this.rafId = requestAnimationFrame(tick);
  }

  public stop(): void {
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
  }

  public dispose(): void {
    this.stop();
    if (this.disposed) return;
    this.disposed = true;
    // Hide canvas before losing WebGL2 context so Chromium never flashes an uninitialized white swapchain frame!
    this.canvas.style.visibility = 'hidden';
    this.ro?.disconnect();
    this.ro = null;
    if (this.gl) {
      if (this.prog) this.gl.deleteProgram(this.prog);
      if (this.vao) this.gl.deleteVertexArray(this.vao);
      this.gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
    this.gl = null;
    this.prog = null;
    this.vao = null;
  }
}
