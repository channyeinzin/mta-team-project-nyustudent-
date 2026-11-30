// Only show alerts that can be associated with the selected bus route(s).
const routeKey = value => String(value ?? "").trim().split("_").at(-1).toUpperCase().replace(/[^A-Z0-9]/g, "");

export function matchingBusAlerts(alerts, journey, selectedLine) {
  // A manually browsed full line takes precedence over the saved journey.
  const selected = new Set((selectedLine ? [selectedLine] : (journey?.legs ?? []).map(leg => leg.line)).map(routeKey).filter(Boolean));
  if (!selected.size) return [];
  const seen = new Set();
  return (alerts ?? []).filter(alert => {
    const lines = (alert.lines ?? []).map(routeKey).filter(Boolean);
    // Structured MTA route IDs are authoritative. Only use the heading if
    // none were provided. Token boundaries prevent B3 from matching B37.
    const heading = String(alert.title ?? "");
    const namedLines = (heading.match(/\b(?:BX(?:M)?|BM|QM|SIM|B|Q|M|S|X)\d+[A-Z]*(?:[ -]SBS)?\b/gi) ?? []).map(routeKey);
    const matches = (lines.length ? lines : namedLines).some(line => selected.has(line));
    if (!matches) return false;
    const key = alert.id || JSON.stringify([alert.title, alert.description]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
