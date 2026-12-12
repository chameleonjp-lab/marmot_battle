import * as T from 'three';
import {coatPalette, furGrain} from './coat-material.js';

// One short strip along each selected skin edge. Unlike a view-aligned
// sprite it turns with the two bones/weights at its ends. Adjacent strips
// share roots and tips, including the live pressure and sliding direction.
function fringeGeometry(surface, growth) {
  const {index, attributes} = surface;
  const count = attributes.position.count;
  const edges = new Set(), indices = [];
  const p = attributes.position;
  // Retain broad cross-grain edges rather than drawing all three sides
  // of every triangle through one another.
  function span(a,b) {
    const x=p.getX(a)-p.getX(b), y=p.getY(a)-p.getY(b), z=p.getZ(a)-p.getZ(b);
    const u=growth[3*a], v=growth[3*a+1];
    return x*x+y*y+z*z - (x+y*u+z*v)**2/(1+u*u+v*v);
  }
  for (let i=0; i<index.count; i+=3) {
    const a = index.getX(i), b = index.getX(i+1), c = index.getX(i+2);
    if (!growth[a*3+2] || !growth[b*3+2] || !growth[c*3+2]) continue;
    const ab=span(a,b), bc=span(b,c), ca=span(c,a);
    if (ab>=bc && ab>=ca) add(a,b);
    else if (bc>=ca) add(b,c);
    else add(c,a);
  }
  function add(a,b) {
    const key = Math.min(a,b)*count + Math.max(a,b);
    if (edges.has(key)) return;
    edges.add(key);
    indices.push(a,b,a+count, a+count,b,b+count);
  }
  const geo = new T.BufferGeometry();
  geo.setIndex(indices);
  for (const name of ['position','uv','normal','skinWeight','skinIndex','growth']) {
    const attr = name==='growth' ? new T.BufferAttribute(growth,3) : attributes[name];
    const data = new attr.array.constructor(attr.array.length*2);
    data.set(attr.array);
    data.set(attr.array,attr.array.length);
    geo.setAttribute(name,new T.BufferAttribute(data,attr.itemSize,attr.normalized));
  }
  return geo;
}

function fringeMaterial(map, count) {
  const mat = new T.MeshStandardMaterial({
    name:'coat-fringe', map, side:T.DoubleSide, roughness:.94,
    transparent:true, depthWrite:false, forceSinglePass:true,
  });
  const fade = {value:1};
  mat.customProgramCacheKey = () => 'coat-fringe-v2';
  mat.onBeforeCompile = s => {
    s.uniforms.tipStart = {value:count};
    s.uniforms.grain = {value:furGrain()};
    s.uniforms.density = fade;
    const vary = 'varying vec3 vBase; varying float vTip;';
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>
        uniform int tipStart;
        attribute vec3 growth;
        attribute vec4 coatState;
        ${vary}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vTip = gl_VertexID >= tipStart ? 1. : 0.;
        vBase = position;
        transformed -= normal*coatState.x;`)
      .replace('#include <skinning_vertex>', `#include <skinning_vertex>
        vec3 comb = vec3(1.,growth.xy+coatState.zw*.55);
        comb -= normal*dot(normal,comb);
        comb *= inversesqrt(.04+dot(comb,comb));
        float laid = coatState.y;
        float side = 1. - smoothstep(.07,.59,abs(normalize(transformedNormal).z));
        vec3 reach = mix(.74,.20,laid)*normal + mix(.98,.61,laid)*comb;
        vec3 lift = mat3(skinMatrix)*reach*growth.z*side*vTip;
        // Floor clearance is evaluated after skinning and before projection.
        float height = (modelMatrix*vec4(transformed,1.)).z;
        float rise = (modelMatrix*vec4(lift,0.)).z;
        if (rise < 0.) lift *= clamp(height/-rise,0.,1.);
        transformed += lift;`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float density;
        uniform highp sampler3D grain;
        ${vary}
        ${coatPalette}`)
      .replace('#include <map_fragment>', `
        // The interpolated root stays constant up each tuft. An irregular
        // length field splits its edge into fine hairs with a softer tip.
        float cluster = texture(grain,vBase*(.30/64.),-.45).r;
        float hair = texture(grain,vBase*(1.43/64.)+vTip*.002,-.72).r;
        float reach = clamp(-.14 + .65*cluster + .81*hair,.08,1.);
        float taper = 1. - smoothstep(reach-.38,reach,vTip);
        float side = 1. - smoothstep(.02,.39,abs(normalize(vNormal).z));
        diffuseColor.a = density*side*taper*(.13+.85*hair);
        diffuseColor.rgb = pelt(texture2D(map,vMapUv,.85).rgb)
                         * (.42 + .80*hair + .54*vTip);`)
      .replace('#include <normal_fragment_begin>', `#include <normal_fragment_begin>
        normal = normalize(vNormal);`)
      .replace('#include <opaque_fragment>', `
        outgoingLight += .095*sqrt(diffuseColor.rgb)*(.45+.55*normal.y);
        #include <opaque_fragment>`);
  };
  return {mat,fade};
}

