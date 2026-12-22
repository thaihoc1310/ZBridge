import { Check, ChevronsUpDown, Plus } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { cn } from "../../../lib/cn";
import { errorText } from "../api";
import { searchKey } from "../materials";

export type Option = { value: string; label: string; leading?: ReactNode; /** Small badge shown at the end of the closed input. */ tag?: string };

/** Searchable, accent-insensitive select. `onCreate` adds a "＋ Thêm “text”" row. */
export function Combobox({ options, value, onChange, placeholder, onCreate, invalid, disabled, label, current, createLabel }: {
  options: Option[]; value: string; onChange: (value: string) => void; placeholder: string;
  onCreate?: (text: string) => Promise<void> | void; invalid?: boolean; disabled?: boolean; label: string; current?: Option;
  /** Text of the create row; default `Thêm “text”`. */ createLabel?: (text: string) => string;
}) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [active, setActive] = useState(0);
  const [failure, setFailure] = useState("");
  // Where the list fits: below unless the input sits low on the screen with more room above.
  const [place, setPlace] = useState({ up: false, max: 256 });
  const root = useRef<HTMLDivElement>(null);
  const listId = useId();
  // `current`: the selected value when it is not offered (e.g. a deleted material or a walk-in customer).
  const selected = options.find((option) => option.value === value) ?? (current?.value === value ? current : undefined);
  const query = searchKey(text.trim());
  const shown = useMemo(() => options.filter((option) => searchKey(option.label).includes(query)), [options, query]);
  const canCreate = Boolean(onCreate && text.trim() && !options.some((option) => searchKey(option.label) === query));
  const rows = shown.length + (canCreate ? 1 : 0);

  useLayoutEffect(() => {
    const box = root.current?.getBoundingClientRect();
    if (!open || !box) return;
    const below = window.innerHeight - box.bottom - 16;
    const above = box.top - 16;
    const up = below < 256 && above > below;
    setPlace({ up, max: Math.max(160, Math.min(256, up ? above : below)) });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const away = (event: MouseEvent) => !root.current?.contains(event.target as Node) && setOpen(false);
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, [open]);

  const pick = (index: number) => {
    if (index < shown.length) onChange(shown[index].value);
    else { setFailure(""); Promise.resolve(onCreate?.(text.trim())).catch((error) => setFailure(errorText(error))); }
    setOpen(false);
    setText("");
  };

  return (
    <div ref={root} className="relative" onBlur={(event) => !root.current?.contains(event.relatedTarget as Node | null) && setOpen(false)}>
      <div className="relative">
        <input
          role="combobox" aria-expanded={open} aria-controls={listId} aria-label={label} aria-invalid={invalid} disabled={disabled} autoComplete="off"
          className={cn("field min-h-12 pr-10", invalid && "border-red-500", !open && selected && "font-semibold")}
          placeholder={open && selected ? selected.label : placeholder}
          value={open ? text : selected?.label ?? ""}
          onFocus={() => { setOpen(true); setText(""); setActive(0); }}
          onChange={(event) => { setText(event.target.value); setActive(0); setOpen(true); }}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown") { event.preventDefault(); setOpen(true); setActive((i) => Math.min(i + 1, rows - 1)); }
            else if (event.key === "ArrowUp") { event.preventDefault(); setActive((i) => Math.max(i - 1, 0)); }
            else if (event.key === "Enter" && open && rows) { event.preventDefault(); pick(active); }
            else if (event.key === "Escape") setOpen(false);
          }}
        />
        {!open && selected?.tag && <span className="pointer-events-none absolute right-9 top-1/2 -translate-y-1/2 rounded-full bg-muted px-2 py-0.5 text-xs font-semibold text-muted-foreground">{selected.tag}</span>}
        <ChevronsUpDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
      </div>
      {open && (
        <ul id={listId} role="listbox" style={{ maxHeight: place.max }} className={cn("app-scrollbar absolute z-40 w-full min-w-48 overflow-auto rounded-xl border border-border bg-popover p-1 shadow-lg", place.up ? "bottom-full mb-1.5" : "mt-1.5")}>
          {shown.map((option, index) => (
            <li key={option.value} role="option" aria-selected={option.value === value}
              onMouseDown={(event) => { event.preventDefault(); pick(index); }} onMouseEnter={() => setActive(index)}
              className={cn("flex min-h-11 cursor-pointer items-center gap-2.5 rounded-lg px-3 text-sm font-medium", index === active && "bg-muted")}>
              {option.leading}<span className="min-w-0 flex-1 truncate">{option.label}</span>{option.value === value && <Check className="h-4 w-4 text-accent" />}
            </li>
          ))}
          {canCreate && (
            <li role="option" aria-selected={false} onMouseDown={(event) => { event.preventDefault(); pick(shown.length); }} onMouseEnter={() => setActive(shown.length)}
              className={cn("flex min-h-11 cursor-pointer items-center gap-2 rounded-lg px-3 text-sm font-semibold text-accent", active === shown.length && "bg-muted")}>
              <Plus className="h-4 w-4 shrink-0" /><span className="min-w-0 truncate">{createLabel?.(text.trim()) ?? `Thêm “${text.trim()}”`}</span>
            </li>
          )}
          {rows === 0 && <li className="px-3 py-4 text-center text-sm text-muted-foreground">Không có kết quả</li>}
        </ul>
      )}
      {failure && <p role="alert" className="mt-1 text-xs font-medium text-danger-fg">{failure}</p>}
    </div>
  );
}
