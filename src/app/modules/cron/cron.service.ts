import { requestsCol, usersCol } from "../../config/collections.js";
import { config } from "../../config/index.js";
import { addDays, DONATION_GAP_DAYS, dhakaDate } from "../../utils/dates.js";
import { escapeHtml, sendEmails } from "../../utils/mailer.js";
import { completeProfile } from "../user/user.utils.js";

// gmail allows about 500 a day, the match emails need room too
const MAX_REMINDERS = 100;

// once a day: donors whose 90 days of rest ended yesterday hear they can give again
async function donateAgain(today = dhakaDate()) {
  const lastDonatedAt = addDays(today, -DONATION_GAP_DAYS);
  const people = await (await usersCol())
    .find(
      { status: { $ne: "blocked" }, ...completeProfile, emailNearby: { $ne: false }, lastDonatedAt, email: { $type: "string", $ne: "" } },
      { projection: { name: 1, email: 1, bloodGroup: 1 } },
    )
    .limit(MAX_REMINDERS)
    .toArray();
  const link = `${config.clientUrl}/donation-requests`;
  const sent = await sendEmails(
    people.map((p) => {
      const first = p.name.split(" ")[0];
      return {
        to: p.email,
        subject: "You can donate blood again",
        text: `Hi ${first},\n\nIt has been 90 days since your last donation, so you can give ${p.bloodGroup} blood again from today. See who needs it now: ${link}\n\nYou get this because "Email me about nearby requests" is on in your profile: ${config.clientUrl}/dashboard/profile`,
        html: `<p>Hi ${escapeHtml(first)},</p>
<p>It has been 90 days since your last donation, so you can give <strong>${p.bloodGroup}</strong> blood again from today.</p>
<p><a href="${link}">See who needs it now</a></p>
<p style="color:#777;font-size:12px">You get this because "Email me about nearby requests" is on in your profile.</p>`,
      };
    }),
  );
  return { date: today, found: people.length, sent };
}

// demo data that never runs dry: seeded open and in-progress requests whose date is two days away or less
// move 14 to 21 days ahead, so the public list and the map always have open requests.
// requests real people post are never touched
async function refreshDemoRequests(today = dhakaDate()) {
  const col = await requestsCol();
  const due = await col.find({ seed: true, status: { $in: ["pending", "inprogress"] }, donationDate: { $lte: addDays(today, 2) } }, { projection: { _id: 1 } }).toArray();
  if (!due.length) return 0;
  const now = new Date();
  await col.bulkWrite(
    due.map((r, i) => ({
      updateOne: {
        filter: { _id: r._id },
        update: { $set: { donationDate: addDays(today, 14 + ((i * 3 + r._id.getTimestamp().getSeconds()) % 8)), updatedAt: now } },
      },
    })),
  );
  return due.length;
}

async function daily(today = dhakaDate()) {
  const moved = await refreshDemoRequests(today);
  return { ...(await donateAgain(today)), demoRequestsMoved: moved };
}

export const cronService = { donateAgain, refreshDemoRequests, daily };
