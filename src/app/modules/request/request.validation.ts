import { z } from "zod";
import { MAX_UNITS, REPORT_REASONS, REQUEST_STATUSES, URGENCIES, WITHDRAW_REASONS } from "../../utils/constants.js";
import { dhakaDate, dhakaTime, isRealDate } from "../../utils/dates.js";
import { pageQuerySchema } from "../../utils/pagination.js";
import { bloodGroupQuery, bloodGroupSchema, geoId, optionalQuery } from "../../utils/zod.js";

const text = (label: string, min: number, max: number) =>
  z
    .string({ error: `${label} is required` })
    .trim()
    .min(min, min > 1 ? `${label} must be at least ${min} characters` : `${label} is required`)
    .max(max, `${label} must be at most ${max} characters`);

const donationDate = z
  .string({ error: "Donation date is required" })
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Donation date must look like 2026-12-31")
  .refine(isRealDate, "Donation date is not a real date");

const donationTime = z
  .string({ error: "Donation time is required" })
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Donation time must look like 14:30");

const notInPast = (date: string) => date >= dhakaDate();

// requester name/email and status are not in the form: they come from the token and default to pending
const requestFields = {
  recipientName: text("Recipient name", 2, 80),
  recipientDistrictId: geoId,
  recipientUpazilaId: geoId,
  hospitalName: text("Hospital name", 3, 120),
  fullAddress: text("Full address", 3, 200),
  bloodGroup: bloodGroupSchema,
  donationDate,
  donationTime,
  requestMessage: text("Request message", 10, 1000),
  urgency: z.enum(URGENCIES, { error: "Urgency must be critical, urgent or normal" }),
  unitsNeeded: z
    .number({ error: "Bags needed must be a number" })
    .int("Bags needed must be a whole number")
    .min(1, "At least 1 bag")
    .max(MAX_UNITS, `At most ${MAX_UNITS} bags`),
};

const note = z.string().trim().max(300, "Keep the note under 300 characters");

// today is fine, but not a time that has already gone (dhaka time)
export const isLaterToday = (date: string, time: string) => date !== dhakaDate() || time > dhakaTime();

export const createRequestSchema = z
  .object({
    ...requestFields,
    donationDate: donationDate.refine(notInPast, "Donation date can't be in the past"),
    urgency: requestFields.urgency.default("normal"),
    unitsNeeded: requestFields.unitsNeeded.default(1),
  })
  .refine((b) => isLaterToday(b.donationDate, b.donationTime), { message: "Pick a time later than now", path: ["donationTime"] });

// every field optional on edit, the past date check runs in the service only if the date changed
export const updateRequestSchema = z
  .object(requestFields)
  .partial()
  .refine((body) => Object.values(body).some((v) => v !== undefined), { message: "Nothing to update" });

export const statusSchema = z.object({
  status: z.enum(REQUEST_STATUSES, { error: "Status must be pending, inprogress, done or canceled" }),
  // the requester's thank-you when they mark it done
  note: note.optional(),
});

export const withdrawSchema = z.object({
  reason: z.enum(WITHDRAW_REASONS, { error: "Pick a reason" }),
});

export const confirmSchema = z.object({ note: note.optional() });

export const reportSchema = z.object({
  reason: z.enum(REPORT_REASONS, { error: "Pick a reason" }),
  note: z.string().trim().max(300, "Keep the note under 300 characters").optional(),
});

export const forMeQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(10).default(3),
});

export const statusFilter = optionalQuery(z.enum(REQUEST_STATUSES, { error: "Unknown status filter" }));

export const urgencyFilter = optionalQuery(z.enum(URGENCIES, { error: "Unknown urgency filter" }));

export const mineQuerySchema = pageQuerySchema.extend({ status: statusFilter, urgency: urgencyFilter });

// ?current=true -> only the ones whose donation time is still ahead
const flag = optionalQuery(z.enum(["true", "false", "1", "0"], { error: "current must be true or false" })).transform((v) => v === "true" || v === "1");

export const PENDING_SORTS = ["urgent", "soonest", "newest"] as const;
export type PendingSort = (typeof PENDING_SORTS)[number];

export const pendingQuerySchema = pageQuerySchema.extend({
  current: flag,
  // an unknown sort just falls back to the default order
  sort: z.enum(PENDING_SORTS).catch("urgent").default("urgent"),
  bloodGroup: bloodGroupQuery,
  districtId: optionalQuery(geoId),
  urgency: urgencyFilter,
});

export const allQuerySchema = pageQuerySchema.extend({
  status: statusFilter,
  bloodGroup: bloodGroupQuery,
  districtId: optionalQuery(geoId),
  search: optionalQuery(z.string().trim().max(80)),
  urgency: urgencyFilter,
});

export type CreateRequestInput = z.infer<typeof createRequestSchema>;
export type UpdateRequestInput = z.infer<typeof updateRequestSchema>;
