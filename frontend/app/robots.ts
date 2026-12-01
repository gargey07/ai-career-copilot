import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/brand";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: ["/", "/features", "/faq", "/blog", "/about", "/signup", "/login"],
        disallow: ["/admin", "/admin/", "/api/", "/dashboard", "/profile", "/success"],
      },
    ],
    sitemap: `${SITE_URL}/sitemap.xml`,
  };
}