function attachFringe(mesh, geometry, state) {
  const count = mesh.geometry.attributes.position.count;
  const {mat,fade} = fringeMaterial(mesh.material.map, count);
  const buffer = new T.BufferAttribute(new Float32Array(count*8),4).setUsage(T.DynamicDrawUsage);
  geometry.setAttribute('coatState',buffer);
  const fringe = new T.SkinnedMesh(geometry,mat);
  fringe.name = 'coat-fringe';
  // The first pose used to compute a skinned bound can be Home or Intro.
  // Composite above the floor shadows and below individual contact hairs
  // regardless of which pose initializes that bound. Keep depth testing on.
  fringe.renderOrder = state ? 1 : 2;
  fringe.bind(mesh.skeleton,mesh.bindMatrix);
  fringe.bindMode = mesh.bindMode;
  fringe.frustumCulled = false;
  mesh.add(fringe);
  let version = -1;
  return limit => {
    // Retire the extra passes during the first quality transition. The
    // undercoat and the contact cards still run at the lighter settings.
    fade.value = T.MathUtils.clamp((limit-256)/512,0,1);
    fringe.visible = fade.value>0;
    if (!fringe.visible) {
      version = -1;
      return;
    }
    if (!state || version===state.version) return;
    // Mirror only the same dirty ranges that the body is about to send.
    // A skipped render or a reset must retain all writes since the last draw.
    if (version<0 || version+1!==state.version || !state.updateRanges.length ||
        buffer.updateRanges.length) {
      buffer.array.set(state.array);
      buffer.array.set(state.array,state.array.length);
      buffer.clearUpdateRanges();
      buffer.addUpdateRange(0,buffer.array.length);
    } else {
      for (const {start,count} of state.updateRanges) {
        const values = state.array.subarray(start,start+count);
        for (const offset of [start,start+state.array.length]) {
          buffer.array.set(values,offset);
          buffer.addUpdateRange(offset,count);
        }
      }
    }
    buffer.needsUpdate = true;
    version = state.version;
  };
}

function bodyFringeGeometry(actor) {
  const {mesh,data} = actor;
  const {position,coatGroom} = mesh.geometry.attributes;
  const growth = coatGroom.array.slice();
  const reachByRegion = [2.5,2.62,2.85,1.75,2.2,1.92];
  for (let i=0; i<position.count; i++) {
    const region = data.bytes[i*6], x = position.getX(i), z = position.getZ(i);
    // Keep long tips off the face openings, digits and plantar surfaces.
    const safe = region===0 ? x>49 && (x>93 || z<146 || z>171 || x<59)
               : region===3 || region===4 ? z>28 : true;
    const scale = reachByRegion[region];
    growth[i*3+2] = safe && scale ? scale * actor.length(i) : 0;
  }
  return fringeGeometry(mesh.geometry,growth);
}


// Share the static skin, UV, bone and edge buffers. Pressure is the only
// attribute that changes independently for each animal.
export function addFringes(actors) {
  const shared = bodyFringeGeometry(actors[0]);
  for (const actor of actors) {
    const geometry = new T.BufferGeometry();
    geometry.setIndex(shared.index);
    for (const [name,attr] of Object.entries(shared.attributes)) geometry.setAttribute(name,attr);
    actor.card.renderOrder = 3;
    const body = attachFringe(actor.mesh,geometry,actor.state);
    const ear = actor.rig.actor.getObjectByName('coat-ear');
    if (!ear) {
      actor.fringe = body;
      continue;
    }
    const {earGroom,position} = ear.geometry.attributes;
    const growth = new Float32Array(earGroom.count*3);
    for (let i=0; i<earGroom.count; i++) {
      const radius = earGroom.getZ(i);
      if (radius<.47 || radius>.88) continue;
      growth[i*3] = Math.sign(position.getY(i))*.44;
      growth[i*3+1] = .32*earGroom.getY(i);
      growth[i*3+2] = 1.43+.66*earGroom.getY(i);
    }
    const tufts = fringeGeometry(ear.geometry,growth);
    // Avoid the empty strip adjacent to the right ear UV island.
    const {uv} = tufts.attributes;
    for (let i=0; i<uv.count; i++) {
      if (position.getY(i%position.count)>0 && uv.getY(i)<.483)
        uv.setX(i,uv.getX(i)+.019*(1-T.MathUtils.smoothstep(uv.getY(i),.471,.483)));
    }
    const rim = attachFringe(ear,tufts);
    actor.fringe = limit => { body(limit); rim(limit); };
  }
}
