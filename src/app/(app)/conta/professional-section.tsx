import { ActionForm } from "@/components/action-form";
import { Field } from "@/components/field";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { TEAM_ROLE_LABEL, type CouncilType, type Specialty, type TeamRole } from "@/lib/professionals";
import { createClient } from "@/lib/supabase/server";
import { formatDateTime } from "@/lib/utils";
import { CouncilFields, SpecialtyChecklist } from "../profissionais/professional-fields";
import {
  acceptMyProfessionalInvitation,
  declineMyProfessionalInvitation,
  unlinkMyProfessional,
  updateMyProfessionalProfile,
} from "./actions";

type Link = {
  professional_id: string;
  organization_id: string;
  organization_name: string;
  full_name: string;
  phone: string | null;
  council_type: CouncilType | null;
  council_number: string | null;
  council_state: string | null;
  default_role: TeamRole;
  active: boolean;
  linked_at: string;
  specialty_ids: string[];
};
type PendingInvite = { id: string; organization_name: string; expires_at: string };

/** "Meu perfil profissional": um perfil só, válido em todas as organizações em que a pessoa está no diretório. */
export async function ProfessionalSection({ justLinked }: { justLinked: boolean }) {
  const supabase = await createClient();
  const [{ data: links }, { data: pending }, { data: catalog }] = await Promise.all([
    supabase.rpc("my_professional_links"),
    supabase.rpc("my_professional_invitations"),
    supabase.from("specialties").select("id, name, kind").eq("active", true).order("name"),
  ]);
  const rows = (links as Link[] | null) ?? [];
  const invites = (pending as PendingInvite[] | null) ?? [];
  if (rows.length === 0 && invites.length === 0) return null;

  // Todos os cadastros vinculados têm os mesmos dados profissionais; qualquer um serve de referência.
  const current = rows[0];
  const specialties = (catalog as Specialty[] | null) ?? [];

  return (
    <Card className="lg:col-span-2" id="perfil-profissional">
      <CardHeader>
        <CardTitle>Meu perfil profissional</CardTitle>
        <CardDescription>
          Nome, registro no conselho e especialidades são seus e valem em todas as organizações em que você está no diretório
          de profissionais. Nenhuma organização vê as outras.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-6">
        {justLinked && <Alert variant="success">Conta vinculada ao cadastro de profissional.</Alert>}

        {invites.length > 0 && (
          <section className="grid gap-2" aria-labelledby="convites-prof">
            <h3 id="convites-prof" className="text-sm font-medium">Convites para vincular sua conta</h3>
            <ul className="divide-y rounded-md border">
              {invites.map((i) => (
                <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                  <div>
                    <p className="text-sm font-medium">{i.organization_name}</p>
                    <p className="text-xs text-muted-foreground">Vence {formatDateTime(i.expires_at)}</p>
                  </div>
                  <div className="flex gap-2">
                    <ActionForm action={acceptMyProfessionalInvitation} submitLabel="Vincular" size="sm" inline>
                      <input type="hidden" name="invitation_id" value={i.id} />
                    </ActionForm>
                    <ActionForm action={declineMyProfessionalInvitation} submitLabel="Recusar" size="sm" variant="ghost" inline>
                      <input type="hidden" name="invitation_id" value={i.id} />
                    </ActionForm>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )}

        {current && (
          <>
            <ActionForm action={updateMyProfessionalProfile} submitLabel="Salvar dados profissionais" pendingLabel="Salvando…">
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Nome profissional" htmlFor="prof-full_name">
                  <Input id="prof-full_name" name="full_name" defaultValue={current.full_name} required maxLength={120} />
                </Field>
                <Field label="Telefone profissional" htmlFor="prof-phone" hint="Use um número fictício neste ambiente.">
                  <Input id="prof-phone" name="phone" defaultValue={current.phone ?? ""} inputMode="tel" maxLength={20} />
                </Field>
              </div>
              <CouncilFields value={current} />
              <SpecialtyChecklist specialties={specialties} selected={new Set(current.specialty_ids)} />
            </ActionForm>

            <section className="grid gap-2" aria-labelledby="orgs-prof">
              <h3 id="orgs-prof" className="text-sm font-medium">Organizações em que estou no diretório</h3>
              <ul className="divide-y rounded-md border">
                {rows.map((r) => (
                  <li key={r.professional_id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                    <div>
                      <p className="text-sm font-medium">{r.organization_name}</p>
                      <p className="text-xs text-muted-foreground">
                        {TEAM_ROLE_LABEL[r.default_role]} · vinculado em {formatDateTime(r.linked_at)}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {!r.active && <Badge variant="warning">Inativo nesta organização</Badge>}
                      <ActionForm action={unlinkMyProfessional} submitLabel="Desvincular" size="sm" variant="ghost" inline>
                        <input type="hidden" name="professional_id" value={r.professional_id} />
                      </ActionForm>
                    </div>
                  </li>
                ))}
              </ul>
              <p className="text-xs text-muted-foreground">
                Desvincular não apaga o cadastro da organização; ele só deixa de estar ligado à sua conta.
              </p>
            </section>
          </>
        )}
      </CardContent>
    </Card>
  );
}
