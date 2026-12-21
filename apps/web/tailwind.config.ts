import type { Config } from "tailwindcss";

const config: Config = {
  darkMode: ["class"],
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/features/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        paper: {
          // Action colours keep their meaning across different paper backgrounds.
          create: { DEFAULT: "#d5220c", hover: "#ac1a09" },
          review: { DEFAULT: "#164aa5", hover: "#103579", light: "#edf3ff" },
          resume: { DEFAULT: "#00654e", hover: "#004b3b", light: "#e6f5ed" },
          match: { DEFAULT: "#6a3896", hover: "#522679" },
          reward: { DEFAULT: "#874800", light: "#fff1ce" },
          // Section colours fall back to the original sage for shared controls.
          accent: "rgb(var(--paper-accent, 65 89 52) / <alpha-value>)",
          deep: "rgb(var(--paper-deep, 38 58 29) / <alpha-value>)",
          tint: "rgb(var(--paper-tint, 240 243 232) / <alpha-value>)",
          foil: "rgb(var(--paper-foil, 225 232 207) / <alpha-value>)",
          canvas: "#fdfaf6", ink: "#291c14", muted: "#695b50", line: "#dacfc2", edge: "#ad9c8d",
          brown: "#482914", clay: "#854426", peach: "#fae6d6", sand: "#f3ece3",
          forest: "#263a1d", sage: "#415934", leaf: "#e1e8cf", mist: "#f0f3e8",
        },
        // shadcn / app 既有語意色（app navbar、dashboard、globals @apply 依賴，勿刪）
        primary: { DEFAULT: "#2563eb", foreground: "#ffffff" },
        secondary: { DEFAULT: "#f1f5f9", foreground: "#0f172a" },
        destructive: { DEFAULT: "#dc2626", foreground: "#ffffff" },
        muted: { DEFAULT: "#f8fafc", foreground: "#64748b" },
        accent: { DEFAULT: "#f1f5f9", foreground: "#0f172a" },
        border: "#e2e8f0",
        input: "#e2e8f0",
        ring: "#2563eb",
        background: "#ffffff",
        foreground: "#0f172a",
        // QuanWen 行銷頁設計 token（對應 globals.css 的 --q-*）
        q: {
          canvas: "var(--q-canvas)",
          coral: "var(--q-primary)",
          ink: "var(--q-ink)",
          dark: "var(--q-surface-dark)",
          card: "var(--q-surface-card)",
          soft: "var(--q-surface-soft)",
        },
      },
      borderRadius: {
        lg: "0.5rem",
        md: "calc(0.5rem - 2px)",
        sm: "calc(0.5rem - 4px)",
      },
      fontFamily: {
        serif: ["var(--font-serif-latin)", "var(--font-serif-cjk)", "serif"],
        sans: [
          "var(--font-sans-latin)",
          "var(--font-sans-cjk)",
          "-apple-system",
          "PingFang TC",
          "Microsoft JhengHei",
          "sans-serif",
        ],
      },
    },
  },
  plugins: [require("tailwindcss-animate")],
};

export default config;
