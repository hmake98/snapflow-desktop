import React, { useState, useEffect, useCallback } from "react";
import { Button } from "../ui/Button";
import { useStore } from "../../store/useStore";
import type { Workspace, Tenant } from "../../types";

// ─── Types ────────────────────────────────────────────────────────────────────

interface WorkspacesSectionProps {
  tenant: Tenant;
}

type ModalMode = "add" | "edit" | null;

interface WorkspaceFormState {
  name: string;
  description: string;
}

type ConfirmDeleteState = { id: string; name: string } | null;

// ─── Main WorkspacesSection ───────────────────────────────────────────────────

export const WorkspacesSection: React.FC<WorkspacesSectionProps> = ({
  tenant,
}) => {
  const { activeWorkspace, setActiveWorkspace, triggerWorkspaceRefresh } =
    useStore();

  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalMode, setModalMode] = useState<ModalMode>(null);
  const [editTarget, setEditTarget] = useState<Workspace | null>(null);
  const [form, setForm] = useState<WorkspaceFormState>({
    name: "",
    description: "",
  });
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<ConfirmDeleteState>(null);
  const [deleting, setDeleting] = useState(false);

  // Tenant editing
  const [editingTenant, setEditingTenant] = useState(false);
  const [tenantName, setTenantName] = useState(tenant.name);
  const [tenantDisplayName, setTenantDisplayName] = useState(tenant.name);
  const [tenantDisplaySlug, setTenantDisplaySlug] = useState(tenant.slug);
  const [savingTenant, setSavingTenant] = useState(false);

  const loadWorkspaces = useCallback(async () => {
    setLoading(true);
    try {
      const r = await window.api.listWorkspaces(tenant.id);
      if (r.success) setWorkspaces(r.data ?? []);
    } finally {
      setLoading(false);
    }
  }, [tenant.id]);

  useEffect(() => {
    loadWorkspaces();
  }, [loadWorkspaces]);

  const openAdd = () => {
    setForm({ name: "", description: "" });
    setEditTarget(null);
    setModalMode("add");
  };

  const openEdit = (ws: Workspace) => {
    setForm({ name: ws.name, description: ws.description ?? "" });
    setEditTarget(ws);
    setModalMode("edit");
  };

  const closeModal = () => {
    setModalMode(null);
    setEditTarget(null);
  };

  const handleSaveTenant = async () => {
    if (!tenantName.trim()) return;
    setSavingTenant(true);
    try {
      const r = await window.api.updateTenant(tenant.id, tenantName.trim());
      if (r.success) {
        window.api.showNotification("Saved", "Organization name updated");
        setTenantDisplayName(r.data?.name ?? tenantName.trim());
        setTenantDisplaySlug(r.data?.slug ?? tenantDisplaySlug);
        setEditingTenant(false);
        triggerWorkspaceRefresh();
      } else {
        window.api.showNotification(
          "Error",
          r.error ?? "Failed to update organization"
        );
      }
    } catch {
      window.api.showNotification("Error", "Failed to update organization");
    } finally {
      setSavingTenant(false);
    }
  };

  const handleSaveWorkspace = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) return;
    setSaving(true);
    try {
      if (modalMode === "add") {
        const r = await window.api.createWorkspace(
          tenant.id,
          form.name.trim(),
          form.description.trim() || undefined
        );
        if (r.success) {
          window.api.showNotification(
            "Workspace Created",
            `Workspace "${form.name}" created`
          );
          setWorkspaces((p) => [r.data, ...p]);
          closeModal();
          triggerWorkspaceRefresh();
        } else {
          window.api.showNotification(
            "Error",
            r.error ?? "Failed to create workspace"
          );
        }
      } else if (modalMode === "edit" && editTarget) {
        const r = await window.api.updateWorkspace(
          editTarget.id,
          form.name.trim(),
          form.description.trim()
        );
        if (r.success) {
          window.api.showNotification(
            "Workspace Updated",
            "Workspace updated successfully"
          );
          setWorkspaces((p) =>
            p.map((w) => (w.id === editTarget.id ? r.data : w))
          );
          if (activeWorkspace?.id === editTarget.id) {
            setActiveWorkspace({ ...activeWorkspace, ...r.data });
          }
          closeModal();
          triggerWorkspaceRefresh();
        } else {
          window.api.showNotification(
            "Error",
            r.error ?? "Failed to update workspace"
          );
        }
      }
    } catch {
      window.api.showNotification("Error", "Failed to save workspace");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!confirmDelete) return;
    setDeleting(true);
    try {
      const r = await window.api.deleteWorkspace(confirmDelete.id);
      if (r.success) {
        window.api.showNotification(
          "Workspace Deleted",
          `Workspace "${confirmDelete.name}" deleted`
        );
        setWorkspaces((p) => p.filter((w) => w.id !== confirmDelete.id));
        setConfirmDelete(null);
        triggerWorkspaceRefresh();
      } else {
        window.api.showNotification(
          "Error",
          r.error ?? "Failed to delete workspace"
        );
      }
    } catch {
      window.api.showNotification("Error", "Failed to delete workspace");
    } finally {
      setDeleting(false);
    }
  };

  const formatDate = (d: string) => {
    try {
      return new Date(d).toLocaleDateString("en-US", {
        year: "numeric",
        month: "short",
        day: "numeric",
      });
    } catch {
      return "—";
    }
  };

  return (
    <div className="max-w-3xl space-y-3">
      {/* ── Organization card ─────────────────────────────────────────────── */}
      <div className="bg-gray-900 border border-gray-800 rounded-md overflow-hidden">
        <div className="flex items-center justify-between px-4 py-2.5 border-b border-gray-800">
          <span className="text-sm font-semibold text-gray-400 uppercase tracking-wide">
            Organization
          </span>
          {!editingTenant && (
            <button
              onClick={() => {
                setTenantName(tenantDisplayName);
                setEditingTenant(true);
              }}
              className="text-xs text-gray-500 hover:text-gray-200 transition-colors"
            >
              Edit
            </button>
          )}
        </div>

        <div className="px-4 py-3">
          {editingTenant ? (
            <div className="space-y-3">
              <div>
                <label className="block text-sm font-medium text-gray-400 mb-1.5">
                  Organization Name
                </label>
                <input
                  autoFocus
                  type="text"
                  value={tenantName}
                  onChange={(e) => setTenantName(e.target.value)}
                  className="w-full h-9 px-3 bg-gray-900 border border-gray-800 rounded-lg text-sm text-gray-100 focus:outline-none focus:border-blue-500/70 transition-all"
                  placeholder="Organization name"
                />
              </div>
              <div className="flex items-center gap-2">
                <Button
                  variant="primary"
                  size="sm"
                  disabled={savingTenant || !tenantName.trim()}
                  onClick={handleSaveTenant}
                >
                  {savingTenant ? "Saving…" : "Save"}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={savingTenant}
                  onClick={() => setEditingTenant(false)}
                >
                  Cancel
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-3">
              <div className="w-8 h-8 bg-blue-600/15 border border-blue-500/25 rounded-lg flex items-center justify-center flex-shrink-0">
                <svg
                  className="w-4 h-4 text-blue-400"
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-5 10v-5a1 1 0 011-1h2a1 1 0 011 1v5m-4 0h4"
                  />
                </svg>
              </div>
              <div className="min-w-0">
                <p className="text-sm font-medium text-gray-100 truncate">
                  {tenantDisplayName}
                </p>
                <p className="text-2xs text-gray-500 font-mono truncate">
                  {tenantDisplaySlug}
                </p>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* ── Workspaces card ────────────────────────────────────────────────── */}
      <div className="bg-gray-900 border border-gray-800 rounded-md overflow-hidden">
        <div className="flex items-center justify-between px-4 py-2.5 border-b border-gray-800">
          <div className="flex items-center gap-2">
            <span className="text-sm font-semibold text-gray-400 uppercase tracking-wide">
              Workspaces
            </span>
            <span className="text-2xs text-gray-600 normal-case font-normal">
              {workspaces.length} total
            </span>
          </div>
          <button
            onClick={openAdd}
            className="flex items-center gap-1 text-xs text-gray-500 hover:text-gray-200 transition-colors"
          >
            <svg
              className="w-3 h-3"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M12 4v16m8-8H4"
              />
            </svg>
            Add Workspace
          </button>
        </div>

        {loading ? (
          <div className="p-4 space-y-2">
            {[...Array(2)].map((_, i) => (
              <div
                key={i}
                className="animate-pulse flex items-center gap-3 p-3 rounded-lg bg-gray-900/40"
              >
                <div className="w-8 h-8 rounded-md bg-gray-700" />
                <div className="flex-1 space-y-1.5">
                  <div className="h-3 bg-gray-700 rounded w-1/3" />
                  <div className="h-2.5 bg-gray-700 rounded w-1/2" />
                </div>
              </div>
            ))}
          </div>
        ) : workspaces.length === 0 ? (
          <div className="p-8 text-center">
            <div className="w-10 h-10 bg-gray-700/40 rounded-lg flex items-center justify-center mx-auto mb-3">
              <svg
                className="w-5 h-5 text-gray-500"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z"
                />
              </svg>
            </div>
            <p className="text-sm font-medium text-gray-400">
              No workspaces yet
            </p>
            <p className="text-xs text-gray-600 mt-0.5">
              Create a workspace to get started.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-gray-800">
            {workspaces.map((ws) => (
              <div
                key={ws.id}
                className="flex items-center gap-3 px-4 py-3 hover:bg-gray-800 transition-colors"
              >
                <div className="w-8 h-8 bg-indigo-600/15 border border-indigo-500/25 rounded-lg flex items-center justify-center flex-shrink-0">
                  <svg
                    className="w-4 h-4 text-indigo-400"
                    fill="none"
                    stroke="currentColor"
                    viewBox="0 0 24 24"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={2}
                      d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z"
                    />
                  </svg>
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-gray-100 truncate">
                    {ws.name}
                  </p>
                  {ws.description ? (
                    <p className="text-xs text-gray-500 truncate">
                      {ws.description}
                    </p>
                  ) : (
                    <p className="text-2xs text-gray-600 font-mono truncate">
                      {ws.slug} · {formatDate(ws.createdAt)}
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-0.5 flex-shrink-0">
                  <button
                    onClick={() => openEdit(ws)}
                    className="w-7 h-7 rounded-md text-gray-500 hover:text-gray-100 hover:bg-gray-700/60 flex items-center justify-center transition-all"
                    title="Edit workspace"
                  >
                    <svg
                      className="w-3.5 h-3.5"
                      fill="none"
                      stroke="currentColor"
                      viewBox="0 0 24 24"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth={2}
                        d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"
                      />
                    </svg>
                  </button>
                  <button
                    onClick={() =>
                      setConfirmDelete({ id: ws.id, name: ws.name })
                    }
                    className="w-7 h-7 rounded-md text-gray-600 hover:text-red-400 hover:bg-red-500/10 flex items-center justify-center transition-all"
                    title="Delete workspace"
                  >
                    <svg
                      className="w-3.5 h-3.5"
                      fill="none"
                      stroke="currentColor"
                      viewBox="0 0 24 24"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth={2}
                        d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"
                      />
                    </svg>
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* ── Add / Edit Workspace Modal ────────────────────────────────────── */}
      {modalMode && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-gray-950/80">
          <div className="bg-gray-900 border border-gray-700/50 rounded-xl w-full max-w-md mx-4 shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-4 py-2.5 border-b border-gray-800">
              <span className="text-sm font-semibold text-gray-400 uppercase tracking-wide">
                {modalMode === "add" ? "Create Workspace" : "Edit Workspace"}
              </span>
              <button
                onClick={closeModal}
                className="w-7 h-7 rounded-md text-gray-500 hover:text-gray-200 hover:bg-gray-800 flex items-center justify-center transition-all"
              >
                <svg
                  className="w-4 h-4"
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M6 18L18 6M6 6l12 12"
                  />
                </svg>
              </button>
            </div>

            <form onSubmit={handleSaveWorkspace} className="p-4 space-y-3">
              <div>
                <label className="block text-sm font-medium text-gray-400 mb-1.5">
                  Name *
                </label>
                <input
                  autoFocus
                  required
                  type="text"
                  value={form.name}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, name: e.target.value }))
                  }
                  className="w-full h-9 px-3 bg-gray-900 border border-gray-800 rounded-lg text-sm text-gray-100 placeholder-gray-500 focus:outline-none focus:border-blue-500/70 transition-all"
                  placeholder="e.g. Mobile Team"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-400 mb-1.5">
                  Description
                </label>
                <textarea
                  rows={3}
                  value={form.description}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, description: e.target.value }))
                  }
                  className="w-full px-3 py-2 bg-gray-900 border border-gray-800 rounded-lg text-sm text-gray-100 placeholder-gray-500 focus:outline-none focus:border-blue-500/70 transition-all resize-none"
                  placeholder="Optional description"
                />
              </div>
              <div className="flex gap-2 justify-end pt-1">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={closeModal}
                  disabled={saving}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  variant="primary"
                  size="sm"
                  disabled={saving || !form.name.trim()}
                >
                  {saving
                    ? "Saving…"
                    : modalMode === "add"
                      ? "Create"
                      : "Save Changes"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── Delete Confirmation Modal ──────────────────────────────────────── */}
      {confirmDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-gray-950/80">
          <div className="bg-gray-900 border border-gray-700/50 rounded-xl w-full max-w-sm mx-4 shadow-2xl overflow-hidden">
            <div className="flex items-center px-4 py-2.5 border-b border-gray-800">
              <span className="text-sm font-semibold text-gray-400 uppercase tracking-wide">
                Delete Workspace
              </span>
            </div>
            <div className="p-4">
              <div className="flex items-start gap-3 mb-4">
                <div className="w-8 h-8 bg-red-500/15 border border-red-500/25 rounded-lg flex items-center justify-center flex-shrink-0">
                  <svg
                    className="w-4 h-4 text-red-400"
                    fill="none"
                    stroke="currentColor"
                    viewBox="0 0 24 24"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={2}
                      d="M12 9v2m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z"
                    />
                  </svg>
                </div>
                <p className="text-sm text-gray-300 leading-relaxed">
                  <span className="font-medium text-gray-100">
                    {confirmDelete.name}
                  </span>{" "}
                  and all its data will be permanently removed.
                </p>
              </div>
              <div className="flex gap-2 justify-end">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setConfirmDelete(null)}
                  disabled={deleting}
                >
                  Cancel
                </Button>
                <Button
                  variant="danger"
                  size="sm"
                  onClick={handleDelete}
                  disabled={deleting}
                >
                  {deleting ? "Deleting…" : "Delete"}
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
