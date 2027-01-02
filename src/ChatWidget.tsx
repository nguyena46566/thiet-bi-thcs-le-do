import { useEffect, useRef, useState } from "react"
import { useAuth } from "@/AuthContext"
import { sendChat, createRecord, type ChatMessage, type BorrowDraft } from "@/api"
import { ConfirmDialog, type ConfirmDialogState } from "@/ConfirmDialog"

type DraftState = "idle" | "sending" | "sent" | "dismissed"

interface UiMessage extends ChatMessage {
  id: number
  draft?: BorrowDraft
  draftState?: DraftState
  draftError?: string
}


function chatKey(user: { id?: string; username?: string } | null) {
  const id = user?.id || user?.username
  return id ? `chat-history:${id}` : ""
}

function saveMessages(key: string, msgs: UiMessage[]) {
  if (!key) return
  try {
    if (!msgs.length) {
      sessionStorage.removeItem(key)
      return
    }
    // Chỉ lưu role + content, bỏ draft (không serialize được sạch)
    const slim = msgs.map(({ id, role, content }) => ({ id, role, content }))
    sessionStorage.setItem(key, JSON.stringify(slim))
  } catch {}
}

function loadMessages(key: string): UiMessage[] {
  if (!key) return []
  try {
    const raw = sessionStorage.getItem(key)
    return raw ? JSON.parse(raw) : []
  } catch { return [] }
}

const SUGGESTIONS = [
  "Bài Áp suất chất lỏng (Vật lí 8) cần thiết bị gì?",
  "Kính hiển vi còn trống vào thứ Sáu tuần sau không?",
  "Trả thiết bị trễ thì bị xử lý thế nào?",
]

/** Hiển thị **đậm** trong câu trả lời, giữ nguyên xuống dòng. */
function Rich({ text }: { text: string }) {
  return (
    <>
      {text.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
        part.length > 4 && part.startsWith("**") && part.endsWith("**")
          ? <strong key={i}>{part.slice(2, -2)}</strong>
          : <span key={i}>{part}</span>
      )}
    </>
  )
}

function DraftCard({
  msg, onSend, onDismiss, onFill,
}: { msg: UiMessage; onSend: () => void; onDismiss: () => void; onFill?: () => void }) {
  const d = msg.draft!
  const missing = d.missing ?? []
  const complete = missing.length === 0
  const blank = "(chưa có)"
  const rows: [string, string][] = [
    ["Môn", d.subjectName],
    ["Giáo viên", d.teacherName || blank],
    ["Lớp", d.className || blank],
    ["Ngày mượn", d.borrowDate === d.returnDate ? d.borrowDate : `${d.borrowDate} đến ${d.returnDate}`],
    ["Tiết", `${d.period || blank} (PPCT: ${d.periodPPCT || blank})`],
    ["Thiết bị", d.equipment],
  ]
  if (d.notes) rows.push(["Ghi chú", d.notes])

  if (msg.draftState === "dismissed") {
    return <p className="mt-2 text-xs text-gray-500">Đã bỏ bản nháp này.</p>
  }
  return (
    <div className="mt-2 rounded-md border border-slate-200 bg-slate-50 p-3">
      <p className="text-xs font-semibold text-[#14264b] mb-2">Bản nháp phiếu mượn</p>
      <dl className="grid grid-cols-[5.5rem_1fr] gap-x-2 gap-y-1 text-xs">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-gray-500">{k}</dt>
            <dd className="text-gray-800 break-words">{v}</dd>
          </div>
        ))}
      </dl>
      {msg.draftState === "sent" ? (
        <p className="mt-3 text-xs font-medium text-emerald-700">Đã gửi. Yêu cầu đang chờ quản trị viên duyệt.</p>
      ) : (
        <>
          {msg.draftError && <p role="alert" className="mt-2 text-xs text-red-600">{msg.draftError}</p>}
          {!complete && (
            <p className="mt-2 text-xs text-amber-700">
              Còn thiếu: {missing.join(", ")}. Bấm "Điền vào form" để điền nốt, hoặc trả lời trợ lý để bổ sung.
            </p>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            {onFill && (
              <button
                onClick={onFill}
                disabled={msg.draftState === "sending"}
                className={`flex-1 rounded-lg px-4 py-3 text-xs font-semibold disabled:opacity-60 ${complete ? "border border-[#14264b] text-[#14264b] hover:bg-white" : "bg-[#14264b] text-white hover:bg-[#1d3566]"}`}
                title="Đưa thông tin vào form đăng ký để kiểm tra và sửa trước khi gửi"
              >
                Điền vào form
              </button>
            )}
            {complete && (
              <button
                onClick={onSend}
                disabled={msg.draftState === "sending"}
                className="flex-1 rounded-lg bg-[#14264b] px-4 py-3 text-xs font-semibold text-white hover:bg-[#1d3566] disabled:opacity-60"
              >
                {msg.draftState === "sending" ? "Đang gửi..." : "Gửi yêu cầu"}
              </button>
            )}
            <button
              onClick={onDismiss}
              disabled={msg.draftState === "sending"}
              className="rounded-lg border border-gray-300 px-4 py-3 text-xs font-medium text-gray-600 hover:bg-white disabled:opacity-60"
            >
              Bỏ
            </button>
          </div>
        </>
      )}
    </div>
  )
}

