import { contactCol } from "../../config/collections.js";
import { paged, skipFor, type PageQuery } from "../../utils/pagination.js";
import type { ContactMessageDoc } from "./contact.interface.js";
import type { ContactInput } from "./contact.validation.js";

async function create(input: ContactInput) {
  const doc: ContactMessageDoc = { ...input, createdAt: new Date() };
  const { insertedId } = await (await contactCol()).insertOne(doc);
  return { ...doc, _id: insertedId };
}

async function list(query: PageQuery) {
  const col = await contactCol();
  const [data, total] = await Promise.all([
    col.find().sort({ createdAt: -1 }).skip(skipFor(query)).limit(query.limit).toArray(),
    col.countDocuments(),
  ]);
  return paged(data, total, query);
}

export const contactService = { create, list };
