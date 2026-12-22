"use client";

import { RouteErrorBoundary } from "@/components/system/route-error-boundary";

export default function FieldError(props: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <RouteErrorBoundary
      {...props}
      portalLabel="Field app"
      homeHref="/field"
      homeLabel="Field home"
    />
  );
}
