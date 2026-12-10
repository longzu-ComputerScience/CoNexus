import type { ReactNode } from "react";

export type LegalSection = { id: string; title: string; body: ReactNode };

/**
 * A fact only the owner can supply (who operates the service, a contact, a hosting region...). It stays visible on
 * the page until it is filled in, so the text never states something that has not been decided.
 */
export function OwnerConfirm({ children }: { children: ReactNode }) {
  return (
    <span className="rounded-sm border border-dashed border-accent bg-accent-soft px-1 text-[0.95em] text-accent-ink">
      [Cần chủ sở hữu xác nhận: {children}]
    </span>
  );
}

export function Bullets({ items }: { items: ReactNode[] }) {
  return (
    <ul className="list-disc space-y-1.5 pl-5 marker:text-ink-3">
      {items.map((it, i) => <li key={i}>{it}</li>)}
    </ul>
  );
}

/** A public document page: readable measure, its date, a table of contents and anchored sections. */
export function LegalPage({ title, updated, intro, sections }: { title: string; updated: string; intro: ReactNode; sections: LegalSection[] }) {
  return (
    <article className="mx-auto max-w-3xl px-4 pb-16 pt-8 sm:px-6">
      <h1 className="text-[26px] font-semibold tracking-tight text-ink">{title}</h1>
      <p className="mt-1 text-[13px] text-ink-3">Cập nhật lần cuối: {updated}</p>
      <div className="mt-4 text-[15px] leading-relaxed text-ink-2">{intro}</div>
      <nav aria-label="Mục lục" className="mt-6 rounded-lg border border-line bg-surface p-4">
        <p className="text-[13px] font-medium text-ink">Mục lục</p>
        <ol className="mt-2 grid list-decimal gap-x-6 gap-y-1 pl-5 text-[14px] sm:grid-cols-2">
          {sections.map((s) => (
            <li key={s.id}>
              <a href={`#${s.id}`} className="text-ink-2 hover:text-ink hover:underline underline-offset-4">{s.title}</a>
            </li>
          ))}
        </ol>
      </nav>
      <div className="mt-8 space-y-8">
        {sections.map((s, i) => (
          <section key={s.id} id={s.id} className="scroll-mt-20" aria-labelledby={`${s.id}-title`}>
            <h2 id={`${s.id}-title`} className="text-[17px] font-semibold text-ink">
              {i + 1}. {s.title}
            </h2>
            <div className="mt-2 space-y-2.5 text-[15px] leading-relaxed text-ink-2">{s.body}</div>
          </section>
        ))}
      </div>
    </article>
  );
}
