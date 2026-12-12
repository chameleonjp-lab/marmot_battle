import {coatPalette} from './coat-material.js';
import * as T from 'three';

// A rendering layer for the pinned coat mesh only. No joints, motions or
// collider data are added. Keep the authored ear when data is unavailable.
const MODEL_SHA = 'def350995c970fe596bd7bb1a4bfaf16ecfbb41e796e5a62be300c59e93a1a91';
const VERTICES = 505;
const DETAIL_COUNT = 11745;
const sourceRanges = [[331, 941], [1273, 1881]];
const format = {
  positions: [3, -512, 512], normals: [3, -1, 1], uv: [2, 0, 1],
  color: [3, 0, 1], skinIndices: [4, 0, 59], skinWeights: [4, 0, 1],
  groom: [3, -1, 1.06], dye: [1, 0, 1], ao: [1, 0, 1],
};

export function validateEarLayer(data, sha) {
  if (sha !== MODEL_SHA || data?.version !== 1 || data.model !== sha || !Array.isArray(data.rows) || data.rows.length !== 2) return null;
  for (const [i, row] of data.rows.entries()) {
    const [first, last] = sourceRanges[i];
    if (!row || row.side !== (i ? 1 : -1) || row.remove?.length !== 2
        || row.remove[0] !== first || row.remove[1] !== last
        || !Array.isArray(row.indices) || row.indices.length !== 952 * 3
        || !row.indices.every(j => Number.isInteger(j) && j >= 0 && j < VERTICES)) return null;
    for (const [name, [n, lo, hi]] of Object.entries(format)) {
      const a = row[name];
      if (!Array.isArray(a) || a.length !== VERTICES * n || !a.every(x =>
        Number.isFinite(x) && x >= lo && x <= hi && (name !== 'skinIndices' || Number.isInteger(x)))) return null;
    }
    for (let at = 0; at < row.skinWeights.length; at += 4) {
      const s = row.skinWeights[at] + row.skinWeights[at+1] + row.skinWeights[at+2] + row.skinWeights[at+3];
      if (Math.abs(s - 1) > 1e-5) return null;
    }
  }
  return data;
}


export function decodeEarLayer(bytes, modelSHA) {
  if (modelSHA !== MODEL_SHA || !(bytes instanceof ArrayBuffer)) return null;
  const fields = Object.entries(format);
  const indexCount = 952 * 3;
  const stride = fields.reduce((n,[key,[count]]) =>
    n + count * VERTICES * (key === 'skinIndices' ? 2 : 4), indexCount * 2);
  if (bytes.byteLength !== 36 + 2 * stride) return null;
  const v = new DataView(bytes);
  if (v.getUint32(0,false) !== 0x4d424531) return null; // MBE1
  for (let i=0;i<32;i++) if(v.getUint8(4+i)!==parseInt(MODEL_SHA.slice(2*i,2*i+2),16)) return null;

  let offset = 36;
  const read = (n, short) => Array.from({length:n}, () => {
    const value = short ? v.getUint16(offset,true) : v.getFloat32(offset,true);
    offset += short ? 2 : 4;
    return value;
  });
  // Arrays become the same Float32/Uint16 vertex attributes as the
  // higher-overhead JSON. No coordinate or weight quantization.
  const rows=sourceRanges.map((remove,i) => ({
    side:i?1:-1, remove,
    ...Object.fromEntries(fields.map(([key,[n]]) => [key,read(n*VERTICES,key==='skinIndices')])),
    indices:read(indexCount,true),
  }));
  return validateEarLayer({model:modelSHA,version:1,rows},modelSHA);
}

