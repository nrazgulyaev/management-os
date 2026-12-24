/**
 * What a guest's message is about, decided without AI.
 *
 * An automatic answer is allowed only when EVERY word of the message is known and all
 * of them belong to one allowed topic. An unknown word, a number, a negation or a word
 * from the "always a person" list sends the message to a person. So a complaint, a
 * request ("earlier", "tomorrow at 10"), another villa or an instruction aimed at the
 * system cannot be answered automatically: such text always has words outside the lists.
 */

export const TOPICS = ["wifi", "address", "times", "parking"] as const;
export type Topic = (typeof TOPICS)[number];
export const TOPIC_LABEL: Record<Topic, string> = {
  wifi: "Wi-Fi",
  address: "Address",
  times: "Check-in and check-out times",
  parking: "Parking",
};
export const isTopic = (v: unknown): v is Topic => (TOPICS as readonly unknown[]).includes(v);

export type ReplyLanguage = "en" | "id" | "ru";

export type Classification =
  | { kind: "topic"; topic: Topic; language: ReplyLanguage }
  | { kind: "person"; reason: string };

const words = (s: string) => s.trim().split(/\s+/);

/** Words that decide the topic. */
const TOPIC_WORDS: Record<Topic, Record<ReplyLanguage, string[]>> = {
  wifi: {
    en: words("wifi wlan internet password network"),
    id: words("wifi internet sandi password jaringan kata"),
    ru: words("вайфай вайфая вайфаю wifi интернет интернета интернету пароль пароля сеть сети"),
  },
  address: {
    en: words("address location located directions maps map pin"),
    id: words("alamat lokasi lokasinya alamatnya peta maps"),
    ru: words("адрес адреса адресу находится находитесь расположена локация локацию карте карта карту добраться доехать"),
  },
  times: {
    en: words("checkin checkout check-in check-out time times hour hours"),
    id: words("checkin checkout check-in check-out jam pukul"),
    ru: words("заезд заезда заезду выезд выезда выезду чекин чекина чекаут чекаута время времени часов часа час заселение заселения заселиться выселение выселения выехать заехать"),
  },
  parking: {
    en: words("parking park car scooter motorbike bike motorcycle cars"),
    id: words("parkir parkiran mobil motor"),
    ru: words("парковка парковки парковку парковке парковаться припарковать припарковаться машина машину машины байк байка байки скутер скутера авто"),
  },
};

/** At least one of these has to be there: "time" or "car" alone says nothing. */
const TOPIC_KEYS: Record<Topic, string[]> = {
  wifi: words("wifi wlan internet вайфай вайфая вайфаю интернет интернета интернету"),
  address: words("address location located directions alamat lokasi lokasinya alamatnya адрес адреса адресу находится находитесь расположена локация локацию добраться доехать"),
  times: words("checkin checkout check-in check-out заезд заезда заезду выезд выезда выезду чекин чекина чекаут чекаута заселение заселения заселиться выселение выселения выехать заехать"),
  parking: words("parking park parkir parkiran парковка парковки парковку парковке парковаться припарковать припарковаться"),
};

/** Words that change nothing: greetings, politeness, grammar. No negation is among them. */
const HARMLESS: Record<ReplyLanguage, string[]> = {
  en: words(`hi hello hey dear good morning afternoon evening day team there sir madam please pls thanks thank you very kindly
    a an the is are was be do does can could may might would will i we us me my our your you it its this that of for to at in on from and or
    what what's whats which where where's when how have has get give send share tell know need like want provide let find see use exact
    question quick just also wondering villa villa's house place property name login details info information code called connect
    cheers regards available here again`),
  id: words(`halo hai hi selamat pagi siang sore malam pak bu ibu bapak kak mas mbak mohon tolong terima kasih makasih ya dong
    apa apakah berapa di mana dimana ada kami saya kita yang untuk dan atau bisa boleh minta tahu mau ingin nya ini itu villa vila rumah
    kirim kirimkan beri berikan info informasi nama lengkap permisi masuk keluar tempat`),
  ru: words(`привет здравствуйте здравствуй добрый доброе день утро вечер добрый пожалуйста подскажите скажите напишите пришлите дайте
    спасибо большое заранее а и или в во на у к ко до по с со от для из есть ли это этот эта какой какая какое какие каков где когда как
    куда сколько во сколько можно мне нам нас вас вы мы я ваш ваша вашей виллы вилла вилле виллу дом дома точный точное полный
    хотел хотела хотели бы узнать нужен нужна нужно ещё еще уточнить название информация вам`),
};

