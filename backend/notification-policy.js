import db from "./database.js";
import { principalConfigured } from "./auth.js";

// Mỗi sự kiện có chức năng và vai trò nhận. userId là người phát sinh sự kiện.
const policies = {
  "borrow.request": ["borrow", ["equipment"]],
  "borrow.received": ["borrow", ["equipment"]],
  "borrow.extension": ["borrow", ["equipment"]],
  "borrow.extensionApproved": ["borrow", ["equipment"]],
  "borrow.earlyReturn": ["borrow", ["equipment"]],
  "borrow.feedback": ["borrow", ["equipment"]],
  "borrow.status": ["borrow", ["equipment"]],
  "borrow.expired": ["borrow", ["equipment"]],
  "borrow.cancel": ["borrow", ["equipment"]],
  "chemical.request": ["chemical", ["equipment"]],
  "incident.report": ["incident", ["equipment"]],
  "maintenance.request": ["maintenance", ["equipment"]],
  "loss.report": ["loss", ["principal"]],
  "disposal.request": ["disposal", ["principal"]],
  "audit.finished": ["audit", ["principal"]],
  "audit.resubmitted": ["audit", ["principal"]],
  "procurement.request": ["procurement", ["equipment", "principal", "head"]],
  "procurement.aggregated": ["procurement", ["equipment", "principal"]],
  "account.request": ["accounts", ["sysadmin"]],
  "privacy.request": ["privacy", ["sysadmin"]],
};

// Nhận diện thông báo cũ chưa có mã sự kiện.
function legacyEvent(n) {
  const t = n.title || "";
  if (/tài khoản mới/i.test(t)) return "account.request";
  if (/dữ liệu cá nhân/i.test(t)) return "privacy.request";
  if (/báo mất/i.test(t)) return "loss.report";
  if (/ghi giảm|thanh lý/i.test(t)) return "disposal.request";
  if (/kiểm kê/i.test(t)) return "audit.resubmitted";
  if (/mua sắm/i.test(t)) return "procurement.aggregated";
  if (/hóa chất|vật tư/i.test(t)) return "chemical.request";
  if (/bảo trì/i.test(t)) return "maintenance.request";
  if (/sự cố|báo hỏng/i.test(t)) return "incident.report";
  if (n.recordId || n.type === "borrow" || n.type === "return" || n.type === "overdue") return "borrow.status";
  return "system.legacy";
}

export function notificationScope(n) {
  const event = n.event || legacyEvent(n);
  const [category, roles] = policies[event] || ["system", ["equipment"]];
  return { event, category, roles };
}

export function canReceiveNotification(n, user) {
  if (!user?.id) return false;
  const { roles, event } = notificationScope(n);
  const userRoles = new Set(user.roles || []);
  if (user.isEquipment) userRoles.add("equipment");
  if (user.isPrincipal) userRoles.add("principal");
  if (user.isSysadmin) userRoles.add("sysadmin");
  if (user.isHead) userRoles.add("head");
  // Khi chưa có BGH, nghiệp vụ cho phép nhân viên thiết bị ra quyết định.
  if (!principalConfigured() && roles.includes("principal") && user.isAdmin) return true;
  if (n.special && ["borrow.request", "borrow.extension"].includes(event) && userRoles.has("principal")) return true;
  return roles.some(role => {
    if (!userRoles.has(role)) return false;
    if (role === "head") return !!user.group && (n.recipientGroups || []).includes(user.group);
    return true;
  });
}

export async function listFor(user, { limit = 50, unreadOnly = false } = {}) {
  const all = await db.notifications.list({ limit: 200 });
  return all.filter(n => canReceiveNotification(n, user)).map(n => ({
    ...n, ...notificationScope(n),
    read: !!n.read || (Array.isArray(n.readBy) && n.readBy.includes(user.id)),
    // Không trả danh sách người đã đọc cho trình duyệt.
    readBy: undefined,
  })).filter(n => !unreadOnly || !n.read).slice(0, limit);
}

export async function markFor(user, id) {
  const visible = await listFor(user, { limit: 200 });
  const ids = visible.filter(n => !n.read && (!id || n.id === id)).map(n => n.id);
  if (id && !visible.some(n => n.id === id)) return null;
  await db.notifications.markReadBy(ids, user.id);
  return { updated: ids.length };
}
