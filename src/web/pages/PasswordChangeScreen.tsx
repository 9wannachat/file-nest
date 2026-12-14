import { KeyRound, LogOut } from "lucide-react";
import { useState, type FormEvent } from "react";
import { useAuth } from "@/auth";
import { Wordmark } from "@/components/Logo";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api, errorMessage } from "@/lib/api";
import { t } from "@/i18n";

/**
 * Shown instead of the app while the account still has a temporary password
 * (the root account's first sign-in, or after recovery). Next comes 2FA setup.
 */
export function PasswordChangeScreen() {
  const { refresh, logout } = useAuth();
  const [current, setCurrent] = useState("");
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (pw !== pw2) return setError(t("Passwords don’t match"));
    setBusy(true);
    setError(null);
    try {
      await api("/api/account/password", { method: "PUT", body: { currentPassword: current, newPassword: pw } });
      setCurrent("");
      setPw("");
      setPw2("");
      await refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-full items-center justify-center bg-muted/40 p-4">
      <div className="grid w-full max-w-lg gap-6">
        <div className="flex justify-center">
          <Wordmark />
        </div>
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <KeyRound className="size-5 text-primary" aria-hidden />
              <h1 className="text-xl">{t("Change your temporary password")}</h1>
            </CardTitle>
            <CardDescription>{t("You signed in with a temporary password. Choose your own password, then set up an authenticator app.")}</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4">
            <form onSubmit={submit} className="grid gap-3">
              <div className="grid gap-2">
                <Label htmlFor="pc-current">{t("Temporary password")}</Label>
                <Input id="pc-current" type="password" autoComplete="current-password" maxLength={512} value={current} onChange={(e) => setCurrent(e.target.value)} required />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="pc-new">{t("New password")}</Label>
                <Input id="pc-new" type="password" autoComplete="new-password" maxLength={128} value={pw} onChange={(e) => setPw(e.target.value)} required />
                <p className="text-xs text-muted-foreground">{t("10–128 characters, different from the temporary password.")}</p>
              </div>
              <div className="grid gap-2">
                <Label htmlFor="pc-new2">{t("Confirm password")}</Label>
                <Input id="pc-new2" type="password" autoComplete="new-password" maxLength={128} value={pw2} onChange={(e) => setPw2(e.target.value)} required />
              </div>
              {error ? (
                <p role="alert" className="text-sm text-destructive">
                  {error}
                </p>
              ) : null}
              <Button type="submit" className="w-fit" disabled={busy || !current || !pw}>
                <KeyRound /> {t("Change password")}
              </Button>
            </form>
            <Button variant="ghost" className="w-fit" onClick={() => void logout()}>
              <LogOut />{" "}{t("Sign out")}
            </Button>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
