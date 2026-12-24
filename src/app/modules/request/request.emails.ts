import type { Filter } from "mongodb";
import { usersCol } from "../../config/collections.js";
import { config } from "../../config/index.js";
import { CAN_RECEIVE_FROM } from "../../utils/constants.js";
import { addDays, DONATION_GAP_DAYS, dhakaDate, readableDateTime } from "../../utils/dates.js";
import { escapeHtml, type Email, sendEmails } from "../../utils/mailer.js";
import { geoService } from "../geo/geo.service.js";
import type { UserDoc } from "../user/user.interface.js";
import { completeProfile } from "../user/user.utils.js";
import type { DonationRequestDoc } from "./request.interface.js";

const MAX_EMAILS = 20;
const ENOUGH_IN_DISTRICT = 5;

// who should hear about a new request: a suitable blood group, available, rested 90 days,
// emails switched on, in the same district first and then the rest of the division
export async function nearbyDonors(request: DonationRequestDoc): Promise<Array<Pick<UserDoc, "_id" | "name" | "email">>> {
  const base: Filter<UserDoc> = {
    status: { $ne: "blocked" },
    ...completeProfile,
    _id: { $ne: request.requesterId },
    bloodGroup: { $in: CAN_RECEIVE_FROM[request.bloodGroup] },
    available: { $ne: false },
    emailNearby: { $ne: false },
    email: { $type: "string", $ne: "" },
    $or: [{ lastDonatedAt: { $in: [null, ""] } }, { lastDonatedAt: { $lte: addDays(dhakaDate(), -DONATION_GAP_DAYS) } }],
  };
  const users = await usersCol();
  const pick = (filter: Filter<UserDoc>, limit: number) =>
    users.find(filter, { projection: { name: 1, email: 1 } }).sort({ lastDonatedAt: 1, _id: 1 }).limit(limit).toArray();

  const inDistrict = await pick({ ...base, districtId: request.recipientDistrictId }, MAX_EMAILS);
  if (inDistrict.length >= ENOUGH_IN_DISTRICT) return inDistrict;
  const neighbours = geoService.neighbours(request.recipientDistrictId);
  if (!neighbours.length) return inDistrict;
  return [...inDistrict, ...(await pick({ ...base, districtId: { $in: neighbours } }, MAX_EMAILS - inDistrict.length))];
}

const link = (id: unknown) => `${config.clientUrl}/donation-requests/${String(id)}`;
const footer = `You get this because "Email me about nearby requests" is on in your BloodBridge profile. Turn it off any time: ${config.clientUrl}/dashboard/profile`;

// "a patient near you needs B-": where and when, never the requester's contact details
export async function emailNearbyDonors(request: DonationRequestDoc) {
  const donors = await nearbyDonors(request);
  const when = readableDateTime(request.donationDate, request.donationTime);
  const where = `${request.hospitalName}, ${request.recipientUpazila}, ${request.recipientDistrict}`;
  const urgent = request.urgency === "critical" ? "Critical: " : request.urgency === "urgent" ? "Urgent: " : "";
  const emails: Email[] = donors.map((donor) => ({
    to: donor.email,
    subject: `${urgent}A patient near you needs ${request.bloodGroup}`,
    text: `Hi ${donor.name.split(" ")[0]},\n\nA patient near you needs ${request.bloodGroup} blood.\nWhere: ${where}\nWhen: ${when}\n\nCan you help? ${link(request._id)}\n\n${footer}`,
    html: `<p>Hi ${escapeHtml(donor.name.split(" ")[0])},</p>
<p>A patient near you needs <strong>${request.bloodGroup}</strong> blood.</p>
<p>Where: ${escapeHtml(where)}<br>When: ${escapeHtml(when)}</p>
<p><a href="${link(request._id)}">See the request and help</a></p>
<p style="color:#777;font-size:12px">${escapeHtml(footer)}</p>`,
  }));
  return sendEmails(emails);
}

// to the requester when someone presses Donate
export async function emailDonorComing(request: DonationRequestDoc, donor: Pick<UserDoc, "name" | "bloodGroup">) {
  const when = readableDateTime(request.donationDate, request.donationTime);
  const who = `${donor.name}${donor.bloodGroup ? ` (${donor.bloodGroup})` : ""}`;
  return sendEmails([
    {
      to: request.requesterEmail,
      subject: "A donor is on the way",
      text: `Good news: ${who} will donate for ${request.recipientName} on ${when}.\n\nDetails: ${link(request._id)}`,
      html: `<p>Good news: <strong>${escapeHtml(who)}</strong> will donate for ${escapeHtml(request.recipientName)} on ${escapeHtml(when)}.</p>
<p><a href="${link(request._id)}">Open the request</a></p>`,
    },
  ]);
}

// a short plain note to a few people about one request (dropped donors, a donor who can't make it)
export async function emailAboutRequest(to: string[], request: DonationRequestDoc, subject: string, line: string) {
  const people = [...new Set(to.filter(Boolean))];
  return sendEmails(
    people.map((email) => ({
      to: email,
      subject,
      text: `${line}\n\nOpen the request: ${link(request._id)}`,
      html: `<p>${escapeHtml(line)}</p>\n<p><a href="${link(request._id)}">Open the request</a></p>`,
    })),
  );
}
