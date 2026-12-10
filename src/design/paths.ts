/** Shapes described once (unit square, y down) and drawn both on canvas and in the PDF. */
export type PathOp = ["M" | "L", number, number] | ["C", number, number, number, number, number, number];
const poly = (pts: [number, number][]): PathOp[] => pts.map(([x, y], i) => [i ? "L" : "M", x, y]);
const star: [number, number][] = Array.from({ length: 10 }, (_, i) => {
  const r = i % 2 ? 0.4 : 1, a = -Math.PI / 2 + (i * Math.PI) / 5;
  return [0.5 + (r * Math.cos(a)) / (2 * Math.cos(Math.PI / 10)), (r * Math.sin(a) + 1) / (1 + Math.cos(Math.PI / 5))];
});
export const PATHS: Record<string, PathOp[]> = {
  heart: [["M", 0.5, 1], ["C", 0.5, 1, 0, 0.62, 0, 0.3], ["C", 0, 0.12, 0.12, 0, 0.27, 0], ["C", 0.37, 0, 0.46, 0.06, 0.5, 0.16], ["C", 0.54, 0.06, 0.63, 0, 0.73, 0], ["C", 0.88, 0, 1, 0.12, 1, 0.3], ["C", 1, 0.62, 0.5, 1, 0.5, 1]],
  hex: poly([[0.25, 0], [0.75, 0], [1, 0.5], [0.75, 1], [0.25, 1], [0, 0.5]]),
  diamond: poly([[0.5, 0], [1, 0.5], [0.5, 1], [0, 0.5]]),
  star: poly(star),
};
