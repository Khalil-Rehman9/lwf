import type { Config } from "tailwindcss";
const v = (n: string) => `var(--${n})`;
const rc = (n: string) => `var(--rc-${n})`;
/** Colors are CSS variables. `rc-*` maps tokens.css (Reconnect design); the short legacy names map onto the same tokens in globals.css. */
export default {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        rc: {
          canvas: rc("canvas"), surface: rc("surface"), subtle: rc("subtle"), "row-hover": rc("row-hover"), tile: rc("tile"), "tile-hover": rc("tile-hover"),
          border: rc("border"), "border-soft": rc("border-soft"), "border-strong": rc("border-strong"), track: rc("track"),
          text: rc("text"), "text-2": rc("text-2"), muted: rc("text-muted"), faint: rc("text-faint"),
          ink: rc("ink"), "ink-hover": rc("ink-hover"), "on-ink": rc("on-ink"), link: rc("link"),
          dark: rc("dark"), "dark-2": rc("dark-2"), "dark-border": rc("dark-border"), "dark-text": rc("dark-text"), "dark-muted": rc("dark-muted"),
          success: rc("success"), "success-text": rc("success-text"), "success-tint": rc("success-tint"), live: rc("live"),
          warning: rc("warning"), "warning-text": rc("warning-text"), "warning-strong": rc("warning-strong"), "warning-tint": rc("warning-tint"),
          danger: rc("danger"), "danger-text": rc("danger-text"), "danger-strong": rc("danger-strong"), "danger-tint": rc("danger-tint"),
          info: rc("info"), "info-text": rc("info-text"), "info-tint": rc("info-tint"), "neutral-tint": rc("neutral-tint"),
        },
        brand: v("brand"), "brand-d": v("brand-d"), canvas: v("canvas"), card: v("surface"), "card-muted": v("soft"), soft2: v("soft2"),
        border: v("line"), field: v("field"), fg: v("text"), "fg-secondary": v("text2"), muted: v("muted"), ink: v("ink"), "on-ink": v("on-ink"),
        hover: v("hover"), link: v("link"), "dis-bg": v("dis-bg"), "dis-fg": v("dis-fg"),
        "br-bg": v("br-bg"), "br-fg": v("br-fg"), "ok-bg": v("ok-bg"), "ok-fg": v("ok-fg"), "warn-bg": v("warn-bg"), "warn-fg": v("warn-fg"),
        "err-bg": v("err-bg"), "err-fg": v("err-fg"), "info-bg": v("info-bg"), "info-fg": v("info-fg"), "idle-bg": v("idle-bg"), "idle-fg": v("idle-fg"),
        "c-open-bg": v("c-open-bg"), "c-open-bd": v("c-open-bd"), "c-open-fg": v("c-open-fg"), "c-book-bg": v("c-book-bg"), "c-conf-bg": v("c-conf-bg"), "c-blk-bg": v("c-blk-bg"),
      },
      borderRadius: {
        card: rc("r-card"), panel: rc("r-panel"), field: rc("r-control"),
        "rc-tile": rc("r-tile"), "rc-control": rc("r-control"), "rc-card": rc("r-card"), "rc-panel": rc("r-panel"), "rc-drawer": rc("r-drawer"),
      },
      boxShadow: { card: v("shadow"), lift: v("lift"), primary: v("primary-sh"), "rc-hover": rc("shadow-hover"), "rc-pop": rc("shadow-pop"), "rc-drawer": rc("shadow-drawer") },
      fontFamily: {
        sans: ["var(--font-geist-sans)", "Geist", "Inter", "system-ui", "sans-serif"],
        mono: ["var(--font-geist-mono)", "Geist Mono", "ui-monospace", "monospace"],
        logo: ["var(--font-roboto)", "Roboto", "system-ui", "sans-serif"],
      },
      width: { "rc-sidebar": rc("sidebar"), "rc-sidebar-collapsed": rc("sidebar-collapsed"), "rc-second-menu": rc("second-menu") },
      transitionDuration: { press: rc("dur-press"), hover: rc("dur-hover"), arrive: rc("dur-arrive"), row: rc("dur-row"), sheet: rc("dur-sheet") },
      transitionTimingFunction: { enter: rc("ease-enter"), exit: rc("ease-exit"), standard: rc("ease-standard"), inout: rc("ease-inout") },
    },
  },
  plugins: [],
} satisfies Config;
