// fontkit ships no types; pdf-lib only needs the module object for registerFontkit.
declare module "fontkit" {
  export function create(data: Uint8Array): unknown;
}
