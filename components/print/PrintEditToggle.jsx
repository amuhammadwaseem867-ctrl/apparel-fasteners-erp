"use client";

/*
 * "Edit before print" (D-074) on every printable document: the page
 * becomes editable in the browser so any text, number or date can be
 * changed just for this printout. Nothing is saved: the record (an issued
 * invoice included) stays as it is, and reloading the page brings the
 * original back. Totals do not recalculate when a number is changed.
 */

import { useEffect, useState } from "react";

const PAGES = ".print-doc__page";

function setEditable(on) {
  for (const page of document.querySelectorAll(PAGES)) {
    if (on) page.setAttribute("contenteditable", "true");
    else page.removeAttribute("contenteditable");
    page.setAttribute("spellcheck", "false");
  }
}

export default function PrintEditToggle() {
  const [editing, setEditing] = useState(false);
  const [changed, setChanged] = useState(false);

  // Pages that render later (data still loading) get the same state.
  useEffect(() => {
    setEditable(editing);
    if (!editing) return undefined;
    const observer = new MutationObserver(() => setEditable(true));
    observer.observe(document.body, { childList: true, subtree: true });
    const onInput = (event) => { if (event.target.closest?.(PAGES)) setChanged(true); };
    document.addEventListener("input", onInput);
    return () => { observer.disconnect(); document.removeEventListener("input", onInput); };
  }, [editing]);

  return (
    <div className="print-edit" role="region" aria-label="Edit before print">
      {editing && (
        <p className="print-edit__note">
          Editing: click any text on the document and type. Changes are for this print only and are not saved; totals do not recalculate.
        </p>
      )}
      <div className="print-edit__buttons">
        <button type="button" className={editing ? "print-edit__on" : ""} aria-pressed={editing} onClick={() => setEditing((value) => !value)}>
          {editing ? "Done editing" : "✎ Edit before print"}
        </button>
        {changed && (
          <button type="button" onClick={() => { if (window.confirm("Undo every change and show the document as saved?")) window.location.reload(); }}>
            Undo changes
          </button>
        )}
        {editing && <button type="button" onClick={() => { setEditing(false); setTimeout(() => window.print(), 50); }}>Print</button>}
      </div>
    </div>
  );
}
