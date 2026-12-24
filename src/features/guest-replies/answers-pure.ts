import type { ReplyLanguage, Topic } from "./topics-pure";

/** Fixed sentences around stored facts. Nothing here is written by AI. */
export interface TopicFacts {
  wifi: { network: string; password: string } | null;
  address: { place: string | null; mapUrl: string } | null;
  times: { checkIn: string; checkOut: string } | null;
  /** The villa guide's own words. */
  parking: string | null;
}

export const FACT_LABEL: Record<Topic, string> = {
  wifi: "Villa Wi-Fi",
  address: "Villa location",
  times: "Check-in and check-out times",
  parking: "Villa guide",
};

export function answer(topic: Topic, lang: ReplyLanguage, f: TopicFacts): string | null {
  switch (topic) {
    case "wifi": {
      if (!f.wifi) return null;
      const { network, password } = f.wifi;
      return {
        en: `Hello! The Wi-Fi network is "${network}", the password is: ${password}`,
        id: `Halo! Jaringan Wi-Fi: "${network}", kata sandinya: ${password}`,
        ru: `Здравствуйте! Сеть Wi-Fi: «${network}», пароль: ${password}`,
      }[lang];
    }
    case "address": {
      if (!f.address) return null;
      const place = f.address.place ? `${f.address.place}. ` : "";
      return {
        en: `Hello! Here is the villa on the map: ${place}${f.address.mapUrl}`,
        id: `Halo! Ini lokasi vila di peta: ${place}${f.address.mapUrl}`,
        ru: `Здравствуйте! Вилла на карте: ${place}${f.address.mapUrl}`,
      }[lang];
    }
    case "times": {
      if (!f.times) return null;
      const { checkIn, checkOut } = f.times;
      return {
        en: `Hello! Check-in is from ${checkIn}, check-out is until ${checkOut}.`,
        id: `Halo! Check-in mulai pukul ${checkIn}, check-out paling lambat pukul ${checkOut}.`,
        ru: `Здравствуйте! Заезд с ${checkIn}, выезд до ${checkOut}.`,
      }[lang];
    }
    case "parking":
      if (!f.parking) return null;
      return {
        en: `Hello! About parking, from the villa guide: ${f.parking}`,
        id: `Halo! Tentang parkir, dari panduan vila: ${f.parking}`,
        ru: `Здравствуйте! О парковке, из описания виллы: ${f.parking}`,
      }[lang];
  }
}

const PARKING = /\b(park(ing)?|parkir)\b|парк(ов|уй)/i;
/** A gate code can hide in the same paragraph; such text goes through a person. */
const SECRET = /\b(code|pin|password|key|lock|kode|sandi|kunci)\b|\bкод|парол|ключ|замок|\d{3,}/i;

/** The lines of the guide about parking, word for word. Null when there are none or one may hold a code. */
export function parkingFrom(sections: ReadonlyArray<{ body: string | null }>): string | null {
  const lines = sections.flatMap((s) => (s.body ?? "").split(/\n+/)).map((l) => l.replace(/^[\s#>*-]+/, "").replace(/[*_`]/g, "").trim());
  const about = lines.filter((l) => PARKING.test(l) && l.length > 12);
  if (about.length === 0 || about.some((l) => SECRET.test(l))) return null;
  const text = about.join(" ");
  return text.length <= 500 ? text : null;
}

/** The password may be given from the day of arrival to the day of departure, Bali dates. */
export const passwordAllowed = (b: { status: string; checkIn: string; checkOut: string } | null, today: string): boolean =>
  !!b && (b.status === "confirmed" || b.status === "checked_in") && b.checkIn <= today && today <= b.checkOut;

/** A guest whose booking is real and not over. */
export const isConfirmedGuest = (b: { status: string; checkOut: string } | null, today: string): boolean =>
  !!b && (b.status === "confirmed" || b.status === "checked_in") && today <= b.checkOut;
