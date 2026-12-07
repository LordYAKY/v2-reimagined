import * as THREE from 'three';

export interface SharedUniforms {
  uTime: { value: number };
  uPhase: { value: number }; // 0..2PI, loops exactly
  uViewportH: { value: number };
  uPixelRatio: { value: number };
}

export interface GlyphUniforms {
  uTwist: { value: number };
  uBend: { value: number };
  uFocus: { value: number };
}

export const ACCENT = new THREE.Color('#ff5a36');

/**
 * Soft ceramic letter material. Warm off-white caps, slightly darker
 * side walls so the extrusion depth reads clearly, gentle rim light.
 */
export function createLetterMaterial(
  glyph: GlyphUniforms,
  envMap: THREE.Texture,
  frontZ: number
): THREE.MeshPhysicalMaterial {
  const mat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#ebe6de'),
    metalness: 0.0,
    roughness: 0.42,
    clearcoat: 0.5,
    clearcoatRoughness: 0.28,
    sheen: 0.6,
    sheenRoughness: 0.55,
    sheenColor: new THREE.Color('#ffd6c4'),
    envMap,
    envMapIntensity: 1.0,
  });

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTwist = glyph.uTwist;
    shader.uniforms.uBend = glyph.uBend;
    shader.uniforms.uFocus = glyph.uFocus;
    shader.uniforms.uFrontZ = { value: frontZ };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTwist;
        uniform float uBend;
        varying vec3 vLocal;`
      )
      .replace(
        '#include <beginnormal_vertex>',
        `#include <beginnormal_vertex>
        float aN = position.y * uTwist;
        objectNormal.xz = mat2(cos(aN), -sin(aN), sin(aN), cos(aN)) * objectNormal.xz;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        float aT = position.y * uTwist;
        transformed.xz = mat2(cos(aT), -sin(aT), sin(aT), cos(aT)) * transformed.xz;
        transformed.x += position.z * uBend;
        vLocal = position;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uFocus;
        uniform float uFrontZ;
        varying vec3 vLocal;`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        // Caps stay light, side walls fall to a warm clay tone
        float cap = smoothstep(uFrontZ - 0.16, uFrontZ - 0.02, abs(vLocal.z));
        vec3 wall = vec3(0.58, 0.52, 0.49);
        diffuseColor.rgb *= mix(wall, vec3(1.0), cap);`
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        float fres = pow(1.0 - clamp(abs(dot(normalize(normal), normalize(vViewPosition))), 0.0, 1.0), 3.0);
        totalEmissiveRadiance += vec3(1.0, 0.86, 0.78) * fres * (0.08 + uFocus * 0.12);`
      );
  };

  mat.customProgramCacheKey = () => 'yf-ceramic-v3';
  return mat;
}

/**
 * Spaghettified Looney-Tunes-inspired concentric wave backdrop with an editorial
 * matte finish. Evaluated per-pixel (no flat-triangle dFdx faceting) so every
 * stretched ring and contour thread is razor-smooth and anti-aliased.
 */
export function createWrappingSeaMaterial(shared: SharedUniforms): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { uPhase: shared.uPhase },
    vertexShader: /* glsl */ `
      varying vec2 vLocalXY;
      varying vec3 vWorld;

      void main() {
        vec3 p = position;
        // Gentle smooth amphitheater curve cradling the 3D text
        vec2 q = vec2(p.x / 10.5, (p.y - 0.15) / 6.2);
        float r = length(q);
        p.z += smoothstep(0.4, 3.0, r) * 1.6;

        vLocalXY = p.xy;
        vec4 wp = modelMatrix * vec4(p, 1.0);
        vWorld = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uPhase;

      varying vec2 vLocalXY;
      varying vec3 vWorld;

      // Continuous spaghettified domain warp around the center lockup
      vec2 spaghettiWarp(vec2 p, float phi) {
        vec2 q = vec2(p.x / 8.6, (p.y - 0.15) / 5.0);
        float r = length(q);
        float ang = atan(q.y, q.x);

        // Playful Looney-Tunes elastic twist + taffy-pulling noodle harmonics
        float twist = sin(r * 2.4 - phi * 2.0) * 0.42
                    + cos(ang * 3.0 + r * 1.8 + phi) * 0.28;
        float ca = cos(twist);
        float sa = sin(twist);
        vec2 w = mat2(ca, -sa, sa, ca) * q;

        // Secondary spaghetti strand undulation
        w.x += sin(w.y * 2.8 + phi * 2.0) * 0.24 * smoothstep(0.55, 1.6, r);
        w.y += cos(w.x * 2.4 - phi * 2.0) * 0.22 * smoothstep(0.55, 1.6, r);
        return w;
      }

      // Smooth height field of the concentric warped Looney-Tunes rings
      float ringField(vec2 p, float phi, out float ringPhase, out float wrapMask) {
        vec2 q0 = vec2(p.x / 8.6, (p.y - 0.15) / 5.0);
        float r0 = length(q0);
        wrapMask = smoothstep(0.58, 1.32, r0);

        vec2 w = spaghettiWarp(p, phi);
        float rw = length(w);
        float aw = atan(w.y, w.x);

        // Classic Looney-Tunes concentric target rings stretched by playful radial lobes
        float stretch = sin(aw * 3.0 - phi) * 0.28 + cos(aw * 5.0 + phi * 2.0) * 0.12;
        ringPhase = (rw + stretch) * 5.2 - phi * 2.0;

        float band = sin(ringPhase);
        float sub = sin(ringPhase * 2.0 + aw * 2.0) * 0.25;
        return (band + sub) * wrapMask;
      }

      void main() {
        float ringPhase = 0.0;
        float wrapMask = 0.0;
        float h = ringField(vLocalXY, uPhase, ringPhase, wrapMask);

        // Per-pixel analytic normal via central differences -> zero triangle pixelation!
        float eps = 0.04;
        float rpTmp, wmTmp;
        float hx = ringField(vLocalXY + vec2(eps, 0.0), uPhase, rpTmp, wmTmp)
                 - ringField(vLocalXY - vec2(eps, 0.0), uPhase, rpTmp, wmTmp);
        float hy = ringField(vLocalXY + vec2(0.0, eps), uPhase, rpTmp, wmTmp)
                 - ringField(vLocalXY - vec2(0.0, eps), uPhase, rpTmp, wmTmp);
        vec3 N = normalize(vec3(-hx / (2.0 * eps) * 0.95, -hy / (2.0 * eps) * 0.95, 1.0));
        vec3 V = normalize(cameraPosition - vWorld);

        // Soft studio key + warm side fill
        vec3 L1 = normalize(vec3(0.32, 0.58, 0.75));
        vec3 L2 = normalize(vec3(-0.62, -0.22, 0.75));
        float ndl1 = max(dot(N, L1), 0.0);
        float ndl2 = max(dot(N, L2), 0.0);
        float fres = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 2.4);

        // Stepped editorial Looney-Tunes concentric ring tones (refined dark studio palette)
        float ringWave = 0.5 + 0.5 * sin(ringPhase);
        float steppedRing = smoothstep(0.34, 0.66, ringWave);

        vec3 deepCharcoal = vec3(0.015, 0.015, 0.020);
        vec3 warmSlate    = vec3(0.042, 0.040, 0.048);
        vec3 clayBand     = vec3(0.088, 0.078, 0.076);

        vec3 col = mix(deepCharcoal, warmSlate, steppedRing * wrapMask);
        col = mix(col, clayBand, smoothstep(0.45, 0.95, ndl1) * steppedRing * wrapMask * 0.82);

        // Crisp anti-aliased spaghetti contour threads hugging the Looney-Tunes ring edges
        float fw = max(fwidth(ringPhase), 0.02);
        float edgeDist = abs(sin(ringPhase));
        float fineLine = (1.0 - smoothstep(0.0, fw * 1.45, edgeDist)) * wrapMask;

        // Every 3rd contour thread gets a subtle warm vermilion editorial accent
        float accentPick = smoothstep(0.72, 0.96, sin(ringPhase * 0.333 + 0.4));
        vec3 creamThread = vec3(0.76, 0.71, 0.67);
        vec3 vermilionThread = vec3(1.0, 0.37, 0.22);
        vec3 threadCol = mix(creamThread, vermilionThread, accentPick * 0.75);

        col += threadCol * fineLine * (0.14 + accentPick * 0.16);

        // Soft velvety rim sheen on the sculpted ring shoulders
        col += vec3(0.85, 0.70, 0.62) * (fres * 0.09 + ndl2 * steppedRing * 0.03) * wrapMask;

        // Smooth fade to outer backdrop charcoal at screen margins
        float dist = length(vLocalXY * vec2(0.044, 0.072));
        float edgeFade = smoothstep(1.32, 0.54, dist);
        vec3 bg = vec3(0.015, 0.016, 0.020);
        col = mix(bg, col, edgeFade);

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}

