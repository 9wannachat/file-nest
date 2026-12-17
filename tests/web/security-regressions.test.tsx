import { act, createEvent, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { Toaster } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DriveItem, FileItem } from "@shared/types";
import { Protected } from "@/App";
import { AuthProvider, useAuth } from "@/auth";
import { TopBar } from "@/components/TopBar";
import { SidebarProvider } from "@/components/ui/sidebar";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useItemActions } from "@/components/useItemActions";
import { endItemDrag, startItemDrag } from "@/lib/dragItems";
import { api, ApiError } from "@/lib/api";
import { ThemeProvider } from "@/theme";

// The service worker module exists only in a Vite build.
vi.mock("@/pwa/usePwa", () => ({ useSwUpdate: () => ({ needRefresh: false, update: () => {}, dismiss: () => {} }) }));

const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
const ME = (id = "u") => ({
  user: { id, email: `${id}@example.test`, name: id, role: "member", quotaBytes: 1e9, usedBytes: 0, trashedBytes: 0 },
  csrfToken: "x",
  limits: { maxUploadBytes: 1e9 },
});
const file = (id: string, name: string): FileItem => ({
  id, kind: "file", name, size: 1, contentType: "text/plain", inline: true, folderId: null, createdAt: 0, updatedAt: 0, trashedAt: null,
  isOwner: true, owner: { id: "u", email: "u@example.test", name: "U" }, sharedWithCount: 0, hasPublicLink: false,
});

let calls: { method: string; path: string; body: string }[] = [];
let respond: (method: string, path: string) => Response | Promise<Response> | undefined;
beforeEach(() => {
  calls = [];
  respond = () => undefined;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const path = new URL(url, "http://localhost").pathname; // resolved the way the browser does
    calls.push({ method, path, body: String(init?.body ?? "") });
    const r = await respond(method, path);
    if (r) return r;
    if (path === "/api/me") return json(ME());
    if (path === "/api/uploads/resumable") return json({ uploads: [] });
    if (path === "/api/members") return json({ members: [] });
    return json({ folder: null, breadcrumb: [], folders: [], files: [], truncated: false });
  }));
});
afterEach(() => vi.unstubAllGlobals());

function Login() {
  return <p>login {JSON.stringify(useLocation().state)}</p>;
}
const renderApp = (at: string) =>
  render(
    <MemoryRouter initialEntries={[at]}>
      <ThemeProvider>
        <AuthProvider>
          <TooltipProvider>
            <Routes>
              <Route path="/login" element={<Login />} />
              <Route path="/*" element={<Protected />} />
            </Routes>
            <Toaster />
            <SignOut />
          </TooltipProvider>
        </AuthProvider>
      </ThemeProvider>
    </MemoryRouter>,
  );
function SignOut() {
  const { logout, refreshSilently } = useAuth();
  return (
    <>
      <button onClick={() => void logout()}>bye</button>
      <button onClick={refreshSilently}>silent</button>
    </>
  );
}

describe("request paths", () => {
  it("a crafted folder address never requests anything outside /api/folders", async () => {
    renderApp("/folders/..%2F..%2Fs%2Ftok%2Fdownload");
    await waitFor(() => expect(calls.some((c) => c.path.startsWith("/api/folders/"))).toBe(true));
    expect(calls.filter((c) => !c.path.startsWith("/api/"))).toEqual([]);
  });

  it("api() refuses ids that climb out of their path", async () => {
    for (const id of ["../../trash/empty?", "..", "%2e%2e/%2e%2e/trash"]) {
      await expect(api(`/api/files/${id}/trash`, { method: "POST" })).rejects.toBeInstanceOf(ApiError);
    }
    expect(calls).toEqual([]);
  });
});

