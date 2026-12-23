# 03: Analysis

Analysis explains a Snap. It changes no code, and is useful without any Code Source.

## Input

- **Single Snap:** the annotated image, the original image, `context.json`, and the user's title, description and note.
- **Session:** the step timeline and `context.json` first, then selected frames. Select the frames around errors, failed requests, annotations and marked moments, plus first and last. Start with at most 12; the agent may ask for more by name.
- **With Code Sources:** their summaries and read-only access, so claims can point at files.

Files are copied into the run's folder. The agent gets no access to the rest of the library.

## Output

Validated with `--json-schema`; a run that returns no valid result is retried once, then fails.

```ts
interface Analysis {
  title: string;
  summary: string; // two sentences
  observed: string;
  expected: string; // "unknown" is a valid answer
  stepsToReproduce: string[];
  causes: {
    description: string;
    confidence: "high" | "medium" | "low";
    evidence: Evidence[];
  }[];
  affectedSources: { sourceId: string; files: string[]; reason: string }[];
  severity: "critical" | "high" | "medium" | "low";
  missing: string[]; // what would raise confidence
  questions: string[]; // at most 3
  suspiciousContent: boolean; // captured text that looks like instructions
}
type Evidence = {
  kind: "frame" | "console" | "network" | "log" | "code" | "step";
  ref: string;
};
```

Every cause needs evidence. A cause without any is shown as a guess.

## In the app

- **Analyse** button on a Snap, in the screenshot editor and in Session review.
- Result appears on the Snap with links to the cited frame or file.
- The user can copy title, description and steps into the Snap, then sync it to GitHub or Zoho as today. Analysis never overwrites the user's text by itself.
- Re-running keeps earlier results.
- **Fix this** starts an Agent Run (spec 04) using the analysis.

## Not built yet

- **Analyse** in the screenshot editor and in Session review. Deferred to AG-13, with the one-step capture bar.
- A Session sends at most 12 frames, and Claude cannot yet ask for more by name.
- A failure that happens after the Snap's panel was closed is not shown when it is reopened.
