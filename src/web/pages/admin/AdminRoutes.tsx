import { Route, Routes } from "react-router";
import { AdminLayout } from "./AdminLayout";
import { AdminSettingsPage } from "./AdminSettingsPage";
import { AuditPage } from "./AuditPage";
import { InvitationsPage } from "./InvitationsPage";
import { MemberDetailPage } from "./MemberDetailPage";
import { MembersPage } from "./MembersPage";
import { OverviewPage } from "./OverviewPage";
import { PublicLinksPage } from "./PublicLinksPage";
import { StoragePage } from "./StoragePage";
import { UsagePage } from "./UsagePage";

/** Admin Console, loaded on demand. Access is enforced by the Worker, not by this bundle. */
export default function AdminRoutes() {
  return (
    <Routes>
      <Route element={<AdminLayout />}>
        <Route index element={<OverviewPage />} />
        <Route path="members" element={<MembersPage />} />
        <Route path="members/:id" element={<MemberDetailPage />} />
        <Route path="usage" element={<UsagePage />} />
        <Route path="invitations" element={<InvitationsPage />} />
        <Route path="links" element={<PublicLinksPage />} />
        <Route path="settings" element={<AdminSettingsPage />} />
        <Route path="storage" element={<StoragePage />} />
        <Route path="audit" element={<AuditPage />} />
      </Route>
    </Routes>
  );
}
