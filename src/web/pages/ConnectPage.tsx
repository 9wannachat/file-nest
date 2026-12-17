import { Eye, FileUp, Plug, ShieldAlert } from "lucide-react";
import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import type { ConnectRequest } from "@shared/types";
import { useAuth, useMe } from "@/auth";
import { Alert, AlertDescription } from "@/components/Alert";
import { ErrorState, Spinner } from "@/components/states";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { t } from "@/i18n";
import { api, errorMessage } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { Shell } from "./AuthPages";

/** The app sent a link that cannot be trusted: there is nowhere safe to send the browser back to. */
export function ConnectErrorPage() {
  const [params] = useSearchParams();
  return (
    <Shell>
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ShieldAlert className="size-5 text-destructive" aria-hidden />
            <h1 className="text-xl">{t("Can’t connect this app")}</h1>
          </CardTitle>
          <CardDescription>
            {params.get("error") === "temporarily_unavailable"
              ? t("Too many connection attempts. Wait a few minutes, then start again from your app.")
              : t("The app is not registered here or sent an invalid link. Remove FileNest from the app, then add it again.")}
          </CardDescription>
        </CardHeader>
        <CardFooter>
          <Button asChild variant="outline" className="w-full">
            <Link to="/">{t("Go to My Drive")}</Link>
          </Button>
        </CardFooter>
      </Card>
    </Shell>
  );
}

/** OAuth consent: a signed-in member allows an app to use FileNest through /mcp. */
export function ConnectPage() {
  const [params] = useSearchParams();
  const me = useMe();
  const { logout } = useAuth();
  const path = `/api/oauth/requests/${encodeURIComponent(params.get("request") ?? "-")}`;
  const { data, error, reload } = useApi<ConnectRequest>(path);
  const [write, setWrite] = useState(true);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);

  const answer = async (approve: boolean) => {
    setBusy(true);
    setFailed(null);
    try {
      const r = await api<{ redirectTo: string }>(path, { method: "POST", body: { approve, write } });
      location.assign(r.redirectTo); // stays busy until the browser leaves
    } catch (e) {
      setFailed(errorMessage(e));
      setBusy(false);
    }
  };

  const switchAccount = () => {
    // Keep this request: after signing in as someone else, come back to it.
    const back = `/login?return_to=${encodeURIComponent(location.pathname + location.search)}`;
    void logout()
      .catch(() => {})
      .finally(() => location.assign(back));
  };

  if (!data) return <Shell>{error ? <ErrorState message={error} onRetry={reload} /> : <Spinner />}</Shell>;
  const asksWrite = data.scopes.includes("files:write");
  return (
    <Shell>
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Plug className="size-5 shrink-0 text-primary" aria-hidden />
            <h1 className="min-w-0 text-xl break-words">{t("Connect {name}?", { name: data.clientName })}</h1>
          </CardTitle>
          <CardDescription>
            {data.loopback ? t("An app on this device wants to use your FileNest.") : t("An app at {host} wants to use your FileNest.", { host: data.redirectHost })}
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 text-sm">
          <ul className="grid gap-3">
            <li className="flex gap-2">
              <Eye className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
              {t("See and read your files, and files shared with you")}
            </li>
            {asksWrite ? (
              <li className="flex gap-2">
                <FileUp className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
                <Label className="flex items-center gap-2 leading-normal font-normal">
                  <Checkbox checked={write} onCheckedChange={(v) => setWrite(v === true)} disabled={busy} />
                  {t("Upload files and create folders")}
                </Label>
              </li>
            ) : null}
          </ul>
          <p className="text-muted-foreground">{t("It can’t share, delete, rename or move files. You can disconnect it any time in Settings.")}</p>
          <Alert>
            <AlertDescription>{t("Apps choose their own name. Allow this only if you just started connecting from your own app.")}</AlertDescription>
          </Alert>
          {failed ? (
            <Alert variant="destructive">
              <AlertDescription>{failed}</AlertDescription>
            </Alert>
          ) : null}
        </CardContent>
        <CardFooter className="grid gap-2">
          <Button size="lg" className="w-full" disabled={busy} onClick={() => void answer(true)}>
            {t("Allow")}
          </Button>
          <Button size="lg" variant="outline" className="w-full" disabled={busy} onClick={() => void answer(false)}>
            {t("Don’t allow")}
          </Button>
          <p className="text-center text-xs break-words text-muted-foreground">
            {t("Signed in as {email}", { email: me.user.email })}{" "}
            <Button variant="link" size="sm" className="h-auto p-0 text-xs" disabled={busy} onClick={switchAccount}>
              {t("Use another account")}
            </Button>
          </p>
        </CardFooter>
      </Card>
    </Shell>
  );
}
