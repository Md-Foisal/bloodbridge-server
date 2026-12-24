// fills the database with demo data: 3 demo accounts, 80 donors all over the country, 45 donation requests
// over the last 6 months, 25 paid fundings, a few contact messages and notifications
// for the demo accounts.
//
//   npm run seed
//
// passwords come from .env (SEED_ADMIN_PASSWORD, SEED_VOLUNTEER_PASSWORD, SEED_DONOR_PASSWORD,
// SEED_MEMBER_PASSWORD) so they never end up in the repo.
// running it again replaces the old demo data only (everything it made has seed: true),
// accounts people made themselves are not touched.
import { ObjectId, type Db } from "mongodb";
import districtsFile from "../src/app/modules/geo/data/districts.json" with { type: "json" };
import { closeDb, getDb } from "../src/app/config/db.js";
import { config } from "../src/app/config/index.js";
import { geoService } from "../src/app/modules/geo/geo.service.js";
import type { DonationRequestDoc, StatusChange } from "../src/app/modules/request/request.interface.js";
import type { BloodGroup, Role, RequestStatus, Urgency } from "../src/app/utils/constants.js";
import { CAN_RECEIVE_FROM } from "../src/app/utils/constants.js";
import { addDays, dhakaDate, dhakaDayStart, readableDateTime } from "../src/app/utils/dates.js";
import { hashPassword } from "./password.js";
import {
  cardTypes,
  contactMessages,
  demoPeople,
  firstNames,
  fundAmounts,
  groupWeights,
  hospitalsIn,
  lastNames,
  messages,
  people,
  recipients,
  type Person,
} from "./seed-data.js";

const passwords = {
  admin: process.env.SEED_ADMIN_PASSWORD,
  volunteer: process.env.SEED_VOLUNTEER_PASSWORD,
  donor: process.env.SEED_DONOR_PASSWORD,
  member: process.env.SEED_MEMBER_PASSWORD,
};
const missing = Object.entries(passwords).filter(([, v]) => !v);
if (missing.length) {
  console.log(`set these in .env first: ${missing.map(([k]) => `SEED_${k.toUpperCase()}_PASSWORD`).join(", ")}`);
  process.exit(1);
}

const slug = config.siteName.toLowerCase().replace(/[^a-z0-9]+/g, "");
const domain = process.env.SEED_EMAIL_DOMAIN || `${slug}.demo`;
const AVATAR_BASE = "https://joinbloodbridge.vercel.app/demo-avatars";

// same numbers every run, so the demo looks the same after a re-seed
let state = 20261223;
const rnd = () => (state = (state * 48271) % 2147483647) / 2147483647;
const pick = <T>(list: readonly T[]) => list[Math.floor(rnd() * list.length)];
const between = (min: number, max: number) => min + Math.floor(rnd() * (max - min + 1));

const DAY = 864e5;
const HOUR = 36e5;
const today = dhakaDate();
// a moment on a dhaka day, at a given hour
const at = (date: string, hour: number) => new Date(dhakaDayStart(date).getTime() + hour * HOUR + between(0, 59) * 60000);

const districtByName = new Map(geoService.districts().map((d) => [d.name, d]));
function place(districtName: string) {
  const district = districtByName.get(districtName);
  if (!district) throw new Error(`unknown district ${districtName}`);
  const upazila = pick(geoService.upazilas(district.id));
  return { district, upazila };
}

// 40 more donors, at least one in most districts, so the coverage map has something everywhere.
// own random numbers, so adding them does not change the rest of the demo data
function countryDonors(count: number): Person[] {
  let s = 7919;
  const r = () => (s = (s * 48271) % 2147483647) / 2147483647;
  const total = groupWeights.reduce((n, [, w]) => n + w, 0);
  const group = () => {
    let roll = r() * total;
    for (const [g, w] of groupWeights) if ((roll -= w) < 0) return g;
    return "B+" as const;
  };
  const covered = new Set(people.map((p) => p.district));
  const districts = geoService.districts().map((d) => d.name);
  // uncovered districts first, then the rest again
  const order = [...districts.filter((d) => !covered.has(d)), ...districts.filter((d) => covered.has(d))];
  const used = new Set(people.map((p) => p.name));
  const list: Person[] = [];
  for (let i = 0; list.length < count; i++) {
    const gender = r() < 0.5 ? "men" : "women";
    const name = `${firstNames[gender][Math.floor(r() * 20)]} ${lastNames[Math.floor(r() * lastNames.length)]}`;
    if (used.has(name)) continue;
    used.add(name);
    list.push({ name, gender, bloodGroup: group(), district: order[list.length % order.length] });
  }
  return list;
}

