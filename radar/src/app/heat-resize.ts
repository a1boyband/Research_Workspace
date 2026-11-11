/** Coalesce resize notifications and ignore unchanged dimensions. */
export function observeHeatResize(host: HTMLElement, resize: () => void): () => void {
  let frame = 0, width = host.clientWidth, height = host.clientHeight;
  const observer = new ResizeObserver(() => {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      const nextWidth = host.clientWidth, nextHeight = host.clientHeight;
      if (width === nextWidth && height === nextHeight) return;
      width = nextWidth; height = nextHeight;
      if (width > 0 && height > 0) resize();
    });
  });
  observer.observe(host);
  return () => { observer.disconnect(); if (frame) cancelAnimationFrame(frame); };
}
