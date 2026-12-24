interface Detector { detect(image: ImageBitmap): Promise<{ rawValue: string }[]> }
const detector = () => (window as { BarcodeDetector?: new () => Detector }).BarcodeDetector;

/** Chrome on Android and its web view read codes themselves; elsewhere a code is typed, or a hand scanner types it. */
export const scansBarcodes = (): boolean => Boolean(detector());

export async function readBarcode(picture: File): Promise<string | undefined> {
  const Detector = detector();
  if (!Detector) return undefined;
  try {
    const image = await createImageBitmap(picture);
    const found = await new Detector().detect(image);
    image.close();
    return found.find((code) => code.rawValue.trim())?.rawValue.trim();
  } catch {
    return undefined;
  }
}
