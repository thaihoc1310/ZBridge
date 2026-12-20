import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, TriangleAlert } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { api, ApiError } from "../api/client";
import { Button } from "../components/ui/Button";
import { Modal } from "../components/ui/Modal";
import { cn } from "../lib/cn";
import { fromDatetimeLocalValue, toDatetimeLocalValue } from "../lib/format";
import { PERMISSIONS } from "../lib/permissions";
import { usePermissions } from "../lib/session";
import { errorText, useCustomerOptions, useMaterials, useOrder } from "../features/cutting/api";
import { combineDrawings, type Drawing, type Suggestion } from "../features/cutting/cad/dxfText";
import { suggestFromFile } from "../features/cutting/cad/parse";
import { EmptyState } from "../features/cutting/components";
import { blankLine, fromServer, hasIssues, isBlank, toInput, validateLines, type DraftLine } from "../features/cutting/form/draft";
import { Combobox } from "../features/cutting/form/Combobox";
import { LinesEditor } from "../features/cutting/form/LinesEditor";
import { findMaterial, Suggestions, suggestionKey } from "../features/cutting/form/Suggestions";
import { UploadZone, useUploads } from "../features/cutting/form/uploads";
import { vnDayAt, parseDecimal } from "../features/cutting/format";
import { FileOverlay } from "../features/cutting/FilesPanel";
import { useCreateMaterial } from "../features/cutting/MaterialsModal";
import type { CuttingFile, CuttingOrder, OrderCreate, OrderRevise } from "../features/cutting/types";

function Section({ title, children, note }: { title: string; children: React.ReactNode; note?: string }) {
  return (
    <section className="card p-5">
      <h2 className="text-lg font-semibold">{title}</h2>
      {note && <p className="mt-1 text-sm text-muted-foreground">{note}</p>}
      <div className="mt-4">{children}</div>
    </section>
  );
}

// Re-creating a recalled order carries over only what was not cut yet.
const carried = (source?: CuttingOrder) => (source?.lines ?? []).filter((line) => line.status !== "DONE");

