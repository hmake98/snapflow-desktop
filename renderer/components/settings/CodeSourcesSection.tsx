import React, { useCallback, useEffect, useRef, useState } from "react";
import { useStore } from "../../store/useStore";
import { Section } from "../layout/Section";
import { Badge } from "../ui/Badge";
import { Button } from "../ui/Button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../ui/Dialog";
import { CodeSourceForm, COMMAND_LABELS } from "./CodeSourceForm";
import type {
  CodeSourceCommand,
  CodeSourceDelivery,
  CodeSourceSetupStep,
  CodeSourceUpdates,
  CodeSourceView,
} from "../../types";

const STEP_LABELS: Record<CodeSourceSetupStep, string> = {
  check: "Checking the folder…",
  detect: "Finding the language and commands…",
  read: "Reading CLAUDE.md, AGENTS.md and the README…",
};

const DELIVERY: Record<CodeSourceDelivery, { label: string; help: string }> = {
  "draft-pr": {
    label: "Analysis and code changes",
    help: "Changes arrive as a draft pull request, not in this folder.",
  },
  patch: {
    label: "Analysis and code changes",
    help: "Changes arrive as a branch and a patch file, not in your open files. For pull requests, the folder needs a GitHub remote and this workspace a GitHub connector.",
  },
  "analysis-only": {
    label: "Analysis only",
    help: "This folder does not use git. To allow code changes, run git init and make a first commit, then refresh.",
  },
};

const FAILED = "Something went wrong. Try again.";

type Result = { success: boolean; error?: string };

