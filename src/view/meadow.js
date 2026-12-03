import * as T from 'three';

// A single static landscape behind the live, lit animals. The silhouette follows the camera.
export function landscape(canvas) {
  canvas.width = 1280;
  canvas.height = 700;
  const c = canvas.getContext('2d'),
    w = canvas.width,
    h = canvas.height;
  let seed = 184;
  const rand = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  const sky = c.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, '#8eb8b2');
  sky.addColorStop(0.56, '#e9e7c7');
  sky.addColorStop(1, '#d9c99b');
  c.fillStyle = sky;
  c.fillRect(0, 0, w, h);
  c.fillStyle = '#ffedc6';
  c.beginPath();
  c.arc(917, 140, 46, 0, Math.PI * 2);
  c.fill();
  for (const [y, amp, step, fill] of [
    [265, 82, 51, '#a4b7a8'],
    [330, 74, 66, '#78988a'],
    [400, 38, 92, '#557664'],
  ]) {
    c.fillStyle = fill;
    c.beginPath();
    c.moveTo(0, h);
    for (let x = -step; x < w + step; x += step)
      c.lineTo(x, y - (Math.sin(x / 165) * amp) / 2 - rand() * amp);
    c.lineTo(w, h);
    c.fill();
  }
  c.fillStyle = '#617b59';
  for (let i = 0; i < 360; i++) {
    const x = rand() * w,
      y = 370 + 24 * Math.sin(x / 113) + rand() * 24,
      s = 4 + rand() * 19;
    c.fillRect(x, y, s / 8, s);
    c.beginPath();
    c.moveTo(x, y - s);
    c.lineTo(x - s / 3, y + 5);
    c.lineTo(x + s / 3, y + 5);
    c.fill();
  }
  const field = c.createLinearGradient(0, 370, 0, h);
  field.addColorStop(0, '#879565');
  field.addColorStop(1, '#d2bd80');
  c.fillStyle = field;
  c.beginPath();
  c.moveTo(0, h);
  for (let x = 0; x <= w; x += 8) c.lineTo(x, 390 + Math.sin(x / 148) * 19 + Math.cos(x / 78) * 6);
  c.lineTo(w, h);
  c.fill();
  for (let i = 0; i < 4500; i++) {
    const x = rand() * w,
      y = 421 + rand() * 279;
    c.strokeStyle = rand() > 0.5 ? '#ffffff29' : '#4e5a352b';
    c.beginPath();
    c.moveTo(x, y);
    c.lineTo(x + rand() * 3, y - rand() * 6);
    c.stroke();
  }
}
function mesh(g, color) {
  return new T.Mesh(g, new T.MeshStandardMaterial({ color, roughness: 1, flatShading: true }));
}
export function meadow(scene) {
  const Z = new T.Vector3(0, 0, 1);
  for (const x of [-310, -235, -155, -76, 76, 155, 235, 310]) {
    const stone = mesh(new T.IcosahedronGeometry(1, 0), Math.abs(x) > 300 ? 0x877b5e : 0xb1a784);
    stone.scale.set(19, 12, 4);
    stone.position.set(x, -74, 2);
    scene.add(stone);
  }
  // The sprout remains attached to the middle stone while the animals move.
  const stem = mesh(new T.CylinderGeometry(2.8, 3.8, 32, 7), 0x475a24);
  stem.rotation.x = Math.PI / 2;
  stem.position.set(0, -101, 16);
  scene.add(stem);
  for (const [i, angle] of [-1.2, 0.8, 2.6].entries()) {
    const leaf = mesh(new T.SphereGeometry(1, 10, 7), [0x9da82b, 0x538737, 0x769f36][i]);
    leaf.scale.set(20, 7.8, 3.8);
    leaf.position.set(Math.cos(angle) * 11, -101 + Math.sin(angle) * 11, 24 + i * 3);
    leaf.quaternion.setFromAxisAngle(Z, angle);
    leaf.rotateY(-0.42);
    scene.add(leaf);
  }
  const groundTexture = document.createElement('canvas');
  groundTexture.width = groundTexture.height = 64;
  const ctx = groundTexture.getContext('2d'),
    g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(40,37,20,.48)');
  g.addColorStop(0.6, 'rgba(52,50,29,.26)');
  g.addColorStop(1, 'rgba(52,50,29,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const material = new T.MeshBasicMaterial({
    map: new T.CanvasTexture(groundTexture),
    transparent: true,
    depthWrite: false,
  });
  return [0, 1].map(() => {
    const shadow = new T.Mesh(new T.PlaneGeometry(250, 115), material);
    shadow.position.z = 0.4;
    scene.add(shadow);
    return shadow;
  });
}
