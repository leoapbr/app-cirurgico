import Link from "next/link";
import { Bot, Circle, CircleCheck, CircleMinus, Settings2 } from "lucide-react";
import { ActionForm } from "@/components/action-form";
import { Field } from "@/components/field";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Select } from "@/components/ui/input";
import {
  CHECKLIST_STATUS_BADGE,
  CHECKLIST_STATUS_LABEL,
  CHECK_KIND_HINT,
  ITEM_STATUS_LABEL,
  RESPONSIBLE_ROLE_LABEL,
  checklistProgress,
  daysToDue,
  dueLabel,
  type ChecklistItem,
  type ChecklistStatus,
} from "@/lib/checklist";
import { formatDate } from "@/lib/patients";
import { formatDateTimeSP, isOpen, todaySP } from "@/lib/surgeries";
import { cn } from "@/lib/utils";
import { addChecklistItem, createChecklist, editChecklistItem, setChecklistItemStatus } from "./checklist-actions";
import type { ChecklistBundle, SurgeryBundle } from "./data";

export function ChecklistBadge({ status }: { status: ChecklistStatus | null | undefined }) {
  if (!status || status === "sem_checklist") return null;
  return <Badge variant={CHECKLIST_STATUS_BADGE[status]}>{CHECKLIST_STATUS_LABEL[status]}</Badge>;
}

export function ProgressBar({ done, total }: { done: number; total: number }) {
  const pct = total ? Math.round((done / total) * 100) : 0;
  return (
    <div className="grid gap-1.5">
      <div className="h-2 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done} aria-label="Itens resolvidos">
        <div className="h-full rounded-full bg-primary" style={{ width: `${pct}%` }} />
      </div>
      <p className="text-sm text-muted-foreground"><span className="tabular font-semibold text-foreground">{done} de {total}</span> itens resolvidos</p>
    </div>
  );
}

