import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check, Pencil, Plus, Trash2, X } from "lucide-react";
import { useState } from "react";
import { api } from "../../api/client";
import { Button } from "../../components/ui/Button";
import { Modal } from "../../components/ui/Modal";
import { errorText, useMaterials } from "./api";
import { MaterialDot } from "./components";
import type { Material } from "./types";

export function useCreateMaterial() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (name: string) => api<Material>("/cutting/materials", { method: "POST", body: JSON.stringify({ name }) }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["cutting", "materials"] }),
  });
}

export function MaterialsModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const materials = useMaterials();
  const queryClient = useQueryClient();
  const create = useCreateMaterial();
  const update = useMutation({
    mutationFn: ({ id, name }: { id: string; name: string }) => api<Material>(`/cutting/materials/${id}`, { method: "PATCH", body: JSON.stringify({ name }) }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["cutting", "materials"] }),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api<void>(`/cutting/materials/${id}`, { method: "DELETE" }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["cutting", "materials"] }),
  });
  const [name, setName] = useState("");
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const error = create.error ?? update.error ?? remove.error;

  return (
    <Modal open={open} onClose={onClose} title="Chất liệu" description="Danh mục dùng khi tạo phiếu cắt. Đổi tên hay xóa không ảnh hưởng phiếu đã tạo.">
      <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); if (name.trim()) create.mutate(name.trim(), { onSuccess: () => setName("") }); }}>
        <input className="field min-h-11" value={name} onChange={(event) => setName(event.target.value)} placeholder="Tên chất liệu mới, ví dụ Inox 304" maxLength={100} aria-label="Tên chất liệu mới" />
        <Button type="submit" loading={create.isPending} disabled={!name.trim()}><Plus className="h-4 w-4" />Thêm</Button>
      </form>
      {error && <p role="alert" className="mt-3 rounded-xl bg-danger-bg px-3 py-2 text-sm text-danger-fg">{errorText(error)}</p>}
      <ul className="mt-5 divide-y divide-border rounded-xl border border-border">
        {materials.data?.map((item) => (
          <li key={item.id} className="flex min-h-14 items-center gap-3 px-3">
            <MaterialDot name={item.name} />
            {editing?.id === item.id ? (
              <form className="flex flex-1 gap-2" onSubmit={(event) => { event.preventDefault(); update.mutate({ id: item.id, name: editing.name.trim() }, { onSuccess: () => setEditing(null) }); }}>
                <input autoFocus className="field min-h-10" value={editing.name} onChange={(event) => setEditing({ id: item.id, name: event.target.value })} aria-label="Tên chất liệu" />
                <Button type="submit" className="h-10 w-10 p-0" aria-label="Lưu tên"><Check className="h-4 w-4" /></Button>
                <Button type="button" variant="ghost" className="h-10 w-10 p-0" onClick={() => setEditing(null)} aria-label="Hủy"><X className="h-4 w-4" /></Button>
              </form>
            ) : deleting === item.id ? (
              <>
                <span className="min-w-0 flex-1 text-sm font-medium">Xóa “{item.name}”?</span>
                <Button variant="danger" className="min-h-10" loading={remove.isPending} onClick={() => remove.mutate(item.id, { onSuccess: () => setDeleting(null) })}>Xóa</Button>
                <Button variant="ghost" className="min-h-10" onClick={() => setDeleting(null)}>Hủy</Button>
              </>
            ) : (
              <>
                <span className="min-w-0 flex-1 truncate font-medium">{item.name}</span>
                <Button variant="ghost" className="h-11 w-11 p-0" aria-label={`Đổi tên ${item.name}`} onClick={() => setEditing({ id: item.id, name: item.name })}><Pencil className="h-4 w-4" /></Button>
                <Button variant="ghost" className="h-11 w-11 p-0 hover:text-danger-fg" aria-label={`Xóa ${item.name}`} onClick={() => { remove.reset(); setDeleting(item.id); }}><Trash2 className="h-4 w-4" /></Button>
              </>
            )}
          </li>
        ))}
        {materials.data?.length === 0 && <li className="px-3 py-6 text-center text-sm text-muted-foreground">Chưa có chất liệu nào.</li>}
      </ul>
    </Modal>
  );
}