function earMaterial(map) {
  const mat = new T.MeshStandardMaterial({ name: 'coat-ear', map, vertexColors: true, roughness: .92 });
  mat.customProgramCacheKey = () => 'marmot-coat-ear-v2';
  mat.onBeforeCompile = s => {
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec3 earGroom; attribute vec3 earBlend;
        varying vec3 vEarGroom; varying vec3 vEarBlend;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vEarGroom=earGroom; vEarBlend=earBlend;`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
        ${coatPalette}
        varying vec3 vEarGroom; varying vec3 vEarBlend;`)
      .replace('#include <map_fragment>', '')
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec3 earTex=texture2D(map,vMapUv).rgb;
        if(vEarBlend.z>.5) {
          // The +Y ear includes an empty strip of the coat atlas. Crossfade
          // to a contiguous neighboring patch only on that side.
          float stitch=1.-smoothstep(.471,.483,vMapUv.y);
          earTex=mix(earTex,texture2D(map,vMapUv+vec2(.019,0.)).rgb,stitch);
        }
        diffuseColor.rgb=mix(diffuseColor.rgb,earTex,vEarBlend.x);`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        float earTheta=atan(vEarGroom.y,vEarGroom.x), r=vEarGroom.z;
        float crown=(r-.67)/.18;
        float arch=exp(-crown*crown);
        float a=sin(earTheta*53.+2.49*sin(earTheta*11.+r*5.)+r*11.);
        float b=sin(earTheta*31.-r*12.+1.6*sin(earTheta*7.));
        float strand=pow(.5+.5*a,3.);
        float visibility=1.-smoothstep(.32,1.55,abs(fwidth(earTheta*53.)));
        float golden=arch*(.45+.55*smoothstep(-.2,.9,vEarGroom.y));
        diffuseColor.rgb*=1.+golden*visibility*(.34*strand+.13*b-.12);
        roughnessFactor=clamp(roughnessFactor+golden*(.06-.09*strand),.45,1.);
        float upper=(r-.69)/.14;
        float peak=smoothstep(.17,.91,vEarGroom.y)*exp(-upper*upper);
        float flow=.79+.21*sin(66.*vEarGroom.x+22.*vEarGroom.y+5.*sin(19.*r));
        float recess=(1.-smoothstep(.21,.65,r))*(1.-smoothstep(-.38,.33,vEarGroom.y));
        diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.55,.33,.15),peak*flow*.58);
        diffuseColor.rgb=pelt(diffuseColor.rgb)*(1.-recess*.36)*(1.-vEarBlend.y*.84);`);
  };
  return mat;
}

export function applyEarLayer(rig, data) {
  if (!data) return false;
  let coat, detail;
  rig.actor.traverse(o => {
    if (!o.isSkinnedMesh) return;
    if (o.material?.name === 'coat') coat = o;
    if (o.material?.name === 'details') detail = o;
  });
  if (!coat?.material.map || detail?.geometry.attributes.position.count !== DETAIL_COUNT || !detail.geometry.index) return false;
  const drop = n => sourceRanges.some(([a,b]) => n >= a && n < b);
  const keep = [], indexed = detail.geometry.index;
  for (let i=0; i<indexed.count; i+=3) {
    const ids=[indexed.getX(i),indexed.getX(i+1),indexed.getX(i+2)];
    const count=ids.filter(drop).length;
    if (count !== 0 && count !== 3) return false;
    if (!count) keep.push(...ids);
  }
  for (const row of data.rows) if(row.skinIndices.some(i => i>=detail.skeleton.bones.length)) return false;

  const set = new T.BufferGeometry();
  const fields = { position:'positions', normal:'normals', uv:'uv', color:'color',
    skinIndex:'skinIndices', skinWeight:'skinWeights', earGroom:'groom' };
  for (const [target, source] of Object.entries(fields)) {
    const Type = source === 'skinIndices' ? T.Uint16BufferAttribute : T.Float32BufferAttribute;
    set.setAttribute(target, new Type(data.rows.flatMap(row=>row[source]), format[source][0]));
  }
  set.setAttribute('earBlend', new T.Float32BufferAttribute(data.rows.flatMap(row =>
    row.dye.flatMap((d,i)=>[d,row.ao[i],row.side>0?1:0])), 3));
  set.setIndex(data.rows.flatMap((row,i)=>row.indices.map(x=>x+i*VERTICES)));
  const skin = new T.SkinnedMesh(set, earMaterial(coat.material.map));
  skin.bind(detail.skeleton, detail.bindMatrix);
  skin.bindMode = detail.bindMode;
  skin.position.copy(detail.position); skin.quaternion.copy(detail.quaternion); skin.scale.copy(detail.scale);
  skin.name = 'coat-ear'; skin.frustumCulled = false;
  // Clone only the index container. The source GLB and all other anatomy
  // remain immutable; cloned duel actors may share the original geometry.
  const replacement = detail.geometry.clone();
  replacement.setIndex(keep);
  detail.geometry = replacement;
  detail.parent.add(skin);
  return true;
}
