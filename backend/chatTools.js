/**
 * Định nghĩa công cụ (tool) cho chatbot + hàm thực thi.
 * LLM chỉ "gọi" công cụ; dữ liệu thật luôn lấy từ danh mục/CSDL của website.
 */
import {
  searchEquipment, suggestForLesson, searchRules, analyzeShortages,
  getEquipment, availabilityOf, parseDate, formatDate, hoursUntilBorrow, MIN_NOTICE_HOURS,
} from "./equipment.js";
import db from "./database.js";

// Khớp với SUBJECTS trong src/subjects.ts
export const SUBJECTS = [
  { id: "hoa-hoc", name: "Hóa học", group: "Tổ Khoa học tự nhiên", category: "teaching" },
  { id: "vat-li", name: "Vật lí", group: "Tổ Khoa học tự nhiên", category: "teaching" },
  { id: "sinh-hoc", name: "Sinh học", group: "Tổ Khoa học tự nhiên", category: "teaching" },
  { id: "cong-nghe", name: "Công nghệ", group: "Tổ Khoa học tự nhiên", category: "teaching" },
  { id: "toan-hoc", name: "Toán học", group: "Tổ Toán – Tin", category: "teaching" },
  { id: "lich-su-dia-li", name: "Lịch Sử - Địa lí", group: "Tổ Khoa học xã hội", category: "teaching" },
  { id: "gdtc", name: "GDTC", group: "Tổ Nghệ thuật – Thể chất", category: "teaching" },
  { id: "ngu-van-gdcd", name: "Ngữ văn - GDCD", group: "Tổ Khoa học xã hội", category: "teaching" },
  { id: "tieng-anh", name: "Tiếng Anh", group: "Tổ Ngoại ngữ", category: "teaching" },
  { id: "tin-hoc", name: "Tin học", group: "Tổ Toán – Tin", category: "teaching" },
  { id: "am-nhac", name: "Âm nhạc", group: "Tổ Nghệ thuật – Thể chất", category: "teaching" },
  { id: "mi-thuat", name: "Mĩ thuật", group: "Tổ Nghệ thuật – Thể chất", category: "teaching" },
  { id: "dung-chung", name: "Thiết bị dùng chung", group: "Toàn trường", category: "shared" },
];
const SUBJECT_IDS = SUBJECTS.map((s) => s.id);
const PERIODS = ["Tiết 1", "Tiết 2", "Tiết 3", "Tiết 4", "Tiết 5"]; // khớp form mượn