type SeedUser = { _id: ObjectId; name: string; email: string; person: Person; role: Role };

async function clearOldSeed(db: Db) {
  const seeded = await db.collection("user").find({ seed: true }, { projection: { _id: 1 } }).toArray();
  const ids = seeded.map((u) => u._id);
  await Promise.all([
    db.collection("user").deleteMany({ seed: true }),
    db.collection("account").deleteMany({ userId: { $in: ids } }),
    db.collection("session").deleteMany({ userId: { $in: ids } }),
    db.collection("donationRequests").deleteMany({ seed: true }),
    // kept copies of seeded requests, and of anything a seeded user asked for
    db.collection("requestArchive").deleteMany({ $or: [{ seed: true }, { requesterId: { $in: ids } }] }),
    db.collection("fundings").deleteMany({ seed: true }),
    db.collection("contactMessages").deleteMany({ seed: true }),
    db.collection("notifications").deleteMany({ $or: [{ seed: true }, { userId: { $in: ids } }] }),
    db.collection("stories").deleteMany({ $or: [{ seed: true }, { userId: { $in: ids } }] }),
  ]);
  return ids.length;
}

async function createUsers(db: Db) {
  const all: Array<{ person: Person; role: Role; email: string; password: string }> = [
    { person: demoPeople.admin, role: "admin", email: `admin@${domain}`, password: passwords.admin! },
    { person: demoPeople.volunteer, role: "volunteer", email: `volunteer@${domain}`, password: passwords.volunteer! },
    { person: demoPeople.donor, role: "donor", email: `donor@${domain}`, password: passwords.donor! },
    ...[...people, ...countryDonors(40)].map((person) => ({
      person,
      role: "donor" as Role,
      email: `${person.name.toLowerCase().replace(/[^a-z]+/g, ".")}@${domain}`,
      password: passwords.member!,
    })),
  ];

  const taken = await db.collection("user").findOne({ email: { $in: all.map((u) => u.email) } });
  if (taken) throw new Error(`${taken.email} already belongs to a real account, set SEED_EMAIL_DOMAIN to something else`);

  const users: SeedUser[] = [];
  const userDocs = [];
  const accountDocs = [];
  for (const [i, { person, role, email, password }] of all.entries()) {
    const _id = new ObjectId();
    const { district, upazila } = place(person.district);
    // demo accounts first (joined 16 months ago, so the demo donor has a long history),
    // the rest joined over the last 6 months
    const createdAt = i < 3 ? at(addDays(today, -480), 10) : at(addDays(today, -between(150, 195)), between(8, 22));
    userDocs.push({
      _id,
      name: person.name,
      email,
      emailVerified: false,
      // made-up faces served by the site, one per demo person, named like the email
      image: `${AVATAR_BASE}/${email.split("@")[0]}.webp`,
      role,
      status: "active",
      available: true,
      bloodGroup: person.bloodGroup,
      districtId: district.id,
      district: district.name,
      upazilaId: upazila.id,
      upazila: upazila.name,
      createdAt,
      updatedAt: createdAt,
      seed: true,
    });
    accountDocs.push({
      _id: new ObjectId(),
      accountId: _id.toHexString(),
      providerId: "credential",
      userId: _id,
      password: await hashPassword(password),
      createdAt,
      updatedAt: createdAt,
    });
    users.push({ _id, name: person.name, email, person, role });
  }
  // two people got blocked by the admin at some point
  userDocs[3 + 12].status = "blocked";
  userDocs[3 + 31].status = "blocked";
  // and three switched "available to donate" off
  for (const i of [3 + 7, 3 + 19, 3 + 27]) Object.assign(userDocs[i], { available: false });
  // about a third added a phone number (only shown to the other side of a match)
  userDocs.forEach((doc, i) => {
    if (i < 3 || i % 3 === 0) Object.assign(doc, { phone: `+880 1${7 + (i % 3)}${String(10 + ((i * 37) % 90))}-${String(200000 + ((i * 7919) % 700000))}` });
  });

  await db.collection("user").insertMany(userDocs);
  await db.collection("account").insertMany(accountDocs);
  return users;
}

