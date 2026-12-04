// Browser side of components/ImageUploader.astro. No db code or zod here.
import { MAX_SOURCE_BYTES, MEDIA_WIDTHS } from "@crossbow/core/media";
import { api, confirmDialog, toast } from "./ui-client.ts";

type Item = { key: string; alt: string };
const TYPES = ["image/jpeg", "image/png", "image/webp"];

/** Centre-crop to `ratio` (w/h, 0 = keep) and encode WebP at every width. */
async function resize(file: File, ratio: number): Promise<Map<number, Blob>> {
  const bmp = await createImageBitmap(file);
  let [sx, sy, sw, sh] = [0, 0, bmp.width, bmp.height];
  if (ratio) {
    if (sw / sh > ratio) { sw = Math.round(sh * ratio); sx = Math.round((bmp.width - sw) / 2); }
    else { sh = Math.round(sw / ratio); sy = Math.round((bmp.height - sh) / 2); }
  }
  const out = new Map<number, Blob>();
  for (const w of MEDIA_WIDTHS) {
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = Math.round((w * sh) / sw);
    const g = canvas.getContext("2d")!;
    g.imageSmoothingQuality = "high";
    g.drawImage(bmp, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/webp", 0.82));
    if (!blob || blob.type !== "image/webp") throw new Error("This browser can't make WebP images. Use Chrome, Edge or Firefox.");
    out.set(w, blob);
  }
  bmp.close();
  return out;
}

export const thumbUrl = (key: string) => `/media/${key.replace(/\.webp$/, "-400.webp")}`;

function init(root: HTMLElement) {
  if (root.dataset.ready) return;
  root.dataset.ready = "1";
  const hidden = root.querySelector<HTMLInputElement>("[data-uploader-value]")!;
  const tiles = root.querySelector<HTMLUListElement>("[data-tiles]");
  const fileInput = root.querySelector<HTMLInputElement>("[data-file]");
  const drop = root.querySelector<HTMLElement>("[data-drop]");
  if (!tiles || !fileInput || !drop) return;
  const multiple = !!root.dataset.multiple;
  const withAlt = !!root.dataset.alt;
  const canDelete = !!root.dataset.canDelete;
  const ratio = Number(root.dataset.ratio);
  let items: Item[] = JSON.parse(hidden.value || "[]");
  let dragFrom = -1;

  const commit = () => {
    hidden.value = JSON.stringify(items);
    root.dispatchEvent(new Event("input", { bubbles: true }));
    render();
  };

  function render() {
    tiles!.replaceChildren();
    items.forEach((it, i) => {
      const li = document.createElement("li");
      li.className = "rounded-md border border-line bg-bg p-1.5";
      li.draggable = multiple;
      li.innerHTML = `
        <div class="relative ${root.dataset.thumb} overflow-hidden rounded-sm bg-canvas"><img alt="" class="size-full object-cover" loading="lazy">
          ${multiple && i === 0 ? '<span class="pill absolute top-1 left-1 border-ink bg-bg">Main</span>' : ""}</div>
        ${withAlt ? '<input class="input mt-1.5 h-7 text-xs" placeholder="Alt text" maxlength="200" data-alt-input>' : ""}
        <div class="mt-1.5 flex gap-1">
          ${multiple ? '<button type="button" class="btn btn-sm" data-left aria-label="Move left">←</button><button type="button" class="btn btn-sm" data-right aria-label="Move right">→</button>' : ""}
          <button type="button" class="btn btn-sm ml-auto" data-remove>Remove</button>
          ${canDelete && it.key.includes("/") && !it.key.startsWith("dev/") ? '<button type="button" class="btn btn-sm btn-danger" data-delete title="Delete the file from storage">Delete</button>' : ""}
        </div>`;
      const img = li.querySelector("img")!;
      img.src = it.key.startsWith("blob:") ? it.key : thumbUrl(it.key);
      // Some dev seed images (hero) exist only at full size.
      if (it.key.startsWith("dev/")) img.onerror = () => { img.onerror = null; img.src = `/media/${it.key}`; };
      const alt = li.querySelector<HTMLInputElement>("[data-alt-input]");
      if (alt) {
        alt.value = it.alt;
        alt.setAttribute("aria-label", `Alt text for image ${i + 1}`);
        alt.addEventListener("input", () => { it.alt = alt.value; hidden.value = JSON.stringify(items); root.dispatchEvent(new Event("input", { bubbles: true })); });
      }
      const move = (to: number) => { if (to < 0 || to >= items.length) return; const [x] = items.splice(i, 1); items.splice(to, 0, x!); commit(); };
      li.querySelector("[data-left]")?.addEventListener("click", () => move(i - 1));
      li.querySelector("[data-right]")?.addEventListener("click", () => move(i + 1));
      li.querySelector("[data-remove]")!.addEventListener("click", () => { items.splice(i, 1); commit(); });
      li.querySelector("[data-delete]")?.addEventListener("click", async () => {
        if (!(await confirmDialog("Delete this file from storage now? Pages still using it will show a broken image until you save.", "Delete file"))) return;
        const r = await api("/api/media", { key: it.key }, "DELETE");
        if (!r.ok) return toast(r.message, "error");
        items.splice(i, 1);
        commit();
        toast("File deleted. Save to keep the change.");
      });
      li.addEventListener("dragstart", () => { dragFrom = i; li.classList.add("opacity-50"); });
      li.addEventListener("dragend", () => li.classList.remove("opacity-50"));
      li.addEventListener("dragover", (e) => e.preventDefault());
      li.addEventListener("drop", (e) => { e.preventDefault(); if (dragFrom >= 0 && dragFrom !== i) { const [x] = items.splice(dragFrom, 1); items.splice(i, 0, x!); commit(); } dragFrom = -1; });
      tiles!.appendChild(li);
    });
    drop!.hidden = !multiple && items.length > 0;
  }

  async function upload(files: File[]) {
    if (!multiple) files = files.slice(0, 1);
    for (const file of files) {
      if (!TYPES.includes(file.type)) { toast(`${file.name}: only JPG, PNG or WebP.`, "error"); continue; }
      if (file.size > MAX_SOURCE_BYTES) { toast(`${file.name} is larger than 5 MB.`, "error"); continue; }
      // Show the cropped preview straight away, then swap in the real key.
      const temp: Item = { key: "", alt: "" };
      try {
        const sized = await resize(file, ratio);
        temp.key = URL.createObjectURL(sized.get(400)!);
        if (multiple) items.push(temp); else items = [temp];
        render();
        const form = new FormData();
        form.set("scope", root.dataset.scope!);
        form.set("owner", root.dataset.owner!);
        for (const [w, blob] of sized) form.set(`w${w}`, blob, `${w}.webp`);
        const res = await fetch("/api/media", { method: "POST", body: form });
        const data = (await res.json().catch(() => null)) as { ok: boolean; key?: string; message?: string } | null;
        if (!data?.ok || !data.key) throw new Error(data?.message ?? `Upload failed (${res.status}).`);
        URL.revokeObjectURL(temp.key);
        temp.key = data.key;
        commit();
      } catch (err) {
        items = items.filter((x) => x !== temp);
        render();
        toast(err instanceof Error ? err.message : "Upload failed.", "error");
      }
    }
  }

  fileInput.addEventListener("change", () => { upload([...(fileInput.files ?? [])]); fileInput.value = ""; });
  drop.addEventListener("dragover", (e) => { e.preventDefault(); drop.classList.add("border-ink"); });
  drop.addEventListener("dragleave", () => drop.classList.remove("border-ink"));
  drop.addEventListener("drop", (e) => { e.preventDefault(); drop.classList.remove("border-ink"); upload([...(e.dataTransfer?.files ?? [])]); });
  render();
}

export function initUploaders(root: ParentNode = document): void {
  root.querySelectorAll<HTMLElement>("[data-uploader]").forEach(init);
}

/** Current images of the uploader with this id (blob: previews still uploading are left out). */
export function uploaderValue(id: string): Item[] {
  const el = document.getElementById(id)?.querySelector<HTMLInputElement>("[data-uploader-value]");
  return (JSON.parse(el?.value || "[]") as Item[]).filter((i) => i.key && !i.key.startsWith("blob:"));
}
