// Single source of truth for the product's public name — see docs/brand.md.
// Never hardcode the brand name in components; import BRAND_NAME instead so a
// future rename is a one-line change.
export const BRAND_NAME = "AI Career Copilot";
export const BRAND_TAGLINE = "Wake up to tailored jobs every morning.";
export const POWERED_BY_NAME = "dctwu.com";
export const POWERED_BY_URL = "https://dctwu.com";
export const CONTACT_EMAIL = "gargey@dctwu.com";
export const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || "https://ai-career-copilot.gargeypatel123.workers.dev";
