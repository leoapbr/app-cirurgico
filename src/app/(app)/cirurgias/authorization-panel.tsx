import Link from "next/link";
import { Download, ExternalLink, FileText, History, Lightbulb, Pencil } from "lucide-react";
import { ActionForm } from "@/components/action-form";
import { Field } from "@/components/field";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Select } from "@/components/ui/input";
import {
  AUTH_STATUSES,
  AUTH_STATUS_BADGE,
  AUTH_STATUS_LABEL,
  DOCUMENT_KINDS,
  DOCUMENT_KIND_LABEL,
  ITEM_OUTCOME_LABEL,
  formatBytes,
  itemOutcome,
  suggestStatus,
  type Authorization,
  type AuthorizationItem,
  type AuthSubstatus,
} from "@/lib/authorizations";
import { formatDate } from "@/lib/patients";
import { formatDateTimeSP, todaySP } from "@/lib/surgeries";
import { cn } from "@/lib/utils";
import { textareaClass } from "../pacientes/patient-fields";
import { saveAuthorization, saveAuthorizationItem, startAuthorization } from "./authorization-actions";
import type { AuthorizationBundle, SurgeryBundle, SurgeryDocument } from "./data";
import { removeDocument, uploadDocument } from "./document-actions";

export function AuthBadge({ status }: { status: AuthSubstatus | null | undefined }) {
  if (!status) return null;
  return <Badge variant={AUTH_STATUS_BADGE[status]}>Autorização: {AUTH_STATUS_LABEL[status]}</Badge>;
}

const OUTCOME_BADGE = { aguardando: "outline", negado: "destructive", parcial: "warning", autorizado: "success" } as const;

