import { Copy, Plug, Trash2 } from "lucide-react";
import { toast } from "sonner";
import type { ConnectedApp } from "@shared/types";
import { EmptyState, ErrorState, Spinner } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { t } from "@/i18n";
import { api, errorMessage } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { formatDate } from "@/lib/utils";

/** The remote MCP address, and the apps connected through it. */
export function ConnectedAppsCard({ onCopy }: { onCopy: (v: string) => Promise<void> }) {
  const { data, error, loading, reload } = useApi<{ connections: ConnectedApp[] }>("/api/oauth/connections");
  const url = `${location.origin}/mcp`;

  const disconnect = async (a: ConnectedApp) => {
    try {
      await api(`/api/oauth/connections/${a.id}`, { method: "DELETE" });
      toast.success(t("Disconnected “{name}”", { name: a.name }));
      void reload();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("Connect an AI assistant (MCP)")}</CardTitle>
        <CardDescription>
          {t("Add this address as a connector in Claude or another MCP app. Your browser opens to sign in and allow it; there is no token to copy.")}
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        <div className="grid gap-2">
          <Label htmlFor="mcp-url">{t("Connector address")}</Label>
          <div className="flex gap-2">
            <Input id="mcp-url" readOnly value={url} onFocus={(e) => e.currentTarget.select()} className="font-mono text-xs" />
            <Button variant="outline" aria-label={t("Copy connector address")} onClick={() => void onCopy(url)}>
              <Copy />{" "}{t("Copy")}
            </Button>
          </div>
        </div>
        {error ? <ErrorState message={error} onRetry={reload} /> : null}
        {loading && !data ? <Spinner /> : null}
        {data && !data.connections.length ? <EmptyState icon={<Plug />} title={t("No connected apps")} /> : null}
        {data?.connections.length ? (
          <ul className="divide-y border-t" aria-label={t("Connected apps")}>
            {data.connections.map((a) => (
              <li key={a.id} className="flex items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium break-words">{a.name}</span>
                    <Badge variant="outline">{a.scopes.includes("files:write") ? t("Read and upload") : t("Read only")}</Badge>
                  </div>
                  <div className="text-xs break-words text-muted-foreground">
                    {a.redirectHost} · {a.lastUsedAt ? t("last used {lastUsedAt}", { lastUsedAt: formatDate(a.lastUsedAt) }) : t("never used")}
                  </div>
                </div>
                <Button variant="outline" size="sm" onClick={() => void disconnect(a)} aria-label={t("Disconnect {name}", { name: a.name })}>
                  <Trash2 />{" "}{t("Disconnect")}
                </Button>
              </li>
            ))}
          </ul>
        ) : null}
      </CardContent>
    </Card>
  );
}