/** Aba "Checklist": itens da cirurgia com responsável, prazo e o que falta. */
export function ChecklistPanel({ b, data, canConfigure }: { b: SurgeryBundle; data: ChecklistBundle; canConfigure: boolean }) {
  const s = b.surgery;
  const open = isOpen(s.status);
  const canEdit = b.canWrite && open;
  const today = todaySP();
  const { done, total } = checklistProgress(data.items);
  const late = data.items.filter((i) => i.effective_status === "aberto" && (daysToDue(i.due_date, today) ?? 1) < 0).length;

  return (
    <div className="grid gap-6 lg:grid-cols-[2fr_1fr]">
      <div className="grid content-start gap-6">
        {!open && data.items.length > 0 && <Alert>Cirurgia {s.status === "cancelada" ? "cancelada" : "realizada"}: o checklist ficou como estava.</Alert>}
        {data.items.length === 0 ? (
          <Card>
            <CardHeader>
              <CardTitle>Checklist pré-operatório</CardTitle>
              <CardDescription>
                O checklist entra sozinho quando a cirurgia é agendada, com os itens do modelo da organização. Cada item tem responsável e prazo contado em dias antes da cirurgia.
              </CardDescription>
            </CardHeader>
            {canEdit && (
              <CardContent>
                <ActionForm action={createChecklist} submitLabel="Criar checklist agora" pendingLabel="Criando…" variant="outline">
                  <input type="hidden" name="surgery_id" value={s.id} />
                </ActionForm>
              </CardContent>
            )}
          </Card>
        ) : (
          <Card>
            <CardHeader>
              <CardTitle>Itens</CardTitle>
              <CardDescription>
                Os itens com <Bot className="inline size-3.5 align-[-2px]" aria-label="robô" /> se conferem sozinhos pelo que está registrado na cirurgia. O checklist só avisa: não impede agendar nem realizar.
              </CardDescription>
            </CardHeader>
            <CardContent className="p-0">
              <ul className="divide-y border-t">
                {data.items.map((i) => (
                  <ItemRow key={i.id} item={i} surgeryId={s.id} canEdit={canEdit} today={today} people={data.people} />
                ))}
              </ul>
            </CardContent>
          </Card>
        )}
      </div>

      <div className="grid content-start gap-6">
        {data.items.length > 0 && (
          <Card>
            <CardHeader className="flex-row items-start justify-between gap-3">
              <CardTitle>Progresso</CardTitle>
              <ChecklistBadge status={b.checklistStatus} />
            </CardHeader>
            <CardContent className="grid gap-3">
              <ProgressBar done={done} total={total} />
              {late > 0 && <p className="text-sm font-semibold text-destructive">{late === 1 ? "1 item com prazo vencido" : `${late} itens com prazo vencido`}</p>}
              {b.checklistStatus === "concluido" && <p className="text-sm text-muted-foreground">Tudo resolvido: a cirurgia está pronta do lado administrativo.</p>}
            </CardContent>
          </Card>
        )}
        {canEdit && data.items.length > 0 && (
          <Card>
            <CardHeader>
              <CardTitle>Incluir item nesta cirurgia</CardTitle>
              <CardDescription>Vale só para esta cirurgia. Para todas, ajuste o modelo da organização.</CardDescription>
            </CardHeader>
            <CardContent>
              <ActionForm action={addChecklistItem} submitLabel="Incluir item" pendingLabel="Incluindo…">
                <input type="hidden" name="surgery_id" value={s.id} />
                <Field label="Item" htmlFor="ck-title">
                  <Input id="ck-title" name="title" maxLength={160} required placeholder="Ex.: Reservar vaga de UTI" />
                </Field>
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
                  <Field label="Responsável" htmlFor="ck-role">
                    <Select id="ck-role" name="responsible_role" defaultValue="secretaria">
                      <option value="secretaria">Secretária</option>
                      <option value="medico">Médico</option>
                    </Select>
                  </Field>
                  <Field label="Prazo" htmlFor="ck-due">
                    <Input id="ck-due" name="due_on" type="date" />
                  </Field>
                </div>
              </ActionForm>
            </CardContent>
          </Card>
        )}
        <Card>
          <CardHeader>
            <CardTitle>Modelo da organização</CardTitle>
            <CardDescription>Os itens, responsáveis e prazos que toda cirurgia nova recebe.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3">
            {canEdit && data.items.length > 0 && (
              <ActionForm action={createChecklist} submitLabel="Trazer itens novos do modelo" pendingLabel="Conferindo…" variant="outline" size="sm">
                <input type="hidden" name="surgery_id" value={s.id} />
              </ActionForm>
            )}
            <Link href="/configuracoes/checklist" className="flex items-center gap-1.5 text-sm font-semibold text-primary hover:underline">
              <Settings2 className="size-4" aria-hidden /> {canConfigure ? "Configurar o modelo" : "Ver o modelo"}
            </Link>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function ItemRow({
  item: i,
  surgeryId,
  canEdit,
  today,
  people,
}: {
  item: ChecklistItem;
  surgeryId: string;
  canEdit: boolean;
  today: string;
  people: ChecklistBundle["people"];
}) {
  const auto = i.check_kind !== "manual";
  const hint = auto ? CHECK_KIND_HINT[i.check_kind as Exclude<typeof i.check_kind, "manual">] : null;
  const days = daysToDue(i.due_date, today);
  const overdue = i.effective_status === "aberto" && days !== null && days < 0;
  const Icon = i.effective_status === "feito" ? CircleCheck : i.effective_status === "dispensado" ? CircleMinus : Circle;
  const who = i.responsible_name ?? RESPONSIBLE_ROLE_LABEL[i.responsible_role];
  const hidden = (
    <>
      <input type="hidden" name="item_id" value={i.id} />
      <input type="hidden" name="surgery_id" value={surgeryId} />
    </>
  );

  return (
    <li id={`item-${i.id}`} className="grid gap-2 px-6 py-4">
      <div className="flex items-start gap-3">
        <Icon
          className={cn(
            "mt-0.5 size-5 shrink-0",
            i.effective_status === "feito" ? "text-success" : i.effective_status === "dispensado" ? "text-muted-foreground" : overdue ? "text-destructive" : "text-muted-foreground",
          )}
          aria-label={ITEM_STATUS_LABEL[i.effective_status]}
        />
        <div className="grid min-w-0 flex-1 gap-1">
          <p className={cn("font-semibold", i.effective_status !== "aberto" && "text-muted-foreground")}>
            {i.title}
            {auto && <Bot className="ml-1.5 inline size-4 align-[-3px] text-primary" aria-label="automático" />}
          </p>
          <p className="text-sm text-muted-foreground">
            {who}
            {i.effective_status === "aberto" && (
              <>
                {" · "}
                <span className={cn(overdue && "font-semibold text-destructive", days !== null && days >= 0 && days <= 2 && "font-semibold text-warning-foreground")}>
                  {i.due_date ? `${formatDate(i.due_date)}, ${dueLabel(i.due_date, today)}` : dueLabel(null, today)}
                </span>
              </>
            )}
            {i.effective_status !== "aberto" && i.done_at && ` · ${ITEM_STATUS_LABEL[i.effective_status].toLowerCase()} por ${i.done_by_name ?? "alguém"} em ${formatDateTimeSP(i.done_at)}`}
            {auto && i.effective_status === "feito" && " · conferido pelo sistema"}
          </p>
          {i.note && <p className="text-sm">{i.note}</p>}
          {hint && i.effective_status === "aberto" && (
            <p className="text-sm text-muted-foreground">
              {hint.text}{" "}
              <Link href={`/cirurgias/${surgeryId}?aba=${hint.tab}`} className="font-semibold text-primary hover:underline">Abrir {hint.tabLabel}</Link>
            </p>
          )}
        </div>
        {canEdit && (
          <div className="flex shrink-0 flex-wrap justify-end gap-1">
            {!auto && i.status === "aberto" && (
              <ActionForm action={setChecklistItemStatus} submitLabel="Feito" pendingLabel="…" size="sm" inline>
                {hidden}
                <input type="hidden" name="status" value="feito" />
              </ActionForm>
            )}
            {i.status !== "aberto" && (
              <ActionForm action={setChecklistItemStatus} submitLabel="Reabrir" pendingLabel="…" size="sm" variant="ghost" inline>
                {hidden}
                <input type="hidden" name="status" value="aberto" />
              </ActionForm>
            )}
          </div>
        )}
      </div>
      {canEdit && (
        <div className="flex flex-wrap gap-x-4 gap-y-2 pl-8">
          {i.effective_status === "aberto" && (
            <details className="group">
              <summary className="cursor-pointer text-sm font-semibold text-muted-foreground hover:text-foreground">Não se aplica</summary>
              <ActionForm action={setChecklistItemStatus} submitLabel="Confirmar" pendingLabel="Salvando…" size="sm" variant="outline" className="mt-2 gap-2">
                {hidden}
                <input type="hidden" name="status" value="dispensado" />
                <Field label="Por quê?" htmlFor={`why-${i.id}`}>
                  <Input id={`why-${i.id}`} name="note" maxLength={500} required placeholder="Ex.: paciente já tem exames recentes" />
                </Field>
              </ActionForm>
            </details>
          )}
          {i.effective_status === "aberto" && (
            <details>
              <summary className="cursor-pointer text-sm font-semibold text-muted-foreground hover:text-foreground">Responsável e prazo</summary>
              <ActionForm action={editChecklistItem} submitLabel="Salvar" pendingLabel="Salvando…" size="sm" variant="outline" className="mt-2 gap-2">
                {hidden}
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Responsável" htmlFor={`who-${i.id}`}>
                    <Select id={`who-${i.id}`} name="responsible_user_id" defaultValue={i.responsible_user_id ?? ""}>
                      <option value="">{RESPONSIBLE_ROLE_LABEL[i.responsible_role]} (qualquer)</option>
                      {people.map((p) => (
                        <option key={p.id} value={p.id}>{p.name}</option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Prazo" htmlFor={`due-${i.id}`} hint="Vazio: conta pelos dias antes da cirurgia.">
                    <Input id={`due-${i.id}`} name="due_on" type="date" defaultValue={i.due_on ?? ""} />
                  </Field>
                </div>
              </ActionForm>
            </details>
          )}
        </div>
      )}
    </li>
  );
}
