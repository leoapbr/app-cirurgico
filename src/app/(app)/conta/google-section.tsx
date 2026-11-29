import { CalendarSync } from "lucide-react";
import { ActionForm } from "@/components/action-form";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { googleConfigured } from "@/lib/google/client";
import { createClient } from "@/lib/supabase/server";
import { formatDateTimeSP } from "@/lib/surgeries";
import { disconnectGoogle, syncGoogleNow } from "./google-actions";

const RETURN_TEXT: Record<string, { text: string; ok: boolean }> = {
  conectado: { text: "Google Agenda conectado. As cirurgias já estão sendo enviadas.", ok: true },
  cancelado: { text: "Conexão cancelada no Google. Nada foi alterado.", ok: false },
  "sem-permissao": { text: "O Google não deu permissão para a agenda. Tente de novo e marque a opção do Google Agenda.", ok: false },
  erro: { text: "Não foi possível conectar. Tente de novo.", ok: false },
  indisponivel: { text: "A integração com o Google ainda não está configurada neste ambiente.", ok: false },
};

type Conn = { account_email: string | null; status: string; last_sync_at: string | null; last_error: string | null };

/** Conexão com o Google Agenda (tela 16, fatia E). */
export async function GoogleSection({ result }: { result?: string }) {
  const supabase = await createClient();
  const { data } = await supabase.from("calendar_connections").select("account_email, status, last_sync_at, last_error").maybeSingle();
  const conn = data as Conn | null;
  const configured = googleConfigured();
  const ret = result ? RETURN_TEXT[result] : undefined;

  return (
    <Card className="lg:col-span-2" id="google">
      <CardHeader className="flex-row items-start gap-3">
        <CalendarSync className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden />
        <div className="grid gap-1">
          <CardTitle className="flex flex-wrap items-center gap-2">
            Google Agenda
            {conn && <Badge variant={conn.status === "ativo" ? "success" : "warning"}>{conn.status === "ativo" ? "Conectado" : "Com erro"}</Badge>}
          </CardTitle>
          <CardDescription>
            Suas cirurgias agendadas (como responsável, na equipe depois de aceitar, ou dos médicos que delegaram a você) aparecem no seu
            Google Agenda. O evento leva código, horário, hospital e organização; nunca o nome da paciente nem o procedimento.
          </CardDescription>
        </div>
      </CardHeader>
      <CardContent className="grid gap-4">
        {ret && <Alert variant={ret.ok ? "success" : "destructive"}>{ret.text}</Alert>}
        {!configured && !conn && (
          <p className="text-sm text-muted-foreground">
            Ainda não disponível neste ambiente: falta configurar as credenciais do Google no servidor.
          </p>
        )}
        {configured && !conn && (
          <div>
            <Button asChild>
              <a href="/api/google/conectar">Conectar Google Agenda</a>
            </Button>
          </div>
        )}
        {conn && (
          <>
            <dl className="grid gap-3 text-sm sm:grid-cols-3">
              <div><dt className="text-xs text-muted-foreground">Conta Google</dt><dd>{conn.account_email ?? "—"}</dd></div>
              <div><dt className="text-xs text-muted-foreground">Última sincronização</dt><dd className="tabular">{formatDateTimeSP(conn.last_sync_at)}</dd></div>
              <div><dt className="text-xs text-muted-foreground">Situação</dt><dd>{conn.last_error ?? "Em dia"}</dd></div>
            </dl>
            <p className="text-xs text-muted-foreground">
              O app atualiza sua agenda quando você mexe numa cirurgia e quando abre a Agenda ou Minhas participações (no máximo a cada 10
              minutos). Mudanças feitas por outras pessoas chegam na sua próxima visita.
            </p>
            <div className="flex flex-wrap gap-3">
              <ActionForm action={syncGoogleNow} submitLabel="Sincronizar agora" pendingLabel="Sincronizando…" variant="outline" size="sm" />
              {conn.status !== "ativo" && configured && (
                <Button asChild size="sm"><a href="/api/google/conectar">Conectar de novo</a></Button>
              )}
              <ActionForm action={disconnectGoogle} submitLabel="Desconectar" pendingLabel="Desconectando…" variant="ghost" size="sm" />
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
