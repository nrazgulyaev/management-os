"use client";

import { RouteErrorBoundary } from "@/components/system/route-error-boundary";

export default function StayError(props: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <RouteErrorBoundary
      {...props}
      portalLabel="Your stay"
      homeHref="/"
      homeLabel="Home"
    />
  );
}
