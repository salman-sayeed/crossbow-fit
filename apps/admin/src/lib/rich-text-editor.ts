// TipTap editor for components/RichTextEditor.astro. Loaded with a dynamic
// import, so only pages with a rich text field download it. Writes HTML back
// into the field's <textarea> and fires "input" on it (forms and the save bar
// treat it like any field). The server sanitizes it again on save.
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { plainText, safeHref } from "@crossbow/core/utils/richText";

const isMac = /Mac|iPhone|iPad/.test(navigator.platform);

/** Accepts what the server keeps: http(s), mailto, tel or a path on our site. "example.com" becomes https://example.com. */
function normaliseUrl(raw: string): string | null {
  const v = raw.trim();
  if (!v) return null;
  if (safeHref(v)) return v;
  if (/^[\w-]+(\.[\w-]+)+(\/|$|\?|#)/.test(v)) return safeHref(`https://${v}`)?.href ?? null;
  if (/^\+?[\d\s-]{6,}$/.test(v)) return `tel:${v.replace(/[\s-]/g, "")}`;
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return `mailto:${v}`;
  return null;
}

// ---- Link dialog: one per page, outside every form ----
let linkDialog: HTMLDialogElement | null = null;
function getLinkDialog(): HTMLDialogElement {
  if (linkDialog) return linkDialog;
  const d = document.createElement("dialog");
  d.className = "modal";
  d.setAttribute("aria-labelledby", "rte-link-h");
  d.innerHTML = `
    <form method="dialog" class="p-6" novalidate>
      <h2 id="rte-link-h" class="section-title mb-4">Link</h2>
      <label class="label" for="rte-link-url">URL</label>
      <input id="rte-link-url" class="input" type="text" inputmode="url" autocomplete="off" placeholder="https://… or /shop" aria-describedby="rte-link-help" />
      <p id="rte-link-help" class="help mt-1.5">http(s), email, phone or a page on our site (/policies#returns).</p>
      <label class="mt-4 flex items-center gap-2 text-sm"><input type="checkbox" id="rte-link-blank" class="size-4" /> Open in a new tab</label>
      <p class="help mt-1">Links to other websites always open in a new tab.</p>
      <div class="mt-6 flex flex-wrap justify-end gap-2">
        <button value="remove" class="btn btn-ghost mr-auto" data-remove>Remove link</button>
        <button value="cancel" class="btn">Cancel</button>
        <button value="ok" class="btn btn-primary">Save</button>
      </div>
    </form>`;
  // Enter in the URL field means Save (the form's first button is "Remove link").
  const url = d.querySelector<HTMLInputElement>("#rte-link-url")!;
  url.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || e.isComposing) return;
    e.preventDefault();
    d.querySelector<HTMLButtonElement>("button[value=ok]")!.click();
  });
  document.body.appendChild(d);
  return (linkDialog = d);
}

function editLink(editor: Editor): void {
  const d = getLinkDialog();
  const url = d.querySelector<HTMLInputElement>("#rte-link-url")!;
  const blank = d.querySelector<HTMLInputElement>("#rte-link-blank")!;
  const remove = d.querySelector<HTMLButtonElement>("[data-remove]")!;
  const attrs = editor.getAttributes("link") as { href?: string; target?: string | null };
  url.value = attrs.href ?? "";
  url.removeAttribute("aria-invalid");
  blank.checked = attrs.target === "_blank";
  remove.hidden = !attrs.href;
  const ok = d.querySelector<HTMLButtonElement>("button[value=ok]")!;
  const check = (e: Event) => {
    if (normaliseUrl(url.value)) return;
    e.preventDefault();
    url.setAttribute("aria-invalid", "true");
    url.focus();
  };
  ok.addEventListener("click", check);
  d.addEventListener(
    "close",
    () => {
      ok.removeEventListener("click", check);
      const chain = editor.chain().focus().extendMarkRange("link");
      if (d.returnValue === "remove") chain.unsetLink().run();
      else if (d.returnValue === "ok") {
        const href = normaliseUrl(url.value);
        const external = href ? safeHref(href)?.external : false;
        if (!href) return;
        if (editor.state.selection.empty && !editor.isActive("link")) {
          // Nothing selected: insert the address itself as the link text.
          editor.chain().focus().insertContent({ type: "text", text: url.value.trim(), marks: [{ type: "link", attrs: { href, target: external || blank.checked ? "_blank" : null } }] }).run();
        } else chain.setLink({ href, target: external || blank.checked ? "_blank" : null }).run();
      }
    },
    { once: true },
  );
  d.returnValue = "";
  d.showModal();
  url.focus();
  url.select();
}

