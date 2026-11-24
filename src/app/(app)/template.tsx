/** Remounts on every navigation so the page-rise animation plays for each page. */
export default function Template({ children }: { children: React.ReactNode }) {
  return <div className="page-rise">{children}</div>;
}
