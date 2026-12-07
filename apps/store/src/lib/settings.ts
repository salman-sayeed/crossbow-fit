import { env } from "cloudflare:workers";
import { type NavLink, type PublicSettings, getPublicSettings, getStoreNav } from "@crossbow/core/db/store";

// One settings read per request: the layout and the page share it.
const perRequest = new WeakMap<Request, Promise<PublicSettings>>();

export function requestSettings(request: Request): Promise<PublicSettings> {
  let settings = perRequest.get(request);
  if (!settings) {
    settings = getPublicSettings(env.DB);
    perRequest.set(request, settings);
  }
  return settings;
}

// The header menu (nav_items), also read once per request.
const navPerRequest = new WeakMap<Request, Promise<NavLink[]>>();

export function requestNav(request: Request): Promise<NavLink[]> {
  let nav = navPerRequest.get(request);
  if (!nav) {
    nav = getStoreNav(env.DB);
    navPerRequest.set(request, nav);
  }
  return nav;
}
