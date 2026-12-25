/** Says where the lines come from, so nobody takes them for a colleague's note. */
export function GuestTip({ lines }: { lines: string[] | undefined }) {
  if (!lines?.length) return null;
  return (
    <div className="guest-tip">
      {lines.map((line) => (
        <p key={line}>{line}</p>
      ))}
      <small>Put together automatically from past stays and the booking</small>
    </div>
  );
}
