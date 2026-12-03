import { DemoBanner } from "@/components/demo-banner";
import { requireContext } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import { AppSidebar } from "./header";

// Área autenticada: sempre renderizada por requisição, nunca em cache compartilhado.
export default async function AppLayout({ children }: LayoutProps<"/">) {
  const ctx = await requireContext();
  const supabase = await createClient();
  const { count } = await supabase
    .from("notifications")
    .select("id", { count: "exact", head: true })
    .eq("recipient_user_id", ctx.userId)
    .eq("channel", "interno")
    .is("read_at", null);
  return (
    <div className="flex min-h-dvh flex-col lg:flex-row">
      <AppSidebar ctx={ctx} unread={count ?? 0} />
      <div className="flex min-w-0 flex-1 flex-col">
        <DemoBanner />
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-8 lg:py-10">{children}</main>
      </div>
    </div>
  );
}
