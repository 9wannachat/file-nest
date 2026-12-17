import { useState, type ReactNode } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { t } from "@/i18n";
import { promptInstall, useInstall, type InstallGuide } from "@/pwa/install";

/** "Install app" entry: the browser's own dialog when it has one, else steps for this browser. */
export function useInstallAction() {
  const { canPrompt, guide } = useInstall();
  const [open, setOpen] = useState(false);
  return {
    available: canPrompt || !!guide,
    start: () => (canPrompt ? void promptInstall() : setOpen(true)),
    dialog: { open, guide, onOpenChange: setOpen },
  };
}

function steps(guide: InstallGuide): { description: string; steps: ReactNode[] } {
  if (guide === "ios")
    return {
      description: t("Add FileNest to your Home Screen."),
      steps: [t("Open the browser’s Share menu."), t("Choose “Add to Home Screen”."), t("Tap “Add”, then open FileNest from your Home Screen.")],
    };
  if (guide === "mac-safari")
    return { description: t("Add FileNest to your Dock."), steps: [t("In Safari’s menu bar, open File."), t("Choose “Add to Dock”, then “Add”.")] };
  return {
    description: t("Add FileNest to your Home Screen."),
    steps: [t("Open the browser menu."), t("Choose “Install app” or “Add to Home screen”.")],
  };
}

export function InstallGuideDialog({ open, guide, onOpenChange }: { open: boolean; guide: InstallGuide | null; onOpenChange: (o: boolean) => void }) {
  if (!guide) return null;
  const s = steps(guide);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="md:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("Install FileNest")}</DialogTitle>
          <DialogDescription>{s.description}</DialogDescription>
        </DialogHeader>
        <ol className="list-decimal space-y-2 pl-5 text-sm">
          {s.steps.map((x, i) => (
            <li key={i}>{x}</li>
          ))}
        </ol>
      </DialogContent>
    </Dialog>
  );
}
