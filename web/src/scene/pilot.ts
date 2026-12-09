/**
 * Pointer state shared by the flight rig and the star layer, read every frame
 * and on every pointer event, so it lives outside React state on purpose.
 */
export const pilot = {
  /** The pointer is locked to the canvas: mouse movement steers, the reticle picks. */
  locked: false,
  /** A press is currently moving the view (drag-look). */
  dragging: false,
  /** The last press became a drag-look or a reticle pick: the click that follows is not a selection. */
  dragged: false,
  /** Speed readout element, written directly each frame (no React render per frame). */
  hud: null as HTMLElement | null,
};
