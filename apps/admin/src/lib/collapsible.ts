// Collapsible rows (Homepage slides/side image, Categories landing cards). Browser only.
//
// <div data-collapse-group>
//   <button data-collapse-all>Expand all</button>            optional
//   <li data-collapse-item>
//     <div data-collapse-head> … <span data-dirty-dot hidden></span>
//       <button data-collapse-toggle aria-expanded="false" aria-controls="b1">Edit</button></div>
//     <div id="b1" data-collapse-body hidden> the form </div>
//
// One row open at a time (unless "Expand all"); clicking the row's empty space
// toggles it too. Any input inside a row shows its dot until the page reloads.

export function initCollapsible(group: HTMLElement): void {
  // A row without a body (nothing to edit, e.g. Homepage → Sections → Hero) never opens.
  const items = () => [...group.querySelectorAll<HTMLElement>("[data-collapse-item]")].filter((i) => body(i));
  const body = (item: HTMLElement) => item.querySelector<HTMLElement>("[data-collapse-body]");
  const allBtn = group.querySelector<HTMLButtonElement>("[data-collapse-all]");
  let expandedAll = false;

  const set = (item: HTMLElement, open: boolean) => {
    body(item)!.hidden = !open;
    item.toggleAttribute("data-open", open);
    item.querySelector("[data-collapse-toggle]")?.setAttribute("aria-expanded", String(open));
  };

  group.addEventListener("click", (e) => {
    const t = e.target as Element;
    if (allBtn && t.closest("[data-collapse-all]") === allBtn) {
      expandedAll = !expandedAll;
      items().forEach((i) => set(i, expandedAll));
      allBtn.textContent = expandedAll ? "Collapse all" : "Expand all";
      return;
    }
    const head = t.closest<HTMLElement>("[data-collapse-head]");
    if (!head) return;
    // Controls in the row (move, active, links) do their own thing.
    if (!t.closest("[data-collapse-toggle]") && t.closest("button, input, select, a, label, textarea")) return;
    const item = head.closest<HTMLElement>("[data-collapse-item]")!;
    if (!body(item)) return;
    const open = body(item)!.hidden !== false;
    if (open && !expandedAll) items().forEach((i) => i !== item && set(i, false));
    set(item, open);
  });

  const markDirty = (e: Event) => {
    const item = (e.target as Element).closest<HTMLElement>("[data-collapse-item]");
    const dot = item?.querySelector<HTMLElement>("[data-dirty-dot]");
    if (dot && (e.target as Element).closest("[data-collapse-body]")) dot.hidden = false;
  };
  group.addEventListener("input", markDirty);
  group.addEventListener("change", markDirty);
}

/** Open one row (e.g. the row named in the URL after a reload). */
export function openCollapsible(item: HTMLElement | null): void {
  item?.querySelector<HTMLElement>("[data-collapse-toggle]")?.click();
}