/** Always a person, whatever else the message says. Stems, matched at the start of a word. */
const RISKS: Array<{ reason: string; stems: string[] }> = [
  {
    reason: "Money, refunds and prices are always answered by a person.",
    stems: words(`refund money pay paid price cost charg fee deposit discount compensat invoice bill cancel reimburs cash card bank usd idr
      uang bayar harga biaya kembalikan diskon batal tagihan kartu
      деньг деньж возврат верн оплат плат цен стоимост скидк депозит залог отмен компенсац счет счёт карт`),
  },
  {
    reason: "Health and safety are always answered by a person.",
    stems: words(`emergenc doctor hospital ambulanc hurt injur sick ill fire smoke gas police stolen theft robb danger unsafe blood snake accident earthquake flood
      darurat dokter sakit rumahsakit kebakaran api polisi pencuri bahaya darah ular gempa banjir
      срочно врач доктор больниц скор болен больн травм пожар дым газ полици укра вор опасн кров зме землетряс потоп затоп авари`),
  },
  {
    reason: "Complaints are always answered by a person.",
    stems: words(`broken complain terrible awful dirty disgust disappoint problem issue fail stopp wrong unacceptable worst cockroach rude noise noisy leak
      rusak kotor kecewa masalah buruk bocor berisik kecoa keluhan
      слома ужас грязн жалоб проблем разочар плох хуж шум теч таракан кошмар`),
  },
  {
    reason: "Access to doors and gates is given by a person.",
    stems: words(`door gate lock key keys entrance safe pincode keypad lockbox
      pintu gerbang kunci brankas
      двер ворот замок замк ключ сейф домофон калитк`),
  },
];

const normalise = (text: string): string =>
  text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[’‘`]/g, "'")
    .replace(/wi[\s-]?fi/g, "wifi")
    .replace(/вай[\s-]?фа/g, "вайфа")
    // Whole phrases, so that "how much" and "is full" stay outside the lists.
    .replace(/\b(thank you|thanks) (so|very) much\b/g, "thanks")
    .replace(/\bfull address\b/g, "address")
    .replace(/check[\s-](in|out)\b/g, "check$1")
    .replace(/чек[\s-](ин|аут)/g, "чек$1");

const MAX_LENGTH = 240;
const ANY_TOPIC_WORD = new Set(TOPICS.flatMap((t) => Object.values(TOPIC_WORDS[t]).flat()));

/** `ownNames`: words of this villa's own name and code, which a guest may write. */
export function classify(text: string, ownNames: readonly string[] = []): Classification {
  const clean = normalise(text);
  // Anything that is not a letter, a space or plain punctuation is not simple small talk.
  const tokens = clean.match(/[\p{L}\p{M}'-]+/gu) ?? [];
  const list = tokens.map((t) => t.replace(/^['-]+|['-]+$/g, "")).filter(Boolean);
  if (list.length === 0) return { kind: "person", reason: "There is no question in words." };
  for (const r of RISKS) {
    if (list.some((w) => !ANY_TOPIC_WORD.has(w) && r.stems.some((s) => w.startsWith(s) && (s.length > 3 || w === s)))) return { kind: "person", reason: r.reason };
  }
  if (clean.length > MAX_LENGTH) return { kind: "person", reason: "The message is long." };
  if (/\d/.test(clean)) return { kind: "person", reason: "The message names a number, a date or a time." };
  if (/[^\p{L}\p{M}\s'.,!?():;"\-\p{Extended_Pictographic}\u200d\ufe0f\p{Emoji_Modifier}]/u.test(clean)) return { kind: "person", reason: "The message is not a plain question." };

  const matched = TOPICS.filter((t) => list.some((w) => TOPIC_KEYS[t].includes(w)));
  if (matched.length === 0) return { kind: "person", reason: "The message is not about an allowed topic." };
  if (matched.length > 1) return { kind: "person", reason: "The message asks about more than one thing." };
  const topic = matched[0];

  const own = new Set(ownNames.flatMap((n) => normalise(n).match(/[\p{L}\p{M}'-]+/gu) ?? []));
  const languages = (["en", "id", "ru"] as const).filter((lang) => {
    const allowed = new Set([...TOPIC_WORDS[topic][lang], ...HARMLESS[lang]]);
    return list.every((w) => allowed.has(w) || own.has(w));
  });
  if (languages.length === 0) return { kind: "person", reason: "The message says something beyond the question." };
  // The same short words ("wifi password") exist in several languages: English unless only another one fits.
  return { kind: "topic", topic, language: languages[0] };
}
