"use client";

import * as React from "react";
import { Car, MapPin, Phone, X } from "lucide-react";

/** The address in large letters, in the driver's language. Works without a connection once the page is open. */
export function DriverCard({ villaName, address, coordinates, phone }: { villaName: string; address: string | null; coordinates: string | null; phone: string | null }) {
  const ref = React.useRef<HTMLDialogElement>(null);
  const point = coordinates?.split(",").map((c) => String(Number(c))).join(", ");
  return (
    <>
      <button type="button" className="btn btn-secondary" onClick={() => ref.current?.showModal()}>
        <Car size={18} aria-hidden="true" /> Show the driver
      </button>
      <dialog ref={ref} className="stay-driver" aria-label="Address for the driver" onClick={(e) => e.target === e.currentTarget && ref.current?.close()}>
        <div className="top">
          <p lang="id">Pak/Bu, tolong antar saya ke</p>
          <button type="button" aria-label="Close" onClick={() => ref.current?.close()}>
            <X size={22} aria-hidden="true" />
          </button>
        </div>
        <div className="body" lang="id">
          <strong>{villaName}</strong>
          {address && <address>{address}</address>}
          {point && (
            <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(point)}`} target="_blank" rel="noopener noreferrer">
              <MapPin size={22} aria-hidden="true" />
              <span><small>Titik Google Maps</small>{point}</span>
            </a>
          )}
          {phone && (
            <a href={`tel:${phone.replace(/[^\d+]/g, "")}`}>
              <Phone size={22} aria-hidden="true" />
              <span><small>Telepon vila</small>{phone}</span>
            </a>
          )}
        </div>
        <p className="foot">In Indonesian it says: “Please take me to”</p>
      </dialog>
    </>
  );
}
