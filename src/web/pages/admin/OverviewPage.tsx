import { Activity, CheckCircle2, CircleAlert, FileStack, Globe, ShieldCheck, Upload, Users } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import type { AuditEvent } from "@shared/types";
import { ErrorState, Spinner } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { useApi } from "@/lib/hooks";
import { formatBytes, formatDate } from "@/lib/utils";
import { t } from "@/i18n";

interface Overview {
  users: { total: number; active: number; invited: number; disabled: number; admins: number; mfa: number };
  files: { count: number; bytes: number; trashed: number };
  publicLinks: number;
  uploads24h: { n: number; bytes: number };
  signedInUsers: number;
  storage: { id: string; name: string; lastCheckOk: boolean | null; count: number; bytes: number }[];
  recentEvents: AuditEvent[];
  capacity: { capBytes: number | null; membersNearQuota: number; membersOverQuota: number };
}

/** One cell of the summary strip. */
function Stat({ icon, label, value, hint, to }: { icon: ReactNode; label: string; value: ReactNode; hint?: ReactNode; to?: string }) {
  const body = (
    <>
      <span className="flex items-center gap-2 text-xs text-muted-foreground [&_svg]:size-4">
        {icon} {label}
      </span>
      <span className="text-xl font-semibold tabular-nums">{value}</span>
      {hint ? <span className="text-xs text-muted-foreground">{hint}</span> : null}
    </>
  );
  const cls = "flex flex-col gap-1 bg-card p-4";
  return to ? (
    <Link to={to} className={`${cls} outline-none transition-colors hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset`}>
      {body}
    </Link>
  ) : (
    <div className={cls}>{body}</div>
  );
}

export function OverviewPage() {
  const { data, error, loading, reload } = useApi<Overview>("/api/admin/overview");
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (loading || !data) return <Spinner />;
  const n = (v: number | null | undefined) => Number(v ?? 0);
  const mfaPct = data.users.total ? Math.round((n(data.users.mfa) / data.users.total) * 100) : 0;
  return (
    <div className="grid gap-4">
      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border bg-border lg:grid-cols-4">
        <Stat
          icon={<Users />}
          label={t("Members")}
          value={n(data.users.total)}
          hint={t("{active} active · {invited} invited · {disabled} disabled", { active: n(data.users.active), invited: n(data.users.invited), disabled: n(data.users.disabled) })}
          to="/admin/members"
        />
        <Stat
          icon={<FileStack />}
          label={t("Storage used")}
          value={formatBytes(n(data.files.bytes))}
          hint={`${data.capacity.capBytes ? t("of {cap} capacity · ", { cap: formatBytes(data.capacity.capBytes) }) : ""}${t("{files} files · {near} member(s) ≥80% of quota", { files: n(data.files.count), near: data.capacity.membersNearQuota })}`}
          to="/admin/usage"
        />
        <Stat icon={<Upload />} label={t("Uploads (24 h)")} value={n(data.uploads24h.n)} hint={formatBytes(n(data.uploads24h.bytes))} />
        <Stat icon={<Globe />} label={t("Public links")} value={data.publicLinks} hint={t("Active links")} to="/admin/links" />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <ShieldCheck className="size-4 text-primary" aria-hidden />{" "}{t("Security")}
            </CardTitle>
            <CardDescription>
              {n(data.users.admins)}{" "}{t("admin(s) ·")}{" "}{data.signedInUsers}{" "}{t("member(s) signed in now")}
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-2">
            <div className="flex justify-between text-sm">
              <span>{t("Two-factor authentication")}</span>
              <span className="tabular-nums">{mfaPct}%</span>
            </div>
            <Progress value={mfaPct} aria-label={t("Members with 2FA")} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>{t("Storage")}</CardTitle>
            <CardDescription>{t("Files per R2 target")}</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-2">
            {data.storage.map((s) => (
              <div key={s.id} className="flex items-center gap-2 text-sm">
                {s.lastCheckOk === false ? (
                  <CircleAlert className="size-4 text-destructive" aria-label={t("Check failed")} />
                ) : (
                  <CheckCircle2 className="size-4 text-success" aria-label={t("OK")} />
                )}
                <span className="flex-1 truncate">{s.name}</span>
                <span className="text-muted-foreground tabular-nums">
                  {n(s.count)}{" "}{t("files ·")}{" "}{formatBytes(n(s.bytes))}
                </span>
              </div>
            ))}
            {!data.storage.length ? <p className="text-sm text-muted-foreground">{t("No storage configured.")}</p> : null}
          </CardContent>
        </Card>
      </div>
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Activity className="size-4" aria-hidden />{" "}{t("Recent activity")}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <ul className="divide-y text-sm">
            {data.recentEvents.map((e) => (
              <li key={e.id} className="flex flex-wrap items-center gap-2 py-2">
                <Badge variant="outline" className="font-mono">
                  {e.action}
                </Badge>
                <span className="truncate text-muted-foreground">{e.resourceType}</span>
                <span className="ml-auto text-xs text-muted-foreground">{formatDate(e.createdAt)}</span>
              </li>
            ))}
            {!data.recentEvents.length ? <li className="py-2 text-muted-foreground">{t("No activity yet.")}</li> : null}
          </ul>
        </CardContent>
      </Card>
    </div>
  );
}
