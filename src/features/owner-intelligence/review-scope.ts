import "server-only";

/** A review without a stamp follows its booking, villa or project. */

import type { SQL } from "drizzle-orm";
import { guestReviews } from "@/lib/db/schema/owner-intelligence";
import {
  orgOfBooking,
  orgOfProject,
  orgOfVilla,
  ownedRow,
} from "@/lib/tenancy/row-owner";

export const reviewOwnedByOrg = (organizationId: string): SQL =>
  ownedRow(
    guestReviews.organizationId,
    organizationId,
    orgOfBooking(guestReviews.bookingId),
    orgOfVilla(guestReviews.villaId),
    orgOfProject(guestReviews.projectId),
  );
