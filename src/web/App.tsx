import { FileQuestion, WifiOff } from "lucide-react";
import { lazy, Suspense, useEffect } from "react";
import { BrowserRouter, Link, Navigate, Route, Routes, useLocation } from "react-router";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AuthProvider, useAuth } from "@/auth";
import { AppShell, OfflineBanner } from "@/components/AppShell";
import { Button } from "@/components/ui/button";
import { EmptyState, ErrorState, Spinner } from "@/components/states";
import { useOnline } from "@/lib/hooks";
import { InvitePage, LoginPage, MfaPage, NotAuthorizedPage, ResetPasswordPage } from "@/pages/AuthPages";
import { ConnectErrorPage, ConnectPage } from "@/pages/ConnectPage";
import { MfaEnrollmentScreen } from "@/pages/MfaEnrollmentScreen";
import { PasswordChangeScreen } from "@/pages/PasswordChangeScreen";
import { ReauthProvider } from "@/components/reauth";
import { DrivePage } from "@/pages/DrivePage";
import { SearchPage, SharedPage, TrashPage } from "@/pages/ListPages";
import { UploadProvider } from "@/upload/UploadProvider";
import { quotaState } from "@/components/quota";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { TopBar } from "@/components/TopBar";
import { t, useLocale } from "@/i18n";

// Loaded on demand: most visits only need the file screens.
const AdminRoutes = lazy(() => import("@/pages/admin/AdminRoutes"));
const SettingsPage = lazy(() => import("@/pages/SettingsPage").then((m) => ({ default: m.SettingsPage })));

function PageLoading() {
  return (
    <div className="flex h-full items-center justify-center">
      <Spinner />
    </div>
  );
}

export function Protected() {
  useLocale();
  const { state, refresh } = useAuth();
  const online = useOnline();
  const loc = useLocation();
  const failed = state.status === "error";
  useEffect(() => {
    if (failed && online) refresh(); // back online: continue without a tap
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [online]);
  if (loc.pathname === "/connect" && new URLSearchParams(loc.search).has("error")) return <ConnectErrorPage />;
  if (state.status === "loading") {
    return (
      <div className="flex h-full items-center justify-center">
        <Spinner label={t("Loading FileNest")} />
      </div>
    );
  }
  if (state.status === "error") {
    return (
      <div className="flex h-full flex-col">
        <OfflineBanner />
        {online ? (
          <ErrorState message={state.message} onRetry={refresh} />
        ) : (
          <EmptyState icon={<WifiOff />} title={t("You’re offline")}>
            {t("FileNest needs an internet connection to show your files.")}
            <div className="mt-4">
              <Button onClick={refresh}>{t("Try again")}</Button>
            </div>
          </EmptyState>
        )}
      </div>
    );
  }
  if (state.status === "anon") {
    // After a deliberate sign-out the next person may be someone else: keep the page, but no search terms, folder or file ids.
    const personal = /^\/(search|folders|admin\/members)\b/.test(loc.pathname);
    const from = !state.signedOut ? loc.pathname + loc.search : personal ? "/" : loc.pathname;
    return <Navigate to="/login" replace state={{ from, expired: state.expired }} />;
  }
  const me = state.me;
  if (me.passwordChangeRequired) return <PasswordChangeScreen />;
  if (me.mfa?.setupRequired) return <MfaEnrollmentScreen />;
  if (loc.pathname === "/connect") return <ConnectPage />;
  return (
    <UploadProvider maxBytes={me.limits.maxUploadBytes} remainingBytes={quotaState(me.user).remaining} resumable>
      <AppShell>
        <ErrorBoundary resetKey={loc.pathname}>
          <Suspense fallback={<PageLoading />}>
            <Routes>
              <Route index element={<DrivePage />} />
              <Route path="folders/:folderId" element={<DrivePage />} />
              <Route path="shared" element={<SharedPage />} />
              <Route path="trash" element={<TrashPage />} />
              <Route path="search" element={<SearchPage />} />
              <Route path="settings" element={<SettingsPage />} />
              <Route path="admin/*" element={me.user.role === "admin" ? <AdminRoutes /> : <Navigate to="/" replace />} />
              <Route
                path="*"
                element={
                  <>
                    <TopBar title={t("Page not found")} />
                    <EmptyState icon={<FileQuestion />} title={t("There is nothing at this address")}>
                      <Button asChild variant="outline">
                        <Link to="/">{t("Go to My Drive")}</Link>
                      </Button>
                    </EmptyState>
                  </>
                }
              />
            </Routes>
          </Suspense>
        </ErrorBoundary>
      </AppShell>
    </UploadProvider>
  );
}

function LoginRoute() {
  const { state } = useAuth();
  if (state.status === "ready") return <Navigate to="/" replace />;
  return <LoginPage />;
}

export function App() {
  // Subscribing here re-renders the whole tree when the language changes, without remounting (uploads and dialogs keep their state).
  useLocale();
  return (
    <BrowserRouter>
      <AuthProvider>
        <TooltipProvider delayDuration={300}>
        <ReauthProvider>
        <Routes>
          <Route path="/login" element={<LoginRoute />} />
          <Route path="/not-authorized" element={<NotAuthorizedPage />} />
          <Route path="/mfa" element={<MfaPage />} />
          <Route path="/invite/:token" element={<InvitePage />} />
          <Route path="/reset-password/:token" element={<ResetPasswordPage />} />
          <Route path="/*" element={<Protected />} />
        </Routes>
        <Toaster position="top-center" richColors closeButton mobileOffset={{ top: "calc(env(safe-area-inset-top) + 8px)" }} />
        </ReauthProvider>
        </TooltipProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}
