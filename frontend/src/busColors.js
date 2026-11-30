// Route-family colors, not official MTA colors or geographic boundaries.
// Express prefixes are matched before their local counterparts.
export const BUS_FAMILIES = {
  brooklyn: { en: "Brooklyn", es: "Brooklyn", badge: "#6d28d9", stroke: "#a78bfa" },
  queens: { en: "Queens", es: "Queens", badge: "#1d4ed8", stroke: "#60a5fa" },
  manhattan: { en: "Manhattan", es: "Manhattan", badge: "#0f766e", stroke: "#2dd4bf" },
  bronx: { en: "Bronx", es: "Bronx", badge: "#b91c1c", stroke: "#f87171" },
  staten: { en: "Staten Island", es: "Staten Island", badge: "#b45309", stroke: "#fb923c" },
  other: { en: "Other / express", es: "Otros / exprés", badge: "#475569", stroke: "#94a3b8" },
};
export const busKey = line => String(line ?? "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
export function busFamily(line) {
  const key = busKey(line);
  if (/^BX(?:M)?\d/.test(key)) return "bronx";
  if (/^B(?:M)?\d/.test(key)) return "brooklyn";
  if (/^Q(?:M)?\d/.test(key)) return "queens";
  if (/^M\d/.test(key)) return "manhattan";
  if (/^S(?:IM)?\d/.test(key)) return "staten";
  return "other";
}
export const busColor = line => BUS_FAMILIES[busFamily(line)];
export function busStroke(line, theme) {
  const color = busColor(line);
  return theme === "dark" ? color.stroke : color.badge;
}
export const busBadge = line => ({ backgroundColor: busColor(line).badge, color: "#fff" });
export function uniqueBusLines(lines) {
  const seen = new Set();
  return lines.filter(line => { const key = busKey(line); if (!key || seen.has(key)) return false; seen.add(key); return true; });
}
const sorter = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
export function otherBusLines(lines, pinned, query = "") {
  const used = new Set(pinned.map(busKey));
  const q = busKey(query);
  return uniqueBusLines(lines).filter(l => !used.has(busKey(l)) && busKey(l).includes(q)).sort(sorter.compare);
}
