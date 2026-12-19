import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FileItem } from "@shared/types";
import { SAVE_TO_PHOTOS_MAX_BYTES, SaveToPhotosButton } from "@/components/SaveToPhotos";
import { PreviewViewer } from "@/components/PreviewViewer";

const file = (o: Partial<FileItem> = {}): FileItem => ({
  id: "x1",
  kind: "file",
  name: "p.jpg",
  size: 3,
  contentType: "image/jpeg",
  inline: true,
  folderId: null,
  createdAt: 0,
  updatedAt: 0,
  trashedAt: null,
  isOwner: true,
  owner: { id: "u", email: "u@example.test", name: "U" },
  sharedWithCount: 0,
  hasPublicLink: false,
  ...o,
});

function stubShare(share = vi.fn(async (_d: ShareData) => {})) {
  Object.defineProperty(navigator, "canShare", { configurable: true, value: vi.fn(() => true) });
  Object.defineProperty(navigator, "share", { configurable: true, value: share });
  return share;
}

afterEach(() => {
  vi.unstubAllGlobals();
  // jsdom has neither; remove what the test added.
  delete (navigator as { canShare?: unknown }).canShare;
  delete (navigator as { share?: unknown }).share;
});

describe("SaveToPhotosButton", () => {
  it("fetches on the first tap and opens the share sheet with the real media type on the second", async () => {
    const share = stubShare();
    const fetcher = vi.fn(async (_u: string, _i?: RequestInit) => new Response(new Blob(["abc"]), { status: 200, headers: { "Content-Type": "application/octet-stream" } }));
    vi.stubGlobal("fetch", fetcher);
    const user = userEvent.setup();
    render(<SaveToPhotosButton file={file()} />);

    await user.click(screen.getByRole("button", { name: "Save to Photos" }));
    expect(fetcher).toHaveBeenCalledWith("/api/files/x1/download", expect.objectContaining({ credentials: "same-origin", cache: "no-store" }));
    expect(share).not.toHaveBeenCalled();

    await user.click(await screen.findByRole("button", { name: "Tap to save to Photos" }));
    expect(share).toHaveBeenCalledOnce();
    const shared = share.mock.calls[0]![0].files![0]!;
    expect(shared.name).toBe("p.jpg");
    expect(shared.type).toBe("image/jpeg");
    expect(await screen.findByRole("button", { name: "Save to Photos" })).toBeInTheDocument();
  });

  it("keeps the file ready when the share sheet is dismissed", async () => {
    stubShare(vi.fn(async () => Promise.reject(new DOMException("x", "AbortError"))));
    vi.stubGlobal("fetch", vi.fn(async () => new Response("abc")));
    const user = userEvent.setup();
    render(<SaveToPhotosButton file={file()} />);
    await user.click(screen.getByRole("button", { name: "Save to Photos" }));
    await user.click(await screen.findByRole("button", { name: "Tap to save to Photos" }));
    expect(screen.getByRole("button", { name: "Tap to save to Photos" })).toBeInTheDocument();
  });

  it("goes back to idle when the server refuses the file", async () => {
    stubShare();
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 404 })));
    const user = userEvent.setup();
    render(<SaveToPhotosButton file={file()} />);
    await user.click(screen.getByRole("button", { name: "Save to Photos" }));
    expect(await screen.findByRole("button", { name: "Save to Photos" })).toBeEnabled();
  });

  it("is hidden for non-media, oversized files, and browsers that can't share files", () => {
    const { rerender } = render(<SaveToPhotosButton file={file()} />);
    expect(screen.queryByRole("button")).toBeNull(); // no navigator.canShare in jsdom
    stubShare();
    rerender(<SaveToPhotosButton file={file({ name: "a.pdf", contentType: "application/pdf" })} />);
    expect(screen.queryByRole("button")).toBeNull();
    rerender(<SaveToPhotosButton file={file({ name: "v.mov", contentType: "video/quicktime", size: SAVE_TO_PHOTOS_MAX_BYTES + 1 })} />);
    expect(screen.queryByRole("button")).toBeNull();
    rerender(<SaveToPhotosButton file={file({ name: "v.mov", contentType: "video/quicktime" })} />);
    expect(screen.getByRole("button", { name: "Save to Photos" })).toBeInTheDocument();
  });

  it("appears in the preview header next to Download", () => {
    stubShare();
    render(<PreviewViewer file={file()} onClose={() => {}} />);
    expect(screen.getByRole("button", { name: "Save to Photos" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Download" })).toBeInTheDocument();
  });
});
