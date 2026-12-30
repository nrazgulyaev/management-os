import { Ambulance, Car, CircleUserRound, ConciergeBell, Flame, Hospital, Phone, Shield, Siren, Wrench, type LucideIcon } from "lucide-react";
import { StateDot, WorkCard, WorkEmpty } from "@/components/dashboard/work-page";
import { ContactButton, RemoveButton } from "@/components/villa-guides/guide-forms";
import { CONTACTS, wordOf } from "@/components/villa-guides/kinds";
import { listEmergencyContactsAdmin } from "@/features/villa-guides/services";
import { GuideHead, byPlace, loadGuidePlaces } from "../_parts";

export const metadata = { title: "Contacts for guests" };
export const dynamic = "force-dynamic";

const ICON: Record<string, LucideIcon> = { manager: CircleUserRound, concierge: ConciergeBell, security: Shield, maintenance: Wrench, driver: Car, emergency: Ambulance, hospital: Hospital, police: Siren, fire: Flame, other: Phone };
const ORDER = Object.keys(CONTACTS);

export default async function GuideContactsPage() {
  const [{ places, canWrite }, all] = await Promise.all([loadGuidePlaces(), listEmergencyContactsAdmin()]);
  const rows = all.filter((r) => r.status === "active").sort((a, b) => a.sortOrder - b.sortOrder || ORDER.indexOf(a.contactType) - ORDER.indexOf(b.contactType));
  return (
    <div className="work">
      <GuideHead on="/emergency-contacts" title="Who guests can call" lead="Our team and the emergency services. If a villa has its own list, its guests see only that list, so repeat the important numbers there." actions={canWrite && <ContactButton places={places} />} />
      {rows.length === 0 ? (
        <WorkEmpty photo="villa-hillside" title="No contacts yet">
          Add the concierge, the nearest hospital and the police. Guests can open this list without the internet.
        </WorkEmpty>
      ) : (
        byPlace(rows, places).map((g) => (
          <WorkCard key={g.key} title={g.title} count={g.rows.length} note={g.note}>
            <ul className="stays calls">
              {g.rows.map((r) => {
                const Icon = ICON[r.contactType] ?? Phone;
                return (
                  <li key={r.id}>
                    <i className="face" aria-hidden>
                      <Icon />
                    </i>
                    <div className="who">
                      <b>{r.label}</b>
                      <small>{[wordOf(CONTACTS, r.contactType), r.address].filter(Boolean).join(", ")}</small>
                    </div>
                    <span className="num">
                      {r.phone ? <a href={`tel:${r.phone.replace(/[^\d+]/g, "")}`}>{r.phone}</a> : r.whatsapp ? <a href={`https://wa.me/${r.whatsapp.replace(/\D/g, "")}`}>{r.whatsapp}</a> : (r.email ?? "No number")}
                      {r.phone && r.whatsapp && <small>{r.whatsapp === r.phone ? "Also WhatsApp" : `WhatsApp ${r.whatsapp}`}</small>}
                    </span>
                    {r.guestVisible ? <StateDot tone="ok">Guests see it</StateDot> : <StateDot tone="quiet">Only our team</StateDot>}
                    {canWrite && (
                      <span className="acts">
                        <ContactButton places={places} contact={r} />
                        <RemoveButton kind="contact" id={r.id} name={r.label} />
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          </WorkCard>
        ))
      )}
    </div>
  );
}
