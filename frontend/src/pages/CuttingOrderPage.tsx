import { ArrowLeft } from "lucide-react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { PERMISSIONS } from "../lib/permissions";
import { usePermissions } from "../lib/session";
import { isOffline, useOrder, useStopRequests } from "../features/cutting/api";
import { NowProvider } from "../features/cutting/components";
import { OrderDetail } from "../features/cutting/OrderDetail";
import { ChangeBanners, StopBanners } from "../features/cutting/StopBanners";
import { ToastProvider } from "../features/cutting/Toast";
import type { CuttingOrder } from "../features/cutting/types";

function Page() {
  const { id = "" } = useParams();
  const [params] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const state = location.state as { seed?: CuttingOrder; fromList?: boolean } | null;
  const order = useOrder(id);
  const stops = useStopRequests(usePermissions().can(PERMISSIONS.cuttingWork));
  // Back to the list keeps its tab, filter and page when we came from it.
  const back = () => (state?.fromList ? navigate(-1) : navigate("/cutting"));
  return (
    <div>
      <StopBanners requests={stops.data ?? []} />
      <ChangeBanners />
      <Link to="/cutting" onClick={(event) => { if (state?.fromList) { event.preventDefault(); back(); } }}
        className="mb-5 inline-flex items-center gap-2 text-sm font-medium text-muted-foreground transition hover:text-accent">
        <ArrowLeft className="h-4 w-4" />Phiếu cắt
      </Link>
      <OrderDetail id={id} seed={state?.seed?.id === id ? state.seed : undefined} material={params.get("material") ?? ""} thickness={params.get("thickness") ?? ""}
        offline={order.isError && isOffline(order.error)} onBack={back} />
    </div>
  );
}

export function CuttingOrderPage() {
  return <ToastProvider><NowProvider><Page /></NowProvider></ToastProvider>;
}
