import * as React from "react";

/** Title block of an external cabinet page; `photo` turns it into a band. */
export function PortalHeading({
  title,
  lead,
  actions,
  photo,
  photoUrl,
  children,
}: {
  title: React.ReactNode;
  lead?: React.ReactNode;
  actions?: React.ReactNode;
  /** File name in /public/os/bands, without the extension. */
  photo?: string;
  /** A real picture that replaces the stock band. */
  photoUrl?: string | null;
  /** Figures shown on glass at the bottom of the photo. */
  children?: React.ReactNode;
}) {
  return (
    <header
      className={photo ? "portal-head photo" : "portal-head"}
      style={photo ? ({ "--band": photoUrl ? `url(${JSON.stringify(photoUrl)})` : `url(/os/bands/${photo}.webp)` } as React.CSSProperties) : undefined}
    >
      <div className="txt">
        <h1>{title}</h1>
        {lead && <p>{lead}</p>}
      </div>
      {actions && <div className="act">{actions}</div>}
      {children && <div className="glass-row">{children}</div>}
    </header>
  );
}

/** One figure on frosted glass; use inside a photo heading. */
export function GlassStat({ label, value, sub }: { label: string; value: React.ReactNode; sub?: React.ReactNode }) {
  return (
    <div className="glass">
      <span className="k">{label}</span>
      <span className="v">{value}</span>
      {sub && <span className="s">{sub}</span>}
    </div>
  );
}
