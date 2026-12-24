/** Public link page in the Management OS palette. */
export default function PublicLinkLayout({ children }: { children: React.ReactNode }) {
  return (
    <div data-product="management" className="link-page">
      {children}
    </div>
  );
}
