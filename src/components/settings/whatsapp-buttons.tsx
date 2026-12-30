"use client";

import { ActButton, FormButton, Row } from "@/components/finance/finance-form";
import { disconnectWhatsappCredentialsAction, saveWhatsappCredentialsAction, sendWhatsappTestMessageAction } from "@/lib/development/server/whatsapp-credential-form-actions";

export function ConnectWhatsapp({ connected }: { connected: boolean }) {
  return (
    <FormButton
      label={connected ? "Change the details" : "Connect the number"}
      className={connected ? "btn btn-ghost" : "btn btn-primary"}
      title={connected ? "New details from Twilio" : "Connect WhatsApp"}
      description="All three are in your Twilio account, on the page Account Info."
      submit="Save"
      initial={{ sid: "", token: "", phone: "", notes: "" }}
      save={async (v) => {
        const from = v.phone.trim();
        const r = await saveWhatsappCredentialsAction({
          twilioAccountSid: v.sid.trim(),
          twilioAuthToken: v.token.trim(),
          whatsappFromNumber: from.startsWith("whatsapp:") ? from : `whatsapp:${from.replace(/[\s()-]/g, "")}`,
          notes: v.notes.trim(),
        });
        return r.ok ? { ok: true } : r;
      }}
    >
      {(v, set) => (
        <>
          <Row label="Account SID" hint="Starts with AC" wide>
            <input required autoComplete="off" value={v.sid} onChange={(e) => set({ sid: e.target.value })} />
          </Row>
          <Row label="Auth token" hint="We keep it encrypted and never show it again" wide>
            <input required type="password" autoComplete="off" value={v.token} onChange={(e) => set({ token: e.target.value })} />
          </Row>
          <Row label="WhatsApp number" wide>
            <input required type="tel" value={v.phone} onChange={(e) => set({ phone: e.target.value })} placeholder="+62 812 0000 0000" />
          </Row>
          <Row label="Note" wide>
            <input value={v.notes} onChange={(e) => set({ notes: e.target.value })} />
          </Row>
        </>
      )}
    </FormButton>
  );
}

export function TryWhatsapp() {
  return (
    <FormButton
      label="Send a test"
      title="Test message"
      description="A new Twilio account first has to be joined from this phone, as Twilio explains."
      submit="Send"
      size="sm"
      initial={{ to: "", text: "Hello from Arconique. This is a test." }}
      save={async (v) => {
        const to = v.to.trim();
        const r = await sendWhatsappTestMessageAction({ toPhoneNumber: to.startsWith("whatsapp:") ? to : `whatsapp:${to.replace(/[\s()-]/g, "")}`, message: v.text.trim() });
        return r.ok ? { ok: true } : { ok: false, error: r.error };
      }}
    >
      {(v, set) => (
        <>
          <Row label="To which number" wide>
            <input required type="tel" value={v.to} onChange={(e) => set({ to: e.target.value })} placeholder="+62 812 0000 0000" />
          </Row>
          <Row label="Message" wide>
            <textarea required rows={3} value={v.text} onChange={(e) => set({ text: e.target.value })} />
          </Row>
        </>
      )}
    </FormButton>
  );
}

export function DisconnectWhatsapp() {
  return (
    <ActButton
      label="Disconnect"
      className="btn btn-ghost"
      sure="Disconnect WhatsApp? Messages to guests and from them stop going through this number."
      act={async () => {
        const r = await disconnectWhatsappCredentialsAction();
        return r.ok ? { ok: true } : { ok: false, error: r.error };
      }}
    />
  );
}
