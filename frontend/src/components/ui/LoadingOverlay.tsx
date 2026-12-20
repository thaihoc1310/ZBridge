import { AnimatePresence, motion } from "framer-motion";
import { LoaderCircle } from "lucide-react";

export function LoadingOverlay({ show, label = "Đang xử lý..." }: { show: boolean; label?: string }) {
  return (
    <AnimatePresence>
      {show && (
        <motion.div className="fixed inset-0 z-[70] flex flex-col items-center justify-center bg-slate-950/60 text-white" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
          <LoaderCircle className="mb-4 h-8 w-8 animate-spin text-white" />
          <p className="font-medium">{label}</p>
          <p className="mt-1 text-sm text-white/70">Vui lòng không đóng trang</p>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