// all 64 districts once, one from each division in turn, so any first few are spread over the country
function districtsByDivision() {
  const rows = (districtsFile as unknown as Array<{ type: string; data?: Array<{ name: string; division_id: string }> }>).find(
    (part) => part.type === "table",
  )!.data!;
  const byDivision = new Map<string, string[]>();
  for (const row of rows) byDivision.set(row.division_id, [...(byDivision.get(row.division_id) ?? []), row.name]);
  const queues = [...byDivision.values()].map((names) => [...names].sort(() => rnd() - 0.5));
  const order: string[] = [];
  while (queues.some((q) => q.length)) for (const q of queues) if (q.length) order.push(q.shift()!);
  return order;
}

function createRequests(users: SeedUser[]) {
  const [admin, volunteer, demoDonor] = users;
  const requesters = users.filter((u) => u.role === "donor");

  // a calm map: only a few districts red (open now) and a few green (got a donor in the last 48 h),
  // the rest is history. over all the requests every one of the 64 districts shows up
  const plan: RequestStatus[] = [
    ...Array<RequestStatus>(8).fill("pending"), // 0-7: red
    ...Array<RequestStatus>(22).fill("done"), // 8-29
    ...Array<RequestStatus>(4).fill("inprogress"), // 30-33: 31 and 32 green, 30 and 33 taken days ago
    ...Array<RequestStatus>(27).fill("done"), // 34-60: 34, 35, 36 green
    ...Array<RequestStatus>(9).fill("canceled"), // 61-69
  ];
  const GREEN = new Set([31, 32, 34, 35, 36]);
  // the demo donor owns one or two in every status, so their dashboard has something to show
  const demoOwned = new Set([0, 5, 30, 37, 40, 61]);
  // pending: one district per division, then the greens, then every other district once
  const order = districtsByDivision();
  const placeFor = new Map<number, string>();
  plan.forEach((_s, i) => i < 8 && placeFor.set(i, order[i]));
  [...GREEN].forEach((i, k) => placeFor.set(i, order[8 + k]));
  let next = 13;
  plan.forEach((_s, i) => !placeFor.has(i) && next < order.length && placeFor.set(i, order[next++]));
  // a couple of urgent ones among the red, and the rare negatives that are short
  const PENDING_URGENCY: Urgency[] = ["urgent", "critical", "normal", "urgent", "normal", "normal", "critical", "normal"];
  const PENDING_GROUP: Record<number, BloodGroup> = { 2: "B-", 6: "O-" };
  const HOUR_MS = HOUR;

  const list = plan.map((status, i): DonationRequestDoc => {
    const open = status === "pending" || status === "inprogress";
    const green = GREEN.has(i);
    const requester = demoOwned.has(i) ? demoDonor : pick(requesters);
    // the planned district, after that where the requester lives
    const hospitalDistrict = placeFor.get(i) ?? (rnd() < 0.75 ? requester.person.district : pick(order));
    const { district, upazila } = place(hospitalDistrict);
    const hospital = pick(hospitalsIn(hospitalDistrict));
    const [recipientName, gender] = recipients[(i * 7) % recipients.length];
    const fitting = messages.filter(([, g]) => g === "any" || g === gender);

    let createdAt: Date;
    let donationDate: string;
    if (open) {
      // planned operations get posted weeks ahead, emergencies the same week
      let ago = Math.floor(40 * rnd() ** 1.4);
      // taken a while ago: posted at least 4 days back so the donor step is older than 48 h
      if (status === "inprogress" && !green) ago = Math.max(ago, 4);
      createdAt = green ? new Date(Date.now() - between(20, 40) * HOUR_MS) : at(addDays(today, -ago), between(7, 22));
      // open ones are 5 to 30 days out, the daily job moves them on before they pass
      donationDate = status === "pending" ? addDays(today, between(5, 30)) : addDays(today, between(1, ago > 20 ? 20 : 12));
    } else {
      // a few closed ones in the last two weeks too, so the daily chart is not empty
      // more of them in the recent months: the site is growing
      const ago = i % 3 === 0 ? between(4, 13) : 14 + Math.floor(164 * rnd() ** 1.6);
      createdAt = green ? new Date(Date.now() - between(50, 80) * HOUR_MS) : at(addDays(today, -ago), between(7, 22));
      donationDate = addDays(dhakaDate(createdAt), between(1, Math.min(5, ago - 1)));
    }
    let bloodGroup = rnd() < 0.6 ? requester.person.bloodGroup : pick(people).bloodGroup;
    // about 1 in 5 critical, 3 in 10 urgent, the rest normal
    const roll = rnd();
    let urgency: Urgency = roll < 0.2 ? "critical" : roll < 0.5 ? "urgent" : "normal";
    if (status === "pending") {
      urgency = PENDING_URGENCY[i];
      bloodGroup = PENDING_GROUP[i] ?? bloodGroup;
    }

    // closed critical ones, and every other closed urgent one, were real emergencies
    const fast = !open && (urgency === "critical" || (urgency === "urgent" && i % 2 === 0));
    const history: StatusChange[] = [{ status: "pending", at: createdAt, by: requester._id.toHexString() }];
    let donor: DonationRequestDoc["donor"];
    if (status !== "pending") {
      const sameGroup = users.filter((u) => u.person.bloodGroup === bloodGroup && !u._id.equals(requester._id) && u.role === "donor" && u !== demoDonor);
      const helper = sameGroup.length ? pick(sameGroup) : pick(users.slice(3));
      donor = { id: helper._id.toHexString(), name: helper.name, email: helper.email };
      const wait = between(1, 20);
      // emergencies move fast: a donor within a few hours, not most of a day
      const accepted = green
        ? new Date(Math.min(createdAt.getTime() + (2 + (i % 4)) * HOUR, Date.now() - HOUR))
        : new Date(Math.min(createdAt.getTime() + (fast ? 1 + (i % 3) : wait) * HOUR, Date.now() - HOUR));
      history.push({ status: "inprogress", at: accepted, by: helper._id.toHexString() });
    }
    if (status === "done" || status === "canceled") {
      // most are closed by the requester, some by the volunteer or admin who followed them up
      const closer = i % 3 === 1 ? volunteer : i % 7 === 0 ? admin : requester;
      let closedAt = at(donationDate, between(12, 21));
      if (fast) {
        // given a few hours after the donor stepped in, on the same or the next day
        const taken = history.at(-1)!.at.getTime();
        closedAt = new Date(Math.min(taken + (3 + (i % 5)) * HOUR, Date.now() - HOUR));
        donationDate = dhakaDate(closedAt);
      }
      if (green) {
        // done inside the last 48 h: a green district on the map
        closedAt = new Date(Date.now() - (3 + (i % 3) * 12) * HOUR);
        donationDate = dhakaDate(closedAt);
      } else if (closedAt.getTime() > Date.now() - 50 * HOUR) {
        // everything else closed more than 48 h ago, so it is neither red nor green
        closedAt = new Date(Date.now() - 50 * HOUR - between(0, 20) * HOUR);
        donationDate = dhakaDate(closedAt);
      }
      history.push({ status, at: closedAt, by: closer._id.toHexString() });
    }

    return {
      requesterId: requester._id,
      requesterName: requester.name,
      requesterEmail: requester.email,
      recipientName,
      recipientDistrictId: district.id,
      recipientDistrict: district.name,
      recipientUpazilaId: upazila.id,
      recipientUpazila: upazila.name,
      hospitalName: hospital.name,
      fullAddress: hospital.address,
      bloodGroup,
      donationDate,
      donationTime: `${String(between(8, 19)).padStart(2, "0")}:${pick(["00", "30"])}`,
      requestMessage: pick(fitting)[0].replace("{name}", recipientName.split(" ")[0]),
      urgency,
      status,
      ...(donor && { donor }),
      statusHistory: history,
      createdAt,
      updatedAt: history.at(-1)!.at,
    };
  });
  giveDonationHistory(list, users);
  addStepTimes(list);
  return list.map((r) => ({ ...r, seed: true }));
}