/** Aba "Convênio e TUSS": convênio da cirurgia, autorização ativa, itens e histórico. */
export function AuthorizationPanel({ b, auth }: { b: SurgeryBundle; auth: AuthorizationBundle }) {
  const s = b.surgery;
  const canEdit = b.canWrite && !s.anonymized_at;
  const canStart = canEdit && s.status !== "cancelada" && Boolean(s.patient_insurance_id);
  const active = auth.active;
  const activeItems = active ? (auth.items.get(active.id) ?? []) : [];
  const suggestion = active ? suggestStatus(active.status, activeItems) : null;
  const activeDocs = active ? auth.documents.filter((d) => d.authorization_id === active.id) : [];
  const missingItems = active
    ? b.procedures.filter((p) => !activeItems.some((i) => i.surgery_procedure_id === p.id)).length
    : 0;

  return (
    <div className="grid gap-6 lg:grid-cols-[2fr_1fr]">
      <div className="grid content-start gap-6">
        {!s.patient_insurance_id && !active && (
          <Alert>
            {s.anonymized_at
              ? "Cirurgia anonimizada: o convênio da paciente foi apagado na exclusão (LGPD)."
              : "Cirurgia particular: não há autorização de convênio a pedir. Para usar um convênio, escolha-o nos dados da cirurgia."}
          </Alert>
        )}

        {active ? (
          <Card>
            <CardHeader className="flex-row flex-wrap items-start justify-between gap-3">
              <div className="grid gap-1">
                <CardTitle>Autorização</CardTitle>
                <CardDescription>{active.payer_label} · aberta em {formatDateTimeSP(active.created_at)}</CardDescription>
              </div>
              <Badge variant={AUTH_STATUS_BADGE[active.status]}>{AUTH_STATUS_LABEL[active.status]}</Badge>
            </CardHeader>
            <CardContent className="grid gap-5">
              {suggestion && (
                <Alert>
                  <span className="flex items-start gap-2">
                    <Lightbulb className="mt-0.5 size-4 shrink-0" aria-hidden />
                    <span>
                      Pelos itens, o status parece ser <strong>{AUTH_STATUS_LABEL[suggestion]}</strong>. Confira e salve abaixo se for isso.
                    </span>
                  </span>
                </Alert>
              )}
              {canEdit ? (
                <ActionForm action={saveAuthorization} submitLabel="Salvar autorização" pendingLabel="Salvando…">
                  <input type="hidden" name="authorization_id" value={active.id} />
                  <input type="hidden" name="surgery_id" value={s.id} />
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="Status" htmlFor="auth-status">
                      <Select id="auth-status" name="status" defaultValue={suggestion ?? active.status}>
                        {AUTH_STATUSES.map((st) => (
                          <option key={st} value={st}>{AUTH_STATUS_LABEL[st]}</option>
                        ))}
                      </Select>
                    </Field>
                    <Field label="Protocolo" htmlFor="auth-protocol" hint="Número que a operadora deu ao pedido.">
                      <Input id="auth-protocol" name="protocol" maxLength={60} defaultValue={active.protocol ?? ""} className="tabular" />
                    </Field>
                    <Field label="Senha da autorização" htmlFor="auth-password" hint="Vai na guia. O histórico registra só que mudou.">
                      <Input id="auth-password" name="password" maxLength={60} defaultValue={active.password ?? ""} autoComplete="off" className="tabular" />
                    </Field>
                    <Field label="Validade da senha" htmlFor="auth-valid">
                      <Input id="auth-valid" name="valid_until" type="date" defaultValue={active.valid_until ?? ""} />
                    </Field>
                    <Field label="Solicitada em" htmlFor="auth-req" hint="Sem data, entra hoje ao sair de “não solicitada”.">
                      <Input id="auth-req" name="requested_on" type="date" max={todaySP()} defaultValue={active.requested_on ?? ""} />
                    </Field>
                    <Field label="Retorno da operadora em" htmlFor="auth-resp">
                      <Input id="auth-resp" name="responded_on" type="date" max={todaySP()} defaultValue={active.responded_on ?? ""} />
                    </Field>
                  </div>
                  <Field label="Observações (opcional)" htmlFor="auth-notes" hint="Pendências pedidas pela operadora, contato, prazos. Sem dados clínicos.">
                    <textarea id="auth-notes" name="notes" rows={3} maxLength={1000} defaultValue={active.notes ?? ""} className={textareaClass} />
                  </Field>
                </ActionForm>
              ) : (
                <AuthorizationFacts a={active} />
              )}
            </CardContent>
          </Card>
        ) : (
          s.patient_insurance_id && (
            <Card>
              <CardHeader>
                <CardTitle>Autorização do convênio</CardTitle>
                <CardDescription>
                  Ainda não iniciada. Ao iniciar, os procedimentos da cirurgia viram os itens solicitados, com código e quantidade.
                </CardDescription>
              </CardHeader>
              {canStart && (
                <CardContent>
                  <ActionForm action={startAuthorization} submitLabel="Iniciar autorização" pendingLabel="Iniciando…">
                    <input type="hidden" name="surgery_id" value={s.id} />
                  </ActionForm>
                </CardContent>
              )}
            </Card>
          )
        )}

        {active && (
          <Card>
            <CardHeader>
              <CardTitle>Procedimentos: solicitado e autorizado</CardTitle>
              <CardDescription>
                Do lado esquerdo, o que foi pedido (cópia do procedimento da cirurgia). Do direito, o que a operadora autorizou: quantidade 0 é item negado.
              </CardDescription>
            </CardHeader>
            <CardContent className="grid gap-3">
              {missingItems > 0 && (
                <Alert>
                  {missingItems === 1 ? "Um procedimento da cirurgia não está" : `${missingItems} procedimentos da cirurgia não estão`} nesta solicitação. Para pedir, abra uma nova solicitação.
                </Alert>
              )}
              <ItemsList items={activeItems} surgeryId={s.id} canEdit={canEdit} />
            </CardContent>
          </Card>
        )}

        {auth.history.length > 0 && (
          <Card>
            <CardHeader className="flex-row items-start gap-3">
              <History className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden />
              <div className="grid gap-1">
                <CardTitle>Solicitações anteriores</CardTitle>
                <CardDescription>Ficam como histórico e não se editam.</CardDescription>
              </div>
            </CardHeader>
            <CardContent className="grid gap-3">
              {auth.history.map((a) => (
                <details key={a.id} className="rounded-md border px-4 py-3">
                  <summary className="flex cursor-pointer flex-wrap items-center gap-2 text-sm">
                    <span className="font-semibold">{a.payer_label}</span>
                    <Badge variant={AUTH_STATUS_BADGE[a.status]}>{AUTH_STATUS_LABEL[a.status]}</Badge>
                    <span className="text-muted-foreground">arquivada em {formatDateTimeSP(a.closed_at)}</span>
                  </summary>
                  <div className="mt-3 grid gap-3">
                    <AuthorizationFacts a={a} />
                    <ItemsList items={auth.items.get(a.id) ?? []} surgeryId={s.id} canEdit={false} />
                  </div>
                </details>
              ))}
            </CardContent>
          </Card>
        )}
      </div>

      <div className="grid content-start gap-6">
        <Card>
          <CardHeader className="flex-row items-start justify-between gap-3">
            <CardTitle>Convênio da cirurgia</CardTitle>
            {canEdit && (s.status === "rascunho" || s.status === "agendada") && (
              <Button asChild variant="ghost" size="sm">
                <Link href={`/cirurgias/${s.id}/dados`}><Pencil aria-hidden /> Trocar</Link>
              </Button>
            )}
          </CardHeader>
          <CardContent>
            {b.insurance?.plan ? (
              <dl className="grid gap-3 text-[0.9375rem]">
                <div><dt className="text-xs text-muted-foreground">Operadora e plano</dt><dd>{b.insurance.plan.payer?.name} · {b.insurance.plan.name}</dd></div>
                <div><dt className="text-xs text-muted-foreground">Carteirinha</dt><dd className="tabular">{b.insurance.card_number}</dd></div>
                <div><dt className="text-xs text-muted-foreground">Validade</dt><dd className="tabular">{formatDate(b.insurance.valid_until)}</dd></div>
              </dl>
            ) : (
              <p className="text-sm text-muted-foreground">{s.anonymized_at ? (s.anonymized_insurance ?? "Sem convênio") : "Particular / sem convênio"}</p>
            )}
          </CardContent>
        </Card>

        {active && (
          <Card>
            <CardHeader>
              <CardTitle>Documentos desta autorização</CardTitle>
              <CardDescription>Pedido médico, laudos e guia enviados para a operadora.</CardDescription>
            </CardHeader>
            <CardContent className="grid gap-3 text-sm">
              {activeDocs.length === 0 ? (
                <p className="text-muted-foreground">Nenhum ainda.</p>
              ) : (
                <ul className="grid gap-1.5">
                  {activeDocs.map((d) => (
                    <li key={d.id} className="flex items-center justify-between gap-2">
                      <a href={`/cirurgias/${s.id}/documentos/${d.id}`} target="_blank" rel="noopener" className="min-w-0 truncate font-medium text-primary hover:underline">
                        {d.name}
                      </a>
                      <span className="shrink-0 text-muted-foreground">{DOCUMENT_KIND_LABEL[d.kind]}</span>
                    </li>
                  ))}
                </ul>
              )}
              <Link href={`/cirurgias/${s.id}?aba=documentos`} className="font-semibold text-primary hover:underline">
                {canEdit ? "Enviar ou ver todos os documentos" : "Ver todos os documentos"}
              </Link>
            </CardContent>
          </Card>
        )}

        {active && canStart && (
          <Card>
            <CardHeader>
              <CardTitle>Nova solicitação</CardTitle>
              <CardDescription>
                Para reenviar o pedido (por exemplo, depois de uma negativa ou com procedimentos novos). Esta autorização fica no histórico.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <details>
                <summary className="cursor-pointer text-sm font-semibold text-primary">Abrir nova solicitação</summary>
                <ActionForm action={startAuthorization} submitLabel="Confirmar nova solicitação" variant="outline" className="mt-4">
                  <input type="hidden" name="surgery_id" value={s.id} />
                  <input type="hidden" name="again" value="1" />
                </ActionForm>
              </details>
            </CardContent>
          </Card>
        )}

        {!b.canWrite && (
          <p className="rounded-md border bg-card px-4 py-3 text-sm text-muted-foreground">
            Você vê a autorização só para consulta. Quem altera é o médico responsável ou a secretária com delegação para operar.
          </p>
        )}
      </div>
    </div>
  );
}

