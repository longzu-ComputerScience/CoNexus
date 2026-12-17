import { Pin } from "lucide-react";

import type { CompetitionCard as Card } from "@/lib/types";
import { CompetitionCard } from "./competition-card";

/**
 * "Cuộc thi nổi bật" at the top of the default Discover view: the competitions an admin pinned, the same for everyone.
 * The list and the suggestions below leave them out, so a card never appears twice. A pinned competition keeps the
 * status its dates give it, so a closed one still reads as closed.
 */
export function FeaturedCompetitions({ items }: { items: Card[] }) {
  if (items.length === 0) return null;
  return (
    <section aria-labelledby="featured-title" className="mt-7">
      <div className="mb-3 flex items-center gap-1.5">
        <Pin aria-hidden className="size-3.5 text-ink-3" strokeWidth={2} />
        <h2 id="featured-title" className="text-[15px] font-semibold text-ink">Cuộc thi nổi bật</h2>
      </div>
      <ul className="card-grid grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {items.map((c, i) => (
          <li key={c.id} className="min-w-0">
            <CompetitionCard c={c} priority={i < 3} frame />
          </li>
        ))}
      </ul>
    </section>
  );
}
