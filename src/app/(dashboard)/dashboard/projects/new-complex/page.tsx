import { WorkHead } from "@/components/dashboard/work-page";
import { NewComplexForm } from "./form";

export const metadata = { title: "New complex" };
export const dynamic = "force-dynamic";

export default function NewComplexPage() {
  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/projects", label: "Projects" }} title="New complex" lead="Villas of the same type are created together. A villa that differs from the others can be corrected afterwards on the complex page." />
      <NewComplexForm />
    </div>
  );
}
