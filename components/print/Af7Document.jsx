/*
 * The AF7 company document frame (company documents: sales tax invoice,
 * gate pass, packing list, order sheet): logo and address on the left,
 * document title on the right, numbered sections, and at the foot the note
 * that the document is system-generated and needs no signature (D-112).
 */

import "./Af7Document.css";
import OnePageFit from "./OnePageFit";

/*
 * onePage (D-085): printed on one A4 page, scaled down when the content is longer.
 * showTaxRegistration: false on invoices (D-086), which print the NTN in their details.
 */
export function Af7Page({ company, title, subtitle, longTitle = false, onePage = false, showTaxRegistration = false, children }) {
  return (
    <article className={`print-doc__page af7${onePage ? " af7--one-page" : ""}`}>
      {onePage && <OnePageFit />}
      <header className="af7__head">
        {/* eslint-disable-next-line @next/next/no-img-element -- printed documents need the plain image */}
        <img className="af7__logo" src="/af7-logo.png" alt="AF7" />
        <div className="af7__company">
          <strong>{company.name}</strong>
          <span className="af7__city">LAHORE · PAKISTAN</span>
          {company.address && <span>{company.address}</span>}
          {[company.phone, company.email].filter(Boolean).length > 0 && <span>{[company.phone, company.email].filter(Boolean).join(" · ")}</span>}
          {/* The website stays on every document; it moved here from the footer band (D-112). */}
          {company.website && <span>{company.website}</span>}
          {showTaxRegistration && company.taxRegistration && <span>NTN / STRN: {company.taxRegistration}</span>}
        </div>
        <div className="af7__title">
          <h1 className={longTitle ? "af7__title--long" : undefined}>{title}</h1>
          {subtitle}
        </div>
      </header>
      {children}
      {/* D-112: no signatures, stamp or band on any print; the system note instead. */}
      <footer className="af7__system-note">{SYSTEM_NOTE}</footer>
    </article>
  );
}

/* Printed at the foot of every document (D-112). */
export const SYSTEM_NOTE = "This is a system-generated document and does not require a signature.";

export function Af7Section({ number, title, children, className = "" }) {
  return (
    <section className={`af7__section ${className}`}>
      <h2>{number ? `${number}. ` : ""}{title}</h2>
      {children}
    </section>
  );
}

/* Label : value rows, as on the paper forms. Empty values print a line to fill by hand. */
export function Af7Fields({ rows }) {
  return (
    <dl className="af7__fields">
      {rows.map(([label, value]) => (
        <div key={label}><dt>{label}</dt><dd>{value || " "}</dd></div>
      ))}
    </dl>
  );
}

export function Af7Stamp() {
  return (
    <div className="af7__stamp-box">
      <span>COMPANY STAMP</span>
      <div className="af7__stamp">AF7<br />STAMP</div>
    </div>
  );
}

export function Af7Signatures({ roles, stamp = true }) {
  return (
    <div className="af7__signatures">
      {roles.map(([role, name]) => (
        <div key={role} className="af7__signature">
          <strong>{role}</strong>
          <span>Name : {name || ""}</span>
          <span>Signature :</span>
          <span>Date :</span>
        </div>
      ))}
      {stamp && <Af7Stamp />}
    </div>
  );
}
