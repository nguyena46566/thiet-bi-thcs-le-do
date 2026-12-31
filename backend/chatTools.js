/**
 * Định nghĩa công cụ (tool) cho chatbot + hàm thực thi.
 * LLM chỉ "gọi" công cụ; dữ liệu thật luôn lấy từ danh mục/CSDL của website.
 */
import {
  searchEquipment, suggestForLesson, searchRules, analyzeShortages,
  getEquipment, availabilityOf, parseDate, formatDate, hoursUntilBorrow, MIN_NOTICE_HOURS, todayVN, normalize,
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
      "Kết quả có mã (id), tên, số lượng hoạt động. Máy chủ tự hiển thị vị trí cho người dùng; KHÔNG cho biết còn trống theo ngày (dùng check_availability).",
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

// Tồn kho sử dụng được có thể khác kho sổ sách (hỏng, hết hạn).
function catalogItem(item) {
  const eq = getEquipment(item.id);
  const today = todayVN();
  const stock = availabilityOf(eq, today, today, []).stock;
  return publicEquipment({ ...item, stock });
}

// Chỉ giữ chứng cứ đã lọc quyền trong lượt hiện tại. Không gửi vị trí nội bộ
// hoặc thông tin người đang mượn cho nhà cung cấp mô hình.
export async function runTool(name, input = {}, ctx = {}) {
  // Chỉ áp dụng cho lượt chat đã được định tuyến. Không để mô hình
  // chọn ngày cũ hoặc tự điền ngày khi người dùng chưa cung cấp.
  if ("userDate" in ctx && (name === "check_availability" || name === "draft_borrow_request" ||
      (name === "suggest_for_lesson" && input?.borrowDate))) {
    const requested = parseDate(input?.borrowDate);
    if (!ctx.userDate || !requested || formatDate(requested) !== ctx.userDate) {
      const error = ctx.userDate
        ? "Chưa kiểm tra được đúng ngày mượn " + ctx.userDate + ". Vui lòng kiểm tra lại ngày này."
        : "Thầy/cô cho biết ngày mượn để kiểm tra lịch nhé.";
      if (ctx.evidence) ctx.evidence.dateError = error;
      return { error };
    }
    if (ctx.evidence) delete ctx.evidence.dateError;
  }
  const result = await executeTool(name, input, ctx);
  if (ctx.evidence && name === "draft_borrow_request" && result.conflicts) {
    ctx.evidence.conflicts = result.conflicts;
  }
  if (ctx.evidence && !result.error) {
    if (name === "check_availability") ctx.evidence.schedule = result;
    if (name === "suggest_for_lesson") ctx.evidence.lesson = result;
    if (name === "search_equipment") ctx.evidence.search = result;
    if (name === "draft_borrow_request" && result.ok) ctx.evidence.draftNote = result.message;
  }
  return result;
}

// Tính nhu cầu từ dữ kiện của giáo viên, không dùng số liệu trong lời AI
// và không diễn giải kết quả thành số lượng thực có trong kho.
export function quantityReply(questions) {
  const numberWords = ["khong", "mot", "hai", "ba", "bon", "nam", "sau", "bay", "tam", "chin", "muoi"];
  const numbers = s => normalize(s.replace(/(?:^|\s)bạn(?=\s|[,.?!]|$)/giu, " nguoi ")).replace(/\b(mot|hai|ba|bon|nam|sau|bay|tam|chin|muoi)\b/g,
    word => String(numberWords.indexOf(word)));
  const text = numbers(questions.at(-1));
  if (!/\b(bao nhieu|may|tinh giup|tinh so|tong cong)\b/.test(text) ||
      /\b(kho|con trong|con du|con san|con muon|con bao nhieu|lich|vi tri|phieu|o dau|hien co|san co)\b/.test(text)) return null;

  const pairs = text.match(/\b([1-9]\d{0,2}) (?:doi|cap)\b/);
  const rackets = text.match(/\bmoi (?:ban|em|nguoi) (?:cam |dung |can )?([1-9]\d?) (?:chiec )?vot\b/);
  if (pairs && rackets) {
    const total = Number(pairs[1]) * 2 * Number(rackets[1]);
    return "Cần " + total + " chiếc vợt (" + pairs[1] + " đôi × 2 người × " + rackets[1] + " vợt).";
  }
  const each = text.match(/\bmoi (ban|nhom|to) (?:dung |can |lay |co )?([1-9]\d?) bo\b/);
  const shared = text.match(/\b([1-9]\d?) (ban|nhom|to) (?:cung )?dung chung ([1-9]\d?) bo\b/);
  if (!each && !shared) return null;
  const unit = each?.[1] || shared[2];
  const label = { ban: "bàn", nhom: "nhóm", to: "tổ" }[unit];
  const per = Number(each?.[2] || shared[3]);
  const size = unit === "nhom" && text.match(/\b([1-9]\d{0,2}) (?:em|hoc sinh|ban|nguoi) (?:1|thanh 1) nhom\b/);
  const pupils = text.match(/\b([1-9]\d{0,2}) (?:em|hoc sinh|ban|nguoi)\b/);
  const groupCount = new RegExp("\\b([1-9]\\d{0,2}) " + unit + "\\b");
  let count = size && pupils && pupils.index < size.index ? Math.ceil(Number(pupils[1]) / Number(size[1])) : 0;
  if (!count && !shared && !size) count = Number(text.match(groupCount)?.[1]);
  let baseline = 0;
  if (!count && !size) {
    for (const prior of questions.slice(0, -1).reverse()) {
      const previous = numbers(prior);
      const before = previous.match(/\bmoi (ban|nhom|to) (?:dung |can |lay |co )?([1-9]\d?) bo\b/);
      if (before?.[1] === unit && !baseline) baseline = Number(before[2]);
      count = Number(previous.match(groupCount)?.[1]);
      if (count || (!before && !/\b(?:bo|thiet bi|dung cu) (?:do|ay|vua roi)\b/.test(previous))) break;
    }
  }
  if (!count) return "Thầy/cô cho biết tổng số " + label + " để tính số bộ cần chuẩn bị nhé.";
  const total = Math.ceil(count / Number(shared?.[1] || 1)) * per;
  const change = count * baseline - total;
  const comparison = shared && baseline ? (change === 0 ? " Số bộ không đổi." :
    " So với " + baseline + " bộ mỗi " + label + ", " + (change > 0 ? "giảm " : "tăng ") + Math.abs(change) + " bộ.") : "";
  return "Với " + count + " " + label + ", cần chuẩn bị " + total + " bộ." + comparison;
}

export function inventoryReply(text, ctx) {
  if (ctx.evidence?.dateError) return ctx.evidence.dateError;
  const { schedule, lesson, search, draftNote, conflicts } = ctx.evidence || {};
  if (ctx.draft && draftNote) return draftNote;
  if (conflicts) return ["Không đủ thiết bị cho lịch đã chọn.", ...conflicts.map(item =>
    "- " + item.name + ": cần " + item.requested + ", còn trống " + item.available)].join("\n");
  const records = schedule?.items || (lesson?.lesson ? lesson.equipment : search?.results || lesson?.equipment);
  if (!records?.length) {
    // Không có nguồn để xác nhận một khẳng định về tồn hoặc vị trí.
    const claim = /\b(ton kho|trong kho|con san|het hang|het kho|con trong|vi tri cat|nam o|ke so|kho con|co san|(?:co|con|het|duoc) \d+ (?:cai|bo|chiec|quyen))\b/;
    const lookup = /\b(vi tri (?:cat|de|luu|trong kho|thiet bi|tu)|o dau|tu nao|ke nao|phong nao|con trong|ton kho|con bao nhieu|so luong|con lai|con du|con san|con khong|con duoc|con thiet bi|kiem tra kho|tra kho)\b/;
    if (lookup.test(normalize(ctx.question)) || claim.test(normalize(text)) || /(?:^|\s)(?:tủ|kệ|ngăn)\s*[\p{L}\d]/iu.test(text)) {
      return "Chưa có dữ liệu xác nhận số lượng hoặc vị trí. Thầy/cô cho biết tên hoặc mã thiết bị cần tra cứu nhé.";
    }
    return text;
  }

  // Dựng câu trả lời từ dữ liệu công cụ cho cả ba nhà cung cấp.
  // Chỉ chấp nhận câu đếm đơn giản nếu đúng bằng kết quả kiểm tra lịch.
  const countOnly = /^(?:có|còn|còn trống)\s+(\d+)\s+(?:chiếc|bộ|cái|quyển|thiết bị)[.!]?$/iu.exec(text);
  if (schedule && records.length === 1 && countOnly && Number(countOnly[1]) === records[0].available &&
      chatCanAccess(ctx.user, getEquipment(records[0].equipmentId)?.subjectId) &&
      !/\b(vi tri|o dau|tu nao|ke nao)\b/.test(normalize(ctx.question))) return text;
  const lines = [];
  for (const item of records) {
    const eq = getEquipment(item.id || item.equipmentId);
    if (!eq || !chatCanAccess(ctx.user, eq.subjectId)) continue;
    const location = String(eq.location || "").trim();
    const count = schedule ? item.available : item.stock;
    const label = schedule ? "còn trống theo lịch" : "tồn sử dụng được";
    const status = count === 0 ? " (không thể mượn)" : "";
    lines.push("- " + eq.name + " (" + eq.id + ") · " + label + ": " + count + status +
      " · Vị trí: " + (location || "chưa cập nhật"));
  }
  if (!lines.length) return "Không có dữ liệu thiết bị trong phạm vi tra cứu.";
  const title = schedule
    ? "Lịch từ " + schedule.borrowDate + " đến " + schedule.returnDate + (schedule.slot ? " · " + schedule.slot : "")
    : lesson?.lesson ? "Lớp " + lesson.lesson.grade + " · " + lesson.lesson.title : "Kết quả tra cứu theo từ khóa";
  const note = !schedule && !lesson?.lesson && lesson
    ? "Chưa xác định được bài. Thầy/cô cho biết môn, khối và tên bài nhé."
    : !schedule ? "Cần kiểm tra ngày và tiết trước khi mượn." : "";
  return [title, ...lines, note].filter(Boolean).join("\n");
}

async function executeTool(name, input = {}, ctx = {}) {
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
        .slice(0, limit).map(catalogItem) };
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
        equipment: result.equipment.filter(eq => chatCanAccess(user, eq.subjectId)).map(catalogItem) };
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
