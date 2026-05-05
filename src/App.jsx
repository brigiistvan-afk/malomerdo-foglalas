import { useState, useEffect, useCallback } from "react";

// ── SUPABASE KAPCSOLAT ────────────────────────────────────────────────────────
const SUPABASE_URL = "https://ztrrsewqikflamuncurh.supabase.co";
const SUPABASE_KEY = "sb_publishable_dqMoWLKpkseFk3RB9KpLKA_ZeEBdHYa";

async function sbFetch(endpoint, options = {}) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${endpoint}`, {
    headers: {
      "apikey": SUPABASE_KEY,
      "Authorization": `Bearer ${SUPABASE_KEY}`,
      "Content-Type": "application/json",
      "Prefer": options.prefer || "return=representation",
      ...options.headers,
    },
    ...options,
  });
  if (!res.ok) {
    const err = await res.text();
    throw new Error(`Supabase hiba: ${err}`);
  }
  if (res.status === 204) return [];
  return res.json();
}

// Foglalások lekérése
async function sbGetBookings() {
  return sbFetch("bookings?order=created_at.desc");
}

// Foglalás mentése
async function sbInsertBooking(booking) {
  return sbFetch("bookings", {
    method: "POST",
    body: JSON.stringify({
      id:                   booking.id,
      type_id:              booking.typeId,
      extra_room_type_id:   booking.extraRoomTypeId || null,
      guest:                booking.guest,
      email:                booking.email,
      phone:                booking.phone || null,
      check_in:             booking.checkIn,
      check_out:            booking.checkOut,
      adults:               booking.adults || 2,
      kids_0_3:             booking.kids0_3 || 0,
      kids_3_12:            booking.kids3_12 || 0,
      kids_12_18:           booking.kids12_18 || 0,
      guests:               booking.guests,
      pkg:                  booking.pkg,
      status:               booking.status,
      note:                 booking.note || null,
      total_price:          booking.totalPrice || 0,
    }),
  });
}

// Foglalás státusz frissítése
async function sbUpdateBooking(id, status) {
  return sbFetch(`bookings?id=eq.${id}`, {
    method: "PATCH",
    prefer: "return=minimal",
    body: JSON.stringify({ status }),
  });
}

// iCal feedek lekérése
async function sbGetIcalFeeds() {
  return sbFetch("ical_feeds?order=id.asc");
}

// iCal feed mentése
async function sbInsertIcalFeed(feed) {
  return sbFetch("ical_feeds", {
    method: "POST",
    body: JSON.stringify({
      id:      feed.id,
      label:   feed.label,
      type_id: feed.typeId,
      url:     feed.url,
      status:  "idle",
    }),
  });
}

// iCal feed törlése
async function sbDeleteIcalFeed(id) {
  return sbFetch(`ical_feeds?id=eq.${id}`, {
    method: "DELETE",
    prefer: "return=minimal",
  });
}

// iCal feed státusz frissítése
async function sbUpdateIcalFeed(id, updates) {
  return sbFetch(`ical_feeds?id=eq.${id}`, {
    method: "PATCH",
    prefer: "return=minimal",
    body: JSON.stringify(updates),
  });
}

// ── ÚJ TÁBLÁK: events, room_blocks, meals ────────────────────────────────────
async function sbGetEvents()      { return sbFetch("events?order=date.asc"); }
async function sbInsertEvent(e)   { return sbFetch("events", { method:"POST", body:JSON.stringify(e) }); }
async function sbDeleteEvent(id)  { return sbFetch(`events?id=eq.${id}`, { method:"DELETE", prefer:"return=minimal" }); }
async function sbUpdateEvent(id, updates) {
  return sbFetch(`events?id=eq.${id}`, { method:"PATCH", prefer:"return=minimal", body:JSON.stringify(updates) });
}

async function sbGetRoomBlocks()     { return sbFetch("room_blocks?order=date_from.asc"); }
async function sbInsertRoomBlock(b)  { return sbFetch("room_blocks", { method:"POST", body:JSON.stringify(b) }); }
async function sbDeleteRoomBlock(id) { return sbFetch(`room_blocks?id=eq.${id}`, { method:"DELETE", prefer:"return=minimal" }); }

async function sbGetMeals()      { return sbFetch("meals?order=date.desc&limit=60"); }
async function sbInsertMeal(m)   { return sbFetch("meals", { method:"POST", body:JSON.stringify(m) }); }
async function sbDeleteMeal(id)  { return sbFetch(`meals?id=eq.${id}`, { method:"DELETE", prefer:"return=minimal" }); }

// Supabase booking → belső formátum
function mapBooking(b) {
  return {
    id:              b.id,
    typeId:          b.type_id,
    extraRoomTypeId: b.extra_room_type_id,
    guest:           b.guest,
    email:           b.email,
    phone:           b.phone || "",
    checkIn:         b.check_in,
    checkOut:        b.check_out,
    adults:          b.adults || 2,
    kids0_3:         b.kids_0_3 || 0,
    kids3_12:        b.kids_3_12 || 0,
    kids12_18:       b.kids_12_18 || 0,
    guests:          b.guests,
    pkg:             b.pkg,
    status:          b.status,
    note:            b.note || "",
    totalPrice:      b.total_price || 0,
    created:         b.created_at ? b.created_at.split("T")[0] : "",
  };
}

// Supabase ical_feed → belső formátum
function mapFeed(f) {
  return {
    id:       f.id,
    label:    f.label,
    typeId:   f.type_id,
    url:      f.url,
    status:   f.status || "idle",
    blocks:   [],
    lastSync: f.last_sync ? new Date(f.last_sync).toLocaleTimeString("hu-HU") : "–",
  };
}

// ── SZOBATÍPUSOK – minden típusnak van neve, kapacitása és darabszáma ────────
// A vendég típust választ, nem konkrét szobát.
// A rendszer háttérben számolja a szabad egységeket.
// ── SZOBATÍPUSOK ─────────────────────────────────────────────────────────────
// Alap egységárak éjszakánként (2 fő, hétköznap)
// PH-1A = VK-2A × 75%
// Hétvégi felár: +20%
// Kedvezmény: 2 éj −8%, 3+ éj −10%

const ROOM_TYPES = [
  {
    id: "VK-2A",
    building: "Vadászkastély",
    name: "Classic kétágyas",
    capacity: 4,       // pótágyazható: max 4 fő
    baseCapacity: 2,   // alap: 2 fő
    units: 10,
    icon: "🏰",
    basePrice: 41000,  // Ft/éj/szoba (2 fő, hétköznap)
    amenities: ["Saját fürdőszoba", "WiFi", "TV", "Pótágyazható (max 4 fő)"],
    desc: "Klasszikus kétágyas szoba a vadászkastélyban. Pótággyal max 4 főig bővíthető.",
    isPremium: false,
  },
  {
    id: "VK-4T",
    building: "Vadászkastély",
    name: "Teraszos prémium",
    capacity: 4,
    baseCapacity: 2,
    units: 2,
    icon: "🌿",
    basePrice: 48500,
    amenities: ["Saját terasz", "Saját fürdőszoba", "WiFi", "TV", "Erdei panoráma", "Jakuzzi opció"],
    desc: "Tágas teraszos prémium szoba a vadászkastélyban. Erdei panoráma, különleges hangulat. Jakuzzi a teraszon opcionálisan (+6 500 Ft/éj, min. 2 éj).",
    isPremium: true,
    hasJacuzziOption: true,
    jacuzziPrice: 6500, // Ft/éj, min 2 éjnél
  },
  {
    id: "PH-1A",
    building: "Parasztház",
    name: "Egyágyas szoba",
    capacity: 1,
    baseCapacity: 1,
    units: 2,
    icon: "🏡",
    basePrice: null,   // = VK-2A × 75% (dinamikusan számolva)
    basePriceMultiplier: 0.75,
    basePriceRef: "VK-2A",
    amenities: ["Saját fürdőszoba", "WiFi", "TV", "Erdei kilátás"],
    desc: "Egyágyas prémium szoba a felújított parasztházban. Tökéletes egyedülálló utazóknak vagy pároknak.",
    isPremium: false,
  },
  {
    id: "PH-2A",
    building: "Parasztház",
    name: "Prémium kétágyas",
    capacity: 4,
    baseCapacity: 2,
    units: 3,
    icon: "✨",
    basePrice: 48500,
    amenities: ["Saját fürdőszoba", "WiFi", "TV", "Nyitható kanapé", "Tornác"],
    desc: "Prémium szoba a felújított parasztházban. 2+2 ágyas elrendezés, nyitható kanapéval max 4 főig bővíthető.",
    isPremium: false,
  },
  {
    id: "PH-HAZI",
    building: "Parasztház",
    name: "Teljes ház bérlés",
    capacity: 12,
    baseCapacity: 10,
    units: 1,
    icon: "🏘️",
    basePrice: 196000,
    amenities: ["5 szoba", "Max. 10–12 fő", "Szobánként saját fürdőszoba", "Teljesen privát", "Csak reggeli"],
    desc: "Az egész Parasztház kizárólag az Önöké. 5 szoba, max 12 fő, teljesen privát. Reggeli benne, vacsora nem.",
    isPremium: false,
    breakfastOnly: true,
  },
];

// Alap egységár lekérése (PH-1A esetén VK-2A × 75%)
function getRoomBasePrice(typeId) {
  const type = ROOM_TYPES.find(t => t.id === typeId);
  if (!type) return 0;
  if (type.basePrice) return type.basePrice;
  if (type.basePriceMultiplier && type.basePriceRef) {
    const ref = ROOM_TYPES.find(t => t.id === type.basePriceRef);
    return Math.round((ref?.basePrice || 0) * type.basePriceMultiplier);
  }
  return 0;
}

// ── CSOMAGOK – fix teljes árakkal ────────────────────────────────────────────
// prices: { typeId: { weekday_2n, weekend_2n, weekday_3n, weekend_3n } }
// valueItems: mi van benne és mennyi lenne külön (értékérzet)
const PACKAGES = [
  {
    id: "paros_std",
    name: "Páros Elvonulás",
    subtitle: "Standard szoba · 2 fő",
    icon: "🌲",
    badge: null,
    forTypes: ["VK-2A"],
    prices: { weekday_2n: 75000, weekend_2n: 90000, weekday_3n: 105000, weekend_3n: 126000 },
    separateValue: 102000, // külön foglalva ennyibe kerülne
    valueItems: [
      { label: "2 éjszaka standard szoba", value: 75000 },
      { label: "Félpanzió (reggeli + vacsora)", value: 14000 },
      { label: "Jakuzzi + szauna korlátlan", value: 8000 },
      { label: "Erdei piknikkosár (2 fő)", value: 5000 },
    ],
    includes: ["Félpanzió (reggeli + vacsora)", "Jakuzzi + szauna (09–21h)", "Erdei piknikkosár", "Túraútvonalak"],
    note: null,
  },
  {
    id: "paros_ph",
    name: "Páros Elvonulás",
    subtitle: "Parasztház prémium · 2 fő",
    icon: "✨",
    badge: "Prémium",
    forTypes: ["PH-1A", "PH-2A", "VK-4T"],
    // PH-1A egyágyas is választható páros csomaghoz
    prices: { weekday_2n: 89000, weekend_2n: 107000, weekday_3n: 125000, weekend_3n: 150000 },
    separateValue: 124000,
    valueItems: [
      { label: "2 éjszaka prémium szoba", value: 89000 },
      { label: "Félpanzió (reggeli + vacsora)", value: 14000 },
      { label: "Jakuzzi + szauna korlátlan", value: 8000 },
      { label: "Erdei piknikkosár (2 fő)", value: 5000 },
      { label: "Saját fürdőszoba szobánként", value: 8000 },
    ],
    includes: ["Félpanzió (reggeli + vacsora)", "Jakuzzi + szauna (09–21h)", "Erdei piknikkosár", "Saját fürdőszoba szobánként"],
    note: null,
  },
  {
    id: "csaladi_std",
    name: "Családi Hétvége",
    subtitle: "Standard szoba · 2 felnőtt + 2 gyerek",
    icon: "👨‍👩‍👧",
    badge: "★ Legjobb ár",
    forTypes: ["VK-2A", "PH-1A", "PH-2A"],
    prices: { weekday_2n: 124000, weekend_2n: 149000, weekday_3n: 165000, weekend_3n: 198000 },
    separateValue: 178000,
    valueItems: [
      { label: "2 éjszaka szoba (4 fő)", value: 124000 },
      { label: "Félpanzió 4 főre", value: 28000 },
      { label: "Jakuzzi + szauna korlátlan", value: 8000 },
      { label: "Erdei családi piknikkosár", value: 6000 },
      { label: "Gyermekek 12 éves korig", value: 12000 },
    ],
    includes: ["Félpanzió (reggeli + vacsora, 4 fő)", "Jakuzzi + szauna (09–21h)", "Erdei családi piknikkosár", "Állatmegfigyelő, focipálya, biliárd", "Gyermekek 12 éves korig az árban"],
    note: "Legjobb ár-érték: 3 éj / 4 nap csomag hétközben — ~41 000 Ft / fő",
  },
  {
    id: "teljespar",
    name: "Teljes Parasztház",
    subtitle: "Max. 10–12 fő · 5 szoba · Kizárólag egyben",
    icon: "🏘️",
    badge: "Exkluzív",
    forTypes: ["PH-HAZI"],
    prices: { weekday_2n: 360000, weekend_2n: 432000, weekday_3n: 420000, weekend_3n: 504000 },
    separateValue: null,
    valueItems: [
      { label: "5 szoba szobánként saját fürdőszoba", value: null },
      { label: "Reggeli (vacsora nem szerepel)", value: null },
      { label: "Jakuzzi + szauna korlátlan (09–21h)", value: null },
      { label: "Teljesen privát — sem szomszéd, sem kompromisszum", value: null },
    ],
    includes: ["Reggeli (vacsora NEM szerepel)", "Jakuzzi + szauna (09–21h)", "5 szoba, szobánként saját fürdőszoba", "3 éj esetén: bográcsos bekészítés + 3 üveg bor"],
    note: "3 éj esetén ajándék esti program: bográcsos bekészítés vagy szalonnasütés + 3 üveg bor + 3 ásványvíz.",
  },
  {
    id: "csapat",
    name: "Céges Csapatépítő",
    subtitle: "Min. 10 fő · Egyedi ajánlat",
    icon: "🏆",
    badge: null,
    forTypes: ["VK-2A", "PH-1A", "PH-2A", "VK-4T", "PH-HAZI"],
    prices: null, // egyedi ajánlat
    separateValue: null,
    valueItems: [
      { label: "Konferenciaterem (80 fő)", value: null },
      { label: "Borkóstoló móri pincében", value: null },
      { label: "Bográcsos vacsora a tűzrakóhelynél", value: null },
      { label: "Jakuzzi + szauna este", value: null },
      { label: "Biciklitúra Csókakőre (opcionális)", value: null },
    ],
    includes: ["Konferenciaterem (80 fő)", "Borkóstoló móri pincében", "Bográcsos vacsora", "Jakuzzi + szauna", "Biciklitúra (opcionális)"],
    note: "Az ár igény és létszám szerint alakul. Kérjen egyedi ajánlatot!",
  },
];

// Csomag árát adja vissza az éjszakák és hétvégi arány alapján
function getPkgPrice(pkg, nights, weekendNights) {
  if (!pkg || !pkg.prices) return null;
  const isWeekend = weekendNights >= Math.ceil(nights / 2);
  if (nights >= 3) return isWeekend ? pkg.prices.weekend_3n : pkg.prices.weekday_3n;
  return isWeekend ? pkg.prices.weekend_2n : pkg.prices.weekday_2n;
}

const STATUS_LABEL = { pending: "Függőben", confirmed: "Visszaigazolva", cancelled: "Lemondva" };
const STATUS_COLOR = { pending: "#c8960c", confirmed: "#2d6a2d", cancelled: "#a33" };

// Seed: 3 db kétágyas foglalás ápr 25-én → még 7 szabad VK-2A-ból
// Supabase-ból töltődnek be a foglalások – SEED üres
const SEED = [];

// ── SEGÉDFÜGGVÉNYEK ──────────────────────────────────────────────────────────
function dateStr(d) { return d.toISOString().split("T")[0]; }
function addDays(d, n) { const r = new Date(d); r.setDate(r.getDate() + n); return r; }
function diffDays(a, b) { return Math.round((new Date(b) - new Date(a)) / 86400000); }
function today() { return dateStr(new Date()); }
function fmtDate(s) { if (!s) return "–"; return new Date(s).toLocaleDateString("hu-HU"); }
function fmtPrice(n) { return n.toLocaleString("hu-HU") + " Ft"; }

// Hány szabad egység van egy típusból adott időszakban
function freeUnits(typeId, checkIn, checkOut, bookings, excludeId = null, roomBlocks = []) {
  const type = ROOM_TYPES.find(t => t.id === typeId);
  if (!type) return 0;
  const occupied = bookings.filter(b =>
    b.typeId === typeId &&
    b.status !== "cancelled" &&
    b.id !== excludeId &&
    b.checkIn < checkOut &&
    b.checkOut > checkIn
  ).length;
  // Szobalezárások is blokkolnak
  const blocked = roomBlocks.filter(rb =>
    rb.room_type_id === typeId &&
    rb.date_from < checkOut &&
    rb.date_to > checkIn
  ).length;
  return Math.max(0, type.units - occupied - blocked);
}

// ── ÁRSZÁMÍTÁS ────────────────────────────────────────────────────────────────
// A fix csomagárak az árlistából vannak – ezeket használjuk közvetlenül.
// A rendszer NEM számol visszafelé – a PACKAGE_PRICES táblából veszi az árat.
//
// 1 éj ár: a 2 éjes hétköznap ár / 2 (nincs kedvezmény)
// 2 éj:    fix csomagár a táblából (−8% már benne van)
// 3+ éj:   fix csomagár a táblából (−10% már benne van)
// Hétvégi: a hétköznapi 2/3 éj ár × 1.20 (vagy külön táblázat)

// Fix csomagár táblázat typeId szerint
// ── ÁRSZÁMÍTÁS LOGIKA ────────────────────────────────────────────────────────
// Alapár: pricePerPerson × vendégek száma × éjszakák száma
// Ellátás felár: MEAL_PRICES[mealPlan] × összes fő × éjszakák
// Csomagárak: bevezető/akciós fix árak (2+ éjnél ajánlva)
// Hétvégi felár: NINCS (egységes ár)

// Bevezető csomagárak (fix, akciós) – 2 fő, félpanzióval
const PACKAGE_PRICES = {
  "VK-STD": {
    one_night: null,    // 1 éjnél nincs csomagár, egyedi számolás
    two_night: 75000,   // 2 fő × 2 éj – bevezető ár
    three_night: 105000,
  },
  "VK-TER": {
    one_night: null,
    two_night: 82000,   // terasz felárral (~+7000)
    three_night: 115000,
  },
  "VK-APT": {
    one_night: null,
    two_night: 89000,   // 2 fő, teraszos apartman
    three_night: 125000,
  },
  "PH-1A": {
    one_night: null,
    two_night: 62000,   // 1 fő prémium egyágyas
    three_night: 86000,
  },
  "PH-2A": {
    one_night: null,
    two_night: 89000,   // 2 fő prémium
    three_night: 125000,
  },
  "PH-HAZI": {
    one_night: null,
    two_night: 360000,  // 10 főig, reggeli
    three_night: 420000,
  },
};

// Ellátás ára / fő / éj
const MEAL_PRICES = {
  none:      0,
  breakfast: 4000,   // reggeli
  halfboard: 12000,  // reggeli + 3 fogásos vacsora
};

function isWeekendNight(ds) {
  const day = new Date(ds).getDay();
  return day === 5 || day === 6;
}

function countWeekendNights(checkIn, checkOut) {
  let count = 0;
  for (let d = new Date(checkIn); d < new Date(checkOut); d.setDate(d.getDate()+1)) {
    if (isWeekendNight(dateStr(d))) count++;
  }
  return count;
}

// Megadja a kedvezmény százalékát szövegesen
function discountLabel(nights) {
  if (nights >= 3) return "−10%";
  if (nights >= 2) return "−8%";
  return null;
}

// ── ÁRSZÁMÍTÁS – fő/éj alapon ────────────────────────────────────────────────
// Alap szoba ár: pricePerPerson × személyek × éjszakák
// Nincs hétvégi felár
// Csomagárnál fix bevezető árak érvényesek

// Szoba ár számítása (csak szoba, ellátás nélkül)
function calcRoomTotal(typeId, checkIn, checkOut, persons) {
  const nights  = diffDays(checkIn, checkOut) || 1;
  const type    = ROOM_TYPES.find(t => t.id === typeId);
  if (!type || !type.pricePerPerson) return 0;
  const pax = persons || 2;
  return type.pricePerPerson * pax * nights;
}

// Rack rate = szoba ár (ellátás nélkül)
function calcRackRate(typeId, checkIn, checkOut, persons) {
  return calcRoomTotal(typeId, checkIn, checkOut, persons);
}

// Csomagár lekérése (bevezető fix ár, 2+ éjtől)
function getPackagePrice(typeId, nights) {
  const pp = PACKAGE_PRICES[typeId];
  if (!pp) return null;
  if (nights >= 3) return pp.three_night;
  if (nights >= 2) return pp.two_night;
  return null; // 1 éjnél nincs csomagár
}

// Megtakarítás a csomagárral
function calcSaving(typeId, checkIn, checkOut, persons, mealPlan) {
  const nights   = diffDays(checkIn, checkOut) || 1;
  const pkgPrice = getPackagePrice(typeId, nights);
  if (!pkgPrice || nights < 2) return 0;
  const pax      = persons || 2;
  const fullPrice= calcRoomTotal(typeId, checkIn, checkOut, pax)
                 + (MEAL_PRICES[mealPlan] || 0) * pax * nights;
  return Math.max(0, fullPrice - pkgPrice);
}

// Kedvezmény szöveg
function discountLabel(nights) {
  if (nights >= 3) return "−10% (3 éj)";
  if (nights >= 2) return "−8% (2 éj)";
  return null;
}

// Ellátás felár/kedvezmény számítása
// Alap = reggeli benne. "none" = −3500/fő/éj, "halfboard" = +6500/fő/éj
function calcMealExtra(mealPlan, adults, kids3_12, nights) {
  const totalPax = adults + (kids3_12 || 0);
  const nights_n = nights || 1;
  if (mealPlan === "none")      return -(MEAL_PRICES.breakfast * totalPax * nights_n);
  if (mealPlan === "halfboard") return  (MEAL_PRICES.dinner    * totalPax * nights_n);
  return 0; // breakfast = alap, 0 felár
}

// Jakuzzi felár (VK-4T, min 2 éj)
function calcJacuzziExtra(typeId, wantsJacuzzi, nights) {
  const type = ROOM_TYPES.find(t => t.id === typeId);
  if (!type?.hasJacuzziOption || !wantsJacuzzi) return 0;
  if ((nights || 1) < 2) return 0;
  return type.jacuzziPrice * (nights || 1);
}

// Visszafele kompatibilis – 1 főre 75% szorzó
function calcPrice(type, pkgId, checkIn, checkOut, guests) {
  const base = calcRoomTotal(type.id, checkIn, checkOut);
  if (guests === 1) return Math.round(base * 0.75);
  return base;
}

function calcTotalWithGuests(typeId, checkIn, checkOut, guests) {
  const base = calcRoomTotal(typeId, checkIn, checkOut);
  if (guests === 1) return Math.round(base * 0.75);
  return base;
}

// ── GYERMEKÁR KALKULÁCIÓ ─────────────────────────────────────────────────────
// Alapár: PACKAGE_PRICES[typeId].one_night_wd
// 0-3 év szülőkkel: ingyenes
// 3-12 év szülőkkel: 12 000 Ft/éj/fő
// 12-18 év saját szoba 1 fő: szobaár 60%-a
// 12-18 év saját szoba 2 fő: szobaár 40%-a/fő

const CHILD_PRICE_PER_NIGHT_3_12 = 12000; // Ft/éj/fő

function calcChildTotal(typeId, checkIn, checkOut, kids3_12, kids12_18_1room, kids12_18_2room) {
  const nights    = diffDays(checkIn, checkOut) || 1;
  const wkndN     = countWeekendNights(checkIn, checkOut);
  const pp        = PACKAGE_PRICES[typeId];
  if (!pp) return 0;
  // Alapszoba ár/éj (hétköznap alap, hétvégi arány figyelembevételével)
  const isWknd    = wkndN >= Math.ceil(nights / 2);
  const baseNight = isWknd ? pp.one_night_we : pp.one_night_wd;

  // 3-12 év: fix 12 000 Ft/éj/fő
  const kids3_12Total = kids3_12 * CHILD_PRICE_PER_NIGHT_3_12 * nights;

  // 12-18 év saját szoba – 1 gyerek: szobaár 60%
  const room_1child = kids12_18_1room > 0
    ? Math.round(baseNight * 0.60) * nights * kids12_18_1room
    : 0;

  // 12-18 év saját szoba – 2 gyerek: szobaár 40%/fő
  const room_2child = kids12_18_2room > 0
    ? Math.round(baseNight * 0.40) * nights * kids12_18_2room
    : 0;

  return kids3_12Total + room_1child + room_2child;
}

// Hány szoba szükséges összesen
function calcRoomsNeeded(adults, kids12_18_1room, kids12_18_2room) {
  const adultRooms   = Math.ceil(adults / 2); // 2 felnőtt / szoba
  const childRooms   = (kids12_18_1room > 0 ? 1 : 0) + (kids12_18_2room > 0 ? 1 : 0);
  return adultRooms + childRooms;
}

function priceLabel(typeId, checkIn, checkOut) {
  const nights = diffDays(checkIn, checkOut) || 1;
  const pp     = PACKAGE_PRICES[typeId];
  if (!pp) return "";
  const disc   = discountLabel(nights);
  const base   = `${pp.one_night_wd.toLocaleString("hu-HU")} Ft/éj`;
  return disc ? `${base} · ${nights} éjtől ${disc}` : base;
}

// ──────────────────────────────────────────────────────────────────────────────
// 📧 EMAILJS BEÁLLÍTÁSOK
// 1. Regisztrálj az emailjs.com oldalon (ingyenes, 200 email/hó)
// 2. Add Email Service: Gmail vagy info@malomerdo.hu (Kapcsolat → Email Services)
// 3. Hozz létre Template-t (Kapcsolat → Email Templates) az alábbi változókkal
// 4. Másold be a 3 azonosítót ide, és állítsd configured: true-ra
// ──────────────────────────────────────────────────────────────────────────────
const EMAILJS_CONFIG = {
  serviceId:  "IDE_A_SERVICE_ID",   // pl. "service_abc123"
  templateId: "IDE_A_TEMPLATE_ID",  // pl. "template_xyz789"
  publicKey:  "IDE_A_PUBLIC_KEY",   // pl. "aBcDeFgHiJkLmNoP"
  configured: false,                // ← true-ra állítsd, ha beírtad a kulcsokat!
};
// Template változók (ezeket használd az emailjs.com szerkesztőjében):
//   {{to_email}}     – vendég email címe
//   {{to_name}}      – vendég neve
//   {{booking_id}}   – foglalás azonosítója
//   {{room_type}}    – szobatípus neve
//   {{building}}     – épület neve
//   {{check_in}}     – érkezés dátuma
//   {{check_out}}    – távozás dátuma
//   {{nights}}       – éjszakák száma
//   {{guests}}       – vendégek száma
//   {{package_name}} – csomag neve
//   {{total_price}}  – tájékoztató összeg
//   {{note}}         – megjegyzés
// ──────────────────────────────────────────────────────────────────────────────

// ── CSS ──────────────────────────────────────────────────────────────────────
const CSS = `
  @import url('https://fonts.googleapis.com/css2?family=Playfair+Display:ital,wght@0,400;0,700;1,400&family=Source+Serif+4:wght@300;400;600&display=swap');
  *{box-sizing:border-box;margin:0;padding:0;}
  body{font-family:'Source Serif 4',serif;background:#f5f0e8;color:#2c2415;min-height:100vh;}
  :root{
    --forest:#2d4a1e;--forest-light:#3d6229;--earth:#7a5c2e;
    --parchment:#ede5d0;--gold:#c8960c;--bark:#5a3e1b;
    --shadow:rgba(44,36,21,0.15);--white:#fffdf8;--red:#a33;
  }
  .app{min-height:100vh;display:flex;flex-direction:column;}

  .hdr{background:var(--forest);position:relative;overflow:hidden;}
  .hdr-bg{position:absolute;inset:0;background:linear-gradient(135deg,#1a2e10,#2d4a1e 55%,#1e3a14);}
  .hdr-pat{position:absolute;inset:0;background-image:repeating-linear-gradient(45deg,transparent,transparent 20px,rgba(255,255,255,0.03) 20px,rgba(255,255,255,0.03) 21px);}
  .hdr-inner{position:relative;z-index:1;padding:20px 28px;display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:12px;}
  .logo{display:flex;align-items:center;gap:14px;}
  .logo-ic{width:52px;height:52px;background:var(--gold);border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:24px;box-shadow:0 4px 14px rgba(0,0,0,0.3);}
  .logo h1{font-family:'Playfair Display',serif;font-size:20px;color:#fff;font-weight:700;}
  .logo p{color:rgba(255,255,255,0.55);font-size:11px;letter-spacing:2px;text-transform:uppercase;margin-top:2px;}
  .nav{display:flex;gap:6px;}
  .nav-btn{background:rgba(255,255,255,0.1);border:1px solid rgba(255,255,255,0.2);color:#fff;padding:8px 18px;border-radius:4px;cursor:pointer;font-family:'Source Serif 4',serif;font-size:13px;transition:all .2s;}
  .nav-btn:hover{background:rgba(255,255,255,0.2);}
  .nav-btn.active{background:var(--gold);border-color:var(--gold);font-weight:600;}

  .main{flex:1;padding:28px 20px;max-width:1100px;margin:0 auto;width:100%;}
  .sec-title{font-family:'Playfair Display',serif;font-size:26px;color:var(--forest);margin-bottom:6px;}
  .sec-sub{color:var(--earth);font-size:13px;margin-bottom:24px;font-style:italic;}

  .steps{display:flex;margin-bottom:28px;background:var(--parchment);border-radius:8px;overflow:hidden;border:1px solid rgba(90,62,27,0.2);}
  .step{flex:1;padding:12px 8px;text-align:center;font-size:12px;color:var(--earth);border-right:1px solid rgba(90,62,27,0.15);transition:all .2s;}
  .step:last-child{border-right:none;}
  .step.active{background:var(--forest);color:#fff;font-weight:600;}
  .step.done{background:rgba(45,74,30,0.1);color:var(--forest);cursor:pointer;}
  .step-n{display:block;font-size:17px;font-weight:700;margin-bottom:1px;}

  .building-lbl{font-family:'Playfair Display',serif;font-size:15px;color:var(--bark);margin:20px 0 10px;padding-bottom:5px;border-bottom:2px solid var(--gold);display:inline-block;}
  .types-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:14px;margin-bottom:6px;}
  .type-card{background:var(--white);border:2px solid transparent;border-radius:10px;padding:20px;cursor:pointer;transition:all .2s;box-shadow:0 2px 8px var(--shadow);}
  .type-card:hover:not(.unavail){border-color:var(--forest-light);transform:translateY(-1px);box-shadow:0 4px 16px var(--shadow);}
  .type-card.chosen{border-color:var(--forest);background:#f0f5ec;}
  .type-card.unavail{opacity:.4;cursor:not-allowed;}
  .type-icon{font-size:28px;margin-bottom:8px;}
  .type-building{font-size:10px;letter-spacing:2px;color:var(--earth);text-transform:uppercase;margin-bottom:3px;}
  .type-name{font-family:'Playfair Display',serif;font-size:17px;color:var(--forest);margin-bottom:5px;}
  .type-desc{font-size:12px;color:#5a5040;line-height:1.5;margin-bottom:10px;}
  .amenity-list{display:flex;flex-wrap:wrap;gap:4px;margin-bottom:12px;}
  .amenity{font-size:10px;background:var(--parchment);color:var(--bark);padding:2px 8px;border-radius:10px;}
  .type-footer{display:flex;justify-content:space-between;align-items:flex-end;}
  .type-price{font-size:18px;font-weight:700;color:var(--bark);}
  .type-price span{font-size:11px;font-weight:400;}
  .avail-badge{font-size:11px;font-weight:700;padding:4px 10px;border-radius:12px;}
  .avail-badge.free{background:#e8f5e3;color:#2d6a2d;}
  .avail-badge.low{background:#fff4e0;color:#a06000;}
  .avail-badge.full{background:#fde8e8;color:#a33;}

  .form-panel{background:var(--white);border-radius:10px;padding:24px;box-shadow:0 2px 10px var(--shadow);}
  .form-row{display:grid;grid-template-columns:1fr 1fr;gap:14px;}
  .fg{display:flex;flex-direction:column;gap:5px;margin-bottom:14px;}
  .fg label{font-size:11px;text-transform:uppercase;letter-spacing:1px;color:var(--earth);font-weight:600;}
  .fg input,.fg select,.fg textarea{border:1.5px solid rgba(90,62,27,0.25);border-radius:6px;padding:9px 11px;font-family:'Source Serif 4',serif;font-size:14px;color:var(--bark);background:var(--parchment);transition:border .2s;}
  .fg input:focus,.fg select:focus,.fg textarea:focus{outline:none;border-color:var(--forest);background:#fff;}
  .fg textarea{resize:vertical;min-height:72px;}

  .pkg-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:10px;margin-bottom:18px;}
  .pkg-card{background:var(--white);border:2px solid rgba(90,62,27,0.15);border-radius:8px;padding:13px;cursor:pointer;transition:all .2s;}
  .pkg-card:hover{border-color:var(--forest-light);}
  .pkg-card.chosen{border-color:var(--forest);background:#f0f5ec;}
  .pkg-icon{font-size:20px;margin-bottom:5px;}
  .pkg-name{font-family:'Playfair Display',serif;font-size:13px;color:var(--forest);margin-bottom:3px;}
  .pkg-desc{font-size:11px;color:var(--earth);}
  .pkg-disc{font-size:12px;font-weight:700;color:var(--gold);margin-top:3px;}

  .summary-box{background:var(--parchment);border:1px solid rgba(90,62,27,0.2);border-radius:8px;padding:18px;margin:14px 0;}
  .sum-row{display:flex;justify-content:space-between;font-size:13px;padding:4px 0;border-bottom:1px solid rgba(90,62,27,0.1);}
  .sum-total{font-size:17px;font-weight:700;color:var(--forest);border-bottom:none;padding-top:10px;}

  .btn{padding:11px 26px;border:none;border-radius:6px;cursor:pointer;font-family:'Source Serif 4',serif;font-size:14px;font-weight:600;transition:all .2s;}
  .btn-primary{background:var(--forest);color:#fff;} .btn-primary:hover{background:var(--forest-light);}
  .btn-gold{background:var(--gold);color:#fff;} .btn-gold:hover{background:#b08208;}
  .btn-outline{background:transparent;color:var(--forest);border:2px solid var(--forest);} .btn-outline:hover{background:var(--forest);color:#fff;}
  .btn-danger{background:var(--red);color:#fff;} .btn-danger:hover{background:#c00;}
  .btn-sm{padding:5px 13px;font-size:12px;}
  .btn-row{display:flex;gap:10px;margin-top:18px;flex-wrap:wrap;}

  .notif{position:fixed;top:20px;right:20px;z-index:9999;padding:13px 18px;border-radius:8px;font-size:13px;max-width:360px;box-shadow:0 8px 24px rgba(0,0,0,0.2);animation:sIn .3s ease;}
  .notif.success{background:var(--forest);color:#fff;}
  .notif.error{background:var(--red);color:#fff;}
  @keyframes sIn{from{transform:translateX(80px);opacity:0}to{transform:none;opacity:1}}

  .stats-row{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:14px;margin-bottom:24px;}
  .stat{background:var(--white);border-radius:8px;padding:16px;box-shadow:0 2px 8px var(--shadow);text-align:center;}
  .stat-n{font-family:'Playfair Display',serif;font-size:30px;color:var(--forest);font-weight:700;}
  .stat-l{font-size:10px;color:var(--earth);text-transform:uppercase;letter-spacing:1px;margin-top:3px;}

  .cap-row{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:12px;margin-bottom:24px;}
  .cap-card{background:var(--white);border-radius:8px;padding:14px;box-shadow:0 2px 8px var(--shadow);}
  .cap-label{font-size:10px;color:var(--earth);text-transform:uppercase;letter-spacing:1px;margin-bottom:4px;}
  .cap-name{font-family:'Playfair Display',serif;font-size:14px;color:var(--forest);margin-bottom:8px;}
  .cap-bar-bg{background:var(--parchment);border-radius:4px;height:8px;overflow:hidden;margin-bottom:5px;}
  .cap-bar{height:8px;border-radius:4px;transition:width .4s;}
  .cap-nums{font-size:11px;color:var(--earth);display:flex;justify-content:space-between;}

  .filter-row{display:flex;gap:7px;margin-bottom:18px;flex-wrap:wrap;}
  .f-btn{padding:6px 15px;border-radius:20px;border:1.5px solid rgba(90,62,27,0.25);background:transparent;cursor:pointer;font-size:12px;transition:all .2s;font-family:'Source Serif 4',serif;}
  .f-btn.active{background:var(--forest);color:#fff;border-color:var(--forest);}
  .tbl{width:100%;border-collapse:collapse;background:var(--white);border-radius:10px;overflow:hidden;box-shadow:0 2px 10px var(--shadow);}
  .tbl th{background:var(--forest);color:#fff;padding:11px 14px;text-align:left;font-size:11px;letter-spacing:1px;text-transform:uppercase;}
  .tbl td{padding:11px 14px;border-bottom:1px solid rgba(90,62,27,0.1);font-size:13px;vertical-align:top;}
  .tbl tr:last-child td{border-bottom:none;}
  .tbl tr:hover td{background:#f8f4ec;}
  .s-badge{display:inline-block;padding:3px 9px;border-radius:10px;font-size:10px;font-weight:700;color:#fff;}

  .overlay{position:fixed;inset:0;background:rgba(0,0,0,0.5);z-index:1000;display:flex;align-items:center;justify-content:center;padding:16px;}
  .modal{background:var(--white);border-radius:12px;padding:28px;max-width:500px;width:100%;box-shadow:0 16px 48px rgba(0,0,0,0.25);max-height:90vh;overflow-y:auto;}
  .modal h2{font-family:'Playfair Display',serif;font-size:20px;color:var(--forest);margin-bottom:16px;}
  .d-row{display:flex;gap:8px;margin-bottom:9px;font-size:13px;}
  .d-lbl{color:var(--earth);min-width:115px;font-size:11px;text-transform:uppercase;letter-spacing:1px;padding-top:1px;}
  .d-val{color:var(--bark);font-weight:500;}

  .cal-hdr{display:flex;align-items:center;justify-content:space-between;margin-bottom:18px;}
  .cal-month{font-family:'Playfair Display',serif;font-size:21px;color:var(--forest);}
  .cal-nav{background:var(--parchment);border:1px solid rgba(90,62,27,0.2);border-radius:6px;padding:5px 13px;cursor:pointer;font-size:17px;}
  .cal-scroll{overflow-x:auto;width:100%;}
  .cal-grid{display:grid;grid-template-columns:repeat(7,minmax(110px,1fr));gap:3px;margin-bottom:20px;min-width:700px;}
  .cal-dow{text-align:center;font-size:10px;text-transform:uppercase;letter-spacing:1px;color:var(--earth);padding:5px 0;}
  .cal-day{background:var(--white);border:1px solid rgba(90,62,27,0.1);border-radius:5px;padding:7px 5px;min-height:88px;}
  .cal-day.other{background:rgba(90,62,27,0.03);opacity:.5;}
  .cal-day.tod{border-color:var(--gold);background:#fffae8;}
  .cal-date{font-size:11px;font-weight:700;color:var(--bark);margin-bottom:3px;}
  .cal-ev{font-size:9px;background:var(--forest);color:#fff;border-radius:3px;padding:2px 4px;margin-bottom:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
  .cal-ev.pend{background:var(--gold);}
  .cal-legend{display:flex;gap:14px;font-size:11px;color:var(--earth);margin-top:6px;}
  .leg-dot{display:inline-block;width:9px;height:9px;border-radius:2px;margin-right:3px;}

  /* iCAL PANEL */
  .ical-panel{background:var(--white);border-radius:10px;padding:22px;box-shadow:0 2px 10px var(--shadow);margin-bottom:28px;}
  .ical-panel h3{font-family:'Playfair Display',serif;font-size:17px;color:var(--forest);margin-bottom:4px;}
  .ical-sub{font-size:12px;color:var(--earth);margin-bottom:16px;font-style:italic;}
  .ical-form{display:grid;grid-template-columns:1fr 1fr 2fr auto;gap:8px;align-items:end;margin-bottom:16px;}
  .ical-feeds{display:flex;flex-direction:column;gap:8px;}
  .ical-feed-row{display:flex;align-items:center;gap:10px;background:var(--parchment);border-radius:6px;padding:10px 14px;font-size:13px;}
  .ical-feed-info{flex:1;}
  .ical-feed-label{font-weight:600;color:var(--bark);margin-bottom:2px;}
  .ical-feed-url{font-size:10px;color:var(--earth);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:300px;}
  .ical-status{font-size:10px;padding:2px 8px;border-radius:8px;font-weight:700;}
  .ical-status.ok{background:#e8f5e3;color:#2d6a2d;}
  .ical-status.error{background:#fde8e8;color:#a33;}
  .ical-status.idle{background:var(--parchment);color:var(--earth);}
  .ical-empty{text-align:center;padding:20px;color:var(--earth);font-size:13px;font-style:italic;}
  .sync-btn{display:flex;align-items:center;gap:8px;}
  @keyframes spin{to{transform:rotate(360deg)}}
  .spinning{animation:spin 1s linear infinite;display:inline-block;}

  @media(max-width:600px){
    .main{padding:14px 10px;}
    .form-row{grid-template-columns:1fr;}
    .tbl{font-size:11px;}
    .tbl th,.tbl td{padding:7px 8px;}
    .hdr-inner{flex-direction:column;align-items:flex-start;}
  }
`;

// ── FŐ KOMPONENS ─────────────────────────────────────────────────────────────
export default function App() {
  const [view, setView]           = useState("guest");
  const [mgAuth, setMgAuth]       = useState(false);
  const [mgPwInput, setMgPwInput] = useState("");
  const [mgPwError, setMgPwError] = useState(false);
  const [showMgLogin, setShowMgLogin] = useState(false);
  const [bookings, setBookings]   = useState([]);
  const [dbLoading, setDbLoading] = useState(true);
  const [dbError, setDbError]     = useState(null);
  
  // Menedzser jelszó – élesben környezeti változóból kellene
  const MANAGER_PASSWORD = "malomerd0"; 

  function handleMgLogin() {
    if (mgPwInput === MANAGER_PASSWORD) {
      setMgAuth(true);
      setMgPwError(false);
      setMgPwInput("");
      setShowMgLogin(false);
      setView("manager");
    } else {
      setMgPwError(true);
    }
  }
  const [form, setForm] = useState({
    step: 1,
    typeId: "",
    extraRoomTypeId: "",   // plusz szoba típusa (opcionális)
    wantsExtraRoom: false, // akarja-e a plusz szobát
    wantsFrenchBed: false, // franciaágyas elrendezés (PH-1A, 2 fő esetén)
    checkIn: today(),
    checkOut: dateStr(addDays(new Date(), 2)),
    // Felnőttek és gyerekek külön
    adults: 2,          // felnőttek száma
    kids0_3: 0,         // 0–3 éves (ingyenes, szülőkkel)
    kids3_12: 0,        // 3–12 éves (12 000 Ft/éj, szülőkkel)
    kids12_18_1room: 0, // 12–18 éves, saját szoba, 1 fő (szobaár 60%)
    kids12_18_2room: 0, // 12–18 éves, saját szoba, 2 fő (szobaár 40%/fő)
    pkg: "paros_std",
    // Ellátás opciók
    mealPlan: "breakfast",  // "none" | "breakfast" | "halfboard"
    wantsJacuzzi: false,    // csak VK-4T, 2+ éjtől
    name: "", email: "", phone: "", note: "",
  });
  const [notif, setNotif]         = useState(null);
  const [mgFilter, setMgFilter]   = useState("all");
  const [mgTab, setMgTab]         = useState("bookings"); // bookings|events|programs|blocks|meals

  // Rendezvények + programok
  const [events, setEvents]           = useState([]);
  const [showEventForm, setShowEventForm] = useState(false);
  const [eventForm, setEventForm]     = useState({
    type:"rendezvenyhaz", date:"", arrival_time:"", guests:50,
    event_type:"eskuvo", catering:"eskuvoi", price:180000, note:"",
    program_type:"borkostolo_hely",
  });

  // Szobalezárások
  const [roomBlocks, setRoomBlocks]   = useState([]);
  const [showBlockForm, setShowBlockForm] = useState(false);
  const [blockForm, setBlockForm]     = useState({
    room_type_id:"VK-STD", date_from:"", date_to:"", reason:"karbantartas", note:"",
  });

  // Reggeli/vacsora napló
  const [meals, setMeals]             = useState([]);
  const [showMealForm, setShowMealForm] = useState(false);
  const [mealForm, setMealForm]       = useState({
    type:"reggeli", date:"", guests:2, arrival_time:"", note:"", created_by:"pultos",
  });
  const [selBooking, setSelBooking] = useState(null);
  const [calMonth, setCalMonth]   = useState(new Date(2026, 3, 1));
  const [icalFeeds, setIcalFeeds] = useState([
    // Példa feedek – cseréld ki a valódi iCal URL-ekre
    // { id: "bc-vk2a", label: "Booking.com – Kétágyas", typeId: "VK-2A", url: "https://admin.booking.com/hotel/hoteladmin/ical.html?...", status: "idle", blocks: [] },
  ]);
  const [icalBlocks, setIcalBlocks] = useState([]); // külső blokolt napok
  const [icalForm, setIcalForm]   = useState({ label:"", typeId:"VK-2A", url:"" });
  const [icalLoading, setIcalLoading] = useState(false);

  // ── SUPABASE ADATOK BETÖLTÉSE ────────────────────────────────────────────
  useEffect(() => {
    async function loadData() {
      try {
        const [bData, fData, eData, rbData, mData] = await Promise.all([
          sbGetBookings(),
          sbGetIcalFeeds(),
          sbGetEvents(),
          sbGetRoomBlocks(),
          sbGetMeals(),
        ]);
        setBookings(bData.map(mapBooking));
        setIcalFeeds(fData.map(mapFeed));
        setEvents(eData);
        setRoomBlocks(rbData);
        setMeals(mData);
        setDbError(null);
      } catch (err) {
        console.error("Betöltési hiba:", err);
        setDbError("Nem sikerült betölteni az adatokat. Ellenőrizd a kapcsolatot.");
      } finally {
        setDbLoading(false);
      }
    }
    loadData();
  }, []);

  // EmailJS SDK dinamikus betöltése
  useEffect(() => {
    if (!EMAILJS_CONFIG.configured) return;
    const script = document.createElement("script");
    script.src = "https://cdn.jsdelivr.net/npm/@emailjs/browser@4/dist/email.min.js";
    script.onload = () => window.emailjs.init(EMAILJS_CONFIG.publicKey);
    document.head.appendChild(script);
  }, []);

  function notify(msg, type="success") {
    setNotif({msg,type});
    setTimeout(()=>setNotif(null), 4500);
  }

  // Visszaigazoló email küldése EmailJS-en keresztül
  // ── iCAL IMPORT ──────────────────────────────────────────────────────────
  // Parsing: VEVENT blokkokból kinyeri a DTSTART / DTEND párokat
  function parseIcal(text) {
    const blocks = [];
    const events = text.split("BEGIN:VEVENT");
    for (let i = 1; i < events.length; i++) {
      const ev = events[i];
      const startMatch = ev.match(/DTSTART(?:;[^:]+)?:(\d{8})/);
      const endMatch   = ev.match(/DTEND(?:;[^:]+)?:(\d{8})/);
      const sumMatch   = ev.match(/SUMMARY:(.+)/);
      if (startMatch && endMatch) {
        const toDate = s => `${s.slice(0,4)}-${s.slice(4,6)}-${s.slice(6,8)}`;
        blocks.push({
          checkIn:  toDate(startMatch[1]),
          checkOut: toDate(endMatch[1]),
          summary:  sumMatch ? sumMatch[1].trim() : "Külső foglalás",
        });
      }
    }
    return blocks;
  }

  async function fetchIcalFeed(feed) {
    // CORS miatt proxy-n keresztül kérjük le az iCal fájlt
    const proxy = "https://api.allorigins.win/get?url=";
    try {
      const res  = await fetch(proxy + encodeURIComponent(feed.url));
      const json = await res.json();
      return parseIcal(json.contents || "");
    } catch {
      return null;
    }
  }

  async function syncAllFeeds() {
    if (icalFeeds.length === 0) return notify("Nincs beállított iCal feed!","error");
    setIcalLoading(true);
    let allBlocks = [];
    const updated = await Promise.all(icalFeeds.map(async feed => {
      const blocks = await fetchIcalFeed(feed);
      if (blocks === null) {
        notify(`⚠️ Nem sikerült betölteni: ${feed.label}`,"error");
        return { ...feed, status:"error" };
      }
      allBlocks = [...allBlocks, ...blocks.map(b=>({ ...b, typeId:feed.typeId, source:feed.label }))];
      return { ...feed, status:"ok", blocks, lastSync: new Date().toLocaleTimeString("hu-HU") };
    }));
    setIcalFeeds(updated);
    setIcalBlocks(allBlocks);
    setIcalLoading(false);
    notify(`✅ Szinkronizálva! ${allBlocks.length} külső foglalás betöltve.`);
  }

  async function addIcalFeed() {
    if (!icalForm.label || !icalForm.url) return notify("Add meg a nevet és az URL-t!","error");
    const newFeed = { id: Date.now().toString(), ...icalForm, status:"idle", blocks:[], lastSync:"–" };
    try {
      await sbInsertIcalFeed(newFeed);
      setIcalFeeds(p=>[...p, newFeed]);
      setIcalForm({ label:"", typeId:"VK-2A", url:"" });
      notify("Feed hozzáadva! Nyomj Szinkronizálás-t a betöltéshez.");
    } catch(err) {
      console.error(err);
      notify("Hiba a feed mentésekor!","error");
    }
  }

  async function removeIcalFeed(id) {
    try {
      await sbDeleteIcalFeed(id);
      setIcalFeeds(p=>p.filter(f=>f.id!==id));
      notify("Feed törölve.");
    } catch(err) {
      console.error(err);
      notify("Hiba a törléskor!","error");
    }
  }

  // Ellenőrzi hogy egy dátumtartomány ütközik-e iCal blokkal (adott típushoz)
  function isBlockedByIcal(typeId, checkIn, checkOut) {
    return icalBlocks.some(b =>
      b.typeId === typeId &&
      b.checkIn < checkOut &&
      b.checkOut > checkIn
    );
  }

  // Email a MENEDZSERNEK új foglaláskor – benne a kész vendég-visszaigazoló szöveg
  async function sendManagerNotification(booking) {
    if (!EMAILJS_CONFIG.configured || !window.emailjs) return;
    const type  = ROOM_TYPES.find(t => t.id === booking.typeId);
    const pkg   = PACKAGES.find(p => p.id === booking.pkg);
    const total = calcTotalWithGuests(booking.typeId, booking.checkIn, booking.checkOut, booking.guests);
    const nights = diffDays(booking.checkIn, booking.checkOut);
    const disc   = discountLabel(nights);

    // Kész vendég-visszaigazoló email szövege (a menedzser ezt továbbítja)
    const guestEmailText = `Tárgy: Foglalás visszaigazolva – Malomerdő Panzió | ${booking.id}

Kedves ${booking.guest}!

Örömmel értesítjük, hogy foglalása visszaigazolást nyert.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
FOGLALÁS RÉSZLETEI
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
Azonosító:    ${booking.id}
Szobatípus:   ${type?.name} (${type?.building})
Csomag:       ${pkg?.name}
Érkezés:      ${fmtDate(booking.checkIn)}
Távozás:      ${fmtDate(booking.checkOut)}
Éjszakák:     ${nights} éj${disc ? ` (${disc} kedvezmény)` : ""}
Vendégek:     ${booking.guests} fő
Összeg:       ${fmtPrice(total)}
Megjegyzés:   ${booking.note || "–"}
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Tudnivalók:
• Bejelentkezés: 14:00 órától
• Kijelentkezés: 11:00 óráig
• Cím: 8066 Pusztavám, Petőfi Sándor u. 162.
• Ingyenes parkoló a panzió előtt

Kérdés esetén hívjon minket:
📞 +36 30 400 91 13 (Pis Pál)
📞 +36 30 978 0508 (Varga Csilla)
✉️ info@malomerdo.hu

Szeretettel várjuk!
Malomerdő Panzió csapata
malomerdo.hu`;

    const templateParams = {
      to_email:        "info@malomerdo.hu",  // menedzser email
      booking_id:      booking.id,
      guest_name:      booking.guest,
      guest_email:     booking.email,
      guest_phone:     booking.phone || "–",
      room_type:       `${type?.name} (${type?.building})`,
      package_name:    pkg?.name || "–",
      check_in:        fmtDate(booking.checkIn),
      check_out:       fmtDate(booking.checkOut),
      nights:          nights,
      guests:          booking.guests,
      total_price:     fmtPrice(total),
      note:            booking.note || "–",
      created:         fmtDate(booking.created),
      guest_email_text: guestEmailText,  // kész továbbítható szöveg
    };

    try {
      await window.emailjs.send(
        EMAILJS_CONFIG.serviceId,
        EMAILJS_CONFIG.templateId,
        templateParams
      );
    } catch (err) {
      console.error("EmailJS hiba:", err);
    }
  }

  async function sendConfirmEmail(booking) {
    if (!EMAILJS_CONFIG.configured || !window.emailjs) return;
    const type = ROOM_TYPES.find(t => t.id === booking.typeId);
    const pkg  = PACKAGES.find(p => p.id === booking.pkg);
    const nights_e   = diffDays(booking.checkIn, booking.checkOut);
    const wknd_e     = countWeekendNights(booking.checkIn, booking.checkOut);
    const adultR_e   = Math.ceil((booking.adults||booking.guests)/2);
    const roomP_e    = calcRoomTotal(booking.typeId, booking.checkIn, booking.checkOut) * adultR_e;
    const roomF_e    = ((booking.adults||2)===1 ? Math.round(roomP_e*0.75) : roomP_e);
    const childE_e   = calcChildTotal(booking.typeId, booking.checkIn, booking.checkOut,
      booking.kids3_12||0, (booking.kids12_18||0)<2?(booking.kids12_18||0):0, (booking.kids12_18||0)>=2?1:0);
    const extraR_e   = booking.extraRoomTypeId ? calcRoomTotal(booking.extraRoomTypeId, booking.checkIn, booking.checkOut) : 0;
    const total      = booking.totalPrice || (roomF_e + childE_e + extraR_e);
    const templateParams = {
      to_email:     booking.email,
      to_name:      booking.guest,
      booking_id:   booking.id,
      room_type:    type?.name || "–",
      building:     type?.building || "–",
      check_in:     fmtDate(booking.checkIn),
      check_out:    fmtDate(booking.checkOut),
      nights:       diffDays(booking.checkIn, booking.checkOut),
      guests:       booking.guests,
      package_name: pkg?.name || "–",
      total_price:  fmtPrice(total),
      note:         booking.note || "–",
      reply_to:     "info@malomerdo.hu",
    };
    try {
      await window.emailjs.send(EMAILJS_CONFIG.serviceId, EMAILJS_CONFIG.templateId, templateParams);
      return true;
    } catch (err) {
      console.error("EmailJS hiba:", err);
      return false;
    }
  }

  function submitBooking() {
    const {typeId,checkIn,checkOut,adults,kids0_3,kids3_12,kids12_18_1room,pkg,name,email,note,phone} = form;
    const guests = adults + kids3_12 + kids0_3 + kids12_18_1room;
    if (!typeId||!checkIn||!checkOut||!name||!email) return notify("Kérjük, tölts ki minden kötelező mezőt!","error");
    if (checkIn>=checkOut) return notify("A kijelentkezés dátuma legyen a bejelentkezés után!","error");
    if (freeUnits(typeId,checkIn,checkOut,bookings)<1 || isBlockedByIcal(typeId,checkIn,checkOut)) return notify("Sajnos ez a szobatípus teljesen foglalt a választott időszakra!","error");
    const newB = { id:"FOG"+String(bookings.length+1).padStart(3,"0"), typeId, guest:name, email, phone, checkIn, checkOut, guests, pkg, status:"pending", note, created:today() };
    setBookings(p=>[...p,newB]);
    notify(`✅ Foglalás rögzítve! Azonosító: ${newB.id} — Email elküldve: ${email}`);
    setForm({step:1,typeId:"",checkIn:today(),checkOut:dateStr(addDays(new Date(),2)),guests:2,pkg:"alap",name:"",email:"",phone:"",note:""});
  }

  async function updateStatus(id, status) {
    const booking = bookings.find(b => b.id === id);
    try {
      await sbUpdateBooking(id, status);
      setBookings(p => p.map(b => b.id === id ? {...b, status} : b));
      if (selBooking?.id === id) setSelBooking(p => ({...p, status}));
      if (status === "confirmed" && booking) {
        notify("⏳ Visszaigazolás és email küldés folyamatban...");
        const sent = await sendConfirmEmail({...booking, status: "confirmed"});
        if (EMAILJS_CONFIG.configured) {
          notify(sent
            ? `✅ Visszaigazolva! Email elküldve: ${booking.email}`
            : `⚠️ Visszaigazolva, de az email küldés sikertelen.`,
            sent ? "success" : "error"
          );
        } else {
          notify(`✅ Visszaigazolva!`);
        }
      } else if (status === "cancelled") {
        notify("Foglalás lemondva");
      }
    } catch (err) {
      console.error("Frissítési hiba:", err);
      notify("⚠️ Hiba a státusz frissítésekor!","error");
    }
  }

  // Elérhetőség badge a vendég nézethez
  function availBadge(typeId) {
    const free  = freeUnits(typeId, form.checkIn, form.checkOut, bookings);
    const total = ROOM_TYPES.find(t=>t.id===typeId)?.units||0;
    const icalBlock = isBlockedByIcal(typeId, form.checkIn, form.checkOut);
    if (free===0 || icalBlock) return <span className="avail-badge full">Foglalt</span>;
    if (free===1) return <span className="avail-badge low">Utolsó szabad!</span>;
    if (free<=Math.ceil(total/2)) return <span className="avail-badge low">Még {free} szabad</span>;
    return <span className="avail-badge free">Szabad ({free}/{total})</span>;
  }

  const selType = ROOM_TYPES.find(t=>t.id===form.typeId);
  const selPkg     = PACKAGES.find(p=>p.id===form.pkg);
  const nights     = diffDays(form.checkIn, form.checkOut) || 0;
  const wkndN      = countWeekendNights(form.checkIn, form.checkOut);
  // ── ÁRSZÁMÍTÁS (fő/éj alapon) ──────────────────────────────────────────────
  const totalPax   = form.adults + (form.kids3_12 || 0);
  // Szoba alap ár
  const roomPrice  = selType
    ? calcRoomTotal(selType.id, form.checkIn, form.checkOut, form.adults)
    : 0;
  // Ellátás felár
  const mealExtra  = (MEAL_PRICES[form.mealPlan] || 0) * totalPax * nights;
  // Jakuzzi felár
  const jacuzziExtra = calcJacuzziExtra(form.typeId, form.wantsJacuzzi, nights);
  // Gyermekfelár (3-12 év: 12 000 Ft/éj, ez a szoba árhoz adódik)
  const childExtra = calcChildTotal(
    selType?.id, form.checkIn, form.checkOut,
    form.kids3_12 || 0,
    (form.kids12_18_1room || 0) < 2 ? (form.kids12_18_1room || 0) : 0,
    (form.kids12_18_1room || 0) >= 2 ? 1 : 0
  );
  // Plusz szoba
  const extraRoomType  = ROOM_TYPES.find(t => t.id === form.extraRoomTypeId);
  const extraRoomPrice = (form.wantsExtraRoom && extraRoomType)
    ? calcRoomTotal(extraRoomType.id, form.checkIn, form.checkOut, 2) : 0;
  // Csomagár (2+ éjnél)
  const pkgPrice   = nights >= 2 ? getPackagePrice(form.typeId, nights) : null;
  // Végösszeg
  const rawTotal   = roomPrice + mealExtra + jacuzziExtra + childExtra + extraRoomPrice;
  const totalPrice = pkgPrice
    ? pkgPrice + jacuzziExtra + childExtra + extraRoomPrice  // csomagár esetén
    : rawTotal;
  const saving     = pkgPrice ? Math.max(0, rawTotal - pkgPrice) : 0;
  const disc       = discountLabel(nights);
  const rackPrice  = rawTotal;

  // ── VENDÉG NÉZET ──────────────────────────────────────────────────────────
  const GuestView = () => (
    <div>
      {dbError && (
        <div style={{background:"#fde8e8",border:"1px solid #a33",borderRadius:8,padding:14,marginBottom:16,color:"#a33",fontSize:13}}>
          ⚠️ {dbError}
        </div>
      )}
      {dbLoading && (
        <div style={{textAlign:"center",padding:40,color:"var(--earth)"}}>
          <div style={{fontSize:32,marginBottom:8}}>🌲</div>
          <p>Betöltés...</p>
        </div>
      )}
      {!dbLoading && <h2 className="sec-title">Szobafoglalás</h2>}
      <p className="sec-sub">Válassza ki szobatípusát és töltse ki adatait — visszaigazolást emailben küldünk.</p>
      <div className="steps">
        {["Szoba & időpont","Csomag","Adatok","Összesítő"].map((s,i)=>(
          <div key={i} className={`step ${form.step===i+1?"active":form.step>i+1?"done":""}`}
               onClick={()=>form.step>i+1&&setForm(f=>({...f,step:i+1}))}>
            <span className="step-n">{i+1}</span>{s}
          </div>
        ))}
      </div>

      {form.step===1 && (
        <div>
          <div className="form-panel" style={{maxWidth:480,marginBottom:24}}>
            <div className="form-row">
              <div className="fg">
                <label>Érkezés</label>
                <input type="date" value={form.checkIn} min={today()} onChange={e=>setForm(f=>({...f,checkIn:e.target.value}))} />
              </div>
              <div className="fg">
                <label>Távozás</label>
                <input type="date" value={form.checkOut} min={form.checkIn||today()} onChange={e=>setForm(f=>({...f,checkOut:e.target.value}))} />
              </div>
            </div>
            {/* Vendégszám – felnőttek + gyerekek korosztályonként */}
            <div style={{background:"var(--parchment)",borderRadius:8,padding:14,marginBottom:4}}>
              <div style={{fontSize:11,fontWeight:600,letterSpacing:1,textTransform:"uppercase",color:"var(--earth)",marginBottom:10}}>Vendégek</div>
              <div className="form-row" style={{marginBottom:10}}>
                <div className="fg" style={{margin:0}}>
                  <label>Felnőttek</label>
                  <select value={form.adults} onChange={e=>setForm(f=>({...f,adults:+e.target.value}))}>
                    {[1,2,3,4,5,6].map(n=><option key={n} value={n}>{n} fő</option>)}
                  </select>
                </div>
                <div className="fg" style={{margin:0}}>
                  <label>3–12 éves (+12 000 Ft/éj)</label>
                  <select value={form.kids3_12} onChange={e=>setForm(f=>({...f,kids3_12:+e.target.value}))}>
                    {[0,1,2,3].map(n=><option key={n} value={n}>{n === 0 ? "0 fő" : n+" fő"}</option>)}
                  </select>
                </div>
              </div>
              <div className="form-row" style={{marginBottom:6}}>
                <div className="fg" style={{margin:0}}>
                  <label>0–3 éves (ingyenes)</label>
                  <select value={form.kids0_3} onChange={e=>setForm(f=>({...f,kids0_3:+e.target.value}))}>
                    {[0,1,2].map(n=><option key={n} value={n}>{n === 0 ? "0 fő" : n+" fő – ingyenes"}</option>)}
                  </select>
                </div>
                <div className="fg" style={{margin:0}}>
                  <label>12–18 éves, saját szoba</label>
                  <select value={form.kids12_18_1room} onChange={e=>setForm(f=>({...f,kids12_18_1room:+e.target.value}))}>
                    <option value={0}>0 fő</option>
                    <option value={1}>1 fő – szobaár 60%</option>
                    <option value={2}>2 fő – szobaár 40%/fő</option>
                  </select>
                </div>
              </div>
              {(()=>{
                const adultRooms = Math.ceil(form.adults/2);
                const childRoom  = form.kids12_18_1room > 0 ? 1 : 0;
                const totalRooms = adultRooms + childRoom;
                const totalGuests= form.adults + form.kids3_12 + form.kids0_3 + form.kids12_18_1room;
                return (
                  <div style={{fontSize:11,color:"var(--earth)",marginTop:6,display:"flex",gap:14,flexWrap:"wrap"}}>
                    <span>Összesen: {totalGuests} fo</span>
                    <span>Szukseges szoba: min. {totalRooms}</span>
                    {form.kids0_3>0 && <span style={{color:"#2d6a2d"}}>{form.kids0_3} kiságy (ingyenes)</span>}
                  </div>
                );
              })()}
            </div>
            {nights>0 && <p style={{fontSize:12,color:"var(--earth)",marginTop:6}}>🌙 {nights} éjszaka</p>}
          </div>

          {["Parasztház","Vadászkastély"].map(building=>(
            <div key={building}>
              <div className="building-lbl">{building==="Parasztház"?"🏡 Parasztház":"🏰 Vadászkastély"}</div>
              <div className="types-grid">
                {ROOM_TYPES.filter(t=>t.building===building).map(type=>{
                  const free    = freeUnits(type.id,form.checkIn,form.checkOut,bookings);
                  // Csak akkor unavail ha nincs szabad szoba – vendégszám NEM zárja ki
                  const unavail = free===0;
                  return (
                    <div key={type.id}
                         className={`type-card ${form.typeId===type.id?"chosen":""} ${unavail?"unavail":""}`}
                         onClick={()=>!unavail&&setForm(f=>({...f,typeId:type.id}))}>
                      <div className="type-icon">{type.icon}</div>
                      <div className="type-building">{type.building}</div>
                      <div className="type-name">{type.name}</div>
                      <div className="type-desc">{type.desc}</div>
                      <div className="amenity-list">{type.amenities.map(a=><span key={a} className="amenity">{a}</span>)}</div>
                      <div className="type-footer">
                        <div>
                          <div className="type-price">
                            {fmtPrice(PACKAGE_PRICES[type.id]?.one_night_wd || 0)}<span>/éj</span>
                          </div>
                          <div style={{fontSize:10,color:"var(--earth)",marginTop:2}}>
                            max {type.capacity} fő · hétvégén +20% · 1 főre −25%
                          </div>
                          <div style={{fontSize:10,color:"#2d6a2d",marginTop:2,fontWeight:600}}>
                            2 éjtől −8% · 3 éjtől −10%
                          </div>
                        </div>
                        {availBadge(type.id)}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}

          {/* ── PLUSZ SZOBA AJÁNLAT ── */}
          {form.typeId && nights > 0 && (() => {
            const needsExtra = Math.ceil(form.adults/2) > 1 || form.kids12_18_1room > 0;
            const freeTypes  = ROOM_TYPES.filter(t =>
              t.id !== "PH-HAZI" &&
              freeUnits(t.id, form.checkIn, form.checkOut, bookings) > 0
            );
            if (!needsExtra && !form.wantsExtraRoom) return null;
            return (
              <div style={{
                background:"var(--white)",border:"2px solid rgba(45,74,30,0.2)",
                borderRadius:10,padding:20,marginTop:8
              }}>
                <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",flexWrap:"wrap",gap:12}}>
                  <div>
                    <div style={{fontFamily:"Playfair Display,serif",fontSize:16,color:"var(--forest)",marginBottom:4}}>
                      🛏️ Plusz szoba hozzáadása
                    </div>
                    <div style={{fontSize:12,color:"var(--earth)"}}>
                      {needsExtra
                        ? `A létszám alapján ajánlott egy második szoba.`
                        : "Szeretne még egy szobát hozzáadni?"}
                    </div>
                  </div>
                  <div style={{display:"flex",gap:8}}>
                    <button
                      className={`btn btn-sm ${form.wantsExtraRoom?"btn-primary":"btn-outline"}`}
                      onClick={()=>setForm(f=>({...f,wantsExtraRoom:true,extraRoomTypeId:f.extraRoomTypeId||freeTypes[0]?.id||""}))}>
                      + Igen, kérek
                    </button>
                    {form.wantsExtraRoom && (
                      <button className="btn btn-sm btn-danger"
                        onClick={()=>setForm(f=>({...f,wantsExtraRoom:false,extraRoomTypeId:""}))}>
                        Mégse
                      </button>
                    )}
                  </div>
                </div>

                {form.wantsExtraRoom && (
                  <div style={{marginTop:16,borderTop:"1px solid rgba(90,62,27,0.1)",paddingTop:16}}>
                    <div style={{fontSize:11,fontWeight:600,letterSpacing:1,textTransform:"uppercase",color:"var(--earth)",marginBottom:10}}>
                      Válasszon szobatípust a plusz szobához:
                    </div>
                    <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fill,minmax(220px,1fr))",gap:10}}>
                      {freeTypes.map(type => {
                        const pp      = PACKAGE_PRICES[type.id];
                        const oneNight= pp?.one_night_wd || 0;
                        const total   = calcRoomTotal(type.id, form.checkIn, form.checkOut);
                        const isChosen= form.extraRoomTypeId === type.id;
                        return (
                          <div key={type.id}
                            onClick={()=>setForm(f=>({...f,extraRoomTypeId:type.id}))}
                            style={{
                              background: isChosen ? "#f0f5ec" : "var(--parchment)",
                              border:`2px solid ${isChosen?"var(--forest)":"rgba(90,62,27,0.15)"}`,
                              borderRadius:8,padding:14,cursor:"pointer",transition:"all .2s"
                            }}>
                            <div style={{display:"flex",alignItems:"center",gap:8,marginBottom:6}}>
                              <span style={{fontSize:20}}>{type.icon}</span>
                              <div>
                                <div style={{fontSize:13,fontWeight:600,color:"var(--forest)"}}>{type.name}</div>
                                <div style={{fontSize:10,color:"var(--earth)"}}>{type.building} · max {type.capacity} fő</div>
                              </div>
                            </div>
                            <div style={{fontSize:14,fontWeight:700,color:"var(--bark)"}}>
                              {fmtPrice(total)}
                              <span style={{fontSize:10,fontWeight:400,color:"var(--earth)"}}> / {nights} éj</span>
                            </div>
                            {freeUnits(type.id,form.checkIn,form.checkOut,bookings) === 1 && (
                              <div style={{fontSize:9,color:"#a06000",marginTop:3,fontWeight:600}}>⚠️ Utolsó szabad!</div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            );
          })()}

          {/* Franciaágyas opció – csak PH-1A esetén, ha van szabad PH-2A */}
          {form.typeId === "PH-1A" && (() => {
            const freePH2A = freeUnits("PH-2A", form.checkIn, form.checkOut, bookings, null, roomBlocks);
            const canFrench = freePH2A > 0;
            return (
              <div style={{
                background:"var(--white)",
                border:`2px solid ${form.wantsFrenchBed ? "var(--forest)" : "rgba(90,62,27,.15)"}`,
                borderRadius:10,padding:16,marginTop:8
              }}>
                <div style={{fontSize:11,fontWeight:600,letterSpacing:1,textTransform:"uppercase",color:"var(--earth)",marginBottom:10}}>
                  Elrendezés
                </div>
                <div style={{display:"flex",gap:10,flexWrap:"wrap"}}>
                  {/* 1 fős — mindig elérhető */}
                  <div onClick={()=>setForm(f=>({...f,wantsFrenchBed:false,adults:1}))} style={{
                    flex:1,minWidth:120,padding:"12px 14px",borderRadius:8,cursor:"pointer",textAlign:"center",
                    border:`2px solid ${!form.wantsFrenchBed?"var(--forest)":"rgba(90,62,27,.15)"}`,
                    background:!form.wantsFrenchBed?"#f0f5ec":"var(--parchment)",
                  }}>
                    <div style={{fontSize:20,marginBottom:4}}>🛏️</div>
                    <div style={{fontSize:12,fontWeight:600,color:"var(--forest)"}}>Egyágyas</div>
                    <div style={{fontSize:10,color:"var(--earth)",marginTop:2}}>1 fő</div>
                    <div style={{fontSize:11,fontWeight:700,color:"var(--bark)",marginTop:4}}>{fmtPrice(14000)}/éj</div>
                  </div>
                  {/* Franciaágyas — csak ha van szabad PH-2A */}
                  <div onClick={()=>canFrench && setForm(f=>({...f,wantsFrenchBed:true,adults:2}))}
                    style={{
                      flex:1,minWidth:120,padding:"12px 14px",borderRadius:8,
                      cursor:canFrench?"pointer":"not-allowed",textAlign:"center",
                      border:`2px solid ${form.wantsFrenchBed?"var(--forest)":canFrench?"rgba(90,62,27,.15)":"rgba(90,62,27,.07)"}`,
                      background:form.wantsFrenchBed?"#f0f5ec":canFrench?"var(--parchment)":"rgba(90,62,27,.03)",
                      opacity:canFrench?1:.45,
                    }}>
                    <div style={{fontSize:20,marginBottom:4}}>🛏️🛏️</div>
                    <div style={{fontSize:12,fontWeight:600,color:"var(--forest)"}}>Franciaágyas</div>
                    <div style={{fontSize:10,color:"var(--earth)",marginTop:2}}>
                      {canFrench ? "2 fő · ágy átrendezéssel" : "Nem elérhető — PH tele"}
                    </div>
                    <div style={{fontSize:11,fontWeight:700,color:"var(--bark)",marginTop:4}}>{fmtPrice(28000)}/éj</div>
                  </div>
                </div>
                {form.wantsFrenchBed && (
                  <div style={{marginTop:10,fontSize:11,color:"var(--gold)",background:"rgba(200,150,12,.08)",padding:"8px 12px",borderRadius:6}}>
                    ⚠️ Franciaágyas elrendezés: 1 ágy átkerül a szomszéd szobából. A menedzser gondoskodik róla érkezés előtt.
                  </div>
                )}
              </div>
            );
          })()}

          {/* Jakuzzi opció – csak VK-4T esetén, 2+ éjtől */}
          {form.typeId === "VK-4T" && nights >= 2 && (
            <div style={{
              background:"var(--white)",border:`2px solid ${form.wantsJacuzzi?"var(--forest)":"rgba(90,62,27,0.15)"}`,
              borderRadius:10,padding:16,marginTop:8,cursor:"pointer",transition:"all .2s"
            }} onClick={()=>setForm(f=>({...f,wantsJacuzzi:!f.wantsJacuzzi}))}>
              <div style={{display:"flex",alignItems:"center",justifyContent:"space-between"}}>
                <div style={{display:"flex",alignItems:"center",gap:12}}>
                  <span style={{fontSize:28}}>🛁</span>
                  <div>
                    <div style={{fontFamily:"Playfair Display,serif",fontSize:15,color:"var(--forest)",fontWeight:600}}>
                      Jakuzzi a teraszon
                    </div>
                    <div style={{fontSize:12,color:"var(--earth)"}}>
                      +{fmtPrice(6500)}/éj · kizárólag a teraszos prémium szobához
                    </div>
                    <div style={{fontSize:11,color:"#2d6a2d",marginTop:2}}>
                      {nights} éjre összesen: +{fmtPrice(6500 * nights)}
                    </div>
                  </div>
                </div>
                <div style={{
                  width:28,height:28,borderRadius:"50%",border:`2px solid ${form.wantsJacuzzi?"var(--forest)":"rgba(90,62,27,0.3)"}`,
                  background:form.wantsJacuzzi?"var(--forest)":"transparent",
                  display:"flex",alignItems:"center",justifyContent:"center",color:"#fff",fontSize:14,flexShrink:0
                }}>{form.wantsJacuzzi?"✓":""}</div>
              </div>
            </div>
          )}

          <div className="btn-row">
            <button className="btn btn-primary" onClick={()=>{
              if (!form.typeId) return notify("Kérjük, válasszon szobatípust!","error");
              if (!nights)      return notify("Kérjük, adja meg az érkezés és távozás dátumát!","error");
              if (form.wantsExtraRoom && !form.extraRoomTypeId) return notify("Kérjük, válasszon típust a plusz szobához!","error");
              setForm(f=>({...f,step:2}));
            }}>Tovább →</button>
          </div>
        </div>
      )}

      {form.step===2 && (() => {
        const nights  = diffDays(form.checkIn, form.checkOut) || 2;
        const wkndN   = countWeekendNights(form.checkIn, form.checkOut);
        const selType = ROOM_TYPES.find(t => t.id === form.typeId);
        // Csak azok a csomagok látszanak, amelyek kompatibilisek a választott szobatípussal
        // 1 éjszakánál csak reggeli/félpanzió opció, 2+ éjnél teljes választék
        const ONE_NIGHT_PKGS = ["paros_std", "paros_ph"]; // ezeknél csak szállás+ellátás
        const visiblePkgs = PACKAGES.filter(p => {
          if (!p.forTypes || !p.forTypes.includes(form.typeId)) return false;
          if (nights === 1 && !ONE_NIGHT_PKGS.includes(p.id)) return false;
          return true;
        });
        return (
          <div>
            <p style={{fontSize:13,color:"var(--earth)",marginBottom:20,fontStyle:"italic"}}>
              {nights} éjszaka · {wkndN > 0 ? `${wkndN} hétvégi (+20%)` : "hétköznap"} · {selType?.name}
            </p>
            <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fill,minmax(300px,1fr))",gap:14,marginBottom:20}}>
              {visiblePkgs.map(pkg => {
                const pkgPrice = getPkgPrice(pkg, nights, wkndN);
                const isChosen = form.pkg === pkg.id;
                const saving   = pkg.separateValue && pkgPrice ? pkg.separateValue - pkgPrice : null;
                return (
                  <div key={pkg.id}
                    onClick={() => setForm(f=>({...f, pkg: pkg.id}))}
                    style={{
                      background: isChosen ? "#f0f5ec" : "var(--white)",
                      border: `2px solid ${isChosen ? "var(--forest)" : "rgba(90,62,27,0.15)"}`,
                      borderRadius: 10,
                      padding: "20px 22px",
                      cursor: "pointer",
                      transition: "all .2s",
                      position: "relative",
                      boxShadow: isChosen ? "0 4px 16px rgba(45,74,30,0.12)" : "0 2px 8px rgba(44,36,21,0.08)",
                    }}>
                    {/* Badge */}
                    {pkg.badge && (
                      <div style={{position:"absolute",top:14,right:14,background:"var(--gold)",color:"var(--bark)",fontSize:9,padding:"3px 8px",borderRadius:10,fontWeight:700,letterSpacing:1}}>
                        {pkg.badge}
                      </div>
                    )}
                    {/* Fejléc */}
                    <div style={{display:"flex",alignItems:"center",gap:10,marginBottom:8}}>
                      <span style={{fontSize:24}}>{pkg.icon}</span>
                      <div>
                        <div style={{fontFamily:"Playfair Display,serif",fontSize:17,color:"var(--forest)",fontWeight:600}}>{pkg.name}</div>
                        <div style={{fontSize:11,color:"var(--earth)"}}>{pkg.subtitle}</div>
                      </div>
                    </div>
                    {/* Ár */}
                    {pkg.id !== "csapat" ? (
                      <div style={{margin:"12px 0",padding:"10px 14px",background:"var(--parchment)",borderRadius:6}}>
                        {(() => {
                          const total   = calcRoomTotal(form.typeId, form.checkIn, form.checkOut);
                          const rack    = calcRackRate(form.typeId, form.checkIn, form.checkOut);
                          const saving  = Math.max(0, rack - total);
                          const disc    = discountLabel(nights);
                          const pp      = PACKAGE_PRICES[form.typeId];
                          return <>
                            <div style={{display:"flex",alignItems:"baseline",gap:6}}>
                              <span style={{fontFamily:"Playfair Display,serif",fontSize:26,color:"var(--bark)",fontWeight:600}}>
                                {fmtPrice(total)}
                              </span>
                              <span style={{fontSize:11,color:"var(--earth)"}}>/ {nights} éj · összesen</span>
                            </div>
                            {disc && (
                              <div style={{fontSize:11,color:"#2d6a2d",marginTop:4,fontWeight:600}}>
                                🎯 {disc} kedvezmény ({nights} éjszaka)
                                {saving > 0 && <span> · megtakarítás: {fmtPrice(saving)}</span>}
                              </div>
                            )}
                            <div style={{fontSize:10,color:"var(--earth)",marginTop:4,opacity:.8}}>
                              1 éj: {fmtPrice(pp?.one_night_wd || 0)} Ft
                              {wkndN > 0 && <span> · {wkndN} hétvégi éj (+20%) benne</span>}
                            </div>
                          </>;
                        })()}
                      </div>
                    ) : (
                      <div style={{margin:"12px 0",padding:"10px 14px",background:"var(--parchment)",borderRadius:6}}>
                        <div style={{fontSize:13,color:"var(--earth)",fontStyle:"italic"}}>Egyedi ajánlat kérés szükséges</div>
                      </div>
                    )}
                    {/* Értéktételek */}
                    <ul style={{listStyle:"none",padding:0,margin:0}}>
                      {pkg.valueItems.map((item,i) => (
                        <li key={i} style={{display:"flex",justifyContent:"space-between",alignItems:"center",padding:"4px 0",borderBottom:"1px solid rgba(90,62,27,0.07)",fontSize:12}}>
                          <span style={{color:"var(--bark)"}}>✓ {item.label}</span>
                          {item.value && <span style={{color:"var(--earth)",fontSize:11,opacity:.7}}>{fmtPrice(item.value)}</span>}
                        </li>
                      ))}
                    </ul>
                    {/* Megjegyzés */}
                    {pkg.note && (
                      <div style={{marginTop:10,fontSize:11,color:"var(--earth)",fontStyle:"italic",borderTop:"1px solid rgba(90,62,27,0.1)",paddingTop:8}}>
                        ℹ {pkg.note}
                      </div>
                    )}
                    {/* Kiválasztás jelző */}
                    {isChosen && (
                      <div style={{marginTop:12,textAlign:"center",color:"var(--forest)",fontSize:12,fontWeight:600}}>
                        ✓ Kiválasztva
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            <div className="btn-row">
              <button className="btn btn-outline" onClick={()=>setForm(f=>({...f,step:1}))}>← Vissza</button>
              <button className="btn btn-primary" onClick={()=>{
                if(!form.pkg) return notify("Kérjük, válasszon csomagot!","error");
                const selPkg = PACKAGES.find(p=>p.id===form.pkg);
                if(selPkg?.id==="csapat") {
                  window.location.href="mailto:info@malomerdo.hu?subject=Csapatépítő ajánlatkérés";
                  return;
                }
                setForm(f=>({...f,step:3}));
              }}>Tovább →</button>
            </div>
          </div>
        );
      })()}

      {form.step===3 && (
        <div className="form-panel" style={{maxWidth:520}}>
          <div className="form-row">
            <div className="fg"><label>Teljes név *</label><input value={form.name} onChange={e=>setForm(f=>({...f,name:e.target.value}))} placeholder="Kovács János" /></div>
            <div className="fg"><label>Email *</label><input type="email" value={form.email} onChange={e=>setForm(f=>({...f,email:e.target.value}))} placeholder="email@example.hu" /></div>
          </div>
          <div className="fg"><label>Telefonszám</label><input value={form.phone} onChange={e=>setForm(f=>({...f,phone:e.target.value}))} placeholder="+36 30 123 4567" /></div>
          <div className="fg"><label>Megjegyzés</label><textarea value={form.note} onChange={e=>setForm(f=>({...f,note:e.target.value}))} placeholder="Különleges igények, allergia, kiságy kérés..." /></div>
          <div className="btn-row">
            <button className="btn btn-outline" onClick={()=>setForm(f=>({...f,step:2}))}>← Vissza</button>
            <button className="btn btn-primary" onClick={()=>setForm(f=>({...f,step:4}))}>Összesítő →</button>
          </div>
        </div>
      )}

      {form.step===4 && selType && (
        <div className="form-panel" style={{maxWidth:520}}>
          <h3 style={{fontFamily:"Playfair Display,serif",color:"var(--forest)",marginBottom:14}}>Foglalás összesítője</h3>
          <div className="summary-box">
            {[
              ["Szobatípus",  `${selType.icon} ${selType.name}`],
              ["Épület",      selType.building],
              ["Max kapacitás",`${selType.capacity} fő`],
              ["Érkezés",     fmtDate(form.checkIn)],
              ["Távozás",     fmtDate(form.checkOut)],
              ["Éjszakák",    `${nights} éj (ebből ${countWeekendNights(form.checkIn,form.checkOut)} hétvégi)`],
              ["Felnőttek",   `${form.adults} fő`],
              ["0–3 éves",    form.kids0_3 > 0 ? `${form.kids0_3} fő (ingyenes)` : "–"],
              ["3–12 éves",   form.kids3_12 > 0 ? `${form.kids3_12} fő (+${fmtPrice(form.kids3_12 * 12000 * nights)})` : "–"],
              ["12–18 éves",  form.kids12_18_1room > 0 ? `${form.kids12_18_1room} fő, saját szoba` : "–"],
              ["Csomag",      `${selPkg?.icon} ${selPkg?.name}`],
              ["Vendég neve", form.name],
              ["Email",       form.email],
            ].map(([l,v])=><div key={l} className="sum-row"><span>{l}</span><span>{v}</span></div>)}
            {(childExtra > 0 || mealExtra !== 0 || jacuzziExtra > 0) && (
              <div className="sum-row">
                <span>Szoba ár ({adultRooms} szoba)</span>
                <span>{fmtPrice(roomPriceFinal)}</span>
              </div>
            )}
            {mealExtra !== 0 && (
              <div className="sum-row">
                <span>Ellátás ({form.mealPlan==="none"?"Reggeli nélkül":form.mealPlan==="halfboard"?"Félpanzió":"Reggeli"})</span>
                <span style={{color:mealExtra<0?"#2d6a2d":"var(--bark)"}}>{mealExtra>0?"+":""}{fmtPrice(mealExtra)}</span>
              </div>
            )}
            {jacuzziExtra > 0 && (
              <div className="sum-row">
                <span>🛁 Jakuzzi ({nights} éj)</span>
                <span>+{fmtPrice(jacuzziExtra)}</span>
              </div>
            )}
            {childExtra > 0 && (
              <div className="sum-row">
                <span>Gyermekfelár</span>
                <span>+{fmtPrice(childExtra)}</span>
              </div>
            )}
            {extraRoomPrice > 0 && (
              <div className="sum-row">
                <span>Plusz szoba ({extraRoomType?.icon} {extraRoomType?.name})</span>
                <span>+{fmtPrice(extraRoomPrice)}</span>
              </div>
            )}
            <div className="sum-row sum-total">
              <span>Teljes ár {disc ? `(${disc} kedvezmény)` : ""}</span>
              <span style={{color:"var(--gold)"}}>
                {selPkg?.id === "csapat" ? "Egyedi ajánlat" : fmtPrice(totalPrice)}
              </span>
            </div>
            {saving > 0 && (
              <div className="sum-row" style={{color:"#2d6a2d",fontWeight:600,fontSize:13}}>
                <span>🎯 Megtakarítás ({nights} éjszaka miatt)</span>
                <span>{fmtPrice(saving)}</span>
              </div>
            )}
          </div>
          <p style={{fontSize:11,color:"var(--earth)",marginBottom:14}}>* A végleges árat a panzió visszaigazolásában közli. Státusz: <strong>Függőben</strong></p>
          <div className="btn-row">
            <button className="btn btn-outline" onClick={()=>setForm(f=>({...f,step:3}))}>← Módosítás</button>
            <button className="btn btn-gold" onClick={submitBooking}>✓ Foglalás véglegesítése</button>
          </div>
        </div>
      )}
    </div>
  );

  // ── MENEDZSER BEJELENTKEZÉS ──────────────────────────────────────────────
  // ── MENEDZSER MODAL ──────────────────────────────────────────────────────
  const MgLoginModal = () => {
    if (!showMgLogin) return null;
    return (
      <div className="overlay" onClick={e=>{ if(e.target===e.currentTarget){setShowMgLogin(false);setMgPwInput("");setMgPwError(false);}}}>
        <div style={{
          background:"var(--white)",borderRadius:12,padding:"40px 44px",
          maxWidth:380,width:"100%",boxShadow:"0 16px 48px rgba(0,0,0,0.25)",textAlign:"center"
        }}>
          <div style={{fontSize:48,marginBottom:12}}>🔒</div>
          <h2 style={{fontFamily:"Playfair Display,serif",color:"var(--forest)",fontSize:22,marginBottom:6}}>
            Menedzseri belépés
          </h2>
          <p style={{fontSize:12,color:"var(--earth)",marginBottom:24,lineHeight:1.6}}>
            Csak a panzió munkatársai számára.
          </p>
          <div className="fg" style={{textAlign:"left",marginBottom:14}}>
            <label>Belépési kód</label>
            <input
              type="password"
              value={mgPwInput}
              onChange={e=>{setMgPwInput(e.target.value);setMgPwError(false);}}
              onKeyDown={e=>e.key==="Enter"&&handleMgLogin()}
              placeholder="••••••••"
              autoFocus
              style={{borderColor:mgPwError?"#a33":undefined,background:mgPwError?"#fff5f5":undefined}}
            />
            {mgPwError && <div style={{color:"#a33",fontSize:12,marginTop:5}}>⚠️ Hibás kód — próbálja újra.</div>}
          </div>
          <div style={{display:"flex",gap:10}}>
            <button className="btn btn-outline" onClick={()=>{setShowMgLogin(false);setMgPwInput("");setMgPwError(false);}} style={{flex:1}}>Mégse</button>
            <button className="btn btn-primary" onClick={handleMgLogin} style={{flex:2}}>Belépés →</button>
          </div>
        </div>
      </div>
    );
  };

  const MgLoginView = () => (
    <div style={{display:"flex",alignItems:"center",justifyContent:"center",minHeight:"60vh"}}>
      <div style={{textAlign:"center",color:"var(--earth)"}}>
        <div style={{fontSize:48,marginBottom:16}}>🔒</div>
        <p style={{fontSize:14}}>Menedzseri hozzáférés szükséges.</p>
        <button className="btn btn-primary" onClick={()=>setShowMgLogin(true)} style={{marginTop:16}}>Belépés</button>
      </div>
    </div>
  );

  // ── MENEDZSER NÉZET ───────────────────────────────────────────────────────
  const confirmed = bookings.filter(b=>b.status==="confirmed").length;
  const pending   = bookings.filter(b=>b.status==="pending").length;
  const cancelled = bookings.filter(b=>b.status==="cancelled").length;
  // Revenue: a tárolt totalPrice-ból (tartalmazza gyerekfelárat és extra szobát is)
  const revenue = bookings
    .filter(b=>b.status==="confirmed")
    .reduce((s,b)=> s + (b.totalPrice || calcRoomTotal(b.typeId, b.checkIn, b.checkOut)), 0);
  const filtered  = bookings.filter(b=>mgFilter==="all"||b.status===mgFilter);

  // ── MENEDZSERI MODULOK: ACTIONS ─────────────────────────────────────────────
  async function saveEvent() {
    if (!eventForm.date) return notify("Add meg a dátumot!","error");
    const newE = {
      id: "EVT"+Date.now(),
      type: eventForm.type,
      date: eventForm.date,
      arrival_time: eventForm.arrival_time||null,
      guests: +eventForm.guests||0,
      event_type: eventForm.type==="rendezvenyhaz" ? eventForm.event_type : null,
      catering:   eventForm.type==="rendezvenyhaz" ? eventForm.catering   : null,
      price:      eventForm.type==="rendezvenyhaz" ? 180000 : null,
      program_type: eventForm.type==="program" ? eventForm.program_type : null,
      note: eventForm.note||null,
      status:"confirmed",
    };
    try {
      await sbInsertEvent(newE);
      setEvents(p=>[...p,newE]);
      setShowEventForm(false);
      setEventForm({type:"rendezvenyhaz",date:"",arrival_time:"",guests:50,event_type:"eskuvo",catering:"eskuvoi",price:180000,note:"",program_type:"borkostolo_hely"});
      notify("✅ Bejegyzés mentve!");
    } catch(e) { notify("Hiba: "+e.message,"error"); }
  }

  async function deleteEvent(id) {
    try { await sbDeleteEvent(id); setEvents(p=>p.filter(e=>e.id!==id)); notify("Törölve."); }
    catch(e) { notify("Hiba","error"); }
  }

  async function saveRoomBlock() {
    if (!blockForm.date_from||!blockForm.date_to) return notify("Add meg a dátumokat!","error");
    const newB = { id:"BLK"+Date.now(), ...blockForm };
    try {
      await sbInsertRoomBlock(newB);
      setRoomBlocks(p=>[...p,newB]);
      setShowBlockForm(false);
      setBlockForm({room_type_id:"VK-STD",date_from:"",date_to:"",reason:"karbantartas",note:""});
      notify("✅ Szobalezárás mentve!");
    } catch(e) { notify("Hiba: "+e.message,"error"); }
  }

  async function deleteRoomBlock(id) {
    try { await sbDeleteRoomBlock(id); setRoomBlocks(p=>p.filter(b=>b.id!==id)); notify("Törölve."); }
    catch(e) { notify("Hiba","error"); }
  }

  async function saveMeal() {
    if (!mealForm.date||!mealForm.guests) return notify("Add meg a dátumot és a létszámot!","error");
    const newM = { id:"MEL"+Date.now(), ...mealForm, guests:+mealForm.guests };
    try {
      await sbInsertMeal(newM);
      setMeals(p=>[newM,...p]);
      setShowMealForm(false);
      setMealForm({type:"reggeli",date:"",guests:2,arrival_time:"",note:"",created_by:"pultos"});
      notify("✅ Étkezés rögzítve!");
    } catch(e) { notify("Hiba: "+e.message,"error"); }
  }

  async function deleteMeal(id) {
    try { await sbDeleteMeal(id); setMeals(p=>p.filter(m=>m.id!==id)); notify("Törölve."); }
    catch(e) { notify("Hiba","error"); }
  }

  const ManagerView = () => (
    <div>
      <h2 className="sec-title">Menedzseri felület</h2>

      {/* TAB NAVIGÁCIÓ */}
      <div style={{display:"flex",gap:4,flexWrap:"wrap",marginBottom:20,borderBottom:"2px solid var(--parchment)",paddingBottom:0}}>
        {[
          ["bookings","📋 Foglalások"],
          ["events","🎪 Rendezvényház"],
          ["programs","🍷 Programok"],
          ["blocks","🔒 Szobalezárás"],
          ["meals","🍳 Étkezések"],
        ].map(([id,label])=>(
          <button key={id} onClick={()=>setMgTab(id)} style={{
            padding:"8px 16px",border:"none",background:"none",cursor:"pointer",
            fontSize:12,fontWeight:600,letterSpacing:.5,
            color:mgTab===id?"var(--forest)":"var(--earth)",
            borderBottom:mgTab===id?"2px solid var(--forest)":"2px solid transparent",
            marginBottom:-2,transition:"all .2s",
          }}>{label}</button>
        ))}
      </div>

      {/* ── TAB: FOGLALÁSOK ── */}
      {mgTab==="bookings" && <div>
      <div className="stats-row">
        <div className="stat"><div className="stat-n">{bookings.length}</div><div className="stat-l">Összes foglalás</div></div>
        <div className="stat"><div className="stat-n" style={{color:"var(--gold)"}}>{pending}</div><div className="stat-l">Függőben</div></div>
        <div className="stat"><div className="stat-n" style={{color:"var(--forest)"}}>{confirmed}</div><div className="stat-l">Visszaigazolt</div></div>
        <div className="stat"><div className="stat-n" style={{color:"var(--red)"}}>{cancelled}</div><div className="stat-l">Lemondott</div></div>
        <div className="stat"><div className="stat-n" style={{fontSize:17}}>{fmtPrice(revenue)}</div><div className="stat-l">Bevétel</div></div>
      </div>

      {/* ── iCAL SZINKRON PANEL ── */}
      <div className="ical-panel">
        <h3>🔄 iCal szinkronizáció</h3>
        <p className="ical-sub">Kösd össze Booking.com és Szallas.hu naptáradat — a külső foglalások automatikusan blokkolják a szobákat.</p>

        <div className="ical-form">
          <div className="fg" style={{margin:0}}>
            <label>Megnevezés</label>
            <input value={icalForm.label} onChange={e=>setIcalForm(f=>({...f,label:e.target.value}))} placeholder="pl. Booking.com – Kétágyas" />
          </div>
          <div className="fg" style={{margin:0}}>
            <label>Szobatípus</label>
            <select value={icalForm.typeId} onChange={e=>setIcalForm(f=>({...f,typeId:e.target.value}))}>
              {ROOM_TYPES.map(t=><option key={t.id} value={t.id}>{t.icon} {t.name}</option>)}
            </select>
          </div>
          <div className="fg" style={{margin:0}}>
            <label>iCal URL</label>
            <input value={icalForm.url} onChange={e=>setIcalForm(f=>({...f,url:e.target.value}))} placeholder="https://admin.booking.com/ical/..." />
          </div>
          <button className="btn btn-primary btn-sm" onClick={addIcalFeed} style={{whiteSpace:"nowrap"}}>+ Hozzáad</button>
        </div>

        <div className="ical-feeds">
          {icalFeeds.length===0 && <div className="ical-empty">Még nincs iCal feed beállítva.<br/>Add hozzá a Booking.com vagy Szallas.hu iCal linkjét fentebb.</div>}
          {icalFeeds.map(feed=>(
            <div key={feed.id} className="ical-feed-row">
              <div className="ical-feed-info">
                <div className="ical-feed-label">{ROOM_TYPES.find(t=>t.id===feed.typeId)?.icon} {feed.label}</div>
                <div className="ical-feed-url">{feed.url}</div>
                <div style={{fontSize:10,color:"var(--earth)",marginTop:2}}>Utolsó szinkron: {feed.lastSync||"–"} · {feed.blocks?.length||0} foglalás</div>
              </div>
              <span className={`ical-status ${feed.status}`}>
                {feed.status==="ok"?"✓ OK":feed.status==="error"?"✗ Hiba":"–"}
              </span>
              <button className="btn btn-danger btn-sm" onClick={()=>removeIcalFeed(feed.id)}>Törlés</button>
            </div>
          ))}
        </div>

        {icalFeeds.length>0 && (
          <div style={{marginTop:14}}>
            <button className="btn btn-primary" onClick={syncAllFeeds} disabled={icalLoading}>
              {icalLoading ? <span><span className="spinning">⟳</span> Szinkronizálás...</span> : "⟳ Szinkronizálás most"}
            </button>
            {icalBlocks.length>0 && <span style={{marginLeft:12,fontSize:12,color:"var(--earth)"}}>🔒 {icalBlocks.length} külső foglalás aktív</span>}
          </div>
        )}

        <div style={{marginTop:14,padding:"10px 14px",background:"#fffae8",borderRadius:6,fontSize:12,color:"#7a5c2e",borderLeft:"3px solid var(--gold)"}}>
          <strong>Hogyan szerezd meg az iCal URL-t?</strong><br/>
          <strong>Booking.com:</strong> Extranet → Naptár → Naptár szinkronizálása → iCal URL másolása<br/>
          <strong>Szallas.hu:</strong> Szálláskezelő → Naptár → Exportálás → iCal link
        </div>
      </div>

      <h3 style={{fontFamily:"Playfair Display,serif",color:"var(--forest)",marginBottom:10,fontSize:16}}>
        Szabad szobák — ma ({fmtDate(today())})
      </h3>
      <div className="cap-row">
        {ROOM_TYPES.map(type=>{
          const free = freeUnits(type.id, today(), dateStr(addDays(new Date(),1)), bookings);
          const pct  = ((type.units-free)/type.units)*100;
          const barColor = pct>=100?"#a33":pct>=60?"#c8960c":"#2d6a2d";
          return (
            <div key={type.id} className="cap-card">
              <div className="cap-label">{type.building}</div>
              <div className="cap-name">{type.icon} {type.name}</div>
              <div className="cap-bar-bg"><div className="cap-bar" style={{width:`${pct}%`,background:barColor}}/></div>
              <div className="cap-nums">
                <span style={{color:barColor,fontWeight:600}}>{free} szabad / {type.units} db</span>
                <span>{Math.round(pct)}% foglalt</span>
              </div>
            </div>
          );
        })}
      </div>

      <div className="filter-row">
        {[["all","Összes"],["pending","Függőben"],["confirmed","Visszaigazolt"],["cancelled","Lemondott"]].map(([v,l])=>(
          <button key={v} className={`f-btn ${mgFilter===v?"active":""}`} onClick={()=>setMgFilter(v)}>{l}</button>
        ))}
      </div>
      <div style={{overflowX:"auto"}}>
        <table className="tbl">
          <thead><tr><th>Azonosító</th><th>Vendég</th><th>Szobatípus</th><th>Érkezés</th><th>Távozás</th><th>Státusz</th><th>Műveletek</th></tr></thead>
          <tbody>
            {filtered.length===0 && <tr><td colSpan={7} style={{textAlign:"center",color:"var(--earth)",padding:28}}>Nincs találat</td></tr>}
            {filtered.map(b=>{
              const type=ROOM_TYPES.find(t=>t.id===b.typeId);
              return (
                <tr key={b.id}>
                  <td><strong>{b.id}</strong></td>
                  <td><div>{b.guest}</div><div style={{fontSize:10,color:"var(--earth)"}}>{b.email}</div></td>
                  <td><div>{type?.icon} {type?.name}</div><div style={{fontSize:10,color:"var(--earth)"}}>{type?.building} · max {type?.capacity} fő</div></td>
                  <td>{fmtDate(b.checkIn)}</td>
                  <td>{fmtDate(b.checkOut)}</td>
                  <td><span className="s-badge" style={{background:STATUS_COLOR[b.status]}}>{STATUS_LABEL[b.status]}</span></td>
                  <td>
                    <div style={{display:"flex",gap:5,flexWrap:"wrap"}}>
                      <button className="btn btn-sm btn-outline" onClick={()=>setSelBooking(b)}>Részletek</button>
                      {b.status==="pending"    && <button className="btn btn-sm btn-primary" onClick={()=>updateStatus(b.id,"confirmed")}>✓</button>}
                      {b.status!=="cancelled"  && <button className="btn btn-sm btn-danger"  onClick={()=>updateStatus(b.id,"cancelled")}>✗</button>}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      </div>}

      {/* ── TAB: RENDEZVÉNYHÁZ ── */}
      {mgTab==="events" && <div>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:16}}>
          <div>
            <h3 style={{fontFamily:"Playfair Display,serif",color:"var(--forest)",fontSize:18}}>🎪 Rendezvényház foglalások</h3>
            <p style={{fontSize:12,color:"var(--earth)",marginTop:4}}>180 000 Ft/nap · Megjelenik a naptárban is</p>
          </div>
          <button className="btn btn-primary" onClick={()=>setShowEventForm(v=>!v)}>+ Új rendezvény</button>
        </div>
        {showEventForm && (
          <div style={{background:"var(--parchment)",borderRadius:10,padding:20,marginBottom:20}}>
            <div className="form-row">
              <div className="fg" style={{margin:0}}>
                <label>Dátum</label>
                <input type="date" value={eventForm.date} onChange={e=>setEventForm(f=>({...f,date:e.target.value}))} />
              </div>
              <div className="fg" style={{margin:0}}>
                <label>Érkezési időpont</label>
                <input type="time" value={eventForm.arrival_time} onChange={e=>setEventForm(f=>({...f,arrival_time:e.target.value}))} />
              </div>
              <div className="fg" style={{margin:0}}>
                <label>Vendégszám</label>
                <input type="number" min="1" value={eventForm.guests} onChange={e=>setEventForm(f=>({...f,guests:e.target.value}))} />
              </div>
            </div>
            <div className="form-row" style={{marginTop:10}}>
              <div className="fg" style={{margin:0}}>
                <label>Rendezvény típusa</label>
                <select value={eventForm.event_type} onChange={e=>setEventForm(f=>({...f,event_type:e.target.value}))}>
                  <option value="eskuvo">💒 Esküvő</option>
                  <option value="konferencia">🎯 Konferencia</option>
                  <option value="helyszin">📍 Csak helyszín</option>
                  <option value="egyeb">🎉 Egyéb rendezvény</option>
                </select>
              </div>
              <div className="fg" style={{margin:0}}>
                <label>Étkezés</label>
                <select value={eventForm.catering} onChange={e=>setEventForm(f=>({...f,catering:e.target.value}))}>
                  <option value="eskuvoi">🍾 Esküvői menü</option>
                  <option value="konferencia">☕ Konferencia bekészítés</option>
                  <option value="ebed">🍽️ Egyeztetett ebéd</option>
                  <option value="vacsora">🌙 Egyeztetett vacsora</option>
                  <option value="nincs">— Nincs étkezés</option>
                </select>
              </div>
            </div>
            <div className="fg" style={{marginTop:10}}>
              <label>Megjegyzés</label>
              <input value={eventForm.note} onChange={e=>setEventForm(f=>({...f,note:e.target.value}))} placeholder="Különleges kérések, kontaktszemély, stb." />
            </div>
            <div style={{display:"flex",gap:8,marginTop:12}}>
              <button className="btn btn-primary" onClick={saveEvent}>Mentés</button>
              <button className="btn btn-outline" onClick={()=>setShowEventForm(false)}>Mégse</button>
            </div>
          </div>
        )}
        {events.filter(e=>e.type==="rendezvenyhaz").length===0
          ? <div style={{textAlign:"center",padding:40,color:"var(--earth)"}}>Még nincs rendezvény rögzítve.</div>
          : <table className="tbl">
              <thead><tr><th>Dátum</th><th>Érkezés</th><th>Típus</th><th>Étkezés</th><th>Fő</th><th>Ár</th><th>Megjegyzés</th><th></th></tr></thead>
              <tbody>
                {events.filter(e=>e.type==="rendezvenyhaz").sort((a,b)=>a.date.localeCompare(b.date)).map(e=>(
                  <tr key={e.id}>
                    <td><strong>{fmtDate(e.date)}</strong></td>
                    <td>{e.arrival_time||"–"}</td>
                    <td>{{eskuvo:"💒 Esküvő",konferencia:"🎯 Konferencia",helyszin:"📍 Helyszín",egyeb:"🎉 Egyéb"}[e.event_type]||e.event_type}</td>
                    <td>{{eskuvoi:"🍾 Esküvői",konferencia:"☕ Konf.",ebed:"🍽️ Ebéd",vacsora:"🌙 Vacsora",nincs:"–"}[e.catering]||"–"}</td>
                    <td>{e.guests} fő</td>
                    <td>{fmtPrice(e.price||180000)}</td>
                    <td style={{fontSize:11,color:"var(--earth)"}}>{e.note||"–"}</td>
                    <td><button className="btn btn-sm btn-danger" onClick={()=>deleteEvent(e.id)}>✗</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
        }
      </div>}

      {/* ── TAB: PROGRAMOK ── */}
      {mgTab==="programs" && <div>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:16}}>
          <h3 style={{fontFamily:"Playfair Display,serif",color:"var(--forest)",fontSize:18}}>🍷 Programok</h3>
          <button className="btn btn-primary" onClick={()=>setShowEventForm(v=>!v)}>+ Új program</button>
        </div>
        {showEventForm && (
          <div style={{background:"var(--parchment)",borderRadius:10,padding:20,marginBottom:20}}>
            <div className="form-row">
              <div className="fg" style={{margin:0}}>
                <label>Program típusa</label>
                <select value={eventForm.program_type} onChange={e=>setEventForm(f=>({...f,program_type:e.target.value}))}>
                  <option value="borkostolo_hely">🍷 Borkóstoló – helyszínen</option>
                  <option value="borkostolo_kinti">🍾 Borkóstoló – kinti helyszín</option>
                  <option value="lovas">🐴 Lovaskocsizás</option>
                  <option value="piknik">🧺 Piknikkosár kiszállítás</option>
                  <option value="egyeb">🎯 Egyéb program</option>
                </select>
              </div>
              <div className="fg" style={{margin:0}}>
                <label>Dátum</label>
                <input type="date" value={eventForm.date} onChange={e=>setEventForm(f=>({...f,date:e.target.value}))} />
              </div>
              <div className="fg" style={{margin:0}}>
                <label>Időpont</label>
                <input type="time" value={eventForm.arrival_time} onChange={e=>setEventForm(f=>({...f,arrival_time:e.target.value}))} />
              </div>
              <div className="fg" style={{margin:0}}>
                <label>Létszám</label>
                <input type="number" min="1" value={eventForm.guests} onChange={e=>setEventForm(f=>({...f,guests:e.target.value}))} />
              </div>
            </div>
            <div className="fg" style={{marginTop:10}}>
              <label>Megjegyzés</label>
              <input value={eventForm.note} onChange={e=>setEventForm(f=>({...f,note:e.target.value}))} placeholder="Különleges kérések, szállítás, stb." />
            </div>
            <div style={{display:"flex",gap:8,marginTop:12}}>
              <button className="btn btn-primary" onClick={()=>{setEventForm(f=>({...f,type:"program"}));saveEvent();}}>Mentés</button>
              <button className="btn btn-outline" onClick={()=>setShowEventForm(false)}>Mégse</button>
            </div>
          </div>
        )}
        {events.filter(e=>e.type==="program").length===0
          ? <div style={{textAlign:"center",padding:40,color:"var(--earth)"}}>Még nincs program rögzítve.</div>
          : <table className="tbl">
              <thead><tr><th>Dátum</th><th>Időpont</th><th>Program</th><th>Fő</th><th>Megjegyzés</th><th></th></tr></thead>
              <tbody>
                {events.filter(e=>e.type==="program").sort((a,b)=>a.date.localeCompare(b.date)).map(e=>(
                  <tr key={e.id}>
                    <td><strong>{fmtDate(e.date)}</strong></td>
                    <td>{e.arrival_time||"–"}</td>
                    <td>{{borkostolo_hely:"🍷 Borkóstoló (helyszín)",borkostolo_kinti:"🍾 Borkóstoló (kinti)",lovas:"🐴 Lovaskocsizás",piknik:"🧺 Piknik",egyeb:"🎯 Egyéb"}[e.program_type]||e.program_type}</td>
                    <td>{e.guests} fő</td>
                    <td style={{fontSize:11,color:"var(--earth)"}}>{e.note||"–"}</td>
                    <td><button className="btn btn-sm btn-danger" onClick={()=>deleteEvent(e.id)}>✗</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
        }
      </div>}

      {/* ── TAB: SZOBALEZÁRÁS ── */}
      {mgTab==="blocks" && <div>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:16}}>
          <div>
            <h3 style={{fontFamily:"Playfair Display,serif",color:"var(--forest)",fontSize:18}}>🔒 Szobalezárás</h3>
            <p style={{fontSize:12,color:"var(--earth)",marginTop:4}}>Karbantartás, takarítás — a vendégoldalon is foglaltként jelenik meg</p>
          </div>
          <button className="btn btn-primary" onClick={()=>setShowBlockForm(v=>!v)}>+ Lezárás hozzáadása</button>
        </div>
        {showBlockForm && (
          <div style={{background:"var(--parchment)",borderRadius:10,padding:20,marginBottom:20}}>
            <div className="form-row">
              <div className="fg" style={{margin:0}}>
                <label>Szobatípus</label>
                <select value={blockForm.room_type_id} onChange={e=>setBlockForm(f=>({...f,room_type_id:e.target.value}))}>
                  {ROOM_TYPES.map(t=><option key={t.id} value={t.id}>{t.icon} {t.name}</option>)}
                </select>
              </div>
              <div className="fg" style={{margin:0}}>
                <label>Dátumtól</label>
                <input type="date" value={blockForm.date_from} onChange={e=>setBlockForm(f=>({...f,date_from:e.target.value}))} />
              </div>
              <div className="fg" style={{margin:0}}>
                <label>Dátumig</label>
                <input type="date" value={blockForm.date_to} onChange={e=>setBlockForm(f=>({...f,date_to:e.target.value}))} />
              </div>
              <div className="fg" style={{margin:0}}>
                <label>Ok</label>
                <select value={blockForm.reason} onChange={e=>setBlockForm(f=>({...f,reason:e.target.value}))}>
                  <option value="karbantartas">🔧 Karbantartás</option>
                  <option value="takaritas">🧹 Takarítás</option>
                  <option value="egyeb">📌 Egyéb</option>
                </select>
              </div>
            </div>
            <div className="fg" style={{marginTop:10}}>
              <label>Megjegyzés</label>
              <input value={blockForm.note} onChange={e=>setBlockForm(f=>({...f,note:e.target.value}))} placeholder="Pl. festés, csempe csere..." />
            </div>
            <div style={{display:"flex",gap:8,marginTop:12}}>
              <button className="btn btn-primary" onClick={saveRoomBlock}>Mentés</button>
              <button className="btn btn-outline" onClick={()=>setShowBlockForm(false)}>Mégse</button>
            </div>
          </div>
        )}
        {roomBlocks.length===0
          ? <div style={{textAlign:"center",padding:40,color:"var(--earth)"}}>Nincs aktív szobalezárás.</div>
          : <table className="tbl">
              <thead><tr><th>Szobatípus</th><th>Tól</th><th>Ig</th><th>Ok</th><th>Megjegyzés</th><th></th></tr></thead>
              <tbody>
                {roomBlocks.sort((a,b)=>a.date_from.localeCompare(b.date_from)).map(b=>{
                  const type=ROOM_TYPES.find(t=>t.id===b.room_type_id);
                  return (
                    <tr key={b.id}>
                      <td>{type?.icon} {type?.name}</td>
                      <td>{fmtDate(b.date_from)}</td>
                      <td>{fmtDate(b.date_to)}</td>
                      <td>{{karbantartas:"🔧 Karbantartás",takaritas:"🧹 Takarítás",egyeb:"📌 Egyéb"}[b.reason]}</td>
                      <td style={{fontSize:11,color:"var(--earth)"}}>{b.note||"–"}</td>
                      <td><button className="btn btn-sm btn-danger" onClick={()=>deleteRoomBlock(b.id)}>✗</button></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
        }
      </div>}

      {/* ── TAB: ÉTKEZÉSEK ── */}
      {mgTab==="meals" && <div>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:16}}>
          <h3 style={{fontFamily:"Playfair Display,serif",color:"var(--forest)",fontSize:18}}>🍳 Étkezések naplója</h3>
          <button className="btn btn-primary" onClick={()=>setShowMealForm(v=>!v)}>+ Rögzítés</button>
        </div>
        {showMealForm && (
          <div style={{background:"var(--parchment)",borderRadius:10,padding:20,marginBottom:20}}>
            <div className="form-row">
              <div className="fg" style={{margin:0}}>
                <label>Típus</label>
                <select value={mealForm.type} onChange={e=>setMealForm(f=>({...f,type:e.target.value}))}>
                  <option value="reggeli">🌅 Reggeli</option>
                  <option value="vacsora">🌙 Vacsora</option>
                </select>
              </div>
              <div className="fg" style={{margin:0}}>
                <label>Dátum</label>
                <input type="date" value={mealForm.date} onChange={e=>setMealForm(f=>({...f,date:e.target.value}))} />
              </div>
              <div className="fg" style={{margin:0}}>
                <label>Vendégek száma</label>
                <input type="number" min="1" value={mealForm.guests} onChange={e=>setMealForm(f=>({...f,guests:e.target.value}))} placeholder="pl. 4" />
              </div>
              <div className="fg" style={{margin:0}}>
                <label>Érkezési időpont</label>
                <input type="time" value={mealForm.arrival_time} onChange={e=>setMealForm(f=>({...f,arrival_time:e.target.value}))} />
              </div>
            </div>
            <div className="form-row" style={{marginTop:10}}>
              <div className="fg" style={{margin:0}}>
                <label>Rögzítő</label>
                <select value={mealForm.created_by} onChange={e=>setMealForm(f=>({...f,created_by:e.target.value}))}>
                  <option value="pultos">Pultos</option>
                  <option value="menedzser">Menedzser</option>
                </select>
              </div>
              <div className="fg" style={{margin:0,flex:3}}>
                <label>Megjegyzés</label>
                <input value={mealForm.note} onChange={e=>setMealForm(f=>({...f,note:e.target.value}))} placeholder="pl. allergiás, gluténmentes igény..." />
              </div>
            </div>
            <div style={{display:"flex",gap:8,marginTop:12}}>
              <button className="btn btn-primary" onClick={saveMeal}>Mentés</button>
              <button className="btn btn-outline" onClick={()=>setShowMealForm(false)}>Mégse</button>
            </div>
          </div>
        )}
        {meals.length===0
          ? <div style={{textAlign:"center",padding:40,color:"var(--earth)"}}>Még nincs étkezés rögzítve.</div>
          : <table className="tbl">
              <thead><tr><th>Dátum</th><th>Típus</th><th>Fő</th><th>Érkezés</th><th>Rögzítő</th><th>Megjegyzés</th><th></th></tr></thead>
              <tbody>
                {meals.map(m=>(
                  <tr key={m.id}>
                    <td><strong>{fmtDate(m.date)}</strong></td>
                    <td>{m.type==="reggeli"?"🌅 Reggeli":"🌙 Vacsora"}</td>
                    <td style={{fontWeight:700}}>{m.guests} fő</td>
                    <td>{m.arrival_time||"–"}</td>
                    <td style={{fontSize:11,color:"var(--earth)"}}>{m.created_by||"–"}</td>
                    <td style={{fontSize:11,color:"var(--earth)"}}>{m.note||"–"}</td>
                    <td><button className="btn btn-sm btn-danger" onClick={()=>deleteMeal(m.id)}>✗</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
        }
      </div>}

    </div>
  );

  // ── NAPTÁR ────────────────────────────────────────────────────────────────
  function calDays() {
    const y=calMonth.getFullYear(),m=calMonth.getMonth();
    const first=new Date(y,m,1),last=new Date(y,m+1,0);
    const startDow=(first.getDay()+6)%7;
    const days=[];
    for(let i=0;i<startDow;i++) days.push({date:addDays(first,-startDow+i),other:true});
    for(let d=1;d<=last.getDate();d++) days.push({date:new Date(y,m,d),other:false});
    while(days.length%7) days.push({date:addDays(last,days.length-last.getDate()-startDow+1),other:true});
    return days;
  }
  function bookingsForDay(date) {
    const ds=dateStr(date);
    return bookings.filter(b=>b.checkIn<=ds&&b.checkOut>ds&&b.status!=="cancelled");
  }
  const MONTHS=["Január","Február","Március","Április","Május","Június","Július","Augusztus","Szeptember","Október","November","December"];

  const CalendarView = () => {
    const days = calDays();

    // Egy napra: van-e TELJESEN teli szobatípus vagy függőben lévő?
    function dayStatus(date) {
      const ds = dateStr(date);
      const activeBookings = bookings.filter(b =>
        b.checkIn <= ds && b.checkOut > ds && b.status !== "cancelled"
      );
      if (activeBookings.length === 0) return "free";
      // Van-e visszaigazolásra váró?
      const hasPending = activeBookings.some(b => b.status === "pending");
      // Van-e teljesen telt szobatípus?
      const hasFullType = ROOM_TYPES.some(type => {
        const occ = activeBookings.filter(b => b.typeId === type.id).length;
        return occ >= type.units;
      });
      if (hasFullType) return hasPending ? "mixed" : "full";
      if (hasPending) return "pending";
      return "partial"; // van foglalás de van szabad szoba
    }

    // Foglalási kódok az adott napra (menedzseri nézethez)
    function dayCodes(date) {
      const ds = dateStr(date);
      return bookings
        .filter(b => b.checkIn <= ds && b.checkOut > ds && b.status !== "cancelled")
        .map(b => ({ id: b.id, status: b.status }));
    }

    return (
      <div>
        <h2 className="sec-title">Foglaltsági naptár</h2>
        <p className="sec-sub">Csak a teli vagy függőben lévő napok jelöltek — szabad szobánál a nap üres marad.</p>
        <div className="cal-hdr">
          <button className="cal-nav" onClick={()=>setCalMonth(m=>new Date(m.getFullYear(),m.getMonth()-1,1))}>‹</button>
          <span className="cal-month">{calMonth.getFullYear()}. {MONTHS[calMonth.getMonth()]}</span>
          <button className="cal-nav" onClick={()=>setCalMonth(m=>new Date(m.getFullYear(),m.getMonth()+1,1))}>›</button>
        </div>
        <div className="cal-scroll">
          <div className="cal-grid" style={{minWidth:700}}>
            {["H","K","Sze","Cs","P","Szo","V"].map(d=>(
              <div key={d} className="cal-dow">{d}</div>
            ))}
            {days.map(({date,other},i)=>{
              const status  = dayStatus(date);
              const codes   = dayCodes(date);
              const isToday = dateStr(date)===today();
              // Háttérszín státusz szerint
              const bgMap = {
                free:    "var(--white)",
                partial: "var(--white)",
                pending: "rgba(200,150,12,0.12)",
                full:    "rgba(163,51,51,0.1)",
                mixed:   "rgba(163,51,51,0.08)",
              };
              const borderMap = {
                free:    "rgba(90,62,27,0.1)",
                partial: "rgba(90,62,27,0.1)",
                pending: "rgba(200,150,12,0.5)",
                full:    "rgba(163,51,51,0.4)",
                mixed:   "rgba(163,51,51,0.3)",
              };
              return (
                <div key={i} style={{
                  background: other ? "rgba(90,62,27,0.03)" : bgMap[status],
                  border: `1px solid ${isToday ? "var(--gold)" : borderMap[status]}`,
                  borderRadius:5,
                  padding:"7px 6px",
                  minHeight:72,
                  opacity: other ? 0.45 : 1,
                }}>
                  <div style={{fontSize:12,fontWeight:700,color:"var(--bark)",marginBottom:4,
                    color: isToday ? "var(--gold)" : "var(--bark)"
                  }}>{date.getDate()}</div>
                  {/* Csak jelzők, nem adat */}
                  {status==="full" && <div style={{fontSize:9,color:"#a33",fontWeight:700,letterSpacing:.5}}>● TELE</div>}
                  {status==="pending" && <div style={{fontSize:9,color:"var(--gold)",fontWeight:700,letterSpacing:.5}}>● FÜGGŐBEN</div>}
                  {status==="mixed" && <div style={{fontSize:9,color:"#a33",fontWeight:700,letterSpacing:.5}}>● TELE+FÜGGŐBEN</div>}
                  {status==="partial" && codes.length>0 && (
                    <div style={{fontSize:9,color:"var(--forest)",opacity:.7}}>↗ {codes.length} foglalás</div>
                  )}
                  {eventsForDay(date).map(e=>(
                    <div key={e.id} style={{
                      fontSize:8,padding:"1px 4px",borderRadius:3,marginTop:2,
                      background:"rgba(139,69,19,.15)",color:"#7a3b00",fontWeight:600,
                    }}>🎪 {e.type==="rendezvenyhaz"?"Rendezvény":"Program"} {e.guests>0?`${e.guests}fő`:""}</div>
                  ))}
                  {/* Kódok – csak menedzseri nézetben */}
                  {codes.slice(0,3).map(c=>(
                    <div key={c.id} style={{
                      fontSize:8,padding:"1px 4px",borderRadius:3,marginTop:2,
                      background: c.status==="confirmed" ? "rgba(45,74,30,0.15)" : "rgba(200,150,12,0.15)",
                      color: c.status==="confirmed" ? "var(--forest)" : "var(--earth)",
                    }}>{c.id}</div>
                  ))}
                </div>
              );
            })}
          </div>
        </div>
        <div className="cal-legend">
          <span><span style={{display:"inline-block",width:8,height:8,borderRadius:"50%",background:"#a33",marginRight:4}}></span>Tele</span>
          <span><span style={{display:"inline-block",width:8,height:8,borderRadius:"50%",background:"var(--gold)",marginRight:4}}></span>Függőben</span>
          <span><span style={{display:"inline-block",width:8,height:8,borderRadius:"50%",background:"var(--forest)",marginRight:4,opacity:.4}}></span>Részben foglalt</span>
          <span style={{marginLeft:8,fontSize:11,color:"var(--earth)"}}>Üres nap = van szabad szoba</span>
        </div>
      </div>
    );
  };

  // ── MODAL ─────────────────────────────────────────────────────────────────
  const Modal = () => {
    if (!selBooking) return null;
    const b=selBooking;
    const type=ROOM_TYPES.find(t=>t.id===b.typeId);
    const pkg=PACKAGES.find(p=>p.id===b.pkg);
    // Pontos árszámítás – szoba + gyerekfelár + extra szoba
    const nights_b    = diffDays(b.checkIn, b.checkOut);
    const wknd_b      = countWeekendNights(b.checkIn, b.checkOut);
    const adultRooms_b= Math.ceil((b.adults||b.guests) / 2);
    const roomPrice_b = calcRoomTotal(b.typeId, b.checkIn, b.checkOut) * adultRooms_b;
    const roomFinal_b = ((b.adults||b.guests)===1 && adultRooms_b===1) ? Math.round(roomPrice_b*0.75) : roomPrice_b;
    const childExtra_b= calcChildTotal(
      b.typeId, b.checkIn, b.checkOut,
      b.kids3_12||0,
      (b.kids12_18||0) < 2 ? (b.kids12_18||0) : 0,
      (b.kids12_18||0) >= 2 ? 1 : 0
    );
    const extraType_b = b.extraRoomTypeId ? ROOM_TYPES.find(t=>t.id===b.extraRoomTypeId) : null;
    const extraPrice_b= extraType_b ? calcRoomTotal(b.extraRoomTypeId, b.checkIn, b.checkOut) : 0;
    const total_b     = b.totalPrice || (roomFinal_b + childExtra_b + extraPrice_b);
    const disc_b      = discountLabel(nights_b);

    return (
      <div className="overlay" onClick={e=>e.target===e.currentTarget&&setSelBooking(null)}>
        <div className="modal">
          <h2>Foglalás — {b.id}</h2>
          <span className="s-badge" style={{background:STATUS_COLOR[b.status],marginBottom:14,display:"inline-block"}}>{STATUS_LABEL[b.status]}</span>
          {[
            ["Vendég neve",   b.guest],
            ["Email",         b.email],
            ["Telefon",       b.phone||"–"],
            ["Szobatípus",    `${type?.icon} ${type?.name} (${type?.building})`],
            ...(extraType_b ? [["Plusz szoba", `${extraType_b.icon} ${extraType_b.name}`]] : []),
            ["Csomag",        `${pkg?.icon} ${pkg?.name}`],
            ["Érkezés",       fmtDate(b.checkIn)],
            ["Távozás",       fmtDate(b.checkOut)],
            ["Éjszakák",      `${nights_b} éj${disc_b?" ("+disc_b+" kedvezmény)":""}`],
            ["Felnőttek",     `${b.adults||b.guests} fő`],
            ...(b.kids0_3  >0 ? [["0–3 éves",  `${b.kids0_3} fő (ingyenes)`]] : []),
            ...(b.kids3_12 >0 ? [["3–12 éves", `${b.kids3_12} fő (+${fmtPrice((b.kids3_12)*12000*nights_b)})`]] : []),
            ...(b.kids12_18>0 ? [["12–18 éves",`${b.kids12_18} fő, saját szoba`]] : []),
          ].map(([l,v])=>(
            <div key={l} className="d-row"><span className="d-lbl">{l}</span><span className="d-val">{v}</span></div>
          ))}
          {/* ÁR BONTÁS – szerződésszerű */}
          <div style={{background:"var(--parchment)",borderRadius:8,padding:14,margin:"14px 0"}}>
            <div style={{fontSize:11,fontWeight:600,letterSpacing:1,textTransform:"uppercase",color:"var(--earth)",marginBottom:10}}>Ár bontása</div>
            <div className="d-row"><span className="d-lbl">Szoba ({adultRooms_b} db)</span><span className="d-val">{fmtPrice(roomFinal_b)}</span></div>
            {childExtra_b>0 && <div className="d-row"><span className="d-lbl">Gyermekfelár</span><span className="d-val">+{fmtPrice(childExtra_b)}</span></div>}
            {extraPrice_b>0 && <div className="d-row"><span className="d-lbl">Plusz szoba</span><span className="d-val">+{fmtPrice(extraPrice_b)}</span></div>}
            <div className="d-row" style={{borderTop:"1px solid rgba(90,62,27,0.15)",paddingTop:8,marginTop:4}}>
              <span className="d-lbl" style={{fontWeight:700,color:"var(--bark)"}}>VÉGÖSSZEG</span>
              <span className="d-val" style={{fontFamily:"Playfair Display,serif",fontSize:18,color:"var(--gold)",fontWeight:700}}>{fmtPrice(total_b)}</span>
            </div>
          </div>
          {[
            ["Megjegyzés",   b.note||"–"],
            ["Létrehozva",   fmtDate(b.created)],
          ].map(([l,v])=>(
            <div key={l} className="d-row"><span className="d-lbl">{l}</span><span className="d-val">{v}</span></div>
          ))}
          <div className="btn-row">
            {b.status==="pending"   && <button className="btn btn-primary btn-sm" onClick={()=>updateStatus(b.id,"confirmed")}>✓ Visszaigazolás</button>}
            {b.status!=="cancelled" && <button className="btn btn-danger btn-sm"  onClick={()=>updateStatus(b.id,"cancelled")}>✗ Lemondás</button>}
            <button className="btn btn-outline btn-sm" onClick={()=>setSelBooking(null)}>Bezárás</button>
          </div>
        </div>
      </div>
    );
  };

  // ── RENDER ────────────────────────────────────────────────────────────────
  return (
    <div className="app">
      <style>{CSS}</style>
      {notif && <div className={`notif ${notif.type}`}>{notif.msg}</div>}
      <Modal />
      <MgLoginModal />
      <header className="hdr">
        <div className="hdr-bg"/><div className="hdr-pat"/>
        <div className="hdr-inner">
          <div className="logo">
            <div className="logo-ic">🌲</div>
            <div><h1>Malomerdő Panzió</h1><p>Foglalási rendszer · Pusztavám</p></div>
          </div>
          <nav className="nav">
            <button className={`nav-btn ${view==="guest"?"active":""}`} onClick={()=>setView("guest")}>🏠 Foglalás</button>
            {mgAuth && (
              <>
                <button className={`nav-btn ${view==="calendar"?"active":""}`} onClick={()=>setView("calendar")}>📅 Naptár</button>
                <button className={`nav-btn ${view==="manager"?"active":""}`} onClick={()=>setView("manager")}>⚙️ Menedzser</button>
                <button className="nav-btn" onClick={()=>{setMgAuth(false);setView("guest");}} style={{opacity:.7}}>🔓 Kilépés</button>
              </>
            )}
            {!mgAuth && (
              <button className="nav-btn" onClick={()=>setShowMgLogin(true)} title="Menedzseri belépés" style={{fontSize:18,padding:"6px 12px",opacity:.5}}>🔒</button>
            )}
          </nav>
        </div>
      </header>
      <main className="main">
        {view==="guest"    && <GuestView />}
        {view==="manager"  && mgAuth  && <ManagerView />}
        {view==="manager"  && !mgAuth && <MgLoginView />}
        {view==="calendar" && mgAuth  && <CalendarView />}
        {view==="calendar" && !mgAuth && <MgLoginView />}
      </main>
    </div>
  );
}
