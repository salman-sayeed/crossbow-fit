// schema.org Organization for /about and /contact JSON-LD. Server-only.
import type { PublicSettings } from "@crossbow/core/db/store";

export function organizationLd(settings: PublicSettings, site: URL) {
  const { contact, socials } = settings;
  const sameAs = [socials.facebook, socials.instagram, socials.tiktok].filter(Boolean);
  return {
    "@type": "Organization",
    "@id": new URL("/#organization", site).href,
    name: "Crossbow Fit",
    url: site.href,
    logo: new URL("/brand/badge-square-480.webp", site).href,
    address: { "@type": "PostalAddress", addressLocality: "Dhaka", addressCountry: "BD", ...(contact.address && { streetAddress: contact.address }) },
    ...(sameAs.length && { sameAs }),
    ...((contact.phone || contact.email) && {
      contactPoint: {
        "@type": "ContactPoint",
        contactType: "customer service",
        areaServed: "BD",
        ...(contact.phone && { telephone: contact.phone.replace(/[^\d+]/g, "") }),
        ...(contact.email && { email: contact.email }),
      },
    }),
  };
}
