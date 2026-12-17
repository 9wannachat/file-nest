import { Copy, Eye, EyeOff, Globe, KeyRound, Lock, UserPlus, X } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";
import type { FileItem, MemberLite, Sharing } from "@shared/types";
import { ErrorState, Spinner } from "@/components/states";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { api, errorMessage } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { t } from "@/i18n";

/** Optional password on the public link. The password is never shown again after saving. */
function LinkPasswordControl({
  fileId,
  protectedNow,
  busy,
  onChange,
}: {
  fileId: string;
  protectedNow: boolean;
  busy: boolean;
  onChange: (fn: () => Promise<Sharing>) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [pw, setPw] = useState("");
  const [show, setShow] = useState(false);
  const tooShort = [...pw].length < 8;
  const save = (e: FormEvent) => {
    e.preventDefault();
    if (tooShort) return;
    onChange(async () => {
      const r = await api<Sharing>(`/api/files/${fileId}/sharing/link/password`, { method: "PUT", body: { password: pw } });
      setPw("");
      setEditing(false);
      toast.success(t("Password saved. Send it separately from the link."));
      return r;
    });
  };
  return (
    <div className="grid gap-2 border-t pt-3">
      <div className="flex items-center gap-2 text-sm">
        <KeyRound className="size-4 text-muted-foreground" aria-hidden />
        <span className="flex-1 font-medium">{protectedNow ? t("Password required to open") : t("No password")}</span>
      </div>
      {editing ? (
        <form onSubmit={save} className="grid gap-2">
          <Label htmlFor="link-password">{protectedNow ? t("New password") : t("Password")}</Label>
          <div className="flex gap-2">
            <Input
              id="link-password"
              type={show ? "text" : "password"}
              autoComplete="new-password"
              value={pw}
              maxLength={128}
              onChange={(e) => setPw(e.target.value)}
              aria-describedby="link-password-help"
              autoFocus
            />
            <Button type="button" size="icon" variant="outline" aria-label={show ? t("Hide password") : t("Show password")} onClick={() => setShow(!show)}>
              {show ? <EyeOff /> : <Eye />}
            </Button>
          </div>
          <p id="link-password-help" className="text-xs text-muted-foreground">
            {t("8–128 characters. Viewers must enter it to preview or download. It cannot be shown again.")}
          </p>
          <div className="flex gap-2">
            <Button type="submit" size="sm" disabled={busy || tooShort}>
              {t("Save password")}
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => (setEditing(false), setPw(""))}>
              {t("Cancel")}
            </Button>
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" disabled={busy} onClick={() => setEditing(true)}>
            <KeyRound /> {protectedNow ? t("Change password") : t("Add password")}
          </Button>
          {protectedNow ? (
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => onChange(() => api<Sharing>(`/api/files/${fileId}/sharing/link/password`, { method: "DELETE" }))}
            >
              {t("Remove password")}
            </Button>
          ) : null}
        </div>
      )}
    </div>
  );
}

const initials = (s: string) => s.slice(0, 1).toUpperCase();

