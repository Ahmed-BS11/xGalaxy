/**
 * The endless space around the goal stars. None of it is pickable.
 *
 * - A far shell of background stars rides with the camera, so it behaves like
 *   stars at infinity: it turns with the view but is never reached or passed.
 * - Dust layers tile a box of points infinitely around the camera. The vertex
 *   shader wraps each point into the box centred on the camera (mod), and fades
 *   points near the box edge, so the wrap is never visible. Flying through the
 *   dust shows speed and direction even where there are no goals; two box sizes
 *   give two depths of parallax.
 */
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import { AdditiveBlending, BufferAttribute, BufferGeometry, ShaderMaterial, Vector3, type Points } from "three";
import { SETTINGS } from "../settings";

/** Deterministic PRNG so the backdrop is the same on every load (and in screenshots). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Where a dust point at `p` appears for a camera at `cam`: the copy of `p` in
 * the infinite tiling (period `box`) nearest to the camera. Mirrors the shader.
 */
export function wrapAround(p: number, cam: number, box: number): number {
  const r = (((p - cam + box / 2) % box) + box) % box;
  return cam + r - box / 2;
}

const dustVertex = /* glsl */ `
  uniform vec3 uCamera;
  uniform float uBox;
  uniform float uSize;
  uniform float uPixelRatio;
  varying float vAlpha;

  void main() {
    // Nearest tiled copy of this point to the camera, as in wrapAround().
    vec3 rel = mod(position - uCamera + 0.5 * uBox, uBox) - 0.5 * uBox;
    float edge = length(rel) / (0.5 * uBox);
    vAlpha = 1.0 - smoothstep(0.55, 0.95, edge);
    vec4 mv = viewMatrix * vec4(uCamera + rel, 1.0);
    float near = clamp(60.0 / max(-mv.z, 1.0), 0.0, 1.0);
    gl_PointSize = uSize * uPixelRatio * (1.0 + 1.5 * near);
    gl_Position = projectionMatrix * mv;
  }
`;

const dustFragment = /* glsl */ `
  uniform float uAlpha;
  varying float vAlpha;

  void main() {
    float d = length(gl_PointCoord - 0.5) * 2.0;
    if (d > 1.0) discard;
    float a = (1.0 - d) * vAlpha * uAlpha;
    gl_FragColor = vec4(vec3(0.62, 0.7, 0.88) * a, a);
  }
`;

interface DustLayerProps {
  seed: number;
  count: number;
  box: number;
  sizePx: number;
  alpha: number;
}

function DustLayer({ seed, count, box, sizePx, alpha }: DustLayerProps) {
  const dpr = useThree((s) => s.viewport.dpr);
  const geometry = useMemo(() => {
    const rand = mulberry32(seed);
    const pos = new Float32Array(count * 3);
    for (let i = 0; i < pos.length; i++) pos[i] = rand() * box;
    const g = new BufferGeometry();
    g.setAttribute("position", new BufferAttribute(pos, 3));
    return g;
  }, [seed, count, box]);
  const material = useMemo(
    () =>
      new ShaderMaterial({
        vertexShader: dustVertex,
        fragmentShader: dustFragment,
        uniforms: {
          uCamera: { value: new Vector3() },
          uBox: { value: box },
          uSize: { value: sizePx },
          uAlpha: { value: alpha },
          uPixelRatio: { value: dpr },
        },
        transparent: true,
        depthWrite: false,
        blending: AdditiveBlending,
      }),
    [box, sizePx, alpha, dpr],
  );
  useEffect(() => () => geometry.dispose(), [geometry]);
  useEffect(() => () => material.dispose(), [material]);
  useFrame(({ camera }) => {
    (material.uniforms.uCamera!.value as Vector3).copy(camera.position);
  });
  // The shader moves every point next to the camera, so bounds-based culling would be wrong.
  return <points geometry={geometry} material={material} frustumCulled={false} raycast={() => null} />;
}

function BackgroundShell() {
  const ref = useRef<Points>(null);
  const geometry = useMemo(() => {
    const { backgroundCount: n, backgroundRadius: r } = SETTINGS.stars;
    const rand = mulberry32(7);
    const pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      // Uniform direction, radius in the outer shell.
      const u = rand() * 2 - 1;
      const phi = rand() * Math.PI * 2;
      const s = Math.sqrt(1 - u * u);
      const rr = r * (0.6 + 0.4 * rand());
      pos.set([rr * s * Math.cos(phi), rr * s * Math.sin(phi), rr * u], i * 3);
    }
    const g = new BufferGeometry();
    g.setAttribute("position", new BufferAttribute(pos, 3));
    return g;
  }, []);
  useEffect(() => () => geometry.dispose(), [geometry]);
  useFrame(({ camera }) => {
    ref.current?.position.copy(camera.position);
  });
  return (
    <points ref={ref} geometry={geometry} frustumCulled={false} raycast={() => null}>
      <pointsMaterial size={1.3} sizeAttenuation={false} color="#8fa3c8" transparent opacity={0.45} depthWrite={false} />
    </points>
  );
}

export function Starfield() {
  return (
    <>
      <BackgroundShell />
      {SETTINGS.dust.layers.map((layer, i) => (
        <DustLayer key={i} seed={101 + i} {...layer} />
      ))}
    </>
  );
}
