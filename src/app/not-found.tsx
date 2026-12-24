import { NotFoundView } from "@/components/system/not-found-view";

export default function NotFound() {
  return (
    <main className="mx-auto max-w-3xl px-6">
      <NotFoundView homeHref="/" homeLabel="Go to the start page" />
    </main>
  );
}
