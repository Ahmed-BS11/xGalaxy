/**
 * App state shared by the 3D scene and the DOM panels.
 *
 * react-three-fiber renders the scene in its own reconciler, so a small external
 * store (zustand) is simpler than bridging React context into the canvas.
 */
import { create } from "zustand";
import type { BundleClient, InitialBundle } from "../bundle/loader";
import type { Chip, NeighborView } from "../bundle/types";
import type { Keyword } from "../search/keywords";
import type { Filters } from "./filters";

export type CameraRequest =
  | { kind: "star"; row: number; nonce: number }
  | { kind: "frame"; rows: number[]; nonce: number }
  | { kind: "home"; nonce: number };

export interface Hover {
  row: number;
  x: number;
  y: number;
}

export interface SearchState {
  query: string;
  chips: Chip[];
  /** Football words and constellation names found in the text. */
  keywords: Keyword[];
  /** Query text with the names removed: what the semantic ranking embeds. */
  remainder: string;
  /** Result rows in rank order; null = no active search. */
  results: number[] | null;
  scores: number[] | null;
  /** How the results are ordered: least likely first, or closest in meaning. */
  ranking: "xg" | "meaning";
  /** Free text is waiting for the semantic ranking to replace the instant results. */
  refining: boolean;
}

export interface AppState {
  client: BundleClient | null;
  bundle: InitialBundle | null;
  loadError: string | null;
  hover: Hover | null;
  selected: number | null;
  similar: boolean;
  view: NeighborView;
  filters: Filters;
  search: SearchState;
  camera: CameraRequest | null;
  /** The pointer is locked to the canvas: the mouse steers the view and the reticle picks. */
  mouseLook: boolean;
  /** The flight controls overlay is open. */
  helpOpen: boolean;
  setBundle: (client: BundleClient, bundle: InitialBundle) => void;
  setLoadError: (message: string) => void;
  setHover: (hover: Hover | null) => void;
  select: (row: number | null, opts?: { fly?: boolean }) => void;
  setSimilar: (on: boolean) => void;
  setView: (view: NeighborView) => void;
  setFilter: (field: keyof Filters, value: number | undefined) => void;
  clearFilters: () => void;
  patchSearch: (patch: Partial<SearchState>) => void;
  clearSearch: () => void;
  frame: (rows: number[]) => void;
  home: () => void;
  setMouseLook: (on: boolean) => void;
  setHelpOpen: (open: boolean) => void;
}

export const EMPTY_SEARCH: SearchState = {
  query: "",
  chips: [],
  keywords: [],
  remainder: "",
  results: null,
  scores: null,
  ranking: "xg",
  refining: false,
};

let nonce = 0;

export const useApp = create<AppState>()((set) => ({
  client: null,
  bundle: null,
  loadError: null,
  hover: null,
  selected: null,
  similar: false,
  view: "fused",
  filters: {},
  search: EMPTY_SEARCH,
  camera: null,
  mouseLook: false,
  helpOpen: false,
  setBundle: (client, bundle) => set({ client, bundle }),
  setLoadError: (loadError) => set({ loadError }),
  setHover: (hover) => set({ hover }),
  select: (row, opts) =>
    set((s) => ({
      selected: row,
      similar: row === null ? false : s.similar,
      camera: row !== null && opts?.fly !== false ? { kind: "star", row, nonce: ++nonce } : s.camera,
    })),
  setSimilar: (similar) => set({ similar }),
  setView: (view) => set({ view }),
  setFilter: (field, value) =>
    set((s) => {
      const filters = { ...s.filters };
      if (value === undefined) delete filters[field];
      else filters[field] = value;
      return { filters };
    }),
  clearFilters: () => set({ filters: {} }),
  patchSearch: (patch) => set((s) => ({ search: { ...s.search, ...patch } })),
  clearSearch: () => set({ search: EMPTY_SEARCH }),
  frame: (rows) => set({ camera: { kind: "frame", rows, nonce: ++nonce } }),
  home: () => set({ camera: { kind: "home", nonce: ++nonce } }),
  setMouseLook: (mouseLook) => set({ mouseLook }),
  setHelpOpen: (helpOpen) => set({ helpOpen }),
}));