export function ShareDialog({ file, onClose, onChanged }: { file: FileItem | null; onClose: () => void; onChanged: () => void }) {
  const open = !!file;
  const { data, error, loading, reload, setData } = useApi<Sharing>(file ? `/api/files/${file.id}/sharing` : null);
  const [q, setQ] = useState("");
  const [results, setResults] = useState<MemberLite[]>([]);
  const [busy, setBusy] = useState(false);

  // Fresh member search for every file.
  useEffect(() => {
    setQ("");
    setResults([]);
  }, [file?.id]);

  useEffect(() => {
    if (!open) return;
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      api<{ members: MemberLite[] }>(`/api/members?q=${encodeURIComponent(q)}`, { signal: ctrl.signal })
        .then((r) => setResults(r.members))
        .catch(() => {});
    }, 200);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [q, open]);

  const mutate = async (fn: () => Promise<Sharing>) => {
    setBusy(true);
    try {
      setData(await fn());
      onChanged();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const setMembers = (ids: string[]) =>
    mutate(() => api<Sharing>(`/api/files/${file!.id}/sharing/members`, { method: "PUT", body: { userIds: ids } }));
  const setAccess = (v: string) =>
    mutate(() => api<Sharing>(`/api/files/${file!.id}/sharing/link`, { method: v === "public" ? "POST" : "DELETE" }));
  const memberIds = data?.members.map((m) => m.id) ?? [];
  const candidates = results.filter((r) => !memberIds.includes(r.id));

  const copy = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      toast.success(t("Link copied"));
    } catch {
      toast.error(t("Could not copy. Select the link and copy it manually."));
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="md:max-w-lg">
        <DialogHeader>
          <DialogTitle className="truncate pr-6">{t("Share “")}{file?.name ?? ""}”</DialogTitle>
          <DialogDescription>{t("Choose who can open this file.")}</DialogDescription>
        </DialogHeader>
        {loading && !data ? <Spinner /> : null}
        {error ? <ErrorState message={error} onRetry={reload} /> : null}
        {data ? (
          <div className="grid gap-5">
            <section aria-labelledby="people" className="grid gap-2">
              <h3 id="people" className="text-sm font-medium">
                {t("Members with access")}{" "}<span className="font-normal text-muted-foreground">{t("(view & download)")}</span>
              </h3>
              <div className="relative">
                <UserPlus className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
                <Input
                  aria-label={t("Add member")}
                  placeholder={t("Add members by name or email")}
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  className="pl-9"
                />
              </div>
              {candidates.length ? (
                <ul className="max-h-40 overflow-y-auto rounded-md border" aria-label={t("Suggestions")}>
                  {candidates.map((m) => (
                    <li key={m.id}>
                      <button
                        className="flex min-h-11 w-full items-center gap-3 px-3 text-left text-sm hover:bg-accent"
                        disabled={busy}
                        onClick={() => void setMembers([...memberIds, m.id])}
                      >
                        <Avatar className="size-7">
                          <AvatarFallback className="text-xs">{initials(m.name ?? m.email)}</AvatarFallback>
                        </Avatar>
                        <span className="truncate">{m.name ? `${m.name} · ${m.email}` : m.email}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
              <ul className="grid gap-1">
                {data.members.map((m) => (
                  <li key={m.id} className="flex items-center gap-3 rounded-md px-1 py-1">
                    <Avatar className="size-8">
                      <AvatarFallback className="text-xs">{initials(m.name ?? m.email)}</AvatarFallback>
                    </Avatar>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm">{m.name ?? m.email}</span>
                      <span className="block truncate text-xs text-muted-foreground">{m.email}</span>
                    </span>
                    <Button
                      size="icon"
                      variant="ghost"
                      aria-label={t("Remove {email}", { email: m.email })}
                      disabled={busy}
                      onClick={() => void setMembers(memberIds.filter((id) => id !== m.id))}
                    >
                      <X />
                    </Button>
                  </li>
                ))}
                {!data.members.length ? <li className="px-1 text-sm text-muted-foreground">{t("Not shared with any member yet.")}</li> : null}
              </ul>
            </section>

            <Separator />

            <section aria-labelledby="general-access" className="grid gap-3">
              <h3 id="general-access" className="text-sm font-medium">
                {t("General access")}
              </h3>
              <div className="flex items-start gap-3">
                <span
                  className={
                    data.visibility === "public"
                      ? "flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary"
                      : "flex size-9 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground"
                  }
                >
                  {data.visibility === "public" ? <Globe className="size-4" /> : <Lock className="size-4" />}
                </span>
                <div className="grid min-w-0 flex-1 gap-1">
                  <Select value={data.visibility} onValueChange={(v) => void setAccess(v)} disabled={busy}>
                    <SelectTrigger aria-label={t("General access")} className="w-full sm:w-64">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="private">{t("Restricted")}</SelectItem>
                      <SelectItem value="public" disabled={data.policy?.publicLinksEnabled === false}>
                        {t("Anyone with the link")}
                      </SelectItem>
                    </SelectContent>
                  </Select>
                  <p className="text-xs text-muted-foreground">
                    {data.visibility === "public"
                      ? t("Anyone with the link can view and download without signing in.")
                      : t("Only you and the members above can open this file.")}
                  </p>
                </div>
              </div>
              {data.policy?.publicLinksEnabled === false ? (
                <p role="note" className="text-xs text-muted-foreground">
                  {t("Public links are turned off by an Admin.")}
                </p>
              ) : null}
              {data.publicLink && data.policy?.requirePassword && !data.publicLink.passwordProtected ? (
                <p role="alert" className="rounded-md border border-warning/50 bg-warning/15 p-2 text-xs">
                  {t("Your organization requires a password on public links. This link won’t open until you add one.")}
                </p>
              ) : null}
              {data.publicLink ? (
                <>
                  <div className="flex gap-2">
                    <Input readOnly value={data.publicLink.url} aria-label={t("Public link")} onFocus={(e) => e.currentTarget.select()} className="text-xs" />
                    <Button variant="outline" aria-label={t("Copy link")} onClick={() => void copy(data.publicLink!.url)}>
                      <Copy />{" "}{t("Copy")}
                    </Button>
                  </div>
                  <LinkPasswordControl fileId={file!.id} protectedNow={data.publicLink.passwordProtected} busy={busy} onChange={(fn) => void mutate(fn)} />
                </>
              ) : null}
            </section>
          </div>
        ) : null}
        <DialogFooter>
          <Button onClick={onClose}>{t("Done")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
