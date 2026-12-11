/**
 * Shader material shared by the star layer and the stress-test layer.
 *
 * Brightness (1 - xG) drives both alpha and size, so improbable goals shine;
 * gl_PointSize is divided by view depth for size attenuation, and by depth again
 * close up, so the sky stays a field of points while the star you approach swells
 * into a soft glowing disc; it is clamped so far stars stay visible. Alpha fades with depth, so
 * distant regions read as haze rather than a flat wall. Additive blending
 * without depth writes lets dense constellations glow, which bloom then picks up.
 * Goals with a real-footage clip (aClip) are drawn larger and warm-tinted, never
 * below a minimum sprite size, with a steady inner ring and a ring pulsing
 * outward, so the few clip stars stand out among thousands; both rings sit
 * inside the selection ring so all show, and they fade when the star is dimmed.
 */
import { AdditiveBlending, Color, ShaderMaterial, Vector2, Vector3 } from "three";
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
  uniform float uMinSize;
  uniform float uClipMinSize;
  uniform float uRefDistance;
  uniform float uSwellDistance;
  uniform float uSwellDim;
  uniform vec2 uSwellDimPx;
  uniform vec3 uFade;
  varying vec3 vColor;
  varying float vAlpha;
  varying float vHighlight;
  varying float vClip;

  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    float lit = mix(uDimAlpha, 1.0, aLit);
    // Clip stars are larger, and never smaller than uClipMinSize, so their rings have pixels to draw on.
    float size = uBaseSize * aSize * (0.45 + 0.75 * aBrightness) * (1.0 + 1.6 * aHighlight) * (1.0 + 1.0 * aClip);
    float depth = max(-mv.z, 1.0);
    float minSize = mix(uMinSize, uClipMinSize, aClip);
    // Keep in step with starSizePx below.
    float scale = (uRefDistance / depth) * max(1.0, uSwellDistance / depth);
    gl_PointSize = clamp(size * uPixelRatio * scale, minSize * uPixelRatio, max(uMaxSize, uClipMinSize) * uPixelRatio);
    float haze = mix(1.0, uFade.z, smoothstep(uFade.x, uFade.y, depth));
    // A swollen disc covers thousands of pixels: dim it per pixel so bloom keeps a
    // glow around it instead of washing out the view (and tight clusters flown
    // through stay separate balls rather than one white blob).
    float swell = 1.0 - uSwellDim * smoothstep(uSwellDimPx.x, uSwellDimPx.y, gl_PointSize / uPixelRatio);
    vAlpha = (0.3 + 0.7 * max(aBrightness, aClip)) * lit * haze * swell;
    vColor = mix(mix(aColor, uClipTint, 0.75 * aClip), vec3(1.0), 0.25 * aBrightness + 0.5 * aHighlight);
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
  uniform float uTime;
  uniform float uClipPulseHz;

  void main() {
    float d = length(gl_PointCoord - 0.5) * 2.0;
    if (d > 1.0) discard;
    // A bright core with a soft gaussian glow that fades to nothing at the sprite's
    // edge: a point when far, a glowing ball when the sprite is large.
    float core = smoothstep(0.42, 0.0, d);
    float halo = exp(-3.5 * d * d) * smoothstep(1.0, 0.7, d) * 0.55;
    float ring = vHighlight * smoothstep(0.08, 0.0, abs(d - 0.82)) * 0.9;
    float clipRing = vClip * smoothstep(0.1, 0.0, abs(d - 0.58)) * 0.9;
    // A ring that grows from the core to the edge and fades out, once per pulse.
    float phase = fract(uTime * uClipPulseHz);
    clipRing += vClip * smoothstep(0.09, 0.0, abs(d - mix(0.3, 0.95, phase))) * (1.0 - phase) * 0.8;
    float a = (core + halo + ring + clipRing) * vAlpha;
    gl_FragColor = vec4(vColor * (1.1 * core + halo + ring) + uClipTint * clipRing, a);
  }
`;

/**
 * Sprite diameter (px at device pixel ratio 1) of a goal star, the same formula as
 * the vertex shader: proportional to 1 / depth, and to 1 / depth^2 nearer than
 * swellDistance, clamped to minSizePx..maxSizePx.
 */
export function starSizePx(size: number, brightness: number, depth: number, s = SETTINGS.stars): number {
  const d = Math.max(depth, 1);
  const px = s.baseSizePx * size * (0.45 + 0.75 * brightness) * (s.sizeRefDistance / d) * Math.max(1, s.swellDistance / d);
  return Math.min(s.maxSizePx, Math.max(s.minSizePx, px));
}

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
      uClipMinSize: { value: SETTINGS.stars.clipMinSizePx },
      uClipPulseHz: { value: SETTINGS.stars.clipPulseHz },
      uTime: { value: 0 },
      uMinSize: { value: SETTINGS.stars.minSizePx },
      uRefDistance: { value: SETTINGS.stars.sizeRefDistance },
      uSwellDistance: { value: SETTINGS.stars.swellDistance },
      uSwellDim: { value: SETTINGS.stars.swellDim },
      uSwellDimPx: { value: new Vector2(SETTINGS.stars.swellDimPx[0], SETTINGS.stars.swellDimPx[1]) },
      uFade: { value: new Vector3(SETTINGS.stars.fadeNear, SETTINGS.stars.fadeFar, SETTINGS.stars.fadeMin) },
    },
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
  });
}
