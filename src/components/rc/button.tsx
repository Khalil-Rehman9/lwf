import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";

export type ButtonVariant = "primary" | "secondary" | "danger" | "danger-solid" | "ghost";
export type ButtonSize = "sm" | "md";
const base = "inline-flex select-none items-center justify-center gap-1.5 whitespace-nowrap rounded-rc-control text-[13px] font-medium no-underline transition-[background-color,color,box-shadow,transform] duration-hover ease-standard active:scale-[.97] hover:no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rc-ink focus-visible:ring-offset-2 disabled:pointer-events-none disabled:border disabled:border-rc-border disabled:bg-rc-subtle disabled:text-rc-faint aria-disabled:pointer-events-none aria-disabled:border aria-disabled:border-rc-border aria-disabled:bg-rc-subtle aria-disabled:text-rc-faint [&_svg]:size-3.5 [&_svg]:shrink-0";
const variants: Record<ButtonVariant, string> = {
  primary: "bg-rc-ink text-rc-on-ink hover:bg-rc-ink-hover hover:text-rc-on-ink",
  secondary: "border border-rc-border bg-rc-surface text-rc-text hover:bg-rc-canvas hover:text-rc-text",
  danger: "border border-rc-border bg-rc-surface text-rc-danger-text hover:bg-rc-danger-tint hover:text-rc-danger-text",
  "danger-solid": "bg-rc-danger-text font-semibold text-white hover:bg-rc-danger-strong hover:text-white",
  ghost: "text-rc-text-2 hover:bg-[rgba(17,17,17,.045)] hover:text-rc-text",
};
const sizes: Record<ButtonSize, string> = { sm: "h-[30px] px-2.5 max-md:min-h-11 max-md:min-w-11", md: "h-9 px-3.5 max-md:min-h-11 max-md:min-w-11" };
/** Class string for any element that should look like a button (links, form submit buttons, labels). */
export const buttonClass = (variant: ButtonVariant = "secondary", size: ButtonSize = "md", extra = "") => `${base} ${variants[variant]} ${sizes[size]} ${extra}`.trim();

type Common = { variant?: ButtonVariant; size?: ButtonSize; icon?: ReactNode; iconRight?: ReactNode };
export function Button({ variant, size, icon, iconRight, className = "", children, type = "button", ...rest }: Common & ComponentProps<"button">) {
  return <button type={type} className={buttonClass(variant, size, className)} {...rest}>{icon}{children}{iconRight}</button>;
}
export function ButtonLink({ variant, size, icon, iconRight, className = "", children, disabled, ...rest }: Common & ComponentProps<typeof Link> & { disabled?: boolean }) {
  if (disabled) return <span aria-disabled="true" className={buttonClass(variant, size, className)}>{icon}{children}{iconRight}</span>;
  return <Link className={buttonClass(variant, size, className)} {...rest}>{icon}{children}{iconRight}</Link>;
}
/** Square icon-only button; `label` is required for screen readers. */
export function IconButton({ label, size = "md", className = "", children, type = "button", ...rest }: { label: string; size?: ButtonSize } & ComponentProps<"button">) {
  const box = size === "sm" ? "size-[30px]" : "size-9";
  return <button type={type} aria-label={label} title={label} className={buttonClass("secondary", size, `${box} !px-0 ${className}`)} {...rest}>{children}</button>;
}
/** Segmented control (Source / Script filters): a group of links or buttons; the selected one sits on white. */
export function Segmented({ label, children }: { label: string; children: ReactNode }) {
  return <div role="group" aria-label={label} className="inline-flex rounded-rc-control border border-rc-border bg-rc-canvas p-[3px]">{children}</div>;
}
export const segmentClass = (selected: boolean) =>
  `inline-flex h-7 items-center max-md:min-h-11 rounded-[6px] px-3 text-[13px] font-medium no-underline transition-colors duration-hover hover:no-underline ${selected ? "bg-rc-surface text-rc-text shadow-[0_0_0_1px_var(--rc-border)]" : "text-rc-text-2 hover:text-rc-text"}`;
