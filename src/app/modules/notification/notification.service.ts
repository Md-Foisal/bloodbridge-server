import { ObjectId } from "mongodb";
import { notificationsCol } from "../../config/collections.js";
import { AppError } from "../../utils/AppError.js";
import type { NotificationDoc, NotificationType } from "./notification.interface.js";

type NewNotification = { userId: ObjectId | string; type: NotificationType; title: string; body: string; link: string };

/**
 * saves notifications for other people. called from inside other handlers,
 * so a failure here is logged and never breaks the action itself
 */
async function notify(list: NewNotification[]) {
  const docs: NotificationDoc[] = list
    .filter((n) => typeof n.userId !== "string" || ObjectId.isValid(n.userId))
    .map((n) => ({
      ...n,
      userId: typeof n.userId === "string" ? new ObjectId(n.userId) : n.userId,
      read: false,
      createdAt: new Date(),
    }));
  if (!docs.length) return;
  try {
    await (await notificationsCol()).insertMany(docs);
  } catch (err) {
    console.error("notify:", err instanceof Error ? err.message : err);
  }
}

const unreadCount = async (userId: ObjectId) => (await notificationsCol()).countDocuments({ userId, read: false });

async function mine(userId: ObjectId, limit: number) {
  const col = await notificationsCol();
  const [data, unread] = await Promise.all([
    col.find({ userId }).sort({ createdAt: -1, _id: -1 }).limit(limit).toArray(),
    unreadCount(userId),
  ]);
  return { data, meta: { unread } };
}

async function markRead(userId: ObjectId, id: ObjectId) {
  const col = await notificationsCol();
  const doc = await col.findOne({ _id: id });
  if (!doc) throw new AppError(404, "Notification not found", "NOT_FOUND");
  if (!doc.userId.equals(userId)) throw new AppError(403, "This notification is not yours", "NOT_OWNER");
  const updated = await col.findOneAndUpdate({ _id: id }, { $set: { read: true } }, { returnDocument: "after" });
  return { data: updated, meta: { unread: await unreadCount(userId) } };
}

async function markAllRead(userId: ObjectId) {
  const { modifiedCount } = await (await notificationsCol()).updateMany({ userId, read: false }, { $set: { read: true } });
  return { data: { updated: modifiedCount }, meta: { unread: 0 } };
}

export const notificationService = { notify, mine, markRead, markAllRead };
