import { ChevronDown, ChevronLeft, ChevronRight, ClipboardList, Plus, Search, SearchX, Wifi, WifiOff, Layers, TriangleAlert, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { PageHeader } from "../components/PageHeader";
import { Button } from "../components/ui/Button";
import { cn } from "../lib/cn";
import { PERMISSIONS } from "../lib/permissions";
import { usePermissions, useSession } from "../lib/session";
import { isOffline, useMaterials, useOrders, useStopRequests } from "../features/cutting/api";
import { EmptyState, linkButton, MaterialDot, NowProvider } from "../features/cutting/components";
import { DateField } from "../features/cutting/DateField";
import { formatClock, formatDay, formatMm, vnDate } from "../features/cutting/format";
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

/** A filter button with a popover; the parent keeps one open at a time. Mobile: panel spans the button row; wide: anchored to its button. */
function Popover({ label, count, open, onToggle, onClose, children }: { label: string; count: number; open: boolean; onToggle: () => void; onClose: () => void; children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (event: PointerEvent) => !box.current?.contains(event.target as Node) && onClose();
    const esc = (event: KeyboardEvent) => event.key === "Escape" && onClose();
    window.addEventListener("pointerdown", away);
    window.addEventListener("keydown", esc);
    return () => { window.removeEventListener("pointerdown", away); window.removeEventListener("keydown", esc); };
  }, [open, onClose]);
  return (
    <div ref={box} className="min-w-0 md:relative">
      <Button variant="secondary" onClick={onToggle} aria-haspopup="dialog" aria-expanded={open} className={cn("w-full px-2 sm:px-4", count > 0 && "border-accent text-accent")}>
        <span className="truncate">{label}</span>
        {count > 0 && <span className="min-w-5 rounded-full bg-accent px-1.5 text-center text-xs leading-5 text-white tabular-nums">{count}</span>}
        <ChevronDown className={cn("hidden h-4 w-4 shrink-0 transition sm:block", open && "rotate-180")} />
      </Button>
      {open && <div role="dialog" aria-label={label} className="absolute inset-x-0 top-full z-30 mt-2 rounded-xl border border-border bg-popover p-4 shadow-lg md:inset-x-auto md:right-0 md:w-[28rem] md:max-w-[calc(100vw-2rem)]">{children}</div>}
    </div>
  );
}

