import { useId } from "react";
import { ChevronDown } from "lucide-react";

// The selected route is also the expanded route.
const accents = {
  train: { ring: "border-teal-500 ring-1 ring-teal-500", text: "text-teal-600", hover: "hover:border-teal-500" },
  bus: { ring: "border-violet-500 ring-1 ring-violet-500", text: "text-violet-600 dark:text-violet-400", hover: "hover:border-violet-500" },
  bike: { ring: "border-sky-500 ring-1 ring-sky-500", text: "text-sky-700 dark:text-sky-400", hover: "hover:border-sky-500" },
};
export default function RouteCard({ mode, active, onSelect, children, details }) {
  const detailId = useId();
  const accent = accents[mode] || accents.train;
  const open = Boolean(active && details);
  return <div className={`rounded-xl border transition ${active ? accent.ring : `border-gray-300 ${accent.hover}`}`}>
    <button type="button" aria-pressed={active} aria-expanded={details ? open : undefined}
      aria-controls={details ? detailId : undefined} onClick={onSelect}
      className="block w-full rounded-xl p-3 text-left focus-visible:outline-2 focus-visible:outline-offset-2">
      {children}
      {details && <span className={`mt-1 flex justify-end ${accent.text}`}>
        <ChevronDown size={15} className={`transition-transform ${open ? "rotate-180" : ""}`} aria-hidden="true" />
      </span>}
    </button>
    {details && <div id={detailId} hidden={!open} className="border-t border-gray-200 px-3 pb-3 pt-2">{open && details}</div>}
  </div>;
}
