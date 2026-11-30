import { useRef, useState } from "react";
import { Bug, X } from "lucide-react";
import { useLanguage, tr } from "../i18n.js";

function parseFormId(value) {
  const raw = (value || "").trim();
  if (/^[A-Za-z0-9_-]+$/.test(raw)) return raw;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" || !["tally.so", "www.tally.so"].includes(url.hostname)) return "";
    const match = url.pathname.match(/^\/(?:r|embed)\/([A-Za-z0-9_-]+)\/?$/);
    return match ? match[1] : "";
  } catch { return ""; }
}

const formId = parseFormId(import.meta.env.VITE_TALLY_FORM_ID);

export default function FeedbackButton() {
  useLanguage();
  const dialog = useRef(null);
  const trigger = useRef(null);
  const [open, setOpen] = useState(false);
  const title = tr("Report a bug or suggest an improvement", "Reportar un error o sugerir una mejora");
  return <>
    <button ref={trigger} type="button" title={title} aria-label={title} aria-haspopup="dialog"
      className="flex shrink-0 items-center justify-center rounded-xl border border-gray-300 px-3 py-1.5 text-sm hover:bg-gray-100"
      onClick={() => { dialog.current?.showModal(); setOpen(true); }}>
      <Bug size={18} aria-hidden="true" />
    </button>
    <dialog ref={dialog} aria-label={title}
      onClose={() => { setOpen(false); trigger.current?.focus(); }}
      className="m-auto w-[min(94vw,500px)] max-h-[90dvh] overflow-y-auto rounded-2xl border border-gray-200 bg-white p-0 text-gray-900 shadow-xl backdrop:bg-black/50">
      <div className="flex items-center justify-between gap-3 border-b border-gray-200 px-4 py-3">
        <h2 className="text-base font-bold">{title}</h2>
        <button type="button" onClick={() => dialog.current?.close()} title={tr("Close", "Cerrar")} aria-label={tr("Close", "Cerrar")} className="rounded-lg p-1.5 hover:bg-gray-100"><X size={20}/></button>
      </div>
      {formId ? <>
        <p className="px-4 pt-3 text-xs text-gray-500">{tr("Please remove any personal information from screenshots before submitting.", "Elimina los datos personales de las capturas antes de enviarlas.")}</p>
        {open && <iframe title={title} src={`https://tally.so/embed/${formId}?hideTitle=1&alignLeft=1`}
          referrerPolicy="no-referrer" className="block h-[min(60dvh,420px)] min-h-[180px] w-full border-0 bg-[#fff]" />}
        <p className="border-t border-gray-200 px-4 py-3 text-xs text-gray-600">
          <a href={`https://tally.so/r/${formId}`} target="_blank" rel="noopener noreferrer" className="underline">{tr("Open form in a new tab", "Abrir formulario en otra pestaña")}</a>
        </p>
      </> : <div className="space-y-2 p-4 text-sm">
        <p className="font-semibold">{tr("Feedback form is not configured.", "El formulario de comentarios no está configurado.")}</p>
        {import.meta.env.DEV && <p className="break-words text-gray-600">Set VITE_TALLY_FORM_ID to your published Tally form ID or URL in frontend/.env.local, then restart Vite.</p>}
      </div>}
    </dialog>
  </>;
}
