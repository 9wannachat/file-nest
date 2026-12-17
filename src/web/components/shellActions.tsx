import { createContext, useContext, useMemo, useRef, useState, type ReactNode } from "react";
import { useLocation } from "react-router";
import { toast } from "sonner";
import { useAuth } from "@/auth";
import { ConfirmDialog, NameDialog } from "@/components/dialogs";
import { t } from "@/i18n";
import { api } from "@/lib/api";
import { useEvent, useOnline } from "@/lib/hooks";
import { useActiveUploads, useUploadActions } from "@/upload/UploadProvider";

/** Fired when a folder's contents changed outside the list that shows it. */
export const FOLDER_CHANGED_EVENT = "filenest:folder-changed";

interface ShellActions {
  /** Open the file picker; files go to the folder on screen (My Drive elsewhere). */
  pickFiles: () => void;
  upload: (files: FileList | File[] | null) => void;
  newFolder: () => void;
  /** Sign out; asks first while uploads are running. */
  signOut: () => void;
}

const Ctx = createContext<ShellActions | null>(null);

export function useShellActions() {
  const c = useContext(Ctx);
  if (!c) throw new Error("useShellActions outside ShellActionsProvider");
  return c;
}

/** Create / upload / sign-out actions shared by the top bar, bottom navigation, menus and drop area. */
export function ShellActionsProvider({ children }: { children: ReactNode }) {
  const { logout } = useAuth();
  const { enqueue } = useUploadActions();
  const active = useActiveUploads();
  const online = useOnline();
  const folderId = /^\/folders\/([^/]+)/.exec(useLocation().pathname)?.[1] ?? null;
  const input = useRef<HTMLInputElement>(null);
  const [naming, setNaming] = useState(false);
  const [leaving, setLeaving] = useState(false);

  const pickFiles = useEvent(() => input.current?.click());
  const newFolder = useEvent(() => setNaming(true));
  const upload = useEvent((files: FileList | File[] | null) => {
    if (!files?.length) return;
    if (!online) return void toast.error(t("You are offline. Connect to the internet to upload."));
    enqueue(files, folderId);
  });
  const signOut = useEvent(() => (active ? setLeaving(true) : void logout()));
  const value = useMemo(() => ({ pickFiles, upload, newFolder, signOut }), [pickFiles, upload, newFolder, signOut]);

  return (
    <Ctx.Provider value={value}>
      <input
        ref={input}
        type="file"
        multiple
        className="hidden"
        aria-hidden
        tabIndex={-1}
        onChange={(e) => {
          upload(e.target.files);
          e.target.value = "";
        }}
      />
      {children}
      <NameDialog
        open={naming}
        title={t("New folder")}
        initial={t("Untitled folder")}
        submitLabel={t("Create")}
        onClose={() => setNaming(false)}
        onSubmit={async (name) => {
          await api("/api/folders", { method: "POST", body: { name, parentId: folderId } });
          toast.success(t("Created “{name}”", { name }));
          window.dispatchEvent(new CustomEvent(FOLDER_CHANGED_EVENT, { detail: { folderId } }));
        }}
      />
      <ConfirmDialog
        open={leaving}
        title={t("Uploads are still running")}
        body={t("Signing out stops them. Large files can be continued later by choosing the same file again.")}
        confirmLabel={t("Sign out")}
        destructive
        onClose={() => setLeaving(false)}
        onConfirm={logout}
      />
    </Ctx.Provider>
  );
}
