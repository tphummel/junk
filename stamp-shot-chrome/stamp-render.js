// Composes the final stamp image from a screenshot. Needs a DOM canvas.
(function (root) {
  const { W, H, MARGIN, photoRect, trace } = root.StampCore;

  // img: the captured viewport. src: the picture area within img, in img pixels.
  // scale: output pixels per CSS pixel. Returns a canvas with transparent
  // pixels outside the perforated paper.
  function render(img, src, scale) {
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(W * scale);
    canvas.height = Math.round(H * scale);
    const ctx = canvas.getContext('2d');
    ctx.scale(canvas.width / W, canvas.height / H);

    const paper = new Path2D();
    trace(paper);
    ctx.save();
    ctx.clip(paper);
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, W, H);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, src.x, src.y, src.w, src.h, photoRect.x, photoRect.y, photoRect.w, photoRect.h);
    ctx.strokeStyle = 'rgba(0,0,0,0.15)';
    ctx.lineWidth = 0.5;
    ctx.strokeRect(photoRect.x, photoRect.y, photoRect.w, photoRect.h);
    ctx.restore();
    return canvas;
  }

  root.StampRender = { render };
})(globalThis);