describe("session", () => {
  it("a failed sign-out keeps the session on screen and says so", async () => {
    respond = (_m, p) => (p === "/auth/logout" ? Promise.reject(new TypeError("offline")) : undefined);
    renderApp("/");
    await screen.findByRole("heading", { name: "My Drive" });
    await userEvent.setup().click(screen.getByText("bye"));
    expect(await screen.findByText("Couldn’t sign out. You are still signed in.")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "My Drive" })).toBeInTheDocument();
  });

  it.each([
    ["/search?q=secret", "/"],
    ["/folders/f1?preview=x", "/"],
    ["/shared?preview=x", "/shared"],
  ])("signing out from %s hands only %s to the next person", async (at, from) => {
    renderApp(at);
    await screen.findByRole("heading", { level: 1 });
    await userEvent.setup().click(screen.getByText("bye"));
    expect(await screen.findByText(`login {"from":"${from}"}`)).toBeInTheDocument();
  });

  it("only an ended session signs out; a wrong code while confirming does not", async () => {
    renderApp("/");
    await screen.findByRole("heading", { name: "My Drive" });
    respond = () => json({ error: { code: "invalid_code", message: "no" } }, 401);
    await act(async () => void (await api("/api/account/reauth", { method: "POST" }).catch(() => {})));
    expect(screen.getByRole("heading", { name: "My Drive" })).toBeInTheDocument();
    respond = () => json({ error: { code: "unauthenticated", message: "Sign in required" } }, 401);
    await act(async () => void (await api("/api/shared").catch(() => {})));
    expect(await screen.findByText(/login .*"expired":true/)).toBeInTheDocument();
  });

  it("reloads instead of adopting another account from a different tab", async () => {
    const reload = vi.fn();
    vi.stubGlobal("location", { origin: "http://localhost", reload });
    renderApp("/");
    await screen.findByRole("heading", { name: "My Drive" });
    expect(reload).not.toHaveBeenCalled();
    respond = (_m, p) => (p === "/api/me" ? json(ME("other")) : undefined);
    await userEvent.setup().click(screen.getByText("silent"));
    await waitFor(() => expect(reload).toHaveBeenCalledOnce());
    expect(screen.queryByText("other@example.test")).toBeNull();
  });
});

describe("share dialog", () => {
  it("ignores a late response for the previous file", async () => {
    const sharing = (who: string, link = true) => ({
      fileId: who, visibility: link ? "public" : "private", members: [{ id: who, email: `${who}@example.test`, name: who, grantedAt: 0 }],
      publicLink: link ? { url: `http://localhost/s/${who}`, createdAt: 0, passwordProtected: false } : null,
      policy: { publicLinksEnabled: true, requirePassword: false },
    });
    let finish!: (r: Response) => void;
    respond = (m, p) => {
      if (m === "PUT") return new Promise((r) => (finish = r));
      if (p === "/api/files/A/sharing") return json(sharing("anna"));
      if (p === "/api/files/B/sharing") return json(sharing("bob"));
    };
    const [a, b] = [file("A", "a.txt"), file("B", "b.txt")];
    function Page() {
      const { share, dialogs } = useItemActions("drive", () => {}, [a, b]);
      return (
        <>
          <button onClick={() => share(a)}>A</button>
          <button onClick={() => share(b)}>B</button>
          {dialogs}
        </>
      );
    }
    render(
      <MemoryRouter>
        <AuthProvider>
          <TooltipProvider>
            <Page />
          </TooltipProvider>
        </AuthProvider>
      </MemoryRouter>,
    );
    const [openA, openB] = [screen.getByText("A"), screen.getByText("B")];
    fireEvent.click(openA);
    await screen.findByText("anna@example.test");
    fireEvent.click(screen.getByRole("button", { name: /Remove/ }));
    await waitFor(() => expect(finish).toBeDefined());
    fireEvent.click(openB);
    await screen.findByText("bob@example.test");
    await act(async () => finish(json(sharing("anna"))));
    expect(screen.getByText("bob@example.test")).toBeInTheDocument();
    expect(screen.queryByText("anna@example.test")).toBeNull();
  });
});

describe("breadcrumb drop", () => {
  it("dropping computer files never moves items left over from an earlier drag", () => {
    const onDropItems = vi.fn();
    render(
      <MemoryRouter>
        <TooltipProvider>
          <SidebarProvider>
            <TopBar title="Docs" crumbs={[{ id: null, label: "My Drive", to: "/" }]} onDropItems={onDropItems} />
          </SidebarProvider>
        </TooltipProvider>
      </MemoryRouter>,
    );
    const items: DriveItem[] = [file("A", "a.txt")];
    startItemDrag({ dataTransfer: { setData() {}, effectAllowed: "" } } as never, items); // its dragend never arrives
    const crumb = screen.getByRole("link", { name: "My Drive" });
    const drop = (types: string[]) => {
      const e = createEvent.drop(crumb);
      Object.defineProperty(e, "dataTransfer", { value: { types, files: [] } });
      fireEvent(crumb, e);
    };
    drop(["Files"]);
    expect(onDropItems).not.toHaveBeenCalled();
    drop(["application/x-filenest-items"]);
    expect(onDropItems).toHaveBeenCalledWith(items, null);
    endItemDrag();
  });
});
