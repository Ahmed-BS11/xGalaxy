/**
 * The 3D sky: goal stars, endless background and dust, neighbour lines,
 * constellation labels, bloom and the flight camera, in one react-three-fiber canvas.
 */
import { Canvas } from "@react-three/fiber";
import { Bloom, EffectComposer } from "@react-three/postprocessing";
import { useMemo } from "react";
import type { InitialBundle } from "../bundle/loader";
import { SETTINGS } from "../settings";
import { CameraRig, homePose } from "./CameraRig";
import { ConstellationLabels, LabelProjector } from "./ConstellationLabels";
import { FpsProbe, StressPoints } from "./DevStats";
import { NeighborLines } from "./NeighborLines";
import { StarPoints } from "./StarPoints";
import { Starfield } from "./Starfield";
import { TestHooks } from "./testHooks";

export interface GalaxyProps {
  bundle: InitialBundle;
  stress: number;
}

export function Galaxy({ bundle, stress }: GalaxyProps) {
  const home = useMemo(() => homePose(bundle.positions), [bundle]);
  const { bloom } = SETTINGS;
  return (
    <div className="galaxy" data-testid="galaxy">
      <Canvas
        camera={{ fov: SETTINGS.camera.fov, near: SETTINGS.camera.near, far: SETTINGS.camera.far, position: home.position }}
        dpr={[1, 2]}
        gl={{ antialias: false, powerPreference: "high-performance" }}
        onCreated={({ gl }) => gl.setClearColor("#03040a")}
      >
        <Starfield />
        <StarPoints bundle={bundle} />
        {stress > 0 ? <StressPoints count={stress} radius={bundle.meta.radius} /> : null}
        <NeighborLines bundle={bundle} />
        <LabelProjector constellations={bundle.meta.constellations} />
        <CameraRig bundle={bundle} />
        <EffectComposer multisampling={0}>
          <Bloom
            mipmapBlur
            intensity={bloom.intensity}
            luminanceThreshold={bloom.luminanceThreshold}
            luminanceSmoothing={bloom.luminanceSmoothing}
          />
        </EffectComposer>
        <FpsProbe />
        <TestHooks bundle={bundle} />
      </Canvas>
      <ConstellationLabels constellations={bundle.meta.constellations} />
    </div>
  );
}
