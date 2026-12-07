import clsx from "clsx";

import { CATEGORY_LABEL } from "@/lib/format";

export function CategoryTags({ categories, className }: { categories: string[]; className?: string }) {
  if (!categories.length) return null;
  return (
    <ul aria-label="Danh mục cuộc thi" className={clsx("flex flex-wrap gap-1.5 text-[12px]", className)}>
      {categories.map((category) => (
        <li key={category} className="rounded-sm bg-surface-2 px-1.5 py-0.5 text-ink-2">{CATEGORY_LABEL[category] ?? category}</li>
      ))}
    </ul>
  );
}
