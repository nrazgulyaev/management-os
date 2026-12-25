import type { Metadata } from "next";
import Link from "next/link";
import { FigureStrip, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { baliToday } from "@/lib/greeting";
import { TurnoverBoardClient } from "@/components/operations/turnover-board-client";
import { AutoAssignTurnoversButton } from "@/components/operations/auto-assign-turnovers-button";
import {
  getCleanerWorkloads,
  getTodaysTurnovers,
  toTurnoverCards,
} from "@/features/operations/turnover-queries";

/**
 * The villas to turn around today, by stage. The rows come from today's
 * check-outs; the turnover allocator also gives out the free ones by itself
 * during the turnover hours.
 */

export const metadata: Metadata = { title: "Turnovers · Operations" };
export const dynamic = "force-dynamic";

export default async function TurnoversPage() {
  const [rows, cleaners] = await Promise.all([
    getTodaysTurnovers(),
    getCleanerWorkloads(),
  ]);
  const photos = await getVillaHeroUrls(rows.map((r) => r.villaId)).catch((): Record<string, string> => ({}));
  const cards = toTurnoverCards(rows, photos);
  const done = rows.filter((r) => r.status === "done").length;
  const nobody = rows.filter((r) => !r.assigneeId && r.status !== "done").length;
  const sameDay = rows.filter((r) => r.checkIn && r.status !== "done").length;
  const toCheck = rows.filter((r) => r.status === "inspection").length;

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/operations", label: "Operations" }}
        title="Turnover board"
        lead={`${baliToday()}. Every villa a guest leaves today, from check-out to ready.`}
        actions={
          <>
            <Link href="/dashboard/operations/turnover-policy" className="btn btn-secondary btn-sm">
              Times and rules
            </Link>
            {rows.length > 0 && <AutoAssignTurnoversButton />}
          </>
        }
      />
      {rows.length === 0 ? (
        <WorkEmpty
          photo="villa-hillside"
          title="No villas to turn around today"
          actions={
            <>
              <Link href="/dashboard/front-office/departures" className="btn btn-primary">
                See departures
              </Link>
              <Link href="/dashboard/operations/housekeeping" className="btn btn-secondary">
                Cleaning tasks
              </Link>
            </>
          }
        >
          When a guest leaves, the villa appears here by itself. You give it to a cleaner and follow it until it is ready for the next guest.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{ label: "Villas ready", value: `${done} of ${rows.length}`, share: done / rows.length, sub: done === rows.length ? "All villas are ready" : `${rows.length - done} still to finish` }}
            rest={[
              { label: "New guest today", value: sameDay, sub: rows.find((r) => r.checkIn) ? `ready by ${rows.find((r) => r.checkIn)!.checkIn}` : "no villa in a hurry", tone: sameDay > 0 ? "danger" : undefined },
              { label: "Without a cleaner", value: nobody, sub: nobody === 0 ? "all given out" : "to give out", tone: nobody > 0 ? "danger" : undefined },
              { label: "To check", value: toCheck, sub: "cleaned, waiting for you" },
            ]}
          />
          <TurnoverBoardClient turnovers={cards} cleaners={cleaners} />
        </>
      )}
    </div>
  );
}
