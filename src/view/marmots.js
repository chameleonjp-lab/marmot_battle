import { dressFace } from './coat-face.js';
import { addFringes } from './coat-fringe.js';
import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DuelPose } from './duel-pose.js';
import { meadow } from './meadow.js';
import { DuelCoat, validCoat } from './coat.js';
import { applyEarLayer, decodeEarLayer } from './coat-ear.js';

const base = './assets/marmot/';
async function get(file, options) {
  const r = await fetch(base + file, options);
  if (!r.ok) throw Error('Could not load ' + file);
  return r;
}
const optionalEarGraceMs = 1200;
function startOptionalEar() {
  const controller = new AbortController();
  const result = get('coat-ear-v1.bin', { signal: controller.signal })
    .then(r => r.arrayBuffer()).catch(() => null);
  return {
    // Download during core loading, but do not keep the original game
    // waiting indefinitely once all required assets have finished.
    async finish() {
      let timer;
      try {
        return await Promise.race([
          result,
          new Promise(resolve => { timer = setTimeout(() => {
            controller.abort();
            resolve(null);
          }, optionalEarGraceMs); }),
        ]);
      } finally {
        clearTimeout(timer);
      }
    },
    cancel() { controller.abort(); },
  };
}
let pending;
export function loadAssets() {
  if (!pending)
    pending = (async () => {
      const [model, manifest] = await Promise.all([
        get('marmot-lite.glb').then((r) => r.arrayBuffer()),
        get('rig.json').then((r) => r.json()),
      ]);
      const loader = new GLTFLoader();
      const coatTask = Promise.all([get('coat-layout.json').then(r=>r.json()),get('coat-fields.bin').then(r=>r.arrayBuffer()),globalThis.crypto?.subtle?.digest('SHA-256',model)]).then(([layout,data,hash])=>{
        const bytes=new Uint8Array(data), sha=hash && Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('');
        return validCoat(layout,bytes,sha)?{layout,bytes,sha}:null;
      }).catch(()=>null);
      const earTask = startOptionalEar();
      try {
        const [gltf,coat] = await Promise.all([loader.parseAsync(model,base),coatTask]);
        const clips = {};
        await Promise.all(
          Object.entries({ ...manifest.clips, ...manifest.ground }).map(async ([id, clip]) => {
            const response = await get(id + '.bin.gz');
            const bytes = await response.arrayBuffer();
            // Servers may transparently decode .gz files before fetch delivers the body.
            const packed = new Uint8Array(bytes);
            const raw =
              packed[0] === 31 && packed[1] === 139
                ? await new Response(
                    new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')),
                  ).arrayBuffer()
                : bytes;
            if (raw.byteLength !== clip.frames * (clip.actors ?? 2) * 1000)
              throw Error('Invalid motion: ' + id);
            clips[id] = new Float32Array(raw);
          }),
        );
        const ear = await earTask.finish();
        const coatAssets = coat ? {
          layout: coat.layout, bytes: coat.bytes, ear: decodeEarLayer(ear, coat.sha),
        } : null;
        return { template: gltf.scene, manifest, clips, coat: coatAssets };
      } finally {
        earTask.cancel();
      }
    })().catch((e) => {
      pending = null;
      throw e;
    });
  return pending;
}
const point = new T.Vector3(),
  focus = new T.Vector3();
export class Arena {
  constructor(canvas, assets) {
    this.assets = assets;
    this.canvas = canvas;
    this.renderer = new T.WebGLRenderer({
      canvas,
      alpha: true,
      antialias: true,
      powerPreference: 'low-power',
    });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 1.6));
    this.scene = new T.Scene();
    this.camera = new T.OrthographicCamera(-1, 1, 1, -1, 1, 4000);
    this.camera.up.set(0, 0, 1);
    const sun = new T.DirectionalLight(0xfff1d9, 2.28);
    sun.position.set(-360, -450, 700);
    this.scene.add(sun, new T.HemisphereLight(0xd9e9ff, 0xb5a292, 1.39));
    this.pose = new DuelPose(assets);
    this.scene.add(this.pose.group);
    this.rigs = this.pose.rigs;
    this.shadows = meadow(this.scene);
    this.coat = assets.coat ? new DuelCoat(this.rigs,assets.coat,this.scene) : null;
    if(this.coat){
      this.pose.beforeCoatPin=()=>this.coat.beforePin();
      for (const actor of this.coat.actors) {
        dressFace(actor.rig);
        applyEarLayer(actor.rig,assets.coat.ear);
      }
      addFringes(this.coat.actors);
    }
  }
  invalidateFrozenView(){
    this.frozenView=null;
  }
  reset({freshMatch=false}={}) {
    this.invalidateFrozenView();
    this.pose.reset();
    this.coat?.reset();
    // The quality budget can only step down during one match. A rematch
    // starts at the standard budget; an overtime round is still the same match.
    if (freshMatch && this.coat) this.coat.quality.level=768;
  }
  resize() {
    const w = this.canvas.clientWidth,
      h = this.canvas.clientHeight;
    if (!w || !h) return;
    if (this.w === w && this.h === h) return;
    this.w = w;
    this.h = h;
    this.renderer.setSize(w, h, false);
  }
  draw(mode, elapsed, match, round, frozen=false) {
    this.resize();
    if (!this.w || !this.h) return;
    const freezeTime=mode==='paused'?match?.now:elapsed;
    const previous=this.frozenView;
    if(frozen&&previous&&previous.mode===mode&&previous.match===match&&
       previous.round===round&&previous.time===freezeTime&&
       previous.w===this.w&&previous.h===this.h)return;
    this.invalidateFrozenView();
    const { stand, shift } = this.pose.apply(mode, elapsed, match, round);
    this.coat?.apply(mode,elapsed,match);
    for (const [i, shadow] of this.shadows.entries()) {
      const pos = this.rigs[i].actor.position;
      shadow.position.set(pos.x + shift, pos.y, 0.4);
    }
    const aspect = this.w / this.h;
    const lobby = mode === 'home' || mode === 'help';
    const opening = mode === 'intro';
    const ending = mode === 'finish' || mode === 'result';
    const width = (lobby ? 665 : 705) + (1 - stand) * (opening || ending ? 370 : 260);
    const baseHeight = width / aspect;
    // These scenes use the wider field: leave room for the standing head in
    // a short viewport and the rear foot/tail while the actors walk in.
    // Keep the battle/paused camera and its contact visibility unchanged.
    const height = Math.max(lobby ? 430 : opening ? 452 : ending ? 350 + 120 * stand : 330, baseHeight);
    const presentationLift = lobby ? 51 : opening ? 49 * stand : ending ? 60 * stand : 0;
    const shortView = Math.min(1, Math.max(0, (575 - baseHeight) / 100));
    this.camera.left = (-height * aspect) / 2;
    this.camera.right = -this.camera.left;
    this.camera.top = height / 2;
    this.camera.bottom = -height / 2;
    focus.set(shift * 0.78, 0, 125 - 16 * (1 - stand) + presentationLift * shortView);
    this.camera.position.copy(focus).add(point.set(-290, -1100, 285));
    this.camera.lookAt(focus);
    this.camera.updateProjectionMatrix();
    this.renderer.render(this.scene, this.camera);
    if(frozen)this.frozenView={mode,match,round,time:freezeTime,w:this.w,h:this.h};
  }
  project(role, bone) {
    this.rigs[role].byName[bone].getWorldPosition(point).project(this.camera);
    return [(point.x + 1) * 50, (1 - point.y) * 50];
  }
}
