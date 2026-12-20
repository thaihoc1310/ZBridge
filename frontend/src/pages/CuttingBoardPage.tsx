import { ChevronDown, ChevronLeft, ChevronRight, ClipboardList, Plus, Search, SearchX, Wifi, WifiOff, Layers, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { PageHeader } from "../components/PageHeader";
import { Button } from "../components/ui/Button";
import { cn } from "../lib/cn";
import { PERMISSIONS } from "../lib/permissions";
import { usePermissions, useSession } from "../lib/session";
import { isOffline, useOrders, useStopRequests } from "../features/cutting/api";
import { EmptyState, linkButton, MaterialDot, NowProvider } from "../features/cutting/components";
import { formatClock, formatMm } from "../features/cutting/format";
import { MaterialsModal } from "../features/cutting/MaterialsModal";
import { OrderCard } from "../features/cutting/OrderCard";
import { StopBanners } from "../features/cutting/StopBanners";
import { ToastProvider } from "../features/cutting/Toast";
import type { CuttingOrder, Tab } from "../features/cutting/types";

const PAGE_SIZE = 24;
const TABS: { id: Tab; label: string }[] = [
  { id: "open", label: "Đang mở" }, { id: "mine", label: "Việc của tôi" }, { id: "done", label: "Đã xong" }, { id: "recalled", label: "Thu hồi" },
];
const mineCount = (order: CuttingOrder) => (order.status === "RECALLED" ? 0 : order.lines.filter((line) => line.mine && line.status === "CLAIMED").length);

function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={active}
      className={cn("inline-flex min-h-10 shrink-0 items-center gap-2 rounded-full border px-3.5 text-sm font-semibold tabular-nums transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent",
        active ? "border-accent bg-accent text-white" : "border-border bg-card text-foreground hover:border-accent/40")}>
      {children}
    </button>
  );
}

type Option = { key: string; label: string; count: number; dot?: boolean };

