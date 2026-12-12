/**
 * First-person flight camera: the viewer sits in the pilot seat.
 *
 * Keys thrust in camera space (flight.ts holds the bindings and the math), the
 * velocity eases toward the thrust and glides to a stop when keys are released,
 * Shift ramps a boost in, + / - set the cruise speed, the wheel pushes the camera
 * along the view, and dragging (or the locked mouse) turns a smoothed view; a
 * drag grabs the sky, so the stars follow the cursor. Holding the left button
 * still flies forward (with Shift, boosted); moving the mouse while holding then
 * steers like the locked mouse, while a quick drag only looks around and a
 * short press stays a click. Store camera requests (a clicked star, a result set,
 * home) become an eased fly-to that any steering input cancels. While the mouse
 * is locked, a centre reticle picks stars instead of the cursor.
 */
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useRef } from "react";
import { Euler, Quaternion, Raycaster, Vector2, Vector3, type Object3D } from "three";
import type { InitialBundle } from "../bundle/loader";
import { easeInOut } from "../replay/timeline";
import { SETTINGS } from "../settings";
import { useLit } from "../state/derived";
import { useApp } from "../state/store";
import { approachPose, boundingSphere, framePose, type CameraPose, type Vec3 } from "./camera";
import {
  BOOST_KEYS,
  KEY_THRUST,
  approach,
  dragTurn,
  flyDurationMs,
  lookAtAngles,
  smoothLook,
  stepCruise,
  stepVelocity,
  thrustFromKeys,
  turnLook,
  wheelNotches,
  type Look,
} from "./flight";
import { pilot } from "./pilot";
import { nearestStar } from "./pick";
import { STAR_LAYER_NAME } from "./StarPoints";

/** Radius of the origin-centred sphere holding `quantile` of the stars. */
export function quantileRadius(positions: Float32Array, quantile: number): number {
  const n = positions.length / 3;
  if (n === 0) return 1;
  const r = new Float32Array(n);
  for (let i = 0; i < n; i++) r[i] = Math.hypot(positions[i * 3]!, positions[i * 3 + 1]!, positions[i * 3 + 2]!);
  r.sort();
  return Math.max(1, r[Math.min(n - 1, Math.floor(quantile * (n - 1)))]!);
}

/** The opening view: the bulk of the sky fills the screen, seen slightly from above. */
export function homePose(positions: Float32Array): CameraPose {
  const { fov, homeQuantile, homeMargin } = SETTINGS.camera;
  const r = quantileRadius(positions, homeQuantile) * homeMargin;
  const d = r / Math.sin(((fov / 2) * Math.PI) / 180);
  const dir: Vec3 = [0.36, 0.26, 0.9];
  const l = Math.hypot(...dir);
  return { position: [(dir[0] / l) * d, (dir[1] / l) * d, (dir[2] / l) * d], target: [0, 0, 0] };
}

/** Keys the rig handles; anything else (Tab, shortcuts) keeps its browser meaning. */
const FLIGHT_KEYS = new Set([...Object.keys(KEY_THRUST), ...BOOST_KEYS]);

/** + / - (main row or keypad) step the cruise speed. */
const CRUISE_KEYS: Readonly<Record<string, number>> = { Equal: 1, NumpadAdd: 1, Minus: -1, NumpadSubtract: -1 };

/** Typing in the search box or a filter must not fly the camera. */
function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
}

function quatOf(look: Look, out: Quaternion): Quaternion {
  return out.setFromEuler(new Euler(look.pitch, look.yaw, 0, "YXZ"));
}

function lookOf(q: Quaternion): Look {
  const e = new Euler().setFromQuaternion(q, "YXZ");
  return { yaw: e.y, pitch: e.x };
}

/** Stop a fly-to where it is and hand the view back to the pilot without a jump. */
function cancelFlyInFrame(r: Rig, q: Quaternion): void {
  if (!r.fly) return;
  r.look = lookOf(q);
  r.lookTarget = { ...r.look };
  r.fly = null;
}

interface Fly {
  fromPos: Vector3;
  toPos: Vector3;
  fromQ: Quaternion;
  toQ: Quaternion;
  start: number;
  duration: number;
}

interface Rig {
  look: Look;
  lookTarget: Look;
  velocity: Vec3;
  cruise: number;
  boost: number;
  keys: Set<string>;
  fly: Fly | null;
  /** Active pointers on the canvas (mouse or touch), for drag-look and pinch. */
  pointers: Map<number, { x: number; y: number; startX: number; startY: number }>;
  pinch: number | null;
  /**
   * The left mouse button is down: since when, whether a drag began before the
   * hold delay (then it only looks around), and whether it now thrusts.
   */
  press: { at: number; lookOnly: boolean; thrusting: boolean } | null;
  frame: number;
}

