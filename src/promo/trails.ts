import * as THREE from 'three';

/**
 * Comet trails that run along a letter's outline (front and back faces).
 * Each comet completes an integer number of laps per loop, so the
 * animation repeats exactly.
 */

const SAMPLES = 320;
const TRAIL_LEN = 44;

interface Comet {
  path: Float32Array; // resampled xy pairs
  z: number;
  laps: number; // signed integer
  offset: number;
  length: number; // fraction of contour
  headSize: number;
  bodySize: number;
}

function resample(points: THREE.Vector2[]): Float32Array {
  const pts = points.slice();
  if (pts.length > 1 && pts[0].distanceTo(pts[pts.length - 1]) < 1e-5) pts.pop();
  const n = pts.length;
  const cum: number[] = [0];
  for (let i = 1; i <= n; i++) {
    cum.push(cum[i - 1] + pts[i % n].distanceTo(pts[i - 1]));
  }
  const total = cum[n];
  const out = new Float32Array(SAMPLES * 2);
  let seg = 0;
  for (let k = 0; k < SAMPLES; k++) {
    const target = (k / SAMPLES) * total;
    while (seg < n - 1 && cum[seg + 1] < target) seg++;
    const a = pts[seg];
    const b = pts[(seg + 1) % n];
    const segLen = cum[seg + 1] - cum[seg] || 1;
    const t = (target - cum[seg]) / segLen;
    out[k * 2] = a.x + (b.x - a.x) * t;
    out[k * 2 + 1] = a.y + (b.y - a.y) * t;
  }
  return out;
}

function sample(path: Float32Array, u: number, out: { x: number; y: number }) {
  const f = (((u % 1) + 1) % 1) * SAMPLES;
  const i = Math.floor(f) % SAMPLES;
  const j = (i + 1) % SAMPLES;
  const t = f - Math.floor(f);
  out.x = path[i * 2] + (path[j * 2] - path[i * 2]) * t;
  out.y = path[i * 2 + 1] + (path[j * 2 + 1] - path[i * 2 + 1]) * t;
}

export class LetterTrails {
  readonly points: THREE.Points;
  private comets: Comet[] = [];
  private posAttr: THREE.BufferAttribute;
  private alphaAttr: THREE.BufferAttribute;
  private sizeAttr: THREE.BufferAttribute;
  private tmp = { x: 0, y: 0 };

  constructor(
    contours: THREE.Vector2[][],
    frontZ: number,
    material: THREE.ShaderMaterial,
    seed: number
  ) {
    const outer = resample(contours[0]);
    const hole = contours[1] ? resample(contours[1]) : null;
    const zf = frontZ + 0.012;
    const rnd = (k: number) => {
      const x = Math.sin(seed * 12.9898 + k * 78.233) * 43758.5453;
      return x - Math.floor(x);
    };

    this.comets.push(
      { path: outer, z: zf, laps: 2, offset: rnd(1), length: 0.2, headSize: 0.42, bodySize: 0.07 },
      { path: outer, z: zf, laps: -1, offset: rnd(2), length: 0.14, headSize: 0.32, bodySize: 0.055 },
      { path: outer, z: -zf, laps: 3, offset: rnd(3), length: 0.18, headSize: 0.36, bodySize: 0.06 }
    );
    if (hole) {
      this.comets.push({ path: hole, z: zf, laps: 4, offset: rnd(4), length: 0.35, headSize: 0.26, bodySize: 0.05 });
    }

    const total = this.comets.length * TRAIL_LEN;
    const geo = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(new Float32Array(total * 3), 3);
    this.alphaAttr = new THREE.BufferAttribute(new Float32Array(total), 1);
    this.sizeAttr = new THREE.BufferAttribute(new Float32Array(total), 1);
    const head = new Float32Array(total);
    this.posAttr.setUsage(THREE.DynamicDrawUsage);
    this.alphaAttr.setUsage(THREE.DynamicDrawUsage);

    for (let c = 0; c < this.comets.length; c++) {
      const cm = this.comets[c];
      for (let k = 0; k < TRAIL_LEN; k++) {
        const i = c * TRAIL_LEN + k;
        head[i] = k === 0 ? 1 : 0;
        const fall = 1 - k / TRAIL_LEN;
        this.sizeAttr.setX(i, k === 0 ? cm.headSize : cm.bodySize * (0.35 + 0.65 * fall));
      }
    }

    geo.setAttribute('position', this.posAttr);
    geo.setAttribute('aAlpha', this.alphaAttr);
    geo.setAttribute('aSize', this.sizeAttr);
    geo.setAttribute('aHead', new THREE.BufferAttribute(head, 1));

    this.points = new THREE.Points(geo, material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
  }

  /** loop01: 0..1 progress through the loop. intensity: 0..1 */
  update(loop01: number, intensity: number) {
    for (let c = 0; c < this.comets.length; c++) {
      const cm = this.comets[c];
      const headU = cm.offset + loop01 * cm.laps;
      const dir = Math.sign(cm.laps);
      for (let k = 0; k < TRAIL_LEN; k++) {
        const i = c * TRAIL_LEN + k;
        const u = headU - dir * (k / TRAIL_LEN) * cm.length;
        sample(cm.path, u, this.tmp);
        this.posAttr.setXYZ(i, this.tmp.x, this.tmp.y, cm.z);
        const fall = 1 - k / TRAIL_LEN;
        const a = k === 0 ? 1 : Math.pow(fall, 1.7) * 0.9;
        this.alphaAttr.setX(i, a * intensity);
      }
    }
    this.posAttr.needsUpdate = true;
    this.alphaAttr.needsUpdate = true;
  }
}
