export const EQ_IMAGES = [
  "ban-do.webp", "ban-ghe.webp", "bang-tuan-hoan.webp", "bang.webp", "bep-noi.webp",
  "bong.webp", "can-luc-ke.webp", "cay-la.webp", "co-khi.webp", "co-the-nguoi.webp",
  "co-vua.webp", "coc-thuy-tinh.webp", "den-con.webp", "dna.webp", "hinh-hoc.webp",
  "kinh-hien-vi.webp", "leu.webp", "loa.webp", "luoc-do.webp", "mac-dinh.webp",
  "mach-dien.webp", "may-anh.webp", "may-chieu.webp", "may-chu.webp", "may-in.webp",
  "may-tinh-cam-tay.webp", "may-tinh.webp", "mi-thuat.webp", "nam-cham.webp", "nhac-cu.webp",
  "nhiet-ke.webp", "ong-nghiem.webp", "phan-tu.webp", "qua-dia-cau.webp", "quang-hoc.webp",
  "sach.webp", "tai-nghe.webp", "the-thao.webp", "the-tu.webp", "thi-nghiem.webp",
  "thuoc-compa.webp", "tranh.webp", "tu-ke.webp", "vot-cau-long.webp", "xuc-xac.webp",
].map((f) => `/thiet-bi/${f}`);

export function EqImg({
  name,
  imageUrl,
  size = 40,
  className = "",
}: {
  name: string;
  imageUrl?: string;
  size?: number;
  className?: string;
}) {
  const src = imageUrl || "/thiet-bi/mac-dinh.webp";
  return (
    <img
      src={src}
      alt={name}
      loading="lazy"
      width={size}
      height={size}
      onError={(e) => {
        const img = e.currentTarget;
        if (!img.src.endsWith("/thiet-bi/mac-dinh.webp")) img.src = "/thiet-bi/mac-dinh.webp";
      }}
      className={`shrink-0 rounded-lg object-cover bg-gray-100 border border-[#e5e2da] ${className}`}
      style={{ width: size, height: size }}
    />
  );
}
