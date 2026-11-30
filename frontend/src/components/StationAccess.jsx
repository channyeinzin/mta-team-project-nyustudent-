import { t } from "../i18n.js";
import { Accessibility, ArrowUpDown, TrendingUp } from "lucide-react";

export default function StationAccess({ station }) {
  const items = [];
  if (station?.ada === "1") items.push([Accessibility, "Fully accessible"]);
  if (station?.ada === "2") items.push([Accessibility, "Partially accessible"]);
  if (station?.entrances?.includes("elevator")) items.push([ArrowUpDown, "Elevator entrance"]);
  if (station?.entrances?.includes("escalator")) items.push([TrendingUp, "Escalator entrance"]);
  return <span className="inline-flex flex-wrap gap-1 text-xs text-sky-700">
    {items.map(([Icon, label]) => <span key={label} title={t(label)} className="inline-flex items-center gap-1">
      <Icon size={14} aria-hidden="true" />{t(label)}
    </span>)}
  </span>;
}
