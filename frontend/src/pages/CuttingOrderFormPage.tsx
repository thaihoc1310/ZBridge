import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, TriangleAlert } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { api, ApiError } from "../api/client";
import { Button } from "../components/ui/Button";
import { Modal } from "../components/ui/Modal";
import { cn } from "../lib/cn";
import { PERMISSIONS } from "../lib/permissions";
import { usePermissions } from "../lib/session";
import { errorText, useCustomerOptions, useMaterials, useOrder } from "../features/cutting/api";
import { combineDrawings, type Drawing, type Suggestion } from "../features/cutting/cad/dxfText";
import { suggestFromFile } from "../features/cutting/cad/parse";
import { EmptyState, PRIORITIES } from "../features/cutting/components";
import { DateField } from "../features/cutting/DateField";
import { formatDay, vnDate } from "../features/cutting/days";
import { blankLine, fromServer, hasIssues, isBlank, toInput, validateLines, type DraftLine } from "../features/cutting/form/draft";
import { Combobox } from "../features/cutting/form/Combobox";
import { LinesEditor } from "../features/cutting/form/LinesEditor";
import { findMaterial, Suggestions, suggestionKey } from "../features/cutting/form/Suggestions";
import { UploadZone, useUploads } from "../features/cutting/form/uploads";
import { parseDecimal } from "../features/cutting/format";
import { FileOverlay } from "../features/cutting/FilesPanel";
import { useCreateMaterial } from "../features/cutting/MaterialsModal";
import type { CuttingFile, CuttingOrder, OrderCreate, OrderRevise, Priority } from "../features/cutting/types";

function Section({ title, children, note }: { title: string; children: React.ReactNode; note?: string }) {
  return (
    <section className="card p-5">
      <h2 className="text-base font-semibold">{title}</h2>
      {note && <p className="mt-1 text-sm text-muted-foreground">{note}</p>}
      <div className="mt-4">{children}</div>
    </section>
  );
}

const WALK_IN = "walk-in"; // Combobox value standing for the typed-by-hand customer

// Re-creating a recalled order carries over only what was not cut yet.
const carried = (source?: CuttingOrder) => (source?.lines ?? []).filter((line) => line.status !== "DONE");

