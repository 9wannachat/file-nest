import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FileItem } from "@shared/types";
import { PreviewViewer } from "@/components/PreviewViewer";

const file = (o: Partial<FileItem>): FileItem => ({
  id: "x1",
  kind: "file",
  name: "a.pdf",
  size: 1,
  contentType: "application/pdf",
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

afterEach(() => vi.unstubAllGlobals());

describe("PreviewViewer", () => {
  it("shows an error instead of an empty frame when the server refuses the file", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 404 })));
    render(<PreviewViewer file={file({})} onClose={() => {}} />);
    expect(await screen.findByText("Preview couldn’t be loaded")).toBeInTheDocument();
    expect(document.querySelector("iframe")).toBeNull();
    expect(screen.getByRole("link", { name: "Download" })).toHaveAttribute("href", "/api/files/x1/download");
  });

  it("loads documents from the app origin only, and checks them without caching", async () => {
    const fetcher = vi.fn(async (_url: string, _init?: RequestInit) => new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetcher);
    render(<PreviewViewer file={file({})} onClose={() => {}} />);
    expect(await screen.findByTitle("a.pdf")).toHaveAttribute("src", "/api/files/x1/preview");
    expect(fetcher.mock.calls[0]).toEqual(["/api/files/x1/preview", expect.objectContaining({ method: "HEAD", cache: "no-store" })]);
  });

  it("reports an image that fails to load", () => {
    render(<PreviewViewer file={file({ name: "p.png", contentType: "image/png" })} onClose={() => {}} />);
    fireEvent.error(screen.getByRole("img", { hidden: true, name: "p.png" }));
    expect(screen.getByText("Preview couldn’t be loaded")).toBeInTheDocument();
  });

  it("requests nothing for types without a preview, and Space closes", async () => {
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    const onClose = vi.fn();
    render(<PreviewViewer file={file({ name: "a.zip", contentType: "application/zip", inline: false })} onClose={onClose} />);
    expect(screen.getByText("No preview for this file type")).toBeInTheDocument();
    expect(fetcher).not.toHaveBeenCalled();
    await userEvent.setup().keyboard(" ");
    expect(onClose).toHaveBeenCalledOnce();
  });
});