export function CameraRig({ bundle }: { bundle: InitialBundle }) {
  const camera = useThree((s) => s.camera);
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const size = useThree((s) => s.size);
  const sizeRef = useRef(size);
  sizeRef.current = size;
  const request = useApp((s) => s.camera);
  const lit = useLit();
  const litRef = useRef(lit);
  litRef.current = lit;
  const rig = useRef<Rig>({
    look: { yaw: 0, pitch: 0 },
    lookTarget: { yaw: 0, pitch: 0 },
    velocity: [0, 0, 0],
    cruise: SETTINGS.flight.cruiseSpeed,
    boost: 1,
    keys: new Set(),
    fly: null,
    pointers: new Map(),
    pinch: null,
    press: null,
    frame: 0,
  });
  const tmp = useRef({ v: new Vector3(), ray: new Raycaster(), centre: new Vector2(0, 0) });

  // Start at the home pose, looking at the centre of the sky.
  useEffect(() => {
    const home = homePose(bundle.positions);
    camera.position.set(...home.position);
    const look = lookAtAngles(home.position, home.target);
    rig.current.look = look;
    rig.current.lookTarget = { ...look };
    rig.current.velocity = [0, 0, 0];
    quatOf(look, camera.quaternion);
    camera.updateMatrixWorld();
  }, [bundle, camera]);

  // Store requests become an eased fly-to.
  useEffect(() => {
    if (!request) return;
    const { fov, focusDistance, flyMinMs, flyMaxMs } = SETTINGS.camera;
    const from = camera.position.toArray() as Vec3;
    let to: CameraPose;
    if (request.kind === "home") {
      to = homePose(bundle.positions);
    } else {
      const rows = request.kind === "star" ? [request.row] : request.rows;
      if (rows.length === 0) return;
      const { center, radius } = boundingSphere(bundle.positions, rows, SETTINGS.camera.frameQuantile);
      to =
        request.kind === "star"
          ? approachPose(from, center, focusDistance, SETTINGS.camera.focusCloser, SETTINGS.camera.focusMin)
          : framePose(from, center, radius, fov, focusDistance);
    }
    const toPos = new Vector3(...to.position);
    rig.current.fly = {
      fromPos: camera.position.clone(),
      toPos,
      fromQ: camera.quaternion.clone(),
      toQ: quatOf(lookAtAngles(to.position, to.target), new Quaternion()),
      start: performance.now(),
      duration: flyDurationMs(camera.position.distanceTo(toPos), flyMinMs, flyMaxMs, focusDistance),
    };
    rig.current.velocity = [0, 0, 0];
  }, [request, bundle, camera]);

  // Input: keys on the window, pointer and wheel on the canvas, mouse lock on the document.
  useEffect(() => {
    const el = gl.domElement;
    const r = rig.current;
    const { flight } = SETTINGS;
    const cancelFly = () => cancelFlyInFrame(r, camera.quaternion);
    const turn = (dx: number, dy: number) => {
      cancelFly();
      r.lookTarget = turnLook(r.lookTarget, dx, dy, flight.lookSensitivity);
    };
    const toggleLock = () => {
      if (document.pointerLockElement === el) document.exitPointerLock();
      else Promise.resolve(el.requestPointerLock()).catch(() => undefined);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (isTyping(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
      if (FLIGHT_KEYS.has(e.code)) {
        // A focused button would otherwise click on Space.
        if (e.target instanceof HTMLButtonElement) e.target.blur();
        e.preventDefault();
        if (KEY_THRUST[e.code]) cancelFly();
        r.keys.add(e.code);
        return;
      }
      const cruiseStep = CRUISE_KEYS[e.code];
      if (cruiseStep !== undefined) {
        e.preventDefault();
        r.cruise = stepCruise(r.cruise, cruiseStep, flight.cruiseStep, flight.minSpeed, flight.maxSpeed);
        return;
      }
      if (e.repeat) return;
      if (e.code === "KeyH") useApp.getState().home();
      else if (e.code === "KeyL") toggleLock();
      else if (e.key === "?") useApp.getState().setHelpOpen(!useApp.getState().helpOpen);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      r.keys.delete(e.code);
    };
    // Keys released while the window is unfocused never send keyup: drop them all.
    const onBlur = () => r.keys.clear();

    const onPointerDown = (e: PointerEvent) => {
      if (pilot.locked) return;
      if (e.pointerType === "mouse" && e.button !== 0) return;
      pilot.dragged = false;
      if (e.pointerType === "mouse") r.press = { at: e.timeStamp, lookOnly: false, thrusting: false };
      r.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, startX: e.clientX, startY: e.clientY });
      if (r.pointers.size === 2) {
        const [a, b] = [...r.pointers.values()];
        r.pinch = Math.hypot(a!.x - b!.x, a!.y - b!.y);
      }
    };
    const onPointerMove = (e: PointerEvent) => {
      const p = r.pointers.get(e.pointerId);
      if (!p || pilot.locked) return;
      const dx = e.clientX - p.x;
      const dy = e.clientY - p.y;
      p.x = e.clientX;
      p.y = e.clientY;
      if (r.pointers.size === 2 && r.pinch !== null) {
        // Pinch out flies forward, pinch in backs away.
        const [a, b] = [...r.pointers.values()];
        const spread = Math.hypot(a!.x - b!.x, a!.y - b!.y);
        const step = (spread - r.pinch) * flight.pinchUnitsPerPx * (r.cruise / flight.cruiseSpeed);
        r.pinch = spread;
        cancelFly();
        camera.position.addScaledVector(camera.getWorldDirection(tmp.current.v), step);
        pilot.dragged = true;
        return;
      }
      if (!pilot.dragging && Math.hypot(e.clientX - p.startX, e.clientY - p.startY) > flight.dragThresholdPx) {
        pilot.dragging = true;
        pilot.dragged = true;
        // A drag that starts before the hold delay is a pure look-around.
        if (r.press && !r.press.thrusting) r.press.lookOnly = true;
        el.setPointerCapture(e.pointerId);
        useApp.getState().setHover(null);
      }
      // A look-around drag grabs the sky; once the held button is flying, moving the mouse steers.
      if (pilot.dragging) turn(...dragTurn(dx, dy, flight.dragGrabsSky && !r.press?.thrusting));
    };
    const onPointerUp = (e: PointerEvent) => {
      const press = e.pointerType === "mouse" ? r.press : null;
      // The frame that starts the hold-to-fly can run before a release already
      // queued behind a slow frame is handled: a press whose own release came
      // before the hold delay, without a drag, is still a click.
      if (press?.thrusting && !press.lookOnly && !pilot.dragging && e.timeStamp - press.at < flight.holdThrustMs) {
        pilot.dragged = false;
      }
      r.pointers.delete(e.pointerId);
      if (r.pointers.size < 2) r.pinch = null;
      if (r.pointers.size === 0) pilot.dragging = false;
      if (e.pointerType === "mouse") r.press = null;
    };
    const onMouseMove = (e: MouseEvent) => {
      if (pilot.locked) turn(e.movementX, e.movementY);
    };
    const onMouseDown = (e: MouseEvent) => {
      if (!pilot.locked || e.button !== 0) return;
      // The reticle, not the cursor, picks while locked: keep the star layer's own click out.
      pilot.dragged = true;
      r.press = { at: performance.now(), lookOnly: false, thrusting: false };
    };
    const onMouseUp = (e: MouseEvent) => {
      if (!pilot.locked || e.button !== 0 || !r.press) return;
      const clicked = !r.press.thrusting;
      r.press = null;
      if (!clicked) return;
      // A short click with the mouse locked: select what the reticle is on, then
      // free the mouse so the side panel can be used.
      const hover = useApp.getState().hover;
      if (hover) useApp.getState().select(hover.row);
      document.exitPointerLock();
    };
    const onLockChange = () => {
      pilot.locked = document.pointerLockElement === el;
      useApp.getState().setMouseLook(pilot.locked);
      if (!pilot.locked) useApp.getState().setHover(null);
      r.press = null;
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      cancelFly();
      // An impulse along the view: the glide then eases it out, so one notch is a
      // short, smooth hop and a fast spin travels further.
      const kick = wheelNotches(e.deltaY, e.deltaMode) * r.cruise * flight.wheelImpulse;
      const f = camera.getWorldDirection(tmp.current.v);
      r.velocity = [r.velocity[0] + f.x * kick, r.velocity[1] + f.y * kick, r.velocity[2] + f.z * kick];
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    el.addEventListener("pointerdown", onPointerDown);
    el.addEventListener("pointermove", onPointerMove);
    el.addEventListener("pointerup", onPointerUp);
    el.addEventListener("pointercancel", onPointerUp);
    el.addEventListener("mousedown", onMouseDown);
    document.addEventListener("mouseup", onMouseUp);
    el.addEventListener("wheel", onWheel, { passive: false });
    document.addEventListener("mousemove", onMouseMove);
    document.addEventListener("pointerlockchange", onLockChange);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
      el.removeEventListener("pointerdown", onPointerDown);
      el.removeEventListener("pointermove", onPointerMove);
      el.removeEventListener("pointerup", onPointerUp);
      el.removeEventListener("pointercancel", onPointerUp);
      el.removeEventListener("mousedown", onMouseDown);
      document.removeEventListener("mouseup", onMouseUp);
      el.removeEventListener("wheel", onWheel);
      document.removeEventListener("mousemove", onMouseMove);
      document.removeEventListener("pointerlockchange", onLockChange);
    };
  }, [gl, camera]);

  useFrame((_, rawDt) => {
    const r = rig.current;
    const t = tmp.current;
    const { flight } = SETTINGS;
    // A long frame (tab switch, breakpoint) must not fling the camera across the sky.
    const dt = Math.min(rawDt, 0.1);
    r.frame++;

    if (r.fly) {
      const f = r.fly;
      const p = easeInOut((performance.now() - f.start) / f.duration);
      camera.position.lerpVectors(f.fromPos, f.toPos, p);
      camera.quaternion.slerpQuaternions(f.fromQ, f.toQ, p);
      if (p >= 1) {
        r.look = lookOf(camera.quaternion);
        r.lookTarget = { ...r.look };
        r.fly = null;
      }
    }
    // Holding the left button still past the hold delay flies forward; from then
    // on the release is not a click, and moving the mouse steers the flight.
    const press = r.press;
    if (press && !press.lookOnly && !press.thrusting && performance.now() - press.at >= flight.holdThrustMs) {
      press.thrusting = true;
      pilot.dragged = true;
      cancelFlyInFrame(r, camera.quaternion);
    }
    if (!r.fly) {
      const boosting = r.keys.has("ShiftLeft") || r.keys.has("ShiftRight");
      r.boost = approach(r.boost, boosting ? flight.boostFactor : 1, flight.boostRate, dt);
      const thrust = thrustFromKeys(press?.thrusting ? [...r.keys, "KeyW"] : r.keys);
      const thrusting = thrust[0] !== 0 || thrust[1] !== 0 || thrust[2] !== 0;
      t.v.set(thrust[0], thrust[1], thrust[2]).applyQuaternion(camera.quaternion).multiplyScalar(r.cruise * r.boost);
      const step = stepVelocity(r.velocity, [t.v.x, t.v.y, t.v.z], thrusting ? flight.accelRate : flight.glideRate, dt);
      r.velocity = step.v;
      camera.position.x += step.dx[0];
      camera.position.y += step.dx[1];
      camera.position.z += step.dx[2];
      r.look = smoothLook(r.look, r.lookTarget, flight.lookRate, dt);
      quatOf(r.look, camera.quaternion);
    }
    camera.updateMatrixWorld();

    if (pilot.hud) {
      const speed = Math.hypot(...r.velocity) / flight.cruiseSpeed;
      const cruise = r.cruise / flight.cruiseSpeed;
      const text = `${speed.toFixed(1)}× · cruise ${cruise.toFixed(1)}×${r.boost > 1.5 ? " · boost" : ""}`;
      if (pilot.hud.textContent !== text) pilot.hud.textContent = text;
    }

    // Reticle picking while the mouse is locked: the star under the centre of the view.
    if (pilot.locked && r.frame % flight.reticlePickEvery === 0) {
      const stars = scene.getObjectByName(STAR_LAYER_NAME) as Object3D | undefined;
      if (!stars) return;
      t.ray.params.Points = { threshold: SETTINGS.stars.pickThreshold };
      t.ray.setFromCamera(t.centre, camera);
      const view = { camera, pointer: t.centre, width: sizeRef.current.width, height: sizeRef.current.height };
      const row = nearestStar(t.ray.intersectObject(stars, false), stars, litRef.current, view);
      const { hover, setHover } = useApp.getState();
      if (row === null) {
        if (hover) setHover(null);
      } else if (!hover || hover.row !== row) {
        const rect = gl.domElement.getBoundingClientRect();
        setHover({ row, x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
      }
    }
  });

  return null;
}
