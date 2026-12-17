import clsx from "clsx";

const DOTS = 8; // past this the number alone is easier to read

/** How full a team is: a dot per seat, filled when taken, and the same as a number. */
export function Seats({ taken, of }: { taken: number; of: number }) {
  return (
    <span className="inline-flex shrink-0 items-center gap-2 text-[13px] text-ink-3">
      {of <= DOTS && (
        <span aria-hidden className="flex gap-1">
          {Array.from({ length: of }, (_, i) => (
            <span key={i} className={clsx("size-2 rounded-full", i < taken ? "bg-brand" : "border border-line-strong")} />
          ))}
        </span>
      )}
      <span className="tabular">{taken}/{of}<span className="sr-only"> thành viên</span></span>
    </span>
  );
}
