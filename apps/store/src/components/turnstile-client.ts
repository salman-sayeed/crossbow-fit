// Browser side of Cloudflare Turnstile, shared by checkout and /track.
// Explicit render, "interaction-only" (only shows when Cloudflare needs a click).
// The script loads on the first focus/tap in the form, not on page load.
// No site key = the check is switched off: getToken() resolves "" at once.
// Tokens are single-use: call reset() after every request that used one.

type TurnstileApi = {
  render(el: HTMLElement, opts: Record<string, unknown>): string;
  reset(id: string): void;
};

export interface TurnstileClient {
  /** Token for the next request ("" if the check is off, or it didn't load in time). */
  getToken(ms?: number): Promise<string>;
  reset(): void;
  readonly enabled: boolean;
}

let scriptRequested = false;
const ready: (() => void)[] = [];
const api = () => (window as unknown as { turnstile?: TurnstileApi }).turnstile;

function loadScript(onReady: () => void) {
  if (api()) return onReady();
  ready.push(onReady);
  if (scriptRequested) return;
  scriptRequested = true;
  (window as unknown as Record<string, unknown>).onCbfTurnstile = () => ready.splice(0).forEach((fn) => fn());
  const s = document.createElement("script");
  s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=onCbfTurnstile";
  s.async = true;
  document.head.appendChild(s);
}

/** `form`: the first focus/tap inside it loads Turnstile. `box`: where the widget goes when it must show. */
export function createTurnstile(siteKey: string, form: HTMLElement, box: HTMLElement, action: string): TurnstileClient {
  let widgetId: string | undefined;
  let token = "";
  let waiting: ((t: string) => void)[] = [];
  let requested = false;

  function load() {
    if (requested || !siteKey) return;
    requested = true;
    loadScript(() => {
      widgetId = api()!.render(box, {
        sitekey: siteKey,
        size: "flexible",
        appearance: "interaction-only",
        action,
        callback: (t: string) => {
          token = t;
          waiting.forEach((fn) => fn(t));
          waiting = [];
        },
        "expired-callback": () => (token = ""),
        "error-callback": () => (token = ""),
      });
    });
  }
  for (const ev of ["focusin", "pointerdown"]) form.addEventListener(ev, load, { once: true });

  return {
    enabled: !!siteKey,
    getToken(ms = 20_000) {
      if (!siteKey) return Promise.resolve("");
      if (token) return Promise.resolve(token);
      load();
      return new Promise((resolve) => {
        waiting.push(resolve);
        setTimeout(() => resolve(""), ms);
      });
    },
    reset() {
      token = "";
      if (widgetId !== undefined) api()?.reset(widgetId);
    },
  };
}
