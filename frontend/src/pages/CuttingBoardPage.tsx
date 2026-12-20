import { ChevronLeft, ChevronRight, ClipboardList, Plus, Search, SearchX, Wifi, WifiOff, Layers, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { Button } from "../components/ui/Button";
import { cn } from "../lib/cn";
import { PERMISSIONS } from "../lib/permissions";
import { usePermissions, useSession } from "../lib/session";
import { isOffline, useOrders, useStopRequests } from "../features/cutting/api";
import { EmptyState, linkButton, MaterialDot, NowProvider } from "../features/cutting/components";
import { formatClock, formatMm } from "../features/cutting/format";
import { MaterialsModal } from "../features/cutting/MaterialsModal";
import { OrderCard } from "../features/cutting/OrderCard";
import { OrderDetail } from "../features/cutting/OrderDetail";
import { StopBanners } from "../features/cutting/StopBanners";
import { ToastProvider } from "../features/cutting/Toast";
import type { Tab } from "../features/cutting/types";

const PAGE_SIZE = 24;
const TABS: { id: Tab; label: string }[] = [
  { id: "open", label: "Đang mở" }, { id: "mine", label: "Việc của tôi" }, { id: "done", label: "Đã xong" }, { id: "recalled", label: "Thu hồi" },
];

function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={active}
      className={cn("inline-flex min-h-10 shrink-0 items-center gap-2 rounded-full border px-3.5 text-sm font-semibold tabular-nums transition focus:outline-none focus-visible:ring-2 focus-visible:ring-accent",
        active ? "border-accent bg-accent text-white" : "border-border bg-card text-foreground hover:border-accent/40")}>
      {children}
    </button>
  );
}

/** Horizontally scrollable row with a fade on the edges that still hide chips. */
function ChipRow({ children }: { children: React.ReactNode }) {
  const row = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ left: false, right: false });
  const measure = () => {
    const el = row.current;
    if (!el) return;
    const next = { left: el.scrollLeft > 4, right: el.scrollLeft + el.clientWidth < el.scrollWidth - 4 };
    setEdges((prev) => (prev.left === next.left && prev.right === next.right ? prev : next));
  };
  useLayoutEffect(measure);
  useEffect(() => {
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);
  const mask = `linear-gradient(to right, ${edges.left ? "transparent, #000 28px" : "#000, #000"}, ${edges.right ? "#000 calc(100% - 28px), transparent" : "#000, #000"})`;
  return (
    <div ref={row} onScroll={measure} style={{ maskImage: mask, WebkitMaskImage: mask }} className="app-scrollbar -mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
      {children}
    </div>
  );
}

