// Combined phone risk from our own orders + courier history. A suggestion only: it never blocks an order.
import type { CourierPhoneStats } from "./steadfast.ts";

import type { RiskLevel } from "../constants.ts";
export type { RiskLevel };

export interface OwnPhoneHistory {
  total: number;
  delivered: number;
  returned: number;
  cancelled: number;
  unreachable: number;
  blocked: boolean;
}

export type CourierPhoneResult = { ok: true; stats: CourierPhoneStats } | { ok: false; reason: string };

export interface PhoneCheckResults {
  own: OwnPhoneHistory;
  couriers: Partial<Record<string, CourierPhoneResult>>;
}

export interface PhoneRisk {
  level: RiskLevel;
  /** Delivered ÷ finished parcels (ours: delivered + returned; couriers: delivered + cancelled), null with no history. */
  deliveredPct: number | null;
  delivered: number;
  finished: number;
  fraudReports: number;
  blocked: boolean;
  /** Red: suggest asking for the delivery charge in advance. */
  suggestAdvance: boolean;
}

export function combineRisk({ own, couriers }: PhoneCheckResults): PhoneRisk {
  const list = Object.values(couriers).filter((c): c is CourierPhoneResult => !!c);
  const ok = list.filter((c): c is Extract<CourierPhoneResult, { ok: true }> => c.ok);
  const delivered = own.delivered + ok.reduce((n, c) => n + c.stats.delivered, 0);
  const finished = own.delivered + own.returned + ok.reduce((n, c) => n + c.stats.delivered + c.stats.cancelled, 0);
  const fraudReports = ok.reduce((n, c) => n + c.stats.fraudReports, 0);
  const deliveredPct = finished > 0 ? Math.round((delivered / finished) * 100) : null;

  let level: RiskLevel;
  if (own.blocked || fraudReports > 0) level = "red";
  else if (list.length > 0 && ok.length === 0) level = "unavailable";
  else if (deliveredPct === null) level = "new";
  else level = deliveredPct >= 80 ? "green" : deliveredPct >= 50 ? "yellow" : "red";

  return { level, deliveredPct, delivered, finished, fraudReports, blocked: own.blocked, suggestAdvance: level === "red" };
}
