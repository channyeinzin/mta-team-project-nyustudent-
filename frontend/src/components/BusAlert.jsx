import TranslatedAlert from "./TranslatedAlert.jsx";
import { tr, useLanguage } from "../i18n.js";

export default function BusAlert({ alert }) {
  const locale = useLanguage();
  const body = locale === "es" && alert.description_es != null
    ? alert.description_es : alert.description;
  return <article className="min-w-0 border-t border-gray-200 pt-2.5 [overflow-wrap:anywhere]">
    {(alert.title || alert.title_es) && <p className="font-semibold leading-5">
      <TranslatedAlert text={alert.title} spanish={alert.title_es} />
    </p>}
    {body && <p className="mt-1 whitespace-pre-line text-sm leading-5 text-gray-600">
      <TranslatedAlert text={alert.description} spanish={alert.description_es} />
    </p>}
    {!!alert.links?.length && <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1">
      {alert.links.map((url, i) => <a key={url} href={url} target="_blank" rel="noopener noreferrer" className="text-xs font-medium text-sky-700 underline dark:text-sky-400">
        {tr("MTA details / map", "Detalles / mapa de MTA")}{alert.links.length > 1 ? ` ${i+1}` : ""}
      </a>)}
    </div>}
  </article>;
}
