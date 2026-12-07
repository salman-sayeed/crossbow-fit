// Browser only. "Install app" buttons ([data-install-app] = shown only when installable; [data-install-trigger] = the page decides), the iPhone guide (#ios-install) and the
// one-time phone hint (#install-hint). The service worker is registered in AdminHead.
type InstallEvent = Event & { prompt(): Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> };
declare global { interface Window { __cfInstall?: InstallEvent | null } }

const HINT_KEY = "cbf_admin_install_hint";

export const isStandalone = () =>
  matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;

/** iPhone/iPad (iPadOS reports itself as a Mac with touch). */
export const isIOS = () => {
  const ua = navigator.userAgent;
  return /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
};

/** Can we offer "Install app" right now? */
export const canInstall = () => !isStandalone() && (Boolean(window.__cfInstall) || isIOS());

export async function install(): Promise<void> {
  const e = window.__cfInstall;
  if (e) {
    await e.prompt();
    await e.userChoice.catch(() => null);
    window.__cfInstall = null; // a prompt can be used once
    refresh();
    return;
  }
  if (isIOS()) (document.getElementById("ios-install") as HTMLDialogElement | null)?.showModal();
}

function refresh(): void {
  const show = canInstall();
  document.querySelectorAll<HTMLElement>("[data-install-app]").forEach((el) => (el.hidden = !show));
  document.querySelectorAll<HTMLElement>("[data-installed]").forEach((el) => (el.hidden = !isStandalone()));
  const hint = document.getElementById("install-hint");
  if (hint && !show) hint.hidden = true;
}

function maybeHint(): void {
  const hint = document.getElementById("install-hint");
  if (!hint || !canInstall() || !matchMedia("(max-width: 767px) and (pointer: coarse)").matches) return;
  try {
    if (localStorage.getItem(HINT_KEY)) return;
    localStorage.setItem(HINT_KEY, "1"); // one time only
  } catch { return; }
  hint.hidden = false;
}

export function initInstall(): void {
  document.addEventListener("click", (ev) => {
    const t = ev.target as Element;
    if (t.closest("[data-install-app], [data-install-trigger]")) { ev.preventDefault(); void install(); document.getElementById("install-hint")?.setAttribute("hidden", ""); }
    if (t.closest("[data-install-hint-close]")) document.getElementById("install-hint")?.setAttribute("hidden", "");
  });
  addEventListener("cf-installable", () => { refresh(); maybeHint(); });
  addEventListener("appinstalled", () => { window.__cfInstall = null; refresh(); });
  refresh();
  maybeHint();
}
