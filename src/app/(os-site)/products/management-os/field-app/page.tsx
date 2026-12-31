import type { Metadata } from "next";
import { osPageMetadata } from "@/lib/os-site/metadata";
import Link from "next/link";
import { FieldPhoneMock } from "@/components/os-site/mock-screens";
import {
  OfflineBannerMock,
  PhoneChecklistMock,
  PhoneStockMock,
  PhoneTicketMock,
  RolesMock,
  TeamLiveMock,
  TurnoverBoardMock,
} from "@/components/os-site/pages/mgmt-mocks";
import {
  CtaPair,
  Eyebrow,
  Faq,
  FeatureRow,
  FinalCta,
  ScreenPanel,
  SectionHead,
  Stage,
  TintCard,
  TwoTone,
} from "@/components/os-site/primitives";
import { OS_ROUTES } from "@/components/os-site/site-nav";

export const metadata: Metadata = osPageMetadata("/products/management-os/field-app", {
  title: "Field app · Turnovers, tasks and stock for villa staff",
  description:
    "A phone app for housekeepers, security and villa managers: today's tasks, turnover checklists, issue reports with photos and stock counts. Part of Management OS.",
});

export default function FieldAppPage() {
  return (
    <>
      <section className="pt-10 md:pt-16">
        <div className="osx-wrap">
          <div className="flex flex-col items-start gap-7 max-w-[1000px]">
            <Eyebrow>Field app · part of Management OS</Eyebrow>
            <TwoTone as="h1" muted="Your staff know what to do," strong="before you message them." />
            <p className="osx-lead m-0">
              A simple phone app for housekeepers, security and villa managers. Today's tasks,
              checklists, issue reports and stock counts, with each person seeing only their own work.
            </p>
            <CtaPair product="mgmt" signIn />
          </div>
          <Stage photo="aerial" minHeight={680} className="mt-12" priority>
            <div className="absolute left-1/2 top-8 -translate-x-1/2 md:left-16 md:translate-x-0 osx-float"><FieldPhoneMock /></div>
            <div className="hidden md:block absolute right-10 top-12 w-[420px] osx-float-slow"><TurnoverBoardMock /></div>
          </Stage>
        </div>
      </section>

      <section className="osx-section">
        <div className="osx-wrap">
          <SectionHead eyebrow="What staff see" muted="Four screens," strong="no training needed." />
          <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-4">
            <TintCard tint="lemon" title="Today's tasks" visual={<div className="flex justify-center overflow-hidden h-[330px]"><div className="scale-[0.62] origin-top"><FieldPhoneMock /></div></div>} />
            <TintCard tint="sky" title="Checklists" visual={<div className="flex justify-center overflow-hidden h-[330px]"><div className="scale-[0.62] origin-top"><PhoneChecklistMock /></div></div>} />
            <TintCard tint="sand" title="Issue reports" visual={<div className="flex justify-center overflow-hidden h-[330px]"><div className="scale-[0.62] origin-top"><PhoneTicketMock /></div></div>} />
            <TintCard tint="olive" title="Stock" visual={<div className="flex justify-center overflow-hidden h-[330px]"><div className="scale-[0.62] origin-top"><PhoneStockMock /></div></div>} />
          </div>
        </div>
      </section>

      <section className="osx-section" style={{ background: "#fff" }}>
        <div className="osx-wrap flex flex-col gap-24">
          <FeatureRow
            eyebrow="Turnovers"
            title="A checklist for every checkout."
            body="Each checkout creates a turnover in the window you set. The cleaner ticks items, adds photos and submits for inspection."
            bullets={["Editable turnover window", "Checklist with photos", "Inspection before the guest arrives"]}
            screen={<ScreenPanel tint="lemon" minHeight={560}><div className="flex justify-center"><PhoneChecklistMock /></div></ScreenPanel>}
          />
          <FeatureRow
            flip
            eyebrow="Issues"
            title="Report a problem with a photo."
            body="Staff send an issue with a photo and priority. It becomes a maintenance ticket for the villa manager."
            bullets={["Photo and priority in seconds", "Goes straight to the ticket board", "Status updates come back to the staff member"]}
            screen={<ScreenPanel tint="sand" minHeight={560}><div className="flex justify-center"><PhoneTicketMock /></div></ScreenPanel>}
          />
          <FeatureRow
            eyebrow="Works with weak signal"
            title="Villas do not always have good coverage."
            body="The Field app is a web app that installs on the home screen. Photos taken without signal wait on the phone and upload when the connection returns."
            bullets={["Installs from the browser, no app store", "Site photos are saved on the phone without signal", "They upload by themselves when the connection returns"]}
            screen={<ScreenPanel tint="sky"><OfflineBannerMock /></ScreenPanel>}
          />
        </div>
      </section>

      <section className="osx-section">
        <div className="osx-wrap">
          <SectionHead eyebrow="Invite and control" muted="Each person gets a login" strong="and a role." />
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <ScreenPanel tint="paper"><RolesMock /></ScreenPanel>
            <ScreenPanel tint="lemon"><TeamLiveMock /></ScreenPanel>
          </div>
          <div className="grid grid-cols-1 gap-5 md:grid-cols-3 mt-5">
            <TintCard tint="paper" num={1} title="Invite">Add a person by email and pick their role.</TintCard>
            <TintCard tint="paper" num={2} title="Assign">Tasks and turnovers go to the right person.</TintCard>
            <TintCard tint="paper" num={3} title="Follow">See progress live from the office.</TintCard>
          </div>
          <p className="osx-small mt-8">Included in <Link href={OS_ROUTES.management} className="osx-link">Management OS</Link>.</p>
        </div>
      </section>

      <section className="osx-section" style={{ background: "#fff" }}>
        <div className="osx-wrap grid grid-cols-1 gap-12 lg:grid-cols-[1fr_2fr]">
          <TwoTone muted="Questions," strong="answered." />
          <Faq
            items={[
              { q: "Is there an app in the app store?", a: "No. It installs from the browser to the home screen and works on iPhone and Android." },
              { q: "What if there is no signal?", a: "Recent tasks stay on the phone and your updates are sent when you are back online." },
              { q: "Can a housekeeper see finances?", a: "No. Each role sees only what you allow." },
              { q: "Can security staff use it?", a: "Yes. Security is its own role with its own login." },
            ]}
          />
        </div>
      </section>
      <FinalCta product="mgmt" />
    </>
  );
}
