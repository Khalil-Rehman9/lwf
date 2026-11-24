import type { Config } from "tailwindcss";
const v = (n: string) => `var(--${n})`;
/** Every colour is a CSS variable (see globals.css) so light, dark and prefers-color-scheme share one set of classes. */
export default {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        brand: v("brand"), "brand-d": v("brand-d"), canvas: v("canvas"), card: v("surface"), "card-muted": v("soft"), soft2: v("soft2"),
        border: v("line"), field: v("field"), fg: v("text"), "fg-secondary": v("text2"), muted: v("muted"), ink: v("ink"), "on-ink": v("on-ink"),
        hover: v("hover"), link: v("link"), "dis-bg": v("dis-bg"), "dis-fg": v("dis-fg"),
        "br-bg": v("br-bg"), "br-fg": v("br-fg"), "ok-bg": v("ok-bg"), "ok-fg": v("ok-fg"), "warn-bg": v("warn-bg"), "warn-fg": v("warn-fg"),
        "err-bg": v("err-bg"), "err-fg": v("err-fg"), "info-bg": v("info-bg"), "info-fg": v("info-fg"), "idle-bg": v("idle-bg"), "idle-fg": v("idle-fg"),
        "c-open-bg": v("c-open-bg"), "c-open-bd": v("c-open-bd"), "c-open-fg": v("c-open-fg"), "c-book-bg": v("c-book-bg"), "c-conf-bg": v("c-conf-bg"), "c-blk-bg": v("c-blk-bg"),
      },
      borderRadius: { card: "22px", panel: "18px", field: "14px" },
      boxShadow: { card: v("shadow"), lift: v("lift"), primary: v("primary-sh") },
      fontFamily: {
        sans: ["Inter", "system-ui", "-apple-system", "Segoe UI", "sans-serif"],
        mono: ["JetBrains Mono", "ui-monospace", "monospace"],
      },
    },
  },
  plugins: [],
} satisfies Config;
