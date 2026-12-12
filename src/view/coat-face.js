import {furGrain,coatPalette} from './coat-material.js';

// The eye and claw shells share the original gloss material. Use the two
// pupils' local frames on the pinned model to avoid lighting the claws.
function eyes(source) {
  const mat = source.clone();
  mat.customProgramCacheKey = () => 'marmot-eyes-v1';
  mat.onBeforeCompile = s => {
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vIris;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        bool left = position.y < 0.;
        vec3 center = left ? vec3(72.86,-23.45,160.82) : vec3(73.40,24.06,160.78);
        vec3 across = left ? vec3(.873,-.354,.336) : vec3(.827,.342,.446);
        vec3 up = left ? vec3(.059,.76,.647) : vec3(-.035,-.669,.742);
        vec3 p = position-center;
        vIris = vec3(dot(p,across),dot(p,up),float(position.z>150.));`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vIris;')
      .replace('#include <opaque_fragment>', `
        if (vIris.z>.5) {
          // A broad sky reflection and one small catchlight. Derivatives
          // soften the highlight when the eye only spans a few pixels.
          vec2 eye = vIris.xy;
          vec2 delta = eye - vec2(-.81,.88) + .43*normal.xy;
          float radius = .42 + min(.42,.20*length(fwidth(eye)));
          float spot = exp(-dot(delta,delta)/(radius*radius));
          float sky = smoothstep(-.15,2.35,eye.y);
          outgoingLight = totalDiffuse + .065*min(totalSpecular,vec3(.75))
                        + vec3(.022,.033,.050)*sky + vec3(.95,.97,1.)*spot;
        }
        #include <opaque_fragment>`);
  };
  return mat;
}

function muzzle(source) {
  const mat = source.clone();
  mat.customProgramCacheKey = () => 'marmot-muzzle-v1';
  mat.onBeforeCompile = s => {
    s.uniforms.grain = {value:furGrain()};
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec4 vMuzzle;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        // Only the two whisker pads and the outside of the chin. The
        // nostrils, lips, mouth interior and whiskers are separate shells.
        float pad = float(gl_VertexID>=1881 && gl_VertexID<2293);
        // The source mesh also has isolated guard hairs, separate from
        // the long whiskers. Match their tips to the new coat palette.
        bool tip = (gl_VertexID>=5106 && gl_VertexID<7611) || gl_VertexID>=9023;
        vMuzzle=vec4(position,tip ? -1. : pad);`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec4 vMuzzle;
        uniform highp sampler3D grain;
        ${coatPalette}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        if(vMuzzle.w>.5) {
          vec3 root = vMuzzle.xyz*vec3(.65,.84,2.21)/64.;
          float shortHair = texture(grain,root).r - .5;
          diffuseColor.rgb = pelt(diffuseColor.rgb)*(1.16+shortHair*.88);
        } else if(vMuzzle.w<-.5) {
          diffuseColor.rgb = .78*pelt(diffuseColor.rgb) + vec3(.035,.026,.019);
        }`);
  };
  return mat;
}

export function dressFace(rig) {
  rig.actor.traverse(o => {
    if (!o.isSkinnedMesh) return;
    if (o.material.name==='gloss') o.material = eyes(o.material);
    if (o.material.name==='details') o.material = muzzle(o.material);
  });
}
