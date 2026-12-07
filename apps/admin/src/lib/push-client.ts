// Browser only: the Notifications page. Permission is asked ONLY from a button tap (iOS requires it).
// iPhone: push works only in the installed app (display-mode standalone); in Safari we show the install guide instead.
import { canInstall, isIOS, isStandalone } from "./pwa-client.ts";
import { api, confirmDialog, reloadWith, toast } from "./ui-client.ts";

const $ = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel);

function keyBytes(b64u: string): Uint8Array<ArrayBuffer> {
  const b64 = b64u.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((b64u.length + 3) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** "iPhone · app", "Android · Chrome", "Mac · Safari"… */
function deviceLabel(): string {
  const ua = navigator.userAgent;
  const os = /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) ? "iPad"
    : /Android/.test(ua) ? "Android" : /Mac OS X/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "Device";
  const app = isStandalone() ? "app" : /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "browser";
  return `${os} · ${app}`;
}

const supported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

export function initPushPage(): void {
  const root = $("#push-root");
  if (!root) return;
  const key = root.dataset.key ?? "";
  const saved = new Set<string>(JSON.parse(root.dataset.endpoints ?? "[]"));
  const state = $("[data-push-state]");
  const enable = $<HTMLButtonElement>("[data-push-enable]");
  const disable = $<HTMLButtonElement>("[data-push-disable]");
  const test = $<HTMLButtonElement>("[data-push-test]");
  const installBtn = $("[data-install-trigger]");
  let sub: PushSubscription | null = null;

  const say = (text: string) => { if (state) state.textContent = text; };
  const show = (el: HTMLElement | null | undefined, on: boolean) => { if (el) el.hidden = !on; };

  async function render(): Promise<void> {
    if (!key || !state) return;
    show(enable, false); show(disable, false); show(test, false); show(installBtn, false);
    if (isIOS() && !isStandalone()) {
      say("On iPhone and iPad, notifications work only in the installed app. Add CF Admin to your Home Screen, open it from there, then come back to this page.");
      show(installBtn, canInstall());
      return;
    }
    if (!supported()) return say("This browser doesn't support notifications.");
    if (Notification.permission === "denied") {
      return say("Notifications are blocked for this site. Allow them in the browser's site settings (or iPhone Settings → Notifications → CF Admin), then reload.");
    }
    const reg = await navigator.serviceWorker.ready;
    sub = await reg.pushManager.getSubscription();
    const on = !!sub && Notification.permission === "granted" && saved.has(sub.endpoint);
    document.querySelectorAll<HTMLElement>("[data-endpoint]").forEach((li) => show(li.querySelector("[data-this-device]"), li.dataset.endpoint === sub?.endpoint));
    say(on ? "Notifications are on for this device." : "Notifications are off for this device.");
    show(enable, !on); show(disable, on); show(test, on);
  }

  enable?.addEventListener("click", async () => {
    // Must be the first await after the tap: iOS only allows the prompt inside a user gesture.
    const perm = await Notification.requestPermission();
    if (perm !== "granted") { toast("Notifications weren't allowed.", "warn"); return render(); }
    try {
      const reg = await navigator.serviceWorker.ready;
      const s = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) }));
      const r = await api("/api/push/subscriptions", { ...s.toJSON(), label: deviceLabel() });
      if (r.ok) reloadWith("Notifications are on for this device.");
      else toast(r.message, "error");
    } catch (err) {
      toast(`Couldn't turn on notifications: ${err instanceof Error ? err.message : "error"}`, "error");
    }
  });

  disable?.addEventListener("click", async () => {
    if (!sub) return;
    const li = document.querySelector<HTMLElement>(`[data-endpoint="${CSS.escape(sub.endpoint)}"]`);
    if (li?.dataset.device) await api(`/api/push/subscriptions/${li.dataset.device}`, undefined, "DELETE");
    await sub.unsubscribe().catch(() => false);
    reloadWith("Notifications are off for this device.");
  });

  test?.addEventListener("click", async () => {
    const r = await api<{ sent: number; failed: number; removed: number }>("/api/push/test");
    if (!r.ok) return void toast(r.message, "error");
    toast(r.sent ? `Sent to ${r.sent} device${r.sent === 1 ? "" : "s"}.` : "Nothing was delivered. Try turning notifications off and on again.", r.sent ? "ok" : "warn");
  });

  document.querySelectorAll<HTMLButtonElement>("[data-remove]").forEach((btn) =>
    btn.addEventListener("click", async () => {
      if (!(await confirmDialog("Stop notifications on this device?", "Remove"))) return;
      const li = btn.closest<HTMLElement>("[data-endpoint]");
      const r = await api(`/api/push/subscriptions/${btn.dataset.remove}`, undefined, "DELETE");
      if (!r.ok) return void toast(r.message, "error");
      if (sub && li?.dataset.endpoint === sub.endpoint) await sub.unsubscribe().catch(() => false);
      reloadWith("Device removed.");
    }),
  );

  // Type switches save at once (the whole set).
  const toggles = [...document.querySelectorAll<HTMLInputElement>("[data-pref]")];
  const prefs = JSON.parse(document.querySelector<HTMLElement>("[data-prefs]")?.dataset.prefs ?? "{}") as Record<string, boolean>;
  for (const el of toggles) {
    el.addEventListener("change", async () => {
      const next = { ...prefs, [el.dataset.pref!]: el.checked };
      const r = await api("/api/push/prefs", next);
      if (r.ok) { Object.assign(prefs, next); toast("Saved."); } else { el.checked = !el.checked; toast(r.message, "error"); }
    });
  }

  // "Install app" card fallback text (same as step 1).
  const none = $("[data-install-none]");
  const syncInstall = () => { if (none) none.hidden = canInstall() || isStandalone(); };
  syncInstall();
  addEventListener("cf-installable", () => { syncInstall(); void render(); });
  addEventListener("appinstalled", syncInstall);
  void render();
}