/** Soft backdrop dome matching the wrapping sea's outer charcoal tone. */
export function createBackdropMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        vec3 col = mix(vec3(0.014, 0.015, 0.019), vec3(0.022, 0.022, 0.028), smoothstep(-0.3, 0.6, d.y));
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}

/** Point material for the comet trails that run along each letter's outline. */
export function createTrailMaterial(shared: SharedUniforms): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.NormalBlending,
    uniforms: {
      uTime: shared.uTime,
      uViewportH: shared.uViewportH,
    },
    vertexShader: /* glsl */ `
      attribute float aAlpha;
      attribute float aSize;
      attribute float aHead;
      uniform float uViewportH;
      varying float vAlpha;
      varying float vHead;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = aSize * projectionMatrix[1][1] * uViewportH * 0.5 / max(0.5, -mv.z);
        vAlpha = aAlpha;
        vHead = aHead;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      varying float vAlpha;
      varying float vHead;
      void main() {
        vec2 p = gl_PointCoord - 0.5;
        float d = length(p);
        if (d > 0.5) discard;

        vec3 tail = vec3(1.0, 0.36, 0.22);
        if (vHead > 0.5) {
          // Four-point anime sparkle at the comet head
          float tw = 0.85 + 0.15 * sin(uTime * 9.0);
          float sx = exp(-abs(p.x) * 34.0) * exp(-abs(p.y) * 5.5);
          float sy = exp(-abs(p.y) * 34.0) * exp(-abs(p.x) * 5.5);
          float core = exp(-d * d * 90.0);
          float halo = exp(-d * d * 18.0) * 0.55;
          float a = clamp(max(sx, sy) * tw + core + halo, 0.0, 1.0);
          vec3 col = mix(tail, vec3(1.0, 0.97, 0.92), clamp(core + max(sx, sy) * 0.8, 0.0, 1.0));
          gl_FragColor = vec4(col * 1.4, a * vAlpha);
        } else {
          float a = smoothstep(0.5, 0.1, d);
          gl_FragColor = vec4(tail, a * vAlpha);
        }
      }
    `,
  });
}

