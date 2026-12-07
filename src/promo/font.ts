import * as THREE from 'three';

/**
 * Bespoke Sculptural Ceramic Display Typeface for "YAKI FUYUMI".
 * Hand-crafted plump organic silhouettes smoothed via closed Chaikin B-spline
 * subdivision + deep pillowed 3D bevels — zero sharp edges, zero thin strokes,
 * zero generic sans-serif geometry.
 */

export interface GlyphSpec {
  char: string;
  width: number;
  build: () => THREE.Shape;
}

/**
 * Closed Chaikin corner-cutting subdivision.
 * Variation-diminishing (never self-intersects or loops) and eliminates every
 * sharp vertex into a continuous, plush organic spline.
 */
function smoothClosedPts(
  pts: Array<[number, number]>,
  iterations = 4
): THREE.Vector2[] {
  let curr = pts.map(([x, y]) => new THREE.Vector2(x, y));
  for (let it = 0; it < iterations; it++) {
    const next: THREE.Vector2[] = [];
    const n = curr.length;
    for (let i = 0; i < n; i++) {
      const a = curr[i];
      const b = curr[(i + 1) % n];
      next.push(
        new THREE.Vector2(a.x * 0.75 + b.x * 0.25, a.y * 0.75 + b.y * 0.25),
        new THREE.Vector2(a.x * 0.25 + b.x * 0.75, a.y * 0.25 + b.y * 0.75)
      );
    }
    curr = next;
  }
  return curr;
}

function blobShape(outerPts: Array<[number, number]>, holePts?: Array<[number, number]>): THREE.Shape {
  const sm = smoothClosedPts(outerPts, 4);
  const shape = new THREE.Shape();
  shape.moveTo(sm[0].x, sm[0].y);
  for (let i = 1; i < sm.length; i++) shape.lineTo(sm[i].x, sm[i].y);
  shape.closePath();

  if (holePts) {
    const hsm = smoothClosedPts(holePts, 4);
    const hole = new THREE.Path();
    hole.moveTo(hsm[0].x, hsm[0].y);
    for (let i = 1; i < hsm.length; i++) hole.lineTo(hsm[i].x, hsm[i].y);
    hole.closePath();
    shape.holes.push(hole);
  }
  return shape;
}

/** Y — Plump tulip-crowned sculpture with lush rounded lobes and a cushioned pedestal base */
function buildY(): THREE.Shape {
  const w = 2.66;
  const cx = 1.33;
  return blobShape([
    [cx - 0.50, 0.0],
    [cx + 0.50, 0.0],
    [cx + 0.56, 0.36],
    [cx + 0.44, 0.96],
    [w - 0.06, 1.94],
    [w, 2.42],
    [w - 0.26, 2.62],
    [w - 0.72, 2.58],
    [cx + 0.22, 1.56],
    [cx, 1.44],
    [cx - 0.22, 1.56],
    [0.72, 2.58],
    [0.26, 2.62],
    [0.0, 2.42],
    [0.06, 1.94],
    [cx - 0.44, 0.96],
    [cx - 0.56, 0.36],
  ]);
}

/** A — Broad-shouldered soft-domed arch with chunky bell-bottom feet & teardrop counter */
function buildA(): THREE.Shape {
  const w = 2.74;
  const cx = 1.37;
  return blobShape(
    [
      [0.04, 0.0],
      [0.84, 0.0],
      [0.98, 0.32],
      [0.96, 0.52],
      [cx, 0.58],
      [w - 0.96, 0.52],
      [w - 0.98, 0.32],
      [w - 0.84, 0.0],
      [w - 0.04, 0.0],
      [w, 0.40],
      [w - 0.38, 1.62],
      [cx + 0.54, 2.46],
      [cx, 2.64],
      [cx - 0.54, 2.46],
      [0.38, 1.62],
      [0.0, 0.40],
    ],
    // Clockwise plush teardrop counter
    [
      [cx, 1.76],
      [cx + 0.26, 1.16],
      [cx, 1.06],
      [cx - 0.26, 1.16],
    ]
  );
}

/** K — Cushioned monolith pillar with organic sweeping upper droplet & plush lower kick */
function buildK(): THREE.Shape {
  const w = 2.62;
  return blobShape([
    [0.04, 0.0],
    [0.92, 0.0],
    [0.98, 0.36],
    [0.92, 0.88],
    [1.14, 0.94],
    [1.64, 0.04],
    [w - 0.10, 0.0],
    [w, 0.36],
    [2.32, 0.82],
    [1.76, 1.36],
    [2.34, 1.94],
    [w - 0.04, 2.40],
    [w - 0.36, 2.62],
    [1.72, 2.58],
    [1.14, 1.76],
    [0.92, 1.76],
    [0.98, 2.34],
    [0.88, 2.62],
    [0.08, 2.62],
    [0.0, 2.24],
    [0.08, 1.30],
    [0.0, 0.36],
  ]);
}

/** I — Sculptural pillowed ceramic totem with plump rounded crown, soft waist, and cushioned base */
function buildI(): THREE.Shape {
  const w = 1.24;
  return blobShape([
    [0.04, 0.0],
    [w - 0.04, 0.0],
    [w, 0.44],
    [w - 0.16, 1.30],
    [w, 2.18],
    [w - 0.04, 2.62],
    [0.04, 2.62],
    [0.0, 2.18],
    [0.16, 1.30],
    [0.0, 0.44],
  ]);
}

