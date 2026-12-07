/**
 * Light finishing pass: fine dither grain (prevents banding in MP4)
 * and a soft vignette. No distortion or color fringing.
 */
export const CinemaVfxShader = {
  name: 'CinemaVfxShader',
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uGrainAmount: { value: 0.006 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform float uGrainAmount;
    varying vec2 vUv;

    float hash12(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }

    void main() {
      vec3 col = texture2D(tDiffuse, vUv).rgb;
      if (any(isnan(col)) || any(isinf(col))) col = vec3(0.0);
      col += (hash12(vUv * 1200.0 + fract(uTime * 11.3)) - 0.5) * uGrainAmount;
      float r = length(vUv - 0.5);
      col *= mix(0.72, 1.0, smoothstep(0.85, 0.3, r));
      gl_FragColor = vec4(max(col, vec3(0.0)), 1.0);
    }
  `,
};
