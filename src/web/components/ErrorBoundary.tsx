import { Component, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { t } from "@/i18n";

/** After an update the old code files are gone from the server: only a reload helps. */
const isChunkError = (e: Error) => /dynamically imported module|module script|Failed to fetch|ChunkLoad/i.test(e.message);

/**
 * Keeps one broken screen from blanking the whole app (and stopping uploads).
 * Changing `resetKey` (the current path) clears the error.
 */
export class ErrorBoundary extends Component<{ children: ReactNode; resetKey?: string }, { error: Error | null }> {
  override state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  override componentDidUpdate(prev: { resetKey?: string }) {
    if (this.state.error && prev.resetKey !== this.props.resetKey) this.setState({ error: null });
  }

  override render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    const chunk = isChunkError(error);
    return (
      <div role="alert" className="flex min-h-full flex-col items-center justify-center gap-3 px-6 py-16 text-center">
        <h1 className="text-lg font-semibold">{chunk ? t("This page couldn’t be loaded") : t("Something went wrong on this page")}</h1>
        <p className="max-w-sm text-sm text-muted-foreground">
          {chunk ? t("Check your connection, then reload. FileNest may also have been updated.") : t("Your files are not affected. Try again, or reload the app.")}
        </p>
        <div className="flex gap-2">
          {chunk ? null : (
            <Button variant="outline" onClick={() => this.setState({ error: null })}>
              {t("Try again")}
            </Button>
          )}
          <Button onClick={() => location.reload()}>{t("Reload")}</Button>
        </div>
      </div>
    );
  }
}