// the home page stories: written by seeded people, read live with their real numbers.
// three published (one per tab), two waiting for the admin
async function createStories(db: Db, users: SeedUser[], requests: DonationRequestDoc[]) {
  const byKey = (key: string) => users.find((u) => u.email.split("@")[0] === key)!;
  const donor = byKey("mostafizur.rahman");
  const family = byKey("ayesha.siddiqua");
  const volunteer = byKey("sourav.saha");
  const helper = users[1]; // the demo volunteer
  const newest = (list: DonationRequestDoc[]) => [...list].sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())[0];

  // O- donor with his real finished donations (O- suits every request he gave to)
  await db.collection("user").updateOne({ _id: donor._id }, { $set: { bloodGroup: "O-" } });
  // a volunteer who closed some of the requests the demo volunteer used to follow up
  await db.collection("user").updateOne({ _id: volunteer._id }, { $set: { role: "volunteer" } });
  const followed = requests.filter(
    (r) => ["done", "canceled"].includes(r.status) && r.statusHistory.at(-1)?.by === helper._id.toHexString() && !r.requesterId.equals(volunteer._id),
  );
  for (const r of followed.filter((_, i) => i % 2 === 0)) {
    await db.collection("donationRequests").updateOne(
      { _id: r._id },
      { $set: { [`statusHistory.${r.statusHistory.length - 1}.by`]: volunteer._id.toHexString() } },
    );
  }
  const familyRequest = newest(requests.filter((r) => r.requesterId.equals(family._id) && r.status === "done"));

  // two waiting: a regular donor and someone whose request was done
  const taken = new Set([donor, family, volunteer, ...users.slice(0, 3)].map((u) => u._id.toHexString()));
  const regular = byKey("tanvir.hossain");
  const otherDone = newest(requests.filter((r) => r.status === "done" && !taken.has(r.requesterId.toHexString()) && !r.requesterId.equals(regular._id)));

  const day = (n: number) => new Date(Date.now() - n * DAY);
  const story = (user: SeedUser, role: string, quote: string, status: string, daysAgo: number, requestId?: ObjectId) => ({
    userId: user._id,
    role,
    quote,
    status,
    ...(requestId && { requestId }),
    publishedAt: status === "published" ? day(daysAgo - 1) : null,
    seed: true,
    createdAt: day(daysAgo),
    updatedAt: day(status === "published" ? daysAgo - 1 : daysAgo),
  });
  const docs = [
    story(donor, "donor", "I used to wait for a blood drive at work. Now a request shows up when someone close by needs my group, and I can be at the hospital within the hour. Most times it takes less of my day than a haircut.", "published", 20),
    story(family, "family", "We posted the request at night and expected to spend the next day on the phone. By morning two donors had confirmed, both from our side of town. I still have their names saved. They did not know us at all.", "published", 14, familyRequest?._id),
    story(volunteer, "volunteer", "My part is small. I check new requests, call the family to confirm the details, and make sure the status is right. When a request moves to done, that one line is the best thing I read all week.", "published", 9),
    story(regular, "donor", "The first time I was nervous about the needle. Now I check the open requests on Friday evenings and go when my group comes up. The staff at the hospital know me by name.", "pending", 2),
    ...(otherDone
      ? [story(users.find((u) => u._id.equals(otherDone.requesterId))!, "family", "My mother needed blood two days before her operation. A donor confirmed within a few hours and came early in the morning. We only met for five minutes, but our family will not forget it.", "pending", 1, otherDone._id)]
      : []),
  ];
  await db.collection("stories").insertMany(docs);
  return docs.length;
}

