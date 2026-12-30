import Link from "next/link";
import { FigureStrip, VillaThumb, WorkCard, WorkEmpty } from "@/components/dashboard/work-page";
import { PageButton } from "@/components/villa-guides/guide-forms";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { resolveByKey, resolveListWithFallback, type ScopedRow } from "@/features/villa-guides/resolve-pure";
import { listEmergencyContactsAdmin, listGuideSectionsAdmin, listNeighborhoodAdmin, listWifiAdmin } from "@/features/villa-guides/services";
import { GuideHead, HOME, loadGuidePlaces } from "./_parts";

export const metadata = { title: "Villa guides" };
export const dynamic = "force-dynamic";

const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
const list = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}` : xs[0]);

export default async function VillaGuidesPage() {
  const [{ villas, places, canWrite }, sections, wifi, contacts, nearby] = await Promise.all([loadGuidePlaces(), listGuideSectionsAdmin(), listWifiAdmin(), listEmergencyContactsAdmin(), listNeighborhoodAdmin()]);
  const photos = await getVillaHeroUrls(villas.map((v) => v.id)).catch((): Record<string, string> => ({}));

  // The same choice the guest's cabinet makes: the villa's own first, then the complex.
  const rows = villas.map((v) => {
    const mine = <T extends ScopedRow>(all: T[]) => all.filter((r) => r.villaId === v.id || (!r.villaId && r.projectId === v.projectId));
    const pages = resolveByKey(mine(sections));
    const has = (key: string) => pages.some((p) => p.sectionKey === key);
    const parts = [
      { word: "how to arrive", label: "Arrival", ok: has("check_in"), href: `${HOME}/sections` },
      { word: "house rules", label: "House rules", ok: has("house_rules"), href: `${HOME}/sections` },
      { word: "Wi-Fi", label: "Wi-Fi", ok: resolveListWithFallback(mine(wifi)).length > 0, href: `${HOME}/wifi` },
      { word: "contacts", label: "Contacts", ok: resolveListWithFallback(mine(contacts)).length > 0, href: `${HOME}/emergency-contacts` },
      { word: "places nearby", label: "Places nearby", ok: resolveListWithFallback(mine(nearby)).length > 0, href: `${HOME}/neighborhood` },
    ];
    return { v, parts, pages: pages.length, missing: parts.filter((p) => !p.ok) };
  });
  const full = rows.filter((r) => r.missing.length === 0).length;
  const live = <T extends { status: string }>(all: T[]) => all.filter((r) => r.status === "active").length;
  const gaps = rows[0]?.parts.map((p, i) => ({ word: p.word, n: rows.filter((r) => !r.parts[i]!.ok).length })).sort((a, b) => b.n - a.n) ?? [];

  return (
    <div className="work">
      <GuideHead on="" title="Villa guides" lead="What guests read in their cabinet: how to arrive, the rules, Wi-Fi, who to call and where to eat." actions={canWrite && villas.length > 0 && <PageButton places={places} />} />
      {villas.length === 0 ? (
        <WorkEmpty photo="villa-courtyard" title="Add a villa first" actions={<Link href="/dashboard/villas" className="btn btn-primary">Open villas</Link>}>
          Then write its guide here once, and every guest gets it with their booking.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{ label: "Villas with a complete guide", value: `${full} of ${rows.length}`, share: full / rows.length, sub: gaps[0]?.n ? `${many(gaps[0].n, "villa has", "villas have")} no ${gaps[0].word}` : "Guests have everything they need" }}
            rest={[
              { label: "Pages", value: String(live(sections)), sub: "of text" },
              { label: "Wi-Fi", value: String(live(wifi)), sub: live(wifi) === 1 ? "network" : "networks" },
              { label: "Contacts", value: String(live(contacts)), sub: "to call for help" },
              { label: "Places nearby", value: String(live(nearby)), sub: "we recommend" },
            ]}
          />
          <WorkCard title="What each villa's guest can read" count={rows.length}>
            <ul className="stays guides">
              {[...rows].sort((a, b) => b.missing.length - a.missing.length).map(({ v, parts, pages, missing }) => (
                <li key={v.id}>
                  <VillaThumb url={photos[v.id]} code={v.unitCode} />
                  <div className="who">
                    <Link href={`/dashboard/villas/${v.id}`}>{v.name ?? v.unitCode}</Link>
                    <small>{[v.name && v.unitCode, v.projectName, many(pages, "page")].filter(Boolean).join(", ")}</small>
                  </div>
                  <ul className="chips">
                    {parts.map((p) => (
                      <li key={p.label} data-off={!p.ok || undefined}>
                        <Link href={p.href}>{p.label}</Link>
                      </li>
                    ))}
                  </ul>
                  <span className="said">{missing.length === 0 ? "Complete" : `Add ${list(missing.map((m) => m.word))}`}</span>
                </li>
              ))}
            </ul>
          </WorkCard>
        </>
      )}
    </div>
  );
}
