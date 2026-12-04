// Browser: sends the /contact form with fetch to /api/contact, shows field
// errors in place and the thank-you on success. No zod here (CLAUDE.md).
import { createTurnstile } from "../turnstile-client.ts";

const root = document.querySelector<HTMLElement>("[data-contact-root]");
const form = root?.querySelector<HTMLFormElement>("[data-contact-form]");
if (root && form) {
  const turnstile = createTurnstile(root.dataset.siteKey ?? "", form, form.querySelector("[data-turnstile]")!, "contact");
  const errorBox = form.querySelector<HTMLElement>("[data-contact-error]")!;
  const submit = form.querySelector<HTMLButtonElement>("[data-contact-submit]")!;
  const message = form.elements.namedItem("message") as HTMLTextAreaElement;
  const count = form.querySelector<HTMLElement>("[data-count]")!;
  message.addEventListener("input", () => (count.textContent = `${message.value.length} / 1000`));

  const showFields = (fields: Record<string, string>) => {
    for (const p of form.querySelectorAll<HTMLElement>("[data-err]")) {
      const msg = fields[p.dataset.err!] ?? "";
      p.textContent = msg;
      const input = form.elements.namedItem(p.dataset.err!) as HTMLElement | null;
      if (msg) input?.setAttribute("aria-invalid", "true");
      else input?.removeAttribute("aria-invalid");
    }
    const first = Object.keys(fields)[0];
    if (first) (form.elements.namedItem(first) as HTMLElement | null)?.focus();
  };
  const showError = (text: string) => {
    errorBox.textContent = text;
    errorBox.hidden = !text;
    if (text) errorBox.focus();
  };

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (submit.getAttribute("aria-busy")) return;
    submit.setAttribute("aria-busy", "true");
    showError("");
    try {
      const data = Object.fromEntries(new FormData(form)) as Record<string, string>;
      delete data["cf-turnstile-response"];
      const res = await fetch("/api/contact", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...data, turnstileToken: await turnstile.getToken() }),
      });
      const body = (await res.json().catch(() => ({}))) as { ok?: boolean; message?: string; fields?: Record<string, string> };
      turnstile.reset();
      if (body.ok) {
        form.hidden = true;
        const ok = root.querySelector<HTMLElement>("[data-contact-success]")!;
        ok.hidden = false;
        ok.focus();
        return;
      }
      showFields(body.fields ?? {});
      if (!body.fields) showError(body.message ?? "Something went wrong. Please try again.");
    } catch {
      showError("Couldn't send. Check your connection and try again.");
    } finally {
      submit.removeAttribute("aria-busy");
    }
  });
}
