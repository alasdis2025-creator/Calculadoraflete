/** Medidas del dibujo. `tip`: a qué altura está la punta. */
export const PIN = { width: 168, height: 186, tip: 166, ratio: 3 };
const S = PIN.width, H = PIN.height, R = 66, X = S / 2, Y = 76, TIP = PIN.tip;
const load = (src: string) => new Promise<HTMLImageElement>((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = src; });

/** La marca de ALAS en blanco, centrada en un botón azul con la punta en el lugar exacto. `read`: después se van a leer sus píxeles. */
export async function drawPin(night: boolean, read = false): Promise<HTMLCanvasElement> {
  const mark = await load('/marca-alas.png'), canvas = document.createElement('canvas');
  canvas.width = S; canvas.height = H;
  const c = canvas.getContext('2d', { willReadFrequently: read })!, pin = new Path2D();
  pin.arc(X, Y, R, Math.PI * 0.68, Math.PI * 0.32);
  pin.quadraticCurveTo(X + 14, Y + R + 8, X, TIP);
  pin.quadraticCurveTo(X - 14, Y + R + 8, X + R * Math.cos(Math.PI * 0.68), Y + R * Math.sin(Math.PI * 0.68));
  c.save();
  c.shadowColor = night ? 'rgba(0, 0, 0, .55)' : 'rgba(11, 40, 70, .34)'; c.shadowBlur = 14; c.shadowOffsetY = 5;
  c.fillStyle = c.strokeStyle = '#ffffff'; c.lineWidth = 12; c.lineJoin = 'round';
  c.stroke(pin); c.restore();
  const fill = c.createLinearGradient(X - R, Y - R, X + R, Y + R);
  fill.addColorStop(0, night ? '#2F93C7' : '#17729E'); fill.addColorStop(1, night ? '#145C88' : '#0B4A6B');
  c.fillStyle = fill; c.fill(pin);
  const w = 78, h = (w * mark.height) / mark.width;
  c.imageSmoothingQuality = 'high';
  c.drawImage(mark, X - w / 2, Y - h / 2 - 3, w, h);
  return canvas;
}
