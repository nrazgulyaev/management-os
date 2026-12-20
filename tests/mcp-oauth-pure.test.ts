/**
 * MCP connector OAuth 2.1 — pure helpers: redirect-URI policy, PKCE S256,
 * discovery metadata, and the static wiring guarantees (consent takes org
 * from the session, /.well-known passes middleware).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  authorizationServerMetadata,
  isAllowedRedirectUri,
  isValidCodeChallenge,
  protectedResourceMetadata,
  verifyPkceS256,
} from "../src/lib/mcp/oauth-pure";

test("redirect URIs: https anywhere, http only on loopback, no fragments/credentials", () => {
  assert.equal(isAllowedRedirectUri("https://claude.ai/api/mcp/auth_callback"), true);
  assert.equal(isAllowedRedirectUri("http://localhost:6274/callback"), true);
  assert.equal(isAllowedRedirectUri("http://127.0.0.1:33418/cb"), true);
  assert.equal(isAllowedRedirectUri("http://evil.example/cb"), false);
  assert.equal(isAllowedRedirectUri("https://claude.ai/cb#frag"), false);
  assert.equal(isAllowedRedirectUri("https://user:pw@claude.ai/cb"), false);
  assert.equal(isAllowedRedirectUri("javascript:alert(1)"), false);
  assert.equal(isAllowedRedirectUri(42), false);
});

test("PKCE S256 verifies only the matching verifier", () => {
  const verifier = "a".repeat(43) + "-._~XYZ";
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  assert.equal(isValidCodeChallenge(challenge), true);
  assert.equal(verifyPkceS256(verifier, challenge), true);
  assert.equal(verifyPkceS256(verifier + "x", challenge), false);
  assert.equal(verifyPkceS256("short", challenge), false);
  assert.equal(isValidCodeChallenge("plain-text"), false);
});

test("discovery metadata points at this origin and only S256/public clients", () => {
  const as = authorizationServerMetadata("https://app.arconique.com");
  assert.equal(as.issuer, "https://app.arconique.com");
  assert.equal(as.authorization_endpoint, "https://app.arconique.com/auth/claude-connect");
  assert.deepEqual(as.code_challenge_methods_supported, ["S256"]);
  assert.deepEqual(as.token_endpoint_auth_methods_supported, ["none"]);
  const pr = protectedResourceMetadata("https://app.arconique.com");
  assert.equal(pr.resource, "https://app.arconique.com/api/mcp");
  assert.deepEqual(pr.authorization_servers, ["https://app.arconique.com"]);
});

test("consent action takes org + user from the session, never the form", () => {
  const src = readFileSync("src/app/(auth)/auth/claude-connect/actions.ts", "utf8");
  assert.match(src, /organizationId: appUser\.organizationId/);
  assert.doesNotMatch(src, /formData\.get\("organization/i);
  assert.match(src, /hasPermission\(ctx, "integrations\.write"\)/);
});

test("middleware lets /.well-known through like /api", () => {
  const src = readFileSync("src/middleware.ts", "utf8");
  assert.match(src, /pathname\.startsWith\("\/\.well-known\/"\)/);
});
