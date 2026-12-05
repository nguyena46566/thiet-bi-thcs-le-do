// Biểu tượng cho từng mục menu (lucide-react). Thiếu biểu tượng thì menu hiện chấm màu như trước.
import type { LucideIcon } from "lucide-react"
import {
  LayoutDashboard, ArrowLeftRight, PackagePlus, PackageMinus, ClipboardCheck, Wrench, FlaskConical, FileWarning, ShoppingCart, Boxes, DoorOpen, ListChecks,
  BookOpen, Contact, BookOpenCheck, PackageOpen, Library, Rows3, ScanLine, BarChart3, Notebook, CalendarRange, Stamp, Trophy, FileBarChart, BookText,
  BadgeCheck, Database, Bell, UserCheck, Users, ShieldCheck, History, HardDrive, CalendarDays, CirclePlus, ClipboardList, Microscope, Search, UserPlus,
  Info, ArrowLeft, Briefcase, Landmark, UsersRound, Settings,
} from "lucide-react"

export const NAV_ICON: Record<string, LucideIcon> = {
  // trang của từng người
  "nv-thiet-bi": Briefcase, "thu-thu": Library, bgh: Landmark, "to-truong": UsersRound, "quan-tri": Settings,
  // thầy cô
  home: CalendarDays, muon: CirclePlus, mine: ClipboardList, "mon-hoc": Microscope, "tra-cuu-sach": Search, khach: UserPlus, "thong-tin": Info, back: ArrowLeft,
  // quản lý thiết bị
  "tong-quan": LayoutDashboard, "muon-tra": ArrowLeftRight, "ghi-tang": PackagePlus, "ghi-giam": PackageMinus, "kiem-ke": ClipboardCheck, "bao-tri": Wrench,
  "hoa-chat": FlaskConical, "xac-nhan-mat": FileWarning, "de-xuat": ShoppingCart, "danh-muc": Boxes, phong: DoorOpen, "toi-thieu": ListChecks,
  // thư viện
  "muon-tra-sach": BookOpen, "ban-doc": Contact, "tiet-doc": BookOpenCheck, "nhan-sach": PackageOpen, "kho-sach": Library, "ke-sach": Rows3,
  "kiem-ke-sach": ScanLine, "thong-ke-thu-vien": BarChart3, "so-thu-vien": Notebook,
  // kế hoạch, báo cáo, hệ thống
  "ke-hoach": CalendarRange, "quyet-dinh": Stamp, "thi-dua": Trophy, "bao-cao": FileBarChart, "so-sach": BookText, "minh-chung": BadgeCheck,
  "du-lieu-nganh": Database, "thong-bao": Bell, "khach-vang-lai": UserCheck, "nguoi-dung": Users, "du-lieu-ca-nhan": ShieldCheck,
  "nhat-ky-dang-nhap": History, "he-thong": HardDrive,
}
