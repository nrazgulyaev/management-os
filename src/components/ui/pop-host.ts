/**
 * Where pop-up windows are attached: the shell of the open page, so a window
 * takes the colours of its own system (Management OS, Development OS, a
 * cabinet). Without a shell the document body is used.
 */
export function popHost(): HTMLElement | undefined {
  if (typeof document === "undefined") return undefined;
  return document.querySelector<HTMLElement>("body [data-product]") ?? undefined;
}
