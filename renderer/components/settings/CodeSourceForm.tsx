import React, { useState } from "react";
import { Button } from "../ui/Button";
import { DialogFooter } from "../ui/Dialog";
import { Input } from "../ui/Input";
import type {
  CodeSourceCommand,
  CodeSourceCommands,
  CodeSourceRole,
  CodeSourceUpdates,
  CodeSourceView,
} from "../../types";

export const COMMAND_LABELS: Record<CodeSourceCommand, string> = {
  setup: "Install",
  format: "Format",
  lint: "Lint",
  typecheck: "Type check",
  test: "Test",
  build: "Build",
};

const COMMAND_NAMES = Object.keys(COMMAND_LABELS) as CodeSourceCommand[];

const ROLE_LABELS: Record<CodeSourceRole, string> = {
  frontend: "Frontend",
  backend: "Backend",
  service: "Service",
  "shared-lib": "Shared library",
  other: "Other",
};

interface CodeSourceFormProps {
  source: CodeSourceView;
  saving: boolean;
  error: string | null;
  onSave: (updates: CodeSourceUpdates) => void;
  onCancel: () => void;
}

export function CodeSourceForm({
  source,
  saving,
  error,
  onSave,
  onCancel,
}: CodeSourceFormProps) {
  // Kept as opened: a refresh finishing meanwhile must not look like an edit.
  const [initial] = useState(() => ({
    name: source.name,
    description: source.description ?? "",
    language: source.language ?? "",
    packageManager: source.packageManager ?? "",
    urlPatterns: (source.urlPatterns ?? []).join("\n"),
    role: source.role,
    commands: source.commands,
  }));
  const [form, setForm] = useState(initial);

  const set = (patch: Partial<typeof form>) =>
    setForm((current) => ({ ...current, ...patch }));

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const updates: CodeSourceUpdates = {};
    for (const key of [
      "name",
      "description",
      "language",
      "packageManager",
    ] as const) {
      if (form[key] !== initial[key]) updates[key] = form[key];
    }
    if (form.role !== initial.role) updates.role = form.role;
    if (form.urlPatterns !== initial.urlPatterns) {
      updates.urlPatterns = form.urlPatterns.split("\n");
    }
    const commands: CodeSourceCommands = {};
    for (const name of COMMAND_NAMES) {
      const command = form.commands[name] ?? "";
      if (command !== (initial.commands[name] ?? "")) commands[name] = command;
    }
    if (Object.keys(commands).length > 0) updates.commands = commands;
    onSave(updates);
  };

  return (
    <form onSubmit={submit} className="flex min-h-0 flex-col">
      <div className="-mx-1 min-h-0 space-y-3 overflow-y-auto px-1 py-0.5">
        <Input
          id="source-name"
          label="Name"
          required
          value={form.name}
          onChange={(e) => set({ name: e.target.value })}
        />
        <Input
          id="source-description"
          label="What it is"
          helperText="Helps match a snap to the right code."
          value={form.description}
          onChange={(e) => set({ description: e.target.value })}
        />
        <div className="form-row">
          <label className="form-label" htmlFor="source-role">
            Part of the product
          </label>
          <select
            id="source-role"
            className="input"
            value={form.role}
            onChange={(e) => set({ role: e.target.value as CodeSourceRole })}
          >
            {Object.entries(ROLE_LABELS).map(([role, label]) => (
              <option key={role} value={role}>
                {label}
              </option>
            ))}
          </select>
        </div>
        <div className="form-row">
          <label className="form-label" htmlFor="source-urls">
            Page addresses
          </label>
          <textarea
            id="source-urls"
            className="textarea font-mono"
            rows={2}
            placeholder="localhost:3000/*"
            value={form.urlPatterns}
            onChange={(e) => set({ urlPatterns: e.target.value })}
          />
          <p className="form-helper">
            Where this code runs in the browser, one per line.
          </p>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Input
            id="source-language"
            label="Language"
            value={form.language}
            onChange={(e) => set({ language: e.target.value })}
          />
          <Input
            id="source-package-manager"
            label="Package manager"
            value={form.packageManager}
            onChange={(e) => set({ packageManager: e.target.value })}
          />
        </div>
        <fieldset className="space-y-3">
          <legend className="text-xs font-semibold text-gray-200">
            Commands
          </legend>
          {COMMAND_NAMES.map((name) => (
            <Input
              key={name}
              id={`source-command-${name}`}
              label={COMMAND_LABELS[name]}
              className="font-mono"
              spellCheck={false}
              value={form.commands[name] ?? ""}
              onChange={(e) =>
                set({ commands: { ...form.commands, [name]: e.target.value } })
              }
            />
          ))}
        </fieldset>
      </div>

      {error && (
        <p role="alert" className="mt-3 text-sm text-red-300">
          {error}
        </p>
      )}
      <DialogFooter>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={saving}
          onClick={onCancel}
        >
          Cancel
        </Button>
        <Button type="submit" size="sm" disabled={saving || !form.name.trim()}>
          {saving ? "Saving…" : "Save"}
        </Button>
      </DialogFooter>
    </form>
  );
}
