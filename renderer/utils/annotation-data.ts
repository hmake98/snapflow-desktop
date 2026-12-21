export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface AnnotationData {
  kind: "arrow" | "box" | "text" | "other";
  bounds: Rect;
  text?: string;
}

interface EditorShape {
  id: string;
  type: string;
  text?: string;
}

const KINDS: Record<string, AnnotationData["kind"]> = {
  arrow: "arrow",
  rect: "box",
  text: "text",
};

/**
 * The editor's shapes as data for the capture context, in pixels of the saved
 * image. `rectOf` gives a shape's on-screen box, moves and resizes included;
 * `pixelRatio` is saved-image pixels per on-screen pixel.
 */
export function annotationData(
  shapes: readonly EditorShape[],
  rectOf: (id: string) => Rect | undefined,
  pixelRatio: number
): AnnotationData[] {
  const annotations: AnnotationData[] = [];
  for (const shape of shapes) {
    const rect = rectOf(shape.id);
    if (!rect) continue;
    const kind = KINDS[shape.type] ?? "other";
    annotations.push({
      kind,
      bounds: {
        x: Math.round(rect.x * pixelRatio),
        y: Math.round(rect.y * pixelRatio),
        width: Math.round(rect.width * pixelRatio),
        height: Math.round(rect.height * pixelRatio),
      },
      ...(kind === "text" && shape.text ? { text: shape.text } : {}),
    });
  }
  return annotations;
}