const THANKS = [
  "Thank you for coming so quickly. The surgery went well.",
  "We can't thank you enough. She is home now.",
  "Thank you for your kindness, it meant a lot to our family.",
  "He is recovering well. Thank you for giving your time.",
  "Thank you so much for helping a stranger.",
];

// the times the progress line on a request shows: when each donor said yes,
// when it was done or canceled, and when the requester said thank you
function addStepTimes(list: DonationRequestDoc[]) {
  let thanked = 0;
  for (const r of list) {
    const accepted = r.statusHistory.find((h) => h.status === "inprogress")?.at;
    if (r.donor && !r.donor.at && accepted) r.donor = { ...r.donor, at: accepted };
    if (r.donors) r.donors = r.donors.map((d) => ({ ...d, at: d.at ?? accepted }));
    const closed = r.statusHistory.at(-1)!.at;
    if (r.status === "canceled") r.canceledAt = closed;
    if (r.status !== "done") continue;
    r.doneAt = closed;
    // a few more requesters wrote a thank-you, a couple of hours after it was done
    if (r.confirmedByRequester && !r.thankYouNote && thanked < 8) {
      r.thankYouNote = THANKS[thanked % THANKS.length];
      thanked += 1;
    }
    if (r.thankYouNote) r.thankedAt = new Date(Math.min(closed.getTime() + (1 + (thanked % 4)) * HOUR, Date.now() - 30 * 60 * 1000));
  }
}