function AuthorizationFacts({ a }: { a: Authorization }) {
  return (
    <dl className="grid gap-4 text-[0.9375rem] sm:grid-cols-3">
      <div><dt className="text-xs text-muted-foreground">Protocolo</dt><dd className="tabular">{a.protocol ?? "—"}</dd></div>
      <div><dt className="text-xs text-muted-foreground">Senha</dt><dd className="tabular">{a.password ?? "—"}</dd></div>
      <div><dt className="text-xs text-muted-foreground">Validade da senha</dt><dd className="tabular">{formatDate(a.valid_until)}</dd></div>
      <div><dt className="text-xs text-muted-foreground">Solicitada em</dt><dd className="tabular">{formatDate(a.requested_on)}</dd></div>
      <div><dt className="text-xs text-muted-foreground">Retorno em</dt><dd className="tabular">{formatDate(a.responded_on)}</dd></div>
      {a.notes && <div className="sm:col-span-3"><dt className="text-xs text-muted-foreground">Observações</dt><dd className="whitespace-pre-line">{a.notes}</dd></div>}
    </dl>
  );
}

function ItemsList({ items, surgeryId, canEdit }: { items: AuthorizationItem[]; surgeryId: string; canEdit: boolean }) {
  if (!items.length) return <p className="text-sm text-muted-foreground">Sem itens.</p>;
  return (
    <ul className="divide-y rounded-md border">
      {items.map((i) => {
        const outcome = itemOutcome(i);
        return (
          <li key={i.id} className="grid gap-3 px-4 py-3 md:grid-cols-[1fr_auto] md:items-center">
            <div className="min-w-0">
              <p className="font-semibold">{i.description}</p>
              <p className="text-sm text-muted-foreground">
                Solicitado: {i.code ? <span className="tabular">{i.code}</span> : "sem código"} · {i.requested_quantity}x
                {!i.surgery_procedure_id && " · removido da cirurgia"}
              </p>
              {!canEdit && i.authorized_quantity !== null && (
                <p className="text-sm">
                  Autorizado: {i.authorized_code ? <span className="tabular">{i.authorized_code}</span> : "mesmo código"} · {i.authorized_quantity}x
                </p>
              )}
            </div>
            <div className="flex flex-wrap items-end gap-3">
              {canEdit && (
                <ActionForm action={saveAuthorizationItem} submitLabel="Salvar" size="sm" variant="outline" inline className="flex-wrap items-end">
                  <input type="hidden" name="item_id" value={i.id} />
                  <input type="hidden" name="surgery_id" value={surgeryId} />
                  <label className="grid gap-1 text-xs text-muted-foreground">
                    Código autorizado
                    <Input name="authorized_code" maxLength={20} placeholder={i.code ?? ""} defaultValue={i.authorized_code ?? ""} className="h-8 w-32 tabular" />
                  </label>
                  <label className="grid gap-1 text-xs text-muted-foreground">
                    Qtd. autorizada
                    <Input name="authorized_quantity" type="number" min={0} max={99} defaultValue={i.authorized_quantity ?? ""} className="h-8 w-24" />
                  </label>
                </ActionForm>
              )}
              <Badge variant={OUTCOME_BADGE[outcome]}>{ITEM_OUTCOME_LABEL[outcome]}</Badge>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/** Aba "Documentos": lista, abrir/baixar por URL assinada, enviar e remover. */
export function DocumentsPanel({ b, auth }: { b: SurgeryBundle; auth: AuthorizationBundle }) {
  const s = b.surgery;
  const canEdit = b.canWrite && !s.anonymized_at;
  return (
    <div className="grid gap-6 lg:grid-cols-[3fr_2fr]">
      <Card className="content-start">
        <CardHeader className="flex-row items-start gap-3">
          <FileText className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden />
          <div className="grid gap-1">
            <CardTitle>Documentos</CardTitle>
            <CardDescription>
              Guardados em área privada. Cada abertura gera um link que vale 1 minuto, e só quem vê esta cirurgia consegue abrir.
            </CardDescription>
          </div>
        </CardHeader>
        <CardContent>
          {auth.documents.length === 0 ? (
            <p className="rounded-md border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">Nenhum documento ainda.</p>
          ) : (
            <ul className="divide-y rounded-md border">
              {auth.documents.map((d) => (
                <DocumentRow key={d.id} d={d} surgeryId={s.id} canEdit={canEdit} linked={Boolean(d.authorization_id)} />
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
      {canEdit && (
        <Card className="content-start">
          <CardHeader>
            <CardTitle>Enviar documento</CardTitle>
            <CardDescription>PDF, JPG ou PNG, até 10 MB. Envie só o necessário para a cirurgia e o convênio.</CardDescription>
          </CardHeader>
          <CardContent>
            <ActionForm action={uploadDocument} submitLabel="Enviar" pendingLabel="Enviando…">
              <input type="hidden" name="surgery_id" value={s.id} />
              <Field label="Tipo" htmlFor="doc-kind">
                <Select id="doc-kind" name="kind" required defaultValue="">
                  <option value="" disabled>Escolha…</option>
                  {DOCUMENT_KINDS.map((k) => (
                    <option key={k} value={k}>{DOCUMENT_KIND_LABEL[k]}</option>
                  ))}
                </Select>
              </Field>
              <Field label="Arquivo" htmlFor="doc-file">
                <Input id="doc-file" name="file" type="file" required accept="application/pdf,image/jpeg,image/png" className="h-auto py-2" />
              </Field>
              {auth.active && (
                <label className="flex items-start gap-2 text-sm">
                  <input type="checkbox" name="authorization_id" value={auth.active.id} defaultChecked className="mt-1 size-4 accent-[var(--primary)]" />
                  <span>Faz parte do pedido de autorização ({AUTH_STATUS_LABEL[auth.active.status].toLowerCase()})</span>
                </label>
              )}
            </ActionForm>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function DocumentRow({ d, surgeryId, canEdit, linked }: { d: SurgeryDocument; surgeryId: string; canEdit: boolean; linked: boolean }) {
  const href = `/cirurgias/${surgeryId}/documentos/${d.id}`;
  return (
    <li className={cn("flex flex-wrap items-center justify-between gap-3 px-4 py-3")}>
      <div className="min-w-0">
        <p className="truncate font-semibold">{d.name}</p>
        <p className="text-sm text-muted-foreground">
          {DOCUMENT_KIND_LABEL[d.kind]} · {formatBytes(d.size_bytes)} · {formatDateTimeSP(d.created_at)}
          {linked && " · autorização"}
        </p>
      </div>
      <div className="flex items-center gap-1">
        <Button asChild variant="ghost" size="sm">
          <a href={href} target="_blank" rel="noopener"><ExternalLink aria-hidden /> Abrir</a>
        </Button>
        <Button asChild variant="ghost" size="sm">
          <a href={`${href}?baixar=1`}><Download aria-hidden /> Baixar</a>
        </Button>
        {canEdit && (
          <details className="relative">
            <summary className="cursor-pointer list-none px-2 text-sm font-semibold text-destructive">Remover</summary>
            <div className="absolute right-0 z-10 mt-2 w-56 rounded-md border bg-card p-3 shadow-md">
              <p className="mb-2 text-sm">Remover este documento? O arquivo é apagado.</p>
              <ActionForm action={removeDocument} submitLabel="Remover" size="sm" variant="destructive">
                <input type="hidden" name="document_id" value={d.id} />
                <input type="hidden" name="surgery_id" value={surgeryId} />
              </ActionForm>
            </div>
          </details>
        )}
      </div>
    </li>
  );
}
