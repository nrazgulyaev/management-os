"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";

/** Text to copy: one line or a block, with a button beside it. */
export function CopyLine({ value, label, block = false }: { value: string; label: string; block?: boolean }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* The browser refused; the text can still be selected by hand. */
    }
  };
  return (
    <div className="copy-line" data-block={block || undefined}>
      {block ? (
        <textarea readOnly aria-label={label} value={value} rows={value.split("\n").length} onFocus={(e) => e.currentTarget.select()} />
      ) : (
        <input readOnly aria-label={label} value={value} onFocus={(e) => e.currentTarget.select()} />
      )}
      <Button type="button" variant="secondary" onClick={copy}>
        {copied ? <Check width={16} height={16} aria-hidden /> : <Copy width={16} height={16} aria-hidden />}
        {copied ? "Copied" : "Copy"}
      </Button>
    </div>
  );
}