function Heading({ title, any, clear }: { title: string; any: boolean; clear: () => void }) {
  return (
    <div className="mb-2 flex items-center justify-between">
      <p className="text-sm font-semibold text-muted-foreground">{title}</p>
      {any && <button type="button" onClick={clear} className="text-xs font-semibold text-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">Bỏ chọn</button>}
    </div>
  );
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** Presets for "Ngày đặt" in Vietnam days. */
function datePresets(): { label: string; from: string; to: string }[] {
  const today = vnDate();
  const first = `${today.slice(0, 8)}01`;
  const lastOfPrev = vnDate(-1, Date.parse(`${first}T12:00:00Z`) - 7 * 3_600_000);
  return [
    { label: "Hôm nay", from: today, to: today },
    { label: "7 ngày qua", from: vnDate(-6), to: today },
    { label: "Tháng này", from: first, to: today },
    { label: "Tháng trước", from: `${lastOfPrev.slice(0, 8)}01`, to: lastOfPrev },
  ];
}

function Board() {
  const user = useSession();
  const { can } = usePermissions();
  const canWork = can(PERMISSIONS.cuttingWork);
  const canWrite = can(PERMISSIONS.cuttingWrite);
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const paramsRef = useRef(params);
  paramsRef.current = params; // debounce timers must patch the latest URL, not the one they were created under
  const [materialsOpen, setMaterialsOpen] = useState(false);
  const get = (key: string) => params.get(key) ?? "";
  const tab = (TABS.find((item) => item.id === get("tab") && (item.id !== "recalled" || canWrite))?.id ?? "open") as Tab;
  const material = get("material"); // comma-separated ids
  const thickness = get("thickness"); // comma-separated mm
  // URL and localStorage are untrusted: only well-formed values reach the query.
  const pickedMaterials = split(material).filter((id) => UUID.test(id));
  const pickedThicknesses = split(thickness).filter((value) => Number.isFinite(Number(value)) && Number(value) > 0);
  const orderedFrom = DAY.test(get("ordered_from")) ? get("ordered_from") : "";
  const orderedTo = DAY.test(get("ordered_to")) ? get("ordered_to") : "";
  const [from_, to_] = orderedFrom && orderedTo && orderedFrom > orderedTo ? [orderedTo, orderedFrom] : [orderedFrom, orderedTo];
  const [openPop, setOpenPop] = useState<"material" | "thickness" | "date" | null>(null);
  const closePop = useCallback(() => setOpenPop(null), []);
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
    if (params.has("material") || params.has("thickness") || params.has("customer") || params.has("q") || params.has("ordered_from") || params.has("ordered_to")) return;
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
  const orders = useOrders({ tab, q: get("q"), material_id: pickedMaterials, thickness: pickedThicknesses, customer_id: customer, ordered_from: from_, ordered_to: to_, page, page_size: PAGE_SIZE });
  const stops = useStopRequests(canWork);
  const data = orders.data;
  const offline = orders.isError && isOffline(orders.error);
  const failed = orders.isError && !data && !offline;
  const filtered = Boolean(material || thickness || customer || get("q") || from_ || to_);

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

  const clearFilters = () => { setSearch(""); patch({ material: null, thickness: null, customer: null, q: null, ordered_from: null, ordered_to: null }); };
  const tabs = TABS.filter((item) => (item.id !== "mine" || canWork) && (item.id !== "recalled" || canWrite));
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
          {can(PERMISSIONS.cuttingMaterialManage) && <Button variant="secondary" onClick={() => setMaterialsOpen(true)}><Layers className="h-4 w-4" />Danh mục chất liệu</Button>}
          {can(PERMISSIONS.cuttingWrite) && <Link to="/cutting/new" className={linkButton.primary}><Plus className="h-4 w-4" />Tạo phiếu</Link>}
        </div>
      </div>} />
      <StopBanners requests={stops.data ?? []} />
      <ChangeBanners />

      <section aria-label="Danh sách phiếu cắt">
        {/* Wide (xl): tabs left, search + 3 filter buttons right on one row. Narrower: a full-width search row, then tabs. */}
        <div className="mb-4 flex flex-col-reverse gap-3 xl:flex-row xl:flex-wrap xl:items-end xl:justify-between xl:gap-x-6 xl:border-b xl:border-border">
          <div role="tablist" className="relative flex gap-6 overflow-x-auto overflow-y-hidden [scrollbar-width:none] after:absolute after:inset-x-0 after:bottom-0 after:h-px after:bg-border xl:after:hidden [&::-webkit-scrollbar]:hidden">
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
          <div className="relative flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-end xl:ml-auto xl:pb-2.5">
            <div className="relative min-w-0 sm:flex-1 xl:w-80 xl:flex-none">
              <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <input value={search} onChange={(event) => setSearch(event.target.value)} maxLength={255} className="field pl-11" placeholder="Tìm mã phiếu, khách hàng, tên tệp" aria-label="Tìm phiếu cắt" />
              {search && <button type="button" onClick={() => setSearch("")} className="absolute right-3 top-1/2 -translate-y-1/2 rounded-lg p-1 text-muted-foreground hover:bg-muted" aria-label="Xóa tìm kiếm"><X className="h-4 w-4" /></button>}
            </div>
            <div className="grid grid-cols-3 gap-2 sm:flex">
              <Popover label="Chất liệu" count={pickedMaterials.length} open={openPop === "material"} onToggle={() => setOpenPop(openPop === "material" ? null : "material")} onClose={closePop}>
                <Heading title="Chất liệu" any={pickedMaterials.length > 0} clear={() => setPicked({ material: [], thickness: pickedThicknesses })} />
                {materialFacets.length === 0 ? <p className="text-sm text-muted-foreground">Không có việc nào đang mở.</p> : (
                  <div className="app-scrollbar grid max-h-72 grid-cols-1 gap-1.5 overflow-y-auto sm:grid-cols-2">
                    {materialFacets.map((item) => (
                      <Toggle key={item.key} on={pickedMaterials.includes(item.key)} onClick={() => setPicked({ material: toggle(pickedMaterials, item.key), thickness: pickedThicknesses })}>
                        <MaterialDot name={item.label} /><span className="truncate">{item.label}</span><span className="ml-auto text-xs opacity-70">{item.count}</span>
                      </Toggle>
                    ))}
                  </div>
                )}
              </Popover>
              <Popover label="Độ dày" count={pickedThicknesses.length} open={openPop === "thickness"} onToggle={() => setOpenPop(openPop === "thickness" ? null : "thickness")} onClose={closePop}>
                <Heading title={pickedMaterials.length ? "Độ dày (của chất liệu đã chọn)" : "Độ dày"} any={pickedThicknesses.length > 0} clear={() => setPicked({ material: pickedMaterials, thickness: [] })} />
                {thicknessFacets.length === 0 ? <p className="text-sm text-muted-foreground">Không có độ dày nào.</p> : (
                  <div className="app-scrollbar grid max-h-72 grid-cols-2 gap-1.5 overflow-y-auto sm:grid-cols-3">
                    {thicknessFacets.map((item) => (
                      <Toggle key={item.key} center on={pickedThicknesses.includes(item.key)} onClick={() => setPicked({ material: pickedMaterials, thickness: toggle(pickedThicknesses, item.key) })}>
                        <span className="font-semibold">{item.label}</span><span className="text-xs opacity-70">{item.count}</span>
                      </Toggle>
                    ))}
                  </div>
                )}
              </Popover>
              <Popover label="Ngày đặt" count={from_ || to_ ? 1 : 0} open={openPop === "date"} onToggle={() => setOpenPop(openPop === "date" ? null : "date")} onClose={closePop}>
                <Heading title="Ngày đặt" any={Boolean(from_ || to_)} clear={() => patch({ ordered_from: null, ordered_to: null })} />
                <div className="grid grid-cols-2 gap-1.5">
                  {datePresets().map((preset) => (
                    <Toggle key={preset.label} center on={from_ === preset.from && to_ === preset.to} onClick={() => patch({ ordered_from: preset.from, ordered_to: preset.to })}>{preset.label}</Toggle>
                  ))}
                </div>
                <div className="mt-4 grid grid-cols-2 gap-3">
                  <div className="min-w-0"><label htmlFor="ordered-from" className="text-sm font-medium">Từ ngày</label><DateField id="ordered-from" className="mt-1.5" value={from_} max={to_ || undefined} clearable onChange={(day) => patch({ ordered_from: day || null })} /></div>
                  <div className="min-w-0"><label htmlFor="ordered-to" className="text-sm font-medium">Đến ngày</label><DateField id="ordered-to" className="mt-1.5" align="right" value={to_} min={from_ || undefined} clearable onChange={(day) => patch({ ordered_to: day || null })} /></div>
                </div>
              </Popover>
            </div>
          </div>
        </div>
        {filtered && (
          <div className="-mt-1 mb-4 flex flex-wrap items-center gap-2">
            {pickedMaterials.map((id) => <Chip key={id} label={label(materialFacets, id)} onRemove={() => setPicked({ material: toggle(pickedMaterials, id), thickness: pickedThicknesses })}><MaterialDot name={label(materialFacets, id)} />{label(materialFacets, id)}</Chip>)}
            {pickedThicknesses.map((key) => <Chip key={key} label={label(thicknessFacets, key)} onRemove={() => setPicked({ material: pickedMaterials, thickness: toggle(pickedThicknesses, key) })}>{label(thicknessFacets, key)}</Chip>)}
            {(from_ || to_) && <Chip label="ngày đặt" onRemove={() => patch({ ordered_from: null, ordered_to: null })}>Đặt {from_ && to_ ? `${formatDay(from_)} – ${formatDay(to_)}` : from_ ? `từ ${formatDay(from_)}` : `đến ${formatDay(to_)}`}</Chip>}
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
