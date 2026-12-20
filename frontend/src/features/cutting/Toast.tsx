import { AnimatePresence, motion } from "framer-motion";
import { CheckCircle2, TriangleAlert } from "lucide-react";
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";

type ToastItem = { id: number; text: string; tone: "ok" | "error"; action?: { label: string; run: () => void } };
type Push = (text: string, options?: { tone?: "ok" | "error"; action?: ToastItem["action"]; ms?: number }) => void;

const ToastContext = createContext<Push>(() => {});
export const useToast = () => useContext(ToastContext);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const next = useRef(0);
  const drop = useCallback((id: number) => setItems((list) => list.filter((item) => item.id !== id)), []);
  const push = useCallback<Push>((text, options = {}) => {
    const id = ++next.current;
    setItems((list) => [...list.slice(-2), { id, text, tone: options.tone ?? "ok", action: options.action }]);
    setTimeout(() => drop(id), options.ms ?? (options.action ? 8000 : 5000));
  }, [drop]);
  const value = useMemo(() => push, [push]);
  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 bottom-4 z-[80] flex flex-col items-center gap-2 px-4" aria-live="polite">
        <AnimatePresence>
          {items.map((item) => (
            <motion.div key={item.id} layout initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }}
              className="pointer-events-auto flex max-w-xl items-center gap-3 rounded-2xl bg-inverse px-4 py-3 text-sm font-medium text-inverse-fg shadow-2xl ring-1 ring-white/10">
              {item.tone === "ok" ? <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-400" /> : <TriangleAlert className="h-5 w-5 shrink-0 text-amber-400" />}
              <span>{item.text}</span>
              {item.action && (
                <button type="button" className="-my-1 min-h-10 shrink-0 rounded-lg px-3 font-semibold text-sky-300 hover:bg-white/10"
                  onClick={() => { item.action!.run(); drop(item.id); }}>{item.action.label}</button>
              )}
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </ToastContext.Provider>
  );
}
