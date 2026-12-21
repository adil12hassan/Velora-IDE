export interface ScrollPoint {
  line: number;
  top: number;
}

/** Maps smoothly between source lines and measured preview positions. */
export function interpolateScroll(value: number, points: ScrollPoint[], from: "line" | "top", to: "line" | "top"): number {
  if (points.length === 0) return 0;
  const input = (point: ScrollPoint) => point[from];
  const output = (point: ScrollPoint) => point[to];
  if (value <= input(points[0]!)) return output(points[0]!);
  for (let index = 1; index < points.length; index += 1) {
    const left = points[index - 1]!;
    const right = points[index]!;
    if (value > input(right)) continue;
    const span = input(right) - input(left);
    if (span <= 0) return output(right);
    const ratio = (value - input(left)) / span;
    return output(left) + (output(right) - output(left)) * ratio;
  }
  return output(points[points.length - 1]!);
}
