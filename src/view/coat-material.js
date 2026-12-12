import * as T from 'three';

// A repeatable volume in the animal's bind space. The same field is sampled
// either side of UV seams, before the skeleton poses the skin.
let grain;
export function furGrain() {
  if (grain) return grain;
  const size = 64, bytes = new Uint8Array(size ** 3);
  let seed = 936721;
  for (let i=0; i<bytes.length; i++) {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    bytes[i] = seed >>> 24;
  }
  grain = new T.Data3DTexture(bytes, size, size, size);
  grain.format = T.RedFormat;
  grain.wrapS = grain.wrapT = grain.wrapR = T.RepeatWrapping;
  grain.magFilter = T.LinearFilter;
  grain.minFilter = T.LinearMipmapLinearFilter;
  grain.generateMipmaps = true;
  grain.needsUpdate = true;
  return grain;
}

// Retain the markings from the authored coat. The brightest areas of
// that map already contain warm light and can turn yellow under the sun.
export const coatPalette = /* glsl */`
  vec3 pelt(vec3 dye) {
    float light = dot(dye, vec3(.28,.60,.12));
    vec3 dry = mix(dye, vec3(light), .28 + .26 * smoothstep(.28,.78,light));
    return dry * vec3(.91,.88,.85);
  }
`;

