// The 64 districts of Bangladesh and the delivery-zone rule.
// Plain data and functions (no zod), so the checkout island can import it to
// show the delivery charge. The server runs the same rule and never trusts the
// zone the browser sends.

import type { DeliveryZone } from "../constants.ts";

/** All 64 districts, English names (current official spellings), A–Z. */
export const DISTRICTS = [
  "Bagerhat",
  "Bandarban",
  "Barguna",
  "Barishal",
  "Bhola",
  "Bogura",
  "Brahmanbaria",
  "Chandpur",
  "Chapai Nawabganj",
  "Chattogram",
  "Chuadanga",
  "Cox's Bazar",
  "Cumilla",
  "Dhaka",
  "Dinajpur",
  "Faridpur",
  "Feni",
  "Gaibandha",
  "Gazipur",
  "Gopalganj",
  "Habiganj",
  "Jamalpur",
  "Jashore",
  "Jhalokathi",
  "Jhenaidah",
  "Joypurhat",
  "Khagrachhari",
  "Khulna",
  "Kishoreganj",
  "Kurigram",
  "Kushtia",
  "Lakshmipur",
  "Lalmonirhat",
  "Madaripur",
  "Magura",
  "Manikganj",
  "Meherpur",
  "Moulvibazar",
  "Munshiganj",
  "Mymensingh",
  "Naogaon",
  "Narail",
  "Narayanganj",
  "Narsingdi",
  "Natore",
  "Netrokona",
  "Nilphamari",
  "Noakhali",
  "Pabna",
  "Panchagarh",
  "Patuakhali",
  "Pirojpur",
  "Rajbari",
  "Rajshahi",
  "Rangamati",
  "Rangpur",
  "Satkhira",
  "Shariatpur",
  "Sherpur",
  "Sirajganj",
  "Sunamganj",
  "Sylhet",
  "Tangail",
  "Thakurgaon",
] as const;
export type District = (typeof DISTRICTS)[number];

/** For the district <select>: Dhaka pinned first, then all 64 A–Z (Dhaka appears again in its place). */
export const DISTRICT_OPTIONS: readonly District[] = ["Dhaka", ...DISTRICTS];

/** Districts outside Dhaka district that are still charged the Dhaka sub-area rate. */
export const SUBURB_DISTRICTS: readonly District[] = ["Gazipur", "Narayanganj"];

/** The zones a customer in Dhaka district can pick between (city or outside the city). */
export const DHAKA_ZONES = ["inside_dhaka", "dhaka_suburb"] as const satisfies readonly DeliveryZone[];

export function isDistrict(value: string): value is District {
  return (DISTRICTS as readonly string[]).includes(value);
}

/**
 * The delivery zone for an address:
 * - Dhaka: what the customer picked, "Dhaka city" (inside_dhaka) or "Outside the city" (dhaka_suburb).
 *   Anything else returns null: the customer must choose.
 * - Gazipur, Narayanganj: dhaka_suburb
 * - every other district: outside_dhaka (whatever the browser sent)
 */
export function deliveryZoneFor(district: District, dhakaChoice?: string | null): DeliveryZone | null {
  if (district === "Dhaka") {
    return (DHAKA_ZONES as readonly string[]).includes(dhakaChoice ?? "") ? (dhakaChoice as DeliveryZone) : null;
  }
  return SUBURB_DISTRICTS.includes(district) ? "dhaka_suburb" : "outside_dhaka";
}