// the demo donor and a few regulars get a real donation history, so the profile
// timeline and every badge have something to show
function giveDonationHistory(list: DonationRequestDoc[], users: SeedUser[]) {
  const demoDonor = users[2];
  const setDonor = (r: DonationRequestDoc, user: SeedUser) => {
    r.donor = { id: user._id.toHexString(), name: user.name, email: user.email };
    r.bloodGroup = user.person.bloodGroup;
    const accepted = r.statusHistory.find((h) => h.status === "inprogress");
    if (accepted) accepted.by = user._id.toHexString();
  };

  // moves a finished request to another day, with every time in it
  const moveTo = (r: DonationRequestDoc, date: string) => {
    const shift = Date.parse(date) - Date.parse(r.donationDate);
    const move = (d: Date) => new Date(d.getTime() + shift);
    r.donationDate = date;
    r.createdAt = move(r.createdAt);
    r.updatedAt = move(r.updatedAt);
    r.statusHistory = r.statusHistory.map((h) => ({ ...h, at: move(h.at) }));
    if (r.confirmedAt) r.confirmedAt = move(r.confirmedAt);
  };

  const notMine = (r: DonationRequestDoc) => !r.requesterId.equals(demoDonor._id);
  const done = list.filter((r) => r.status === "done" && notMine(r)).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  // five donations about 91 days apart, the latest 100 days ago: the demo donor can give
  // again today, has every badge, and "Requests you can help" has rows on their home.
  // taken from the oldest finished ones, so the recent ones on the map stay as they are
  const demoDone = done.slice(-5).reverse();
  demoDone.forEach((r, i) => {
    setDonor(r, demoDonor);
    moveTo(r, addDays(today, -(100 + i * 91)));
    if (i === 1 || i === 3) r.urgency = "critical";
  });
  const open = list.find((r) => r.status === "inprogress" && notMine(r));
  // the demo donor is going to donate in a few days: the request the demo film opens
  // to show a phone number only the people on a request can see
  if (open) {
    setDonor(open, demoDonor);
    open.donationDate = addDays(today, 3);
  }

  // three regulars with 4, 3 and 3 donations
  const rest = done.filter((r) => !demoDone.includes(r));
  const regulars = [users[3 + 4], users[3 + 10], users[3 + 20]];
  rest.slice(0, 10).forEach((r, i) => setDonor(r, regulars[i < 4 ? 0 : i < 7 ? 1 : 2]));

  // the requester confirmed the demo donor's latest donation and said thank you
  const latest = demoDone[0];
  if (latest) {
    const doneAt = latest.statusHistory.find((h) => h.status === "done")?.at ?? latest.updatedAt;
    Object.assign(latest, {
      confirmedByRequester: true,
      confirmedAt: doneAt,
      thankYouNote: `Thank you so much. ${latest.recipientName.split(" ")[0]} is doing well after the operation.`,
    });
  }
  // and most requesters who closed their own request confirmed it too
  for (const r of list) {
    const closedBy = r.statusHistory.at(-1)?.by;
    if (r.status === "done" && closedBy === r.requesterId.toHexString() && !r.confirmedByRequester) {
      Object.assign(r, { confirmedByRequester: true, confirmedAt: r.statusHistory.at(-1)!.at });
    }
  }

  // a few requests need more than one bag: two in progress and still filling up,
  // one still waiting for its first donor (the open requests on the map stay as they are)
  const fill = (r: DonationRequestDoc | undefined, units: number, extra: number) => {
    if (!r) return;
    r.unitsNeeded = units;
    const first = r.donor ? [r.donor] : [];
    const more = users
      .slice(3)
      .filter(
        (u) =>
          u.role === "donor" &&
          !u._id.equals(r.requesterId) &&
          u._id.toHexString() !== r.donor?.id &&
          u !== demoDonor &&
          CAN_RECEIVE_FROM[r.bloodGroup].includes(u.person.bloodGroup),
      )
      .slice(0, extra)
      .map((u, k) => ({ id: u._id.toHexString(), name: u.name, email: u.email, at: new Date(r.createdAt.getTime() + (k + 3) * HOUR) }));
    const accepted = r.statusHistory.find((h) => h.status === "inprogress")?.at;
    r.donors = [...first.map((d) => ({ ...d, ...(accepted && { at: accepted }) })), ...more];
  };
  // at least three open requests the demo donor can give to, one of them in their district
  const suits = (r: DonationRequestDoc) => CAN_RECEIVE_FROM[r.bloodGroup].includes(demoDonor.person.bloodGroup);
  const openForDemo = list.filter((r) => r.status === "pending" && notMine(r) && r.donor?.id !== demoDonor._id.toHexString());
  const local = openForDemo.filter((r) => !suits(r) && r.recipientDistrict === demoDonor.person.district);
  for (const r of [...local, ...openForDemo.filter((r) => !suits(r))]) {
    if (openForDemo.filter(suits).length >= 3) break;
    r.bloodGroup = demoDonor.person.bloodGroup;
  }

  const inprogress = list.filter((r) => r.status === "inprogress");
  // the demo donor's own request: 1 of 2 donors so far
  fill(inprogress.find((r) => r.requesterId.equals(demoDonor._id)), 2, 0);
  // someone else's: 2 of 3 (not the one the demo donor is going to)
  fill(inprogress.find((r) => !r.requesterId.equals(demoDonor._id) && r.donor?.id !== demoDonor._id.toHexString()), 3, 1);
  fill(list.find((r) => r.status === "pending" && !r.requesterId.equals(demoDonor._id)), 2, 0);
}

