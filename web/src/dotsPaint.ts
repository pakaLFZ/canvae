/** The painting of a chart's dots, the same in the worker and, where a worker cannot draw, on the page. */

export interface DotsJob {
  /** x and y of each dot in turn, in the chart's CSS pixels, drawn in this order as SVG would. */
  at: Float32Array;
  radius: number;
  fill: string;
  fillOpacity: number;
  stroke: string | null;
  strokeWidth: number;
  /** The painted box in the chart's CSS pixels. */
  left: number;
  top: number;
  density: number;
  pixelWidth: number;
  pixelHeight: number;
}

/** Draws every dot as its own circle, so overlapping see-through dots darken one another as SVG circles do. */
export function paintDots(pen: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, job: DotsJob): void {
  pen.scale(job.density, job.density);
  pen.translate(-job.left, -job.top);
  pen.fillStyle = job.fill;
  if (job.stroke) pen.strokeStyle = job.stroke;
  pen.lineWidth = job.strokeWidth;
  for (let i = 0; i < job.at.length; i += 2) {
    pen.beginPath();
    pen.arc(job.at[i]!, job.at[i + 1]!, job.radius, 0, Math.PI * 2);
    pen.globalAlpha = job.fillOpacity;
    pen.fill();
    if (!job.stroke) continue;
    pen.globalAlpha = 1;
    pen.stroke();
  }
}
