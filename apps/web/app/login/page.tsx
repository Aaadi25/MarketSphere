"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { z } from "zod";
import { Sparkles } from "lucide-react";
import { useAuth } from "@/components/providers";
import { portalFor } from "@/components/header";
import { Button, Card, Field } from "@/components/ui";
import { ApiError } from "@/lib/api";

const Schema = z.object({ email: z.string().trim().email("Enter a valid email"), password: z.string().min(1, "Password is required") });
const DEMO = ["customer1", "customer2", "seller1", "seller2", "warehouse", "support", "admin"];

export default function Login() {
  const { login } = useAuth();
  const router = useRouter();
  const [form, setForm] = useState({ email: "", password: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const v = Schema.safeParse(form);
    if (!v.success) return setErrors(Object.fromEntries(v.error.issues.map((i) => [i.path[0], i.message])));
    setErrors({}); setBusy(true);
    try {
      const u = await login(v.data.email, v.data.password);
      const next = new URLSearchParams(location.search).get("next");
      router.push(next && next.startsWith("/") && !next.startsWith("//") ? next : portalFor(u.role) ?? "/");
    } catch (err) { setErrors({ form: (err as ApiError).message }); } finally { setBusy(false); }
  }
  return (
    <main className="grid min-h-screen place-items-center bg-gradient-to-br from-brand-900 via-brand-700 to-accent-500 p-4">
      <Card className="w-full max-w-md space-y-6 p-8">
        <div className="text-center">
          <span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-gradient-to-br from-brand-500 to-accent-500 text-white shadow-soft"><Sparkles className="h-6 w-6" aria-hidden /></span>
          <h1 className="mt-3 text-2xl font-extrabold">Welcome back</h1>
          <p className="text-sm text-slate-500">Sign in to MarketSphere</p>
        </div>
        <form onSubmit={submit} className="space-y-4" noValidate>
          <Field label="Email" error={errors.email}><input className="input" type="email" autoComplete="email" aria-invalid={!!errors.email} value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></Field>
          <Field label="Password" error={errors.password}><input className="input" type="password" autoComplete="current-password" aria-invalid={!!errors.password} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} /></Field>
          {errors.form && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700 dark:bg-rose-950/40 dark:text-rose-300">{errors.form}</p>}
          <Button type="submit" className="w-full" size="lg" loading={busy}>Sign in</Button>
        </form>
        <div className="rounded-xl bg-brand-50 p-3 text-xs dark:bg-ink-700/50">
          <p className="mb-2 font-semibold text-brand-700 dark:text-brand-200">Demo accounts (password <code>Demo@1234</code>)</p>
          <div className="flex flex-wrap gap-1.5">
            {DEMO.map((d) => <button key={d} type="button" onClick={() => setForm({ email: `${d}@marketsphere.test`, password: "Demo@1234" })} className="rounded-lg bg-white px-2 py-1 font-medium shadow-sm hover:bg-brand-100 dark:bg-ink-800">{d}</button>)}
          </div>
        </div>
      </Card>
    </main>
  );
}
