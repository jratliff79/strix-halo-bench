export function clampWindow(start, end, minimum, maximum) {
  for (const value of [start, end, minimum, maximum]) {
    if (!Number.isFinite(value)) throw new TypeError("window bounds must be finite");
  }
  if (start > end || minimum > maximum) throw new RangeError("window bounds are reversed");

  return [Math.max(start, minimum), Math.min(end, maximum)];
}
