import Link from "next/link";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ActionForm } from "@/components/action-form";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireOrg } from "@/lib/auth/dal";
import { canManageProfessionals } from "@/lib/auth/permissions";
import type { Specialty } from "@/lib/professionals";
import { createClient } from "@/lib/supabase/server";
import { createProfessional } from "../actions";
import { ProfessionalFields } from "../professional-fields";

export const metadata: Metadata = { title: "Cadastrar profissional" };

export default async function NovoProfissionalPage() {
  const ctx = await requireOrg("/profissionais/novo");
  const supabase = await createClient();
  if (!(await canManageProfessionals(ctx, supabase))) redirect("/profissionais");
  const { data } = await supabase.from("specialties").select("id, name, kind").eq("active", true).order("name");

  return (
    <div className="mx-auto grid max-w-3xl gap-4">
      <Link href="/profissionais" className="text-sm text-muted-foreground hover:underline">← Profissionais</Link>
      <Card>
        <CardHeader>
          <CardTitle>Cadastrar profissional</CardTitle>
          <CardDescription>
            O cadastro fica no diretório de {ctx.activeOrg.organization.name}. Depois de salvar, você pode convidar a pessoa a
            vincular a própria conta. Use somente dados fictícios neste ambiente.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ActionForm action={createProfessional} submitLabel="Salvar profissional" pendingLabel="Salvando…">
            <ProfessionalFields specialties={(data as Specialty[] | null) ?? []} />
          </ActionForm>
        </CardContent>
      </Card>
    </div>
  );
}
