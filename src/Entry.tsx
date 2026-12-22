import { lazy, Suspense, useEffect } from "react"
import { AuthProvider, useAuth } from "./AuthContext"
import { LoginPage, PendingPage } from "./Login"
import { ToastHost } from "./Toast"

const Workspace = lazy(() => import("./App"))

function Gate() {
  const { loading, slow, user, offline, pending } = useAuth()
  const setPage = (page: string) => { window.location.hash = page === "home" ? "" : page }
  useEffect(() => {
    const target = sessionStorage.getItem("equipmentLanding")
    if (!loading && target) {
      sessionStorage.removeItem("equipmentLanding")
      if (user && target.startsWith("#thiet-bi/")) window.location.hash = target
    }
  }, [loading, user])
  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50">
        <div className="text-center">
          <div className="w-10 h-10 border-4 border-[#14264b] border-t-transparent rounded-full animate-spin mx-auto mb-3" />
          <p className="text-sm text-gray-500">Đang tải...</p>
          {slow && <p className="text-sm text-gray-500 mt-3 max-w-xs mx-auto">Máy chủ đang khởi động lại sau thời gian không có người dùng. Lần mở đầu có thể mất đến 1 phút, trang sẽ tự hiện khi sẵn sàng.</p>}
        </div>
      </div>
    )
  }

  if (!user) {
    return (
      <div className="min-h-screen bg-[#f7f6f2] font-sans">
        {offline && (
          <div role="alert" className="bg-amber-50 border-b border-amber-200 text-amber-900 text-sm px-5 py-3 flex flex-wrap items-center justify-between gap-2">
            <span>Chưa kết nối được máy chủ (có thể đang khởi động lại). Vui lòng tải lại sau ít giây.</span>
            <button onClick={() => window.location.reload()} className="font-semibold underline">Tải lại</button>
          </div>
        )}
        {pending ? <PendingPage /> : <LoginPage go={setPage} />}
        <ToastHost />
      </div>
    )
  }

  return (
    <Suspense fallback={<p role="status" className="p-8">Đang mở trang làm việc…</p>}>
      <Workspace key={user.id} />
    </Suspense>
  )
}

export default function Entry() {
  return <AuthProvider><Gate /></AuthProvider>
}