function Form({ order, source, onReload }: { order?: CuttingOrder; source?: CuttingOrder; onReload?: () => void }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { can } = usePermissions();
  const [search] = useSearchParams();
  const customers = useCustomerOptions();
  const materials = useMaterials(true); // includes deactivated ones: saved lines and suggestions may refer to them
  const createMaterial = useCreateMaterial();
  const canManage = can(PERMISSIONS.cuttingMaterialManage);

  const [customerId, setCustomerId] = useState(order?.customer.id ?? source?.customer.id ?? search.get("customer") ?? "");
  const [due, setDue] = useState(toDatetimeLocalValue(order?.due_at ?? (source?.due_at && new Date(source.due_at) > new Date() ? source.due_at : null)));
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
  const [autoNote, setAutoNote] = useState("");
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
    void suggestFromFile(file).then((items) => setDrawings((prev) => new Map(prev).set(key, { kind: /\.dwg$/i.test(file.name) ? "dwg" : "dxf", items })));
  }, []);
  const files = useUploads(order?.files ?? [], onDrawing);
  const found = useMemo(() => combineDrawings(files.uploads.flatMap((item) => drawings.get(item.key) ?? []))
    .map((item) => ({ ...item, quantity: item.quantity - (applied.get(suggestionKey(item)) ?? 0) }))
    .filter((item) => item.quantity > 0), [drawings, applied, files.uploads]);

  // Done lines are frozen; claimed ones stay editable (their holder keeps them) but cannot be removed.
  const locked = useMemo(() => new Map((order?.lines ?? []).filter((line) => line.status === "DONE").map((line) => [line.id, line])), [order]);
  const held = useMemo(() => new Map((order?.lines ?? []).filter((line) => line.status === "CLAIMED").map((line) => [line.id, line])), [order]);
  const effective = useMemo(() => lines.map((line) => (locked.has(line.key) ? fromServer(locked.get(line.key)!) : line)), [lines, locked]);
  const issues = useMemo(() => validateLines(effective), [effective]);
  const totalQty = effective.reduce((sum, line) => sum + (line.quantity || 0), 0);
  const fileIds = files.uploads.flatMap((item) => (item.remote ? [item.remote.id] : []));

  const apply = useCallback((items: Suggestion[]) => {
    const all = materials.data ?? [];
    setLines((current) => {
      const next = current.every(isBlank) ? [] : [...current];
      for (const item of items) {
        const hit = findMaterial(all, item.material);
        const match = hit?.is_active ? hit : undefined;
        // Same material and thickness is one line: add the shapes instead of dropping them.
        const at = match ? next.findIndex((line) => line.materialId === match.id && parseDecimal(line.thickness) === item.thickness) : -1;
        if (at >= 0) next[at] = { ...next[at], quantity: (next[at].quantity || 0) + item.quantity };
        else next.push({ ...blankLine(), materialId: match?.id ?? "", hint: match ? undefined : item.material, thickness: String(item.thickness).replace(".", ","), quantity: item.quantity });
      }
      return next.length ? next : current;
    });
    setApplied((prev) => {
      const next = new Map(prev);
      for (const item of items) next.set(suggestionKey(item), (next.get(suggestionKey(item)) ?? 0) + item.quantity);
      return next;
    });
  }, [materials.data]);

  // A fresh form starts from the drawing: fill the empty line list as soon as annotations are found.
  useEffect(() => {
    if (found.length && !order && lines.every(isBlank) && materials.data) { setAutoNote(`Đã tự thêm ${found.length} việc từ bản vẽ — kiểm tra lại trước khi đăng.`); apply(found); }
  }, [found, lines, order, materials.data, apply]);

  const snapshot = JSON.stringify([customerId, due, lines.map((line) => [line.id, line.materialId, line.thickness, line.quantity, line.note]), fileIds, reason]);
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
      const payload = { due_at: fromDatetimeLocalValue(due), lines: effective.map(toInput), file_ids: fileIds };
      if (!order) return api<CuttingOrder>("/cutting/orders", { method: "POST", body: JSON.stringify({ ...payload, client_token: token.current, customer_id: customerId } satisfies OrderCreate) });
      const body: OrderRevise = { ...payload, expected_version: baseVersion, reason: reason.trim() || null };
      if (customerId !== order.customer.id) body.customer_id = customerId;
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
    if (!customerPicked || hasIssues(issues) || files.uploading || files.failed) {
      setError(!customerPicked ? "Chọn khách hàng trước khi đăng." : files.failed ? "Có tệp tải lên lỗi — thử lại hoặc bỏ tệp đó." : "Còn mục chưa hợp lệ — xem chỗ báo đỏ.");
      return;
    }
    if (!skipConfirm && !fileIds.length) { setConfirmEmpty(true); return; }
    save.mutate();
  };
  const cancel = () => { if (!dirty || window.confirm("Bỏ các thay đổi chưa lưu?")) navigate(order ? `/cutting/orders/${order.id}` : "/cutting"); };

  const customerOptions = useMemo(() => {
    const list = (customers.data ?? []).map((item) => ({ value: item.id, label: item.name }));
    return order && !list.some((item) => item.value === order.customer.id) ? [{ value: order.customer.id, label: order.customer.name }, ...list] : list;
  }, [customers.data, order]);
  const customerName = customerOptions.find((item) => item.value === customerId)?.label;
  // A customer id that is not among the loaded options (e.g. from ?customer=) counts as unselected.
  const customerPicked = customers.data && !customerName ? "" : customerId;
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
          <Section title="Khách hàng và hạn" note={inProgress ? "Đã có người nhận việc. Muốn đổi khách hãy thu hồi phiếu và tạo phiếu mới." : undefined}>
            <div className="grid gap-5 sm:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-sm font-medium">Khách hàng</label>
                {inProgress && order
                  ? <p className="flex min-h-12 items-center rounded-xl border border-border bg-muted/40 px-3.5 text-base font-semibold">{order.customer.name}</p>
                  : <Combobox label="Khách hàng" options={customerOptions} value={customerId} onChange={setCustomerId} placeholder="Tìm khách hàng" invalid={showErrors && !customerPicked} />}
                {showErrors && !customerPicked && <p className="mt-1 text-xs font-medium text-danger-fg">Chọn khách hàng</p>}
              </div>
              <div>
                <label className="mb-1.5 block text-sm font-medium" htmlFor="due-date">Hạn hoàn thành (giờ Việt Nam)</label>
                <div className="flex gap-2">
                  <input id="due-date" type="date" className="field min-h-12" value={due.slice(0, 10)} onChange={(event) => setDue(event.target.value ? `${event.target.value}T${due.slice(11) || "17:00"}` : "")} />
                  <input type="time" aria-label="Giờ hạn" className="field min-h-12 w-32" value={due.slice(11)} disabled={!due} onChange={(event) => setDue(`${due.slice(0, 10)}T${event.target.value || "17:00"}`)} />
                </div>
                <div className="mt-2 flex flex-wrap gap-2">
                  {[["Hôm nay 17:00", 0], ["Ngày mai 17:00", 1]].filter(([, days]) => days || new Date(Date.now() + 7 * 3_600_000).getUTCHours() < 17).map(([label, days]) => (
                    <button key={label} type="button" onClick={() => setDue(toDatetimeLocalValue(vnDayAt(Number(days), 17)))} className="min-h-10 rounded-full border border-border px-3.5 text-sm font-semibold hover:border-accent/40">{label}</button>
                  ))}
                  {due && <button type="button" onClick={() => setDue("")} className="min-h-10 rounded-full px-3.5 text-sm font-semibold text-muted-foreground hover:text-danger-fg">Xóa hạn</button>}
                </div>
              </div>
            </div>
          </Section>

          <Section title="Bản vẽ" note={inProgress ? "Đã có người nhận việc: thay bản vẽ thì thợ đang cắt sẽ thấy bản mới." : source ? `Đã chép các việc chưa cắt xong của ${source.code}; bản vẽ cũ không chép sang — tải bản vẽ mới lên.` : "Tệp DXF/DWG có ghi chú dạng “Inox 304 dày 2mm, SL:2” sẽ được tự đọc thành việc cắt."}>
            <UploadZone uploads={files.uploads} onAdd={files.add} onRemove={files.remove} onRetry={files.retry} onView={setViewing} />
            {autoNote && <p className="mt-3 text-sm text-muted-foreground">{autoNote}</p>}
            <div className="mt-3">
              <Suggestions items={found} materials={materials.data ?? []} canManage={canManage} onApply={apply} onCreateMaterial={async (name) => { await createMaterial.mutateAsync(name); }} />
            </div>
          </Section>

          <Section title="Việc cắt" note="Mỗi việc là một loại vật liệu và độ dày; số hình là số hình cần cắt. Hai việc cùng chất liệu, độ dày cần ghi chú khác nhau.">
            <LinesEditor lines={effective} onChange={setLines} materials={materials.data ?? []} issues={issues} locked={locked} held={held} showErrors={showErrors} />
          </Section>

          {order && <Section title="Lý do sửa"><input className="field min-h-12" value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Không bắt buộc, ví dụ: khách sửa độ dày" maxLength={300} aria-label="Lý do sửa" /></Section>}
        </div>

        <aside className="card hidden p-5 min-[1100px]:sticky min-[1100px]:top-24 min-[1100px]:block">
          <h2 className="text-lg font-semibold">Tóm tắt</h2>
          <dl className="mt-3 space-y-2.5 text-sm">
            {[["Khách", customerName ?? "Chưa chọn"], ["Hạn", due ? fmtDue(due) : "Không hạn"], ["Số tệp", String(fileIds.length)], ["Số việc", String(effective.length)], ["Tổng số hình", String(totalQty)]].map(([term, value]) => (
              <div key={term} className="flex justify-between gap-4"><dt className="text-muted-foreground">{term}</dt><dd className={cn("text-right font-semibold tabular-nums", term === "Khách" && !customerName && "text-muted-foreground")}>{value}</dd></div>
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

const fmtDue = (value: string) => `${value.slice(8, 10)}/${value.slice(5, 7)} · ${value.slice(11)}`;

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
