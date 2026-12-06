import type { MetadataRoute } from "next";

// Only the real production site is indexed. Previews, and the staging site stage.gearfinity.xyz (its
// own Vercel project, deployed as production there, with GF_NOINDEX=1), tell every crawler to stay out.
export default function robots(): MetadataRoute.Robots {
  if (process.env.VERCEL_ENV === "production" && process.env.GF_NOINDEX !== "1") return { rules: { userAgent: "*", allow: "/" } };
  return { rules: { userAgent: "*", disallow: "/" } };
}
