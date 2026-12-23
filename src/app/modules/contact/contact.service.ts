import type { Filter, ObjectId } from "mongodb";
import { contactCol } from "../../config/collections.js";
import type { AuthUser } from "../../middlewares/auth.js";
import { AppError } from "../../utils/AppError.js";
import { paged, skipFor, type PageQuery } from "../../utils/pagination.js";
import type { ContactMessageDoc, ContactStatus } from "./contact.interface.js";
import type { ContactInput } from "./contact.validation.js";

// a message without a status is an old one nobody has handled yet
const statusFilter = (status: ContactStatus): Filter<ContactMessageDoc> =>
  status === "handled" ? { status: "handled" } : { status: { $ne: "handled" } };

// old docs get the defaults on the way out, so the inbox always has topic and status
const shape = (doc: ContactMessageDoc) => ({
  ...doc,
  topic: doc.topic ?? "other",
  status: doc.status ?? "new",
  handledAt: doc.handledAt ?? null,
  handledBy: doc.handledBy ?? null,
});

async function create(input: ContactInput) {
  const doc: ContactMessageDoc = { ...input, status: "new", createdAt: new Date() };
  const { insertedId } = await (await contactCol()).insertOne(doc);
  return shape({ ...doc, _id: insertedId });
}

async function list(query: PageQuery & { status?: ContactStatus }) {
  const col = await contactCol();
  const filter = query.status ? statusFilter(query.status) : {};
  const [data, total, newCount] = await Promise.all([
    col.find(filter).sort({ createdAt: -1, _id: -1 }).skip(skipFor(query)).limit(query.limit).toArray(),
    col.countDocuments(filter),
    col.countDocuments(statusFilter("new")),
  ]);
  return paged(data.map(shape), total, query, { newCount });
}

async function countNew() {
  return { new: await (await contactCol()).countDocuments(statusFilter("new")) };
}

async function setStatus(admin: AuthUser, id: ObjectId, status: ContactStatus) {
  const handled = status === "handled";
  const doc = await (await contactCol()).findOneAndUpdate(
    { _id: id },
    { $set: { status, handledAt: handled ? new Date() : null, handledBy: handled ? admin.id : null } },
    { returnDocument: "after" },
  );
  if (!doc) throw new AppError(404, "Message not found", "NOT_FOUND");
  return shape(doc);
}

export const contactService = { create, list, countNew, setStatus };