function createFundings(users: SeedUser[]) {
  const givers = users.filter((u) => u.role !== "admin");
  const docs = Array.from({ length: 27 }, (_, i) => {
    const user = i % 8 === 0 ? users[2] : pick(givers);
    const createdAt = new Date(Date.now() - between(0, 178) * DAY - between(1, 20) * HOUR);
    const status = i === 25 ? "failed" : i === 26 ? "cancelled" : "paid";
    const tranId = `FUND-${createdAt.getTime().toString(36).toUpperCase()}-${String(i).padStart(4, "0")}`;
    return {
      userId: user._id,
      name: user.name,
      email: user.email,
      amount: pick(fundAmounts),
      currency: "BDT",
      tranId,
      status,
      ...(status === "paid" && {
        valId: `${createdAt.getTime().toString(36)}${i}SEED`,
        cardType: pick(cardTypes),
        paidAt: new Date(createdAt.getTime() + between(1, 4) * 60000),
      }),
      createdAt,
      seed: true,
    };
  });
  return docs;
}

// the last donation of everyone who finished a donation here, plus about half of the
// rest who say on their profile that they gave blood somewhere else in the last months
async function setLastDonations(db: Db, users: SeedUser[], requests: DonationRequestDoc[]) {
  const last = new Map<string, string>();
  for (const r of requests) {
    if (r.status !== "done" || !r.donor) continue;
    const prev = last.get(r.donor.id);
    if (!prev || prev < r.donationDate) last.set(r.donor.id, r.donationDate);
  }
  for (const [i, user] of users.entries()) {
    const id = user._id.toHexString();
    if (!last.has(id) && i >= 3 && rnd() < 0.5) last.set(id, addDays(today, -between(10, 180)));
  }
  // fallback in case the demo donor finished nothing: gave blood 100 days ago, so can give again
  const demo = users[2]._id.toHexString();
  if (!last.has(demo)) last.set(demo, addDays(today, -100));

  await Promise.all(
    [...last].map(([id, date]) => db.collection("user").updateOne({ _id: new ObjectId(id) }, { $set: { lastDonatedAt: date } })),
  );
  return last.size;
}

// join dates grow toward today (more people sign up every month), and nobody joins
// after the first request they posted or donated to
async function spreadJoins(db: Db, users: SeedUser[], requests: DonationRequestDoc[]) {
  const firstSeen = new Map<string, number>();
  const seen = (id: string, at: Date) => firstSeen.set(id, Math.min(firstSeen.get(id) ?? Infinity, at.getTime()));
  for (const r of requests) {
    seen(r.requesterId.toHexString(), r.createdAt);
    const accepted = r.statusHistory.find((h) => h.status === "inprogress");
    if (r.donor && accepted) seen(r.donor.id, accepted.at);
  }
  let recent = 0;
  await Promise.all(
    users.slice(3).map((u) => {
      const latest = Math.min(firstSeen.get(u._id.toHexString()) ?? Date.now(), Date.now()) - DAY;
      let at = new Date(Date.now() - (1 + 178 * rnd() ** 3) * DAY - between(0, 20) * HOUR);
      if (at.getTime() > latest) at = new Date(latest - between(1, 12) * DAY - between(0, 20) * HOUR);
      if (Date.now() - at.getTime() < 14 * DAY) recent++;
      return Promise.all([
        db.collection("user").updateOne({ _id: u._id }, { $set: { createdAt: at, updatedAt: at } }),
        db.collection("account").updateOne({ userId: u._id }, { $set: { createdAt: at, updatedAt: at } }),
      ]);
    }),
  );
  return recent;
}