/** "Chất liệu ▾" style filter: a button showing the choice, opening a scrollable list with counts. */
function FilterMenu({ label, options, value, onChange, grid, alignRight }: { label: string; options: Option[]; value: string; onChange: (key: string | null) => void; grid?: boolean; alignRight?: boolean }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (event: PointerEvent) => !box.current?.contains(event.target as Node) && setOpen(false);
    const esc = (event: KeyboardEvent) => event.key === "Escape" && setOpen(false);
    window.addEventListener("pointerdown", away);
    window.addEventListener("keydown", esc);
    return () => { window.removeEventListener("pointerdown", away); window.removeEventListener("keydown", esc); };
  }, [open]);
  const chosen = options.find((option) => option.key === value);
  const pick = (key: string | null) => { onChange(key); setOpen(false); };
  return (
    <div ref={box} className="relative">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-haspopup="listbox"
        className={cn("inline-flex min-h-11 w-full items-center gap-2 rounded-lg border px-3.5 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent sm:w-auto",
          chosen ? "border-accent bg-accent-soft text-accent" : "border-border bg-card text-foreground hover:bg-muted")}>
        {chosen?.dot && <MaterialDot name={chosen.label} />}
        <span className="truncate">{chosen ? chosen.label : label}</span>
        <ChevronDown className="ml-auto h-4 w-4 shrink-0 opacity-70" />
      </button>
      {open && (
        <div role="listbox" aria-label={label} className={cn("app-scrollbar absolute top-full z-30 mt-2 max-h-80 overflow-y-auto rounded-xl border border-border bg-popover p-1.5 shadow-lg",
          alignRight ? "right-0 sm:left-0 sm:right-auto" : "left-0", grid ? "grid w-72 grid-cols-3 gap-1" : "w-64")}>
          <button type="button" role="option" aria-selected={!value} onClick={() => pick(null)}
            className={cn("flex min-h-10 w-full items-center rounded-lg px-2.5 text-left text-sm font-semibold transition-colors", grid && "col-span-3", !value ? "bg-muted text-foreground" : "text-muted-foreground hover:bg-muted")}>Tất cả</button>
          {options.length === 0 && <p className="px-3 py-2 text-sm text-muted-foreground">Không có lựa chọn</p>}
          {options.map((option) => (
            <button key={option.key} type="button" role="option" aria-selected={option.key === value} onClick={() => pick(option.key === value ? null : option.key)}
              className={cn("flex min-h-10 w-full items-center gap-2 rounded-lg px-2.5 text-left text-sm font-medium tabular-nums transition-colors",
                grid && "justify-center", option.key === value ? "bg-accent text-white" : "text-foreground hover:bg-muted")}>
              {option.dot && <MaterialDot name={option.label} />}
              <span className="truncate">{option.label}</span>
              <span className={cn("text-xs", !grid && "ml-auto", option.key === value ? "text-white/80" : "text-muted-foreground")}>{option.count}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function Board() {
  const user = useSession();
  const { can } = usePermissions();
  const canWork = can(PERMISSIONS.cuttingWork);
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const paramsRef = useRef(params);
  paramsRef.current = params; // debounce timers must patch the latest URL, not the one they were created under
  const [materialsOpen, setMaterialsOpen] = useState(false);
  const get = (key: string) => params.get(key) ?? "";
  const tab = (TABS.find((item) => item.id === get("tab"))?.id ?? "open") as Tab;
  const material = get("material");
  const thickness = get("thickness");
  const customer = get("customer");
  const page = Math.max(1, Number(get("page")) || 1);
  const storageKey = `zbridge.cutting.filter.${user.id}`;

  const patch = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(paramsRef.current);
    Object.entries(changes).forEach(([key, value]) => (value ? next.set(key, value) : next.delete(key)));
    if (!("page" in changes)) next.delete("page");
    setParams(next, { replace: true });
  };

  // Remembered filter applies only when the URL says nothing about it.
  useEffect(() => {
    if (params.has("material") || params.has("thickness")) return;
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey) ?? "{}") as { material?: string; thickness?: string };
      if (saved.material || saved.thickness) patch({ material: saved.material ?? null, thickness: saved.thickness ?? null });
    } catch { /* ignore corrupt value */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    try { localStorage.setItem(storageKey, JSON.stringify({ material, thickness })); } catch { /* private mode */ }
  }, [storageKey, material, thickness]);

  const [search, setSearch] = useState(get("q"));
  useEffect(() => {
    const timer = setTimeout(() => search !== get("q") && patch({ q: search.trim() || null }), 300);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  const orders = useOrders({ tab, q: get("q"), material_id: material, thickness, customer_id: customer, page, page_size: PAGE_SIZE });
  const stops = useStopRequests(canWork);
  const data = orders.data;
  const offline = orders.isError && isOffline(orders.error);
  const filtered = Boolean(material || thickness || customer || get("q"));

  const materialChips = data?.facets.materials ?? [];
  const thicknessChips = data?.facets.thicknesses ?? [];
  const materialShown = materialChips.some((item) => item.id === material) || !material ? materialChips : [...materialChips, { id: material, name: "Chất liệu đã chọn", count: 0 }];
  const thicknessShown = thicknessChips.some((item) => String(item.value) === thickness) || !thickness ? thicknessChips : [...thicknessChips, { value: Number(thickness), count: 0 }];
  const total = data?.total ?? 0;
  const from = total ? (page - 1) * PAGE_SIZE + 1 : 0;
  const to = Math.min(total, page * PAGE_SIZE);
  const lastPage = Math.max(1, Math.ceil(total / PAGE_SIZE));
  useEffect(() => { if (total > 0 && page > lastPage) patch({ page: lastPage > 1 ? String(lastPage) : null }); }, [total, page, lastPage]); // eslint-disable-line react-hooks/exhaustive-deps

  const clearFilters = () => { setSearch(""); patch({ material: null, thickness: null, customer: null, q: null }); };
  const tabs = TABS.filter((item) => item.id !== "mine" || canWork);
  // The material/thickness filter travels along so the detail page can highlight the matching việc.
  const detailPath = (order: CuttingOrder) => {
    const keep = new URLSearchParams();
    if (material) keep.set("material", material);
    if (thickness) keep.set("thickness", thickness);
    return `/cutting/orders/${order.id}${keep.size ? `?${keep}` : ""}`;
  };
  const open = (order: CuttingOrder) => navigate(detailPath(order), { state: { seed: order, fromList: true } });

  // Old links (/cutting?order=…) now live on their own page.
  if (get("order")) return <Navigate to={`/cutting/orders/${get("order")}`} replace />;

  return (
    <div>
      <PageHeader title="Phiếu cắt" description="Các phiếu đang chờ, đang cắt và đã xong ở xưởng." action={<div className="flex flex-wrap items-center gap-3">
        <span className={cn("inline-flex items-center gap-1.5 text-xs font-medium tabular-nums", offline ? "text-danger-fg" : "text-muted-foreground")} aria-live="polite">
          {offline ? <WifiOff className="h-3.5 w-3.5" /> : <Wifi className="h-3.5 w-3.5" />}
          {offline ? "Mất kết nối — dữ liệu lúc" : "Cập nhật lúc"} {orders.dataUpdatedAt ? formatClock(new Date(orders.dataUpdatedAt)) : "…"}
        </span>
        <div className="flex gap-2">
          {can(PERMISSIONS.cuttingMaterialManage) && <Button variant="secondary" onClick={() => setMaterialsOpen(true)}><Layers className="h-4 w-4" />Chất liệu</Button>}
          {can(PERMISSIONS.cuttingWrite) && <Link to="/cutting/new" className={linkButton.primary}><Plus className="h-4 w-4" />Tạo phiếu</Link>}
        </div>
      </div>} />
      <StopBanners requests={stops.data ?? []} />

      <section aria-label="Danh sách phiếu cắt">
        <div role="tablist" className="relative mb-4 flex gap-1 overflow-x-auto overflow-y-hidden [scrollbar-width:none] after:absolute after:inset-x-0 after:bottom-0 after:h-px after:bg-border [&::-webkit-scrollbar]:hidden">
          {tabs.map((item) => {
            const count = item.id === "open" ? data?.tab_counts.open : item.id === "mine" ? data?.tab_counts.mine : undefined;
            const active = tab === item.id;
            return (
              <button key={item.id} role="tab" aria-selected={active} onClick={() => patch({ tab: item.id === "open" ? null : item.id })}
                className={cn("relative z-10 inline-flex min-h-11 shrink-0 items-center gap-2 whitespace-nowrap border-b-2 px-3.5 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent",
                  active ? "border-accent text-foreground" : "border-transparent text-muted-foreground hover:text-foreground")}>
                {item.label}
                {!!count && <span className={cn("min-w-5 rounded-full px-1.5 text-center text-xs leading-5 tabular-nums", active ? "bg-accent text-white" : "bg-muted text-muted-foreground")}>{count}</span>}
              </button>
            );
          })}
        </div>
        <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-center">
          <div className="relative w-full lg:max-w-md lg:shrink-0">
            <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input value={search} onChange={(event) => setSearch(event.target.value)} maxLength={255} className="field pl-11" placeholder="Tìm mã phiếu, khách hàng, tên tệp" aria-label="Tìm phiếu cắt" />
            {search && <button type="button" onClick={() => setSearch("")} className="absolute right-3 top-1/2 -translate-y-1/2 rounded-lg p-1 text-muted-foreground hover:bg-muted" aria-label="Xóa tìm kiếm"><X className="h-4 w-4" /></button>}
          </div>
          <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
            <FilterMenu label="Chất liệu" value={material} onChange={(key) => patch({ material: key })}
              options={materialShown.map((item) => ({ key: item.id, label: item.name, count: item.count, dot: true }))} />
            <FilterMenu label="Độ dày" value={thickness} grid alignRight onChange={(key) => patch({ thickness: key })}
              options={[...thicknessShown].sort((x, y) => x.value - y.value).map((item) => ({ key: String(item.value), label: formatMm(item.value), count: item.count }))} />
            {customer && <Chip active onClick={() => patch({ customer: null })}>Khách: {data?.items[0]?.customer.name ?? "đã chọn"}<X className="h-3.5 w-3.5" /></Chip>}
            {filtered && <button type="button" onClick={clearFilters} className="min-h-11 px-2 text-sm font-semibold text-accent hover:underline">Xóa lọc</button>}
          </div>
        </div>

        {orders.isLoading ? (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{[0, 1, 2, 3].map((key) => <div key={key} className="h-36 animate-pulse rounded-xl bg-muted" />)}</div>
        ) : data && data.items.length === 0 ? (
          <div className="card"><EmptyState icon={filtered ? SearchX : ClipboardList} title={filtered ? "Không có phiếu nào khớp bộ lọc" : tab === "mine" ? "Bạn chưa nhận việc nào" : "Chưa có phiếu cắt"}>
            {filtered && <Button variant="secondary" className="mt-4" onClick={clearFilters}>Xóa lọc</Button>}
            {!filtered && tab === "mine" && <Button variant="secondary" className="mt-4" onClick={() => patch({ tab: null })}>Xem phiếu đang mở</Button>}
          </EmptyState></div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {data?.items.map((item) => <OrderCard key={item.id} order={item} mine={mineCount(item)} onSelect={() => open(item)} />)}
          </div>
        )}

        {total > 0 && (
          <footer className="mt-4 flex items-center justify-between gap-3 text-sm">
            <p className="tabular-nums text-muted-foreground">{from}–{to} / {total} phiếu</p>
            <div className="flex items-center gap-2">
              <Button variant="secondary" className="h-10 min-h-10 w-10 p-0" disabled={page <= 1} onClick={() => patch({ page: String(page - 1) })} aria-label="Trang trước"><ChevronLeft className="h-4 w-4" /></Button>
              <span className="min-w-24 text-center text-xs tabular-nums">Trang {page} / {lastPage}</span>
              <Button variant="secondary" className="h-10 min-h-10 w-10 p-0" disabled={to >= total} onClick={() => patch({ page: String(page + 1) })} aria-label="Trang sau"><ChevronRight className="h-4 w-4" /></Button>
            </div>
          </footer>
        )}
      </section>
      <MaterialsModal open={materialsOpen} onClose={() => setMaterialsOpen(false)} />
    </div>
  );
}

export function CuttingBoardPage() {
  return <ToastProvider><NowProvider><Board /></NowProvider></ToastProvider>;
}