/** F — Chunky cushioned spine with overarching plump canopy lobe and rounded mid-tongue */
function buildF(): THREE.Shape {
  const w = 2.40;
  return blobShape([
    [0.04, 0.0],
    [0.94, 0.0],
    [1.00, 0.42],
    [0.94, 0.88],
    [1.82, 0.86],
    [2.02, 1.18],
    [1.84, 1.52],
    [0.94, 1.54],
    [0.94, 1.78],
    [1.92, 1.76],
    [w - 0.06, 1.92],
    [w, 2.38],
    [w - 0.32, 2.62],
    [0.12, 2.62],
    [0.0, 2.24],
    [0.08, 1.30],
    [0.0, 0.36],
  ]);
}

/** U — Lush weighted horseshoe sculpture with thick rounded pillars and a heavy soft belly */
function buildU(): THREE.Shape {
  const w = 2.64;
  const cx = 1.32;
  return blobShape([
    [0.08, 2.62],
    [0.0, 2.20],
    [0.04, 0.88],
    [0.44, 0.12],
    [cx, -0.04],
    [w - 0.44, 0.12],
    [w - 0.04, 0.88],
    [w, 2.20],
    [w - 0.08, 2.62],
    [w - 0.84, 2.62],
    [w - 0.90, 2.18],
    [w - 0.86, 1.02],
    [cx + 0.24, 0.78],
    [cx, 0.74],
    [cx - 0.24, 0.78],
    [0.86, 1.02],
    [0.90, 2.18],
    [0.84, 2.62],
  ]);
}

/** M — Twin soft-shouldered sculptural arches with a plump central drop and cushioned legs */
function buildM(): THREE.Shape {
  const w = 3.16;
  const cx = 1.58;
  return blobShape([
    [0.04, 0.0],
    [0.84, 0.0],
    [0.90, 0.40],
    [0.86, 1.38],
    [1.04, 1.40],
    [cx - 0.22, 0.70],
    [cx, 0.62],
    [cx + 0.22, 0.70],
    [w - 1.04, 1.40],
    [w - 0.86, 1.38],
    [w - 0.90, 0.40],
    [w - 0.84, 0.0],
    [w - 0.04, 0.0],
    [w, 0.42],
    [w - 0.04, 2.16],
    [w - 0.22, 2.60],
    [w - 0.88, 2.62],
    [cx + 0.14, 1.66],
    [cx, 1.56],
    [cx - 0.14, 1.66],
    [0.88, 2.62],
    [0.22, 2.60],
    [0.04, 2.16],
    [0.0, 0.42],
  ]);
}

export const GLYPHS: Record<string, GlyphSpec> = {
  Y: { char: 'Y', width: 2.66, build: buildY },
  A: { char: 'A', width: 2.74, build: buildA },
  K: { char: 'K', width: 2.62, build: buildK },
  I: { char: 'I', width: 1.24, build: buildI },
  F: { char: 'F', width: 2.40, build: buildF },
  U: { char: 'U', width: 2.64, build: buildU },
  M: { char: 'M', width: 3.16, build: buildM },
};

export const GLYPH_DEPTH = 1.36;
export const GLYPH_BEVEL = 0.26;

export interface BuiltGlyph {
  geometry: THREE.ExtrudeGeometry;
  /** Outline contours (outer + holes) in the same centered local space as the geometry */
  contours: THREE.Vector2[][];
  /** Z of the front cap face */
  frontZ: number;
  width: number;
  height: number;
}

export function buildGlyph(char: string): BuiltGlyph {
  const spec = GLYPHS[char];
  if (!spec) throw new Error(`Unsupported glyph: ${char}`);
  const shape = spec.build();

  // Deep pillowed 16-segment bevels create soft, tactile ceramic sculpture edges
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: GLYPH_DEPTH,
    bevelEnabled: true,
    bevelThickness: GLYPH_BEVEL,
    bevelSize: 0.14,
    bevelOffset: 0,
    bevelSegments: 16,
    curveSegments: 24,
    steps: 6,
  });

  geometry.computeBoundingBox();
  const center = new THREE.Vector3();
  geometry.boundingBox!.getCenter(center);
  geometry.translate(-center.x, -center.y, -center.z);
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();

  const extracted = shape.extractPoints(12);
  const shift = (pts: THREE.Vector2[]) =>
    pts.map((p) => new THREE.Vector2(p.x - center.x, p.y - center.y));
  const contours = [shift(extracted.shape), ...extracted.holes.map(shift)];

  const size = new THREE.Vector3();
  geometry.boundingBox!.getSize(size);

  return {
    geometry,
    contours,
    frontZ: GLYPH_DEPTH * 0.5 + GLYPH_BEVEL,
    width: spec.width,
    height: size.y,
  };
}

export interface RowLayoutItem {
  char: string;
  row: number;
  col: number;
  index: number;
  x: number;
  y: number;
  width: number;
}

export const ROW_Y = [2.28, -1.36];

export function computeNameLayout(): { items: RowLayoutItem[]; rowWidths: number[] } {
  const rows = [
    { text: 'YAKI', y: ROW_Y[0], tracking: 0.42 },
    { text: 'FUYUMI', y: ROW_Y[1], tracking: 0.34 },
  ];

  const items: RowLayoutItem[] = [];
  const rowWidths: number[] = [];
  let gi = 0;

  rows.forEach((rowDef, rowIdx) => {
    const chars = rowDef.text.split('');
    const widths = chars.map((c) => GLYPHS[c].width);
    const totalW =
      widths.reduce((a, w) => a + w, 0) + rowDef.tracking * (chars.length - 1);
    rowWidths.push(totalW);

    let cursor = -totalW * 0.5;
    chars.forEach((char, colIdx) => {
      const w = widths[colIdx];
      items.push({
        char,
        row: rowIdx,
        col: colIdx,
        index: gi++,
        x: cursor + w * 0.5,
        y: rowDef.y,
        width: w,
      });
      cursor += w + rowDef.tracking;
    });
  });

  return { items, rowWidths };
}
