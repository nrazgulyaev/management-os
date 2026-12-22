// Fills every visible control of a form with a plausible value.
export async function autofill(form, tag, { requiredOnly = false } = {}) {
  const handles = await form.locator("input:not([type=hidden]):not([type=submit]):not([type=button]), select, textarea").elementHandles();
  let day = 0;
  for (const el of handles) {
    const m = await el.evaluate((n) => ({ tag: n.tagName, type: n.type, name: n.name, req: n.required, value: n.value, dis: n.disabled || n.readOnly, mode: n.inputMode, ph: n.placeholder, max: n.maxLength, min: n.min,
      options: n.tagName === "SELECT" ? [...n.options].filter((o) => !o.disabled).map((o) => o.value) : [] }));
    if (m.dis || !(await el.isVisible())) continue;
    if (requiredOnly && !m.req) continue;
    const name = m.name || "";
    if (m.tag === "SELECT") {
      if (!m.value) { const v = m.options.find(Boolean); if (v) await el.selectOption(v); }
      continue;
    }
    if (m.type === "checkbox" || m.type === "radio" || m.type === "file") continue;
    const n = ++day;
    const date = `2041-0${1 + (n % 8)}-1${n % 10}`;
    const later = /end|until|to$|checkout|checkOut|expires|due/i.test(name);
    let v;
    if (m.type === "date") v = later ? "2042-12-20" : date;
    else if (m.type === "datetime-local") v = `${later ? "2042-12-20" : date}T10:00`;
    else if (m.type === "time") v = "10:00";
    else if (m.type === "month") v = "2041-03";
    else if (m.type === "number") v = String(Math.max(2, Number(m.min) || 0));
    else if (m.type === "email") v = `pw-${tag}@example.test`.toLowerCase();
    else if (m.type === "url") v = "https://example.test/feed.ics";
    else if (m.type === "tel") v = "+62 812 000 111";
    else if (m.mode === "decimal") v = "100";
    else if (/currency/i.test(name)) v = "USD";
    else if (/country/i.test(name)) v = "ID";
    else if (/phone|whatsapp/i.test(name)) v = "+62 812 000 111";
    else if (/email/i.test(name)) v = `pw-${tag}@example.test`.toLowerCase();
    else if (/url|link/i.test(name)) v = "https://example.test/x";
    else if (/time/i.test(name)) v = "10:00";
    else if (/code|key|slug|sku|number/i.test(name)) v = `pw-${tag}-${n}`.toLowerCase();
    else if (m.value) continue;
    else v = `PW ${tag} ${name}`.slice(0, m.max > 0 ? m.max : 60);
    if (m.value && !m.req && m.type === "number") continue;
    await el.fill(v).catch(() => {});
  }
}
