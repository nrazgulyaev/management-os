"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { acceptInvitationAction } from "@/features/team/actions";

export function AcceptForm({ token, email }: { token: string; email: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function submit(formData: FormData) {
    setError(null);
    const password = String(formData.get("password") ?? "");
    const fullName = String(formData.get("fullName") ?? "").trim();
    if (password.length < 8) {
      setError("Password must be at least 8 characters.");
      return;
    }
    if (!fullName) {
      setError("Please tell us your name.");
      return;
    }
    startTransition(async () => {
      const r = await acceptInvitationAction({
        token,
        password,
        fullName,
      });
      if (!r.ok) {
        setError(r.error);
        return;
      }
      router.push(r.redirectUrl);
    });
  }

  return (
    <form action={submit} className="mt-8 space-y-4">
      <div>
        <label htmlFor="invite-email" className="field-label">Email</label>
        <input
          id="invite-email"
          type="email"
          value={email}
          readOnly
          className="input"
        />
      </div>
      <div>
        <label htmlFor="invite-name" className="field-label">Your name</label>
        <input
          type="text"
          id="invite-name"
          name="fullName"
          required
          className="input"
          placeholder="Jane Operator"
        />
      </div>
      <div>
        <label htmlFor="invite-password" className="field-label">Password</label>
        <input
          type="password"
          id="invite-password"
          name="password"
          required
          minLength={8}
          className="input"
          placeholder="At least 8 characters"
        />
      </div>
      {error && (
        <p className="text-sm text-danger" role="alert">
          {error}
        </p>
      )}
      <button
        type="submit"
        disabled={pending}
        className="btn btn-primary w-full min-h-[48px]"
      >
        {pending ? "Activating…" : "Accept invitation"}
      </button>
    </form>
  );
}
