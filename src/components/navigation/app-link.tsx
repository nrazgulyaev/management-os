"use client";

/**
 * What `next/link` means in this app (alias in next.config.mjs).
 *
 * 1. No automatic prefetch inside the signed-in areas. Next asks the server
 *    for every link in view; for our per-request pages the answer is empty,
 *    yet each one costs a function call. One open page sent 15 to 25 of them,
 *    and they competed with the page the person actually clicked.
 * 2. Reports a click to `pending-page` until the new page shows, so the frame
 *    can react at once.
 *
 * Menu links also load their page on hover, see `useHoverPrefetch`.
 */

import * as React from "react";
import NextLink, { useLinkStatus } from "next/dist/client/app-dir/link";
import { isSignedInHref, pathOf } from "./app-link-pure";
import { startPendingPage } from "./pending-page";

export { useLinkStatus };

function ReportPending({ path }: { path: string }) {
  const { pending } = useLinkStatus();
  const wait = React.useRef<ReturnType<typeof startPendingPage> | null>(null);
  React.useLayoutEffect(() => {
    if (pending) wait.current ??= startPendingPage(path);
    else {
      wait.current?.end();
      wait.current = null;
    }
  }, [pending, path]);
  React.useEffect(() => () => wait.current?.linkGone(), []);
  return null;
}

export default function AppLink(props: React.ComponentProps<typeof NextLink>) {
  const path = isSignedInHref(props.href) ? pathOf(props.href) : null;
  if (!path || props.legacyBehavior) return <NextLink {...props} />;
  const { children, prefetch, ...rest } = props;
  return (
    <NextLink {...rest} prefetch={prefetch ?? false}>
      {children}
      <ReportPending path={path} />
    </NextLink>
  );
}
