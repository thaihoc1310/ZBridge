import { ChevronLeft, ChevronRight, ClipboardList, Filter, Plus, Search, SearchX, Wifi, WifiOff, Layers, TriangleAlert, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { PageHeader } from "../components/PageHeader";
import { Button } from "../components/ui/Button";
import { cn } from "../lib/cn";
import { PERMISSIONS } from "../lib/permissions";
import { usePermissions, useSession } from "../lib/session";
import { isOffline, useMaterials, useOrders, useStopRequests } from "../features/cutting/api";
import { EmptyState, linkButton, MaterialDot, NowProvider } from "../features/cutting/components";
import { formatClock, formatMm } from "../features/cutting/format";
import { MaterialsModal } from "../features/cutting/MaterialsModal";
import { OrderCard } from "../features/cutting/OrderCard";
import { ChangeBanners, StopBanners } from "../features/cutting/StopBanners";
import { ToastProvider } from "../features/cutting/Toast";
import type { CuttingOrder, Tab } from "../features/cutting/types";

const PAGE_SIZE = 24;
const TABS: { id: Tab; label: string }[] = [
  { id: "open", label: "Đang mở" }, { id: "mine", label: "Việc của tôi" }, { id: "done", label: "Đã xong" }, { id: "recalled", label: "Thu hồi" },
];
const mineCount = (order: CuttingOrder) => (order.status === "RECALLED" ? 0 : order.lines.filter((line) => line.mine && line.status === "CLAIMED").length);

/** A removable "active filter" pill. */
function Chip({ onRemove, children, label }: { onRemove: () => void; children: React.ReactNode; label: string }) {
  return (
    <button type="button" onClick={onRemove} aria-label={`Bỏ lọc ${label}`}
      className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-full border border-accent/40 bg-accent-soft px-3 text-sm font-semibold tabular-nums text-accent transition-colors hover:bg-accent/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
      {children}<X className="h-3.5 w-3.5" />
    </button>
  );
}

type Facet = { key: string; label: string; count: number };
const split = (value: string) => (value ? value.split(",").filter(Boolean) : []);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const toggle = (list: string[], key: string) => (list.includes(key) ? list.filter((item) => item !== key) : [...list, key]);

function Toggle({ on, onClick, children, center }: { on: boolean; onClick: () => void; children: React.ReactNode; center?: boolean }) {
  return (
    <button type="button" role="checkbox" aria-checked={on} onClick={onClick}
      className={cn("flex min-h-10 w-full min-w-0 items-center gap-2 rounded-lg border px-3 text-left text-sm font-medium tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent",
        center && "justify-center", on ? "border-accent bg-accent-soft text-accent" : "border-border text-foreground hover:bg-muted")}>
      {children}
    </button>
  );
}

/** One "Bộ lọc" button; its panel ticks any number of materials and thicknesses, applied as you tick. */
function FilterPanel({ materials, thicknesses, picked, onChange }: {
  materials: Facet[]; thicknesses: Facet[]; picked: { material: string[]; thickness: string[] };
  onChange: (next: { material: string[]; thickness: string[] }) => void;
}) {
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
  const count = picked.material.length + picked.thickness.length;
  const heading = (title: string, any: boolean, clear: () => void) => (
    <div className="mb-2 flex items-center justify-between">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</p>
      {any && <button type="button" onClick={clear} className="text-xs font-semibold text-accent hover:underline">Bỏ chọn</button>}
    </div>
  );
  return (
    <div ref={box} className="relative">
      <Button variant="secondary" onClick={() => setOpen((v) => !v)} aria-expanded={open} className={cn(count > 0 && "border-accent text-accent")}>
        <Filter className="h-4 w-4" />Bộ lọc
        {count > 0 && <span className="min-w-5 rounded-full bg-accent px-1.5 text-center text-xs leading-5 text-white tabular-nums">{count}</span>}
      </Button>
      {open && (
        <div role="dialog" aria-label="Bộ lọc" className="absolute right-0 top-full z-30 mt-2 w-[min(640px,calc(100vw-2rem))] rounded-xl border border-border bg-popover p-4 shadow-lg sm:p-5">
          {heading("Chất liệu", picked.material.length > 0, () => onChange({ ...picked, material: [] }))}
          {materials.length === 0 ? <p className="text-sm text-muted-foreground">Không có việc nào đang mở.</p> : (
            <div className="app-scrollbar grid max-h-56 grid-cols-2 gap-1.5 overflow-y-auto sm:grid-cols-3">
              {materials.map((item) => (
                <Toggle key={item.key} on={picked.material.includes(item.key)} onClick={() => onChange({ ...picked, material: toggle(picked.material, item.key) })}>
                  <MaterialDot name={item.label} /><span className="truncate">{item.label}</span><span className="ml-auto text-xs opacity-70">{item.count}</span>
                </Toggle>
              ))}
            </div>
          )}
          <div className="mt-5">
            {heading(picked.material.length ? "Độ dày (của chất liệu đã chọn)" : "Độ dày", picked.thickness.length > 0, () => onChange({ ...picked, thickness: [] }))}
            {thicknesses.length === 0 ? <p className="text-sm text-muted-foreground">Không có độ dày nào.</p> : (
              <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-5">
                {thicknesses.map((item) => (
                  <Toggle key={item.key} center on={picked.thickness.includes(item.key)} onClick={() => onChange({ ...picked, thickness: toggle(picked.thickness, item.key) })}>
                    <span className="font-semibold">{item.label}</span><span className="text-xs opacity-70">{item.count}</span>
                  </Toggle>
                ))}
              </div>
            )}
          </div>
          <div className="mt-5 flex items-center justify-between border-t border-border pt-4">
            <button type="button" disabled={count === 0} onClick={() => onChange({ material: [], thickness: [] })} className="text-sm font-semibold text-accent hover:underline disabled:text-muted-foreground disabled:no-underline">Bỏ chọn tất cả</button>
            <Button onClick={() => setOpen(false)}>Xong</Button>
          </div>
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
  const material = get("material"); // comma-separated ids
  const thickness = get("thickness"); // comma-separated mm
  // URL and localStorage are untrusted: only well-formed values reach the query.
  const pickedMaterials = split(material).filter((id) => UUID.test(id));
  const pickedThicknesses = split(thickness).filter((value) => Number.isFinite(Number(value)) && Number(value) > 0);
  const customer = UUID.test(get("customer")) ? get("customer") : "";
  const page = Math.max(1, Math.floor(Number(get("page"))) || 1);
  const storageKey = `zbridge.cutting.filter.${user.id}`;

  const patch = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(paramsRef.current);
    Object.entries(changes).forEach(([key, value]) => (value ? next.set(key, value) : next.delete(key)));
    if (!("page" in changes)) next.delete("page");
    setParams(next, { replace: true });
  };

  // Remembered filter applies only when the URL says nothing about it.
  useEffect(() => {
    if (params.has("material") || params.has("thickness") || params.has("customer") || params.has("q")) return;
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

  const allMaterials = useMaterials(true);
  const orders = useOrders({ tab, q: get("q"), material_id: pickedMaterials, thickness: pickedThicknesses, customer_id: customer, page, page_size: PAGE_SIZE });
  const stops = useStopRequests(canWork);
  const data = orders.data;
  const offline = orders.isError && isOffline(orders.error);
  const failed = orders.isError && !data && !offline;
  const filtered = Boolean(material || thickness || customer || get("q"));

  // Keep picked values listed even when no open việc has them any more, so they can be unticked.
  const names = new Map((allMaterials.data ?? []).map((item) => [item.id, item.name]));
  const materialFacets: Facet[] = (data?.facets.materials ?? []).map((item) => ({ key: item.id, label: item.name, count: item.count }));
  pickedMaterials.filter((id) => !materialFacets.some((item) => item.key === id)).forEach((id) => materialFacets.push({ key: id, label: names.get(id) ?? "Chất liệu đã chọn", count: 0 }));
  const thicknessFacets: Facet[] = (data?.facets.thicknesses ?? []).map((item) => ({ key: String(item.value), label: formatMm(item.value), count: item.count }));
  pickedThicknesses.filter((key) => !thicknessFacets.some((item) => item.key === key)).forEach((key) => thicknessFacets.push({ key, label: formatMm(Number(key)), count: 0 }));
  thicknessFacets.sort((x, y) => Number(x.key) - Number(y.key));
  const label = (list: Facet[], key: string) => list.find((item) => item.key === key)?.label ?? key;
  const setPicked = (next: { material: string[]; thickness: string[] }) => patch({ material: next.material.join(",") || null, thickness: next.thickness.join(",") || null });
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
      <ChangeBanners />

      <section aria-label="Danh sách phiếu cắt">
        {/* Wide screens: tabs left, search + filter right on one baseline. Narrow: search row on top, tabs below. */}
        <div className="mb-4 flex flex-col-reverse gap-3 lg:flex-row lg:items-end lg:justify-between lg:gap-6 lg:border-b lg:border-border">
          <div role="tablist" className="relative flex gap-6 overflow-x-auto overflow-y-hidden [scrollbar-width:none] after:absolute after:inset-x-0 after:bottom-0 after:h-px after:bg-border lg:after:hidden [&::-webkit-scrollbar]:hidden">
            {tabs.map((item) => {
              const count = item.id === "open" ? data?.tab_counts.open : item.id === "mine" ? data?.tab_counts.mine : undefined;
              const active = tab === item.id;
              return (
                <button key={item.id} role="tab" aria-selected={active} onClick={() => patch({ tab: item.id === "open" ? null : item.id })}
                  className={cn("relative z-10 inline-flex min-h-11 shrink-0 items-center gap-2 whitespace-nowrap border-b-2 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent",
                    active ? "border-accent text-foreground" : "border-transparent text-muted-foreground hover:text-foreground")}>
                  {item.label}
                  {!!count && <span className={cn("min-w-5 rounded-full px-1.5 text-center text-xs leading-5 tabular-nums", active ? "bg-accent text-white" : "bg-muted text-muted-foreground")}>{count}</span>}
                </button>
              );
            })}
          </div>
          <div className="flex items-center gap-2 lg:pb-2.5">
            <div className="relative min-w-0 flex-1 lg:w-80 lg:flex-none xl:w-96">
              <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <input value={search} onChange={(event) => setSearch(event.target.value)} maxLength={255} className="field pl-11" placeholder="Tìm mã phiếu, khách hàng, tên tệp" aria-label="Tìm phiếu cắt" />
              {search && <button type="button" onClick={() => setSearch("")} className="absolute right-3 top-1/2 -translate-y-1/2 rounded-lg p-1 text-muted-foreground hover:bg-muted" aria-label="Xóa tìm kiếm"><X className="h-4 w-4" /></button>}
            </div>
            <FilterPanel materials={materialFacets} thicknesses={thicknessFacets} picked={{ material: pickedMaterials, thickness: pickedThicknesses }} onChange={setPicked} />
          </div>
        </div>
        {filtered && (
          <div className="-mt-1 mb-4 flex flex-wrap items-center gap-2">
            {pickedMaterials.map((id) => <Chip key={id} label={label(materialFacets, id)} onRemove={() => setPicked({ material: toggle(pickedMaterials, id), thickness: pickedThicknesses })}><MaterialDot name={label(materialFacets, id)} />{label(materialFacets, id)}</Chip>)}
            {pickedThicknesses.map((key) => <Chip key={key} label={label(thicknessFacets, key)} onRemove={() => setPicked({ material: pickedMaterials, thickness: toggle(pickedThicknesses, key) })}>{label(thicknessFacets, key)}</Chip>)}
            {customer && <Chip label="khách hàng" onRemove={() => patch({ customer: null })}>Khách: {data?.items[0]?.customer.name ?? "đã chọn"}</Chip>}
            {filtered && <button type="button" onClick={clearFilters} className="min-h-9 px-2 text-sm font-semibold text-accent hover:underline">Xóa lọc</button>}
          </div>
        )}

        {orders.isLoading ? (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{[0, 1, 2, 3].map((key) => <div key={key} className="h-36 animate-pulse rounded-xl bg-muted" />)}</div>
        ) : failed ? (
          <div className="card"><EmptyState icon={TriangleAlert} title="Không tải được danh sách phiếu.">
            <div className="mt-4 flex justify-center gap-2">{filtered && <Button variant="secondary" onClick={clearFilters}>Xóa lọc</Button>}<Button variant="secondary" onClick={() => void orders.refetch()}>Thử lại</Button></div>
          </EmptyState></div>
        ) : data && data.items.length === 0 ? (
          <div className="card"><EmptyState icon={filtered ? SearchX : ClipboardList} title={filtered ? "Không có phiếu nào khớp bộ lọc" : tab === "mine" ? "Bạn chưa nhận việc nào" : "Chưa có phiếu cắt"}>
            {filtered && <Button variant="secondary" className="mt-4" onClick={clearFilters}>Xóa lọc</Button>}
            {!filtered && tab === "mine" && <Button variant="secondary" className="mt-4" onClick={() => patch({ tab: null })}>Xem phiếu đang mở</Button>}
          </EmptyState></div>
        ) : (
          <div className={cn("grid gap-3 transition-opacity sm:grid-cols-2 xl:grid-cols-3", orders.isPlaceholderData && "opacity-60")}>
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
