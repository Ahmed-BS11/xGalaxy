// The page-side test handle (src/scene/testHooks.tsx), as seen from e2e code.
interface Window {
  __xgalaxy?: {
    ready: boolean;
    nGoals: number;
    starScreen(row: number): { x: number; y: number } | null;
    clipStars(): number;
    litStars(): number[];
    neighborSegments(): number;
    fps(): number;
    rowOf(goalId: string): number;
    starWorld(row: number): [number, number, number];
    pose(): { position: [number, number, number]; forward: [number, number, number] };
    seat(position: [number, number, number]): void;
  };
}