export function coatMaterial(source, load, wrists) {
  const mat = source.clone();
  mat.customProgramCacheKey = () => 'marmot-coat-v4';
  mat.onBeforeCompile = s => {
    s.uniforms.pawLoad = load;
    s.uniforms.wrists = wrists;
    s.uniforms.grain = {value:furGrain()};
    const channels = /* glsl */`
      varying vec2 vCoatArm;
      varying vec4 vCoat;
      varying vec3 vRoot;
      varying vec3 vComb;
      varying vec3 vNap;
      varying float vDensity;
      varying float vOcclusion;
      varying vec2 vFurBlend;
      varying vec4 vStreak;
    `;
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec4 coatState;
        attribute vec3 coatGroom;
        attribute vec2 coatArm;
        uniform vec3 wrists[4];
        ${channels}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        transformed -= normal * coatState.x;
        vRoot = position;
        // Integrate the change in slope at the cheek, neck, flank and tail.
        // Keeping this phase continuous avoids a band at a bone boundary.
        float x = position.x;
        float fall = .18*x + .28*max(x-93.,0.) + .10*max(x-156.,0.)
                   - .32*max(x-284.,0.) + .42*max(x-348.,0.);
        float z = position.z;
        float trunk = smoothstep(18.,80.,z);
        float cheek = smoothstep(43.,133.,x);
        float along = .14*(x-z) + .17*min(x-121.,0.) + .08*min(z-64.,0.);
        vStreak = vec4(along, .48*position.y, .67*z+fall,
                       mix(.37,.94,trunk)*mix(.43,1.,cheek));
        // Blend the stretched belly strokes and the colour seam above
        // the hind leg in rest space. The broad masks only need to be
        // evaluated at the skin vertices and follow the pose.
        float belly = smoothstep(105.,170.,x)*(1.-smoothstep(275.,343.,x))
                    * (1.-smoothstep(38.,85.,z))*(1.-smoothstep(26.,62.,abs(position.y)));
        float haunch = smoothstep(240.,306.,x)*(1.-smoothstep(336.,364.,x))
                     * smoothstep(29.,75.,z)*(1.-smoothstep(116.,172.,z));
        vFurBlend = vec2(.76*belly,.53*haunch);
        vCoatArm = coatArm;
        vCoat = coatState;
        vDensity = coatGroom.z;
        vec3 flow = vec3(1.,coatGroom.xy + coatState.zw * .55);
        vec3 tangentFlow = flow - normal * dot(flow,normal);
        vComb = tangentFlow * inversesqrt(.035 + dot(tangentFlow,tangentFlow));
        vNap = normalMatrix * mat3(skinMatrix) * vComb;`)
      .replace('#include <skinning_vertex>', `#include <skinning_vertex>
        vec3 world = (modelMatrix * vec4(transformed,1.)).xyz;
        // A soft shadow on the chest where a wrist shields it from the sky.
        // Compute it per vertex and keep the forearm itself uncovered.
        float distance2 = 1.e6;
        for (int i=0; i<4; ++i) {
          vec3 toWrist = wrists[i] - world;
          distance2 = min(distance2,dot(toWrist,toWrist));
        }
        float chest = 1.-smoothstep(.05,.66,coatArm.x+coatArm.y);
        vOcclusion = 1.-.60*chest*(1.-smoothstep(94.,2090.,distance2));
        vOcclusion *= mix(.40,1.,smoothstep(-2.,28.,world.z));`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform vec2 pawLoad;
        uniform highp sampler3D grain;
        ${channels}
        ${coatPalette}
        // Average along the groom rather than stretching one noise axis
        // over every body part. Hardware mipmaps thin out subpixel fibres.
        float combed(vec3 p,vec3 d) {
          return .25 * (texture(grain,p - 1.5*d).r + texture(grain,p - .5*d).r
                      + texture(grain,p + .5*d).r + texture(grain,p + 1.5*d).r) - .5;
        }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        float cover = smoothstep(.0,.39,vDensity);
        float laid = smoothstep(.02,.8,vCoat.y);
        float strain = clamp(dot(vCoatArm,pawLoad),0.,1.);
        vec3 root = vRoot / 64.;
        float lock = texture(grain,root*.103).r - .5;
        vec3 bend = vComb + vec3(0.,.40,-.32)*lock;
        float down = combed(root*.64,bend*.015);
        vec3 strands = vStreak.xyz;
        strands.yz += vec2(.91,-1.44)*lock + .92*vCoat.zw + vec2(.31,.45)*down;
        float fine = texture(grain,strands*(1.79/64.)).r - .5;
        float wisps = texture(grain,(strands.zxy+vec3(lock,0.,0.))*vec3(1.12,1.51,1.35)/64.).r - .5;
        float guard = texture(grain,root*2.82).r - .5;
        float fibres = down * .92 + (fine*1.52 + wisps*.91)*vStreak.w + .77*guard;
        vec3 dye = pelt(diffuseColor.rgb);
        // Break up the broad baked streaks while keeping the dark cap,
        // cheek patches, pale bib and dark tail tip in their original places.
        vec3 localDye = pelt(texture2D(map,vMapUv,2.55).rgb);
        dye = mix(dye,localDye,.76*cover);
        // Vary the change from the flank to the bib with the same hairs.
        float brindle = smoothstep(50.,116.,vRoot.z+13.*lock+6.*fine);
        vec3 buff = mix(vec3(.40,.335,.26),vec3(.205,.143,.088),brindle);
        dye = mix(dye,buff,vFurBlend.y);
        dye = mix(dye,vec3(.43,.37,.29),vFurBlend.x);
        dye *= 1. + cover * clamp(fibres + .32*lock,-.54,.86);
        dye *= vOcclusion;
        dye *= (1. - .48*laid) * (1. + strain*(.38 + .45*down)*cover);
        diffuseColor.rgb = mix(diffuseColor.rgb,dye,cover);`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = clamp(roughnessFactor+.09*cover-.16*laid,.55,1.);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        vec3 nap = vNap - normal*dot(vNap,normal);
        normal = normalize(normal + cover * (cross(normal,nap)*(.56*down+.27*fine*vStreak.w)
                           - nap*(.10+.14*lock)) * (1.-.64*laid));`)
      .replace('#include <opaque_fragment>', `
        // Soft grazing reflection on the upper, exposed hairs only.
        float grazing = 1. - clamp(abs(dot(nonPerturbedNormal,geometryViewDir)),0.,1.);
        float sheen = grazing*grazing * (.63+.37*normal.y) * cover * (1.-.72*laid);
        outgoingLight += sheen * (.24*sqrt(diffuseColor.rgb) + vec3(.024,.023,.021));
        #include <opaque_fragment>`);
  };
  return mat;
}

export function cardMaterial(map) {
  const mat = new T.MeshStandardMaterial({
    map, roughness:.93, side:T.DoubleSide, transparent:true, depthWrite:false,
    forceSinglePass:true,
  });
  mat.customProgramCacheKey = () => 'marmot-strand-v2';
  mat.onBeforeCompile = s => {
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 strand; varying vec2 vStrand;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvStrand=strand;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec2 vStrand;
        ${coatPalette}`)
      .replace('#include <alphatest_fragment>', `
        float u = abs(vStrand.x), t = vStrand.y;
        diffuseColor.a = .74 * (1.-smoothstep(.22,1.,u)) * (1.-smoothstep(.34,1.,t));
        diffuseColor.rgb = pelt(diffuseColor.rgb) * (.80 + .55*t);`);
  };
  return mat;
}