export function mountRichText(root: HTMLElement): void {
  if (root.dataset.rteReady) return;
  root.dataset.rteReady = "1";
  const source = root.querySelector<HTMLTextAreaElement>("[data-rte-source]")!;
  const mount = root.querySelector<HTMLElement>("[data-rte-mount]")!;
  const toolbar = root.querySelector<HTMLElement>("[data-rte-toolbar]")!;
  const count = root.querySelector<HTMLElement>("[data-rte-count]")!;
  const label = root.querySelector<HTMLLabelElement>("label")!;
  const max = Number(root.dataset.max) || 5000;
  const buttons = [...toolbar.querySelectorAll<HTMLButtonElement>("[data-cmd]")];

  if (isMac) buttons.forEach((b) => (b.title = b.title.replace("Ctrl+Shift+", "⇧⌘").replace("Ctrl+", "⌘")));

  const editor = new Editor({
    element: mount,
    content: source.value,
    extensions: [
      StarterKit.configure({
        heading: { levels: [3] },
        blockquote: false,
        code: false,
        codeBlock: false,
        horizontalRule: false,
        strike: false,
        trailingNode: false,
        link: {
          openOnClick: false,
          autolink: true,
          defaultProtocol: "https",
          protocols: ["mailto", "tel"],
          HTMLAttributes: { target: null, rel: null },
          isAllowedUri: (url) => !!safeHref(url),
        },
      }),
    ],
    editorProps: {
      attributes: {
        class: "rte-content",
        role: "textbox",
        "aria-multiline": "true",
        "aria-labelledby": label.id,
        ...(source.getAttribute("aria-describedby") ? { "aria-describedby": source.getAttribute("aria-describedby")! } : {}),
        ...(root.dataset.placeholder ? { "data-placeholder": root.dataset.placeholder } : {}),
      },
      handleKeyDown: (_view, e) => {
        if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "k") {
          e.preventDefault();
          editLink(editor);
          return true;
        }
        return false;
      },
    },
  });

  const run: Record<string, () => void> = {
    bold: () => editor.chain().focus().toggleBold().run(),
    italic: () => editor.chain().focus().toggleItalic().run(),
    underline: () => editor.chain().focus().toggleUnderline().run(),
    heading: () => editor.chain().focus().toggleHeading({ level: 3 }).run(),
    bulletList: () => editor.chain().focus().toggleBulletList().run(),
    orderedList: () => editor.chain().focus().toggleOrderedList().run(),
    link: () => editLink(editor),
    clear: () => editor.chain().focus().unsetAllMarks().clearNodes().run(),
    undo: () => editor.chain().focus().undo().run(),
    redo: () => editor.chain().focus().redo().run(),
  };
  const active: Record<string, () => boolean> = {
    bold: () => editor.isActive("bold"),
    italic: () => editor.isActive("italic"),
    underline: () => editor.isActive("underline"),
    heading: () => editor.isActive("heading", { level: 3 }),
    bulletList: () => editor.isActive("bulletList"),
    orderedList: () => editor.isActive("orderedList"),
    link: () => editor.isActive("link"),
  };

  const html = () => (editor.isEmpty ? "" : editor.getHTML());
  const refresh = () => {
    for (const b of buttons) {
      const cmd = b.dataset.cmd!;
      if (active[cmd]) b.setAttribute("aria-pressed", String(active[cmd]()));
      if (cmd === "undo") b.disabled = !editor.can().undo();
      if (cmd === "redo") b.disabled = !editor.can().redo();
    }
    const n = plainText(html()).length;
    count.textContent = n.toLocaleString("en-US");
    root.classList.toggle("rte-over", n > max);
  };

  // Toolbar: one tab stop, arrow keys move between buttons.
  let current = 0;
  const focusable = () => buttons.filter((b) => !b.disabled);
  const setTabStop = (b: HTMLButtonElement) => buttons.forEach((x) => (x.tabIndex = x === b ? 0 : -1));
  setTabStop(buttons[0]!);
  toolbar.addEventListener("keydown", (e) => {
    const list = focusable();
    const i = list.indexOf(document.activeElement as HTMLButtonElement);
    const next = e.key === "ArrowRight" ? i + 1 : e.key === "ArrowLeft" ? i - 1 : e.key === "Home" ? 0 : e.key === "End" ? list.length - 1 : null;
    if (next === null || i < 0) return;
    e.preventDefault();
    current = (next + list.length) % list.length;
    setTabStop(list[current]!);
    list[current]!.focus();
  });
  toolbar.addEventListener("mousedown", (e) => e.preventDefault()); // keep the selection in the editor
  toolbar.addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-cmd]");
    if (!b || b.disabled) return;
    setTabStop(b);
    run[b.dataset.cmd!]?.();
  });

  editor.on("update", () => {
    source.value = html();
    source.dispatchEvent(new Event("input", { bubbles: true }));
  });
  editor.on("transaction", refresh);
  editor.on("focus", () => root.classList.add("rte-focus"));
  editor.on("blur", () => root.classList.remove("rte-focus"));
  label.addEventListener("click", (e) => {
    e.preventDefault();
    editor.commands.focus();
  });

  // The form may reset the textarea (Discard): follow it.
  source.form?.addEventListener("reset", () => setTimeout(() => editor.commands.setContent(source.value, { emitUpdate: false })));

  source.hidden = true;
  mount.hidden = false;
  toolbar.hidden = false;
  refresh();
}
