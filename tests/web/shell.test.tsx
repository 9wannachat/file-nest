import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "@/auth";
import { ShellActionsProvider, useShellActions } from "@/components/shellActions";
import { SidebarProvider } from "@/components/ui/sidebar";
import { TooltipProvider } from "@/components/ui/tooltip";
import { setLocale } from "@/i18n";
import { DrivePage } from "@/pages/DrivePage";
import { installGuide, promptInstall, useInstall } from "@/pwa/install";
import { UploadProvider, useUploads } from "@/upload/UploadProvider";

const ME = {
  user: { id: "u", email: "u@example.test", name: "U", role: "member", quotaBytes: 1e9, usedBytes: 0, trashedBytes: 0 },
  csrfToken: "csrf",
  limits: { maxUploadBytes: 1e9 },
};
const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200, headers: { "Content-Type": "application/json" } });
let calls: string[] = [];
let createUpload: () => Promise<Response>;

beforeEach(() => {
  calls = [];
  createUpload = () => new Promise(() => {}); // stays in flight
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push(`${init?.method ?? "GET"} ${url}`);
      if (url === "/api/me") return json(ME);
      if (url.startsWith("/api/folders")) return json({ folder: null, breadcrumb: [], folders: [], files: [], truncated: false });
      if (url === "/api/uploads/resumable") return json({ uploads: [] });
      if (url === "/api/uploads") return createUpload();
      return json({});
    }),
  );
});
afterEach(() => {
  setLocale("en");
  vi.unstubAllGlobals();
});

const App = ({ children }: { children: React.ReactNode }) => (
  <MemoryRouter>
    <AuthProvider>
      <UploadProvider maxBytes={1e9}>
        <TooltipProvider>
          <SidebarProvider>
            <ShellActionsProvider>{children}</ShellActionsProvider>
          </SidebarProvider>
        </TooltipProvider>
      </UploadProvider>
    </AuthProvider>
  </MemoryRouter>
);

describe("drag and drop upload", () => {
  it("shows the drop area in Thai too (the DOM type is always \"Files\")", async () => {
    setLocale("th");
    render(
      <App>
        <Routes>
          <Route index element={<DrivePage />} />
        </Routes>
      </App>,
    );
    const heading = await screen.findByRole("heading", { name: "ไดรฟ์ของฉัน" });
    fireEvent.dragEnter(heading, { dataTransfer: { types: ["Files"], files: [] } });
    expect(screen.getByText("วางเพื่ออัปโหลดไปที่ ไดรฟ์ของฉัน")).toBeInTheDocument();
    fireEvent.dragLeave(heading, { dataTransfer: { types: ["Files"], files: [] } });
    expect(screen.queryByText("วางเพื่ออัปโหลดไปที่ ไดรฟ์ของฉัน")).toBeNull();
  });
});

describe("signing out while uploading", () => {
  function Probe() {
    const { signOut, upload } = useShellActions();
    const { active } = useUploads();
    return (
      <>
        <p>active {active}</p>
        <button onClick={() => upload([new File(["x"], "x.txt")])}>upload</button>
        <button onClick={signOut}>leave</button>
      </>
    );
  }

  it("asks first, and signs out only after confirming", async () => {
    const user = userEvent.setup();
    render(
      <App>
        <Probe />
      </App>,
    );
    await user.click(await screen.findByText("upload"));
    await screen.findByText("active 1");
    await user.click(screen.getByText("leave"));
    expect(await screen.findByRole("alertdialog", { name: "Uploads are still running" })).toBeInTheDocument();
    expect(calls).not.toContain("POST /auth/logout");
    await user.click(screen.getByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(calls).toContain("POST /auth/logout"));
  });

  it("signs out directly when nothing is uploading", async () => {
    const user = userEvent.setup();
    render(
      <App>
        <Probe />
      </App>,
    );
    await user.click(await screen.findByText("leave"));
    await waitFor(() => expect(calls).toContain("POST /auth/logout"));
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });
});

describe("install", () => {
  it("keeps an install event that fired before any component was mounted", async () => {
    const prompt = vi.fn(async () => {});
    window.dispatchEvent(Object.assign(new Event("beforeinstallprompt", { cancelable: true }), { prompt, userChoice: Promise.resolve({ outcome: "dismissed" }) }));
    function Probe() {
      return <p>{useInstall().canPrompt ? "can install" : "cannot"}</p>;
    }
    render(<Probe />);
    expect(screen.getByText("can install")).toBeInTheDocument();
    await act(() => promptInstall());
    expect(prompt).toHaveBeenCalledOnce();
    expect(screen.getByText("cannot")).toBeInTheDocument(); // an event works once
  });

  it("picks instructions per platform", () => {
    const mac = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)";
    expect(installGuide("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)", 5)).toBe("ios");
    expect(installGuide(`${mac} Version/18.0 Safari/605.1.15`, 5)).toBe("ios"); // iPadOS
    expect(installGuide(`${mac} Version/18.0 Safari/605.1.15`, 0)).toBe("mac-safari");
    expect(installGuide(`${mac} Version/16.4 Safari/605.1.15`, 0)).toBeNull();
    expect(installGuide(`${mac} Chrome/140.0.0.0 Safari/537.36`, 0)).toBeNull();
    expect(installGuide("Mozilla/5.0 (Linux; Android 15) Chrome/140 Mobile", 5)).toBe("android");
  });
});