function Board() {
  const user = useSession();
  const { can } = usePermissions();
  const canWork = can(PERMISSIONS.cuttingWork);
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  const paramsRef = useRef(params);
  paramsRef.current = params; // debounce timers must patch the latest URL, not the one they were created under
  const [materialsOpen, setMaterialsOpen] = useState(false);
  const get = (key: string) => params.get(key) ?? "";
  const selected = get("order");
  const tab = (TABS.find((item) => item.id === get("tab"))?.id ?? "open") as Tab;
  const material = get("material");
  const thickness = get("thickness");
  const customer = get("customer");
  const page = Math.max(1, Number(get("page")) || 1);
  const storageKey = `zbridge.cutting.filter.${user.id}`;

  const patch = (changes: Record<string, string | null>, push = false) => {
    const next = new URLSearchParams(paramsRef.current);
    Object.entries(changes).forEach(([key, value]) => (value ? next.set(key, value) : next.delete(key)));
    if (!("page" in changes) && !("order" in changes)) next.delete("page");
    setParams(next, { replace: !push, state: push && changes.order ? { fromList: true } : undefined });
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
  const seed = data?.items.find((item) => item.id === selected);

  // Phones show queue or detail, never both: keep the queue scroll position across a visit to the detail.
  const scroller = useRef<HTMLDivElement>(null);
  const savedScroll = useRef(0);
  useLayoutEffect(() => {
    if (!selected && scroller.current) scroller.current.scrollTop = savedScroll.current;
  }, [selected]);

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

  return (
    <div className="flex h-[calc(100dvh-4.25rem-2rem)] flex-col sm:h-[calc(100dvh-4.25rem-3rem)] xl:h-[calc(100dvh-4.25rem-4rem)]">
      <StopBanners requests={stops.data ?? []} />
      <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        <h1 className="font-display text-3xl leading-none">Việc cắt</h1>
        <span className={cn("inline-flex items-center gap-1.5 text-xs font-medium tabular-nums", offline ? "text-danger-fg" : "text-muted-foreground")} aria-live="polite">
          {offline ? <WifiOff className="h-3.5 w-3.5" /> : <Wifi className="h-3.5 w-3.5" />}
          {offline ? "Mất kết nối — dữ liệu lúc" : "Cập nhật lúc"} {orders.dataUpdatedAt ? formatClock(new Date(orders.dataUpdatedAt)) : "…"}
        </span>
        <div className="ml-auto flex gap-2">
          {can(PERMISSIONS.cuttingMaterialManage) && <Button variant="secondary" onClick={() => setMaterialsOpen(true)}><Layers className="h-4 w-4" />Chất liệu</Button>}
          {can(PERMISSIONS.cuttingWrite) && <Link to="/cutting/new" className={linkButton.primary}><Plus className="h-4 w-4" />Tạo phiếu</Link>}
        </div>
      </div>

      <div className="flex min-h-0 flex-1 gap-5">
        <section className={cn("min-h-0 w-full flex-col min-[1200px]:flex min-[1200px]:w-[400px] min-[1200px]:shrink-0", selected ? "hidden" : "flex")} aria-label="Hàng đợi phiếu cắt">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input value={search} onChange={(event) => setSearch(event.target.value)} maxLength={255} className="field min-h-11 pl-10" placeholder="Tìm mã phiếu, khách hàng, tên tệp" aria-label="Tìm phiếu cắt" />
          </div>
          <div role="tablist" className="mt-2.5 grid auto-cols-fr grid-flow-col gap-1 rounded-2xl bg-muted p-1">
            {TABS.filter((item) => item.id !== "mine" || canWork).map((item) => {
              const count = item.id === "open" ? data?.tab_counts.open : item.id === "mine" ? data?.tab_counts.mine : undefined;
              return (
                <button key={item.id} role="tab" aria-selected={tab === item.id} onClick={() => patch({ tab: item.id === "open" ? null : item.id })}
                  className={cn("flex min-h-12 min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl px-1 text-[13px] font-semibold leading-tight transition focus:outline-none focus-visible:ring-2 focus-visible:ring-accent",
                    tab === item.id ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}>
                  <span className="max-w-full truncate">{item.label}</span>
                  {count !== undefined && <span className={cn("min-w-5 rounded-full px-1.5 text-[11px] leading-5 tabular-nums", tab === item.id ? "bg-accent text-white" : "bg-border")}>{count}</span>}
                </button>
              );
            })}
          </div>
          {(materialShown.length > 0 || thicknessShown.length > 0 || filtered) && (
            <div className="mt-3 space-y-2">
              {(filtered || customer) && (
                <div className="flex items-center gap-2">
                  {customer && <Chip active onClick={() => patch({ customer: null })}>Khách: {data?.items[0]?.customer.name ?? "đã chọn"}<X className="h-3.5 w-3.5" /></Chip>}
                  {filtered && <button type="button" onClick={clearFilters} className="min-h-9 text-sm font-semibold text-accent hover:underline">Xóa lọc</button>}
                </div>
              )}
              {materialShown.length > 0 && <ChipRow>{materialShown.map((item) => <Chip key={item.id} active={material === item.id} onClick={() => patch({ material: material === item.id ? null : item.id })}><MaterialDot name={item.name} />{item.name}<span className="opacity-70">{item.count}</span></Chip>)}</ChipRow>}
              {thicknessShown.length > 0 && <ChipRow>{thicknessShown.map((item) => <Chip key={item.value} active={thickness === String(item.value)} onClick={() => patch({ thickness: thickness === String(item.value) ? null : String(item.value) })}><span className="font-semibold tabular-nums">{formatMm(item.value)}</span><span className="opacity-70">{item.count}</span></Chip>)}</ChipRow>}
            </div>
          )}

          <div ref={scroller} onScroll={(event) => { if (!selected) savedScroll.current = event.currentTarget.scrollTop; }} className="app-scrollbar -mx-1 mt-3 min-h-0 flex-1 overflow-y-auto px-1 pb-1">
            {orders.isLoading ? (
              <div className="space-y-3">{[0, 1, 2].map((key) => <div key={key} className="h-40 animate-pulse rounded-2xl bg-muted" />)}</div>
            ) : data && data.items.length === 0 ? (
              <EmptyState icon={filtered ? SearchX : ClipboardList} title={filtered ? "Không có phiếu nào khớp bộ lọc" : tab === "mine" ? "Bạn chưa nhận việc nào" : "Chưa có phiếu cắt"}>
                {filtered && <Button variant="secondary" onClick={clearFilters}>Xóa lọc</Button>}
                {!filtered && tab === "mine" && <Button variant="secondary" onClick={() => patch({ tab: null })}>Xem phiếu đang mở</Button>}
              </EmptyState>
            ) : (
              <div className="grid gap-3 min-[700px]:max-[1199px]:grid-cols-2">
                {data?.items.map((item) => <OrderCard key={item.id} order={item} selected={item.id === selected} onSelect={() => patch({ order: item.id }, true)} />)}
              </div>
            )}
          </div>
          {total > 0 && (
            <div className="mt-2 flex items-center justify-between border-t border-border pt-2 text-sm tabular-nums text-muted-foreground">
              <span>{from}–{to} / {total}</span>
              <div className="flex gap-1">
                <Button variant="ghost" className="h-11 w-11 p-0" disabled={page <= 1} onClick={() => patch({ page: String(page - 1) })} aria-label="Trang trước"><ChevronLeft className="h-5 w-5" /></Button>
                <Button variant="ghost" className="h-11 w-11 p-0" disabled={to >= total} onClick={() => patch({ page: String(page + 1) })} aria-label="Trang sau"><ChevronRight className="h-5 w-5" /></Button>
              </div>
            </div>
          )}
        </section>

        <section className={cn("app-scrollbar min-h-0 min-w-0 flex-1 overflow-y-auto pb-2 min-[1200px]:block", selected ? "block" : "hidden")} aria-label="Chi tiết phiếu cắt">
          {selected ? (
            <OrderDetail id={selected} seed={seed} material={material} thickness={thickness} offline={offline} onBack={() => (location.state?.fromList ? navigate(-1) : patch({ order: null }))} />
          ) : (
            <div className="flex h-full items-center justify-center rounded-2xl border border-dashed border-border"><EmptyState icon={ClipboardList} title="Chọn một phiếu ở bên trái để xem chi tiết" /></div>
          )}
        </section>
      </div>
      <MaterialsModal open={materialsOpen} onClose={() => setMaterialsOpen(false)} />
    </div>
  );
}

export function CuttingBoardPage() {
  return <ToastProvider><NowProvider><Board /></NowProvider></ToastProvider>;
}