/** Sparse warm dust for depth. */
export function createDust(shared: SharedUniforms): THREE.Points {
  const count = 140;
  const positions = new Float32Array(count * 3);
  const seeds = new Float32Array(count);
  let s = 4201;
  const rand = () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
  for (let i = 0; i < count; i++) {
    const th = rand() * Math.PI * 2;
    const r = 6 + Math.pow(rand(), 0.8) * 16;
    positions[i * 3] = Math.cos(th) * r;
    positions[i * 3 + 1] = (rand() - 0.45) * 10;
    positions[i * 3 + 2] = Math.sin(th) * r * 0.5 - 2.5;
    seeds[i] = rand() * Math.PI * 2;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));

  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { uPhase: shared.uPhase, uPixelRatio: shared.uPixelRatio },
    vertexShader: /* glsl */ `
      attribute float aSeed;
      uniform float uPhase;
      uniform float uPixelRatio;
      varying float vA;
      void main() {
        vec3 p = position;
        p.x += sin(uPhase + aSeed) * 0.35;
        p.y += cos(uPhase + aSeed * 1.3) * 0.25;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = clamp(26.0 / max(1.0, -mv.z) * uPixelRatio, 1.0, 3.5);
        vA = smoothstep(30.0, 8.0, -mv.z) * (0.08 + 0.06 * sin(uPhase * 2.0 + aSeed * 3.0));
      }
    `,
    fragmentShader: /* glsl */ `
      varying float vA;
      void main() {
        float d = length(gl_PointCoord - 0.5);
        if (d > 0.5) discard;
        gl_FragColor = vec4(vec3(0.95, 0.88, 0.82), smoothstep(0.5, 0.0, d) * vA);
      }
    `,
  });
  return new THREE.Points(geo, mat);
}