// a few notes so the bell of each demo account is not empty
function createNotifications(users: SeedUser[], requests: Array<DonationRequestDoc & { _id?: ObjectId }>) {
  const [admin, volunteer, demoDonor] = users;
  const docs: Array<Record<string, unknown>> = [];
  const add = (userId: ObjectId, type: string, title: string, body: string, link: string, hoursAgo: number, read: boolean) =>
    docs.push({ userId, type, title, body, link, read, createdAt: new Date(Date.now() - hoursAgo * HOUR), seed: true });

  const mineOpen = requests.find((r) => r.requesterId.equals(demoDonor._id) && r.status === "inprogress" && r.donor);
  if (mineOpen?.donor) {
    add(demoDonor._id, "donation_offer", "A donor is coming",
      `${mineOpen.donor.name} will donate ${mineOpen.bloodGroup} blood for ${mineOpen.recipientName} on ${readableDateTime(mineOpen.donationDate, mineOpen.donationTime)}.`,
      `/donation-requests/${mineOpen._id}`, 3, false);
  }
  // the name of whoever made the last status change
  const closedBy = (r: DonationRequestDoc) => users.find((u) => u._id.toHexString() === r.statusHistory.at(-1)?.by)?.name ?? r.requesterName;
  const helped = requests.find((r) => r.donor?.id === demoDonor._id.toHexString() && r.status === "done");
  if (helped) {
    add(demoDonor._id, "request_done", "Donation completed",
      `${closedBy(helped)} marked the ${helped.bloodGroup} donation for ${helped.recipientName} at ${helped.hospitalName} as done. Thank you for helping.`,
      `/donation-requests/${helped._id}`, 30, false);
  }
  const canceled = requests.find((r) => r.requesterId.equals(demoDonor._id) && r.status === "canceled");
  if (canceled) {
    add(demoDonor._id, "request_canceled", "Donation request canceled",
      `${closedBy(canceled)} canceled the ${canceled.bloodGroup} donation for ${canceled.recipientName} at ${canceled.hospitalName}.`,
      `/donation-requests/${canceled._id}`, 120, true);
  }
  add(volunteer._id, "role_changed", "You are a volunteer now",
    `${admin.name} changed your role from donor to volunteer. Your dashboard shows the pages for your new role.`, "/dashboard", 24 * 150, true);
  return docs;
}

try {
  const db = await getDb();
  const removed = await clearOldSeed(db);
  if (removed) console.log(`removed the old demo data (${removed} users)`);

  const users = await createUsers(db);
  const requests = createRequests(users);
  const fundings = createFundings(users);
  const { insertedIds } = await db.collection("donationRequests").insertMany(requests);
  requests.forEach((r, i) => Object.assign(r, { _id: insertedIds[i] }));
  // the requester of the demo donor's upcoming donation has a phone, so he sees it on the details page
  const demoId = users[2]._id.toHexString();
  const upcoming = requests.find((r) => r.status === "inprogress" && r.donor?.id === demoId);
  if (upcoming) {
    await db.collection("user").updateOne({ _id: upcoming.requesterId, phone: { $exists: false } }, { $set: { phone: "+880 1712-480316" } });
  }
  const withLastDonation = await setLastDonations(db, users, requests);
  const joinedRecently = await spreadJoins(db, users, requests);
  await db.collection("notifications").insertMany(createNotifications(users, requests));
  const stories = await createStories(db, users, requests);
  await db.collection("fundings").insertMany(fundings);
  await db.collection("contactMessages").insertMany(
    contactMessages.map(({ handled, daysAgo, ...m }) => {
      const createdAt = new Date(Date.now() - daysAgo * DAY);
      return {
        ...m,
        email: `${m.email.split("@")[0]}@${domain}`,
        status: handled ? "handled" : "new",
        // the admin answered within a day
        handledAt: handled ? new Date(createdAt.getTime() + 0.4 * DAY) : null,
        handledBy: handled ? users[0]._id.toHexString() : null, // the demo admin
        createdAt,
        seed: true,
      };
    }),
  );

  const count = (s: string) => requests.filter((r) => r.status === s).length;
  console.log(`database: ${config.dbName}`);
  console.log(`stories: ${stories} (3 on the home page, 2 waiting for the admin)`);
  console.log(`users: ${users.length} (admin@${domain}, volunteer@${domain}, donor@${domain} + ${users.length - 3} donors)`);
  console.log(
    `requests: ${requests.length} (pending ${count("pending")}, inprogress ${count("inprogress")}, done ${count("done")}, canceled ${count("canceled")})`,
  );
  console.log(`donors with a last donation date: ${withLastDonation}, joined in the last 2 weeks: ${joinedRecently}`);
  console.log(
    `urgency: critical ${requests.filter((r) => r.urgency === "critical").length}, urgent ${requests.filter((r) => r.urgency === "urgent").length}`,
  );
  console.log(`fundings: ${fundings.filter((f) => f.status === "paid").length} paid, total ${fundings.filter((f) => f.status === "paid").reduce((s, f) => s + f.amount, 0)} BDT`);
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
} finally {
  await closeDb();
}
