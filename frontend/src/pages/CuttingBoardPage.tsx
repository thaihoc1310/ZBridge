import { ChevronLeft, ChevronRight, ClipboardList, Plus, Search, SearchX, Wifi, WifiOff, Layers, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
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
  const hasChips = materialShown.length > 0 || thicknessShown.length > 0 || filtered;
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
          {hasChips && (
            <div className="min-w-0 flex-1">
              <ChipRow>
                {customer && <Chip active onClick={() => patch({ customer: null })}>Khách: {data?.items[0]?.customer.name ?? "đã chọn"}<X className="h-3.5 w-3.5" /></Chip>}
                {materialShown.map((item) => <Chip key={item.id} active={material === item.id} onClick={() => patch({ material: material === item.id ? null : item.id })}><MaterialDot name={item.name} />{item.name}<span className="opacity-70">{item.count}</span></Chip>)}
                {materialShown.length > 0 && thicknessShown.length > 0 && <span className="mx-1 w-px shrink-0 self-stretch bg-border" aria-hidden />}
                {thicknessShown.map((item) => <Chip key={item.value} active={thickness === String(item.value)} onClick={() => patch({ thickness: thickness === String(item.value) ? null : String(item.value) })}><span className="font-semibold tabular-nums">{formatMm(item.value)}</span><span className="opacity-70">{item.count}</span></Chip>)}
                {filtered && <button type="button" onClick={clearFilters} className="min-h-10 shrink-0 px-2 text-sm font-semibold text-accent hover:underline">Xóa lọc</button>}
              </ChipRow>
            </div>
          )}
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
