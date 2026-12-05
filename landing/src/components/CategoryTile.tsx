// The category "image" used on kalaam cards in the mobile app
// (home_screen.dart → _CategoryGlyph): the category's Urdu name in white on a
// coloured rounded square. Same glyphs and colours as the app.
import type { Category } from "@/lib/api";

export const CATEGORY_TILE: Record<Category | "all", { glyph: string; color: string }> = {
  nauha: { glyph: "نوحہ", color: "#FDA944" },
  marsiya: { glyph: "مرثیہ", color: "#B45D2C" },
  qasida: { glyph: "قصیدہ", color: "#2E7B7E" },
  qata: { glyph: "قطع", color: "#234547" },
  all: { glyph: "بیاض", color: "#234547" },
};

export default function CategoryTile({
  category,
  size = 67,
  className = "",
}: {
  category: Category | "all" | string;
  /** Edge length in px (the app uses 67). */
  size?: number;
  className?: string;
}) {
  const t = CATEGORY_TILE[category as Category] ?? CATEGORY_TILE.all;
  return (
    <span
      aria-hidden="true"
      lang="ur"
      dir="rtl"
      className={`shrink-0 grid place-items-center text-white font-urdu font-medium leading-none select-none ${className}`}
      style={{
        width: size,
        height: size,
        borderRadius: Math.round(size * 0.165),
        background: t.color,
        fontSize: Math.round(size * 0.3),
        letterSpacing: "-0.04em",
      }}
    >
      {t.glyph}
    </span>
  );
}
