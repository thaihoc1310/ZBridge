import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { cn } from "../../lib/cn";
import { formatDay, monthGrid, parseDay, shiftMonth, vnDate } from "./days";

const WEEKDAYS = ["T2", "T3", "T4", "T5", "T6", "T7", "CN"];
const iconButton = "inline-flex h-9 w-9 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent";

/**
 * Vietnamese day picker: the browser's own date input speaks the browser's language and shows mm/dd/yyyy.
 * `value` is "YYYY-MM-DD" or "". The day can be typed as dd/mm/yyyy or picked on the calendar.
 */
export function DateField({ id, value, onChange, min, max, invalid, clearable, align = "left", className, label }: {
  id?: string; value: string; onChange: (day: string) => void; min?: string; max?: string; invalid?: boolean;
  /** Offer "Xóa" in the calendar. */ clearable?: boolean; align?: "left" | "right"; className?: string; label?: string;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [up, setUp] = useState(false);
  const [month, setMonth] = useState(() => (value || vnDate()).slice(0, 7));
  const [text, setText] = useState<string | null>(null); // what is being typed; null shows the value
  const today = vnDate();
  const allowed = (day: string) => (!min || day >= min) && (!max || day <= max);

  const show = () => {
    setMonth((value || today).slice(0, 7));
    setOpen(true);
  };
  const pick = (day: string) => {
    onChange(day);
    setText(null);
    setOpen(false);
  };

  useLayoutEffect(() => {
    const box = root.current?.getBoundingClientRect();
    if (open && box) setUp(window.innerHeight - box.bottom < 380 && box.top > window.innerHeight - box.bottom);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const away = (event: PointerEvent) => !root.current?.contains(event.target as Node) && setOpen(false);
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);

  return (
    <div ref={root} className={cn("relative", className)}>
      <input
        id={id} aria-label={label} inputMode="numeric" autoComplete="off" placeholder="dd/mm/yyyy" aria-invalid={invalid}
        className={cn("field min-h-12 pr-12 tabular-nums", invalid && "border-red-500")}
        value={text ?? (value ? formatDay(value, true) : "")}
        onClick={show}
        onChange={(event) => {
          const typed = event.target.value;
          setText(typed);
          const day = parseDay(typed);
          if (day && allowed(day)) { onChange(day); setMonth(day.slice(0, 7)); }
          else if (!typed.trim() && clearable) onChange("");
        }}
        onBlur={() => setText(null)}
        onKeyDown={(event) => {
          if (event.key === "Escape" && open) { event.stopPropagation(); setOpen(false); }
          else if (event.key === "Enter") { event.preventDefault(); setText(null); setOpen(false); }
          else if (event.key === "ArrowDown" && !open) { event.preventDefault(); show(); }
        }}
      />
      <button type="button" tabIndex={-1} aria-label="Mở lịch" onClick={() => (open ? setOpen(false) : show())}
        className="absolute right-1.5 top-1/2 inline-flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground">
        <CalendarDays className="h-4 w-4" />
      </button>
      {open && (
        <div role="dialog" aria-label="Chọn ngày" onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); setOpen(false); } }}
          className={cn("absolute z-40 w-72 rounded-xl border border-border bg-popover p-3 shadow-lg", up ? "bottom-full mb-1.5" : "top-full mt-1.5", align === "right" ? "right-0" : "left-0")}>
          <div className="mb-2 flex items-center justify-between">
            <button type="button" className={iconButton} aria-label="Tháng trước" onClick={() => setMonth(shiftMonth(month, -1))}><ChevronLeft className="h-4 w-4" /></button>
            <p className="text-sm font-semibold">Tháng {Number(month.slice(5, 7))}, {month.slice(0, 4)}</p>
            <button type="button" className={iconButton} aria-label="Tháng sau" onClick={() => setMonth(shiftMonth(month, 1))}><ChevronRight className="h-4 w-4" /></button>
          </div>
          <div className="grid grid-cols-7 text-center text-xs font-semibold text-muted-foreground">
            {WEEKDAYS.map((day) => <span key={day} className="py-1.5">{day}</span>)}
          </div>
          <div className="grid grid-cols-7 gap-0.5">
            {monthGrid(month).map((day) => {
              const selected = day === value;
              return (
                <button key={day} type="button" disabled={!allowed(day)} onClick={() => pick(day)} aria-pressed={selected} aria-label={formatDay(day, true)}
                  className={cn("h-9 rounded-lg text-sm tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-30",
                    selected ? "bg-accent font-semibold text-white" : "hover:bg-muted",
                    !selected && day === today && "font-bold text-accent",
                    !selected && day.slice(0, 7) !== month && "text-muted-foreground/60")}>
                  {Number(day.slice(8, 10))}
                </button>
              );
            })}
          </div>
          <div className="mt-2 flex items-center justify-between border-t border-border pt-2">
            <button type="button" disabled={!allowed(today)} onClick={() => pick(today)} className="min-h-9 rounded-lg px-2.5 text-sm font-semibold text-accent hover:bg-muted disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">Hôm nay</button>
            {clearable && value && <button type="button" onClick={() => pick("")} className="min-h-9 rounded-lg px-2.5 text-sm font-semibold text-muted-foreground hover:bg-muted hover:text-danger-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">Xóa</button>}
          </div>
        </div>
      )}
    </div>
  );
}
