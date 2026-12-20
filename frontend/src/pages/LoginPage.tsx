import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ShieldCheck, Zap } from "lucide-react";
import { type FormEvent, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { api, ApiError } from "../api/client";
import type { User } from "../api/types";
import { ThemeToggle } from "../components/ThemeToggle";
import { Button } from "../components/ui/Button";

export function LoginPage() {
  const [email, setEmail] = useState("admin@example.com");
  const [password, setPassword] = useState("");
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const login = useMutation({
    mutationFn: () => api<User>("/auth/login", { method: "POST", body: JSON.stringify({ email, password }) }),
    onSuccess: (user) => {
      queryClient.setQueryData(["me"], user);
      const from = (location.state as { from?: { pathname?: string } } | null)?.from?.pathname ?? "/";
      navigate(from, { replace: true });
    },
  });
  const submit = (event: FormEvent) => { event.preventDefault(); login.mutate(); };

  return (
    <main className="relative flex min-h-screen items-center justify-center bg-background p-4 sm:p-6">
      <div className="absolute right-4 top-4 sm:right-8 sm:top-8"><ThemeToggle /></div>
      <div className="card w-full max-w-md p-6 sm:p-8">
        <div className="flex items-center gap-3"><span className="flex h-10 w-10 items-center justify-center rounded-lg bg-accent"><Zap className="h-5 w-5 fill-white text-white" /></span><span className="text-xl font-semibold">ZBridge</span></div>
        <h1 className="mt-6 text-2xl font-semibold">Đăng nhập</h1>
        <p className="mt-1 text-sm text-muted-foreground">Đăng nhập để tiếp tục quản lý Zalo Bot.</p>
        <form onSubmit={submit} className="mt-6 space-y-4">
          <label className="block"><span className="mb-1.5 block text-sm font-medium">Email</span><input className="field" type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} required /></label>
          <label className="block"><span className="mb-1.5 block text-sm font-medium">Mật khẩu</span><input className="field" type="password" autoComplete="current-password" placeholder="Tối thiểu 8 ký tự" value={password} onChange={(event) => setPassword(event.target.value)} required minLength={8} /></label>
          {login.isError && <div className="rounded-lg border border-danger-border bg-danger-bg px-4 py-3 text-sm text-danger-fg" role="alert">{login.error instanceof ApiError ? login.error.message : "Không thể đăng nhập."}</div>}
          <Button type="submit" loading={login.isPending} className="h-11 w-full text-base">Đăng nhập</Button>
        </form>
        <div className="mt-6 flex items-center justify-center gap-2 text-xs text-muted-foreground"><ShieldCheck className="h-4 w-4 text-success-fg" />Phiên đăng nhập được bảo vệ bằng HTTP-only cookie</div>
      </div>
    </main>
  );
}
