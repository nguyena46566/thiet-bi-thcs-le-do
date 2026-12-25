import db, { newId } from "./database.js";
import { listFor, markFor } from "./notification-policy.js";

export async function createNotification({ type, title, message, recordId, userId, userName, event, recipientGroups, special }) {
  return db.notifications.create({
    id: newId(), type, title, message, event: event || null,
    recipientGroups: recipientGroups || [], special: !!special,
    recordId: recordId || null, userId: userId || null, userName: userName || null,
    read: false, readBy: [], createdAt: new Date().toISOString(),
  });
}
export const getNotifications = (opts) => db.notifications.list(opts);
export const getUnreadCount = () => db.notifications.unreadCount();
export const markAsRead = (id) => db.notifications.markRead(id);
export const markAllAsRead = () => db.notifications.markAllRead();
export const deleteNotification = (id) => db.notifications.remove(id);
export { listFor, markFor };
export default { createNotification, getNotifications, getUnreadCount, markAsRead, markAllAsRead, deleteNotification, listFor, markFor };