function Form({ order, source, onReload }: { order?: CuttingOrder; source?: CuttingOrder; onReload?: () => void }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { can } = usePermissions();
  const [search] = useSearchParams();
  const customers = useCustomerOptions();
  const materials = useMaterials(true); // includes deleted ones still used by saved lines
  const createMaterial = useCreateMaterial();
  const canManage = can(PERMISSIONS.cuttingMaterialManage);

  const base = order ?? source;
  // A customer is either a listed one (id) or a walk-in typed by hand (name); never both.
  const [customerId, setCustomerId] = useState(base ? base.customer.id ?? "" : search.get("customer") ?? "");
  const [walkIn, setWalkIn] = useState(base && !base.customer.id ? base.customer.name : "");
  const [orderedOn, setOrderedOn] = useState(base?.ordered_on ?? vnDate());
  const [due, setDue] = useState(order ? order.due_on ?? "" : source?.due_on && source.due_on >= vnDate() ? source.due_on : "");
  const [priority, setPriority] = useState<Priority>(base?.priority ?? 0);
  const [note, setNote] = useState(base?.note ?? "");
  const [lines, setLines] = useState<DraftLine[]>(() => {
    if (order?.lines.length) return order.lines.map(fromServer);
    const left = carried(source).map((line) => ({ ...fromServer(line), key: crypto.randomUUID(), id: undefined }));
    return left.length ? left : [blankLine()];
  });
  const [reason, setReason] = useState("");
  const [showErrors, setShowErrors] = useState(false);
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState(false);
  const [confirmEmpty, setConfirmEmpty] = useState(false);
  const [confirmReload, setConfirmReload] = useState(false);
  const reloadButton = <Button variant="secondary" className="ml-auto shrink-0" onClick={() => setConfirmReload(true)}>Tải lại phiếu</Button>;
  const [flash, setFlash] = useState<Record<string, number>>({});
  const linesBox = useRef<HTMLDivElement>(null);
  const [submitted, setSubmitted] = useState(false);
  const [viewing, setViewing] = useState<CuttingFile | null>(null);
  const closeViewing = useCallback(() => setViewing(null), []);
  const token = useRef(crypto.randomUUID());
  // Fixed at mount: the revise is checked against the content this form was edited from, never the polled order.
  const [baseVersion] = useState(order?.content_version ?? 0);
  const [inProgress] = useState(() => (order?.lines ?? []).some((line) => line.status !== "OPEN"));

  // Parsed drawings by upload key; only uploads still in the list count.
  const [drawings, setDrawings] = useState<Map<string, Drawing>>(new Map());
  // Shapes already taken from the drawings per material|thickness, so a later file only offers what it adds.
  // Carried-over lines count as taken, so the new drawing only suggests what it adds to them.
  const [applied, setApplied] = useState<Map<string, number>>(() => {
    const seed = new Map<string, number>();
    for (const line of order?.lines ?? carried(source)) {
      const key = suggestionKey({ material: line.material_name, thickness: line.thickness_mm, quantity: 0 });
      seed.set(key, (seed.get(key) ?? 0) + line.quantity);
    }
    return seed;
  });
  const onDrawing = useCallback((key: string, file: File) => {
    if (file.size > 10 * 1024 * 1024) return; // parsing runs on the main thread; suggestions are optional
    const kind = /\.dwg$/i.test(file.name) ? "dwg" : "dxf";
    const set = (drawing: Drawing) => setDrawings((prev) => new Map(prev).set(key, drawing));
    void suggestFromFile(file).then(async ({ ai, ...reading }) => {
      if (!ai) return set({ kind, ...reading });
      // The label reader was unsure: the AI looks at the drawing, and its reading replaces this one.
      set({ kind, ...reading, pending: true });
      const better = await ai();
      set(better ? { kind, ...better } : { kind, ...reading, warnings: [...reading.warnings, `${file.name}: AI không đọc được bản vẽ, gợi ý của bản vẽ này có thể sai, cần kiểm tra kỹ`] });
    });
  }, []);
  const files = useUploads(order?.files ?? [], onDrawing);
  const current = useMemo(() => files.uploads.flatMap((item) => drawings.get(item.key) ?? []), [drawings, files.uploads]);
  const reading = useMemo(() => combineDrawings(current.filter((drawing) => !drawing.pending)), [current]);
  const looking = current.some((drawing) => drawing.pending);
  const found = useMemo(() => reading.items
    .map((item) => ({ ...item, quantity: item.quantity - (applied.get(suggestionKey(item)) ?? 0) }))
    .filter((item) => item.quantity > 0), [reading, applied]);

  // Done lines are frozen; claimed ones stay editable (their holder keeps them) but cannot be removed.
  const locked = useMemo(() => new Map((order?.lines ?? []).filter((line) => line.status === "DONE").map((line) => [line.id, line])), [order]);
  const held = useMemo(() => new Map((order?.lines ?? []).filter((line) => line.status === "CLAIMED").map((line) => [line.id, line])), [order]);
  const effective = useMemo(() => lines.map((line) => (locked.has(line.key) ? fromServer(locked.get(line.key)!) : line)), [lines, locked]);
  const issues = useMemo(() => validateLines(effective), [effective]);
  const totalQty = effective.reduce((sum, line) => sum + (line.quantity || 0), 0);
  const fileIds = files.uploads.flatMap((item) => (item.remote ? [item.remote.id] : []));

  // Taking a shape from the drawing (added or skipped) removes it from the suggestions.
  const take = useCallback((items: Suggestion[]) => setApplied((prev) => {
    const next = new Map(prev);
    for (const item of items) next.set(suggestionKey(item), (next.get(suggestionKey(item)) ?? 0) + item.quantity);
    return next;
  }), []);
  const apply = (items: Suggestion[], all: boolean) => {
    const catalog = (materials.data ?? []).filter((material) => material.is_active);
    const next = lines.every(isBlank) ? [] : [...lines];
    const touched: string[] = [];
    for (const item of items) {
      const match = findMaterial(catalog, item.material);
      // Same material and thickness is one line: add the shapes instead of dropping them.
      const at = match ? next.findIndex((line) => line.materialId === match.id && parseDecimal(line.thickness) === item.thickness) : -1;
      if (at >= 0) next[at] = { ...next[at], quantity: (next[at].quantity || 0) + item.quantity };
      else next.push({ ...blankLine(), materialId: match?.id ?? "", hint: match ? undefined : item.material, thickness: String(item.thickness).replace(".", ","), quantity: item.quantity, note: item.note ?? "" });
      touched.push(next[at >= 0 ? at : next.length - 1].key);
    }
    if (!next.length) return;
    setLines(next);
    setFlash((prev) => { const out = { ...prev }; const stamp = Date.now(); touched.forEach((key, n) => { out[key] = stamp + n; }); return out; });
    take(items);
    if (all) requestAnimationFrame(() => linesBox.current?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "nearest" }));
  };

  const snapshot = JSON.stringify([customerId, walkIn, orderedOn, due, priority, note, lines.map((line) => [line.id, line.materialId, line.thickness, line.quantity, line.note]), fileIds, reason]);
  const initial = useRef(snapshot);
  const dirty = snapshot !== initial.current && !submitted;
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const save = useMutation({
    mutationFn: () => {
      const payload = { ordered_on: orderedOn, due_on: due || null, priority, note: note.trim() || null, lines: effective.map(toInput), file_ids: fileIds };
      const who = walkIn.trim() ? { customer_name: walkIn.trim() } : { customer_id: customerId };
      if (!order) return api<CuttingOrder>("/cutting/orders", { method: "POST", body: JSON.stringify({ ...payload, ...who, client_token: token.current } satisfies OrderCreate) });
      const body: OrderRevise = { ...payload, expected_version: baseVersion, reason: reason.trim() || null };
      const changed = "customer_name" in who ? order.customer.id !== null || who.customer_name !== order.customer.name : who.customer_id !== order.customer.id;
      if (!inProgress && changed) Object.assign(body, who);
      return api<CuttingOrder>(`/cutting/orders/${order.id}/revise`, { method: "POST", body: JSON.stringify(body) });
    },
    onSuccess: (saved) => { setSubmitted(true); queryClient.setQueryData(["cutting", "order", saved.id], saved); void queryClient.invalidateQueries({ queryKey: ["cutting"] }); navigate(`/cutting/orders/${saved.id}`); },
    onError: (failure) => {
      setError(errorText(failure));
      if (failure instanceof ApiError && failure.status === 409 && failure.code === "ORDER_CHANGED") setConflict(true);
    },
  });

  const submit = (skipConfirm = false) => {
    setShowErrors(true); setError(""); setConflict(false);
    if (!customerPicked || !orderedOn || hasIssues(issues) || files.uploading || files.failed) {
      setError(!customerPicked ? "Chọn khách hàng hoặc nhập tên khách lẻ." : !orderedOn ? "Chọn ngày đặt hàng." : files.failed ? "Có tệp tải lên lỗi — thử lại hoặc bỏ tệp đó." : "Còn mục chưa hợp lệ — xem chỗ báo đỏ.");
      return;
    }
    if (!skipConfirm && !fileIds.length) { setConfirmEmpty(true); return; }
    save.mutate();
  };
  const cancel = () => { if (!dirty || window.confirm("Bỏ các thay đổi chưa lưu?")) navigate(order ? `/cutting/orders/${order.id}` : "/cutting"); };

  const customerOptions = useMemo(() => {
    const list = (customers.data ?? []).map((item) => ({ value: item.id, label: item.name }));
    return order?.customer.id && !list.some((item) => item.value === order.customer.id) ? [{ value: order.customer.id, label: order.customer.name }, ...list] : list;
  }, [customers.data, order]);
  const walkInName = walkIn.trim();
  const customerName = walkInName || customerOptions.find((item) => item.value === customerId)?.label;
  // A customer id that is not among the loaded options (e.g. from ?customer=) counts as unselected.
  const customerPicked = Boolean(customerName);
  const walkInOption = walkInName ? { value: WALK_IN, label: walkInName, tag: "Khách lẻ" } : undefined;
  const verb = order ? "Lưu thay đổi" : "Đăng phiếu";
  const blocker = files.uploading ? "Đang tải tệp lên…" : "";
  const actions = (
    <>
      <Button className="min-h-12 flex-1" loading={save.isPending} disabled={Boolean(blocker)} onClick={() => submit()}>{blocker || verb}</Button>
      <Button variant="secondary" className="min-h-12" onClick={cancel}>Hủy</Button>
    </>
  );

  return (
    <div className="pb-28 min-[1100px]:pb-0">
      <button type="button" onClick={cancel} className="mb-4 inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-muted-foreground hover:text-accent"><ArrowLeft className="h-4 w-4" />Phiếu cắt</button>
      <h1 className="mb-6 text-2xl font-semibold leading-tight text-foreground">{order ? <>Sửa phiếu <span className="font-mono">{order.code}</span></> : source ? <>Tạo lại từ <span className="font-mono">{source.code}</span></> : "Tạo phiếu cắt"}</h1>
      <div className="grid gap-6 min-[1100px]:grid-cols-[minmax(0,1fr)_320px] min-[1100px]:items-start">
        <div className="space-y-5">
          {error && <div role="alert" className="flex gap-3 rounded-xl border border-danger-border bg-danger-bg p-4 text-sm font-medium text-danger-fg"><TriangleAlert className="h-5 w-5 shrink-0" />{error}{conflict && onReload && reloadButton}</div>}
          {order && onReload && order.content_version !== baseVersion && !conflict && <div role="alert" className="flex gap-3 rounded-xl border border-warning-border bg-warning-bg p-4 text-sm font-medium text-warning-fg"><TriangleAlert className="h-5 w-5 shrink-0" />Phiếu vừa được người khác sửa. Lưu bây giờ sẽ bị từ chối — bấm Tải lại phiếu để lấy bản mới (phần đang sửa sẽ mất).{reloadButton}</div>}
          <Section title="Thông tin phiếu" note={inProgress ? "Đã có người nhận việc. Muốn đổi khách hãy thu hồi phiếu và tạo phiếu mới." : undefined}>
            <div className="grid gap-5 sm:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-sm font-medium">Khách hàng</label>
                {inProgress && order
                  ? <p className="flex min-h-12 items-center gap-2 rounded-xl border border-border bg-muted/40 px-3.5 text-base font-semibold">{order.customer.name}{!order.customer.id && <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-semibold text-muted-foreground">Khách lẻ</span>}</p>
                  : <Combobox label="Khách hàng" options={customerOptions} value={walkInOption ? WALK_IN : customerId} current={walkInOption}
                      onChange={(value) => { setCustomerId(value); setWalkIn(""); }} onCreate={(text) => { setWalkIn(text); setCustomerId(""); }}
                      createLabel={(text) => `Dùng tên “${text}” (khách lẻ)`} placeholder="Tìm khách hàng hoặc nhập tên khách lẻ" invalid={showErrors && !customerPicked} />}
                {showErrors && !customerPicked && <p className="mt-1 text-xs font-medium text-danger-fg">Chọn khách hàng hoặc nhập tên khách lẻ</p>}
              </div>
              <div>
                <label className="mb-1.5 block text-sm font-medium" htmlFor="ordered-on">Ngày đặt hàng</label>
                <DateField id="ordered-on" value={orderedOn} onChange={setOrderedOn} invalid={showErrors && !orderedOn} />
                {showErrors && !orderedOn && <p className="mt-1 text-xs font-medium text-danger-fg">Chọn ngày đặt hàng</p>}
              </div>
              <div>
                <label className="mb-1.5 block text-sm font-medium" htmlFor="due-date">Hạn <span className="font-normal text-muted-foreground">(không bắt buộc)</span></label>
                <DateField id="due-date" value={due} onChange={setDue} clearable />
                <div className="mt-2 flex flex-wrap gap-2">
                  {([["Hôm nay", 0], ["Ngày mai", 1]] as const).map(([label, days]) => (
                    <button key={label} type="button" onClick={() => setDue(vnDate(days))} className="min-h-10 rounded-full border border-border px-3.5 text-sm font-semibold hover:border-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">{label}</button>
                  ))}
                  {due && <button type="button" onClick={() => setDue("")} className="min-h-10 rounded-full px-3.5 text-sm font-semibold text-muted-foreground hover:text-danger-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">Xóa hạn</button>}
                </div>
              </div>
              <div>
                <span id="priority-label" className="mb-1.5 block text-sm font-medium">Mức ưu tiên</span>
                <div role="radiogroup" aria-labelledby="priority-label" className="grid grid-cols-3 gap-1 rounded-xl border border-border bg-input p-1">
                  {PRIORITIES.map((item) => (
                    <button key={item.value} type="button" role="radio" aria-checked={priority === item.value} onClick={() => setPriority(item.value)}
                      className={cn("min-h-10 rounded-lg text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent", priority === item.value ? ["bg-accent-soft text-accent ring-accent/40", "bg-warning-bg text-warning-fg ring-warning-border", "bg-danger-bg text-danger-fg ring-danger-border"][item.value] + " ring-1 ring-inset" : "text-muted-foreground hover:bg-muted hover:text-foreground")}>{item.label}</button>
                  ))}
                </div>
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1.5 block text-sm font-medium" htmlFor="order-note">Ghi chú phiếu <span className="font-normal text-muted-foreground">(không bắt buộc)</span></label>
                <textarea id="order-note" rows={2} maxLength={2000} className="field resize-y py-2.5" value={note} onChange={(event) => setNote(event.target.value)} placeholder="Ví dụ: giao trước một nửa, khách tự đến lấy" />
              </div>
            </div>
          </Section>

          <Section title="Bản vẽ" note={inProgress ? "Đã có người nhận việc: thay bản vẽ thì thợ đang cắt sẽ thấy bản mới." : source ? `Đã chép các việc chưa cắt xong của ${source.code}; bản vẽ cũ không chép sang — tải bản vẽ mới lên.` : "Tệp DXF/DWG có ghi chú dạng “Inox 304 dày 2mm, SL:2” sẽ được tự đọc thành việc cắt."}>
            <UploadZone uploads={files.uploads} onAdd={files.add} onRemove={files.remove} onRetry={files.retry} onView={setViewing} />
            <div className="mt-3 empty:hidden">
              <Suggestions items={found} warnings={reading.warnings} looking={looking} materials={materials.data ?? []} canManage={canManage} onApply={apply} onSkip={take} onCreateMaterial={async (name) => { await createMaterial.mutateAsync(name); }} />
            </div>
          </Section>

          <div ref={linesBox} className="scroll-mt-24 scroll-mb-28">
            <Section title="Việc cắt" note="Mỗi việc là một loại vật liệu và độ dày; số lượng là số cái cần cắt. Hai việc cùng chất liệu, độ dày cần ghi chú khác nhau.">
              <LinesEditor lines={effective} onChange={setLines} materials={materials.data ?? []} issues={issues} locked={locked} held={held} showErrors={showErrors} flash={flash} />
            </Section>
          </div>

          {order && <Section title="Lý do sửa"><input className="field min-h-12" value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Không bắt buộc, ví dụ: khách sửa độ dày" maxLength={300} aria-label="Lý do sửa" /></Section>}
        </div>

        <aside className="card hidden p-5 min-[1100px]:sticky min-[1100px]:top-24 min-[1100px]:block">
          <h2 className="text-base font-semibold">Tóm tắt</h2>
          <dl className="mt-3 space-y-2.5 text-sm">
            {[["Khách", customerName ? (walkInName ? `${customerName} (khách lẻ)` : customerName) : "Chưa chọn"], ["Ngày đặt", orderedOn ? formatDay(orderedOn, true) : "—"], ["Hạn", due ? formatDay(due, true) : "—"], ["Ưu tiên", PRIORITIES[priority].label], ["Số tệp", String(fileIds.length)], ["Số việc", String(effective.length)], ["Tổng số lượng", String(totalQty)]].map(([term, value]) => (
              <div key={term} className="flex justify-between gap-4"><dt className="text-muted-foreground">{term}</dt><dd className={cn("min-w-0 break-words text-right font-semibold tabular-nums", term === "Khách" && !customerName && "text-muted-foreground")}>{value}</dd></div>
            ))}
          </dl>
          <div className="mt-5 flex gap-2">{actions}</div>
        </aside>
      </div>
      <div className="fixed inset-x-0 bottom-0 z-30 flex gap-2 border-t border-border bg-card p-3 min-[1100px]:hidden">{actions}</div>

      <Modal open={confirmEmpty} onClose={() => setConfirmEmpty(false)} title="Phiếu chưa có bản vẽ" description="Phiếu chưa có bản vẽ. Vẫn đăng?">
        <div className="flex justify-end gap-3"><Button variant="ghost" onClick={() => setConfirmEmpty(false)}>Quay lại</Button><Button onClick={() => { setConfirmEmpty(false); submit(true); }}>Vẫn đăng</Button></div>
      </Modal>
      <Modal open={confirmReload} onClose={() => setConfirmReload(false)} title="Tải lại phiếu" description="Phần bạn đang sửa sẽ mất và được thay bằng bản mới của phiếu.">
        <div className="flex justify-end gap-3"><Button variant="ghost" onClick={() => setConfirmReload(false)}>Quay lại</Button><Button onClick={() => { setConfirmReload(false); onReload?.(); }}>Tải lại</Button></div>
      </Modal>
      {viewing && <FileOverlay code={order?.code} file={viewing} onClose={closeViewing} />}
    </div>
  );
}

export function CuttingOrderFormPage() {
  const { id } = useParams();
  const from = useSearchParams()[0].get("from");
  const query = useOrder(id ?? from, Boolean(id));
  const [reload, setReload] = useState(0);
  // The closed notice only gates opening the form; a poll that closes the order mid-edit must not unmount it.
  const [opened, setOpened] = useState(false);
  if (query.data?.status === "OPEN" && !opened) setOpened(true);
  if (!id && !from) return <Form />;
  if (query.isLoading || (id && query.data && !query.isFetchedAfterMount)) return <div className="space-y-4"><div className="h-10 w-64 animate-pulse rounded-xl bg-muted" /><div className="h-64 animate-pulse rounded-xl bg-muted" /></div>;
  if (!query.data) return <EmptyState icon={TriangleAlert} title="Không tìm thấy phiếu cắt"><Link to="/cutting" className="font-semibold text-accent">Về danh sách</Link></EmptyState>;
  if (!id) return <Form key={query.data.id} source={query.data} />;
  if (query.data.status !== "OPEN" && !opened) return <EmptyState icon={TriangleAlert} title="Phiếu đã đóng nên không sửa được"><Link to={`/cutting/orders/${id}`} className="font-semibold text-accent">Xem phiếu</Link></EmptyState>;
  return <Form key={`${query.data.id}-${reload}`} order={query.data} onReload={() => void query.refetch().then(() => setReload((n) => n + 1))} />;
}
