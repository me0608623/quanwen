import { guideIds } from "@/lib/brand-pages";
import type { MetadataRoute } from "next";
export default function robots(): MetadataRoute.Robots {
  return process.env.NEXT_PUBLIC_CLOSED_BETA === "1"
    ? {
        rules: {
          userAgent: "*",
          allow: [
            "/$",
            "/products/",
            "/experience$",
            ...guideIds.map((id) => "/" + id + "$"),
          ],
          disallow: ["/beta", "/dashboard", "/tasks", "/api/"],
        },
        sitemap: "https://quanwen.tw/sitemap.xml",
      }
    : { rules: { userAgent: "*", disallow: "/" } };
}