export const TOOLS = [
  {
    name: "search_equipment",
    description:
      "Tìm thiết bị trong danh mục theo từ khóa, môn và khối. Dùng khi giáo viên hỏi 'có ... không', 'tìm ...'. " +
      "Kết quả có mã (id), tên, tồn kho tổng và vị trí; KHÔNG cho biết còn trống theo ngày (dùng check_availability).",
    input_schema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Từ khóa tìm kiếm, ví dụ 'kính hiển vi', 'lực đẩy'." },
        subjectId: { type: "string", enum: SUBJECT_IDS, description: "Lọc theo môn (không bắt buộc)." },
        grade: { type: "integer", minimum: 6, maximum: 9, description: "Lọc theo khối lớp (không bắt buộc)." },
      },
      required: ["query"],
    },
  },
  {
    name: "suggest_for_lesson",
    description:
      "Gợi ý thiết bị cần cho một bài dạy. Trả về bài học khớp trong phân phối chương trình (source=lesson_plan) " +
      "hoặc gợi ý theo từ khóa (source=keyword_fallback, độ tin cậy thấp hơn - hãy nói rõ với giáo viên). " +
      "Nếu có ngày mượn/trả thì kèm số lượng còn trống.",
    input_schema: {
      type: "object",
      properties: {
        subjectId: { type: "string", enum: SUBJECT_IDS },
        grade: { type: "integer", minimum: 6, maximum: 9 },
        topic: { type: "string", description: "Tên bài hoặc chủ đề, ví dụ 'áp suất chất lỏng'." },
        borrowDate: { type: "string", description: "DD/MM/YYYY (không bắt buộc)." },
        returnDate: { type: "string", description: "DD/MM/YYYY (không bắt buộc)." },
      },
      required: ["topic"],
    },
  },
  {
    name: "check_availability",
    description:
      "Kiểm tra số lượng còn trống của một hoặc nhiều thiết bị trong khoảng ngày mượn-trả, " +
      "dựa trên các phiếu đang 'Chờ duyệt' hoặc 'Mượn'. Luôn gọi công cụ này trước khi khẳng định còn/hết thiết bị.",
    input_schema: {
      type: "object",
      properties: {
        equipmentIds: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 6, description: "Mã thiết bị lấy từ kết quả search_equipment / suggest_for_lesson." },
        borrowDate: { type: "string", description: "DD/MM/YYYY" },
        returnDate: { type: "string", description: "DD/MM/YYYY; bỏ trống nếu mượn trả trong ngày." },
        slot: { type: "string", enum: ["S1", "S2", "S3", "S4", "S5", "C1", "C2", "C3", "C4", "C5"] },
      },
      required: ["equipmentIds", "borrowDate"],
    },
  },
  {
    name: "draft_borrow_request",
    description:
      "Soạn BẢN NHÁP phiếu mượn để giáo viên xem, bấm 'Điền vào form' hoặc bấm gửi. Công cụ này KHÔNG gửi phiếu. " +
      "Gọi khi đã biết môn, thiết bị và ngày mượn, giáo viên đã đồng ý thiết bị/ngày. Các mục chưa biết (lớp, tiết, PPCT, ngày trả) có thể bỏ trống: " +
      "giáo viên sẽ tự điền nốt trong form. Công cụ tự kiểm tra ngày và tồn kho; nếu lỗi sẽ trả về lý do.",
    input_schema: {
      type: "object",
      properties: {
        subjectId: { type: "string", enum: SUBJECT_IDS },
        className: { type: "string", description: "Ví dụ 8A1, có thể điền sau trên ứng dụng." },
        items: {
          type: "array", minItems: 1, maxItems: 6,
          items: {
            type: "object",
            properties: { equipmentId: { type: "string" }, quantity: { type: "integer", minimum: 1 } },
            required: ["equipmentId", "quantity"],
          },
        },
        borrowDate: { type: "string", description: "DD/MM/YYYY" },
        returnDate: { type: "string", description: "DD/MM/YYYY. Bỏ trống = trả trong ngày mượn." },
        period: { type: "string", enum: PERIODS, description: "Tiết dạy trong ngày." },
        periodPPCT: { type: "string", description: "Tiết theo PPCT, ví dụ 'Tiết 25 - Bài 12'." },
        notes: { type: "string" },
      },
      required: ["subjectId", "items", "borrowDate"],
    },
  },
  {
    name: "suggest_shortages",
    description: "Phân tích danh mục kho để đề xuất bổ sung các thiết bị đang thiếu hoặc hỏng/mất, bao gồm bàn ghế học sinh, bàn ghế giáo viên, quạt, đèn, máy chiếu (category='shared') và thiết bị dạy học bộ môn (category='teaching').",
    input_schema: {
      type: "object",
      properties: {
        category: { type: "string", enum: ["teaching", "shared"], description: "Lọc theo nhóm: 'shared' (thiết bị dùng chung, bàn ghế) hoặc 'teaching' (thiết bị dạy học). Bỏ trống = toàn trường." },
        classCount: { type: "integer", minimum: 1, maximum: 80, description: "Số lớp học thực tế của trường (nếu giáo viên/BGH cung cấp, vd 20 lớp) để tính định mức bàn ghế/quạt/đèn." },
      },
    },
  },
  {
    name: "get_rules",
    description: "Tra cứu nội quy mượn/trả thiết bị (thời hạn đăng ký, trả trễ, hư hỏng, mất...). Dùng khi giáo viên hỏi về quy định.",
    input_schema: {
      type: "object",
      properties: { question: { type: "string", description: "Câu hỏi hoặc từ khóa về nội quy." } },
      required: ["question"],
    },
  },
];

