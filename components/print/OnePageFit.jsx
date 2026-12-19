"use client";

/*
 * Keeps a document on one printed A4 page (D-085). The page's height is
 * measured as printed; when it is taller than the printable height, the
 * page is scaled down (CSS zoom) just enough to fit. Measured again
 * whenever the content changes and right before printing.
 */

import { useEffect, useRef } from "react";

// A4 with the print margins of print.css (14 mm top, 16 mm bottom, 12 mm sides), less a small safety margin.
const PRINT_WIDTH_MM = 186;
const PRINT_HEIGHT_MM = 258;

export default function OnePageFit() {
  const marker = useRef(null);

  useEffect(() => {
    const page = marker.current?.closest(".af7");
    if (!page) return undefined;
    const mm = (() => {
      const probe = document.createElement("div");
      probe.style.cssText = "position:absolute;visibility:hidden;width:100mm";
      document.body.appendChild(probe);
      const px = probe.getBoundingClientRect().width / 100;
      probe.remove();
      return px;
    })();

    // Height of the page, as printed, when zoomed by `scale`: zooming out also widens the page in its
    // own units, so lines wrap less and the page gets shorter; that is why the scale is searched for.
    function heightAt(scale) {
      const saved = page.getAttribute("style") ?? "";
      page.style.cssText = `${saved};width:${PRINT_WIDTH_MM / scale}mm;max-width:none;padding:0;min-height:0;zoom:1;box-sizing:content-box`;
      const height = page.scrollHeight * scale;
      page.setAttribute("style", saved);
      return height;
    }

    // When printed small, Chrome rounds every line and border up to whole device pixels, so a shrunk
    // page prints a little taller than measured: the smaller the scale, the more room is kept spare.
    const roomAt = (scale) => PRINT_HEIGHT_MM * mm * (0.82 + 0.18 * scale);

    function fit() {
      let scale = 1;
      if (heightAt(1) > roomAt(1)) {
        let low = 0.15;
        let high = 1;
        for (let step = 0; step < 12; step += 1) {
          const middle = (low + high) / 2;
          if (heightAt(middle) > roomAt(middle)) high = middle;
          else low = middle;
        }
        scale = low;
      }
      page.style.setProperty("--af7-fit", String(Math.floor(scale * 1000) / 1000));
      page.classList.toggle("af7--shrunk", scale < 1);
    }

    fit();
    const observer = new ResizeObserver(() => fit());
    observer.observe(page);
    const mutations = new MutationObserver(() => fit());
    mutations.observe(page, { childList: true, subtree: true, characterData: true });
    window.addEventListener("beforeprint", fit);
    return () => {
      observer.disconnect();
      mutations.disconnect();
      window.removeEventListener("beforeprint", fit);
    };
  }, []);

  return <span ref={marker} hidden />;
}
