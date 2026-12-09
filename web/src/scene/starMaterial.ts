/**
 * Shader material shared by the star layer and the stress-test layer.
 *
 * Brightness (1 - xG) drives both alpha and size, so improbable goals shine;
 * gl_PointSize is divided by view depth for size attenuation, clamped so far
 * stars stay visible and passing stars stay points. Alpha fades with depth, so
 * distant regions read as haze rather than a flat wall. Additive blending
 * without depth writes lets dense constellations glow, which bloom then picks up.
 */
import { AdditiveBlending, ShaderMaterial, Vector3 } from "three";
import { SETTINGS } from "../settings";

const vertexShader = /* glsl */ `
  attribute float aBrightness;
  attribute float aSize;
  attribute vec3 aColor;
  attribute float aLit;
  attribute float aHighlight;
  uniform float uBaseSize;
  uniform float uPixelRatio;
  uniform float uDimAlpha;
  uniform float uMaxSize;
  uniform float uMinSize;
  uniform float uRefDistance;
  uniform vec3 uFade;
  varying vec3 vColor;
  varying float vAlpha;
  varying float vHighlight;

  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    float lit = mix(uDimAlpha, 1.0, aLit);
    float size = uBaseSize * aSize * (0.45 + 0.75 * aBrightness) * (1.0 + 1.6 * aHighlight);
    float depth = max(-mv.z, 1.0);
    gl_PointSize = clamp(size * uPixelRatio * (uRefDistance / depth), uMinSize * uPixelRatio, uMaxSize * uPixelRatio);
    float haze = mix(1.0, uFade.z, smoothstep(uFade.x, uFade.y, depth));
    vAlpha = (0.3 + 0.7 * aBrightness) * lit * haze;
    vColor = mix(aColor, vec3(1.0), 0.25 * aBrightness + 0.5 * aHighlight);
    vHighlight = aHighlight;
    gl_Position = projectionMatrix * mv;
  }
`;

const fragmentShader = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;
  varying float vHighlight;

  void main() {
    float d = length(gl_PointCoord - 0.5) * 2.0;
    if (d > 1.0) discard;
    float core = smoothstep(0.42, 0.0, d);
    float halo = pow(1.0 - d, 2.2) * 0.55;
    float ring = vHighlight * smoothstep(0.08, 0.0, abs(d - 0.82)) * 0.9;
    float a = (core + halo + ring) * vAlpha;
    gl_FragColor = vec4(vColor * (1.1 * core + halo + ring), a);
  }
`;

export function makeStarMaterial(pixelRatio: number): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader,
    fragmentShader,
    uniforms: {
      uBaseSize: { value: SETTINGS.stars.baseSizePx },
      uPixelRatio: { value: pixelRatio },
      uDimAlpha: { value: SETTINGS.stars.dimAlpha },
      uMaxSize: { value: SETTINGS.stars.maxSizePx },
      uMinSize: { value: SETTINGS.stars.minSizePx },
      uRefDistance: { value: SETTINGS.stars.sizeRefDistance },
      uFade: { value: new Vector3(SETTINGS.stars.fadeNear, SETTINGS.stars.fadeFar, SETTINGS.stars.fadeMin) },
    },
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
  });
}
