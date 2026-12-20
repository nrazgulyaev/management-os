function redirect(url) {
  const e = new Error("NEXT_REDIRECT");
  e.digest = `NEXT_REDIRECT;replace;${url};307;`;
  throw e;
}
function notFound() {
  const e = new Error("NEXT_NOT_FOUND");
  e.digest = "NEXT_HTTP_ERROR_FALLBACK;404";
  throw e;
}
module.exports = { redirect, permanentRedirect: redirect, notFound };