async function draftBorrowRequest(input, ctx) {
  const subject = SUBJECTS.find((s) => s.id === input.subjectId);
  if (!subject) return { ok: false, error: "Môn học không hợp lệ." };

  const from = parseDate(input.borrowDate);
  const to = parseDate(input.returnDate || input.borrowDate);
  if (!from || !to) return { ok: false, error: "Ngày không hợp lệ, cần định dạng DD/MM/YYYY." };
  if (to < from) return { ok: false, error: "Ngày trả phải sau hoặc bằng ngày mượn." };

  const period = input.period ? String(input.period) : "";
  if (period && !PERIODS.includes(period)) return { ok: false, error: `Tiết trong ngày phải là một trong: ${PERIODS.join(", ")}.` };
  if (!Array.isArray(input.items) || !input.items.length) return { ok: false, error: "Cần ít nhất một thiết bị." };

  // Quy định: đăng ký trước ít nhất 24 giờ (tính đến giờ bắt đầu của tiết dạy).
  // Chưa biết tiết thì tính theo tiết sớm nhất (Tiết 1) cho chắc chắn.
  const hours = hoursUntilBorrow(input.borrowDate, period || "Tiết 1");
  if (hours === null || hours < MIN_NOTICE_HOURS) {
    return { ok: false, error: `Phải đăng ký trước ít nhất ${MIN_NOTICE_HOURS} giờ, nhưng ${period || "buổi sáng"} ngày ${formatDate(from)} chỉ còn khoảng ${Math.max(0, Math.floor(hours ?? 0))} giờ. Hãy chọn ngày hoặc tiết muộn hơn.` };
  }

  const records = await db.records.findActive();
  const lines = [];
  const items = [];
  const conflicts = [];
  for (const it of input.items.slice(0, 6)) {
    const eq = getEquipment(it?.equipmentId);
    if (!eq || !chatCanAccess(ctx.user, eq.subjectId)) return { ok: false, error: "Thiết bị không có trong danh mục được phép tra cứu." };
    const qty = Number(it.quantity);
    if (!Number.isSafeInteger(qty) || qty < 1) return { ok: false, error: `Số lượng của "${eq.name}" không hợp lệ.` };
    const av = availabilityOf(eq, from, to, records, period ? [`S${period.replace(/\D/g, "")}`] : null);
    if (av.available < qty) conflicts.push({ name: eq.name, requested: qty, available: av.available });
    lines.push(`${eq.name} (x${qty})`);
    items.push({ equipmentId: eq.id, quantity: qty });
  }
  if (conflicts.length) {
    return { ok: false, error: "Không đủ thiết bị trong khoảng ngày này.", conflicts };
  }

  const teacherName = String(ctx.user?.name || "").trim().slice(0, 80);
  ctx.draft = {
    subjectId: subject.id,
    subjectName: subject.name,
    teacherName,
    className: String(input.className || "").trim() === "[lớp]" ? "" : String(input.className || "").trim().slice(0, 20),
    equipment: lines.join(", "),
    items,
    borrowDate: formatDate(from),
    returnDate: formatDate(to),
    period,
    periods: period ? [`S${period.replace(/\D/g, "")}`] : [],
    periodPPCT: String(input.periodPPCT || "").trim().slice(0, 120),
    notes: String(input.notes || "").trim().slice(0, 300),
  };
  // Các mục form bắt buộc mà bản nháp còn thiếu
  const missing = [
    !ctx.draft.teacherName && "họ tên giáo viên",
    !ctx.draft.className && "lớp",
    !period && "tiết trong ngày",
    !ctx.draft.periodPPCT && "tiết theo PPCT",
  ].filter(Boolean);
  ctx.draft.missing = missing;
  return {
    ok: true,
    message: missing.length
      ? `Đã soạn bản nháp còn thiếu: ${missing.join(", ")}. Giáo viên có thể bấm "Điền vào form" rồi tự điền nốt, hoặc trả lời bạn để bổ sung. Phiếu CHƯA được gửi.`
      : "Đã soạn bản nháp đầy đủ, giáo viên có thể bấm 'Gửi yêu cầu' hoặc 'Điền vào form' để sửa. Phiếu CHƯA được gửi.",
    missing,
  };
}

