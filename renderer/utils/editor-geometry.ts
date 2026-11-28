export interface Size {
  width: number;
  height: number;
}

/**
 * On-screen size of the editor canvas: the screenshot at its CSS size, shrunk to
 * fit. The height keeps the exact aspect ratio, even when fractional, so that
 * exporting at the screenshot's width also lands on its height.
 */
export function fitToContainer(
  image: Size,
  container: Size,
  devicePixelRatio: number
): Size {
  const cssWidth = image.width / devicePixelRatio;
  const cssHeight = image.height / devicePixelRatio;
  const scale = Math.min(
    container.width / cssWidth,
    container.height / cssHeight,
    1
  );
  const width = Math.max(Math.floor(cssWidth * scale), 1);

  return { width, height: (width * image.height) / image.width };
}

/**
 * Konva export settings that reproduce the screenshot's own pixel size from the
 * smaller on-screen canvas. Konva truncates `size * pixelRatio` to whole pixels,
 * so half a pixel of slack stops rounding error from dropping a row or column.
 */
export function fullResolutionExport(
  image: Size,
  stageWidth: number
): Size & { x: number; y: number; pixelRatio: number } {
  const pixelRatio = image.width / stageWidth;

  return {
    x: 0,
    y: 0,
    width: (image.width + 0.5) / pixelRatio,
    height: (image.height + 0.5) / pixelRatio,
    pixelRatio,
  };
}
