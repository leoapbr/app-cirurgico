import { DemoBanner } from "@/components/demo-banner";
import { requireContext } from "@/lib/auth/dal";
import { AppSidebar } from "./header";

// Área autenticada: sempre renderizada por requisição, nunca em cache compartilhado.
export default async function AppLayout({ children }: LayoutProps<"/">) {
  const ctx = await requireContext();
  return (
    <div className="flex min-h-dvh flex-col lg:flex-row">
      <AppSidebar ctx={ctx} />
      <div className="flex min-w-0 flex-1 flex-col">
        <DemoBanner />
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-8 lg:py-10">{children}</main>
      </div>
    </div>
  );
}