/** The folders with code attached to the open workspace. Shown only while agents are on. */
export function CodeSourcesSection() {
  const workspaceId = useStore((state) => state.activeWorkspace?.id);
  const [sources, setSources] = useState<CodeSourceView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<CodeSourceView | null>(null);
  const [removing, setRemoving] = useState<CodeSourceView | null>(null);
  const shownWorkspace = useRef(workspaceId);
  shownWorkspace.current = workspaceId;

  const load = useCallback(async () => {
    if (!workspaceId) return;
    const result = await window.api
      .listCodeSources(workspaceId)
      .catch(() => ({ success: false, error: FAILED }));
    if (shownWorkspace.current !== workspaceId) return;
    if (result.success) setSources(result.data);
    else setError(result.error || FAILED);
  }, [workspaceId]);

  useEffect(() => {
    setSources(null);
    setError(null);
    setEditing(null);
    setRemoving(null);
    load();
    return window.api.onCodeSourceProgress((progress) => {
      if (progress.workspaceId !== workspaceId) return;
      if (progress.state !== "running") {
        load();
        return;
      }
      setSources(
        (current) =>
          current?.map((source) =>
            source.id === progress.sourceId
              ? { ...source, runningStep: progress.step }
              : source
          ) ?? current
      );
    });
  }, [load, workspaceId]);

  /** Runs one change, then shows the list as the main process has it. */
  const change = async (call: () => Promise<Result>): Promise<boolean> => {
    setBusy(true);
    setError(null);
    try {
      const result = await call();
      if (!result.success) setError(result.error || FAILED);
      await load();
      return result.success;
    } catch {
      setError(FAILED);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const setUp = async (source: CodeSourceView) => {
    const run = source.setup
      ? window.api.refreshCodeSource
      : window.api.setUpCodeSource;
    // A failure is saved on the source and shown on its card.
    await run(source.workspaceId, source.id).catch(() => undefined);
    await load();
  };

  const save = async (updates: CodeSourceUpdates) => {
    if (!editing) return;
    const { workspaceId: owner, id } = editing;
    const saved = await change(() =>
      window.api.updateCodeSource(owner, id, updates)
    );
    if (saved) setEditing(null);
  };

  const remove = async () => {
    if (!removing) return;
    const { workspaceId: owner, id } = removing;
    await change(() => window.api.removeCodeSource(owner, id));
    setRemoving(null);
  };

  return (
    <Section
      title="Folders"
      description="Add the folder that holds a project's code. SnapFlow reads it and never changes or deletes anything in it."
      actions={
        <Button
          size="sm"
          disabled={!workspaceId || busy}
          onClick={() => change(() => window.api.addCodeFolder(workspaceId!))}
        >
          Add folder…
        </Button>
      }
    >
      {error && !editing && (
        <p role="alert" className="mb-3 text-sm text-red-300">
          {error}
        </p>
      )}

      {sources?.length === 0 && (
        <p className="py-6 text-center text-sm text-gray-400">
          No folders in this workspace yet.
        </p>
      )}

      <ul className="space-y-3">
        {sources?.map((source) => (
          <SourceCard
            key={source.id}
            source={source}
            onSetUp={() => setUp(source)}
            onEdit={() => {
              setError(null);
              setEditing(source);
            }}
            onRemove={() => setRemoving(source)}
          />
        ))}
      </ul>

      <Dialog
        open={!!editing}
        onOpenChange={(open) => {
          if (open) return;
          setEditing(null);
          setError(null);
        }}
      >
        <DialogContent className="flex max-h-[85vh] w-full max-w-lg flex-col rounded-lg border border-gray-800 bg-gray-900 p-5 shadow-lg shadow-black/40">
          <DialogHeader>
            <DialogTitle>Edit {editing?.name}</DialogTitle>
            <DialogDescription>
              SnapFlow filled these in from the folder. What you change here
              stays when you refresh.
            </DialogDescription>
          </DialogHeader>
          {editing && (
            <CodeSourceForm
              source={editing}
              saving={busy}
              error={error}
              onSave={save}
              onCancel={() => {
                setEditing(null);
                setError(null);
              }}
            />
          )}
        </DialogContent>
      </Dialog>

      <Dialog
        open={!!removing}
        onOpenChange={(open) => !open && setRemoving(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Remove {removing?.name}?</DialogTitle>
            <DialogDescription>
              SnapFlow forgets this folder and what you entered about it. The
              folder and everything in it stay on your computer.
            </DialogDescription>
          </DialogHeader>
          <p className="break-all font-mono text-xs text-gray-300">
            {removing?.path}
          </p>
          <DialogFooter>
            <Button
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() => setRemoving(null)}
            >
              Cancel
            </Button>
            <Button variant="danger" size="sm" disabled={busy} onClick={remove}>
              Remove
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Section>
  );
}

interface SourceCardProps {
  source: CodeSourceView;
  onSetUp: () => void;
  onEdit: () => void;
  onRemove: () => void;
}

function SourceCard({ source, onSetUp, onEdit, onRemove }: SourceCardProps) {
  const { runningStep, setup } = source;
  const delivery = DELIVERY[source.delivery];
  const commands = (
    Object.entries(COMMAND_LABELS) as [CodeSourceCommand, string][]
  ).filter(([name]) => source.commands[name]);
  const setUpLabel = !setup
    ? "Set up"
    : setup.state === "error"
      ? "Try again"
      : "Refresh";

  return (
    <li className="rounded-md border border-gray-800 p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="truncate text-sm font-semibold text-gray-100">
            {source.name}
          </h3>
          <p className="mt-0.5 break-all font-mono text-xs text-gray-400">
            {source.path}
          </p>
        </div>
        <div className="flex flex-shrink-0 gap-1">
          <Button
            size="xs"
            variant="outline"
            disabled={!!runningStep}
            onClick={onSetUp}
            aria-label={`${setUpLabel}: ${source.name}`}
          >
            {setUpLabel}
          </Button>
          <Button
            size="xs"
            variant="outline"
            onClick={onEdit}
            aria-label={`Edit: ${source.name}`}
          >
            Edit
          </Button>
          <Button
            size="xs"
            variant="ghost"
            onClick={onRemove}
            aria-label={`Remove: ${source.name}`}
          >
            Remove
          </Button>
        </div>
      </div>

      <div role="status" aria-live="polite" className="text-xs">
        {runningStep ? (
          <p className="mt-2 text-gray-300">{STEP_LABELS[runningStep]}</p>
        ) : setup?.state === "error" ? (
          <p className="mt-2 text-red-300">Setup stopped. {setup.error}</p>
        ) : !setup ? (
          <p className="mt-2 text-gray-300">Not set up yet.</p>
        ) : null}
      </div>

      {source.description && (
        <p className="mt-2 text-xs text-gray-300">{source.description}</p>
      )}

      {setup?.state === "ready" && (
        <>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {source.language && <Badge>{source.language}</Badge>}
            {source.packageManager && <Badge>{source.packageManager}</Badge>}
            {source.repo && (
              <Badge>
                {source.repo.owner}/{source.repo.name}
              </Badge>
            )}
            {source.defaultBranch && (
              <Badge>Branch: {source.defaultBranch}</Badge>
            )}
          </div>

          <p className="mt-3 text-xs text-gray-400">
            <span className="font-medium text-gray-200">{delivery.label}.</span>{" "}
            {delivery.help}
          </p>
          {source.gitRoot && (
            <p className="mt-1 break-all text-xs text-gray-400">
              Part of the repository in {source.gitRoot}.
            </p>
          )}

          {commands.length > 0 ? (
            <dl className="mt-3 grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-xs">
              {commands.map(([name, label]) => (
                <React.Fragment key={name}>
                  <dt className="text-gray-400">{label}</dt>
                  <dd className="break-all font-mono text-gray-200">
                    {source.commands[name]}
                  </dd>
                </React.Fragment>
              ))}
            </dl>
          ) : (
            <p className="mt-3 text-xs text-gray-400">
              No commands found. Use Edit to enter how this project is tested
              and built.
            </p>
          )}

          {!!source.guides?.length && (
            <p className="mt-3 text-xs text-gray-400">
              Guides found: {source.guides.join(", ")}
            </p>
          )}
        </>
      )}
    </li>
  );
}
