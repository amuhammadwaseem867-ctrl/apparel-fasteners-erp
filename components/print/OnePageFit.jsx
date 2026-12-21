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
// Measured a little narrower than printed: text renders a hair wider in print, so a line that only just
// fits on screen can wrap on paper; measuring narrower makes every such line wrap in the measure too.
const MEASURE_WIDTH_MM = PRINT_WIDTH_MM * 0.96;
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

    // How the browser reports a zoomed box: some report its zoomed size, older ones its unzoomed size.
    function reportedFactor(scale) {
      const probe = document.createElement("div");
      probe.style.cssText = `position:absolute;visibility:hidden;height:100mm;width:1px;zoom:${scale}`;
      document.body.appendChild(probe);
      const factor = probe.getBoundingClientRect().height / (100 * mm);
      probe.remove();
      return factor;
    }

    // Height of the page, as printed, when zoomed by `scale`: as in print, the zoomed page is exactly the
    // printed width wide (so its own width is that divided by the zoom), and its height is the zoomed one.
    function heightAt(scale) {
      const saved = page.getAttribute("style") ?? "";
      page.style.cssText = `${saved};width:${MEASURE_WIDTH_MM / scale}mm;max-width:none;padding:0;min-height:0;zoom:${scale};box-sizing:content-box`;
      const reported = page.getBoundingClientRect().height;
      page.setAttribute("style", saved);
      return (reported * scale) / reportedFactor(scale);
    }

    // A little room is kept spare, more when the page is printed small (lines and borders round up).
    const roomAt = (scale) => PRINT_HEIGHT_MM * mm * (0.9 + 0.1 * scale);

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
