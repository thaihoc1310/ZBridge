import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, API_URL, ApiError, queryString } from "../../api/client";
import { useToast } from "./Toast";
import type { ChangeNotice, CuttingEvent, CuttingFile, CuttingOrder, CustomerOption, Material, OrderList, StopRequest, Worker } from "./types";

const POLL = { refetchInterval: 10_000, refetchOnWindowFocus: true } as const;

export type ListParams = Record<string, string | number | string[] | undefined | null>;

export const useOrders = (params: ListParams) =>
  useQuery({ queryKey: ["cutting", "orders", params], queryFn: () => api<OrderList>(`/cutting/orders${queryString(params)}`), placeholderData: (previous) => previous, ...POLL });

/** `fresh`: refetch on mount even when cached, so an edit form never starts from a stale order. */
export const useOrder = (id: string | null, fresh = false) =>
  useQuery({ queryKey: ["cutting", "order", id], queryFn: () => api<CuttingOrder>(`/cutting/orders/${id}`), enabled: Boolean(id), ...POLL, ...(fresh && { refetchOnMount: "always" as const }) });

export const useStopRequests = (enabled: boolean) =>
  useQuery({ queryKey: ["cutting", "stop-requests"], queryFn: () => api<StopRequest[]>("/cutting/stop-requests"), enabled, ...POLL });

export const useChangeNotices = (enabled: boolean) =>
  useQuery({ queryKey: ["cutting", "change-notices"], queryFn: () => api<ChangeNotice[]>("/cutting/change-notices"), enabled, ...POLL });

export const useEvents = (id: string, enabled: boolean) =>
  useQuery({ queryKey: ["cutting", "events", id], queryFn: () => api<CuttingEvent[]>(`/cutting/orders/${id}/events`), enabled, ...POLL });

export const useMaterials = (includeInactive = false) =>
  useQuery({ queryKey: ["cutting", "materials", includeInactive], queryFn: () => api<Material[]>(`/cutting/materials${queryString({ include_inactive: includeInactive ? "true" : undefined })}`), staleTime: 60_000 });

/** Cutter accounts an engineer can hand a việc to (needs cutting:write). */
export const useWorkers = (enabled: boolean) =>
  useQuery({ queryKey: ["cutting", "workers"], queryFn: () => api<Worker[]>("/cutting/workers"), enabled, staleTime: 30_000 });

export const useCustomerOptions = () =>
  useQuery({ queryKey: ["cutting", "customers"], queryFn: () => api<CustomerOption[]>("/cutting/customers"), staleTime: 60_000 });

/** Only "no response" and 5xx mean the server is unreachable; a 4xx is the server answering. */
export const isOffline = (error: unknown) => !!error && (!(error instanceof ApiError) || error.status >= 500);

export const errorText = (error: unknown) => (error instanceof ApiError ? error.message : "Có lỗi xảy ra. Hãy thử lại.");

/** Line/order actions: refresh the detail from the response, show server text on 409 and refetch. */
export function useOrderAction(orderId: string) {
  const queryClient = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: ({ path, body }: { path: string; body?: unknown }) =>
      api<CuttingOrder | undefined>(`/cutting/orders/${orderId}/${path}`, { method: "POST", body: body === undefined ? undefined : JSON.stringify(body) }),
    onSuccess: async (order) => {
      // An in-flight poll started before this action would overwrite the fresher response.
      await Promise.all([queryClient.cancelQueries({ queryKey: ["cutting", "order", orderId] }), queryClient.cancelQueries({ queryKey: ["cutting", "orders"] })]);
      if (order) queryClient.setQueryData(["cutting", "order", orderId], order);
      void queryClient.invalidateQueries({ queryKey: ["cutting", "orders"] });
      void queryClient.invalidateQueries({ queryKey: ["cutting", "stop-requests"] });
      void queryClient.invalidateQueries({ queryKey: ["cutting", "change-notices"] });
      void queryClient.invalidateQueries({ queryKey: ["cutting", "events", orderId] });
    },
    onError: (error) => {
      toast(errorText(error), { tone: "error" });
      void queryClient.invalidateQueries({ queryKey: ["cutting"] });
    },
  });
}

/** XHR (not fetch) so each file reports upload progress. */
export function uploadCuttingFile(file: File, onProgress: (ratio: number) => void): { promise: Promise<CuttingFile>; abort: () => void } {
  const xhr = new XMLHttpRequest();
  const promise = new Promise<CuttingFile>((resolve, reject) => {
    xhr.open("POST", `${API_URL}/cutting/files?name=${encodeURIComponent(file.name)}`);
    xhr.withCredentials = true;
    xhr.upload.onprogress = (event) => event.lengthComputable && onProgress(event.loaded / event.total);
    xhr.onerror = () => reject(new ApiError("NETWORK", "Mất kết nối khi tải tệp lên.", 0));
    xhr.onabort = () => reject(new ApiError("ABORTED", "Đã hủy tải lên.", 0));
    xhr.onload = () => {
      let payload: { error?: { code?: string; message?: string } } & Partial<CuttingFile> = {};
      try { payload = JSON.parse(xhr.responseText); } catch { /* non-JSON error page */ }
      if (xhr.status >= 200 && xhr.status < 300) resolve(payload as CuttingFile);
      else reject(new ApiError(payload.error?.code ?? "UPLOAD_FAILED", payload.error?.message ?? "Không tải được tệp lên.", xhr.status));
    };
    xhr.send(file);
  });
  return { promise, abort: () => xhr.abort() };
}

export async function fetchFileBlob(id: string, type?: string, signal?: AbortSignal) {
  const response = await fetch(`${API_URL}/cutting/files/${id}/content`, { credentials: "include", signal });
  if (!response.ok) throw new Error(String(response.status));
  const blob = await response.blob();
  return type ? new Blob([blob], { type }) : blob;
}

export const downloadUrl = (id: string) => `${API_URL}/cutting/files/${id}/content`;