export default function ChatWidget({
  subjectId,
  onRecordCreated,
  onFillForm,
  collapsed = false,
}: {
  subjectId?: string
  onRecordCreated?: () => void
  /** Đưa bản nháp vào form đăng ký của trang môn học */
  onFillForm?: (draft: BorrowDraft) => void
  collapsed?: boolean
}) {
  const { user, login } = useAuth()
  const userKey = chatKey(user)
  const [open, setOpen] = useState(false)
  const [messages, setMessages] = useState<UiMessage[]>(() => loadMessages(userKey))
  const [input, setInput] = useState("")
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  const [confirmState, setConfirmState] = useState<ConfirmDialogState | null>(null)
  const nextId = useRef(messages.reduce((id, m) => Math.max(id, m.id + 1), 1))
  const endRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const toggleRef = useRef<HTMLButtonElement>(null)
  const restoreToggleFocus = useRef(false)
  const newChatRef = useRef<HTMLButtonElement>(null)
  const confirmedResetRef = useRef(false)

  useEffect(() => {
    setMessages(loadMessages(userKey))
    if (!userKey) { setOpen(false); setConfirmState(null) }
  }, [userKey])
  useEffect(() => { endRef.current?.scrollIntoView({ block: "end" }) }, [messages, loading, error, open])
  useEffect(() => { if (open && user) inputRef.current?.focus() }, [open, user])
  useEffect(() => {
    if (!open && restoreToggleFocus.current) {
      restoreToggleFocus.current = false
      toggleRef.current?.focus()
    }
  }, [open])
  useEffect(() => { saveMessages(userKey, messages) }, [userKey, messages])
  useEffect(() => {
    const onOpen = (e: Event) => {
      setOpen(true)
      const prompt = (e as CustomEvent<string>).detail
      if (typeof prompt === "string" && prompt.trim()) setInput(prompt.trim())
    }
    window.addEventListener("open-chat-widget", onOpen)
    return () => window.removeEventListener("open-chat-widget", onOpen)
  }, [])

  const patch = (id: number, changes: Partial<UiMessage>) =>
    setMessages((list) => list.map((m) => (m.id === id ? { ...m, ...changes } : m)))

  const run = async (history: UiMessage[]) => {
    setLoading(true)
    setError("")
    try {
      const payload: ChatMessage[] = history.map(({ role, content }) => ({ role, content }))
      const { reply, draft } = await sendChat(payload, { subjectId })
      setMessages((list) => [
        ...list,
        { id: nextId.current++, role: "assistant", content: reply, draft: draft ?? undefined, draftState: draft ? "idle" : undefined },
      ])
    } catch (e) {
      setError(e instanceof Error ? e.message : "Không thể gửi tin nhắn")
    } finally {
      setLoading(false)
    }
  }

  const submit = (text: string) => {
    const content = text.trim()
    if (!content || loading) return
    const next: UiMessage[] = [...messages, { id: nextId.current++, role: "user", content }]
    setMessages(next)
    setInput("")
    run(next)
  }

  const sendDraft = async (id: number) => {
    const draft = messages.find((m) => m.id === id)?.draft
    if (!draft) return
    patch(id, { draftState: "sending", draftError: undefined })
    try {
      await createRecord(draft)
      patch(id, { draftState: "sent" })
      onRecordCreated?.()
    } catch (e) {
      patch(id, { draftState: "idle", draftError: e instanceof Error ? e.message : "Không thể gửi yêu cầu" })
    }
  }

  const close = () => {
    restoreToggleFocus.current = true
    setConfirmState(null)
    setOpen(false)
  }

  const busy = loading || messages.some(m => m.draftState === "sending")
  const busyRef = useRef(busy)
  busyRef.current = busy

  const resetChat = () => {
    setMessages([])
    setInput("")
    setError("")
    nextId.current = 1
    if (!confirmState) inputRef.current?.focus()
  }

  const closeConfirm = () => {
    setConfirmState(null)
    setTimeout(() => {
      if (confirmedResetRef.current) {
        confirmedResetRef.current = false
        inputRef.current?.focus()
      } else {
        newChatRef.current?.focus()
      }
    }, 0)
  }

  const startNewChat = () => {
    if (busy) return
    if (!messages.length && !input.trim()) {
      resetChat()
      return
    }
    setConfirmState({
      title: "Bắt đầu cuộc trò chuyện mới?",
      message: "Tin nhắn, nội dung đang nhập và bản nháp trong khung này sẽ bị xóa. Phiếu đã gửi vẫn được giữ.",
      confirmText: "Bắt đầu mới",
      danger: true,
      onConfirm: () => {
        if (busyRef.current) return
        confirmedResetRef.current = true
        resetChat()
      },
    })
  }

  const fillForm = (draft: BorrowDraft) => {
    onFillForm?.(draft)
    // Màn hình nhỏ: khung chat che mất form nên đóng lại
    if (window.innerWidth < 1024) setOpen(false)
  }

  return (
    <>
      {!open && (
        <button
          ref={toggleRef}
          data-print-hide="1"
          onClick={() => setOpen(true)}
          aria-label="Mở trợ lý thiết bị"
          title="Trợ lý thiết bị"
          aria-expanded={false}
          className="fixed top-1.5 right-[6.75rem] z-[45] flex h-11 w-11 items-center justify-center rounded-full border border-slate-200 bg-white text-[#14264b] hover:bg-slate-100 lg:top-auto lg:bottom-3 lg:right-3 lg:bg-[#1a3160] lg:text-white lg:hover:bg-[#23407a]"
        >
          <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 10h8M8 14h5m-9 6l2.5-3H18a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v14z" /></svg>
        </button>
      )}

      {open && (
        <div
          role="dialog"
          data-print-hide="1"
          aria-label="Trợ lý thiết bị"
          onKeyDown={(e) => { if (e.key === "Escape") { if (confirmState) closeConfirm(); else close() } }}
          className="assistant-panel fixed bottom-3 left-3 right-3 z-50 flex h-[min(39rem,calc(100dvh-6rem))] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl sm:left-auto sm:w-[24rem]"
        >
          <div className="assistant-header flex shrink-0 items-center gap-2 px-3 py-3">
            <div className="min-w-0 flex-1">
              <p className="text-base font-bold text-white">Trợ lý thiết bị</p>
              <p className="text-xs text-slate-200">THCS Lê Độ</p>
            </div>
            {user && (
              <button
                ref={newChatRef}
                type="button"
                aria-label="Tạo cuộc trò chuyện mới"
                title={busy ? "Vui lòng đợi gửi xong" : "Tạo cuộc trò chuyện mới"}
                disabled={busy}
                onClick={startNewChat}
                className="inline-flex h-10 shrink-0 items-center gap-1 rounded-md border border-slate-300 bg-white px-2 text-xs font-semibold text-[#14264b] hover:bg-slate-100 disabled:opacity-50"
              >
                <svg aria-hidden="true" className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeWidth={2} d="M12 5v14M5 12h14" /></svg>
                Chat mới
              </button>
            )}
            <button type="button" onClick={close} aria-label="Đóng khung chat" title="Đóng khung chat" className="grid size-11 shrink-0 place-items-center rounded-xl text-white hover:bg-white/15">
              <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
            </button>
          </div>

          {!user ? (
            <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
              <p className="text-sm font-semibold text-slate-900">Đăng nhập để dùng Trợ lý thiết bị</p>
              <p className="mt-1 mb-4 text-xs text-slate-500">Cần xác thực tài khoản giáo viên để kiểm tra tồn kho và soạn phiếu mượn đúng tên.</p>
              <button onClick={login} className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800 hover:border-[#14264b] hover:text-[#14264b]">
                Đăng nhập tài khoản
              </button>
            </div>
          ) : (
            <>
              <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain bg-[#f6f8fb] p-4" role="log" aria-live="polite" aria-label="Cuộc trò chuyện">
                {messages.length === 0 && (
                  <div>
                    <p className="text-lg font-bold text-[#14264b]">Thầy cô cần hỗ trợ gì?</p>
                    <p className="mb-4 mt-1 text-sm text-slate-600">Hỏi về thiết bị trong kho hoặc nhờ soạn phiếu mượn.</p>
                    <div className="flex flex-col gap-1.5">
                      {SUGGESTIONS.map((s) => (
                        <button key={s} onClick={() => submit(s)} className="flex min-h-11 items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-left text-sm text-slate-700 hover:border-teal-700 hover:bg-teal-50">
                          <span>{s}</span><span aria-hidden="true" className="text-teal-700">↗</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {messages.map((m) => (
                  <div key={m.id} className={m.role === "user" ? "flex justify-end" : "flex justify-start"}>
                    <div className={m.role === "user" ? "max-w-[85%] rounded-lg bg-[#14264b] px-4 py-3 text-sm text-white" : "max-w-[92%] rounded-lg border border-slate-200 bg-[#faf9f5] px-4 py-3 text-sm text-slate-800"}>
                      <p className="whitespace-pre-wrap break-words"><Rich text={m.content} /></p>
                      {m.draft && (
                        <DraftCard
                          msg={m}
                          onSend={() => sendDraft(m.id)}
                          onDismiss={() => patch(m.id, { draftState: "dismissed" })}
                          onFill={onFillForm && m.draft ? () => fillForm(m.draft!) : undefined}
                        />
                      )}
                    </div>
                  </div>
                ))}

                {loading && (
                  <div className="flex justify-start" aria-label="Trợ lý đang soạn câu trả lời">
                    <div className="rounded-md border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-500">
                      Đang tra cứu dữ liệu kho…
                    </div>
                  </div>
                )}

                {error && (
                  <div role="alert" className="rounded-md border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-700">
                    {error}{" "}
                    <button onClick={() => run(messages)} disabled={loading} className="font-semibold underline">Thử lại</button>
                  </div>
                )}
                <div ref={endRef} />
              </div>

              <form
                onSubmit={(e) => { e.preventDefault(); submit(input) }}
                className="shrink-0 border-t border-slate-200 bg-white p-3"
              >
                <p className="text-xs text-slate-500 mb-1.5">Không nhập thông tin cá nhân của học sinh. <a href="#bao-mat" className="underline">Quy định dữ liệu</a></p>
                <div className="flex items-end gap-2">
                  <textarea
                    ref={inputRef}
                    rows={2}
                    maxLength={500}
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); submit(input) }
                    }}
                    placeholder="Nhập câu hỏi của bạn…"
                    aria-label="Tin nhắn"
                    className="min-h-[2.5rem] min-w-0 flex-1 resize-none rounded-md border border-slate-300 px-4 py-3 text-sm focus:border-[#14264b] focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={loading || !input.trim()}
                    aria-label="Gửi tin nhắn"
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-[#14264b] text-white hover:bg-[#132954] disabled:opacity-40"
                  >
                    <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 19V5m0 0l-6 6m6-6l6 6" /></svg>
                  </button>
                </div>
                <p className="mt-1.5 text-xs text-slate-500">Kiểm tra lại thông tin phiếu trước khi gửi.</p>
              </form>
            </>
          )}
        </div>
      )}
      <ConfirmDialog state={confirmState} onClose={closeConfirm} />
    </>
  )
}
