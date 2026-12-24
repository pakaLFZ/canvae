/** Paints a chart's dots off the main thread (chartDots.ts): one PNG per request. */
import { paintDots, type DotsJob } from "./dotsPaint";

const scope = self as unknown as { onmessage: ((event: MessageEvent<{ id: number; job: DotsJob }>) => void) | null; postMessage(message: unknown): void };

scope.onmessage = async ({ data: { id, job } }) => {
  try {
    const canvas = new OffscreenCanvas(job.pixelWidth, job.pixelHeight);
    paintDots(canvas.getContext("2d")!, job);
    const blob = await canvas.convertToBlob({ type: "image/png" });
    scope.postMessage({ id, url: new FileReaderSync().readAsDataURL(blob) });
  } catch (error) {
    scope.postMessage({ id, error: String(error) });
  }
};

declare class FileReaderSync {
  readAsDataURL(blob: Blob): string;
}
