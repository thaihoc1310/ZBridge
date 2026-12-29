export type Material = { id: string; name: string; is_active: boolean };
export type CustomerOption = { id: string; name: string };
export type FileKind = "dxf" | "dwg" | "pdf" | "image" | "other";
export type CuttingFile = { id: string; name: string; size_bytes: number; sha256: string; kind: FileKind; created_at: string };
export type Person = { id: string | null; name: string };
export type LineStatus = "OPEN" | "CLAIMED" | "DONE";
export type CuttingLine = {
  id: string; no: number; material_id: string; material_name: string; thickness_mm: number; quantity: number;
  note: string | null; status: LineStatus; claimed_by: Person | null; claimed_at: string | null;
  completed_at: string | null; completed_by: Person | null; recall_acknowledged_at: string | null; mine: boolean;
};
export type OrderStatus = "OPEN" | "DONE" | "RECALLED";
export type CuttingOrder = {
  id: string; number: number; code: string; status: OrderStatus; version: number; content_version: number;
  /** `id` is null for a walk-in customer typed by name ("khách lẻ"). */
  customer: { id: string | null; name: string };
  /** Vietnam calendar days, "YYYY-MM-DD". */
  ordered_on: string; due_on: string | null;
  priority: Priority; note: string | null;
  created_at: string; updated_at: string; completed_at: string | null; recalled_at: string | null;
  created_by: Person; recalled_by: Person | null; recall_reason: string | null;
  lines: CuttingLine[]; files: CuttingFile[];
  progress: { lines_total: number; lines_done: number; lines_claimed: number; lines_open: number; qty_total: number; qty_done: number };
};
export type CuttingEvent = { id: string; type: string; line_no: number | null; actor: Person; data: Record<string, unknown>; created_at: string };
export type ChangeNotice = { order_id: string; code: string; customer_name: string; events: CuttingEvent[]; lines: StopRequest["lines"] };
export type StopRequest = {
  order_id: string; code: string; customer_name: string; recall_reason: string | null; recalled_by: Person | null; recalled_at: string;
  lines: { id: string; no: number; material_name: string; thickness_mm: number; quantity: number }[];
};
export type OrderList = {
  items: CuttingOrder[]; total: number; page: number; page_size: number;
  tab_counts: { open: number; mine: number };
  facets: { materials: { id: string; name: string; count: number }[]; thicknesses: { value: number; count: number }[] };
};
export type Tab = "open" | "mine" | "done" | "recalled";
export type LineInput = { id?: string; material_id: string; thickness_mm: number; quantity: number; note?: string | null };
/** 0 thường, 1 ưu tiên, 2 gấp. */
export type Priority = 0 | 1 | 2;
export type Worker = { id: string; name: string; holding: number };
/** Send `customer_id` for a listed customer or `customer_name` for a walk-in, never both. */
export type OrderCreate = {
  client_token: string; customer_id?: string; customer_name?: string; ordered_on: string; due_on: string | null;
  priority: Priority; note: string | null; lines: LineInput[]; file_ids: string[];
};
/** Customer, ordered_on, due_on, priority and note only change when present. */
export type OrderRevise = {
  expected_version: number; customer_id?: string; customer_name?: string; ordered_on?: string; due_on?: string | null;
  priority?: Priority; note?: string | null; lines: LineInput[]; file_ids: string[]; reason?: string | null;
};
