export const CLOUD_IMAGE_MAX_EDGE = 1600;
export const CLOUD_IMAGE_QUALITY = 0.85;

export function cloudImageDimensions(width: number, height: number) {
  const scale = Math.min(1, CLOUD_IMAGE_MAX_EDGE / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** Prepare a smaller cloud copy. The browser-local source remains untouched. */
export async function optimizeCloudImage(source: Blob): Promise<Blob> {
  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') return source;
  let image: ImageBitmap | undefined;
  try {
    image = await createImageBitmap(source, { imageOrientation: 'from-image' });
    const { width, height } = cloudImageDimensions(image.width, image.height);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) return source;
    context.drawImage(image, 0, 0, width, height);
    const encoded = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/webp', CLOUD_IMAGE_QUALITY));
    return encoded?.type === 'image/webp' && encoded.size > 0 && encoded.size < source.size ? encoded : source;
  } catch {
    return source;
  } finally {
    image?.close();
  }
}
