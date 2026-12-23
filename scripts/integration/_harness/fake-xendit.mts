// A stateful stand-in for the payment provider, answering the requests our adapter
// makes in the shapes its documentation describes. It is NOT the provider's test
// mode: it proves our logic, not that the provider behaves as documented.
import { randomUUID } from "node:crypto";

type Json = Record<string, any>;
export class FakeXendit {
  key = "xnd_development_fake";
  token = "callback-token-fake";
  invoices = new Map<string, Json>();
  refunds: Json[] = [];
  down = false;
  /** The next refund arrives, but its answer never comes back. */
  loseRefundAnswer = false;
  refundStatus = "PENDING";
  refuseRefund = "";
  calls: Array<{ method: string; path: string }> = [];
  /** Letters asked to be sent (needs RESEND_API_KEY in the test). */
  letters: Json[] = [];

  install() {
    globalThis.fetch = ((u: string, i: RequestInit) => this.handle(String(u), i)) as typeof fetch;
  }
  async handle(url: string, init: RequestInit = {}): Promise<Response> {
    if (url.startsWith("https://api.resend.com/emails")) {
      this.letters.push(JSON.parse(String(init.body)));
      return new Response(JSON.stringify({ id: "mail" }), { status: 200, headers: { "content-type": "application/json" } });
    }
    if (!url.startsWith("https://api.xendit.co")) throw new Error("network is not allowed in this test: " + url);
    const path = new URL(url).pathname;
    const body = init.body ? JSON.parse(String(init.body)) : null;
    this.calls.push({ method: init.method ?? "GET", path });
    if (this.down) throw new TypeError("fetch failed");
    const send = (o: Json, status = 200) => new Response(JSON.stringify(o), { status });
    if ((init.headers as Json).Authorization !== "Basic " + Buffer.from(this.key + ":").toString("base64")) return send({ error_code: "INVALID_API_KEY" }, 401);
    if (path === "/balance") return send({ balance: 0 });
    if (path === "/v2/invoices" && init.method === "POST") {
      const id = randomUUID().replaceAll("-", "").slice(0, 24);
      const inv = { id, external_id: body.external_id, amount: body.amount, currency: body.currency, status: "PENDING", invoice_url: `https://checkout-staging.xendit.co/web/${id}`, expiry_date: new Date(Date.now() + (body.invoice_duration ?? 86400) * 1000).toISOString(), success_redirect_url: body.success_redirect_url };
      this.invoices.set(id, inv);
      return send(inv);
    }
    const expire = /^\/invoices\/([^/]+)\/expire$/.exec(path);
    if (expire) {
      const inv = this.invoices.get(expire[1]);
      if (!inv) return send({ error_code: "INVOICE_NOT_FOUND_ERROR" }, 404);
      inv.status = "EXPIRED";
      return send(inv);
    }
    if (path === "/v3/refunds") {
      if ((init.headers as Json)["api-version"] !== "2024-11-11") return send({ error_code: "API_VALIDATION_ERROR" }, 400);
      if (this.refuseRefund) return send({ error_code: this.refuseRefund, message: "Refund refused" }, 400);
      if (this.refunds.some((r) => r.reference_id === body.reference_id)) return send({ error_code: "DUPLICATE_ERROR" }, 409);
      const r = { id: "rfd-" + randomUUID(), ...body, currency: "IDR", status: this.refundStatus };
      this.refunds.push(r);
      if (this.loseRefundAnswer) {
        this.loseRefundAnswer = false;
        throw new TypeError("fetch failed");
      }
      return send(r);
    }
    return send({ error_code: "NOT_FOUND" }, 404);
  }

  /** What the provider posts when the guest paid. */
  paid(invoiceId: string, over: Json = {}): Json {
    const i = this.invoices.get(invoiceId)!;
    i.status = "PAID";
    return { id: i.id, external_id: i.external_id, status: "PAID", amount: i.amount, paid_amount: i.amount, currency: i.currency, payment_id: "qrpy_" + i.id, payment_method: "QR_CODE", payment_channel: "QRIS", paid_at: new Date().toISOString(), ...over };
  }
  refundEvent(reference: string, event = "refund.succeeded", over: Json = {}): Json {
    const r = this.refunds.find((x) => x.reference_id === reference)!;
    return { event, business_id: "b", created: new Date().toISOString(), data: { refund_id: r.id, reference_id: reference, payment_id: r.payment_id, status: event.endsWith("succeeded") ? "SUCCEEDED" : "FAILED", amount: r.amount, currency: r.currency, failure_code: null, ...over } };
  }
}
