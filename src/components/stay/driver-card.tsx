"use client";

import * as React from "react";
import { Car, X } from "lucide-react";

/** The address in large letters, in the driver's language. Works without a connection once the page is open. */
export function DriverCard({ villaName, address, coordinates, phone }: { villaName: string; address: string | null; coordinates: string | null; phone: string | null }) {
  const ref = React.useRef<HTMLDialogElement>(null);
  return (
    <>
      <button type="button" className="btn btn-secondary" onClick={() => ref.current?.showModal()}>
        <Car size={18} aria-hidden="true" /> Show the driver
      </button>
      <dialog ref={ref} className="stay-driver" aria-label="Address for the driver" onClick={(e) => e.target === e.currentTarget && ref.current?.close()}>
        <div>
          <button type="button" className="stay-driver-close" aria-label="Close" onClick={() => ref.current?.close()}>
            <X size={24} aria-hidden="true" />
          </button>
          <div lang="id">
            <p>Pak/Bu, tolong antar saya ke:</p>
            <strong>{villaName}</strong>
            {address && <address>{address}</address>}
            {coordinates && <p>Titik Google Maps: {coordinates}</p>}
            {phone && (
              <p>
                Telepon vila: <a href={`tel:${phone}`}>{phone}</a>
              </p>
            )}
          </div>
          <small>This asks the driver, in Indonesian, to take you to the villa.</small>
        </div>
      </dialog>
    </>
  );
}
