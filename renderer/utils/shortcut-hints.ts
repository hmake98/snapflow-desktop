// The accelerators are registered in main/services/shortcuts.ts; the renderer
// cannot import from main/, so a test keeps the two in step.
export function captureShortcutHints(
  isMac: boolean
): { keys: string; label: string }[] {
  const keys = (digit: number) =>
    isMac ? `⌃⇧ + ${digit}` : `Ctrl+Shift + ${digit}`;
  return [
    { keys: keys(1), label: "Capture full screen" },
    { keys: keys(2), label: "Capture current screen" },
    { keys: keys(3), label: "Capture area" },
  ];
}
