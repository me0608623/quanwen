import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "券問 QuanWen",
    short_name: "券問",
    lang: "zh-TW",
    start_url:
      process.env.NEXT_PUBLIC_CLOSED_BETA === "1" ? "/" : "/unfinished",
    scope: "/",
    display: "standalone",
    theme_color: "#193f2c",
    background_color: "#fcf8ef",
    icons: [192, 512]
      .map((n) => ({
        src: "/paper/quanwen-" + n + ".png",
        sizes: n + "x" + n,
        type: "image/png",
      }))
      .concat([{ src: "/icon.svg", sizes: "any", type: "image/svg+xml" }]),
  };
}
