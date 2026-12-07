// Prev/next arrows for horizontal scroll-snap rows (every carousel except the
// hero, which has its own). Browser only, no dependencies.
//
// <div data-carousel class="relative">
//   <ul data-carousel-track class="overflow-x-auto …">…</ul>
//   <div data-carousel-arrows hidden>
//     <button class="carousel-arrow" data-carousel-step="-1" aria-label="Previous">…</button>
//     <button class="carousel-arrow" data-carousel-step="1" aria-label="Next">…</button>
// </div></div>
//
// Arrows show only when the row overflows (scrollWidth > clientWidth), checked
// again on resize and after images load; each is disabled at its end. CSS keeps
// them to desktop widths (phones swipe). One click scrolls most of a view.

const reduce = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

export function initCarouselArrows(root: ParentNode = document): void {
  for (const box of root.querySelectorAll<HTMLElement>("[data-carousel]")) {
    const track = box.querySelector<HTMLElement>("[data-carousel-track]");
    const wrap = box.querySelector<HTMLElement>("[data-carousel-arrows]");
    if (!track || !wrap) continue;
    const [prev, next] = [-1, 1].map((d) => wrap.querySelector<HTMLButtonElement>(`[data-carousel-step="${d}"]`)!);
    const sync = () => {
      const overflow = track.scrollWidth > track.clientWidth + 1;
      wrap.hidden = !overflow;
      if (!overflow) return;
      prev!.disabled = track.scrollLeft <= 1;
      next!.disabled = track.scrollLeft + track.clientWidth >= track.scrollWidth - 1;
    };
    let frame = 0;
    const later = () => (cancelAnimationFrame(frame), (frame = requestAnimationFrame(sync)));
    for (const b of [prev, next]) {
      b!.addEventListener("click", () =>
        track.scrollBy({ left: Number(b!.dataset.carouselStep) * track.clientWidth * 0.8, behavior: reduce() ? "instant" : "smooth" }),
      );
    }
    track.addEventListener("scroll", later, { passive: true });
    // Images change the width when they load (load doesn't bubble: capture it).
    track.addEventListener("load", later, true);
    new ResizeObserver(later).observe(track);
    sync();
  }
}