export function chatCanAccess(user, subjectId) {
  return Boolean(user && (user.isAdmin || !user.subjects?.length ||
    subjectId === "dung-chung" || user.subjects.includes(subjectId)));
}

// Chỉ chuyển trường tra cứu cần thiết, không chuyển chi tiết phiếu giữ chỗ.
const publicEquipment = ({ id, equipmentId, name, subjectId, stock, booked, available, error }) =>
  ({ id, equipmentId, name, subjectId, stock, booked, available, error });

export async function runTool(name, input = {}, ctx = {}) {
  const { user } = ctx;
  if (!input || typeof input !== "object" || Array.isArray(input)) return { error: "Tham số không hợp lệ." };
  if (!user) return { error: "Cần đăng nhập." };
  const scope = !user.isAdmin && user.subjects?.length ? [...new Set([...user.subjects, "dung-chung"])] : null;
  const denied = { error: "Dữ liệu nằm ngoài phạm vi được phép tra cứu." };
  if (input.subjectId && !chatCanAccess(user, input.subjectId)) return denied;

  switch (name) {
    case "search_equipment": {
      const subjects = input.subjectId ? [input.subjectId] : scope || [undefined];
      const limit = Math.max(1, Math.min(20, Number(input.limit) || 8));
      return { results: subjects.flatMap(subjectId => searchEquipment({ ...input, subjectId, limit }))
        .slice(0, limit).map(publicEquipment) };
    }
    case "suggest_for_lesson": {
      if (scope && !input.subjectId) return { error: "Hãy chọn môn phụ trách để tra cứu bài học." };
      let result = await suggestForLesson(input);
      // Mô hình có thể rút gọn mất cụm phân biệt. Chỉ thử lại trong cùng môn và khối.
      if (!result.lesson && input.subjectId && input.grade && ctx.question && ctx.question !== input.topic) {
        const original = await suggestForLesson({ ...input, topic: ctx.question });
        if (original.lesson) result = original;
      }
      return { source: result.source, lesson: result.lesson, note: result.note,
        equipment: result.equipment.filter(eq => chatCanAccess(user, eq.subjectId)).map(publicEquipment) };
    }
    case "suggest_shortages": {
      const { items } = analyzeShortages(input);
      return { items: items.filter(eq => chatCanAccess(user, eq.subjectId))
        .map(({ id, name, subjectId, qtyGood, targetStock, netShortage, needed }) =>
          ({ id, name, subjectId, qtyGood, targetStock, netShortage, needed })) };
    }
    case "check_availability": {
      if (!Array.isArray(input.equipmentIds)) return { error: "Cần danh sách mã thiết bị." };
      const equipmentIds = input.equipmentIds.slice(0, 20);
      if (equipmentIds.some(id => { const eq = getEquipment(id); return !eq || !chatCanAccess(user, eq.subjectId); })) return denied;
      const from = parseDate(input.borrowDate);
      const to = parseDate(input.returnDate || input.borrowDate);
      if (!from || !to || to < from) return { error: "Cần ngày mượn và trả hợp lệ." };
      const { slot } = input;
      if (slot !== undefined && !/^[SC][1-5]$/.test(slot)) return { error: "Tiết không hợp lệ." };
      const records = await db.records.findActive();
      return { borrowDate: formatDate(from), returnDate: formatDate(to), slot,
        items: equipmentIds.map(id => {
          const eq = getEquipment(id);
          return publicEquipment({ equipmentId: id, name: eq.name, ...availabilityOf(eq, from, to, records, slot ? [slot] : null) });
        }) };
    }
    case "draft_borrow_request":
      return draftBorrowRequest(input, ctx);
    case "get_rules":
      return { sections: searchRules(input.question) };
    default:
      return { error: "Công cụ không tồn tại." };
  }
}
