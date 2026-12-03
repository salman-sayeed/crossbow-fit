import { env } from "cloudflare:workers";
import { type PublicSettings, getPublicSettings } from "@crossbow/core/db/store";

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
