import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "@/App";
import { ThemeProvider } from "@/theme";

// Pulls in a virtual module that only exists in the real build.
vi.mock("@/pwa/usePwa", () => ({ useSwUpdate: () => ({}) }));

const ME = {
  user: { id: "u", email: "u@example.test", name: "U", role: "member", quotaBytes: 1e9, usedBytes: 0, trashedBytes: 0 },
  csrfToken: "csrf",
  limits: { maxUploadBytes: 1e9 },
};
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "Content-Type": "application/json" } });
let posted: unknown[] = [];
let request: () => Response;
let signedIn = true;

beforeEach(() => {
  posted = [];
  signedIn = true;
  request = () => json({ clientName: "Claude", redirectHost: "claude.ai", loopback: false, scopes: ["files:read", "files:write"] });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/me") return signedIn ? json(ME) : json({ error: { code: "unauthenticated", message: "x" } }, 401);
      if (url === "/auth/config") return json({ google: true, microsoft: false, github: false, password: false, registration: "invite" });
      if (url.startsWith("/api/oauth/requests/")) {
        if (init?.method !== "POST") return request();
        posted.push(JSON.parse(init.body as string));
        return json({ error: { code: "connect_expired", message: "This connection request has expired. Start again from your app." } }, 410);
      }
      return json({});
    }),
  );
  history.replaceState(null, "", "/connect?request=abc");
});
afterEach(() => {
  vi.unstubAllGlobals();
  history.replaceState(null, "", "/");
});

const show = () =>
  render(
    <ThemeProvider>
      <App />
    </ThemeProvider>,
  );

describe("connect (OAuth consent) page", () => {
  it("shows who asks and for what; the member can withhold uploads; errors are shown", async () => {
    show();
    expect(await screen.findByRole("heading", { name: "Connect Claude?" })).toBeInTheDocument();
    expect(screen.getByText("An app at claude.ai wants to use your FileNest.")).toBeInTheDocument();
    expect(screen.getByText(/Signed in as u@example.test/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("checkbox", { name: "Upload files and create folders" }));
    await userEvent.click(screen.getByRole("button", { name: "Allow" }));
    expect(await screen.findByText(/has expired/)).toBeInTheDocument();
    expect(posted).toEqual([{ approve: true, write: false }]);
  });

  it("read-only requests offer no upload choice", async () => {
    request = () => json({ clientName: "R", redirectHost: "localhost:1", loopback: true, scopes: ["files:read"] });
    show();
    expect(await screen.findByText("An app on this device wants to use your FileNest.")).toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("signed out: sign-in keeps the request", async () => {
    signedIn = false;
    show();
    const link = await screen.findByRole("link", { name: /Continue with Google/ });
    expect(link).toHaveAttribute("href", `/auth/login?return_to=${encodeURIComponent("/connect?request=abc")}`);
  });

  it("an invalid app gets an explanation, never a consent button", async () => {
    history.replaceState(null, "", "/connect?error=invalid_client");
    show();
    expect(await screen.findByRole("heading", { name: "Can’t connect this app" })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("button", { name: "Allow" })).toBeNull());
  });
});
