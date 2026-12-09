/**
 * Shader material shared by the star layer and the stress-test layer.
 *
 * Brightness (1 - xG) drives both alpha and size, so improbable goals shine;
 * gl_PointSize is divided by view depth for size attenuation. Additive blending
 * without depth writes lets dense constellations glow, which bloom then picks up.
 * Goals with a real-footage clip (aClip) get a warm tint and an inner ring,
 * inside the selection ring so both show; it fades with the star when dimmed.
 */
import { AdditiveBlending, Color, ShaderMaterial } from "three";
import { SETTINGS } from "../settings";

/** Same colour as --clip in styles.css, so the card badge matches the star. */
export const CLIP_TINT = "#ff8a7a";

const vertexShader = /* glsl */ `
  attribute float aBrightness;
  attribute float aSize;
  attribute vec3 aColor;
  attribute float aLit;
  attribute float aHighlight;
  attribute float aClip;
  uniform float uBaseSize;
  uniform vec3 uClipTint;
  uniform float uPixelRatio;
  uniform float uDimAlpha;
  uniform float uMaxSize;
  varying vec3 vColor;
  varying float vAlpha;
  varying float vHighlight;
  varying float vClip;

  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    float lit = mix(uDimAlpha, 1.0, aLit);
    // Clip stars are a little larger so their ring has pixels to draw on.
    float size = uBaseSize * aSize * (0.45 + 0.75 * aBrightness) * (1.0 + 1.6 * aHighlight) * (1.0 + 0.35 * aClip);
    gl_PointSize = clamp(size * uPixelRatio * (100.0 / max(-mv.z, 1.0)), 1.5, uMaxSize * uPixelRatio);
    vAlpha = (0.3 + 0.7 * aBrightness) * lit;
    vColor = mix(mix(aColor, uClipTint, 0.35 * aClip), vec3(1.0), 0.25 * aBrightness + 0.5 * aHighlight);
    vHighlight = aHighlight;
    vClip = aClip;
    gl_Position = projectionMatrix * mv;
  }
`;

const fragmentShader = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;
  varying float vHighlight;
  varying float vClip;
  uniform vec3 uClipTint;

  void main() {
    float d = length(gl_PointCoord - 0.5) * 2.0;
    if (d > 1.0) discard;
    float core = smoothstep(0.42, 0.0, d);
    float halo = pow(1.0 - d, 2.2) * 0.55;
    float ring = vHighlight * smoothstep(0.08, 0.0, abs(d - 0.82)) * 0.9;
    float clipRing = vClip * smoothstep(0.1, 0.0, abs(d - 0.58)) * 0.7;
    float a = (core + halo + ring + clipRing) * vAlpha;
    gl_FragColor = vec4(vColor * (1.1 * core + halo + ring) + uClipTint * clipRing, a);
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
      uClipTint: { value: new Color(CLIP_TINT) },
    },
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
  });
}
