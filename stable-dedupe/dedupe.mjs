function normalizedKey(value) {
  return value.trim().replace(/\s+/, " ");
}

export function stableDedupe(values) {
  const seen = new Set();
  const result = [];
  for (const value of values) {
    if (typeof value !== "string") throw new TypeError("values must be strings");
    const display = value.trim().replace(/\s+/g, " ");
    if (!display) continue;
    const key = normalizedKey(value);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(display);
  }
  return result;
}
