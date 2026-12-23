import { publicPages } from "@/lib/brand-pages";
import type { MetadataRoute } from "next";
export default function sitemap(): MetadataRoute.Sitemap {
  return publicPages.map(path=>({url:"https://quanwen.tw"+path}));
}
