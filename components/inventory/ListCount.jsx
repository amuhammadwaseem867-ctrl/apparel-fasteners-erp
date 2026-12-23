"use client";

/* How many rows a one-page list shows, and that more are still loading (D-101). */
export default function ListCount({ count, loading, truncated, noun = "rows" }) {
  return (
    <p className="inv-list-count" role="status">
      {count.toLocaleString("en-US")} {noun}
      {loading ? " · loading the rest…" : ""}
      {truncated ? " · showing the first 10,000: search or filter to narrow it" : ""}
    </p>
  );
}
