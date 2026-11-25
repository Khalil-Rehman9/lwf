/** Reconnect logo pieces. The 3-bar mark animates on load and hover (classes in globals.css). */
export function MarkBars({ size = 19, animate = false, fill = "#FFFFFF" }: { size?: number; animate?: boolean; fill?: string }) {
  const h = Math.round((size * 24) / 30);
  return (
    <svg viewBox="0 0 30 24" width={size} height={h} aria-hidden="true">
      <g fill={fill}>
        <rect className={animate ? "lb1" : undefined} x="0" y="0" width="17" height="6" />
        <rect className={animate ? "lb2" : undefined} x="0" y="9" width="30" height="6" />
        <rect className={animate ? "lb3" : undefined} x="13" y="18" width="17" height="6" />
      </g>
    </svg>
  );
}

export function MarkTile({ size = 36, animate = false }: { size?: number; animate?: boolean }) {
  return (
    <span className="flex flex-none items-center justify-center rounded-[10px] bg-rc-ink" style={{ width: size, height: size }}>
      <MarkBars size={Math.round(size * 0.53)} animate={animate} />
    </span>
  );
}

/** Sidebar lockup: tile + "Reconnect" (Roboto 700 19px, "connect" muted) + "by ReStructure AI". */
export function Lockup() {
  return (
    <span className="flex items-center gap-2.5">
      <MarkTile animate />
      <span className="lw flex flex-col gap-[3px] font-logo leading-none">
        <span className="text-[19px] font-bold tracking-[-0.02em] text-[#111111]">Re<span className="text-[#55544F]">connect</span></span>
        <span className="text-xs font-normal text-[#6E6D69]">by ReStructure AI</span>
      </span>
    </span>
  );
}
