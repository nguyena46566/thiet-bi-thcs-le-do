import { useState } from "react";

const COLORS = [
  "#14264b", "#059669", "#2563eb", "#7c3aed",
  "#d97706", "#dc2626", "#0891b2", "#be185d",
];

function colorFor(id: string) {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return COLORS[h % COLORS.length];
}

function initialsOf(name: string) {
  const parts: string[] = String(name || "").replace(/\([^)]*\)/g, " ").match(/[\p{L}\p{N}]+/gu) ?? [];
  if (!parts.length) return "?";
  if (/^(NV|GV)$/.test(parts[0])) return parts[0];
  if (parts.length >= 2) return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  return parts[0].slice(0, 2).toUpperCase();
}

export function Avatar({
  user,
  size = 32,
  className = "",
}: {
  user?: { id?: string; name?: string; avatar?: string | null } | null;
  size?: number;
  className?: string;
}) {
  const [err, setErr] = useState(false);
  const id = user?.id || user?.name || "u";
  const name = user?.name || "?";
  const src = !err && user?.avatar ? user.avatar : null;

  if (src) {
    return (
      <img
        src={src}
        alt={name}
        width={size}
        height={size}
        onError={() => setErr(true)}
        className={`shrink-0 rounded-full object-cover bg-gray-100 border border-[#e5e2da] ${className}`}
        style={{ width: size, height: size }}
      />
    );
  }

  return (
    <span
      aria-label={name}
      className={`shrink-0 rounded-full inline-flex items-center justify-center text-white font-bold select-none ${className}`}
      style={{
        width: size,
        height: size,
        backgroundColor: colorFor(id),
        fontSize: Math.max(10, Math.round(size * 0.38)),
      }}
    >
      {initialsOf(name)}
    </span>
  );
}
