/** Public link page in the Development OS palette. */
export default function PublicLinkLayout({ children }: { children: React.ReactNode }) {
  return (
    <div data-product="development" className="link-page">
      {children}
    </div>
  );
}
